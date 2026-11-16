import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createEmbeddedAssets } from '../src/staging-assets.js';

const HOST = 'luxentia-staging.luxentia-staging.workers.dev';
const ORIGIN = `https://${HOST}`;
const env = { LUXENTIA_STAGING: 'synthetic-only' };
const appUrl = process.argv[2]
  ? pathToFileURL(process.argv[2]).href
  : pathToFileURL(new URL('../src/worker.staging.js', import.meta.url).pathname).href;
const { default: stagingWorker } = await import(appUrl);
const assets = createEmbeddedAssets();

async function request(path, options = {}, bindings = env, origin = ORIGIN) {
  return stagingWorker.fetch(new Request(`${origin}${path}`, options), bindings, {});
}

const wrongHost = await request('/about', {}, env, 'https://example.invalid');
assert.equal(wrongHost.status, 503);
assert.match(wrongHost.headers.get('x-robots-tag') || '', /noindex/);
const wrongMarker = await request('/about', {}, { LUXENTIA_STAGING: 'production' });
assert.equal(wrongMarker.status, 503);
assert.match(wrongMarker.headers.get('x-robots-tag') || '', /noindex/);

const robots = await request('/robots.txt');
assert.equal(robots.status, 200);
assert.match(await robots.text(), /User-agent: \*\nDisallow: \/\n/);
assert.match(robots.headers.get('x-robots-tag') || '', /noindex/);
assert.match(robots.headers.get('content-type') || '', /text\/plain/);
const robotsHead = await request('/robots.txt', { method: 'HEAD' });
assert.equal(robotsHead.status, 200);
assert.equal(await robotsHead.text(), '');
const sitemap = await request('/sitemap.xml');
assert.equal(sitemap.status, 200);
assert.match(sitemap.headers.get('content-type') || '', /application\/xml/);
assert.doesNotMatch(await sitemap.text(), /<url>/);
assert.match(sitemap.headers.get('x-robots-tag') || '', /noindex/);
const encodedSitemap = await request('/%73itemap%2exml');
assert.equal(encodedSitemap.status, 200);
assert.doesNotMatch(await encodedSitemap.text(), /<url>/);
assert.match(encodedSitemap.headers.get('x-robots-tag') || '', /noindex/);

const image = await assets.fetch(new Request(`${ORIGIN}/forest-retreat.webp`));
assert.equal(image.status, 200);
assert.match(image.headers.get('content-type') || '', /^image\/webp/);
assert.deepEqual(Buffer.from(await image.arrayBuffer()), await readFile(new URL('../public/forest-retreat.webp', import.meta.url)));
const imageHead = await assets.fetch(new Request(`${ORIGIN}/forest-retreat.webp`, { method: 'HEAD' }));
assert.equal(imageHead.status, 200);
assert.equal(await imageHead.text(), '');
assert.equal(imageHead.headers.get('content-length'), String((await readFile(new URL('../public/forest-retreat.webp', import.meta.url))).byteLength));
const textAsset = await assets.fetch(new Request(`${ORIGIN}/app.js`));
assert.equal(textAsset.status, 200);
assert.match(textAsset.headers.get('content-type') || '', /^text\/javascript/);
assert.match(await textAsset.text(), /Luxentia|function|const/);
const missing = await assets.fetch(new Request(`${ORIGIN}/missing-staging-test-asset`));
assert.equal(missing.status, 404);
assert.equal(await missing.text(), '');
const missingHead = await assets.fetch(new Request(`${ORIGIN}/missing-staging-test-asset`, { method: 'HEAD' }));
assert.equal(missingHead.status, 404);
assert.equal(await missingHead.text(), '');
const methodNotAllowed = await assets.fetch(new Request(`${ORIGIN}/about`, { method: 'POST' }));
assert.equal(methodNotAllowed.status, 405);

const delegatedPage = await request('/about');
assert.equal(delegatedPage.status, 200);
assert.match(delegatedPage.headers.get('content-type') || '', /text\/html/);
assert.match(delegatedPage.headers.get('x-robots-tag') || '', /noindex/);
assert.match(await delegatedPage.text(), /Luxentia/);

let actualBindingCalled = false;
const actualBinding = { fetch: async request => {
  actualBindingCalled = true;
  assert.equal(new URL(request.url).pathname, '/about');
  return new Response('<!doctype html><title>Actual ASSETS binding</title>', {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
} };
const withActualBinding = await request('/about', {}, { ...env, ASSETS: actualBinding });
assert.equal(withActualBinding.status, 200);
assert.equal(actualBindingCalled, true);
assert.match(await withActualBinding.text(), /Actual ASSETS binding/);

console.log('PASS staging embedded asset and boundary tests (offline; no providers called).');
