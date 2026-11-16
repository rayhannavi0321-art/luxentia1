import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import net from 'node:net';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = path.join(root, 'node_modules', '.bin', 'wrangler');
const configPath = path.join(root, 'wrangler.local.jsonc');
const configText = await readFile(configPath, 'utf8');
assert.match(configText, /"database_id"\s*:\s*"00000000-0000-0000-0000-000000000001"/,
  'Tests require the checked-in local Wrangler config with its dummy D1 ID.');
assert.doesNotMatch(configText, /"account_id"\s*:/, 'The local test config must not target a Cloudflare account.');
assert.doesNotMatch(configText, /NEWSLETTER_(?:TEST_MODE|SENDER_VERIFIED|PROVIDER)/,
  'Newsletter test or provider settings must not be enabled in the shared local config.');

const persist = await mkdtemp(path.join(tmpdir(), 'luxentia-newsletter-local-d1-'));
const sqlPersist = path.join(persist, 'd1');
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
    '--persist-to', sqlPersist, '--json', '--command', sql]);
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

async function startWorker(testMode) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const args = ['dev', '--local', '--config', configPath, '--persist-to', sqlPersist,
    '--ip', '127.0.0.1', '--port', String(port), '--show-interactive-dev-session=false'];
  if (testMode) {
    args.push('--var', 'NEWSLETTER_TEST_MODE:true', '--var', 'NEWSLETTER_TEST_CONFIRMATION_TTL_SECONDS:2',
      '--var', 'NEWSLETTER_TEST_UNSUBSCRIBE_TTL_SECONDS:2');
  }
  let logs = '';
  const child = spawn(wrangler, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  activeWorker = child;
  child.stdout.on('data', chunk => { logs = `${logs}${chunk}`.slice(-8000); });
  child.stderr.on('data', chunk => { logs = `${logs}${chunk}`.slice(-8000); });
  let exited = false;
  child.once('exit', () => { exited = true; });

  for (let attempt = 0; attempt < 180; attempt += 1) {
    if (exited) throw new Error(`Local Worker exited before becoming ready:\n${logs}`);
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) {
        const body = await response.json();
        assert.equal(body.database, 'connected', 'The local Worker must be attached to the isolated D1 database.');
        return { base, child };
      }
    } catch {}
    await delay(100);
  }
  throw new Error(`Timed out waiting for the local Worker:\n${logs}`);
}

async function stopWorker() {
  const child = activeWorker;
  activeWorker = null;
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

function post(base, route, body, origin = base) {
  return json(base, route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  });
}

async function drainMockOutbox(base) {
  const result = await json(base, '/api/_test/newsletter/outbox');
  assert.equal(result.response.status, 200, 'The test-only mock outbox must be available only on the local test Worker.');
  assert.ok(Array.isArray(result.body.messages));
  assert.ok(result.body.messages.every(message => message.sent === false && message.transport === 'mock-only'),
    'The mock outbox must never mark a message as sent or connect to a real transport.');
  return result.body.messages;
}

