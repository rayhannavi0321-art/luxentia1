import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../public/analytics.js', import.meta.url), 'utf8');
const storage = {
  value: null,
  failEssentialWrite: false,
  getItem(key) { assert.equal(key, 'luxentia-storage-notice-v1'); return this.value; },
  setItem(key, value) {
    assert.equal(key, 'luxentia-storage-notice-v1');
    if (this.failEssentialWrite && value === 'essential-only') throw new Error('Storage write blocked');
    this.value = value;
  },
};
const session = {
  value: null,
  failWrites: false,
  getItem(key) { assert.equal(key, 'luxentia-analytics-revoked-session-v1'); return this.value; },
  setItem(key, value) { assert.equal(key, 'luxentia-analytics-revoked-session-v1'); if (this.failWrites) throw new Error('Session storage blocked'); this.value = value; },
  removeItem(key) { assert.equal(key, 'luxentia-analytics-revoked-session-v1'); if (this.failWrites) throw new Error('Session storage blocked'); this.value = null; },
};
const requests = [];
const context = {
  window: {},
  localStorage: storage,
  sessionStorage: session,
  fetch: async (url, options) => {
    requests.push({ url, options });
    return { ok: true };
  },
};
runInNewContext(source, context);

assert.equal(await context.window.LuxentiaAnalytics.track('search', 'home'), false,
  'Unknown consent state must keep optional event tracking off.');
assert.equal(requests.length, 0, 'No event request is sent before a choice.');

storage.value = 'essential-only';
assert.equal(await context.window.LuxentiaAnalytics.track('inquiry', 'contact'), false,
  'Use essential only must suppress optional inquiry tracking.');
assert.equal(requests.length, 0, 'Essential-only mode sends no optional event request.');

storage.value = 'analytics';
assert.equal(await context.window.LuxentiaAnalytics.track('inquiry', 'contact'), true,
  'Explicit analytics opt-in enables the aggregate event request.');
assert.equal(requests.length, 1);
assert.equal(requests[0].url, '/api/analytics/events');
assert.equal(requests[0].options.headers['X-Luxentia-Analytics-Preference'], 'optional');
assert.equal(requests[0].options.credentials, 'omit', 'Analytics fetch must not attach cookies or other credentials.');
assert.deepEqual(JSON.parse(requests[0].options.body), { event: 'inquiry', surface: 'contact' });

storage.failEssentialWrite = true;
assert.throws(() => storage.setItem('luxentia-storage-notice-v1', 'essential-only'), /Storage write blocked/);
assert.equal(storage.getItem('luxentia-storage-notice-v1'), 'analytics', 'Simulate the old opt-in remaining readable after a failed opt-out write.');
session.failWrites = true;
assert.equal(context.window.LuxentiaAnalytics.revoke(), false, 'The test also simulates session storage being unavailable.');
assert.equal(session.value, null);
assert.equal(await context.window.LuxentiaAnalytics.track('save', 'search'), false,
  'In-memory revocation must stop tracking even when both preference and session persistence fail.');
assert.equal(requests.length, 1);

session.failWrites = false;
assert.equal(context.window.LuxentiaAnalytics.allow(), true);
assert.equal(await context.window.LuxentiaAnalytics.track('search', 'home'), true);
assert.equal(requests.length, 2);
session.value = null;
assert.equal(context.window.LuxentiaAnalytics.revoke(), true, 'Revocation saves a per-tab deny override where session storage is available.');
assert.equal(await context.window.LuxentiaAnalytics.track('save', 'search'), false,
  'Immediate in-memory revocation must override the still-readable analytics opt-in.');
assert.equal(session.value, '1', 'The deny override should persist for this tab when session storage works.');
assert.equal(requests.length, 2, 'No event request is sent after failed-persistence revocation.');

storage.failEssentialWrite = false;
assert.equal(context.window.LuxentiaAnalytics.allow(), true, 'A new explicit opt-in clears the per-tab override.');
assert.equal(session.value, null);
assert.equal(await context.window.LuxentiaAnalytics.track('search', 'home'), true);
assert.equal(requests.length, 3);
assert.equal(await context.window.LuxentiaAnalytics.track('unlisted-event', 'home'), false,
  'The tracker continues to reject events outside its allowlist.');

console.log('Analytics consent tests passed: default-off, essential-only, failed-write revocation, per-tab override, credential omission, and explicit opt-in.');
