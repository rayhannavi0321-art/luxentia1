import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildListingIdeaPayload, emptyStateMessage, filterListings, listingImagePresentation, sortListings, tilePoint } from '../public/search-results.js';

const sample = [
  {
    slug: 'ubud-supper', title: 'Supper in Ubud', type: 'dining',
    destination: { slug: 'ubud', name: 'Ubud', region: 'Bali', country: 'Indonesia', latitude: -8.5069, longitude: 115.2625 },
    moods: [{ slug: 'indulgent', label: 'Indulgent' }], tags: [{ slug: 'culinary', label: 'Culinary' }],
  },
  {
    slug: 'amalfi-stay', title: 'A quiet Amalfi stay', type: 'stay',
    destination: { slug: 'amalfi-coast', name: 'Amalfi Coast', region: 'Campania', country: 'Italy', latitude: 40.6281, longitude: 14.4847 },
    moods: [{ slug: 'unhurried', label: 'Unhurried' }, { slug: 'romantic', label: 'Romantic' }], tags: [{ slug: 'slow-travel', label: 'Slow travel' }],
  },
  {
    slug: 'maldives-snorkel', title: 'Reef snorkel', type: 'experience',
    destination: { slug: 'maldives', name: 'Maldives', region: 'Indian Ocean', country: 'Maldives', latitude: 3.2028, longitude: 73.2207 },
    moods: [{ slug: 'adventurous', label: 'Adventurous' }], tags: [{ slug: 'nature', label: 'Nature' }],
  },
];

assert.deepEqual(listingImagePresentation({ title: 'Kyoto stay', isPlaceholder: false, media: [] }), {
  src: '/directory-placeholder.svg',
  alt: 'Illustration placeholder only; not a photograph of Kyoto stay.',
  caption: 'Illustration placeholder only · not a listing photo.',
}, 'a listing without a usable photo is not presented as though it has one');
assert.equal(listingImagePresentation({ title: 'Kyoto stay', isPlaceholder: false, media: [{ url: '/directory-placeholder.svg', isPlaceholder: true }] }).caption,
  'Sample illustration only · not a photograph.', 'placeholder-marked media remains explicitly an illustration');
assert.equal(listingImagePresentation({ title: 'Kyoto stay', isPlaceholder: false, media: [{ url: 'https://outside.example/photo.jpg' }] }).caption,
  'Illustration placeholder only · not a listing photo.', 'unsafe external image URLs use the truthful illustration fallback');
assert.equal(listingImagePresentation({ title: 'Local stay', isPlaceholder: false, media: [{ url: '/media/local.jpg' }] }).caption,
  'Directory image preview.', 'safe local listing media keeps its image caption');

assert.deepEqual(buildListingIdeaPayload({ title: 'Cliffside rooms', destination: { name: 'Amalfi Coast' }, isPlaceholder: false }),
  { destination: 'Amalfi Coast', date: '', style: 'Listing: Cliffside rooms' }, 'real listing saves as a destination trip idea');
assert.equal(buildListingIdeaPayload({ title: 'Fictional room', destination: { name: 'Amalfi Coast' }, isPlaceholder: true }), null,
  'fictional placeholder listings cannot be saved as real trip ideas');
assert.equal(buildListingIdeaPayload({ title: 'Unnamed destination listing', destination: {}, isPlaceholder: false }), null,
  'trip idea saving requires a real title and destination');
assert.equal(buildListingIdeaPayload({ title: 'x'.repeat(100), destination: { name: 'A place' }, isPlaceholder: false }).style.length, 60,
  'listing idea text respects the existing 60-character trip-style limit');

assert.equal(filterListings(sample, { destination: 'Bali' }).length, 1, 'destination filter matches region text');
assert.equal(filterListings(sample, { destination: 'amalfi-coast', type: 'stay' })[0].slug, 'amalfi-stay', 'destination slugs and type filters work together');
assert.equal(filterListings(sample, { mood: 'quiet' })[0].slug, 'amalfi-stay', 'quiet maps to unhurried/slow-travel labels');
assert.equal(filterListings(sample, { mood: 'foodie' })[0].slug, 'ubud-supper', 'foodie maps to culinary/indulgent metadata');
assert.equal(filterListings(sample, { mood: 'adventurous' })[0].slug, 'maldives-snorkel', 'adventurous mood filter works');
assert.equal(filterListings(sample, { mood: 'family' }).length, 0, 'empty mood filters do not fabricate matches');
assert.equal(filterListings(sample, { type: 'tour' }).length, 0, 'empty type filters do not fabricate matches');

const fictionalCatalog = [{ slug: 'synthetic-sample', isPlaceholder: true }];
const publishedCatalog = [{ slug: 'synthetic-published', isPlaceholder: false }];
assert.match(emptyStateMessage(fictionalCatalog, { mood: 'family' }), /fictional sample listings.*do not represent live inventory/i,
  'placeholder-only family empty state explains that samples are fictional');
