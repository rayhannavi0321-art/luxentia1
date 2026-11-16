import assert from 'node:assert/strict';
import { buildListingInquiryNotes } from '../src/booking-intent.js';

const message = 'Please share details about this place and the best way to reach me.';
const run = overrides => buildListingInquiryNotes({
  listingType: 'stay', checkIn: '', checkOut: '', preferredDate: '', partySize: '', message, today: '2029-01-01', ...overrides,
});

const plainStay = run({});
assert.equal(plainStay.ok, true);
assert.equal(plainStay.hasTripDetails, false);
assert.equal(plainStay.notes, message);

const stay = run({ checkIn: '2030-02-10', checkOut: '2030-02-14', partySize: '3' });
assert.equal(stay.ok, true);
assert.equal(stay.hasTripDetails, true);
assert.match(stay.notes, /Requested stay dates \(not availability\): check-in 2030-02-10; check-out 2030-02-14; guests 3\./);
assert.match(stay.notes, /Traveler message: Please share details/);

for (const testCase of [
  { checkIn: '2030-02-10', checkOut: '', partySize: '3' },
  { checkIn: '', checkOut: '2030-02-14', partySize: '3' },
  { checkIn: '2030-02-10', checkOut: '2030-02-14', partySize: '' },
  { checkIn: '2030-02-30', checkOut: '2030-03-02', partySize: '2' },
  { checkIn: '2028-12-31', checkOut: '2029-01-02', partySize: '2' },
  { checkIn: '2030-02-14', checkOut: '2030-02-10', partySize: '2' },
  { checkIn: '2030-02-10', checkOut: '2030-02-14', partySize: '0' },
  { checkIn: '2030-02-10', checkOut: '2030-02-14', partySize: '21' },
  { preferredDate: '2030-02-11', checkIn: '2030-02-10', checkOut: '2030-02-14', partySize: '2' },
]) {
  assert.equal(run(testCase).ok, false, `Invalid stay request was accepted: ${JSON.stringify(testCase)}`);
}

const experience = run({ listingType: 'experience', preferredDate: '2030-02-11', partySize: '5' });
assert.equal(experience.ok, true);
assert.match(experience.notes, /Requested date \(not availability\): 2030-02-11; party size 5\./);
assert.equal(run({ listingType: 'experience', preferredDate: '2030-02-11', partySize: '' }).ok, false);
assert.equal(run({ listingType: 'experience', preferredDate: '2028-12-31', partySize: '5' }).ok, false);
assert.equal(run({ listingType: 'experience', preferredDate: '2030-02-11', partySize: '21' }).ok, false);
assert.equal(run({ listingType: 'experience', preferredDate: '2030-02-11', partySize: '2', checkIn: '2030-02-11' }).ok, false);
assert.equal(run({ listingType: 'stay', message: 'Too short.' }).ok, false);
assert.equal(run({ listingType: 'unknown', preferredDate: '2030-02-11', partySize: '2' }).ok, false);

console.log('Listing inquiry request tests passed: stays, experiences, date ordering, future dates, party-size bounds, partial inputs, and no-booking note formatting.');
