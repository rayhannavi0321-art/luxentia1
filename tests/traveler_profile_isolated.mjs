import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import net from 'node:net';
import { randomUUID } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = path.join(root, 'tests');
const wrangler = path.join(root, 'node_modules', '.bin', 'wrangler');
const configPath = path.join(testsDir, 'wrangler.traveler-profile-test.jsonc');
const configText = await readFile(configPath, 'utf8');
assert.match(configText, /"database_id"\s*:\s*"00000000-0000-0000-0000-000000000002"/,
  'The profile test must use its dedicated dummy local D1 ID.');
assert.doesNotMatch(configText, /"account_id"\s*:|SUPABASE_|TRAVELER_AUTH/,
  'The test config must not target a Cloudflare account or enable an identity provider.');
assert.match(configText, /"main"\s*:\s*"\.\/traveler_profile_test_worker\.js"/,
  'The test config must use the test-only Worker entrypoint.');

const persist = await mkdtemp(path.join(tmpdir(), 'luxentia-traveler-profile-local-d1-'));
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
let activeWorker = null;

function runCli(args) {
  const result = spawnSync(wrangler, args, { cwd: root, encoding: 'utf8', timeout: 120_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Local Wrangler command failed (${args.join(' ')}):\n${(result.stderr || result.stdout || '').slice(-4000)}`);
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
async function startWorker() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const args = ['dev', '--local', '--config', configPath, '--persist-to', persist,
    '--ip', '127.0.0.1', '--port', String(port), '--show-interactive-dev-session=false'];
  let logs = '';
  const child = spawn(wrangler, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  activeWorker = child;
  child.stdout.on('data', chunk => { logs = `${logs}${chunk}`.slice(-8000); });
  child.stderr.on('data', chunk => { logs = `${logs}${chunk}`.slice(-8000); });
  let exited = false;
  child.once('exit', () => { exited = true; });
  for (let attempt = 0; attempt < 180; attempt += 1) {
    if (exited) throw new Error(`Local test Worker exited before becoming ready:\n${logs}`);
    try {
      const response = await fetch(`${base}/api/account`);
      if (response.status === 401) return { base, child };
      if (response.status >= 500) throw new Error(`Test Worker returned ${response.status}: ${await response.text()}\n${logs}`);
    } catch (error) {
      if (error.message?.startsWith('Test Worker returned')) throw error;
    }
    await delay(100);
  }
  throw new Error(`Timed out waiting for the local test Worker:\n${logs}`);
}
async function stopWorker() {
  const child = activeWorker;
  activeWorker = null;
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([once(child, 'exit'), delay(5000)]);
  if (child.exitCode === null) child.kill('SIGKILL');
}
async function getJson(base, route, token, extraHeaders = {}) {
  const response = await fetch(`${base}${route}`, {
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extraHeaders },
  });
  let body = {};
  try { body = await response.json(); } catch {}
  return { response, body };
}
async function postJson(base, route, token, payload) {
  const response = await fetch(`${base}${route}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, origin: base, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  let body = {};
  try { body = await response.json(); } catch {}
  return { response, body };
}

const userA = '82c48436-755a-4c8f-ae72-4ed41705b4bf';
const userB = '1a37c6f4-d509-4a6c-97ee-3917666e57b4';
const inquiryA = '220ad1e3-92e6-4aa4-91f0-7faf4f90bb81';
const inquiryB = 'f47f72ba-0d91-43ce-b2ec-044665d48cc5';
const inquiryGuestA = 'a3f6e777-f1e1-4c41-a140-806138004103';
const inquiryLookalike = '05a6f084-3513-4d6e-897f-9050c10430a4';
const tripA = 'ca07f915-e5b3-41df-9c70-e3c5b42b6211';
const tripB = 'ffac01f4-b55b-4b48-9d90-b189be2b0fd5';
const tripPlaceA = '2412f1a7-bfe6-4870-a958-16983b0102e6';
const tripPlaceB = 'e10547e3-0243-41e3-81c2-c829da8a91b0';

try {
  // All migrations and records are created in a fresh temp directory with the dedicated dummy local D1 config.
  runCli(['d1', 'migrations', 'apply', 'DB', '--local', '--config', configPath, '--persist-to', persist]);
  query(`INSERT INTO inquiries (id, name, email, destination, timing, notes, status, created_at, traveler_user_id) VALUES
    ('${inquiryA}', 'Synthetic Traveler A', 'traveler-a@example.test', 'Kyoto A', 'Spring 2027', 'private-note-account-a', 'new', '2026-11-08T10:00:00.000Z', '${userA}'),
    ('${inquiryB}', 'Synthetic Traveler B', 'traveler-b@example.test', 'Kyoto B', 'Autumn 2027', 'private-note-account-b', 'contacted', '2026-11-08T11:00:00.000Z', '${userB}'),
    ('${inquiryGuestA}', 'Synthetic Guest A', 'TRAVELER-A@example.test', 'Kyoto Guest A', 'Summer 2027', 'private-note-guest-a', 'new', '2026-11-08T12:00:00.000Z', NULL),
    ('${inquiryLookalike}', 'Synthetic Lookalike', 'traveler-a+other@example.test', 'Kyoto Lookalike', '', 'private-note-lookalike', 'new', '2026-11-08T13:00:00.000Z', NULL);`);
  query(`INSERT INTO traveler_trips (id, user_id, name, destination, travel_date, style, created_at, updated_at) VALUES
    ('${tripA}', '${userA}', 'Traveler A Kyoto', 'Kyoto', '2027-04-01', 'culture', '2026-11-08T10:00:00.000Z', '2026-11-08T10:00:00.000Z'),
    ('${tripB}', '${userB}', 'Traveler B Kyoto', 'Kyoto', '2027-10-01', 'food', '2026-11-08T11:00:00.000Z', '2026-11-08T11:00:00.000Z');`);
  query(`INSERT INTO traveler_trip_places (id, trip_id, name, place_url, day_number, sort_order, created_at) VALUES
    ('${tripPlaceA}', '${tripA}', 'A saved temple', '/stays/a-temple', 1, 0, '2026-11-08T10:05:00.000Z'),
    ('${tripPlaceB}', '${tripB}', 'B saved garden', '/stays/b-garden', 2, 0, '2026-11-08T11:05:00.000Z');`);

  const { base } = await startWorker();
  const unauthenticated = await getJson(base, `/api/account?userId=${userB}`, '', { 'x-user-id': userB });
  assert.equal(unauthenticated.response.status, 401, 'A client-selected account ID must not replace a missing verified identity.');

  const profileA = await getJson(base, `/api/account?userId=${userB}`, 'synthetic-account-a-token', { 'x-user-id': userB });
  assert.equal(profileA.response.status, 200);
  assert.equal(profileA.body.account.email, 'traveler-a@example.test', 'The server verifier, not a client-supplied ID, determines account identity.');
  assert.deepEqual(profileA.body.trips.map(item => item.id), [tripA], 'Traveler A receives only their own trip records from D1.');
  assert.equal(profileA.body.trips[0].places[0].id, tripPlaceA, 'Trip places are read from D1 and remain scoped to the owner.');
  const idsA = profileA.body.inquiries.map(item => item.id).sort();
  assert.deepEqual(idsA, [inquiryA, inquiryGuestA].sort(), 'Traveler A receives only their own inquiries and exact verified-email guest matches.');
  assert.ok(!JSON.stringify(profileA.body).includes(inquiryB), 'Traveler A must not see Traveler B\'s inquiry.');
  assert.ok(!JSON.stringify(profileA.body).includes('private-note-'), 'The profile response must not return unneeded inquiry notes.');
  assert.ok(!JSON.stringify(profileA.body).includes('traveler-a+other@example.test'), 'A similar but non-matching email must not be linked or exposed.');
  assert.ok(!JSON.stringify(profileA.body).includes(tripB), 'Traveler A must not see Traveler B\'s D1 trip.');
  assert.ok(!JSON.stringify(profileA.body).includes('B saved garden'), 'Traveler A must not see Traveler B\'s D1 trip place.');

  const profileB = await getJson(base, `/api/account?userId=${userA}`, 'synthetic-account-b-token', { 'x-user-id': userA });
  assert.equal(profileB.response.status, 200);
  assert.equal(profileB.body.account.email, 'traveler-b@example.test');
  assert.deepEqual(profileB.body.trips.map(item => item.id), [tripB], 'Traveler B receives only their own trip records from D1.');
  assert.equal(profileB.body.trips[0].places[0].id, tripPlaceB, 'Traveler B receives their own D1 trip places.');
  assert.deepEqual(profileB.body.inquiries.map(item => item.id), [inquiryB], 'Traveler B receives only inquiries scoped to Traveler B\'s verified identity.');
  assert.ok(!JSON.stringify(profileB.body).includes(inquiryA), 'Traveler B must not see Traveler A\'s inquiry.');
  assert.ok(!JSON.stringify(profileB.body).includes('Kyoto Guest A'), 'Traveler B must not see Traveler A\'s matched guest inquiry.');
  assert.ok(!JSON.stringify(profileB.body).includes(tripA), 'Traveler B must not see Traveler A\'s D1 trip.');
  assert.ok(!JSON.stringify(profileB.body).includes('A saved temple'), 'Traveler B must not see Traveler A\'s D1 trip place.');

  const exportA = await getJson(base, `/api/account/export?userId=${userB}`, 'synthetic-account-a-token', { 'x-user-id': userB });
  assert.equal(exportA.response.status, 200);
  assert.deepEqual(exportA.body.inquiries.map(item => item.id).sort(), [inquiryA, inquiryGuestA].sort(), 'The full export must retain the same server-identity scope.');
  assert.ok(!JSON.stringify(exportA.body).includes('private-note-account-b'), 'Account A export must exclude Account B inquiry content.');
  assert.ok(!JSON.stringify(exportA.body).includes('traveler-b@example.test'), 'Account A export must exclude Account B identity data.');

  const ownership = query(`SELECT id, traveler_user_id FROM inquiries WHERE id IN ('${inquiryA}', '${inquiryB}', '${inquiryGuestA}', '${inquiryLookalike}') ORDER BY id`);
  const ownerByInquiry = new Map(ownership.map(row => [row.id, row.traveler_user_id]));
  assert.equal(ownerByInquiry.get(inquiryGuestA), userA, 'A guest record is linked only after exact verified-email match.');
  assert.equal(ownerByInquiry.get(inquiryA), userA, 'Existing owner attribution remains unchanged.');
  assert.equal(ownerByInquiry.get(inquiryB), userB, 'Another synthetic account attribution remains unchanged.');
  assert.equal(ownerByInquiry.get(inquiryLookalike), null, 'A non-exact email match remains unclaimed.');

  const stamp = '2026-11-08T14:00:00.000Z';
  query(`INSERT INTO traveler_trips (id, user_id, name, destination, style, created_at, updated_at) VALUES ${Array.from({ length: 98 }, (_, index) =>
    `('${randomUUID()}', '${userA}', 'Synthetic quota trip ${index}', 'Kyoto', 'culture', '${stamp}', '${stamp}')`).join(',')};`);
  const tripAttempts = await Promise.all(Array.from({ length: 12 }, (_, index) => postJson(base, '/api/account/trips', 'synthetic-account-a-token', {
    name: `Concurrent trip ${index}`, destination: 'Kyoto', style: 'culture',
  })));
  assert.equal(tripAttempts.filter(item => item.response.status === 201).length, 1,
    'Concurrent account trip inserts admit only the final available slot below the 100-trip cap.');
  assert.ok(tripAttempts.filter(item => item.response.status !== 201).every(item => item.response.status === 409),
    'Over-cap concurrent trip writes return controlled conflicts.');
  assert.equal(Number(query(`SELECT COUNT(*) AS count FROM traveler_trips WHERE user_id = '${userA}'`)[0].count), 100,
    'The account trip cap remains exactly 100 under concurrent inserts.');

  query(`INSERT INTO traveler_trip_places (id, trip_id, name, place_url, day_number, sort_order, created_at) VALUES ${Array.from({ length: 58 }, (_, index) =>
    `('${randomUUID()}', '${tripB}', 'Synthetic quota place ${index}', '/stays/quota-${index}', 3, ${index + 1}, '${stamp}')`).join(',')};`);
  const placeAttempts = await Promise.all(Array.from({ length: 12 }, (_, index) => postJson(base, `/api/account/trips/${tripB}/places`, 'synthetic-account-b-token', {
    name: `Concurrent place ${index}`, url: `/stays/concurrent-${index}`, dayNumber: 4,
  })));
  assert.equal(placeAttempts.filter(item => item.response.status === 201).length, 1,
    'Concurrent place inserts admit only the final available slot below the 60-place trip cap.');
  assert.ok(placeAttempts.filter(item => item.response.status !== 201).every(item => item.response.status === 409),
    'Over-cap concurrent trip-place writes return controlled conflicts.');
  assert.equal(Number(query(`SELECT COUNT(*) AS count FROM traveler_trip_places WHERE trip_id = '${tripB}'`)[0].count), 60,
    'The trip-place cap remains exactly 60 under concurrent inserts.');

  query(`INSERT INTO traveler_saved_places (id, user_id, name, place_url, created_at, updated_at) VALUES ${Array.from({ length: 199 }, (_, index) =>
    `('${randomUUID()}', '${userA}', 'Synthetic saved place ${index}', '/destinations/saved-${index}', '${stamp}', '${stamp}')`).join(',')};`);
  const savedPlaceAttempts = await Promise.all(Array.from({ length: 12 }, (_, index) => postJson(base, '/api/account/places', 'synthetic-account-a-token', {
    name: `Concurrent saved place ${index}`, url: `/destinations/concurrent-${index}`,
  })));
  assert.equal(savedPlaceAttempts.filter(item => item.response.status === 201).length, 1,
    'Concurrent saved-place inserts admit only the final available slot below the 200-place account cap.');
  assert.ok(savedPlaceAttempts.filter(item => item.response.status !== 201).every(item => item.response.status === 409),
    'Over-cap saved-place writes return controlled conflicts.');
  assert.equal(Number(query(`SELECT COUNT(*) AS count FROM traveler_saved_places WHERE user_id = '${userA}'`)[0].count), 200,
    'The saved-place cap remains exactly 200 under concurrent inserts.');

  const storedCounts = query('SELECT COUNT(*) AS count FROM inquiries');
  assert.equal(Number(storedCounts[0]?.count), 4, 'The D1 fixture must contain only the four synthetic inquiries created by this test.');
  const storedTripCounts = query('SELECT COUNT(*) AS count FROM traveler_trips');
  assert.equal(Number(storedTripCounts[0]?.count), 101, 'Concurrent synthetic traveler trip attempts must not exceed the two account caps.');
  const storedTripPlaceCounts = query('SELECT COUNT(*) AS count FROM traveler_trip_places');
  assert.equal(Number(storedTripPlaceCounts[0]?.count), 61, 'Concurrent synthetic trip-place attempts must not exceed the trip cap.');
  console.log('Isolated traveler profile tests passed: verified-identity scoping, exact verified-email guest linking, account-scoped export, and concurrent D1 caps of 100 trips, 60 trip places, and 200 saved places.');
} finally {
  await stopWorker();
  await rm(persist, { recursive: true, force: true });
}
