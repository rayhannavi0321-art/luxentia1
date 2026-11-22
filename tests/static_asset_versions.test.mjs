import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPinnedAssets, pinStaticAssets } from '../scripts/pin-static-assets.mjs';
import { createEmbeddedAssets } from '../src/staging-assets.js';
import worker from '../src/worker.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(projectRoot, 'public');
const expectedSurfaces = [
  '404.html', '500.html', 'about.html', 'accessibility.html', 'admin-directory.html',
  'admin.html', 'contact.html', 'cookies.html', 'destination-detail.html', 'destinations.html',
  'directory.html', 'experiences.html', 'faq.html', 'host-login.html', 'host-portal.html',
  'how-we-choose.html', 'index.html', 'journal-article.html', 'journal.html', 'listing-detail.html',
  'my-trips.html', 'partners.html', 'review-form.html', 'review.html',
  'search.html', 'shared-trip.html', 'stays.html', 'terms.html',
].sort();
await assert.rejects(readFile(path.join(publicRoot, 'privacy.html')), { code: 'ENOENT' },
  'The unpublished privacy draft must not be bundled as a public static asset.');
const HASHED_PATH_RE = /^\/_asset-versions\/([a-f0-9]{64})(\/.*)$/i;
const ATTRIBUTE_RE = /\b(src|href)(\s*=\s*)(["'])(.*?)\3/i;
const TAG_RE = /<(?:script|link)\b[^>]*>/gi;

function extractAssetReferences(html) {
  return [...html.matchAll(TAG_RE)].flatMap(([tag]) => {
    const attribute = tag.match(ATTRIBUTE_RE);
    if (!attribute) return [];
    let url;
    try { url = new URL(attribute[4], 'https://luxentia-static-assets.invalid'); }
    catch { return []; }
    return url.origin === 'https://luxentia-static-assets.invalid' && /\.(?:js|css)$/i.test(url.pathname)
      ? [{ tag, value: attribute[4], url }]
      : [];
  });
}

async function readPinnedAsset(root, url) {
  const pathname = decodeURIComponent(url.pathname);
  const match = pathname.match(HASHED_PATH_RE);
  assert.ok(match, `Expected a content-hashed asset URL, got ${pathname}`);
  const file = path.join(root, pathname.slice(1));
  const bytes = await readFile(file);
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(digest, match[1], `Content must match the hash in ${pathname}`);
  return bytes;
}

async function testTwoReleaseOverlap() {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'luxentia-asset-version-'));
  try {
    await mkdir(path.join(tempRoot, 'vendor'), { recursive: true });
    const legacyHtml = '<!doctype html><script src="/app.js?mode=old"></script><link rel="stylesheet" href="/vendor/site.css#theme">';
    const appV1 = 'window.assetVersion = "release-one";';
    const cssV1 = 'body { color: #18251f; }';
    await writeFile(path.join(tempRoot, 'index.html'), legacyHtml);
    await writeFile(path.join(tempRoot, 'app.js'), appV1);
    await writeFile(path.join(tempRoot, 'vendor', 'site.css'), cssV1);

    const first = await pinStaticAssets({ publicRoot: tempRoot });
    assert.equal(first.htmlSurfaces, 1);
    assert.equal(first.references, 2);
    assert.equal(first.changedReferences, 2);
    const releaseOneHtml = await readFile(path.join(tempRoot, 'index.html'), 'utf8');
    const releaseOneRefs = extractAssetReferences(releaseOneHtml);
    assert.equal(releaseOneRefs.length, 2);
    assert.equal(releaseOneRefs[0].url.search, '?mode=old', 'Query strings are preserved.');
    assert.equal(releaseOneRefs[1].url.hash, '#theme', 'Fragments are preserved.');
    assert.equal((await readPinnedAsset(tempRoot, releaseOneRefs[0].url)).toString(), appV1);
    assert.equal((await readPinnedAsset(tempRoot, releaseOneRefs[1].url)).toString(), cssV1);

    // At the one-time cutover, pre-existing cached HTML still points at stable URLs;
    // their source files are not renamed or removed while the new HTML is pinned.
    assert.match(legacyHtml, /src="\/app\.js\?mode=old"/);
    assert.equal(await readFile(path.join(tempRoot, 'app.js'), 'utf8'), appV1);
    assert.equal(await readFile(path.join(tempRoot, 'vendor', 'site.css'), 'utf8'), cssV1);

    const appV2 = 'window.assetVersion = "release-two";';
    const cssV2 = 'body { color: #26382f; }';
    await writeFile(path.join(tempRoot, 'app.js'), appV2);
    await writeFile(path.join(tempRoot, 'vendor', 'site.css'), cssV2);
    // A normal next build starts from the prior pinned HTML. The builder resolves
    // each logical source path, creates new hashes, and leaves release one intact.
    await pinStaticAssets({ publicRoot: tempRoot });
    const releaseTwoHtml = await readFile(path.join(tempRoot, 'index.html'), 'utf8');
    const releaseTwoRefs = extractAssetReferences(releaseTwoHtml);
    assert.equal(releaseTwoRefs.length, 2);
    assert.notEqual(releaseTwoRefs[0].url.pathname, releaseOneRefs[0].url.pathname);
    assert.notEqual(releaseTwoRefs[1].url.pathname, releaseOneRefs[1].url.pathname);
    assert.equal((await readPinnedAsset(tempRoot, releaseTwoRefs[0].url)).toString(), appV2);
    assert.equal((await readPinnedAsset(tempRoot, releaseTwoRefs[1].url)).toString(), cssV2);
    const currentCheck = await checkPinnedAssets({ publicRoot: tempRoot });
    assert.equal(currentCheck.references, 2);
    await writeFile(path.join(tempRoot, 'index.html'), legacyHtml);
    await assert.rejects(checkPinnedAssets({ publicRoot: tempRoot }), /not pinned to the current source bytes/);

    // Simulate an old tab and a rollback to release one after release two exists.
    for (const oldRef of releaseOneRefs) {
      assert.ok(await readPinnedAsset(tempRoot, oldRef.url));
    }
    await writeFile(path.join(tempRoot, 'index.html'), releaseOneHtml);
    const rolledBackRefs = extractAssetReferences(await readFile(path.join(tempRoot, 'index.html'), 'utf8'));
    assert.deepEqual(rolledBackRefs.map(ref => ref.url.pathname), releaseOneRefs.map(ref => ref.url.pathname));
    assert.equal((await readPinnedAsset(tempRoot, rolledBackRefs[0].url)).toString(), appV1);
    assert.equal((await readPinnedAsset(tempRoot, rolledBackRefs[1].url)).toString(), cssV1);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function testMappedReleaseOverlap() {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'luxentia-mapped-assets-'));
  const fixturePublic = path.join(tempRoot, 'public');
  try {
    await cp(publicRoot, fixturePublic, { recursive: true });
    const previousHtml = new Map();
    const previousReferences = new Map();
    const logicalAssetPaths = new Set();
    let previousReferenceCount = 0;

    for (const filename of expectedSurfaces) {
      const html = await readFile(path.join(fixturePublic, filename), 'utf8');
      previousHtml.set(filename, html);
      const refs = extractAssetReferences(html);
      previousReferences.set(filename, refs);
      previousReferenceCount += refs.length;
      for (const ref of refs) {
        const match = ref.url.pathname.match(HASHED_PATH_RE);
        assert.ok(match, `${filename} must use a hashed URL before the next release`);
        logicalAssetPaths.add(match[2]);
        await readPinnedAsset(fixturePublic, ref.url);
      }
    }
    assert.equal(previousReferenceCount, 105);
    assert.equal(logicalAssetPaths.size, 31);

    for (const logicalPath of logicalAssetPaths) {
      const source = path.join(fixturePublic, logicalPath.slice(1));
      const original = await readFile(source);
      await writeFile(source, Buffer.concat([original, Buffer.from('\n/* release-two overlap fixture */\n')]));
    }

    const built = await pinStaticAssets({ publicRoot: fixturePublic });
    assert.deepEqual(built, {
      htmlSurfaces: 29,
      references: 105,
      uniqueAssets: 31,
      changedReferences: 105,
      changedHtmlFiles: 29,
    });
    const currentCheck = await checkPinnedAssets({ publicRoot: fixturePublic });
    assert.equal(currentCheck.references, 105);

    let currentReferenceCount = 0;
    for (const filename of expectedSurfaces) {
      const html = await readFile(path.join(fixturePublic, filename), 'utf8');
      const currentRefs = extractAssetReferences(html);
      const previousRefs = previousReferences.get(filename);
      assert.equal(currentRefs.length, previousRefs.length, `${filename} keeps the same number of asset references`);
      for (let index = 0; index < currentRefs.length; index += 1) {
        assert.notEqual(currentRefs[index].url.pathname, previousRefs[index].url.pathname,
          `${filename} must point at new bytes for reference ${index + 1}`);
        await readPinnedAsset(fixturePublic, currentRefs[index].url);
        await readPinnedAsset(fixturePublic, previousRefs[index].url);
        currentReferenceCount += 1;
      }
    }
    assert.equal(currentReferenceCount, 105);

    // Roll back every mapped HTML page while release-two files remain present.
    for (const filename of expectedSurfaces) {
      await writeFile(path.join(fixturePublic, filename), previousHtml.get(filename));
    }
    let rollbackReferenceCount = 0;
    for (const filename of expectedSurfaces) {
      const rollbackHtml = await readFile(path.join(fixturePublic, filename), 'utf8');
      const rollbackRefs = extractAssetReferences(rollbackHtml);
      const previousRefs = previousReferences.get(filename);
      assert.deepEqual(rollbackRefs.map(ref => ref.url.pathname), previousRefs.map(ref => ref.url.pathname),
        `${filename} rollback restores its previous asset URLs`);
      for (const ref of rollbackRefs) {
        await readPinnedAsset(fixturePublic, ref.url);
        rollbackReferenceCount += 1;
      }
    }
    assert.equal(rollbackReferenceCount, 105);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

const pinned = await checkPinnedAssets({ publicRoot });
assert.equal(pinned.references, 105, 'All mapped JS/CSS references must be version-pinned.');
assert.equal(pinned.htmlSurfaces, 29, 'All mapped HTML surfaces must be covered.');
assert.deepEqual((await (async () => {
  const { readdir } = await import('node:fs/promises');
  const names = (await readdir(publicRoot)).filter(name => name.endsWith('.html')).sort();
  return names;
})()), expectedSurfaces, 'The current HTML surface list must match Oggy’s mapping.');

let verifiedReferences = 0;
const { readdir } = await import('node:fs/promises');
for (const filename of expectedSurfaces) {
  const html = await readFile(path.join(publicRoot, filename), 'utf8');
  const refs = extractAssetReferences(html);
  for (const ref of refs) {
    await readPinnedAsset(publicRoot, ref.url);
    verifiedReferences += 1;
  }
}
assert.equal(verifiedReferences, 105);
const embeddedAssets = createEmbeddedAssets();
const uniquePinnedUrls = new Map();
for (const filename of expectedSurfaces) {
  const html = await readFile(path.join(publicRoot, filename), 'utf8');
  for (const ref of extractAssetReferences(html)) uniquePinnedUrls.set(ref.url.pathname, ref.url);
}
assert.equal(uniquePinnedUrls.size, 31, 'All 31 distinct current JS/CSS URLs must be covered.');
for (const [pathname, url] of uniquePinnedUrls) {
  const request = new Request(`https://static-assets.invalid${pathname}${url.search}`);
  const response = await embeddedAssets.fetch(request);
  assert.equal(response.status, 200, `Static asset handler must serve ${pathname}`);
  const servedBytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(servedBytes, await readPinnedAsset(publicRoot, url), `Static asset bytes must match ${pathname}`);
  const workerResponse = await worker.fetch(request, { ASSETS: embeddedAssets }, {});
  assert.equal(workerResponse.status, 200, `Worker ASSETS delegation must serve ${pathname}`);
  assert.deepEqual(Buffer.from(await workerResponse.arrayBuffer()), servedBytes, `Worker response bytes must match ${pathname}`);
}
await testTwoReleaseOverlap();
await testMappedReleaseOverlap();
console.log('PASS static asset version tests: 105 references / 29 HTML surfaces / 31 distinct URLs, embedded and Worker ASSETS serving, SHA-256 URL/body agreement, and all-page old-release/rollback overlap.');
