import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/catalog.js', import.meta.url), 'utf8');
const listingDetail = readFileSync(new URL('../public/listing-detail.html', import.meta.url), 'utf8');
const destinationDetail = readFileSync(new URL('../public/destination-detail.html', import.meta.url), 'utf8');
const start = source.indexOf('function verifiedArea(');
const end = source.indexOf('\nfunction listingUrl(', start);
assert(start >= 0 && end > start, 'Could not locate verifiedArea() in public/catalog.js.');
const helperSource = source.slice(start, end).trim();

function node(tag, className = '', value = '') {
  return {
    tagName: tag.toUpperCase(),
    className,
    id: '',
    textContent: value == null ? '' : String(value),
    children: [],
    append(child) { this.children.push(child); },
  };
}

const context = vm.createContext({ node });
vm.runInContext(`${helperSource}\nglobalThis.renderVerifiedArea = verifiedArea;`, context, { filename: 'public/catalog.js' });

function render(listing) {
  const area = context.renderVerifiedArea(listing, true);
  return {
    id: area.id,
    heading: area.children[0]?.textContent,
    status: area.children[1]?.textContent,
  };
}

const cases = [
  {
    name: 'verified real listing',
    listing: { isPlaceholder: false, isVerified: true },
    expected: { id: 'verified-badge', heading: 'Verified by Luxentia', status: 'Verified' },
  },
  {
    name: 'unverified real listing',
    listing: { isPlaceholder: false, isVerified: false },
    expected: { id: 'verified-badge', heading: 'Verification status', status: 'Not verified' },
  },
  {
    name: 'placeholder listing',
    listing: { isPlaceholder: true, isVerified: false },
    expected: {
      id: 'verified-badge',
      heading: 'Verification status',
      status: 'Not verified · placeholder listings cannot be verified.',
    },
  },
  {
    name: 'placeholder with contradictory verified flag',
    listing: { isPlaceholder: true, isVerified: true },
    expected: {
      id: 'verified-badge',
      heading: 'Verification status',
      status: 'Not verified · placeholder listings cannot be verified.',
    },
  },
];

for (const testCase of cases) {
  assert.deepEqual(render(testCase.listing), testCase.expected, testCase.name);
}

assert.match(listingDetail, /Only reviews with confirmed completed-stay proof and Luxentia approval appear here\./,
  'listing details explain the completed-stay and approval gate for public reviews');
assert.match(listingDetail, /does not save an item-level itinerary, check live availability, make a reservation or accept payment\./,
  'listing save copy distinguishes a trip idea from a real booking or payment');
assert.match(listingDetail, /does not check live availability, make a reservation, or accept payment/,
  'listing inquiry copy does not imply a reservation or checkout');
assert.match(listingDetail, /id="request-check-in"[\s\S]*?id="request-check-out"[\s\S]*?id="request-stay-party-size"/,
  'stay inquiries can capture a requested date range and guest count');
assert.match(listingDetail, /id="request-preferred-date"[\s\S]*?id="request-party-size"/,
  'experience inquiries can capture a preferred date and party size');
assert.match(listingDetail, /I agree that my name, email, message and any dates or party size I provide may be stored/,
  'the request form obtains consent for the optional trip details it stores');
assert.match(source, /const isPlaceholder = listing\.isPlaceholder === true;[\s\S]*?form\.hidden = isPlaceholder;[\s\S]*?if \(isPlaceholder\) return;/,
  'fictional sample detail pages never expose the request form or host inquiry CTA');
assert.match(source, /fetch\(`\/api\/directory\/listings\/\$\{encodeURIComponent\(listing\.slug\)\}\/inquiries`/,
  'real listing inquiries use the clean public listing slug in their local API route');
assert.match(source, /saveButton\.disabled = isPlaceholder;[\s\S]*?if \(isPlaceholder\) \{[\s\S]*?Fictional sample listings cannot be saved as real trip ideas\.[\s\S]*?\} else \{[\s\S]*?saveButton\.addEventListener\('click'/,
  'placeholder listing detail pages keep Save-to-trip disabled and attach no save handler');
assert.match(source, /const canonical = new URL\(listingUrl\(listing\), location\.origin\)\.href;[\s\S]*?url: canonical/,
  'listing canonicals and structured-data URLs use the normalized clean listing route');
assert.match(source, /caption\.replaceChildren\(node\('span', 'placeholder-label', 'Illustration placeholder only · original image unavailable\.'\)\)/,
  'failed catalog photos clear stale source credits and show an illustration-only caption');
assert.match(source, /const wrongCollection = routeCollection !== expectedCollection;[\s\S]*?noIndex: isPlaceholder \|\| wrongCollection/,
  'hydrated listing aliases with a mismatched collection remain noindex');
assert.match(destinationDetail, /live availability, booking and payment checkout are not connected\./,
  'destination trip-saving copy reflects current local capabilities');

console.log(`verifiedArea and detail trust regression tests passed: ${cases.map(testCase => testCase.name).join(', ')}; verified-only reviews and no checkout claims.`);
