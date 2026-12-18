import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createReplayStore,
  isMissingObject,
  normalizePrefix,
  normalizeRegion,
  ossAuthorization,
  ossStringToSign,
  storageOptions,
} from '../replay-store.js';

const env = {
  ALIYUN_OSS_REGION: 'cn-hangzhou',
  ALIYUN_OSS_BUCKET: 'bridgetap-replays',
  ALIYUN_OSS_ACCESS_KEY_ID: 'test-id',
  ALIYUN_OSS_ACCESS_KEY_SECRET: 'test-secret',
  ALIYUN_OSS_PREFIX: '/replays/',
};

test('storage options normalize region and prefix', () => {
  assert.equal(normalizeRegion('cn-hangzhou'), 'oss-cn-hangzhou');
  assert.equal(normalizeRegion('oss-cn-beijing'), 'oss-cn-beijing');
  assert.equal(normalizePrefix('/replays/'), 'replays');
  assert.equal(normalizePrefix(''), 'replays');
  assert.equal(normalizePrefix('/bad prefix/\r\n'), 'badprefix');

  const options = storageOptions(env);
  assert.equal(options.region, 'oss-cn-hangzhou');
  assert.equal(options.bucket, 'bridgetap-replays');
  assert.equal(options.secure, true);
  assert.equal(options.endpoint, undefined);
});

test('missing OSS credentials disable storage explicitly', () => {
  assert.equal(storageOptions({}), null);
  assert.equal(
    storageOptions({...env, ALIYUN_OSS_ACCESS_KEY_SECRET: ''}),
    null
  );
});

test('optional endpoint and STS token are forwarded to the OSS client', () => {
  const options = storageOptions({
    ...env,
    ALIYUN_OSS_ENDPOINT: 'https://oss-cn-hangzhou-internal.aliyuncs.com',
    ALIYUN_OSS_STS_TOKEN: 'sts-token',
  });
  assert.equal(options.endpoint, 'https://oss-cn-hangzhou-internal.aliyuncs.com');
  assert.equal(options.stsToken, 'sts-token');
});

test('OSS V1 string-to-sign follows the REST signature layout', () => {
  const options = storageOptions(env);
  const date = 'Fri, 18 Dec 2026 19:07:29 GMT';
  const headers = {
    'content-type': 'application/octet-stream',
    'x-oss-date': date,
  };
  assert.equal(
    ossStringToSign('PUT', options, 'replays/abc', headers),
    [
      'PUT',
      '',
      'application/octet-stream',
      date,
      'x-oss-date:' + date,
      '/bridgetap-replays/replays/abc',
    ].join('\n')
  );
  assert.match(
    ossAuthorization('PUT', options, 'replays/abc', headers),
    /^OSS test-id:[A-Za-z0-9+/]+=*$/
  );
});

test('replay store signs PUT/GET and uses a private OSS endpoint', async () => {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({url: String(url), init});
    if (init.method === 'GET' && String(url).endsWith('/missing')) {
      return new Response(null, {status: 404});
    }
    if (init.method === 'GET') {
      return new Response(new Uint8Array([7, 8, 9]), {status: 200});
    }
    return new Response(null, {status: 200});
  };
  const now = () => new Date('2026-12-18T19:07:29Z');
  const store = createReplayStore(env, fetcher, now);
  await store.put('abc', new Uint8Array([1, 2, 3]));
  assert.deepEqual([...await store.get('abc')], [7, 8, 9]);
  assert.equal(await store.get('missing'), null);

  assert.equal(
    calls[0].url,
    'https://bridgetap-replays.oss-cn-hangzhou.aliyuncs.com/replays/abc'
  );
  assert.equal(calls[0].init.method, 'PUT');
  assert.deepEqual([...calls[0].init.body], [1, 2, 3]);
  assert.equal(calls[0].init.headers['content-type'], 'application/octet-stream');
  assert.equal(calls[0].init.headers['x-oss-date'], 'Fri, 18 Dec 2026 19:07:29 GMT');
  assert.match(calls[0].init.headers.authorization, /^OSS test-id:/);

  assert.equal(calls[1].init.method, 'GET');
  assert.equal(calls[1].init.headers['x-oss-date'], 'Fri, 18 Dec 2026 19:07:29 GMT');
  assert.equal(calls[1].init.headers['content-type'], undefined);
  assert.match(calls[1].init.headers.authorization, /^OSS test-id:/);
});

test('custom endpoint receives the bucket subdomain only once', async () => {
  const calls = [];
  const store = createReplayStore({
    ...env,
    ALIYUN_OSS_ENDPOINT: 'https://oss-cn-hangzhou-internal.aliyuncs.com',
  }, async (url, init) => {
    calls.push(String(url));
    return new Response(new Uint8Array([1]), {status: 200});
  });
  await store.get('abc');
  assert.equal(
    calls[0],
    'https://bridgetap-replays.oss-cn-hangzhou-internal.aliyuncs.com/replays/abc'
  );
});

test('only documented missing-object errors are treated as not found', () => {
  assert.equal(isMissingObject({status: 404}), true);
  assert.equal(isMissingObject({code: 'NoSuchKey'}), true);
  assert.equal(isMissingObject({status: 500, code: 'InternalError'}), false);
});
