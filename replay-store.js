export const REPLAY_KV_NAMESPACE = 'bridgetap-replays';
export const MAX_REPLAY_BYTES = 4 * 1024 ** 2;

// EdgeKV accepts values up to 1.8 MB. 1.5 MiB leaves room for runtime overhead while keeping a
// 4 MiB replay to three deterministic chunks.
export const KV_CHUNK_BYTES = 1.5 * 1024 ** 2;
export const MAX_REPLAY_CHUNKS = Math.ceil(MAX_REPLAY_BYTES / KV_CHUNK_BYTES);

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

/**
 * Native ESA EdgeKV storage. A replay is written into <=1.5 MiB chunks first, then a small manifest
 * is written last. Readers can therefore never observe an incomplete upload.
 */
export function createReplayStore(
  env = globalThis.process?.env ?? {},
  EdgeKVClass = globalThis.EdgeKV
) {
  if (typeof EdgeKVClass !== 'function') return null;
  const namespace = String(env.BRIDGETAP_KV_NAMESPACE ?? REPLAY_KV_NAMESPACE).trim() ||
    REPLAY_KV_NAMESPACE;
  const kv = new EdgeKVClass({namespace});

  return {
    async put(id, bytes) {
      if (bytes.byteLength > MAX_REPLAY_BYTES) throw new Error('Replay exceeds EdgeKV size limit');
      const chunks = Math.max(1, Math.ceil(bytes.byteLength / KV_CHUNK_BYTES));
      if (chunks > MAX_REPLAY_CHUNKS) throw new Error('Replay exceeds EdgeKV chunk limit');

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
      }));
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