try {
  // The isolated D1 store is created from the local-only Wrangler config. No remote flag or production config is used.
  runCli(['d1', 'migrations', 'apply', 'DB', '--local', '--config', configPath, '--persist-to', sqlPersist]);

  const defaultWorker = await startWorker(false);
  const unavailable = await post(defaultWorker.base, '/api/newsletter/subscribe', { email: 'default.off@example.test' });
  assert.equal(unavailable.response.status, 503, 'Newsletter capture must be off by default without a verified provider/sender.');
  assert.equal(unavailable.body.message, undefined);
  assert.match(unavailable.body.error, /No email address was collected and no email was sent/i);
  await stopWorker();
  const defaultOffRows = query("SELECT COUNT(*) AS count FROM newsletter_subscriptions WHERE email = 'default.off@example.test'");
  assert.equal(Number(defaultOffRows[0]?.count), 0, 'Default-off requests must not persist even synthetic signup addresses.');

  const { base } = await startWorker(true);
  const hiddenOutbox = await json(base, '/api/_test/newsletter/outbox');
  assert.equal(hiddenOutbox.response.status, 200);
  assert.equal(hiddenOutbox.body.messages.length, 0);

  const wrongOrigin = await post(base, '/api/newsletter/subscribe', { email: 'origin.block@example.test' }, 'https://invalid.example');
  assert.equal(wrongOrigin.response.status, 403, 'Cross-origin local newsletter writes must be rejected.');
  const rejectedDomain = await post(base, '/api/newsletter/subscribe', { email: 'domain.block@unapproved.example' });
  assert.equal(rejectedDomain.response.status, 400, 'Local D1 tests must reject anything outside the exact synthetic domain.');
  assert.equal((await drainMockOutbox(base)).length, 0, 'Rejected requests must not create mock messages.');

  const email = 'phase3.confirm@example.test';
  const requested = await post(base, '/api/newsletter/subscribe', { email: ` ${email.toUpperCase()} ` });
  assert.equal(requested.response.status, 202);
  assert.equal(requested.body.status, 'pending', 'A signup must remain pending until a valid confirmation.');
  assert.equal(requested.body.queued, true);
  let messages = await drainMockOutbox(base);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].kind, 'confirmation');
  assert.equal(messages[0].to, email);
  assert.match(messages[0].token, /^[a-f0-9]{64}$/i);
  const confirmationToken = messages[0].token;

  const repeatedPending = await post(base, '/api/newsletter/subscribe', { email });
  assert.equal(repeatedPending.response.status, 202);
  assert.equal(repeatedPending.body.queued, false, 'An unexpired pending request must not create duplicate links.');
  assert.equal((await drainMockOutbox(base)).length, 0);
  const invalidConfirmation = await post(base, '/api/newsletter/confirm', { token: '0'.repeat(64) });
  assert.equal(invalidConfirmation.response.status, 400);

  const confirmed = await post(base, '/api/newsletter/confirm', { token: confirmationToken });
  assert.equal(confirmed.response.status, 200);
  assert.equal(confirmed.body.status, 'confirmed');
  messages = await drainMockOutbox(base);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].kind, 'unsubscribe-link');
  assert.equal(messages[0].to, email);
  assert.match(messages[0].token, /^[a-f0-9]{64}$/i);
  const unsubscribeToken = messages[0].token;

  const confirmationReplay = await post(base, '/api/newsletter/confirm', { token: confirmationToken });
  assert.equal(confirmationReplay.response.status, 400, 'A confirmation token must be one-use.');
  const alreadyConfirmed = await post(base, '/api/newsletter/subscribe', { email });
  assert.equal(alreadyConfirmed.response.status, 200);
  assert.equal(alreadyConfirmed.body.status, 'confirmed');
  assert.equal((await drainMockOutbox(base)).length, 0);

  const unsubscribed = await post(base, '/api/newsletter/unsubscribe', { token: unsubscribeToken });
  assert.equal(unsubscribed.response.status, 200);
  assert.equal(unsubscribed.body.status, 'unsubscribed');
  assert.equal(unsubscribed.body.immediate, true, 'Unsubscribe must take effect immediately.');
  const unsubscribeReplay = await post(base, '/api/newsletter/unsubscribe', { token: unsubscribeToken });
  assert.equal(unsubscribeReplay.response.status, 400, 'An unsubscribe token must be one-use.');

  const resubscribed = await post(base, '/api/newsletter/subscribe', { email });
  assert.equal(resubscribed.response.status, 202);
  assert.equal(resubscribed.body.status, 'pending', 'A fresh opt-in must return an unsubscribed synthetic address to pending.');
  const resubscribeLink = (await drainMockOutbox(base))[0];
  assert.equal(resubscribeLink.kind, 'confirmation');
  assert.equal((await post(base, '/api/newsletter/confirm', { token: resubscribeLink.token })).body.status, 'confirmed');
  const renewedUnsubscribeLink = (await drainMockOutbox(base))[0];
  assert.equal(renewedUnsubscribeLink.kind, 'unsubscribe-link');
  assert.equal((await post(base, '/api/newsletter/unsubscribe', { token: renewedUnsubscribeLink.token })).body.status, 'unsubscribed');

  const expiredEmail = 'phase3.expired-confirmation@example.test';
  const expiredRequest = await post(base, '/api/newsletter/subscribe', { email: expiredEmail });
  assert.equal(expiredRequest.body.status, 'pending');
  const expiredConfirmation = (await drainMockOutbox(base))[0];
  await delay(2200);
  const expiredResult = await post(base, '/api/newsletter/confirm', { token: expiredConfirmation.token });
  assert.equal(expiredResult.response.status, 410, 'An expired confirmation token must not activate the subscription.');
  assert.equal(expiredResult.body.status, 'expired');
  assert.equal((await post(base, '/api/newsletter/confirm', { token: expiredConfirmation.token })).body.status, 'invalid');

  const expiredUnsubscribeEmail = 'phase3.expired-unsubscribe@example.test';
  const pendingForExpiry = await post(base, '/api/newsletter/subscribe', { email: expiredUnsubscribeEmail });
  assert.equal(pendingForExpiry.body.status, 'pending');
  const expiringConfirmation = (await drainMockOutbox(base))[0];
  const confirmedForExpiry = await post(base, '/api/newsletter/confirm', { token: expiringConfirmation.token });
  assert.equal(confirmedForExpiry.body.status, 'confirmed');
  const expiringUnsubscribe = (await drainMockOutbox(base))[0];
  await delay(2200);
  const expiredUnsubscribe = await post(base, '/api/newsletter/unsubscribe', { token: expiringUnsubscribe.token });
  assert.equal(expiredUnsubscribe.response.status, 410, 'An expired unsubscribe token must not be accepted.');
  assert.equal(expiredUnsubscribe.body.status, 'expired');
  assert.equal((await post(base, '/api/newsletter/unsubscribe', { token: expiringUnsubscribe.token })).body.status, 'invalid');
  await stopWorker();

  const statuses = query(`SELECT email, status FROM newsletter_subscriptions ORDER BY email`);
  const statusByEmail = new Map(statuses.map(row => [row.email, row.status]));
  assert.equal(statusByEmail.get(email), 'unsubscribed', 'The final D1 state must honor unsubscribe.');
  assert.equal(statusByEmail.get(expiredEmail), 'pending', 'An expired confirmation must remain ineligible in pending state.');
  assert.equal(statusByEmail.get(expiredUnsubscribeEmail), 'confirmed', 'An expired unsubscribe link must not silently change confirmation state.');
  assert.equal(statusByEmail.has('default.off@example.test'), false, 'No default-off address may exist in D1.');

  const rawTokens = [confirmationToken, unsubscribeToken, resubscribeLink.token,
    renewedUnsubscribeLink.token, expiredConfirmation.token, expiringConfirmation.token, expiringUnsubscribe.token];
  const tokenRows = query(`SELECT token_hash, purpose, expires_at, consumed_at FROM newsletter_tokens ORDER BY created_at`);
  assert.ok(tokenRows.length >= rawTokens.length, 'D1 should persist hashed confirmation and unsubscribe token records.');
  for (const row of tokenRows) {
    assert.match(row.token_hash, /^[a-f0-9]{64}$/i, 'D1 token storage must contain a 64-character hash only.');
    assert.ok(['confirmation', 'unsubscribe'].includes(row.purpose));
    assert.ok(row.expires_at, 'Each persisted token must have an expiry.');
  }
  const storedHashes = new Set(tokenRows.map(row => row.token_hash.toLowerCase()));
  for (const token of rawTokens) {
    const hash = createHash('sha256').update(token).digest('hex');
    assert.ok(storedHashes.has(hash), 'The token should be stored by its SHA-256 hash.');
    assert.ok(!tokenRows.some(row => JSON.stringify(row).includes(token)), 'A raw token must never be persisted in D1.');
  }
  assert.ok(tokenRows.filter(row => ['confirmation', 'unsubscribe'].includes(row.purpose)).every(row => row.consumed_at),
    'Every used or expired test token must be marked consumed.');

  const publicHome = await readFile(path.join(root, 'public', 'index.html'), 'utf8');
  const accountPage = await readFile(path.join(root, 'public', 'my-trips.html'), 'utf8');
  const privacyDraft = await readFile(path.join(root, 'docs', 'privacy-draft.html'), 'utf8');
  const publicPrivacy = await readFile(path.join(root, 'public', 'privacy.html'), 'utf8');
  await assert.rejects(readFile(path.join(root, 'public', 'privacy-draft.html')), { code: 'ENOENT' },
    'The private privacy draft must not be present in shipped static assets.');
  assert.match(publicPrivacy, /Privacy notice\./i, 'The separate Phase 5 privacy notice is published.');
  assert.doesNotMatch(publicPrivacy, /name="robots" content="noindex/i, 'The published notice is not the private draft.');
  assert.doesNotMatch(publicHome, /\/api\/newsletter|newsletter-signup|digest-signup/i,
    'The public home page must not expose a signup control while provider/sender setup is absent.');
  assert.match(accountPage, /not collecting newsletter addresses or sending emails/i,
    'The account page must keep email collection and delivery disabled in its public copy.');
  assert.match(privacyDraft, /name="robots" content="noindex, nofollow"/i);
  assert.match(privacyDraft, /not published/i, 'The privacy draft must remain unpublished.');

  console.log('Isolated newsletter API tests passed: default-off/no-write, synthetic-only D1 state, one-use expiring hash tokens, immediate unsubscribe/resubscribe, and mock-only outbox with no sends.');
} finally {
  await stopWorker();
  await rm(persist, { recursive: true, force: true });
}
