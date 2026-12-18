import assert from 'node:assert/strict';
import test from 'node:test';

import edgeApi from '../edge/api.js';

test('/replay redirects to the static homepage', async () => {
  const response = await edgeApi.fetch(new Request('https://bridgetap.bond/replay'));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), 'https://bridgetap.bond/');
});

test('/replay/<uuid> redirects into the SPA query route', async () => {
  const id = 'f2b2e257-a8f2-4cf7-b5fc-b9f070d23f24';
  const response = await edgeApi.fetch(
    new Request('https://bridgetap.bond/replay/' + id)
  );
  assert.equal(response.status, 302);
  assert.equal(
    response.headers.get('location'),
    'https://bridgetap.bond/?replay=' + id
  );
});

test('unknown routes remain 404', async () => {
  const response = await edgeApi.fetch(new Request('https://bridgetap.bond/not-found'));
  assert.equal(response.status, 404);
});
