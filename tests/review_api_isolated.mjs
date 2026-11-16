import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import net from 'node:net';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = path.join(root, 'node_modules', '.bin', 'wrangler');
const reviewKey = 'synthetic-local-review-key-only-for-disposable-d1-phase4-tests';
const proofHashKey = 'synthetic-only-proof-hmac-key-for-disposable-phase4-tests-not-production';
const hostOneToken = 'a'.repeat(64);
const hostTwoToken = 'b'.repeat(64);
const hostOneCookie = `__Host-lx_host_session=${hostOneToken}`;
const hostTwoCookie = `__Host-lx_host_session=${hostTwoToken}`;
const partnerOne = '10000000-0000-4000-8000-000000000001';
const partnerTwo = '10000000-0000-4000-8000-000000000002';
const hostAccountOne = '20000000-0000-4000-8000-000000000001';
const hostAccountTwo = '20000000-0000-4000-8000-000000000002';
const listingOne = 'listing-phase4-one';
const listingTwo = 'listing-phase4-two';
const inquiryIds = [
  '30000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000002',
  '30000000-0000-4000-8000-000000000003',
  '30000000-0000-4000-8000-000000000004',
  '30000000-0000-4000-8000-000000000005',
  '30000000-0000-4000-8000-000000000006',
  '30000000-0000-4000-8000-000000000007',
  '30000000-0000-4000-8000-000000000008',
  '30000000-0000-4000-8000-000000000009',
  '30000000-0000-4000-8000-000000000010',
  '30000000-0000-4000-8000-000000000011',
];
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const tempRoot = await mkdtemp(path.join(tmpdir(), 'luxentia-phase4-reviews-'));
const persist = path.join(tempRoot, 'd1-persist');
const home = path.join(tempRoot, 'home');
const configPath = path.join(tempRoot, 'wrangler.jsonc');
const newAccountCreatedAt = new Date().toISOString();
const syntheticIp = '203.0.113.17';
let activeWorker = null;
let workerLogs = '';
let base = '';

