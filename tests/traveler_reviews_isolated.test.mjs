import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [policySource, profileSource, profileHtml] = await Promise.all([
  readFile(path.join(root, 'public/review-policy.js'), 'utf8'),
  readFile(path.join(root, 'public/my-trips.js'), 'utf8'),
  readFile(path.join(root, 'public/my-trips.html'), 'utf8'),
]);

const browserWindow = {};
vm.runInNewContext(policySource, { window: browserWindow });
const verifiedBookingReviews = browserWindow.LuxentiaReviewPolicy?.verifiedBookingReviews;
assert.equal(typeof verifiedBookingReviews, 'function', 'The profile must load the review display policy.');

const verified = {
  id: 'synthetic-verified-review',
  listing_name: 'Synthetic listing',
  body: 'Synthetic test-only review text.',
  review_verified: true,
  booking_verified: true,
};
const rejected = [
  { ...verified, review_verified: false },
  { ...verified, booking_verified: false },
  { ...verified, review_verified: 'true' },
  { ...verified, booking_verified: 1 },
  { review_verified: true },
  null,
  'not a review object',
];
const filtered = Array.from(verifiedBookingReviews([verified, ...rejected]));
assert.deepEqual(filtered, [verified], 'Only rows with explicit boolean review and booking verification may display.');
assert.deepEqual(Array.from(verifiedBookingReviews({ review_verified: true, booking_verified: true })), [], 'A non-array response must fail closed.');

assert.match(profileHtml, /<script src="\/_asset-versions\/[a-f0-9]{64}\/review-policy\.js" defer><\/script>\s*<script src="\/_asset-versions\/[a-f0-9]{64}\/my-trips\.js" defer><\/script>/,
  'The review policy must load before the profile renderer.');
assert.match(profileSource, /verifiedBookingReviews\?\.\(reviews\)/,
  'The profile renderer must apply the fail-closed review policy before rendering.');
assert.match(profileSource, /No reviews linked to verified bookings are available for this account yet\./,
  'The available-but-empty state must not claim unverified submissions were written.');

const reviewSection = profileHtml.match(/<section class="content-section" aria-labelledby="reviews-heading">([\s\S]*?)<\/section>/)?.[1];
assert.ok(reviewSection, 'The traveler profile must contain its Reviews section.');
assert.match(reviewSection, /Only reviews linked to a verified booking can appear here\./,
  'The section must explain the booking-verification requirement.');
assert.doesNotMatch(reviewSection, /<(?:form|button|input|textarea|select)\b/i,
  'No review submission controls may appear before verified-booking support exists.');
assert.doesNotMatch(profileSource, /\/account\/reviews|post\([^\n]*reviews/i,
  'The profile client must not offer a review submission API path.');

console.log('Isolated traveler review tests passed: verified-booking-only display, fail-closed empty states, truthful copy, and no submission path.');
