import {createHmac} from 'node:crypto';

const REQUIRED_KEYS = [
  'ALIYUN_OSS_REGION',
  'ALIYUN_OSS_BUCKET',
  'ALIYUN_OSS_ACCESS_KEY_ID',
  'ALIYUN_OSS_ACCESS_KEY_SECRET',
];

function nonEmpty(value) {
  const text = String(value ?? '').trim();
  return text || null;
}

export function normalizeRegion(value) {
  const region = nonEmpty(value);
  if (!region) return null;
  return region.startsWith('oss-') ? region : 'oss-' + region;
}

export function normalizePrefix(value) {
  const prefix = String(value ?? 'replays')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^A-Za-z0-9._/-]/g, '');
  return prefix || 'replays';
}

/**
 * Build the server-side OSS client settings. Returning null keeps a missing deployment secret an
 * explicit STORAGE_UNAVAILABLE response instead of constructing a partially configured SDK client.
 */
export function storageOptions(env = globalThis.process?.env ?? {}) {
  if (REQUIRED_KEYS.some(key => !nonEmpty(env[key]))) return null;
  const options = {
    region: normalizeRegion(env.ALIYUN_OSS_REGION),
    bucket: nonEmpty(env.ALIYUN_OSS_BUCKET),
    accessKeyId: nonEmpty(env.ALIYUN_OSS_ACCESS_KEY_ID),
    accessKeySecret: nonEmpty(env.ALIYUN_OSS_ACCESS_KEY_SECRET),
    secure: true,
  };
  const endpoint = nonEmpty(env.ALIYUN_OSS_ENDPOINT);
  const stsToken = nonEmpty(env.ALIYUN_OSS_STS_TOKEN);
  if (endpoint) options.endpoint = endpoint;
  if (stsToken) options.stsToken = stsToken;
  return options;
}

export function isMissingObject(error) {
  return error?.status === 404 || error?.code === 'NoSuchKey' || error?.code === 'NoSuchObject';
}

function responseBytes(content) {
  if (content instanceof Uint8Array) {
    return new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
  }
  if (content instanceof ArrayBuffer) return new Uint8Array(content);
  return null;
}

function ossDate(date) {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = value => String(value).padStart(2, '0');
  return days[date.getUTCDay()] + ', ' + pad(date.getUTCDate()) + ' ' +
    months[date.getUTCMonth()] + ' ' + date.getUTCFullYear() + ' ' +
    pad(date.getUTCHours()) + ':' + pad(date.getUTCMinutes()) + ':' +
    pad(date.getUTCSeconds()) + ' GMT';
}

function endpointFor(options) {
  const raw = options.endpoint || 'https://' + options.region + '.aliyuncs.com';
  const endpoint = new URL(raw.includes('://') ? raw : 'https://' + raw);
  if (!endpoint.hostname.startsWith(options.bucket + '.')) {
    endpoint.hostname = options.bucket + '.' + endpoint.hostname;
  }
  return endpoint;
}

export function ossStringToSign(method, options, objectName, headers) {
  const ossHeaders = Object.entries(headers)
    .map(([name, value]) => [name.toLowerCase(), String(value).trim()])
    .filter(([name]) => name.startsWith('x-oss-'))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => name + ':' + value);
  return [
    method.toUpperCase(),
    headers['content-md5'] || '',
    headers['content-type'] || '',
    headers['x-oss-date'],
    ...ossHeaders,
    '/' + options.bucket + '/' + objectName,
  ].join('\n');
}

export function ossAuthorization(method, options, objectName, headers) {
  const stringToSign = ossStringToSign(method, options, objectName, headers);
  const signature = createHmac('sha1', options.accessKeySecret)
    .update(stringToSign, 'utf8')
    .digest('base64');
  return 'OSS ' + options.accessKeyId + ':' + signature;
}

export function createReplayStore(
  env = globalThis.process?.env ?? {},
  fetcher = globalThis.fetch,
  now = () => new Date()
) {
  const options = storageOptions(env);
  if (!options) return null;

  const prefix = normalizePrefix(env.ALIYUN_OSS_PREFIX);
  const base = endpointFor(options);

  const signedHeaders = (method, objectName, extra = {}) => {
    const headers = {
      'x-oss-date': ossDate(now()),
      ...extra,
    };
    if (options.stsToken) headers['x-oss-security-token'] = options.stsToken;
    headers.authorization = ossAuthorization(method, options, objectName, headers);
    return headers;
  };

  const objectUrl = objectName => {
    const target = new URL(base);
    target.pathname = '/' + objectName;
    return target;
  };

  return {
    async put(id, bytes) {
      const objectName = prefix + '/' + id;
      const response = await fetcher(objectUrl(objectName), {
        method: 'PUT',
        headers: signedHeaders('PUT', objectName, {
          'content-type': 'application/octet-stream',
          'cache-control': 'private, max-age=0',
        }),
        body: bytes,
      });
      if (!response.ok) throw Object.assign(new Error('OSS put failed'), {status: response.status});
    },

    async get(id) {
      const objectName = prefix + '/' + id;
      const response = await fetcher(objectUrl(objectName), {
        method: 'GET',
        headers: signedHeaders('GET', objectName),
      });
      if (response.status === 404) return null;
      if (!response.ok) throw Object.assign(new Error('OSS get failed'), {status: response.status});
      return responseBytes(await response.arrayBuffer());
    },
  };
}
