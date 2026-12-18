import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createReplayStore,
  KV_CHUNK_BYTES,
  KV_SOFT_LIMIT_BYTES,
  MAX_REPLAY_BYTES,
  MAX_REPLAY_CHUNKS,
  REPLAY_KV_NAMESPACE,
} from '../replay-store.js';

class MemoryEdgeKV {
  static instances = [];

  constructor(options) {
    this.options = options;
    this.values = new Map();
    this.putKeys = [];
    this.deleteKeys = [];
    MemoryEdgeKV.instances.push(this);
  }

  async put(key, value) {
    this.putKeys.push(key);
    if (value instanceof ArrayBuffer) {
      this.values.set(key, value.slice(0));
    } else {
      this.values.set(key, value);
    }
  }

  async get(key, options = {}) {
    const value = this.values.get(key);
    if (value === undefined) return undefined;
    if (options.type === 'arrayBuffer') {
      return value instanceof ArrayBuffer ? value.slice(0) : new TextEncoder().encode(String(value)).buffer;
    }
    if (options.type === 'json') {
      const text = value instanceof ArrayBuffer ? new TextDecoder().decode(value) : String(value);
      return JSON.parse(text);
    }
    if (options.type === 'text') {
      return value instanceof ArrayBuffer ? new TextDecoder().decode(value) : String(value);
    }
    return value;
  }

  async delete(key) {
    this.deleteKeys.push(key);
    return this.values.delete(key);
  }
}

test('uses the bridgetap-replays namespace by default', () => {
  MemoryEdgeKV.instances.length = 0;
  const store = createReplayStore({}, MemoryEdgeKV);
  assert.ok(store);
  assert.deepEqual(MemoryEdgeKV.instances[0].options, {namespace: REPLAY_KV_NAMESPACE});
});

test('missing EdgeKV runtime disables storage explicitly', () => {
  assert.equal(createReplayStore({}, undefined), null);
});

test('stores and reconstructs a small replay', async () => {
  const store = createReplayStore({}, MemoryEdgeKV);
  const source = new Uint8Array([1, 2, 3, 4, 5]);
  await store.put('abc', source);
  const kv = MemoryEdgeKV.instances.at(-1);

  assert.deepEqual(kv.putKeys, [
    'replay:abc:0',
    'replay:abc:meta',
    'queue:shard:shard-abc',
    'queue:head',
  ]);
  assert.deepEqual(await store.get('abc'), source);
});

test('splits the 4 MiB maximum into three EdgeKV chunks and writes the manifest last', async () => {
  const store = createReplayStore({}, MemoryEdgeKV);
  const source = new Uint8Array(MAX_REPLAY_BYTES);
  source[0] = 0x50;
  source[KV_CHUNK_BYTES] = 0x4b;
  source[source.length - 1] = 0x06;
  await store.put('large', source);
  const kv = MemoryEdgeKV.instances.at(-1);

  assert.equal(MAX_REPLAY_CHUNKS, 3);
  assert.deepEqual(kv.putKeys.slice(0, 4), [
    'replay:large:0',
    'replay:large:1',
    'replay:large:2',
    'replay:large:meta',
  ]);
  assert.deepEqual(kv.putKeys.slice(-2), ['queue:shard:shard-large', 'queue:head']);
  assert.equal(kv.values.get('replay:large:0').byteLength, KV_CHUNK_BYTES);
  assert.ok(kv.values.get('replay:large:2').byteLength <= KV_CHUNK_BYTES);
  const result = await store.get('large');
  assert.equal(result.length, source.length);
  assert.equal(result[0], 0x50);
  assert.equal(result[KV_CHUNK_BYTES], 0x4b);
  assert.equal(result[result.length - 1], 0x06);
});

test('missing or corrupt manifests are handled without returning partial data', async () => {
  const store = createReplayStore({}, MemoryEdgeKV);
  assert.equal(await store.get('missing'), null);

  const kv = MemoryEdgeKV.instances.at(-1);
  await kv.put('replay:bad:meta', '{not-json');
  await assert.rejects(() => store.get('bad'), /Invalid replay manifest/);

  await kv.put('replay:partial:meta', JSON.stringify({
    version: 1,
    size: 10,
    chunks: 1,
    chunkBytes: KV_CHUNK_BYTES,
  }));
  await assert.rejects(() => store.get('partial'), /Replay chunk missing/);
});

test('the store refuses payloads above 4 MiB', async () => {
  const store = createReplayStore({}, MemoryEdgeKV);
  await assert.rejects(
    () => store.put('too-large', new Uint8Array(MAX_REPLAY_BYTES + 1)),
    /exceeds EdgeKV size limit/
  );
});

test('uses a 950 MiB cleanup threshold', () => {
  assert.equal(KV_SOFT_LIMIT_BYTES, 950 * 1024 ** 2);
});

test('evicts oldest uploads in order before exceeding the soft limit', async () => {
  const store = createReplayStore({}, MemoryEdgeKV, {
    softLimitBytes: 3000,
    now: (() => {
      let time = 1000;
      return () => ({getTime: () => time++});
    })(),
  });
  const payload = new Uint8Array(500);
  await store.put('a', payload);
  await store.put('b', payload);
  await store.put('c', payload);
  const kv = MemoryEdgeKV.instances.at(-1);

  assert.equal(await store.get('a'), null);
  assert.deepEqual(await store.get('b'), payload);
  assert.deepEqual(await store.get('c'), payload);
  assert.ok(kv.deleteKeys.includes('replay:a:0'));
  assert.ok(kv.deleteKeys.includes('replay:a:meta'));

  await store.put('d', payload);
  assert.equal(await store.get('b'), null);
  assert.deepEqual(await store.get('c'), payload);
  assert.deepEqual(await store.get('d'), payload);
});

test('evicting a multi-chunk replay deletes every chunk and its manifest', async () => {
  const store = createReplayStore({}, MemoryEdgeKV, {
    softLimitBytes: 3 * 1024 ** 2,
  });
  const payload = new Uint8Array(2 * 1024 ** 2);
  await store.put('old', payload);
  await store.put('new', payload);
  const kv = MemoryEdgeKV.instances.at(-1);

  assert.equal(await store.get('old'), null);
  assert.deepEqual(await store.get('new'), payload);
  assert.ok(kv.deleteKeys.includes('replay:old:0'));
  assert.ok(kv.deleteKeys.includes('replay:old:1'));
  assert.ok(kv.deleteKeys.includes('replay:old:meta'));
});
