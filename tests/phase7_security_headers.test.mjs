import assert from 'node:assert/strict';
import worker from '../src/worker.js';

const securityHeaders = [
  ['x-content-type-options', 'nosniff'],
  ['x-frame-options', 'DENY'],
  ['referrer-policy', 'strict-origin-when-cross-origin'],
  ['permissions-policy', 'camera=(), microphone=(), geolocation=()'],
  ['cross-origin-opener-policy', 'same-origin'],
];

const apiResponse = await worker.fetch(new Request('https://luxentia.test/api/destinations'));
assert.equal(apiResponse.status, 200);
for (const [name, value] of securityHeaders) assert.equal(apiResponse.headers.get(name), value, `API response includes ${name}.`);
assert.equal(apiResponse.headers.get('strict-transport-security'), 'max-age=31536000', 'HTTPS API responses emit one-year HSTS.');
assert.match(apiResponse.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);

const staticResponse = await worker.fetch(new Request('https://luxentia.test/contact'), {
  ASSETS: { async fetch() { return new Response('<!doctype html><title>synthetic</title>', { headers: { 'content-type': 'text/html; charset=utf-8' } }); } },
});
assert.equal(staticResponse.status, 200);
for (const [name, value] of securityHeaders) assert.equal(staticResponse.headers.get(name), value, `Static response includes ${name}.`);
assert.equal(staticResponse.headers.get('strict-transport-security'), 'max-age=31536000', 'HTTPS static HTML receives HSTS.');

const httpResponse = await worker.fetch(new Request('http://luxentia.test/api/destinations'));
assert.equal(httpResponse.status, 200);
assert.equal(httpResponse.headers.get('strict-transport-security'), null, 'HSTS is not emitted for local HTTP development.');
for (const [name, value] of securityHeaders) assert.equal(httpResponse.headers.get(name), value, `HTTP API response includes ${name}.`);

console.log('Phase 7 sampled security-header tests passed: API and static headers, HTTPS-only HSTS, and local HTTP exception.');
