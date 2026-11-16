import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import net from 'node:net';
import { request as httpRequest } from 'node:http';

/*
 * Isolated account-deletion acceptance suite.
 *
 * This suite targets DELETE /api/account only against an injected local test
 * Worker, with a fresh temp config and D1 persistence directory. It never reads
 * the repository's .dev.vars, .wrangler, or saved/production credentials.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = path.join(root, 'node_modules', '.bin', 'wrangler');
const deleteRoute = '/api/account';
const deleteMethod = 'DELETE';

const targetUserId = '4be0d5d4-bce7-4a59-9f17-264b491bd101';
const otherUserId = '4be0d5d4-bce7-4a59-9f17-264b491bd102';
const targetTripId = 'trip-delete-target';
const otherTripId = 'trip-delete-unrelated';
const partnerId = 'partner-delete-unrelated-host';
const accessToken = 'synthetic-local-traveler-access-token';
const unverifiedToken = 'synthetic-local-unverified-traveler-access-token';
const anonKey = 'synthetic-local-anon-key';
const adminKey = 'synthetic-local-admin-key-never-valid-remotely';
const targetEmail = 'traveler-delete@example.test';
const otherEmail = 'unrelated-traveler@example.test';
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function fetchWithConnectionClose(url, init = {}) {
  return new Promise((resolve, reject) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    headers.connection = 'close';
    const body = init.body === undefined ? undefined : Buffer.from(init.body);
    if (body !== undefined) headers['content-length'] = String(body.byteLength);
    const request = httpRequest(new URL(url), {
      method: init.method || 'GET',
      headers,
      agent: false,
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => {
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(response.headers)) {
          if (Array.isArray(value)) value.forEach(item => responseHeaders.append(name, item));
          else if (value !== undefined) responseHeaders.set(name, value);
        }
        resolve(new Response(Buffer.concat(chunks), {
          status: response.statusCode || 200,
          statusText: response.statusMessage || '',
          headers: responseHeaders,
        }));
      });
    });
    request.on('error', reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}
const tempRoot = await mkdtemp(path.join(tmpdir(), 'luxentia-account-delete-'));
const persist = path.join(tempRoot, 'd1-persist');
const home = path.join(tempRoot, 'home');
const project = path.join(tempRoot, 'project');
const configPath = path.join(project, 'wrangler.jsonc');
let activeWorker = null;
let workerLogs = '';

function isolatedEnv() {
  // Do not inherit Cloudflare tokens, project secrets, or user-level Wrangler state.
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
    cwd: project,
    encoding: 'utf8',
    timeout: 120_000,
    env: isolatedEnv(),
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Local isolated Wrangler command failed (${args.join(' ')}):\n${(result.stderr || result.stdout || '').slice(-5000)}`);
  }
  return result.stdout;
}

function parseCliJson(output) {
  for (let offset = 0; offset < output.length; offset += 1) {
    if (output[offset] !== '[' && output[offset] !== '{') continue;
    try { return JSON.parse(output.slice(offset)); } catch {}
  }
  throw new Error(`Wrangler did not return parseable JSON: ${output.slice(-1500)}`);
}

function query(sql) {
  const output = runCli(['d1', 'execute', 'DB', '--local', '--config', configPath,
    '--persist-to', persist, '--json', '--command', sql]);
  const parsed = parseCliJson(output);
  const batch = Array.isArray(parsed) ? parsed : [parsed];
  return batch.flatMap(item => item?.results || []);
}

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function providerDeleteCalls(base) {
  const response = await fetchWithConnectionClose(`${base}/__test__/provider-delete-calls`);
  assert.ok(response.ok, 'The local test Worker must expose its synthetic provider-call log.');
  return (await response.json()).calls;
}
async function resetProviderDeleteCalls(base) {
  const response = await fetchWithConnectionClose(`${base}/__test__/provider-delete-calls/reset`, { method: 'POST' });
  assert.ok(response.ok, 'The local test Worker must reset its synthetic provider-call log.');
}

async function writeIsolatedConfig(providerMode) {
  const vars = {
    SUPABASE_URL: 'https://luxentia-deletion-test.invalid',
    SUPABASE_ANON_KEY: anonKey,
    SUPABASE_REDIRECT_ALLOWLIST: 'https://luxentia-deletion-test.invalid',
    SUPABASE_TRAVELER_AUTH_ENABLED: 'true',
    SUPABASE_EMAIL_LINK_ENABLED: 'true',
    SUPABASE_EMAIL_SENDER_VERIFIED: 'true',
    TEST_DELETE_PROVIDER_MODE: providerMode,
  };
  // This synthetic value is consumed only by the injected local test provider.
  if (providerMode !== 'none') vars.SUPABASE_SERVICE_ROLE_KEY = adminKey;
  const config = {
    '$schema': path.join(root, 'node_modules', 'wrangler', 'config-schema.json'),
    name: 'luxentia-account-delete-isolated-test',
    main: './tests/traveler_account_deletion_test_worker.js',
    compatibility_date: '2025-09-01',
    compatibility_flags: ['nodejs_compat'],
    vars,
    d1_databases: [{
      binding: 'DB',
      database_name: 'luxentia-account-delete-isolated-test',
      database_id: '00000000-0000-0000-0000-000000000099',
      migrations_dir: './migrations',
    }],
  };
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

async function startWorker(providerMode) {
  await writeIsolatedConfig(providerMode);
  workerLogs = '';
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(wrangler, ['dev', '--local', '--config', configPath,
    '--persist-to', persist, '--ip', '127.0.0.1', '--port', String(port),
    '--show-interactive-dev-session=false'], {
    cwd: project,
    env: isolatedEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  activeWorker = child;
  child.stdout.on('data', chunk => { workerLogs = `${workerLogs}${chunk}`.slice(-10_000); });
  child.stderr.on('data', chunk => { workerLogs = `${workerLogs}${chunk}`.slice(-10_000); });
  let exited = false;
  child.once('exit', () => { exited = true; });

  for (let attempt = 0; attempt < 180; attempt += 1) {
    if (exited) throw new Error(`Local test Worker exited before becoming ready:\n${workerLogs}`);
    try {
      const response = await fetchWithConnectionClose(`${base}/api/health`);
      if (response.ok) {
        const body = await response.json();
        assert.equal(body.database, 'connected', 'The Worker must use the disposable local D1 database.');
        return base;
      }
    } catch {}
    await delay(100);
  }
  throw new Error(`Timed out waiting for the local test Worker:\n${workerLogs}`);
}

async function stopWorker() {
  const child = activeWorker;
  activeWorker = null;
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([once(child, 'exit'), delay(5000)]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

async function requestDeletion(base, { token = accessToken, origin = base, body = { confirm: true } } = {}) {
  const init = {
    method: deleteMethod,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      origin,
    },
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  return fetchWithConnectionClose(`${base}${deleteRoute}`, init);
}

async function rows(table) {
  assert.match(table, /^[a-z_]+$/);
  return query(`SELECT * FROM ${table} ORDER BY id`);
}

async function snapshot() {
  const tables = [
    'traveler_trips',
    'traveler_trip_places',
    'traveler_saved_places',
    'inquiries',
    'partner_submissions',
    'host_accounts',
    'host_credentials',
    'businesses',
    'listings',
  ];
  return Object.fromEntries(await Promise.all(tables.map(async table => [table, await rows(table)])));
}

function seedFixtures() {
  query(`
    INSERT INTO traveler_trips (id, user_id, name, destination, travel_date, style, public_share_token_hash, created_at, updated_at) VALUES
      ('${targetTripId}', '${targetUserId}', 'Target traveler trip', 'Kyoto', '2027-04-12', 'Culture', 'synthetic-target-share-hash', '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z'),
      ('${otherTripId}', '${otherUserId}', 'Unrelated traveler trip', 'Ubud', '2027-05-04', 'Nature', 'synthetic-other-share-hash', '2026-11-03T00:00:00.000Z', '2026-11-04T00:00:00.000Z');

    INSERT INTO traveler_trip_places (id, trip_id, name, place_url, day_number, sort_order, created_at) VALUES
      ('place-delete-target', '${targetTripId}', 'Target place', 'https://example.test/target', 1, 0, '2026-11-01T00:00:00.000Z'),
      ('place-delete-unrelated', '${otherTripId}', 'Unrelated place', 'https://example.test/other', 2, 1, '2026-11-03T00:00:00.000Z');

    INSERT INTO traveler_saved_places (id, user_id, name, place_url, created_at, updated_at) VALUES
      ('saved-delete-target', '${targetUserId}', 'Target saved place', 'https://example.test/target-saved', '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z'),
      ('saved-delete-unrelated', '${otherUserId}', 'Unrelated saved place', 'https://example.test/other-saved', '2026-11-03T00:00:00.000Z', '2026-11-04T00:00:00.000Z');

    INSERT INTO partner_submissions (id, request_type, business_name, business_category, business_specialty, destination, contact_name, contact_role, contact_email, contact_phone, business_description, consent_at, status, created_at) VALUES
      ('${partnerId}', 'new_business', 'Synthetic unrelated host business', 'tourism_company', 'tour_operator', 'Kyoto', 'Host Contact', 'Owner', 'host-contact@example.test', '+810000000000', 'Synthetic host data that must not be changed by traveler deletion.', '2026-11-01T00:00:00.000Z', 'approved', '2026-11-01T00:00:00.000Z');

    INSERT INTO host_accounts (id, partner_id, email, created_at, webauthn_user_id) VALUES
      ('host-account-delete-unrelated', '${partnerId}', 'host-login@example.test', '2026-11-01T00:00:00.000Z', 'synthetic-webauthn-user-id');

    INSERT INTO host_credentials (id, account_id, credential_id, public_key, counter, transports, device_type, backed_up, created_at) VALUES
      ('host-credential-delete-unrelated', 'host-account-delete-unrelated', 'synthetic-credential-id', 'synthetic-public-key', 1, '[]', 'singleDevice', 0, '2026-11-01T00:00:00.000Z');

    INSERT INTO businesses (id, partner_submission_id, name, category, specialty, country, website, description, contact_name, contact_email, contact_phone, status, is_placeholder, created_at, updated_at) VALUES
      ('business-delete-unrelated', '${partnerId}', 'Synthetic unrelated host business', 'tourism_company', 'tour_operator', 'Japan', 'https://example.test/host', 'Synthetic host profile that must remain intact.', 'Host Contact', 'host-contact@example.test', '+810000000000', 'approved', 0, '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z');

    INSERT INTO listings (id, business_id, destination_id, slug, title, type, summary, description, location_name, status, is_placeholder, is_verified, created_at, updated_at) VALUES
      ('listing-delete-unrelated', 'business-delete-unrelated', 'destination-amalfi-coast', 'synthetic-unrelated-host-listing', 'Synthetic unrelated host listing', 'stay', 'Synthetic listing.', 'Synthetic host listing that must not change.', 'General destination only', 'draft', 0, 0, '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z');

    INSERT INTO inquiries (id, name, email, destination, timing, notes, created_at, consent_at, status, reviewer_note, partner_id, intake_key, traveler_user_id) VALUES
      ('inquiry-delete-target', 'Traveler Contact', '${targetEmail}', 'Kyoto', 'April 2027', 'Retain this inquiry body and its host relationship.', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', 'contacted', 'Synthetic reviewer note.', '${partnerId}', 'synthetic-target-inquiry-key', '${targetUserId}'),
      ('inquiry-delete-target-guest', 'Traveler Guest Contact', '${targetEmail}', 'Kyoto', 'April 2027', 'Retain the verified-email guest inquiry body.', '2026-11-02T00:00:00.000Z', '2026-11-02T00:00:00.000Z', 'new', '', NULL, 'synthetic-target-guest-inquiry-key', NULL),
      ('inquiry-delete-unrelated-traveler', 'Unrelated Traveler', '${otherEmail}', 'Ubud', 'May 2027', 'Unrelated traveler inquiry; keep unchanged.', '2026-11-03T00:00:00.000Z', '2026-11-03T00:00:00.000Z', 'new', '', NULL, 'synthetic-other-inquiry-key', '${otherUserId}'),
      ('inquiry-delete-unrelated-host', 'Guest Contact', 'guest-contact@example.test', 'Amalfi Coast', 'June 2027', 'Unrelated inquiry for the host; keep unchanged.', '2026-11-05T00:00:00.000Z', '2026-11-05T00:00:00.000Z', 'new', '', '${partnerId}', 'synthetic-host-inquiry-key', NULL);
  `);
}

async function assertUnchanged(expected, context) {
  assert.deepEqual(await snapshot(), expected, `${context}: no D1 row or field may change before provider deletion succeeds.`);
}

async function executeSuite() {
  await (await import('node:fs/promises')).mkdir(project, { recursive: true, mode: 0o700 });
  await (await import('node:fs/promises')).mkdir(home, { recursive: true, mode: 0o700 });
  await symlink(path.join(root, 'src'), path.join(project, 'src'), 'dir');
  await symlink(path.join(root, 'migrations'), path.join(project, 'migrations'), 'dir');
  await symlink(path.join(root, 'tests'), path.join(project, 'tests'), 'dir');

  await writeIsolatedConfig('none');
  runCli(['d1', 'migrations', 'apply', 'DB', '--local', '--config', configPath, '--persist-to', persist]);
  seedFixtures();
  const before = await snapshot();
  const beforeTargetInquiry = before.inquiries.find(row => row.id === 'inquiry-delete-target');
  assert.ok(beforeTargetInquiry, 'The synthetic target inquiry fixture must exist.');
  assert.equal(before.traveler_trips.length, 2);
  assert.equal(before.traveler_saved_places.length, 2);
  assert.equal(before.inquiries.length, 4);

  let base = await startWorker('failure');
  let response;
  try {
    const authConfigResponse = await fetchWithConnectionClose(`${base}/api/auth/config`);
    const authConfigBody = await authConfigResponse.json();
    assert.ok(!JSON.stringify(authConfigBody).includes(adminKey), 'The service-role key must never be exposed to the client auth config.');

    await resetProviderDeleteCalls(base);
    response = await requestDeletion(base, { origin: 'https://attacker.example' });
    assert.equal(response.status, 403, 'Cross-origin account deletion must be rejected.');
    assert.deepEqual(await providerDeleteCalls(base), [], 'Cross-origin requests must not invoke identity deletion.');
    await assertUnchanged(before, 'Cross-origin request');

    await resetProviderDeleteCalls(base);
    response = await requestDeletion(base, { body: { confirm: false } });
    assert.equal(response.status, 400, 'Account deletion must require explicit confirmation.');
    assert.deepEqual(await providerDeleteCalls(base), [], 'Missing confirmation must not invoke identity deletion.');
    await assertUnchanged(before, 'Missing confirmation');

    await resetProviderDeleteCalls(base);
    response = await requestDeletion(base, { token: unverifiedToken });
    const unverifiedResponseText = await response.text();
    let unverifiedResponseBody;
    try { unverifiedResponseBody = JSON.parse(unverifiedResponseText); } catch { unverifiedResponseBody = null; }
    assert.equal(response.status, 403,
      `An unverified identity must not be deleted (received HTTP ${response.status}; body: ${unverifiedResponseText}).`);
    assert.equal(unverifiedResponseBody?.error, 'A verified email address is required.',
      `The unverified identity response must explain the verification requirement (body: ${unverifiedResponseText}).`);
    assert.deepEqual(await providerDeleteCalls(base), [], 'An unverified identity must not invoke provider deletion.');
    await assertUnchanged(before, 'Unverified identity');
  } finally {
    await stopWorker();
  }

  // Missing deletion-provider readiness must fail closed without any D1 changes.
  base = await startWorker('none');
  try {
    response = await requestDeletion(base);
    assert.equal(response.status, 503, 'Deletion must fail closed when the identity-deletion provider is absent.');
    assert.deepEqual(await providerDeleteCalls(base), [], 'An absent provider must not receive a deletion request.');
    await assertUnchanged(before, 'Provider absent');
  } finally {
    await stopWorker();
  }

  // A configured provider failure must also leave all D1 rows and fields untouched.
  base = await startWorker('failure');
  try {
    response = await requestDeletion(base);
    assert.equal(response.status, 503, 'A failed identity-provider deletion must be reported as unavailable/failure.');
    const providerFailure = await response.json();
    assert.notEqual(providerFailure.providerDeleted, true, 'A provider failure must never claim the provider account was deleted.');
    assert.notEqual(providerFailure.code, 'PROVIDER_DELETED_LOCAL_CLEANUP_FAILED', 'The partial-failure code must be reserved for successful provider deletion.');
    assert.deepEqual(await providerDeleteCalls(base), [targetUserId], 'The failed-provider case must exercise one synthetic provider deletion.');
    await assertUnchanged(before, 'Provider failure');
  } finally {
    await stopWorker();
  }

  // If provider deletion succeeds but a later D1 statement fails, return a partial-failure
  // response and rely on D1 batch atomicity so no subset of local rows is cleared.
  query(`CREATE TRIGGER fail_target_account_trip_delete BEFORE DELETE ON traveler_trips
    WHEN OLD.user_id = '${targetUserId}' BEGIN SELECT RAISE(ABORT, 'synthetic D1 deletion failure'); END`);
  try {
    base = await startWorker('success');
    try {
      response = await requestDeletion(base);
      const partialFailure = await response.json();
      assert.equal(response.status, 503, 'D1 cleanup failure after provider deletion must not report success.');
      assert.match(partialFailure.error || '', /identity account was deleted.*could not finish clearing its local data/i,
        'The partial failure must plainly say identity deletion succeeded but local cleanup failed.');
      assert.equal(partialFailure.code, 'PROVIDER_DELETED_LOCAL_CLEANUP_FAILED', 'The partial failure must expose the stable machine-readable code.');
      assert.equal(partialFailure.providerDeleted, true, 'The partial failure must state that provider deletion succeeded.');
      assert.deepEqual(await providerDeleteCalls(base), [targetUserId], 'The injected D1 failure must occur after exactly one provider deletion.');
      await assertUnchanged(before, 'D1 cleanup failure');
    } finally {
      await stopWorker();
    }
  } finally {
    query('DROP TRIGGER IF EXISTS fail_target_account_trip_delete');
  }

  // Only a confirmed identity-provider success may remove the target's own
  // trips/places and redact identity/contact fields from retained inquiry rows.
  base = await startWorker('success');
  await resetProviderDeleteCalls(base);
  try {
    response = await requestDeletion(base, { body: { confirm: true, userId: otherUserId } });
    assert.ok(response.ok, `Successful mock identity deletion should complete (received ${response.status}).`);
    const successfulDeletion = await response.json();
    assert.notEqual(successfulDeletion.providerDeleted, true, 'A completed response must reserve providerDeleted for the partial-failure state.');
    assert.notEqual(successfulDeletion.code, 'PROVIDER_DELETED_LOCAL_CLEANUP_FAILED', 'The partial-failure code must not appear on success.');
    assert.deepEqual(await providerDeleteCalls(base), [targetUserId], 'The success case must delete only the verified account from the mock provider.');
  } finally {
    await stopWorker();
  }

  const after = await snapshot();
  assert.deepEqual(after.traveler_trips.map(row => row.id), [otherTripId], 'Only the deleted traveler’s trips may be removed.');
  assert.deepEqual(after.traveler_trip_places.map(row => row.id), ['place-delete-unrelated'], 'Only places belonging to the deleted traveler’s trips may be removed.');
  assert.deepEqual(after.traveler_saved_places.map(row => row.id), ['saved-delete-unrelated'], 'Only the deleted traveler’s saved places may be removed.');
  assert.equal(after.inquiries.length, before.inquiries.length, 'Inquiry rows are retained indefinitely; account deletion must not delete them.');

  const targetInquiryIds = ['inquiry-delete-target', 'inquiry-delete-target-guest'];
  const redactedInquiries = after.inquiries.filter(row => targetInquiryIds.includes(row.id));
  assert.equal(redactedInquiries.length, targetInquiryIds.length, 'Linked and exact-email guest inquiry rows must remain.');
  for (const inquiry of redactedInquiries) {
    const beforeInquiry = before.inquiries.find(row => row.id === inquiry.id);
    assert.equal(inquiry.traveler_user_id, null, 'A retained inquiry must no longer link to the deleted account.');
    assert.equal(inquiry.name, '', 'A retained inquiry must have its direct name identifier cleared.');
    assert.equal(inquiry.email, '', 'A retained inquiry must have its direct email identifier cleared.');
    for (const field of Object.keys(beforeInquiry)) {
      if (['traveler_user_id', 'name', 'email'].includes(field)) continue;
      assert.deepEqual(inquiry[field], beforeInquiry[field], `The inquiry’s non-identity field ${field} must remain unchanged.`);
    }
  }

  const otherInquiriesBefore = before.inquiries.filter(row => !targetInquiryIds.includes(row.id));
  const otherInquiriesAfter = after.inquiries.filter(row => !targetInquiryIds.includes(row.id));
  assert.deepEqual(otherInquiriesAfter, otherInquiriesBefore, 'Unrelated traveler and host inquiries must remain unchanged.');
  for (const table of ['partner_submissions', 'host_accounts', 'host_credentials', 'businesses', 'listings']) {
    assert.deepEqual(after[table], before[table], `Unrelated host/business table ${table} must remain unchanged.`);
  }

  console.log('Isolated traveler account-deletion tests passed: same-origin, explicit confirmation and verified identity gates; absent/failed provider are fail-closed; D1 partial failure is reported without partial local mutation; success removes only the target traveler’s trips/places, retains and de-identifies inquiry contacts, and preserves unrelated traveler/host/business data.');
}

try {
  await executeSuite();
} finally {
  await stopWorker();
  await rm(tempRoot, { recursive: true, force: true });
}
