import {randomUUID} from 'node:crypto';
import {get, put} from '@vercel/blob';
import {decodeReplay} from './replay.js';
import {requestLocale, serverT} from './server-i18n.js';

const limit = 4 * 1024 ** 2;
const apiError = (res, locale, status, code, key) =>
  res.status(status).json({code, error: serverT(locale, key)});

export async function handler(req, res) {
  const locale = requestLocale(req);
  res.setHeader('Content-Language', locale);
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return apiError(res, locale, 503, 'STORAGE_UNAVAILABLE', 'share.storageUnavailable');
  }
  try {
    if (req.method === 'GET') {
      const {id} = req.query;
      if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return res.status(404).end();
      const blob = await get('replays/' + id, {access: 'private'});
      if (!blob || blob.statusCode !== 200) return res.status(404).end();
      const bytes = Buffer.from(await new Response(blob.stream).arrayBuffer());
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.status(200).send(bytes);
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).end();
    }
    if (req.headers['content-type'] !== 'application/octet-stream') return res.status(415).end();
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) return apiError(res, locale, 413, 'TOO_LARGE', 'share.tooLarge');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    try {
      await decodeReplay(bytes);
    } catch {
      return apiError(res, locale, 400, 'INVALID_ARCHIVE', 'share.invalidArchive');
    }
    const id = randomUUID();
    await put('replays/' + id, bytes, {access: 'private', contentType: 'application/octet-stream'});
    return res.status(201).json({id});
  } catch (error) {
    console.error('Replay storage:', error.name);
    return apiError(res, locale, 502, 'STORAGE_ERROR', 'share.storageError');
  }
}
