import assert from 'node:assert/strict';

const base = (process.env.BASE_URL || 'http://127.0.0.1:8791').replace(/\/$/, '');
async function get(path) {
  const response = await fetch(`${base}${path}`);
  const body = await response.text();
  return { response, body };
}

const pageStart = performance.now();
const [page, client, css, allResponse, staysResponse, maldivesResponse, destinationsResponse, sitemap] = await Promise.all([
  get('/search'), get('/search-results.js'), get('/search.css'),
  get('/api/directory/listings'), get('/api/directory/listings?type=stay'),
  get('/api/directory/listings?destination=maldives'), get('/api/directory/destinations'), get('/sitemap.xml'),
]);

assert.equal(page.response.status, 200, 'clean /search route should serve the search page');
assert.match(page.body, /name="robots" content="noindex, follow"/, 'results page must be noindex');
assert.match(page.body, /src="\/_asset-versions\/[a-f0-9]{64}\/search-results\.js"/, 'page must point to the content-pinned local results module');
assert.equal(client.response.status, 200, 'search client module should be served');
assert.equal(css.response.status, 200, 'search stylesheet should be served');
assert.match(page.response.headers.get('content-security-policy') || '', /img-src[^;]*https:\/\/tile\.openstreetmap\.org/, 'Worker CSP should allow only the standard OSM tile origin for external images');
assert.match(client.body, /strict-origin-when-cross-origin/, 'map tile requests must not expose query filters in Referer');

for (const [name, result] of [['all listings', allResponse], ['stays', staysResponse], ['Maldives listings', maldivesResponse], ['destinations', destinationsResponse], ['sitemap', sitemap]]) {
  assert.equal(result.response.status, 200, `${name} API/route should return 200`);
}
const allListings = JSON.parse(allResponse.body).listings;
const stays = JSON.parse(staysResponse.body).listings;
const maldives = JSON.parse(maldivesResponse.body).listings;
const destinations = JSON.parse(destinationsResponse.body).destinations;
assert.equal(allListings.length, 18, 'current local catalogue should return 18 sample listings');
assert.ok(allListings.every(item => item.isPlaceholder === true && item.isVerified === false), 'all Phase 1 records must remain clearly fictional and unverified');
assert.equal(new Set(allListings.map(item => item.destination?.slug)).size, 3, 'sample records should span the three Phase 1 destinations');
assert.equal(stays.length, 6, 'existing type filter should return six stays');
assert.ok(stays.every(item => item.type === 'stay'));
assert.equal(maldives.length, 6, 'existing destination filter should return six Maldives listings');
assert.equal(destinations.length, 3, 'destination suggestion source should return three destinations');
assert.doesNotMatch(sitemap.body, /\/search|amalfi-sample|maldives-sample|ubud-sample/, 'search page and placeholder detail pages must stay out of the sitemap');

const apiElapsed = allResponse.response.headers.get('server-timing') || '';
const elapsedMs = Math.round(performance.now() - pageStart);
assert.ok(elapsedMs < 1000, `local page/assets/API group took ${elapsedMs}ms, expected under 1 second`);
console.log(`search API smoke passed: /search + assets 200; 18 fictional unverified listings / 3 destinations; filters and sitemap verified; parallel local response group ${elapsedMs}ms.`);
