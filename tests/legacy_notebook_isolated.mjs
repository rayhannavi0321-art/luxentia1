import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import crypto from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = path.join(root, 'node_modules', '.bin', 'wrangler');
const config = path.join(root, 'wrangler.local.jsonc');
const persist = await mkdtemp(path.join(tmpdir(), 'luxentia-notebook-isolated-d1-'));
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
let worker;
let workerLogs = '';

function runLocalD1(args) {
  const result = spawnSync(wrangler, args, { cwd: root, encoding: 'utf8', timeout: 120_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Isolated local Wrangler command failed (${args.slice(0, 5).join(' ')}):\n${(result.stderr || result.stdout || '').slice(-3000)}`);
  }
}
async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function stopWorker() {
  const child = worker;
  worker = null;
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([once(child, 'exit'), delay(5000)]);
  if (child.exitCode === null) child.kill('SIGKILL');
}
async function json(base, route, init = {}) {
  const response = await fetch(`${base}${route}`, init);
  let body = {};
  try { body = await response.json(); } catch {}
  return { response, body };
}

try {
  const configText = await (await import('node:fs/promises')).readFile(config, 'utf8');
  assert.match(configText, /Local development only/i, 'This regression must use the explicit local-only Worker configuration.');
  assert.match(configText, /"database_id"\s*:\s*"00000000-0000-0000-0000-000000000001"/,
    'The isolated regression must use the dummy local D1 ID.');
  assert.doesNotMatch(configText, /"account_id"\s*:/, 'The test config must not target a Cloudflare account.');

  runLocalD1(['d1', 'migrations', 'apply', 'DB', '--local', '--config', config, '--persist-to', persist]);
  const legacyVisitorId = 'b01afc18-74c0-42cd-bb41-6702516b9f43';
  const legacyPlanId = 'c201af18-74c0-42cd-bb41-6702516b9f43';
  runLocalD1(['d1', 'execute', 'DB', '--local', '--config', config, '--persist-to', persist,
    '--command', `INSERT INTO saved_plans (id, visitor_id, destination, travel_date, style, created_at)
      VALUES ('${legacyPlanId}', '${legacyVisitorId}', 'Legacy Kyoto', NULL, 'Synthetic local test', '2026-11-09T00:00:00.000Z')`]);

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  worker = spawn(wrangler, ['dev', '--local', '--config', config, '--persist-to', persist,
    '--ip', '127.0.0.1', '--port', String(port), '--show-interactive-dev-session=false'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SUPABASE_TRAVELER_AUTH_ENABLED: 'false' },
  });
  worker.stdout.on('data', chunk => { workerLogs = `${workerLogs}${chunk}`.slice(-8000); });
  worker.stderr.on('data', chunk => { workerLogs = `${workerLogs}${chunk}`.slice(-8000); });

  let ready = false;
  for (let attempt = 0; attempt < 180; attempt += 1) {
    if (worker.exitCode !== null) throw new Error(`The isolated local Worker exited before readiness:\n${workerLogs.slice(-2500)}`);
    try {
      const health = await fetch(`${base}/api/health`);
      if (health.ok) { ready = true; break; }
    } catch {}
    await delay(100);
  }
  assert.ok(ready, `The isolated local Worker did not become ready:\n${workerLogs.slice(-2500)}`);

  const queryRead = await json(base, `/api/plans?visitorId=${legacyVisitorId}`);
  assert.equal(queryRead.response.status, 400, 'GET must not accept a notebook ID in the URL.');
  const legacyReadPath = '/api/plans';
  assert.equal(new URL(legacyReadPath, base).search, '', 'Notebook IDs should be sent in headers, never on the read URL.');
  const headerRead = await json(base, legacyReadPath, { headers: { 'X-Luxentia-Notebook-ID': legacyVisitorId } });
  assert.equal(headerRead.response.status, 200, 'Legacy trip reads should work with the ID in the request header.');
  assert.equal(headerRead.body.plans[0]?.destination, 'Legacy Kyoto');

  const legacyUrlDelete = await json(base, `/api/plans/${legacyPlanId}?visitorId=${legacyVisitorId}`, {
    method: 'DELETE', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({}),
  });
  assert.equal(legacyUrlDelete.response.status, 400, 'DELETE must never accept the visitor ID from a URL.');
  const legacyCrossOriginDelete = await json(base, `/api/plans/${legacyPlanId}`, {
    method: 'DELETE', headers: { origin: 'https://attacker.example', 'content-type': 'application/json' },
    body: JSON.stringify({ visitorId: legacyVisitorId }),
  });
  assert.equal(legacyCrossOriginDelete.response.status, 403, 'A cross-origin legacy ID-only delete must be rejected.');
  const legacyDelete = await json(base, `/api/plans/${legacyPlanId}`, {
    method: 'DELETE', headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ visitorId: legacyVisitorId }),
  });
  assert.equal(legacyDelete.response.status, 200, 'A same-origin request-body bearer ID should preserve deletion for a pre-key notebook.');
  assert.equal(legacyDelete.body.deleted, true);

  const visitorId = crypto.randomUUID();
  const notebookSecret = crypto.randomBytes(32).toString('hex');
  const noKeyCreate = await json(base, '/api/plans', {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ visitorId, destination: 'Synthetic new notebook', date: '', style: '' }),
  });
  assert.equal(noKeyCreate.response.status, 400, 'New notebook creation must still require its separate browser key.');
  const created = await json(base, '/api/plans', {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ visitorId, notebookSecret, destination: 'Synthetic key-bound notebook', date: '', style: '' }),
  });
  assert.equal(created.response.status, 201, 'A new key-bound notebook should accept its own key.');
  const planId = created.body.plan?.id;
  assert.match(planId || '', /^[a-f0-9-]{36}$/i, 'The saved test trip should have a valid resource ID.');

  const keyedReadPath = '/api/plans';
  assert.equal(new URL(keyedReadPath, base).search, '', 'Key-bound notebook reads must not place the ID or key in the URL.');
  const keyedReadMissingKey = await json(base, keyedReadPath, { headers: { 'X-Luxentia-Notebook-ID': visitorId } });
  assert.equal(keyedReadMissingKey.response.status, 403, 'A key-bound notebook read must reject an ID without the separate key.');
  const keyedReadWrongKey = await json(base, keyedReadPath, { headers: {
    'X-Luxentia-Notebook-ID': visitorId, 'X-Luxentia-Notebook-Key': '0'.repeat(64),
  } });
  assert.equal(keyedReadWrongKey.response.status, 403, 'A key-bound notebook read must reject a wrong key.');
  const keyedCrossOriginRead = await json(base, keyedReadPath, { headers: {
    origin: 'https://attacker.example', 'X-Luxentia-Notebook-ID': visitorId,
    'X-Luxentia-Notebook-Key': notebookSecret,
  } });
  assert.equal(keyedCrossOriginRead.response.status, 403, 'A cross-origin notebook read must be rejected even with a matching key.');
  const keyedRead = await json(base, keyedReadPath, { headers: {
    'X-Luxentia-Notebook-ID': visitorId, 'X-Luxentia-Notebook-Key': notebookSecret,
  } });
  assert.equal(keyedRead.response.status, 200, 'The matching browser key should permit a key-bound notebook read.');
  assert.equal(keyedRead.body.plans[0]?.destination, 'Synthetic key-bound notebook');

  const idOnlyDelete = await json(base, `/api/plans/${planId}`, {
    method: 'DELETE', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ visitorId }),
  });
  assert.equal(idOnlyDelete.response.status, 403, 'A key-bound trip must not be deleted with its visitor ID alone.');
  const wrongKeyDelete = await json(base, `/api/plans/${planId}`, {
    method: 'DELETE', headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ visitorId, notebookSecret: '0'.repeat(64) }),
  });
  assert.equal(wrongKeyDelete.response.status, 403, 'A wrong notebook key must not delete a key-bound trip.');
  const crossOriginKeyedDelete = await json(base, `/api/plans/${planId}`, {
    method: 'DELETE', headers: { origin: 'https://attacker.example', 'content-type': 'application/json' },
    body: JSON.stringify({ visitorId, notebookSecret }),
  });
  assert.equal(crossOriginKeyedDelete.response.status, 403, 'A cross-origin key-bearing delete must be rejected.');
  const keyedDelete = await json(base, `/api/plans/${planId}`, {
    method: 'DELETE', headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ visitorId, notebookSecret }),
  });
  assert.equal(keyedDelete.response.status, 200, 'The matching key should permit same-origin deletion of its notebook trip.');
  assert.equal(keyedDelete.body.deleted, true);

  console.log('Isolated notebook regressions passed: legacy ID-only read works; key-bound read requires the matching key; cross-origin reads fail; IDs are not accepted in URLs; existing same-origin legacy/keyed deletes and write checks pass.');
} finally {
  await stopWorker();
  await rm(persist, { recursive: true, force: true });
}
