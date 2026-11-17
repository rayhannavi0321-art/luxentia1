import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = file => readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
const [catalog, discover, dining, tours] = await Promise.all([
  read('catalog.js'), read('discover.html'), read('dining.html'), read('tours.html'),
]);

assert.match(catalog, /COLLECTION_TYPES\s*=\s*\{[^}]*stays:\s*\['stay'\][^}]*experiences:\s*\['experience',\s*'dining',\s*'tour'\][^}]*dining:\s*\['dining'\][^}]*tours:\s*\['tour'\]/,
  'Dedicated dining and tours pages must query only their matching listing types.');
assert.match(catalog, /No published dining listings are available yet\./);
assert.match(catalog, /No published tour listings are available yet\./);
assert.match(catalog, /if \(collectionPage && Object\.hasOwn\(COLLECTION_TYPES, collectionPage\.dataset\.catalogView\)\)/,
  'Collection rendering is limited to explicitly supported catalog views.');

for (const [html, view] of [[dining, 'dining'], [tours, 'tours']]) {
  assert.match(html, new RegExp(`data-catalog-view="${view}"`));
  assert.match(html, /Placeholder/);
  assert.match(html, /not ranked or boosted by payment/);
  assert.match(html, /completed-stay proof and Luxentia approval/);
  assert.match(html, /No .*availability|No .*prices|No schedules/);
}
assert.match(discover, /action="\/search" method="get"/);
assert.match(discover, /name="type"/);
assert.match(discover, /name="mood"/);
assert.match(discover, /data-catalog-view="destinations"/);
assert.match(discover, /Payment does not buy|No paid ranking/);
assert.match(discover, /completed-stay proof and Luxentia approval/);
assert.match(discover, /within 24 hours/);
assert.doesNotMatch(discover, /\b(?:\d+(?:\.\d+)?\s*\/\s*5|\d+\s+reviews|\$\s*\d+)\b/i,
  'The hub must not introduce made-up ratings, review counts, or prices.');

console.log('PASS discovery page regression checks: existing API-backed destination data, type-specific dining/tour filters, verified-review disclosures, and no invented ratings or prices.');
