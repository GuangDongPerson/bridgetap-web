import {randomUUID} from 'node:crypto';

import {decodeReplay} from './replay.js';
import {createReplayStore} from './replay-store.js';
import {requestLocale, serverT} from './server-i18n.js';

export const MAX_REPLAY_BYTES = 4 * 1024 ** 2;
export const REPLAY_ID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function jsonResponse(value, status, locale) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-language': locale,
      'cache-control': 'no-store',
      vary: 'Accept-Language',
    },
  });
}

function apiError(locale, status, code, key, headers = {}) {
  return new Response(JSON.stringify({code, error: serverT(locale, key)}), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-language': locale,
      'cache-control': 'no-store',
      vary: 'Accept-Language',
      ...headers,
    },
  });
}

function emptyResponse(status, headers = {}) {
  return new Response(null, {status, headers});
}

/**
 * ESA Pages region function for publishing and reading replays.
 * Storage is private Alibaba Cloud OSS; browsers talk only to this same-origin API.
 */
export async function handleReplay(request, options = {}) {
  const locale = requestLocale(request);
  const env = options.env ?? globalThis.process?.env ?? {};
  const store = options.store !== undefined ? options.store : createReplayStore(env);
  if (!store) {
    return apiError(locale, 503, 'STORAGE_UNAVAILABLE', 'share.storageUnavailable');
  }

  const url = new URL(request.url);
  try {
    if (request.method === 'GET') {
      const id = url.searchParams.get('id');
      if (!id || !REPLAY_ID_PATTERN.test(id)) return emptyResponse(404);
      const bytes = await store.get(id);
      if (!bytes) return emptyResponse(404);
      return new Response(bytes, {
        status: 200,
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(bytes.byteLength),
          'cache-control': 'public, max-age=86400',
        },
      });
    }

    if (request.method !== 'POST') {
      return emptyResponse(405, {allow: 'GET, POST'});
    }

    const contentType = String(request.headers.get('content-type') ?? '')
      .split(';', 1)[0]
      .trim()
      .toLowerCase();
    if (contentType !== 'application/octet-stream') return emptyResponse(415);

    const declared = Number(request.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_REPLAY_BYTES) {
      return apiError(locale, 413, 'TOO_LARGE', 'share.tooLarge');
    }

    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > MAX_REPLAY_BYTES) {
      return apiError(locale, 413, 'TOO_LARGE', 'share.tooLarge');
    }

    const decode = options.decode ?? decodeReplay;
    try {
      await decode(bytes);
    } catch {
      return apiError(locale, 400, 'INVALID_ARCHIVE', 'share.invalidArchive');
    }

    const id = (options.idGenerator ?? randomUUID)();
    await store.put(id, bytes);
    return jsonResponse({id}, 201, locale);
  } catch (error) {
    console.error('Replay storage:', error?.name ?? 'Error');
    return apiError(locale, 502, 'STORAGE_ERROR', 'share.storageError');
  }
}

export default {
  fetch(request) {
    return handleReplay(request);
  },
};
