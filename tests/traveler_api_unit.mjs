import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { createTravelerApi, travelerAuthConfig } from '../src/traveler-api.js';

globalThis.crypto ||= webcrypto;
const userId = '82c48436-755a-4c8f-ae72-4ed41705b4bf';
const tripId = '439e770f-124c-4c6d-8f80-3fe4495ef781';
const origin = 'https://luxentia.test';
const hash = value => createHash('sha256').update(value).digest('hex');
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const safeHttpUrl = value => {
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; }
  catch { return null; }
};
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const readBody = async (request, max = 8000) => {
  const raw = await request.text();
  if (raw.length > max) throw new Error('Request is too large.');
  return JSON.parse(raw);
};
const sameOriginJsonRequest = request => request.headers.get('content-type')?.split(';', 1)[0] === 'application/json'
  && request.headers.get('origin') === new URL(request.url).origin;
const calls = [];
const providerCalls = [];
const serviceRoleKey = 'server-only-synthetic-service-role-key';
let providerDeleteMode = 'success';
let identityVerified = true;
let shareHash = '';
let proofExists = false;
let plansExist = false;
let storedProofHash = '';
let storedProofVisitor = '';
let storedProofExpiry = '';
let storedProofUse = null;
let storedNotebookVisitor = '';
let storedNotebookCredentialHash = '';
let savedPlanRows = [];
let tripPlaces = [];
const fakeTrip = { id: tripId, user_id: userId, source_plan_id: null, name: 'A Kyoto weekend', destination: 'Kyoto', travel_date: '2027-04-12', style: 'Foodie', public_share_token_hash: null, created_at: '2026-11-08T12:00:00.000Z', updated_at: '2026-11-08T12:00:00.000Z' };
const db = {
  prepare(sql) {
    const statement = { sql, values: [], bind(...values) { this.values = values; return this; } };
    statement.first = async () => {
      calls.push({ method: 'first', sql, values: statement.values });
      if (sql.includes('FROM traveler_trips WHERE id = ? AND user_id = ?')) return { ...fakeTrip };
      if (sql.includes('FROM traveler_trips WHERE public_share_token_hash = ?')) {
        assert.equal(statement.values[0], shareHash, 'Shared-trip lookup must bind only the token hash.');
        return { id: tripId, name: fakeTrip.name, destination: fakeTrip.destination, travel_date: fakeTrip.travel_date, style: fakeTrip.style, created_at: fakeTrip.created_at };
      }
      if (sql.includes('FROM traveler_plan_migration_proofs')) {
        return proofExists && statement.values[0] === storedProofHash && statement.values[1] === storedProofVisitor
          && storedProofUse === null && storedProofExpiry > statement.values[2] ? { token_hash: storedProofHash } : null;
      }
      if (sql.includes('FROM traveler_notebook_credentials')) {
        return statement.values[0] === storedNotebookVisitor
          ? { credential_hash: storedNotebookCredentialHash } : null;
      }
      if (sql.includes('FROM saved_plans WHERE visitor_id = ?')) return plansExist ? { found: 1 } : null;
      if (sql.includes('COUNT(*) AS count FROM traveler_trips')) return { count: 0 };
      if (sql.includes('COALESCE(MAX(sort_order)')) return { next: 0 };
      return null;
    };
    statement.all = async () => {
      calls.push({ method: 'all', sql, values: statement.values });
      if (sql.includes('FROM traveler_trip_places WHERE trip_id = ?')) return { results: tripPlaces };
      if (sql.includes('FROM saved_plans s')) return { results: savedPlanRows };
      return { results: [] };
    };
    statement.run = async () => {
      calls.push({ method: 'run', sql, values: statement.values });
      if (sql.includes('public_share_token_hash = ?')) shareHash = statement.values[0];
      return { meta: { changes: 1 } };
    };
    return statement;
  },
  async batch(statements) {
    calls.push({ method: 'batch', sql: statements.map(item => item.sql), values: statements.map(item => item.values) });
    const results = statements.map(() => ({ meta: { changes: 1 } }));
    const insertProof = statements.find(item => item.sql.includes('INSERT INTO traveler_plan_migration_proofs'));
    if (insertProof) {
      storedProofHash = insertProof.values[0];
      storedProofVisitor = insertProof.values[1];
      storedProofExpiry = insertProof.values[3];
      storedProofUse = null;
      proofExists = true;
    }
    if (statements[0]?.sql.includes('UPDATE traveler_plan_migration_proofs SET used_at = ?')
      && statements[0].values[1] === storedProofHash) {
      const claim = statements[0].values[0];
      const canClaim = proofExists && storedProofUse === null && storedProofExpiry > statements[0].values[3];
      results[0].meta.changes = canClaim ? 1 : 0;
      if (canClaim) {
        storedProofUse = claim;
        const finalize = statements.at(-1);
        storedProofUse = finalize.values[0];
      }
    }
    return results;
  },
};
const env = {
  DB: db,
  SUPABASE_URL: 'https://identity.example.test',
  SUPABASE_ANON_KEY: 'public-test-key',
  SUPABASE_REDIRECT_ALLOWLIST: 'https://luxentia-unit-test.invalid',
  SUPABASE_TRAVELER_AUTH_ENABLED: 'true',
  SUPABASE_EMAIL_LINK_ENABLED: 'true',
  SUPABASE_EMAIL_SENDER_VERIFIED: 'true',
  SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
};
assert.equal(travelerAuthConfig(env).enabled, true, 'Provider readiness flags should permit the identity-only test configuration.');
assert.ok(!JSON.stringify(travelerAuthConfig(env)).includes(serviceRoleKey), 'The service-role key must not be exposed by travelerAuthConfig.');
assert.equal(travelerAuthConfig({ ...env, SUPABASE_EMAIL_SENDER_VERIFIED: 'false' }).enabled, false, 'Unverified email delivery must keep sign-in disabled.');
assert.equal(travelerAuthConfig({}).enabled, false, 'Missing provider setup must leave traveler identity disabled.');

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const method = init.method || 'GET';
  providerCalls.push({ url: url.href, method, headers: init.headers || {} });
  if (url.pathname === '/auth/v1/user' && method === 'GET') {
    return new Response(JSON.stringify({ id: userId, email: 'traveler@example.test',
      ...(identityVerified ? { email_confirmed_at: '2026-11-08T12:00:00.000Z' } : {}) }), { status: 200 });
  }
  if (url.pathname === `/auth/v1/admin/users/${userId}` && method === 'DELETE') {
    return new Response(JSON.stringify(providerDeleteMode === 'success' ? { id: userId, deleted: true } : { error: 'synthetic provider failure' }),
      { status: providerDeleteMode === 'success' ? 200 : 503 });
  }
  return new Response(JSON.stringify({ error: 'unexpected synthetic provider request' }), { status: 404 });
};
const api = createTravelerApi({
  json, text, readBody, sameOriginJsonRequest, safeHttpUrl,
  consumeIpRateLimit: async () => true,
});
const call = async (path, method = 'GET', body, auth = true) => {
  const request = new Request(`${origin}${path}`, {
    method,
    headers: {
      ...(method === 'GET' ? {} : { origin, 'content-type': 'application/json' }),
      ...(auth ? { authorization: 'Bearer verified-test-session' } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return api(request, env, new URL(request.url));
};

try {
  const tripShare = await call(`/api/account/trips/${tripId}/share`, 'POST', { enabled: true });
  assert.equal(tripShare.status, 200, 'An owner should be able to make a trip shareable.');
  const shared = await tripShare.json();
  assert.match(shared.token, /^[a-f0-9]{64}$/i, 'A share token should contain 256 bits represented as hex.');
  shareHash = hash(shared.token);
  const shareWrite = calls.findLast(call => call.method === 'run' && call.sql.includes('public_share_token_hash = ?'));
  assert.ok(shareWrite, 'The share token hash should be written to D1.');
  assert.equal(shareWrite.values[0], shareHash, 'D1 must receive the token hash, not the raw link token.');
  assert.ok(!shareWrite.values.includes(shared.token), 'The raw public token must never be stored in D1.');

  tripPlaces = [{ name: 'A quiet garden', place_url: '/destinations/kyoto', day_number: 2, sort_order: 0, latitude: 35.01, longitude: 135.76 }];
  const publicRead = await call(`/api/shared/trips/${shared.token}`, 'GET', undefined, false);
  assert.equal(publicRead.status, 200, 'A valid shared token should read one public trip.');
  const publicData = await publicRead.json();
  assert.equal(publicData.trip.name, 'A Kyoto weekend');
  assert.equal(publicData.trip.places.length, 1);
  assert.ok(!JSON.stringify(publicData).includes(userId), 'The public link must not disclose the account owner ID.');
  assert.ok(!JSON.stringify(publicData).includes('traveler@example.test'), 'The public link must not disclose the account email.');
  const publicWrite = await call(`/api/shared/trips/${shared.token}`, 'POST', { name: 'tamper' }, false);
  assert.equal(publicWrite.status, 405, 'The public share endpoint must be read-only.');

  calls.length = 0;
  const profile = await call('/api/account');
  assert.equal(profile.status, 200, 'A verified traveler should be able to load the profile sections.');
  const profileData = await profile.json();
  assert.deepEqual(profileData.inquiries, [], 'Inquiries should be an explicit account section, empty when none match.');
  assert.deepEqual(profileData.reviews, [], 'Reviews should be empty rather than fabricated.');
  assert.equal(profileData.reviewStatus, 'not_available', 'Unavailable review writing/history must stay explicit.');
  assert.equal(profileData.emailStatus, 'not_configured', 'Email capabilities must not imply a live sender.');

  const exported = await call('/api/account/export');
  assert.equal(exported.status, 200, 'A verified signed-in account should be able to request export.');
  const exportData = await exported.json();
  assert.equal(exportData.account.email, 'traveler@example.test');
  for (const entry of calls.filter(call => call.method === 'all' && /traveler_trips|traveler_saved_places|inquiries/.test(call.sql))) {
    assert.ok(entry.values.includes(userId), `Export query was not scoped to the verified owner: ${entry.sql}`);
  }
  providerCalls.length = 0;
  const missingServiceRoleEnv = { ...env };
  delete missingServiceRoleEnv.SUPABASE_SERVICE_ROLE_KEY;
  const missingServiceRoleRequest = new Request(`${origin}/api/account`, {
    method: 'DELETE', headers: { origin, 'content-type': 'application/json', authorization: 'Bearer verified-test-session' },
    body: JSON.stringify({ confirm: true }),
  });
  const missingServiceRole = await api(missingServiceRoleRequest, missingServiceRoleEnv, new URL(missingServiceRoleRequest.url));
  assert.equal(missingServiceRole.status, 503, 'Deletion must fail closed when the server-only deletion key is absent.');
  assert.equal(providerCalls.filter(item => item.method === 'DELETE').length, 0, 'No provider admin call is allowed without a service-role key.');

  const beforeDeleteBatches = calls.filter(entry => entry.method === 'batch').length;
  providerCalls.length = 0;
  const failedProviderEnv = { ...env };
  providerDeleteMode = 'failure';
  const failedProviderRequest = new Request(`${origin}/api/account`, {
    method: 'DELETE', headers: { origin, 'content-type': 'application/json', authorization: 'Bearer verified-test-session' },
    body: JSON.stringify({ confirm: true }),
  });
  const failedProvider = await api(failedProviderRequest, failedProviderEnv, new URL(failedProviderRequest.url));
  assert.equal(failedProvider.status, 503, 'A failed provider deletion must fail closed.');
  assert.equal(calls.filter(entry => entry.method === 'batch').length, beforeDeleteBatches, 'D1 must not change when provider deletion fails.');
  const failedProviderAdminCall = providerCalls.find(item => item.method === 'DELETE');
  assert.ok(failedProviderAdminCall, 'The configured provider failure should be exercised through a mocked admin request.');
  assert.equal(failedProviderAdminCall.url, `https://identity.example.test/auth/v1/admin/users/${userId}`);
  assert.equal(failedProviderAdminCall.headers.apikey, serviceRoleKey, 'The service-role key should be used only for the server-side provider request.');
  assert.equal(failedProviderAdminCall.headers.authorization, `Bearer ${serviceRoleKey}`);

  providerDeleteMode = 'success';
  providerCalls.length = 0;
  const deleteAccountRequest = new Request(`${origin}/api/account`, {
    method: 'DELETE', headers: { origin, 'content-type': 'application/json', authorization: 'Bearer verified-test-session' },
    body: JSON.stringify({ confirm: true, userId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' }),
  });
  const deleteAccount = await api(deleteAccountRequest, env, new URL(deleteAccountRequest.url));
  assert.equal(deleteAccount.status, 200, 'A verified traveler should be able to delete their account after provider deletion succeeds.');
  const providerDelete = providerCalls.find(item => item.method === 'DELETE');
  assert.equal(providerDelete.url, `https://identity.example.test/auth/v1/admin/users/${userId}`, 'The server must delete only the verified user, never a client-selected ID.');
  const deletionBatch = calls.findLast(entry => entry.method === 'batch' && entry.sql.some(sql => sql.includes('UPDATE inquiries')));
  assert.ok(deletionBatch, 'Successful provider deletion must be followed by one local account cleanup batch.');
  assert.ok(deletionBatch.sql[0].includes('traveler_user_id = ?'), 'Inquiry cleanup must be scoped to the verified account.');
  assert.ok(!deletionBatch.values.flat().includes(serviceRoleKey), 'The service-role key must never enter D1.');
  assert.equal(deletionBatch.values[0][0], userId, 'Local cleanup must target the verified user ID.');

  const unverifiedIdentityRequest = new Request(`${origin}/api/account`, {
    method: 'DELETE', headers: { origin, 'content-type': 'application/json', authorization: 'Bearer verified-test-session' },
    body: JSON.stringify({ confirm: true }),
  });
  identityVerified = false;
  providerCalls.length = 0;
  const beforeUnverifiedDeleteBatches = calls.filter(entry => entry.method === 'batch').length;
  const unverifiedIdentity = await api(unverifiedIdentityRequest, env, new URL(unverifiedIdentityRequest.url));
  assert.equal(unverifiedIdentity.status, 403, 'Unverified traveler identities must not be deleted.');
  assert.equal(providerCalls.filter(item => item.method === 'DELETE').length, 0, 'Unverified identities must not trigger provider deletion.');
  assert.equal(calls.filter(entry => entry.method === 'batch').length, beforeUnverifiedDeleteBatches, 'Unverified identities must not trigger D1 cleanup.');
  identityVerified = true;

  const crossOriginDelete = new Request(`${origin}/api/account`, {
    method: 'DELETE', headers: { origin: 'https://attacker.example', 'content-type': 'application/json', authorization: 'Bearer verified-test-session' },
    body: JSON.stringify({ confirm: true }),
  });
  providerCalls.length = 0;
  const crossOriginDeleteResponse = await api(crossOriginDelete, env, new URL(crossOriginDelete.url));
  assert.equal(crossOriginDeleteResponse.status, 403, 'Cross-origin deletion must be rejected.');
  assert.equal(providerCalls.length, 0, 'Cross-origin deletion must not contact the identity provider.');

  const noConfirmation = new Request(`${origin}/api/account`, {
    method: 'DELETE', headers: { origin, 'content-type': 'application/json', authorization: 'Bearer verified-test-session' },
    body: JSON.stringify({ confirm: false }),
  });
  const noConfirmationResponse = await api(noConfirmation, env, new URL(noConfirmation.url));
  assert.equal(noConfirmationResponse.status, 400, 'Explicit deletion confirmation must be required.');

  const providerOffRequest = new Request(`${origin}/api/account?userId=${userId}`, { headers: { 'x-user-id': userId } });
  const providerOffResponse = await api(providerOffRequest, { DB: db }, new URL(providerOffRequest.url));
  assert.equal(providerOffResponse.status, 503, 'The production identity path must fail closed when provider setup is absent.');
  assert.match((await providerOffResponse.json()).error, /not enabled/i);

  plansExist = true;
  const randomVisitorId = '6b311bd0-6605-4471-9e30-7c94c6ae6500';
  const noProofMerge = await call('/api/account/migrate-plans', 'POST', { visitorId: randomVisitorId }, true);
  assert.equal(noProofMerge.status, 403, 'A client-supplied visitor ID must not merge even when plans exist, unless the browser supplies a one-time proof.');

  plansExist = false;
  const nonexistentProof = await call('/api/plans/migration-proof', 'POST', { visitorId: '11f6e936-4496-40ea-a3ad-49cffd6b064c', notebookSecret: 'c'.repeat(64) }, false);
  assert.equal(nonexistentProof.status, 404, 'An arbitrary visitor ID without a guest notebook must not receive a migration proof.');
  plansExist = true;
  const legacyProofResponse = await call('/api/plans/migration-proof', 'POST', { visitorId: randomVisitorId }, false);
  assert.equal(legacyProofResponse.status, 200, 'A pre-key notebook can request a proof using its legacy bearer ID.');
  const legacyProofBody = await legacyProofResponse.json();
  assert.match(legacyProofBody.proof, /^[a-f0-9]{64}$/i);
  const legacyProofHash = hash(legacyProofBody.proof);
  const proofInsert = calls.findLast(call => call.method === 'batch' && Array.isArray(call.sql)
    && call.sql.some(sql => sql.includes('INSERT INTO traveler_plan_migration_proofs')));
  assert.ok(proofInsert, 'The migration proof should be stored through the local D1 adapter.');
  assert.ok(proofInsert.values.flat().includes(legacyProofHash), 'Only the migration proof hash should be persisted.');
  assert.ok(!proofInsert.values.flat().includes(legacyProofBody.proof), 'The raw migration proof must not be persisted.');

  savedPlanRows = [{ id: 'synthetic-plan-0001', destination: 'Kyoto', travel_date: '2027-04-12', style: 'Culture', created_at: '2026-11-08T12:00:00.000Z' }];
  const migratedLegacy = await call('/api/account/migrate-plans', 'POST', { visitorId: randomVisitorId, proof: legacyProofBody.proof });
  assert.equal(migratedLegacy.status, 200, 'A legacy bearer-ID proof should permit migration into a verified account.');
  assert.equal((await migratedLegacy.json()).migrated, 1, 'The legacy browser trip should be counted as migrated.');
  const legacyReplay = await call('/api/account/migrate-plans', 'POST', { visitorId: randomVisitorId, proof: legacyProofBody.proof });
  assert.equal(legacyReplay.status, 403, 'A consumed legacy one-time proof must not be replayed.');

  const keyedVisitorId = '2b311bd0-6605-4471-9e30-7c94c6ae6501';
  const notebookSecret = 'a'.repeat(64);
  storedNotebookVisitor = keyedVisitorId;
  storedNotebookCredentialHash = hash(notebookSecret);
  const wrongSecretProof = await call('/api/plans/migration-proof', 'POST', { visitorId: keyedVisitorId, notebookSecret: 'b'.repeat(64) }, false);
  assert.equal(wrongSecretProof.status, 403, 'A different browser-held secret must not obtain a proof for a key-bound notebook.');
  const missingSecretProof = await call('/api/plans/migration-proof', 'POST', { visitorId: keyedVisitorId }, false);
  assert.equal(missingSecretProof.status, 403, 'A key-bound notebook must reject proof issuance with only its visitor ID.');
  const proofResponse = await call('/api/plans/migration-proof', 'POST', { visitorId: keyedVisitorId, notebookSecret }, false);
  assert.equal(proofResponse.status, 200, 'A browser holding the notebook key can request a one-time proof.');
  const proofBody = await proofResponse.json();
  const proofHash = hash(proofBody.proof);
  const keyedNoSecretMerge = await call('/api/account/migrate-plans', 'POST', { visitorId: keyedVisitorId, proof: proofBody.proof });
  assert.equal(keyedNoSecretMerge.status, 403, 'A key-bound notebook cannot migrate without its browser-held secret.');
  const migrated = await call('/api/account/migrate-plans', 'POST', { visitorId: keyedVisitorId, notebookSecret, proof: proofBody.proof });
  assert.equal(migrated.status, 200, 'A verified account with a valid one-time proof and key should migrate bound trips.');
  assert.equal((await migrated.json()).migrated, 1, 'The key-bound browser trip should be counted as migrated.');
  const migrationBatch = calls.findLast(call => call.method === 'batch' && Array.isArray(call.sql)
    && call.sql.some(sql => sql.includes('INSERT INTO traveler_trips')));
  assert.ok(migrationBatch.sql.some(sql => sql.includes('EXISTS (SELECT 1 FROM traveler_plan_migration_proofs')),
    'Trip inserts must be conditional on this request consuming the proof claim.');
  assert.ok(migrationBatch.sql.some(sql => sql.includes('DELETE FROM saved_plans') && sql.includes('EXISTS')),
    'Guest copies must only be deleted if this request consumed the proof claim.');
  const replay = await call('/api/account/migrate-plans', 'POST', { visitorId: keyedVisitorId, notebookSecret, proof: proofBody.proof });
  assert.equal(replay.status, 403, 'A consumed one-time proof must not be replayed.');

  console.log('Traveler API unit checks passed: verified identity, owner-scoped export, read-only share, safe account deletion with server-only provider credentials, retained inquiry policy, legacy bearer-ID migration, strict bound-key checks, hashed tokens, and single-use proof claims.');
} finally {
  globalThis.fetch = originalFetch;
}
