export const REPLAY_KV_NAMESPACE = 'bridgetap-replays';
export const MAX_REPLAY_BYTES = 4 * 1024 ** 2;

// EdgeKV accepts values up to 1.8 MB. 1.5 MiB leaves room for runtime overhead while keeping a
// 4 MiB replay to three deterministic chunks.
export const KV_CHUNK_BYTES = 1.5 * 1024 ** 2;
export const MAX_REPLAY_CHUNKS = Math.ceil(MAX_REPLAY_BYTES / KV_CHUNK_BYTES);
export const KV_SOFT_LIMIT_BYTES = 950 * 1024 ** 2;

const QUEUE_HEAD_KEY = 'queue:head';
const QUEUE_SHARD_PREFIX = 'queue:shard:';
const QUEUE_SHARD_ENTRIES = 1000;
const KV_RECORD_OVERHEAD_BYTES = 512;

function arrayBytes(value) {
  if (value instanceof Uint8Array) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return null;
}

function metaKey(id) {
  return 'replay:' + id + ':meta';
}

function chunkKey(id, index) {
  return 'replay:' + id + ':' + index;
}

function queueShardKey(shardId) {
  return QUEUE_SHARD_PREFIX + shardId;
}

function validQueueEntry(entry) {
  return typeof entry?.id === 'string' && entry.id.length > 0 &&
    Number.isInteger(entry.chunks) && entry.chunks >= 1 &&
    entry.chunks <= MAX_REPLAY_CHUNKS &&
    Number.isInteger(entry.storedBytes) && entry.storedBytes >= 0 &&
    Number.isFinite(entry.createdAt);
}

async function loadQueue(kv) {
  const head = await kv.get(QUEUE_HEAD_KEY, {type: 'text'});
  const shards = [];
  const seen = new Set();
  let id = head || null;
  while (id) {
    if (seen.has(id) || shards.length > 100000) throw new Error('Invalid replay queue');
    seen.add(id);
    const shard = await kv.get(queueShardKey(id), {type: 'json'});
    if (!shard || !Array.isArray(shard.entries) || shard.entries.length === 0 ||
        (shard.next !== null && typeof shard.next !== 'string') ||
        shard.entries.some(entry => !validQueueEntry(entry))) {
      throw new Error('Invalid replay queue');
    }
    shards.push({
      id,
      next: shard.next || null,
      entries: shard.entries.map(entry => ({...entry})),
      dirty: false,
    });
    id = shard.next || null;
  }
  return {head: head || null, shards};
}

async function deleteReplayObjects(kv, entry) {
  // Remove the manifest first so readers see 404 immediately; if a chunk delete fails, the queue
  // still contains the record and the next upload retries the cleanup.
  await kv.delete(metaKey(entry.id));
  for (let index = 0; index < entry.chunks; index++) {
    await kv.delete(chunkKey(entry.id, index));
  }
}

/**
 * Native ESA EdgeKV storage. A replay is written into <=1.5 MiB chunks first, then a small manifest
 * is written last. Readers can therefore never observe an incomplete upload.
 */
