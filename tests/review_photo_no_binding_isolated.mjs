import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import net from 'node:net';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = path.join(root, 'node_modules', '.bin', 'wrangler');
const tempRoot = await mkdtemp(path.join(tmpdir(), 'luxentia-review-no-photo-binding-'));
const persist = path.join(tempRoot, 'd1-persist');
const configPath = path.join(tempRoot, 'wrangler.jsonc');
const home = path.join(tempRoot, 'home');
const reviewKey = 'synthetic-no-photo-binding-review-key-only-for-disposable-d1';
const proofHashKey = 'synthetic-only-proof-hmac-key-for-disposable-no-photo-tests';
let worker = null;
let workerLogs = '';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function env(extra = {}) {
  return { PATH: process.env.PATH || '/usr/bin:/bin', HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'),
    TMPDIR: tempRoot, CI: '1', WRANGLER_SEND_METRICS: 'false', ...extra };
}
function runCli(args) {
  const result = spawnSync(wrangler, args, { cwd: root, encoding: 'utf8', timeout: 120_000, env: env() });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Isolated Wrangler command failed (${args.join(' ')}):\n${(result.stderr || result.stdout || '').slice(-5000)}`);
  return result.stdout;
}
function sql(value) { return `'${String(value).replaceAll("'", "''")}'`; }
function query(statement) {
  const output = runCli(['d1', 'execute', 'DB', '--local', '--config', configPath, '--persist-to', persist, '--json', '--command', statement]);
  for (let offset = 0; offset < output.length; offset += 1) {
    if (output[offset] !== '[' && output[offset] !== '{') continue;
    try { const parsed = JSON.parse(output.slice(offset)); return (Array.isArray(parsed) ? parsed : [parsed]).flatMap(item => item?.results || []); } catch {}
  }
  throw new Error('Wrangler returned no JSON result for isolated no-photo-binding query.');
}
async function freePort() {
  const server = net.createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
async function main() {
  const config = {
    '$schema': path.join(root, 'node_modules', 'wrangler', 'config-schema.json'),
    name: 'luxentia-review-no-photo-binding-isolated-test',
    main: path.join(root, 'src', 'worker.js'),
    compatibility_date: '2025-09-01', compatibility_flags: ['nodejs_compat'],
    assets: { directory: path.join(root, 'public'), binding: 'ASSETS', run_worker_first: ['/api/*', '/', '/review-form', '/how-we-choose'] },
    vars: {
      LUXENTIA_REVIEW_TOKEN: reviewKey, REVIEWER_EMAIL: 'no-photo-reviewer@example.test', RETENTION_POLICY: 'no limit',
      REVIEW_PROOF_HASH_SECRET: proofHashKey,
      HOST_WEBAUTHN_RP_ID: 'localhost', HOST_WEBAUTHN_ORIGIN: 'http://localhost:8787',
      SUPABASE_TRAVELER_AUTH_ENABLED: 'false', SUPABASE_EMAIL_LINK_ENABLED: 'false', SUPABASE_GOOGLE_ENABLED: 'false',
    },
    d1_databases: [{ binding: 'DB', database_name: 'luxentia-review-no-photo-binding-isolated-test',
      database_id: '00000000-0000-0000-0000-000000000015', migrations_dir: path.join(root, 'migrations') }],
  };
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  runCli(['d1', 'migrations', 'apply', 'DB', '--local', '--config', configPath, '--persist-to', persist]);
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(wrangler, ['dev', '--local', '--config', configPath, '--persist-to', persist,
    '--ip', '127.0.0.1', '--port', String(port), '--show-interactive-dev-session=false'],
  { cwd: root, env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
  worker = child;
  child.stdout.on('data', chunk => { workerLogs = `${workerLogs}${chunk}`.slice(-12_000); });
  child.stderr.on('data', chunk => { workerLogs = `${workerLogs}${chunk}`.slice(-12_000); });
  let exited = false; child.once('exit', () => { exited = true; });
  let ready = false;
  for (let attempt = 0; attempt < 180; attempt += 1) {
    if (exited) throw new Error(`Isolated app Worker exited early:\n${workerLogs}`);
    try { const response = await fetch(`${base}/api/health`); if (response.ok && (await response.json()).database === 'connected') { ready = true; break; } } catch {}
    await delay(100);
  }
  assert.ok(ready, `Isolated no-photo-binding Worker did not become ready:\n${workerLogs}`);

  const now = new Date().toISOString();
  const partner = '60000000-0000-4000-8000-000000000001';
  const listing = 'listing-phase4-no-photo-binding';
  const inquiry = '60000000-0000-4000-8000-000000000002';
  query(`INSERT INTO partner_submissions (id, request_type, business_name, business_category, business_specialty, destination, contact_name, contact_email, business_description, consent_at, status, created_at)
    VALUES (${sql(partner)}, 'new_business', 'Synthetic No Photo Host', 'small_business', 'dining', 'Ubud', 'Synthetic Host', 'no-photo-host@example.test', 'Disposable local fixture only; not a real business.', ${sql(now)}, 'approved', ${sql(now)});
    INSERT INTO businesses (id, partner_submission_id, name, category, specialty, country, website, description, status, is_placeholder, created_at, updated_at)
    VALUES ('business-phase4-no-photo', ${sql(partner)}, 'Synthetic No Photo Host', 'small_business', 'dining', 'Indonesia', 'https://business.example.test', 'Disposable local business fixture only.', 'approved', 0, ${sql(now)}, ${sql(now)});
    INSERT INTO listings (id, partner_submission_id, business_id, destination_id, slug, title, type, status, is_placeholder, is_verified, created_at, updated_at)
    VALUES (${sql(listing)}, ${sql(partner)}, 'business-phase4-no-photo', 'destination-ubud', 'phase4-no-photo-binding', 'Synthetic No Photo Test', 'stay', 'published', 0, 0, ${sql(now)}, ${sql(now)});
    INSERT INTO inquiries (id, name, email, destination, created_at, consent_at, status, partner_id)
    VALUES (${sql(inquiry)}, 'Synthetic Traveler', 'no-photo-traveler@example.test', 'Ubud', ${sql(now)}, ${sql(now)}, 'closed', ${sql(partner)});`);
  const adminHeaders = { authorization: `Bearer ${reviewKey}`, origin: base, 'content-type': 'application/json' };
  const inviteResponse = await fetch(`${base}/api/admin/review-invites`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({
    listingId: listing, inquiryId: inquiry, conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'synthetic-no-photo-proof',
  }) });
  const invite = await inviteResponse.json();
  assert.equal(inviteResponse.status, 201, `Invite creation failed: ${JSON.stringify(invite)}`);
  const token = new URLSearchParams(new URL(invite.reviewUrl).hash.slice(1)).get('token');

  const configResponse = await fetch(`${base}/api/reviews/photo-config`);
  const photoConfig = await configResponse.json();
  assert.deepEqual(photoConfig, {
    available: false, publicServing: false,
    message: 'Photos can be attached for private moderation only; public photo access is disabled until safe image validation is available.',
  });
  const formHtml = await (await fetch(`${base}/review-form`)).text();
  const formJs = await (await fetch(`${base}/review-form.js`)).text();
  assert.match(formHtml, /id="review-photos"[^>]*disabled/);
  assert.match(formJs, /photoInput\.disabled = !photoStorageAvailable/);

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mMUqbD5z8DAwMDEAAUAGoABy5xWU6QAAAAASUVORK5CYII=', 'base64');
  const payload = {
    token, rating: 5, serviceRating: 4, settingRating: 4, valueRating: 4, atmosphereRating: 5,
    body: 'Synthetic no-binding test review with enough characters.',
    travelMonth: new Date(Date.now() - 31 * 86_400_000).toISOString().slice(0, 7), tripType: 'family',
    photos: [{ mimeType: 'image/png', dataBase64: png.toString('base64'), altText: 'Synthetic private photo.' }],
  };
  const rejectedPhoto = await fetch(`${base}/api/reviews`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  assert.equal(rejectedPhoto.status, 503, 'A Worker without approved R2 rejects photo submissions.');
  assert.equal(query(`SELECT redeemed_at FROM review_invites WHERE inquiry_id = ${sql(inquiry)}`)[0].redeemed_at, null,
    'A storage configuration error does not consume the one-time invite.');
  assert.equal(query('SELECT COUNT(*) AS n FROM review_photos')[0].n, 0, 'No photo metadata or bytes are written without the storage binding.');

  const noPhotoPayload = { ...payload, photos: [] };
  const textReview = await fetch(`${base}/api/reviews`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(noPhotoPayload) });
  assert.equal(textReview.status, 201, 'The traveler can submit the same review without photos.');
  assert.equal(query('SELECT COUNT(*) AS n FROM reviews')[0].n, 1);
  const publicPhoto = await fetch(`${base}/api/reviews/photos/70000000-0000-4000-8000-000000000001`);
  assert.equal(publicPhoto.status, 404, 'Public photo serving is unavailable without a safe storage pipeline.');
  console.log('PASS: no-R2 Worker reports photos unavailable, rejects attachment without consuming the invitation, accepts text-only reviews, and keeps public photos disabled.');
}

try {
  await main();
} catch (error) {
  console.error(error?.stack || error);
  if (workerLogs) console.error(`\nIsolated Worker log tail:\n${workerLogs}`);
  process.exitCode = 1;
} finally {
  const child = worker; worker = null;
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await Promise.race([once(child, 'exit'), delay(5000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  await rm(tempRoot, { recursive: true, force: true });
}
