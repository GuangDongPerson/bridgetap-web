import assert from 'node:assert/strict';
import test from 'node:test';

import {handleReplay, MAX_REPLAY_BYTES} from '../publish.js';

const validId = '11111111-2222-4333-a444-555555555555';

function memoryStore(initial = new Map()) {
  const objects = new Map(initial);
  return {
    objects,
    async put(id, bytes) {
      objects.set(id, new Uint8Array(bytes));
    },
    async get(id) {
      return objects.get(id) ?? null;
    },
  };
}

test('missing OSS configuration returns STORAGE_UNAVAILABLE', async () => {
  const response = await handleReplay(
    new Request('https://bridgetap.bond/api/replay'),
    {store: null}
  );
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'STORAGE_UNAVAILABLE');
});

test('GET returns a stored replay as private API data', async () => {
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const store = memoryStore(new Map([[validId, bytes]]));
  const response = await handleReplay(
    new Request('https://bridgetap.bond/api/replay?id=' + validId),
    {store}
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/octet-stream');
  assert.equal(response.headers.get('cache-control'), 'public, max-age=86400');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
});

test('GET rejects malformed or missing ids', async () => {
  const store = memoryStore();
  const malformed = await handleReplay(
    new Request('https://bridgetap.bond/api/replay?id=not-a-uuid'),
    {store}
  );
  const missing = await handleReplay(
    new Request('https://bridgetap.bond/api/replay?id=' + validId),
    {store}
  );
  assert.equal(malformed.status, 404);
  assert.equal(missing.status, 404);
});

test('POST rejects wrong media types and bodies over 4 MiB', async () => {
  const store = memoryStore();
  const wrongType = await handleReplay(
    new Request('https://bridgetap.bond/api/replay', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: '{}',
    }),
    {store}
  );
  const huge = await handleReplay(
    new Request('https://bridgetap.bond/api/replay', {
      method: 'POST',
      headers: {'content-type': 'application/octet-stream'},
      body: new Uint8Array(MAX_REPLAY_BYTES + 1),
    }),
    {store}
  );
  assert.equal(wrongType.status, 415);
  assert.equal(huge.status, 413);
  assert.equal((await huge.json()).code, 'TOO_LARGE');
});

test('POST validates the archive before writing to OSS', async () => {
  const store = memoryStore();
  const response = await handleReplay(
    new Request('https://bridgetap.bond/api/replay', {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'accept-language': 'zh-CN',
      },
      body: new Uint8Array([0, 1, 2, 3]),
    }),
    {store}
  );
  assert.equal(response.status, 400);
  assert.equal(response.headers.get('content-language'), 'zh-CN');
  assert.equal((await response.json()).code, 'INVALID_ARCHIVE');
  assert.equal(store.objects.size, 0);
});

test('POST writes a valid replay to OSS and returns its UUID', async () => {
  const store = memoryStore();
  const source = new Uint8Array([0x50, 0x4b, 0x05, 0x06]);
  const response = await handleReplay(
    new Request('https://bridgetap.bond/api/replay', {
      method: 'POST',
      headers: {'content-type': 'application/octet-stream'},
      body: source,
    }),
    {
      store,
      async decode(bytes) {
        assert.deepEqual(bytes, source);
      },
      idGenerator: () => validId,
    }
  );
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {id: validId});
  assert.deepEqual(store.objects.get(validId), source);
});

test('unsupported methods advertise GET and POST', async () => {
  const response = await handleReplay(
    new Request('https://bridgetap.bond/api/replay', {method: 'DELETE'}),
    {store: memoryStore()}
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET, POST');
});
