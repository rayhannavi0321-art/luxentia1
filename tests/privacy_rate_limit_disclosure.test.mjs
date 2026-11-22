import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../docs/privacy-draft.html', import.meta.url), 'utf8');
const section = html.match(/<section class="content-section"><h2>Analytics and browser storage<\/h2>([\s\S]*?)<\/section>/)?.[1];
assert.ok(section, 'The privacy notice must include its analytics and browser storage section.');

const dailyCountsAt = section.indexOf('listing views are stored as daily counts by listing and day');
const rateLimitKeyAt = section.indexOf('pseudonymous hash derived from the request IP, listing ID and rate-limit purpose');
assert.ok(dailyCountsAt >= 0, 'Disclose daily aggregate listing-view counts.');
assert.ok(rateLimitKeyAt > dailyCountsAt, 'Keep rate-limit key disclosure separate from the preceding daily-count disclosure.');
assert.match(section, /stored with rate-limit counters and timestamps/i);
assert.match(section, /plain IP is not stored in the rate-limit table/i);
assert.match(section, /Rows older than roughly 24 hours become eligible for pruning, which happens opportunistically when another rate-limit request arrives/i);
assert.match(section, /no scheduled deletion or guaranteed expiry deadline/i);
assert.match(section, /rate-limit data is separate from daily aggregate view counts/i);
assert.doesNotMatch(html, /short-lived/i, 'Do not describe retained rate-limit keys as short-lived.');

console.log('Privacy rate-limit disclosure test passed: pseudonymous key, stored fields, plain-IP exclusion, separate daily counts, and opportunistic pruning without a guaranteed deadline.');