function isolatedEnv() {
  return {
    PATH: process.env.PATH || '/usr/bin:/bin',
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    TMPDIR: tempRoot,
    CI: '1',
    WRANGLER_SEND_METRICS: 'false',
  };
}
function runCli(args) {
  const result = spawnSync(wrangler, args, {
    cwd: root, encoding: 'utf8', timeout: 120_000, env: isolatedEnv(),
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Isolated Wrangler command failed (${args.join(' ')}):\n${(result.stderr || result.stdout || '').slice(-5000)}`);
  }
  return result.stdout;
}
function parseCliJson(output) {
  for (let offset = 0; offset < output.length; offset += 1) {
    if (output[offset] !== '[' && output[offset] !== '{') continue;
    try { return JSON.parse(output.slice(offset)); } catch {}
  }
  throw new Error(`Wrangler returned no JSON result: ${output.slice(-1500)}`);
}
function query(sql) {
  const output = runCli(['d1', 'execute', 'DB', '--local', '--config', configPath,
    '--persist-to', persist, '--json', '--command', sql]);
  const parsed = parseCliJson(output);
  return (Array.isArray(parsed) ? parsed : [parsed]).flatMap(item => item?.results || []);
}
function sql(value) { return `'${String(value).replaceAll("'", "''")}'`; }
async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(item => item.toString(16).padStart(2, '0')).join('');
}
async function proofHmac(value) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(proofHashKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`luxentia:review-proof:v1:${value}`));
  return [...new Uint8Array(bytes)].map(item => item.toString(16).padStart(2, '0')).join('');
}
async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function config({ includeProofHashSecret = true } = {}) {
  await mkdir(home, { recursive: true });
  const value = {
    '$schema': path.join(root, 'node_modules', 'wrangler', 'config-schema.json'),
    name: 'luxentia-phase4-reviews-isolated-test',
    main: path.join(root, 'tests', 'review_api_test_worker.js'),
    compatibility_date: '2025-09-01',
    compatibility_flags: ['nodejs_compat'],
    vars: {
      LUXENTIA_REVIEW_TOKEN: reviewKey,
      REVIEW_PROOF_HASH_SECRET: proofHashKey,
      REVIEWER_EMAIL: 'phase4-reviewer@example.test',
      RETENTION_POLICY: 'no limit',
      HOST_WEBAUTHN_RP_ID: 'localhost',
      HOST_WEBAUTHN_ORIGIN: 'http://localhost:8787',
      TEST_NEW_ACCOUNT_CREATED_AT: newAccountCreatedAt,
    },
    d1_databases: [{
      binding: 'DB', database_name: 'luxentia-phase4-reviews-isolated-test',
      database_id: '00000000-0000-0000-0000-000000000013', migrations_dir: path.join(root, 'migrations'),
    }],
  };
  if (!includeProofHashSecret) delete value.vars.REVIEW_PROOF_HASH_SECRET;
  await writeFile(configPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}
async function startWorker({ includeProofHashSecret = true } = {}) {
  await config({ includeProofHashSecret });
  runCli(['d1', 'migrations', 'apply', 'DB', '--local', '--config', configPath, '--persist-to', persist]);
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const child = spawn(wrangler, ['dev', '--local', '--config', configPath,
    '--persist-to', persist, '--ip', '127.0.0.1', '--port', String(port),
    '--show-interactive-dev-session=false'], { cwd: root, env: isolatedEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  activeWorker = child;
  child.stdout.on('data', chunk => { workerLogs = `${workerLogs}${chunk}`.slice(-12_000); });
  child.stderr.on('data', chunk => { workerLogs = `${workerLogs}${chunk}`.slice(-12_000); });
  let exited = false;
  child.once('exit', () => { exited = true; });
  for (let attempt = 0; attempt < 180; attempt += 1) {
    if (exited) throw new Error(`Isolated review Worker exited early:\n${workerLogs}`);
    try {
      const response = await fetch(`${base}/api/health`, { headers: { connection: 'close' } });
      if (response.ok) {
        const body = await response.json();
        assert.equal(body.database, 'connected', 'The disposable D1 database must contain Phase 4 tables.');
        return;
      }
    } catch {}
    await delay(100);
  }
  throw new Error(`Timed out waiting for the isolated review Worker:\n${workerLogs}`);
}
async function stopWorker() {
  const child = activeWorker;
  activeWorker = null;
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([once(child, 'exit'), delay(5000)]);
  if (child.exitCode === null) child.kill('SIGKILL');
}
async function call(pathname, { method = 'GET', body, headers = {}, host = null, reviewer = false, traveler = '', origin = base } = {}) {
  const out = new Headers(headers);
  if (host) out.set('cookie', host);
  if (reviewer) out.set('authorization', `Bearer ${reviewKey}`);
  else if (traveler) out.set('authorization', `Bearer ${traveler}`);
  if (method !== 'GET' && method !== 'HEAD') {
    out.set('origin', origin);
    if (body !== undefined) out.set('content-type', 'application/json');
  }
  if (body !== undefined) body = JSON.stringify(body);
  out.set('cf-connecting-ip', syntheticIp);
  return fetch(`${base}${pathname}`, { method, headers: out, ...(body !== undefined ? { body } : {}) });
}
async function expectJson(response, status, message) {
  const body = await response.json();
  assert.equal(response.status, status, `${message}: ${JSON.stringify(body)}`);
  return body;
}
async function seedFixtures() {
  const timestamp = new Date().toISOString();
  const earlier = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  const inserts = [];
  function partner(id, name, listingId, slug, category) {
    inserts.push(`INSERT INTO partner_submissions (id, request_type, business_name, business_category, business_specialty, destination, website, contact_name, contact_email, business_description, listing_title, listing_category, listing_subcategory, listing_destination, listing_detail, listing_description, consent_at, status, created_at)
      VALUES (${sql(id)}, 'new_business', ${sql(name)}, ${sql(category)}, 'owner_operator', 'Ubud', 'https://business.example.test', 'Synthetic Host', ${sql(`${id.slice(-1)}@business.example.test`)}, 'Synthetic approved business for isolated Phase 4 tests only.', ${sql(listingId === listingOne ? 'Synthetic Ubud Stay' : 'Synthetic Cooking Experience')}, ${sql(category)}, ${sql(listingId === listingOne ? 'stay' : 'guided_tour')}, 'Ubud', 'Synthetic listing detail longer than twenty characters.', 'Synthetic listing description long enough to satisfy local listing rules only.', ${sql(timestamp)}, 'approved', ${sql(timestamp)});`);
    inserts.push(`INSERT INTO businesses (id, partner_submission_id, name, category, specialty, country, website, description, contact_name, contact_email, status, is_placeholder, created_at, updated_at)
      VALUES (${sql(`business-${id}`)}, ${sql(id)}, ${sql(name)}, ${sql(category)}, 'owner_operator', 'Indonesia', 'https://business.example.test', 'Synthetic test business only.', 'Synthetic Host', ${sql(`${id.slice(-1)}@business.example.test`)}, 'approved', 0, ${sql(timestamp)}, ${sql(timestamp)});`);
    inserts.push(`INSERT INTO listings (id, partner_submission_id, business_id, destination_id, slug, title, type, summary, description, location_name, status, is_placeholder, is_verified, created_at, updated_at)
      VALUES (${sql(listingId)}, ${sql(id)}, ${sql(`business-${id}`)}, 'destination-ubud', ${sql(slug)}, ${sql(listingId === listingOne ? 'Synthetic Ubud Stay' : 'Synthetic Cooking Experience')}, ${sql(listingId === listingOne ? 'stay' : 'experience')}, 'Synthetic test listing only.', 'Synthetic listing description for isolated tests.', 'Ubud', 'published', 0, 1, ${sql(timestamp)}, ${sql(timestamp)});`);
  }
  partner(partnerOne, 'Synthetic Host One', listingOne, 'phase4-synthetic-stay', 'real_estate');
  partner(partnerTwo, 'Synthetic Host Two', listingTwo, 'phase4-synthetic-experience', 'tourism_company');
  inserts.push(`INSERT INTO host_accounts (id, partner_id, email, webauthn_user_id, created_at) VALUES
    (${sql(hostAccountOne)}, ${sql(partnerOne)}, 'host-one@example.test', 'synthetic-webauthn-one', ${sql(timestamp)}),
    (${sql(hostAccountTwo)}, ${sql(partnerTwo)}, 'host-two@example.test', 'synthetic-webauthn-two', ${sql(timestamp)});`);
  inserts.push(`INSERT INTO host_sessions (token_hash, account_id, partner_id, created_at, expires_at) VALUES
    (${sql(await digest(hostOneToken))}, ${sql(hostAccountOne)}, ${sql(partnerOne)}, ${sql(timestamp)}, '2099-01-01T00:00:00.000Z'),
    (${sql(await digest(hostTwoToken))}, ${sql(hostAccountTwo)}, ${sql(partnerTwo)}, ${sql(timestamp)}, '2099-01-01T00:00:00.000Z');`);
  const inquiryRows = inquiryIds.map((id, index) => {
    const owner = index === 4 ? partnerTwo : partnerOne;
    const state = index === 0 || (index >= 5 && index <= 8) ? 'new' : 'closed';
    const created = index >= 5 && index <= 8 ? earlier : timestamp;
    return `(${sql(id)}, ${sql(`Synthetic traveler ${index + 1}`)}, ${sql(`traveler${index + 1}@example.test`)}, 'Synthetic Ubud Stay', 'Next month', 'Synthetic inquiry notes for the isolated review acceptance test.', ${sql(created)}, '2026-01-01T00:00:00.000Z', ${sql(state)}, ${sql(owner)})`;
  });
  inserts.push(`INSERT INTO inquiries (id, name, email, destination, timing, notes, created_at, consent_at, status, partner_id) VALUES ${inquiryRows.join(',')};`);
  query(inserts.join('\n'));
}
function inviteToken(result) {
  assert.match(result.reviewUrl, /^http:\/\/127\.0\.0\.1:\d+\/review-form#token=[a-f0-9]{64}$/);
  return new URLSearchParams(new URL(result.reviewUrl).hash.slice(1)).get('token');
}
async function createAdminInvite(inquiryId, listingId = listingOne) {
  const proofReference = `synthetic-proof-${inquiryId}`;
  const result = await expectJson(await call('/api/admin/review-invites', {
    method: 'POST', reviewer: true,
    body: { listingId, inquiryId, conversionConfirmed: true, proofMethod: 'booking_reference', proofReference },
  }), 201, 'Luxentia issues a scoped review invite');
  return { ...result, proofReference };
}
async function submitReview(token, { text: bodyText = 'A calm, comfortable stay with thoughtful service and a welcoming atmosphere.', photos = [], traveler = 'synthetic-old-account' } = {}) {
  return call('/api/reviews', { method: 'POST', traveler, body: {
    token, rating: 5, serviceRating: 5, settingRating: 4, valueRating: 4, atmosphereRating: 5,
    body: bodyText, travelMonth: '2026-06', tripType: 'couple', photos,
  } });
}
async function reviewPublic(listingId = listingOne) {
  return expectJson(await call(`/api/reviews?listingId=${encodeURIComponent(listingId)}`), 200, 'Public reviews are readable');
}
async function run() {
  await startWorker();
  await seedFixtures();
  const health = await expectJson(await call('/api/health'), 200, 'Local review Worker health');
  assert.equal(health.database, 'connected');
  assert.equal(query('SELECT COUNT(*) AS n FROM reviews')[0].n, 0, 'No synthetic or fabricated reviews are pre-seeded.');

  const deniedQueue = await call('/api/admin/reviews?status=pending');
  await expectJson(deniedQueue, 401, 'Moderation queue requires reviewer authorization');
  const queue = await expectJson(await call('/api/admin/reviews?status=pending', { reviewer: true }), 200, 'Authorized moderation queue');
  assert.deepEqual(queue.reviews, [], 'The moderation queue starts empty.');

  const initialPublic = await reviewPublic();
  assert.deepEqual(initialPublic.reviews, []);
  assert.equal(initialPublic.summary, null, 'Empty listings have no fabricated rating.');
  const initialDetail = await expectJson(await call('/api/directory/listings/phase4-synthetic-stay'), 200, 'Public listing detail');
  assert.equal(initialDetail.listing.reviewSummary, null);
  assert.equal(initialDetail.listing.hostProfile, null, 'No unprovided host identity is exposed.');

  const newInquiryHostInvite = await call('/api/host/review-invites', {
    method: 'POST', host: hostOneCookie,
    body: { listingId: listingOne, inquiryId: inquiryIds[0], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'synthetic-proof-not-yet-converted' },
  });
  await expectJson(newInquiryHostInvite, 409, 'Host cannot issue a review invite for an unconverted inquiry');
  await expectJson(await call(`/api/host/inquiries/${inquiryIds[0]}`, {
    method: 'PATCH', host: hostOneCookie, body: { status: 'contacted' },
  }), 200, 'Host records that it contacted the traveler');
  await expectJson(await call('/api/host/review-invites', {
    method: 'POST', host: hostOneCookie,
    body: { listingId: listingOne, inquiryId: inquiryIds[0], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'synthetic-contacted-reference' },
  }), 409, 'A contacted inquiry cannot lead to a review invite even when the caller asserts conversion');
  await expectJson(await call('/api/admin/review-invites', {
    method: 'POST', reviewer: true,
    body: { listingId: listingOne, inquiryId: inquiryIds[0], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'synthetic-contacted-reference' },
  }), 409, 'Luxentia invitation creation also requires a closed inquiry, not just contacted status');
  const noHostSession = await call('/api/host/review-invites', {
    method: 'POST', body: { listingId: listingOne, inquiryId: inquiryIds[0], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'synthetic-proof' },
  });
  await expectJson(noHostSession, 401, 'Host invite requires the approved host session');
  const crossBusinessInvite = await call('/api/host/review-invites', {
    method: 'POST', host: hostOneCookie,
    body: { listingId: listingTwo, inquiryId: inquiryIds[4], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'synthetic-proof' },
  });
  await expectJson(crossBusinessInvite, 404, 'Host cannot invite for another business listing');
  await expectJson(await call('/api/host/review-invites', {
    method: 'POST', host: hostOneCookie,
    body: { listingId: listingOne, inquiryId: inquiryIds[0], partner_id: partnerTwo, conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'synthetic-proof' },
  }), 400, 'Host invitation requests cannot supply or spoof partner_id');

  await expectJson(await call(`/api/host/inquiries/${inquiryIds[0]}`, { method: 'PATCH', host: hostOneCookie, body: { status: 'closed' } }), 200, 'Host closes the converted inquiry');
  const hostInvite = await expectJson(await call('/api/host/review-invites', {
    method: 'POST', host: hostOneCookie,
    body: { listingId: listingOne, inquiryId: inquiryIds[0], conversionConfirmed: true, proofMethod: 'host_stay_proof', proofReference: 'host-attested-synthetic-proof' },
  }), 201, 'Host invites only its own closed inquiry after confirming a completed stay');
  const tokenOne = inviteToken(hostInvite);
  const storedHostProof = query(`SELECT proof_reference_hash, proof_hash_version FROM review_invites WHERE inquiry_id = ${sql(inquiryIds[0])}`)[0];
  assert.equal(storedHostProof.proof_hash_version, 1, 'New invitations explicitly identify the keyed proof-hash version.');
  assert.equal(storedHostProof.proof_reference_hash, await proofHmac('host-attested-synthetic-proof'),
    'The stored proof reference is HMAC-SHA-256 with the separate synthetic test key.');
  assert.notEqual(storedHostProof.proof_reference_hash, await digest('host-attested-synthetic-proof'),
    'The proof reference is not an unkeyed SHA-256 digest vulnerable to offline guesses.');
  await expectJson(await call('/api/host/review-invites', {
    method: 'POST', host: hostOneCookie,
    body: { listingId: listingOne, inquiryId: inquiryIds[0], conversionConfirmed: true, proofMethod: 'host_stay_proof', proofReference: 'host-attested-synthetic-proof' },
  }), 409, 'A closed inquiry cannot receive a second active review invitation');
  assert.equal(query('SELECT LENGTH(proof_reference_hash) AS n FROM review_invites')[0].n, 64, 'Only a proof hash is stored.');
  assert.equal(query("SELECT COUNT(*) AS n FROM review_invites WHERE proof_reference_hash = 'host-attested-synthetic-proof'")[0].n, 0, 'Raw stay proof is not stored.');

  const reopeningInvite = await createAdminInvite(inquiryIds[9]);
  const reopeningToken = inviteToken(reopeningInvite);
  await expectJson(await call(`/api/host/inquiries/${inquiryIds[9]}`, {
    method: 'PATCH', host: hostOneCookie, body: { status: 'new' },
  }), 200, 'Host reopens an inquiry after a review invite was issued');
  assert.ok(query(`SELECT revoked_at FROM review_invites WHERE inquiry_id = ${sql(inquiryIds[9])}`)[0].revoked_at,
    'Reopening permanently revokes the unused invitation in the same D1 update.');
  await expectJson(await call('/api/reviews/invite', { method: 'POST', body: { token: reopeningToken } }), 404,
    'A review invite is not redeemable after its inquiry is reopened.');
  await expectJson(await submitReview(reopeningToken), 404, 'A review invite cannot submit after its inquiry is reopened.');
  await expectJson(await call('/api/admin/review-invites', {
    method: 'POST', reviewer: true,
    body: { listingId: listingOne, inquiryId: inquiryIds[9], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'reopened-inquiry-proof' },
  }), 409, 'A reopened inquiry cannot receive another review invitation.');
  await expectJson(await call(`/api/host/inquiries/${inquiryIds[9]}`, {
    method: 'PATCH', host: hostOneCookie, body: { status: 'closed' },
  }), 200, 'Host can later close the reopened inquiry again');
  const replacementAfterReopen = await createAdminInvite(inquiryIds[9]);
  assert.notEqual(inviteToken(replacementAfterReopen), reopeningToken, 'Re-closing permits only a fresh invitation; the earlier token stays revoked.');
  await expectJson(await call('/api/reviews/invite', { method: 'POST', body: { token: reopeningToken } }), 404,
    'An old invitation does not become valid again if the inquiry is re-closed.');

  const badOriginInvite = await call('/api/admin/review-invites', {
    method: 'POST', reviewer: true, origin: 'https://attacker.example.test',
    body: { listingId: listingOne, inquiryId: inquiryIds[1], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'synthetic-proof' },
  });
  await expectJson(badOriginInvite, 403, 'Admin review invites reject cross-origin JSON requests');
  const badConversion = await call('/api/admin/review-invites', {
    method: 'POST', reviewer: true,
    body: { listingId: listingOne, inquiryId: inquiryIds[1], conversionConfirmed: false, proofMethod: 'booking_reference', proofReference: 'synthetic-proof' },
  });
  await expectJson(badConversion, 400, 'A completed-stay conversion confirmation is mandatory');
  const crossPartnerAdmin = await call('/api/admin/review-invites', {
    method: 'POST', reviewer: true,
    body: { listingId: listingTwo, inquiryId: inquiryIds[1], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'synthetic-proof' },
  });
  await expectJson(crossPartnerAdmin, 409, 'Luxentia invite listing must match the converted inquiry business');
  const adminInviteTwo = await createAdminInvite(inquiryIds[1]);
  const adminInviteThree = await createAdminInvite(inquiryIds[2]);
  const adminInviteFour = await createAdminInvite(inquiryIds[3]);
  await expectJson(await call('/api/admin/review-invites', {
    method: 'POST', reviewer: true,
    body: { listingId: listingOne, inquiryId: inquiryIds[1], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'replacement-proof' },
  }), 409, 'An inquiry already has an unexpired invitation and cannot receive another');
  query(`UPDATE inquiries SET status = 'closed' WHERE id IN (${sql(inquiryIds[7])}, ${sql(inquiryIds[8])})`);
  const expiringInvite = await createAdminInvite(inquiryIds[7]);
  const expiredToken = inviteToken(expiringInvite);
  query(`UPDATE review_invites SET expires_at = '2000-01-01T00:00:00.000Z' WHERE inquiry_id = ${sql(inquiryIds[7])}`);
  await expectJson(await call('/api/reviews/invite', { method: 'POST', body: { token: expiredToken } }), 404, 'Expired review invitations cannot be redeemed');
  await expectJson(await submitReview(expiredToken), 404, 'Expired review invitations cannot submit reviews');
  const replacementInvite = await createAdminInvite(inquiryIds[7]);
  assert.notEqual(inviteToken(replacementInvite), expiredToken, 'An expired unused invitation is replaced with a fresh one-time token.');
  assert.equal(query(`SELECT COUNT(*) AS n FROM review_invites WHERE inquiry_id = ${sql(inquiryIds[7])} AND revoked_at IS NULL`)[0].n, 1,
    'Replacing an expired invitation leaves one active invitation for the inquiry.');
  const legacyInvite = await createAdminInvite(inquiryIds[10]);
  const legacyToken = inviteToken(legacyInvite);
  query(`UPDATE review_invites SET proof_hash_version = 0 WHERE inquiry_id = ${sql(inquiryIds[10])}`);
  await expectJson(await call('/api/reviews/invite', { method: 'POST', body: { token: legacyToken } }), 404,
    'Legacy rows containing unkeyed proof hashes cannot redeem invitations.');
  const tokenTwo = inviteToken(adminInviteTwo);
  const tokenThree = inviteToken(adminInviteThree);
  const tokenFour = inviteToken(adminInviteFour);
  const concurrentProof = 'concurrent-submission-proof-reference';
  const concurrentInviteResponses = await Promise.all([
    call('/api/admin/review-invites', { method: 'POST', reviewer: true, body: {
      listingId: listingOne, inquiryId: inquiryIds[8], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: concurrentProof,
    } }),
    call('/api/admin/review-invites', { method: 'POST', reviewer: true, body: {
      listingId: listingOne, inquiryId: inquiryIds[8], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: concurrentProof,
    } }),
  ]);
  const concurrentInviteResults = await Promise.all(concurrentInviteResponses.map(async response => ({ status: response.status, body: await response.json() })));
  assert.deepEqual(concurrentInviteResults.map(item => item.status).sort(), [201, 409],
    'Concurrent invite creation leaves one active invitation for an inquiry.');
  const concurrentInvite = concurrentInviteResults.find(item => item.status === 201).body;
  const concurrentToken = inviteToken(concurrentInvite);

  const redeem = await expectJson(await call('/api/reviews/invite', { method: 'POST', body: { token: tokenOne } }), 200, 'Invite token can be redeemed for form details');
  assert.equal(redeem.invitation.listingTitle, 'Synthetic Ubud Stay');
  assert.equal(redeem.invitation.listingId, listingOne);
  const invalidReview = await submitReview(tokenOne, { text: 'too short' });
  await expectJson(invalidReview, 400, 'Review body requires meaningful content');
  const badPhoto = await submitReview(tokenFour, { photos: [{ mimeType: 'image/svg+xml', altText: 'Synthetic', dataBase64: 'PHN2Zy8+' }] });
  await expectJson(badPhoto, 400, 'Unsupported photo formats are rejected');

  const bodyText = 'A calm, comfortable stay with thoughtful service and a welcoming atmosphere.';
  const first = await expectJson(await submitReview(tokenOne, { text: bodyText, traveler: 'synthetic-new-account' }), 201, 'Verified invite submits a private review');
  assert.equal(first.status, 'pending');
  assert.equal(first.flagged, true, 'Newly created verified accounts are flagged for review.');
  await expectJson(await submitReview(tokenOne, { text: 'A replayed submission must never create another review.' }), 404,
    'A redeemed invitation cannot be replayed');
  await expectJson(await call('/api/admin/review-invites', {
    method: 'POST', reviewer: true,
    body: { listingId: listingOne, inquiryId: inquiryIds[0], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'another-proof-reference' },
  }), 409, 'A reviewed inquiry cannot receive another invitation');
  assert.equal(query(`SELECT COUNT(*) AS n FROM reviews WHERE source_inquiry_id = ${sql(inquiryIds[0])}`)[0].n, 1,
    'The source inquiry has exactly one review.');
  await expectJson(await call('/api/admin/review-invites', {
    method: 'POST', reviewer: true,
    body: { listingId: listingOne, inquiryId: inquiryIds[0], conversionConfirmed: true, proofMethod: 'host_stay_proof', proofReference: 'host-attested-synthetic-proof' },
  }), 409, 'An inquiry with a submitted review cannot receive another invitation.');
  const second = await expectJson(await submitReview(tokenTwo, { text: bodyText }), 201, 'Duplicate text is accepted into moderation, not published');
  const third = await expectJson(await submitReview(tokenThree, { text: 'A different synthetic review describing the trip in detail.' }), 201, 'Repeated network submissions remain pending');
  const concurrentSubmissions = await Promise.all([
    submitReview(concurrentToken, { text: 'Concurrent review attempt with one identical invitation token.' }),
    submitReview(concurrentToken, { text: 'Concurrent review attempt with one identical invitation token.' }),
  ]);
  const concurrentStatuses = await Promise.all(concurrentSubmissions.map(response => response.status));
  assert.equal(concurrentStatuses.filter(status => status === 201).length, 1, 'Concurrent submissions of one token produce one review.');
  assert.ok(concurrentStatuses.filter(status => status !== 201).every(status => [404, 409].includes(status)));
  assert.equal(query(`SELECT COUNT(*) AS n FROM reviews WHERE source_inquiry_id = ${sql(inquiryIds[8])}`)[0].n, 1,
    'The per-inquiry uniqueness constraint survives concurrent submission attempts.');
  await expectJson(await call(`/api/host/inquiries/${inquiryIds[8]}`, {
    method: 'PATCH', host: hostOneCookie, body: { status: 'new' },
  }), 200, 'Host reopens the source inquiry after review submission but before moderation');
  const reopenedPendingReviewId = query(`SELECT id FROM reviews WHERE source_inquiry_id = ${sql(inquiryIds[8])}`)[0].id;
  await expectJson(await call(`/api/admin/reviews/${reopenedPendingReviewId}/moderate`, {
    method: 'POST', reviewer: true, body: { decision: 'approve', confirmCompletedStay: true, proofReference: concurrentProof },
  }), 409, 'A pending review cannot be approved after its source inquiry is reopened.');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mMUqbD5z8DAwMDEAAUAGoABy5xWU6QAAAAASUVORK5CYII=', 'base64');
  const fourth = await expectJson(await submitReview(tokenFour, {
    text: 'A second synthetic review with a different description of the visit.',
    photos: [{ mimeType: 'image/png', altText: 'Synthetic test-only PNG attachment', dataBase64: png.toString('base64') }],
  }), 201, 'Optional photo acceptance is tested only through the in-memory mock adapter');
  assert.equal(query('SELECT COUNT(*) AS n FROM review_photos')[0].n, 1);
  const photoId = query('SELECT id FROM review_photos ORDER BY created_at DESC LIMIT 1')[0].id;
  await expectJson(await call(`/api/reviews/photos/${photoId}`), 404, 'Unapproved photos are private');
  const pending = await expectJson(await call('/api/admin/reviews?status=pending', { reviewer: true }), 200, 'Private queue contains pending reviews');
  assert.equal(pending.reviews.length, 5);
  const secondRecord = pending.reviews.find(item => item.id === second.reviewId);
  const thirdRecord = pending.reviews.find(item => item.id === third.reviewId);
  assert.ok(secondRecord.flagReasons.includes('duplicate_text'));
  assert.ok(!secondRecord.flagReasons.includes('multiple_reviews_from_same_network'), 'Two reviews do not yet meet the three-review auto-flag threshold.');
  assert.ok(thirdRecord.flagReasons.includes('multiple_reviews_from_same_network'));
  const newAccountRecord = pending.reviews.find(item => item.id === first.reviewId);
  assert.ok(newAccountRecord.flagReasons.includes('new_account'));
  assert.equal(JSON.stringify(pending).includes('host-attested-synthetic-proof'), false, 'Reviewer API does not expose raw proof references.');
  const privatePhotoUrl = pending.reviews.find(item => item.id === fourth.reviewId).photos[0].url;
  await expectJson(await call(privatePhotoUrl), 401, 'Pending photo preview requires reviewer authorization');
  const privatePreview = await call(privatePhotoUrl, { reviewer: true });
  assert.equal(privatePreview.status, 200);
  assert.equal((await privatePreview.arrayBuffer()).byteLength, png.byteLength);

  const noConfirmation = await call(`/api/admin/reviews/${first.reviewId}/moderate`, { method: 'POST', reviewer: true, body: { decision: 'approve' } });
  await expectJson(noConfirmation, 400, 'Explicit stay-proof confirmation is required for approval');
  const mismatchedProof = await call(`/api/admin/reviews/${first.reviewId}/moderate`, {
    method: 'POST', reviewer: true, body: { decision: 'approve', confirmCompletedStay: true, proofReference: 'HOST-ATTESTED-SYNTHETIC-PROOF' },
  });
  await expectJson(mismatchedProof, 400, 'A moderator cannot approve with even a case-only proof reference mismatch');
  await expectJson(await call(`/api/admin/reviews/${second.reviewId}/moderate`, {
    method: 'POST', reviewer: true, headers: { 'x-test-reopen-inquiry-before-moderation': inquiryIds[1] },
    body: { decision: 'approve', confirmCompletedStay: true, proofReference: adminInviteTwo.proofReference },
  }), 409, 'Final approval update rejects an inquiry reopened after the moderation precheck.');
  const racedReview = query(`SELECT status, verified_at FROM reviews WHERE id = ${sql(second.reviewId)}`)[0];
  assert.equal(racedReview.status, 'pending', 'A failed conditional approval does not mark the raced review approved.');
  assert.equal(racedReview.verified_at, null, 'A failed conditional approval does not record verification.');
  assert.equal(query(`SELECT status FROM inquiries WHERE id = ${sql(inquiryIds[1])}`)[0].status, 'new',
    'The test-only interposition reopens the source inquiry after the precheck and before the final update.');
  const publicAfterRace = await reviewPublic();
  assert.deepEqual(publicAfterRace.reviews, [], 'A review rejected by the final conditional update remains non-public.');
  assert.equal(publicAfterRace.summary, null, 'A failed race approval contributes no public rating or count.');
  query(`UPDATE inquiries SET status = 'closed' WHERE id = ${sql(inquiryIds[1])}`);
  const beforeFlagRace = query(`SELECT status, flagged, flag_reasons, reviewer_note FROM reviews WHERE id = ${sql(second.reviewId)}`)[0];
  await expectJson(await call(`/api/admin/reviews/${second.reviewId}/moderate`, {
    method: 'POST', reviewer: true, headers: { 'x-test-reopen-inquiry-before-moderation': inquiryIds[1] },
    body: { decision: 'flag', reviewerNote: 'This note must not be applied during the race.' },
  }), 409, 'Final flag update rejects an inquiry reopened after the moderation precheck.');
  assert.deepEqual(query(`SELECT status, flagged, flag_reasons, reviewer_note FROM reviews WHERE id = ${sql(second.reviewId)}`)[0], beforeFlagRace,
    'A failed conditional flag does not change review status, flag state, reasons, or reviewer note.');
  assert.equal(query(`SELECT status FROM inquiries WHERE id = ${sql(inquiryIds[1])}`)[0].status, 'new',
    'The test-only interposition reopens the inquiry immediately before the flag update.');
  const publicAfterFlagRace = await reviewPublic();
  assert.ok(!publicAfterFlagRace.reviews.some(item => item.id === second.reviewId), 'A review rejected by the flag race remains non-public.');

  query(`UPDATE inquiries SET status = 'closed' WHERE id = ${sql(inquiryIds[1])}`);
  const beforeRejectRace = query(`SELECT status, moderated_at, reviewer_note FROM reviews WHERE id = ${sql(third.reviewId)}`)[0];
  await expectJson(await call(`/api/admin/reviews/${third.reviewId}/moderate`, {
    method: 'POST', reviewer: true, headers: { 'x-test-reopen-inquiry-before-moderation': inquiryIds[2] },
    body: { decision: 'reject', reviewerNote: 'This rejection must not be applied during the race.' },
  }), 409, 'Final reject update rejects an inquiry reopened after the moderation precheck.');
  assert.deepEqual(query(`SELECT status, moderated_at, reviewer_note FROM reviews WHERE id = ${sql(third.reviewId)}`)[0], beforeRejectRace,
    'A failed conditional reject leaves the review pending and unchanged.');
  assert.equal(query(`SELECT status FROM inquiries WHERE id = ${sql(inquiryIds[2])}`)[0].status, 'new',
    'The test-only interposition reopens the inquiry immediately before the reject update.');
  const publicAfterRejectRace = await reviewPublic();
  assert.ok(!publicAfterRejectRace.reviews.some(item => item.id === third.reviewId), 'A review rejected by the reject race remains non-public.');

  query(`UPDATE inquiries SET status = 'closed' WHERE id = ${sql(inquiryIds[2])}`);
  const approveFirst = await expectJson(await call(`/api/admin/reviews/${first.reviewId}/moderate`, {
    method: 'POST', reviewer: true, body: { decision: 'approve', confirmCompletedStay: true, proofReference: 'host-attested-synthetic-proof', reviewerNote: 'Synthetic isolated proof review.' },
  }), 200, 'A matching proof reference and completed-stay confirmation allow approval');
  assert.equal(approveFirst.status, 'approved');
  await expectJson(await call(`/api/admin/reviews/${second.reviewId}/moderate`, { method: 'POST', reviewer: true, body: { decision: 'flag', reviewerNote: 'Synthetic manual flag.' } }), 200, 'Admin can flag a review');
  await expectJson(await call(`/api/admin/reviews/${third.reviewId}/moderate`, { method: 'POST', reviewer: true, body: { decision: 'reject', reviewerNote: 'Synthetic rejection.' } }), 200, 'Admin can reject a review');
  await expectJson(await call(`/api/admin/reviews/${fourth.reviewId}/moderate`, {
    method: 'POST', reviewer: true, body: { decision: 'approve', confirmCompletedStay: true, proofReference: adminInviteFour.proofReference },
  }), 200, 'A photo-bearing review can be approved in the mock-only test Worker');

  const publicReviews = await reviewPublic();
  assert.equal(publicReviews.reviews.length, 2, 'Only approved verified reviews are public.');
  assert.ok(!publicReviews.reviews.some(item => item.id === second.reviewId), 'The review caught by the reopen race remains non-public.');
  assert.ok(!publicReviews.reviews.some(item => item.id === third.reviewId), 'A rejected review remains non-public.');
  assert.deepEqual(publicReviews.summary, { count: 2, average: 5 }, 'The public count/average reflects approved verified reviews only.');
  assert.ok(publicReviews.reviews.every(item => item.verificationMethod && item.verifiedAt));
  assert.ok(publicReviews.reviews.some(item => /host-provided stay proof.*matching reference and completed stay checked by Luxentia/.test(item.verificationMethod)));
  assert.ok(publicReviews.reviews.every(item => item.reply === null));
  assert.ok(publicReviews.reviews.every(item => item.photos.length === 0), 'Review photos remain moderator-only until safe image validation exists.');
  assert.equal(JSON.stringify(publicReviews).includes('reviewer@example.test'), false, 'Guest email is not exposed publicly.');
  assert.equal(JSON.stringify(publicReviews).includes('203.0.113.17'), false, 'Raw client IP is not exposed publicly.');
  const approvedPhoto = await call(`/api/reviews/photos/${photoId}`);
  assert.equal(approvedPhoto.status, 404, 'Approved review photos are not public while image safety validation is unavailable.');
  assert.equal(approvedPhoto.headers.get('cache-control'), 'no-store');
  const allReviews = await expectJson(await call('/api/admin/reviews?status=all', { reviewer: true }), 200, 'All-status moderation response');
  assert.equal(allReviews.reviews.find(item => item.id === first.reviewId).verification.method, 'host_stay_proof');
  assert.equal(allReviews.reviews.find(item => item.id === first.reviewId).verification.invitedBy, 'host');
  assert.ok(allReviews.reviews.find(item => item.id === fourth.reviewId).photoCount === 1);

  const profileResponse = await expectJson(await call('/api/host/listing', { host: hostOneCookie }), 200, 'Host can read only its profile');
  assert.equal(profileResponse.profile.id, partnerOne);
  await expectJson(await call('/api/host/listing', {
    method: 'PATCH', host: hostOneCookie,
    body: {
      businessName: 'Synthetic Host One', destination: 'Ubud', website: 'https://business.example.test',
      businessDescription: 'A synthetic approved business profile used only in the disposable test database.',
      listingTitle: 'Synthetic Ubud Stay', listingSubcategory: 'stay', listingDestination: 'Ubud, Bali',
      listingDetail: 'Synthetic detail text for the local host profile test.',
      listingDescription: 'A synthetic listing description with more than forty characters.',
      hostPersonName: 'Synthetic Host', hostPhotoUrl: 'https://images.example.test/synthetic-host.jpg',
      hostStory: 'A synthetic host story that is long enough to be shown only in this isolated test fixture.',
    },
  }), 200, 'Approved host can stage a complete profile update for its own listing');
  const stagedChanges = query(`SELECT id, status, payload_json FROM partner_profile_changes WHERE partner_id = ${sql(partnerOne)} AND status = 'pending_review'`);
  assert.equal(stagedChanges.length, 1, 'Host changes are held in the private review queue.');
  const stagedProfile = JSON.parse(stagedChanges[0].payload_json);
  assert.equal(stagedProfile.hostPersonName, 'Synthetic Host');
  const beforeApproval = await expectJson(await call('/api/directory/listings/phase4-synthetic-stay'), 200, 'Directory keeps the previous listing until approval');
  assert.equal(beforeApproval.listing.hostProfile, null, 'Unreviewed host details remain private.');
  query(`UPDATE partner_profile_changes SET status = 'approved', reviewed_at = CURRENT_TIMESTAMP WHERE id = ${sql(stagedChanges[0].id)};
    UPDATE listings SET title = ${sql(stagedProfile.listingTitle)}, summary = ${sql(stagedProfile.listingDetail)},
      description = ${sql(stagedProfile.listingDescription)}, location_name = ${sql(stagedProfile.listingDestination)},
      host_person_name = ${sql(stagedProfile.hostPersonName)}, host_photo_url = ${sql(stagedProfile.hostPhotoUrl)},
      host_story = ${sql(stagedProfile.hostStory)} WHERE id = ${sql(listingOne)};`);
  const listingDetailOne = await expectJson(await call('/api/directory/listings/phase4-synthetic-stay'), 200, 'Directory returns the approved listing detail');
  assert.deepEqual(listingDetailOne.listing.reviewSummary, { count: 2, average: 5 });
  assert.equal(listingDetailOne.listing.hostProfile.personName, 'Synthetic Host');
  assert.equal(listingDetailOne.listing.hostProfile.photoUrl, 'https://images.example.test/synthetic-host.jpg');
  assert.equal(listingDetailOne.listing.hostProfile.responseTimeSampleSize, 1);
  assert.equal(listingDetailOne.listing.hostProfile.responseTimeLabel, null, 'One response is not enough to publish a timing estimate.');
  await expectJson(await call(`/api/host/inquiries/${inquiryIds[5]}`, { method: 'PATCH', host: hostOneCookie, body: { status: 'contacted' } }), 200, 'Host records its second first response');
  await expectJson(await call(`/api/host/inquiries/${inquiryIds[6]}`, { method: 'PATCH', host: hostOneCookie, body: { status: 'contacted' } }), 200, 'Host records its third first response');
  const firstContactTimestamp = query(`SELECT host_response_at FROM inquiries WHERE id = ${sql(inquiryIds[5])}`)[0].host_response_at;
  assert.ok(firstContactTimestamp, 'The first host-marked contact timestamp is recorded.');
  await expectJson(await call(`/api/host/inquiries/${inquiryIds[5]}`, { method: 'PATCH', host: hostOneCookie, body: { status: 'closed' } }), 200,
    'A later status change does not replace the first host-marked contact timestamp');
  assert.equal(query(`SELECT host_response_at FROM inquiries WHERE id = ${sql(inquiryIds[5])}`)[0].host_response_at, firstContactTimestamp);
  const measuredDetail = await expectJson(await call('/api/directory/listings/phase4-synthetic-stay'), 200, 'Directory response-time indicator after threshold');
  assert.equal(measuredDetail.listing.hostProfile.responseTimeSampleSize, 3);
  assert.match(measuredDetail.listing.hostProfile.responseTimeLabel, /^Median time to host-marked contact:/);
  assert.match(measuredDetail.listing.hostProfile.responseTimeLabel, /about 2\.0 days/,
    'The displayed duration reflects the long delay before the host marked the inquiry contacted.');
  assert.match(measuredDetail.listing.hostProfile.responseTimeLabel, /host-recorded contacted status/);
  assert.equal(measuredDetail.listing.hostProfile.story, 'A synthetic host story that is long enough to be shown only in this isolated test fixture.');

  query(`UPDATE listings SET host_person_name = 'Synthetic Host Two', host_photo_url = 'https://images.example.test/synthetic-host-two.jpg',
    host_story = 'A synthetic host story long enough for this isolated sampling test.' WHERE id = ${sql(listingTwo)}`);
  const responseRows = Array.from({ length: 205 }, (_, index) => {
    const created = new Date(Date.now() - 20 * 86_400_000 + index * 60_000);
    const contacted = new Date(created.valueOf() + (index + 1) * 3_600_000);
    const id = `40000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
    return `(${sql(id)}, 'Synthetic metric traveler', 'metric@example.test', 'Synthetic Experience', '', 'Synthetic metric notes', ${sql(created.toISOString())}, ${sql(created.toISOString())}, 'contacted', ${sql(partnerTwo)}, ${sql(contacted.toISOString())})`;
  });
  for (let offset = 0; offset < responseRows.length; offset += 100) {
    query(`INSERT INTO inquiries (id, name, email, destination, timing, notes, created_at, consent_at, status, partner_id, host_response_at)
      VALUES ${responseRows.slice(offset, offset + 100).join(',')}`);
  }
  const sampledDetail = await expectJson(await call('/api/directory/listings/phase4-synthetic-experience'), 200, 'A host profile reports a bounded recent response sample');
  assert.equal(sampledDetail.listing.hostProfile.responseTimeSampleSize, 200,
    'More than 200 records use the newest 200 inquiries as the stated sample.');
  assert.match(sampledDetail.listing.hostProfile.responseTimeLabel, /about 4\.4 days/,
    'The median is calculated after selecting the newest 200, not the fastest 200.');
  assert.match(sampledDetail.listing.hostProfile.responseTimeLabel, /based on 200 recent inquiries/);

  const hostReviews = await expectJson(await call('/api/host/reviews', { host: hostOneCookie }), 200, 'Host sees approved reviews for its own business only');
  assert.equal(hostReviews.reviews.length, 2);
  const otherHostReviews = await expectJson(await call('/api/host/reviews', { host: hostTwoCookie }), 200, 'Other approved host sees only its own reviews');
  assert.deepEqual(otherHostReviews.reviews, []);
  await expectJson(await call(`/api/host/reviews/${first.reviewId}/reply`, {
    method: 'POST', host: hostTwoCookie, body: { body: 'This must not be visible or accepted.' },
  }), 404, 'A different approved business cannot reply to this review');
  const reply = await expectJson(await call(`/api/host/reviews/${first.reviewId}/reply`, {
    method: 'POST', host: hostOneCookie, body: { body: 'Thank you for sharing this synthetic test feedback.' },
  }), 201, 'Approved host can post a single public reply');
  assert.equal(reply.reply.body, 'Thank you for sharing this synthetic test feedback.');
  await expectJson(await call(`/api/host/reviews/${first.reviewId}/reply`, {
    method: 'POST', host: hostOneCookie, body: { body: 'A second response must be rejected.' },
  }), 409, 'A host cannot edit or replace its public reply');
  await expectJson(await call(`/api/host/reviews/${first.reviewId}`, { method: 'PATCH', host: hostOneCookie, body: { body: 'Attempt edit.' } }), 404, 'No host review-edit route exists');
  await expectJson(await call(`/api/host/reviews/${first.reviewId}`, { method: 'DELETE', host: hostOneCookie }), 404, 'No host review-delete route exists');
  const finalPublic = await reviewPublic();
  assert.equal(finalPublic.reviews.find(item => item.id === first.reviewId).reply.body, 'Thank you for sharing this synthetic test feedback.');
  assert.equal(query('SELECT COUNT(*) AS n FROM review_replies')[0].n, 1);

  const placeholderSummary = query("SELECT COUNT(*) AS n FROM reviews WHERE status = 'approved' AND verified_at IS NOT NULL")[0].n;
  assert.equal(placeholderSummary, 2);
  assert.equal(query('SELECT COUNT(*) AS n FROM review_ip_activity WHERE length(ip_hash) = 64')[0].n, 1, 'Only one keyed review-specific IP hash is retained for the synthetic network.');
  assert.equal(query("SELECT COUNT(*) AS n FROM review_ip_activity WHERE ip_hash = '203.0.113.17'")[0].n, 0, 'Raw network addresses are never stored.');
  const pendingAfter = await expectJson(await call('/api/admin/reviews?status=pending', { reviewer: true }), 200, 'Flagged review remains private and pending');
  assert.equal(pendingAfter.reviews.length, 2);
  assert.ok(pendingAfter.reviews[0].flagReasons.includes('manual_moderation'));

  await stopWorker();
  await startWorker({ includeProofHashSecret: false });
  await expectJson(await call('/api/admin/review-invites', {
    method: 'POST', reviewer: true,
    body: { listingId: listingOne, inquiryId: inquiryIds[10], conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'missing-key-proof' },
  }), 503, 'Invite issuance fails closed when the separate proof-HMAC secret is not configured.');
  await expectJson(await call('/api/reviews/invite', { method: 'POST', body: { token: inviteToken(replacementAfterReopen) } }), 503,
    'Invite redemption fails closed when the proof-HMAC secret is missing.');
  await expectJson(await submitReview(inviteToken(replacementAfterReopen)), 503,
    'Review submission fails closed when the proof-HMAC secret is missing.');
  await expectJson(await call(`/api/admin/reviews/${second.reviewId}/moderate`, {
    method: 'POST', reviewer: true,
    body: { decision: 'approve', confirmCompletedStay: true, proofReference: adminInviteTwo.proofReference },
  }), 503, 'Proof-matching moderation fails closed when the proof-HMAC secret is missing.');
  assert.equal(query(`SELECT COUNT(*) AS n FROM review_invites WHERE inquiry_id = ${sql(inquiryIds[10])} AND proof_hash_version = 1`)[0].n, 0,
    'No versioned proof invite is written while the secret binding is absent.');

  console.log('PASS: Phase 4 isolated D1 review acceptance suite');
  console.log('PASS: HMAC proof storage, reopened-inquiry invalidation, verified-only review counts, moderation, host-scoped tools, and mock-only photos');
  console.log('PASS: no production config, credentials, existing dev worker, or persistent user D1 state was used');
}

try {
  await run();
} catch (error) {
  console.error(error?.stack || error);
  if (workerLogs) console.error(`\nIsolated Worker log tail:\n${workerLogs}`);
  process.exitCode = 1;
} finally {
  await stopWorker();
  await rm(tempRoot, { recursive: true, force: true });
}