export function createReplayStore(
  env = globalThis.process?.env ?? {},
  EdgeKVClass = globalThis.EdgeKV,
  options = {}
) {
  if (typeof EdgeKVClass !== 'function') return null;
  const namespace = String(env.BRIDGETAP_KV_NAMESPACE ?? REPLAY_KV_NAMESPACE).trim() ||
    REPLAY_KV_NAMESPACE;
  const kv = new EdgeKVClass({namespace});
  const softLimitBytes = options.softLimitBytes ?? KV_SOFT_LIMIT_BYTES;
  const now = options.now ?? (() => new Date());
  let writes = Promise.resolve();

  async function writeReplay(id, bytes, chunks, createdAt) {
    for (let index = 0; index < chunks; index++) {
      const start = Math.floor(index * KV_CHUNK_BYTES);
      const end = Math.min(bytes.byteLength, Math.floor((index + 1) * KV_CHUNK_BYTES));
      await kv.put(chunkKey(id, index), bytes.slice(start, end).buffer);
    }
    await kv.put(metaKey(id), JSON.stringify({
      version: 1,
      size: bytes.byteLength,
      chunks,
      chunkBytes: KV_CHUNK_BYTES,
      uploadedAt: createdAt,
    }));
  }

  async function putUnlocked(id, bytes) {
    if (bytes.byteLength > MAX_REPLAY_BYTES) throw new Error('Replay exceeds EdgeKV size limit');
    const chunks = Math.max(1, Math.ceil(bytes.byteLength / KV_CHUNK_BYTES));
    if (chunks > MAX_REPLAY_CHUNKS) throw new Error('Replay exceeds EdgeKV chunk limit');

    const createdAt = now().getTime();
    const newEntry = {
      id,
      chunks,
      storedBytes: bytes.byteLength + KV_RECORD_OVERHEAD_BYTES,
      createdAt,
    };
    const queue = await loadQueue(kv);
    let total = queue.shards.reduce((sum, shard) =>
      sum + shard.entries.reduce((part, entry) => part + entry.storedBytes, 0), 0);
    const remaining = queue.shards.slice();
    const removedShards = [];
    const evicted = [];

    while (remaining.length > 0 && total + newEntry.storedBytes > softLimitBytes) {
      const first = remaining[0];
      const old = first.entries.shift();
      first.dirty = true;
      total -= old.storedBytes;
      evicted.push(old);
      if (first.entries.length === 0) {
        removedShards.push(first.id);
        remaining.shift();
      }
    }

    await writeReplay(id, bytes, chunks, createdAt);
    for (const old of evicted) await deleteReplayObjects(kv, old);

    if (remaining.length === 0) {
      const shard = {
        id: 'shard-' + id,
        next: null,
        entries: [newEntry],
        dirty: true,
      };
      remaining.push(shard);
    } else {
      const tail = remaining[remaining.length - 1];
      if (tail.entries.length >= QUEUE_SHARD_ENTRIES) {
        const shardId = 'shard-' + id;
        tail.next = shardId;
        tail.dirty = true;
        remaining.push({id: shardId, next: null, entries: [newEntry], dirty: true});
      } else {
        tail.entries.push(newEntry);
        tail.dirty = true;
      }
    }

    // Write successor shards first so every `next` pointer targets an existing value.
    for (let index = remaining.length - 1; index >= 0; index--) {
      const shard = remaining[index];
      if (!shard.dirty) continue;
      await kv.put(queueShardKey(shard.id), JSON.stringify({
        next: shard.next,
        entries: shard.entries,
      }));
    }
    if (remaining[0].id !== queue.head) await kv.put(QUEUE_HEAD_KEY, remaining[0].id);
    for (const shardId of removedShards) await kv.delete(queueShardKey(shardId));
  }

  return {
    put(id, bytes) {
      const next = writes.then(() => putUnlocked(id, bytes), () => putUnlocked(id, bytes));
      writes = next.catch(() => {});
      return next;
    },

    async get(id) {
      const raw = await kv.get(metaKey(id), {type: 'text'});
      if (raw === undefined || raw === null || raw === '') return null;

      let manifest;
      try {
        manifest = JSON.parse(raw);
      } catch {
        throw new Error('Invalid replay manifest');
      }
      if (manifest?.version !== 1 ||
          !Number.isInteger(manifest.chunks) || manifest.chunks < 1 ||
          manifest.chunks > MAX_REPLAY_CHUNKS ||
          !Number.isInteger(manifest.size) || manifest.size < 0 ||
          manifest.size > MAX_REPLAY_BYTES) {
        throw new Error('Invalid replay manifest');
      }

      const parts = await Promise.all(Array.from({length: manifest.chunks}, (_, index) =>
        kv.get(chunkKey(id, index), {type: 'arrayBuffer'})));
      if (parts.some(part => !arrayBytes(part))) throw new Error('Replay chunk missing');

      const output = new Uint8Array(manifest.size);
      let offset = 0;
      for (const part of parts) {
        const bytes = arrayBytes(part);
        if (offset + bytes.byteLength > output.byteLength) throw new Error('Replay chunk overflow');
        output.set(bytes, offset);
        offset += bytes.byteLength;
      }
      if (offset !== output.byteLength) throw new Error('Replay chunk underflow');
      return output;
    },
  };
}
