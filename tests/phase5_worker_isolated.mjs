import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import net from 'node:net';
import { runPhase5WorkerChecks } from './phase5_worker_checks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = path.join(root, 'node_modules', '.bin', 'wrangler');
const tempRoot = await mkdtemp(path.join(tmpdir(), 'luxentia-phase5-worker-'));
const persist = path.join(tempRoot, 'd1-persist');
const configPath = path.join(tempRoot, 'wrangler.jsonc');
const home = path.join(tempRoot, 'home');
const reviewKey = 'synthetic-local-review-key-only-for-disposable-d1-phase5-tests';
const proofHashKey = 'synthetic-only-proof-hmac-key-for-disposable-phase5-tests';
let worker = null;
let workerLogs = '';
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
function isolatedEnv(extra = {}) {
  return { PATH: process.env.PATH || '/usr/bin:/bin', HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'),
    TMPDIR: tempRoot, CI: '1', WRANGLER_SEND_METRICS: 'false', ...extra };
}
function runCli(args) {
  const result = spawnSync(wrangler, args, { cwd: root, encoding: 'utf8', timeout: 120_000, env: isolatedEnv() });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Isolated Wrangler command failed (${args.join(' ')}):\n${(result.stderr || result.stdout || '').slice(-5000)}`);
  return result.stdout;
}
function sql(value) { return `'${String(value).replaceAll("'", "''")}'`; }
function query(statement) {
  const output = runCli(['d1', 'execute', 'DB', '--local', '--config', configPath, '--persist-to', persist, '--json', '--command', statement]);
  for (let offset = 0; offset < output.length; offset += 1) {
    if (output[offset] !== '[' && output[offset] !== '{') continue;
    try {
      const parsed = JSON.parse(output.slice(offset));
      return (Array.isArray(parsed) ? parsed : [parsed]).flatMap(item => item?.results || []);
    } catch {}
  }
  throw new Error('Wrangler returned no JSON result for isolated Phase 5 fixture query.');
}
async function freePort() {
  const server = net.createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
async function main() {
  const config = {
    '$schema': path.join(root, 'node_modules', 'wrangler', 'config-schema.json'),
    name: 'luxentia-phase5-worker-isolated-test',
    main: path.join(root, 'src', 'worker.js'),
    compatibility_date: '2025-09-01', compatibility_flags: ['nodejs_compat'],
    assets: { directory: path.join(root, 'public'), binding: 'ASSETS', run_worker_first: ['/api/*', '/', '/directory', '/directory.html', '/stays', '/stays/*', '/experiences', '/experiences/*', '/destinations', '/destinations/*', '/journal', '/journal/*', '/sitemap.xml'] },
    vars: {
      LUXENTIA_REVIEW_TOKEN: reviewKey, REVIEWER_EMAIL: 'phase5-reviewer@example.test', RETENTION_POLICY: 'no limit',
      REVIEW_PROOF_HASH_SECRET: proofHashKey,
      HOST_WEBAUTHN_RP_ID: 'localhost', HOST_WEBAUTHN_ORIGIN: 'http://localhost:8787',
      SUPABASE_TRAVELER_AUTH_ENABLED: 'false', SUPABASE_EMAIL_LINK_ENABLED: 'false', SUPABASE_GOOGLE_ENABLED: 'false',
    },
    d1_databases: [{ binding: 'DB', database_name: 'luxentia-phase5-worker-isolated-test',
      database_id: '00000000-0000-4000-8000-000000000051', migrations_dir: path.join(root, 'migrations') }],
    r2_buckets: [{ binding: 'REVIEW_PHOTOS', bucket_name: 'luxentia-phase5-review-photos-isolated-test' }],
  };
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  runCli(['d1', 'migrations', 'apply', 'DB', '--local', '--config', configPath, '--persist-to', persist]);
  const timestamp = new Date().toISOString();
  // Synthetic listing-inquiry fixture: explicitly published only inside this disposable local D1.
  const partnerId = '80000000-0000-4000-8000-000000000001';
  const listingId = 'listing-phase5-worker-test';
  query(`INSERT INTO partner_submissions (id, request_type, business_name, business_category, business_specialty, business_country, destination,
      website, listing_title, listing_category, listing_subcategory, listing_destination, listing_detail, listing_description,
      contact_name, contact_email, business_description, consent_at, status, created_at)
    VALUES (${sql(partnerId)}, 'new_business', 'Synthetic Phase 5 Host', 'small_business', 'dining', 'Indonesia', 'Ubud',
      'https://business.example.test', 'Synthetic Ubud Table', 'small_business', 'dining', 'Ubud',
      'A synthetic listing detail for local tests.', 'A synthetic listing description longer than forty characters for local tests.',
      'Synthetic Host', 'phase5-host@example.test', 'A synthetic local-only business description for integration tests.',
      ${sql(timestamp)}, 'approved', ${sql(timestamp)});
    INSERT INTO businesses (id, partner_submission_id, name, category, specialty, country, website, description, status, is_placeholder, created_at, updated_at)
    VALUES ('business-phase5-worker-test', ${sql(partnerId)}, 'Synthetic Phase 5 Host', 'small_business', 'dining', 'Indonesia',
      'https://business.example.test', 'Synthetic local-only business description.', 'approved', 0, ${sql(timestamp)}, ${sql(timestamp)});
    INSERT INTO listings (id, partner_submission_id, business_id, destination_id, slug, title, type, summary, description, status, is_placeholder, is_verified, created_at, updated_at)
    VALUES (${sql(listingId)}, ${sql(partnerId)}, 'business-phase5-worker-test', 'destination-ubud', 'phase5-worker-test-listing',
      'Synthetic Ubud Table', 'dining', 'Synthetic listing inquiry and SEO fixture; published only in disposable local D1.',
      'Synthetic local-only published listing body for regression tests. This fictional fixture verifies server-rendered details, directory links, and inquiry publication gates. It is not a real business, venue, service, offer, review, rating, or availability claim.',
      'published', 0, 0, ${sql(timestamp)}, ${sql(timestamp)});`);

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(wrangler, ['dev', '--local', '--config', configPath, '--persist-to', persist,
    '--ip', '127.0.0.1', '--port', String(port), '--show-interactive-dev-session=false'],
  { cwd: root, env: isolatedEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  worker = child;
  child.stdout.on('data', chunk => { workerLogs = `${workerLogs}${chunk}`.slice(-12_000); });
  child.stderr.on('data', chunk => { workerLogs = `${workerLogs}${chunk}`.slice(-12_000); });
  let exited = false; child.once('exit', () => { exited = true; });
  let ready = false;
  for (let attempt = 0; attempt < 180; attempt += 1) {
    if (exited) throw new Error(`Isolated Phase 5 Worker exited early:\n${workerLogs}`);
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok && (await response.json()).database === 'connected') { ready = true; break; }
    } catch {}
    await delay(100);
  }
  assert.ok(ready, `Isolated Phase 5 Worker did not become ready:\n${workerLogs}`);
  await runPhase5WorkerChecks({ base, reviewKey, partnerId, listingId, query, sql });
  const consentBrowserRegression = spawnSync('python3', [path.join(root, 'tests', 'traveler_browser_smoke.py')], {
    cwd: root, encoding: 'utf8', timeout: 120_000, env: isolatedEnv({ BASE_URL: base }),
  });
  if (consentBrowserRegression.error) throw consentBrowserRegression.error;
  if (consentBrowserRegression.status !== 0) throw new Error(`Consent browser regression failed:\n${(consentBrowserRegression.stderr || consentBrowserRegression.stdout || '').slice(-7000)}`);
  process.stdout.write(consentBrowserRegression.stdout);
  console.log('PASS: browser consent regression ran against the disposable local Worker, not production.');
  console.log('PASS: Phase 5 test used a disposable local Worker, temporary D1/R2 state, synthetic records and no live email or production resources.');
}
try {
  await main();
} catch (error) {
  console.error(error?.stack || error);
  if (error?.cause) console.error('Cause:', error.cause?.stack || error.cause);
  await delay(200);
  if (workerLogs) console.error(`\nIsolated Worker log tail:\n${workerLogs}`);
  process.exitCode = 1;
} finally {
  const child = worker; worker = null;
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await Promise.race([once(child, 'exit').catch(() => {}), delay(5000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  await rm(tempRoot, { recursive: true, force: true });
}