assert.match(emptyStateMessage(publishedCatalog, { mood: 'family' }), /Try another destination or mood.*does not check date availability/i,
  'published-listing empty state offers useful next steps without calling inventory fictional');
assert.doesNotMatch(emptyStateMessage(publishedCatalog, { mood: 'family' }), /sample|fictional/i,
  'published-listing empty state does not imply real places are samples');
assert.doesNotMatch(emptyStateMessage([...fictionalCatalog, ...publishedCatalog], { mood: 'family' }), /sample|fictional/i,
  'mixed catalogs do not mislabel published listings as fictional samples');
assert.match(emptyStateMessage([], {}), /no published listings available/i,
  'empty directory retains its no-published-listings message');

const editorial = sortListings(sample).map(item => item.slug);
assert.deepEqual(editorial, ['amalfi-stay', 'maldives-snorkel', 'ubud-supper'], 'default editorial sequence uses explicit destination/type rules');
assert.deepEqual(sortListings(sample, 'title').map(item => item.title), ['A quiet Amalfi stay', 'Reef snorkel', 'Supper in Ubud'], 'alphabetical sort is available');
const paidFlagOrder = sortListings(sample.map(item => ({ ...item, paidPlacement: Math.random() }))).map(item => item.slug);
assert.deepEqual(paidFlagOrder, editorial, 'payment-related fields do not influence ranking');

const zero = tilePoint(0, 0, 2);
assert.equal(zero.x, 512, 'equator/prime meridian projects to the world center');
assert.equal(zero.y, 512, 'equator/prime meridian projects to the world center');
assert.equal(zero.worldSize, 1024, 'zoom-2 tile grid uses the expected world pixel width');
assert.equal(tilePoint(91, 181, 2), null, 'invalid geographic coordinates are rejected');

const [page, script, localConfig, homeScript, homePage, appScript] = await Promise.all([
  readFile(new URL('../public/search.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/search-results.js', import.meta.url), 'utf8'),
  readFile(new URL('../wrangler.local.jsonc', import.meta.url), 'utf8'),
  readFile(new URL('../public/search-home.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
]);
assert.match(page, /name="robots" content="noindex, follow"/, 'search filters are noindex');
assert.match(page, /<option value="editorial">Destination &amp; type order<\/option>/, 'default sort label describes its deterministic destination/type sequence');
assert.match(page, /fixed destination and listing-type sequence, then sorts by name/, 'ranking note describes the actual default order');
assert.match(page, /src="\/_asset-versions\/[a-f0-9]{64}\/search-results\.js"/, 'search page loads the content-pinned local results module');
assert.match(page, /src="\/_asset-versions\/[a-f0-9]{64}\/notebook-key\.js" defer/, 'search page loads the content-pinned guest notebook credential helper');
assert.match(page, /Live inventory, reservations and payment checkout are not connected yet\./, 'search states current booking/payment availability honestly');
assert.match(localConfig, /"run_worker_first"\s*:\s*true/, 'local Worker routes search requests through its worker-first asset handler');
assert.match(script, /referrerPolicy = 'strict-origin-when-cross-origin'/, 'OSM tiles send only the site origin cross-origin');
assert.match(script, /Destination & type order/, 'live result status describes the actual default ordering');
assert.doesNotMatch(script, /Editorial curation/, 'live result status does not overstate a fixed sort rule as editorial judgment');
assert.match(script, /mapTiles\.append\(image\)/, 'the map builds only its current viewport tile nodes');
assert.match(homePage, /id="planner-search" type="button"/, 'Find places is a separate non-submit button');
assert.match(homePage, /class="button planner-save" type="submit"/, 'Save this trip remains the planner submit button');
assert.match(homePage, /href="\/destinations\/amalfi-coast"/, 'featured destination opens its clean destination page');
assert.match(homePage, /href="\/destinations\/ubud"/, 'Ubud featured card opens its canonical D1 destination page');
assert.doesNotMatch(homePage, /<article class="destination-card"[^>]*role="button"/, 'featured cards do not nest links in a faux button');
assert.match(homeScript, /searchButton\.addEventListener\('click', goToSearch\)/, 'the explicit search button opens the results page');
assert.doesNotMatch(homeScript, /planner\.addEventListener\('submit'/, 'search code does not intercept the save submit');
assert.match(appScript, /querySelectorAll\('\.destination-plan'\)/, 'the separate plan button still starts the trip planner');
assert.match(homeScript, /window\.location\.assign\(`\/search\?/, 'homepage search submits shareable filter parameters');
assert.match(appScript, /await api\('\/plans'/, 'the existing trip notebook POST handler remains active');
assert.match(script, /fetch\('\/api\/plans'/, 'search-card trip ideas use the existing browser notebook endpoint');
assert.match(script, /No availability, booking or payment was checked\./, 'save confirmation does not imply an availability or checkout result');

console.log('search results tests passed: filters, non-payment ordering, tile projection, noindex and homepage integration hooks.');
