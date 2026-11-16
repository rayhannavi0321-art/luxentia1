import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import net from 'node:net';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = path.join(root, 'node_modules', '.bin', 'wrangler');
const tempRoot = await mkdtemp(path.join(tmpdir(), 'luxentia-closed-inquiry-compat-'));
const persist = path.join(tempRoot, 'd1-persist');
const configPath = path.join(tempRoot, 'wrangler.jsonc');
const home = path.join(tempRoot, 'home');
const reviewKey = 'synthetic-local-review-key-only-for-disposable-closed-inquiry-test';
const fixtures = {
  closed: '80000000-0000-4000-8000-000000000001',
  contacted: '80000000-0000-4000-8000-000000000002',
  new: '80000000-0000-4000-8000-000000000003',
};
let worker = null;
let workerLogs = '';
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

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
  if (!args.includes('--local')) throw new Error(`Refusing Wrangler command without --local: ${args.join(' ')}`);
  const result = spawnSync(wrangler, args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 120_000,
    env: isolatedEnv(),
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Local Wrangler command failed (${args.join(' ')}):\n${(result.stderr || result.stdout || '').slice(-7000)}`);
  }
  return result.stdout;
}

function sql(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function query(statement) {
  const output = runCli([
    'd1', 'execute', 'DB', '--local', '--config', configPath, '--persist-to', persist, '--json', '--command', statement,
  ]);
  for (let offset = 0; offset < output.length; offset += 1) {
    if (output[offset] !== '[' && output[offset] !== '{') continue;
    try {
      const parsed = JSON.parse(output.slice(offset));
      return (Array.isArray(parsed) ? parsed : [parsed]).flatMap(item => item?.results || []);
    } catch {}
  }
  throw new Error('Local Wrangler returned no JSON result for the disposable D1 fixture query.');
}

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function writeTemporaryProductionConfig() {
  const productionText = await readFile(path.join(root, 'wrangler.jsonc'), 'utf8');
  const productionConfig = JSON.parse(productionText.replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(productionConfig.compatibility_date, '2025-09-01', 'Production config should retain the requested compatibility date.');

  const testConfig = structuredClone(productionConfig);
  testConfig.name = 'luxentia-closed-inquiry-compat-isolated-test';
  testConfig.main = path.join(root, 'src', 'worker.js');
  testConfig.assets.directory = path.join(root, 'public');
  testConfig.d1_databases = testConfig.d1_databases.map(database => ({
    ...database,
    database_name: 'luxentia-closed-inquiry-compat-isolated-test',
    database_id: '00000000-0000-4000-8000-000000000016',
    migrations_dir: path.join(root, 'migrations'),
  }));
  testConfig.vars = { ...testConfig.vars, LUXENTIA_REVIEW_TOKEN: reviewKey };
  delete testConfig.account_id;
  delete testConfig.compatibility_flags;

  assert.equal(testConfig.compatibility_date, '2025-09-01');
  assert.ok(!(testConfig.compatibility_flags || []).includes('nodejs_compat'));
  await writeFile(configPath, `${JSON.stringify(testConfig, null, 2)}\n`, { mode: 0o600 });
}

async function main() {
  await writeTemporaryProductionConfig();
  runCli(['d1', 'migrations', 'apply', 'DB', '--local', '--config', configPath, '--persist-to', persist]);

  const timestamp = new Date().toISOString();
  const rows = [
    ['closed', 'closed'],
    ['contacted', 'contacted'],
    ['new', 'new'],
  ];
  const insertStatements = rows.map(([key, legacyStatus]) => `INSERT INTO inquiries
    (id, name, email, destination, timing, notes, created_at, status)
    VALUES (${sql(fixtures[key])}, ${sql(`Synthetic ${key} traveler`)}, ${sql(`${key}@example.test`)},
      'Synthetic Local Destination', '', 'Synthetic regression fixture only.', ${sql(timestamp)}, ${sql(legacyStatus)});`);
  query(insertStatements.join('\n'));

  const defaults = query(`SELECT id, status, pipeline_status FROM inquiries
    WHERE id IN (${Object.values(fixtures).map(sql).join(', ')})`);
  assert.equal(defaults.length, 3);
  for (const row of defaults) assert.equal(row.pipeline_status, 'new', 'Fixture must exercise the pipeline_status database default.');

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(wrangler, [
    'dev', '--local', '--config', configPath, '--persist-to', persist,
    '--ip', '127.0.0.1', '--port', String(port), '--show-interactive-dev-session=false',
  ], { cwd: root, env: isolatedEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  worker = child;
  child.stdout.on('data', chunk => { workerLogs = `${workerLogs}${chunk}`.slice(-12_000); });
  child.stderr.on('data', chunk => { workerLogs = `${workerLogs}${chunk}`.slice(-12_000); });
  let exited = false;
  child.once('exit', () => { exited = true; });

  let ready = false;
  for (let attempt = 0; attempt < 180; attempt += 1) {
    if (exited) throw new Error(`Worker failed under compatibility_date 2025-09-01 without nodejs_compat:\n${workerLogs}`);
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok && (await response.json()).database === 'connected') { ready = true; break; }
    } catch {}
    await delay(100);
  }
  assert.ok(ready, `Worker did not become ready under compatibility_date 2025-09-01 without nodejs_compat:\n${workerLogs}`);

  const queueResponse = await fetch(`${base}/api/admin/review-queue?partnerStatus=all`, {
    headers: { Authorization: `Bearer ${reviewKey}` },
  });
  assert.equal(queueResponse.status, 200, `Admin inquiry queue failed:\n${workerLogs}`);
  const queue = await queueResponse.json();
  const actual = Object.fromEntries(queue.inquiries
    .filter(inquiry => Object.values(fixtures).includes(inquiry.id))
    .map(inquiry => [inquiry.id, { status: inquiry.status, pipeline_status: inquiry.pipeline_status }]));

  assert.deepEqual(actual[fixtures.closed], { status: 'closed', pipeline_status: 'new' },
    'Legacy closed inquiry with the new default must remain closed in the Worker response.');
  assert.deepEqual(actual[fixtures.contacted], { status: 'in_progress', pipeline_status: 'new' },
    'Legacy contacted inquiry with the new default must remain in progress.');
  assert.deepEqual(actual[fixtures.new], { status: 'new', pipeline_status: 'new' },
    'A genuinely new inquiry must remain new.');

  console.log('PASS: Worker started locally with a temporary production-derived config, compatibility_date 2025-09-01, and no nodejs_compat.');
  console.log('PASS: disposable local D1 defaulted pipeline_status to new for all three synthetic inquiry fixtures.');
  console.log('PASS: Worker review queue normalized closed → closed, contacted → in_progress, and new → new.');
  console.log('PASS: Wrangler calls used --local only; no production/staging config or remote services were accessed.');
}

try {
  await main();
} catch (error) {
  console.error(error?.stack || error);
  if (error?.cause) console.error('Cause:', error.cause?.stack || error.cause);
  await delay(200);
  if (workerLogs) console.error(`\nLocal Worker log tail:\n${workerLogs}`);
  process.exitCode = 1;
} finally {
  const child = worker;
  worker = null;
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await Promise.race([once(child, 'exit').catch(() => {}), delay(5000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  await rm(tempRoot, { recursive: true, force: true });
}
