import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = path.join(projectDir, 'node_modules', '.bin', 'wrangler');
const canonicalOrigin = 'https://luxentia.getluxentia.workers.dev';
const basePaths = ['/', '/about', '/contact', '/faq', '/cookies', '/accessibility', '/partners', '/how-we-choose'];
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function unusedPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

function runWrangler(args, cwd, env) {
  const result = spawnSync(wrangler, args, { cwd, env, encoding: 'utf8', timeout: 120000 });
  if (result.error || result.status !== 0) {
    throw new Error(`Local Wrangler command failed: wrangler ${args.join(' ')}\n${result.stdout || ''}\n${result.stderr || ''}\n${result.error || ''}`);
  }
  return `${result.stdout || ''}${result.stderr || ''}`;
}

function decodeXml(value) {
  return value.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<').replace(/&amp;/g, '&');
}

function extractLocations(xml) {
  return [...xml.matchAll(/<loc>([\s\S]*?)<\/loc>/g)].map(match => decodeXml(match[1]));
}

const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'luxentia-sitemap-isolated-'));
const persistDir = path.join(tempRoot, 'd1-state');
const configPath = path.join(tempRoot, 'wrangler.jsonc');
const workerEnv = {
  PATH: process.env.PATH || '',
  HOME: tempRoot,
  CI: '1',
  NO_COLOR: '1',
  WRANGLER_SEND_METRICS: 'false',
};
let worker;
let workerLogs = '';

try {
  await Promise.all(['src', 'public', 'migrations'].map(name => symlink(path.join(projectDir, name), path.join(tempRoot, name), 'dir')));
  await mkdir(persistDir, { recursive: true });
  const isolatedConfig = {
    name: 'luxentia-sitemap-isolated-test',
    main: 'src/worker.js',
    compatibility_date: '2025-09-01',
    compatibility_flags: ['nodejs_compat'],
    assets: {
      directory: './public',
      binding: 'ASSETS',
      run_worker_first: ['/sitemap.xml', '/directory', '/directory.html', '/destinations', '/destinations/*', '/stays', '/stays/*', '/experiences', '/experiences/*', '/journal', '/journal/*'],
    },
    d1_databases: [{
      binding: 'DB',
      database_name: 'luxentia-sitemap-isolated-test',
      database_id: '00000000-0000-0000-0000-000000000001',
      migrations_dir: 'migrations',
    }],
  };
  await writeFile(configPath, JSON.stringify(isolatedConfig, null, 2) + '\n');

  runWrangler(['d1', 'migrations', 'apply', 'DB', '--local', '--config', configPath, '--persist-to', persistDir], tempRoot, workerEnv);
  const seedPath = path.join(tempRoot, 'sitemap-fixture.sql');
  const stamp = '2026-11-08T00:00:00.000Z';
  const seedSql = `
ALTER TABLE destinations ADD COLUMN status TEXT NOT NULL DEFAULT 'published';
ALTER TABLE destinations ADD COLUMN noindex INTEGER NOT NULL DEFAULT 0;
ALTER TABLE listings ADD COLUMN noindex INTEGER NOT NULL DEFAULT 0;

INSERT INTO destinations (id, slug, name, description, status, noindex, is_placeholder, created_at, updated_at) VALUES
  ('sitemap-destination-live', 'sitemap-live-destination', 'Sitemap live destination', 'Synthetic destination guide copy for this disposable local SEO test. It is intentionally long enough to exercise indexability and is not real travel advice or a factual destination claim.', 'published', 0, 0, '${stamp}', '${stamp}'),
  ('sitemap-destination-draft', 'sitemap-draft-destination', 'Sitemap draft destination', '', 'draft', 0, 0, '${stamp}', '${stamp}'),
  ('sitemap-destination-archived', 'sitemap-archived-destination', 'Sitemap archived destination', '', 'archived', 0, 0, '${stamp}', '${stamp}'),
  ('sitemap-destination-placeholder', 'sitemap-placeholder-destination', 'Sitemap placeholder destination', '', 'published', 0, 1, '${stamp}', '${stamp}'),
  ('sitemap-destination-noindex', 'sitemap-noindex-destination', 'Sitemap noindex destination', '', 'published', 1, 0, '${stamp}', '${stamp}');

INSERT INTO businesses (id, name, status, is_placeholder, created_at, updated_at) VALUES
  ('sitemap-business-live', 'Synthetic approved business', 'approved', 0, '${stamp}', '${stamp}'),
  ('sitemap-business-draft', 'Synthetic private business', 'draft', 0, '${stamp}', '${stamp}');

INSERT INTO listings (id, business_id, destination_id, slug, title, type, summary, description, status, is_placeholder, is_verified, noindex, created_at, updated_at) VALUES
  ('sitemap-listing-live-stay', 'sitemap-business-live', 'sitemap-destination-live', 'sitemap-live-stay', 'Sitemap live stay', 'stay', 'Synthetic SEO test summary.', 'Synthetic local-only published listing copy exercises page SEO without describing a real place, service, offer, review, rating, host, or availability. This content exists only in a fresh disposable D1 test database and must not be used as customer-facing content.', 'published', 0, 0, 0, '${stamp}', '${stamp}'),
  ('sitemap-listing-live-experience', 'sitemap-business-live', 'sitemap-destination-live', 'sitemap-live-experience', 'Sitemap live experience', 'experience', 'Synthetic SEO test summary.', 'Synthetic local-only published listing copy exercises page SEO without describing a real place, service, offer, review, rating, host, or availability. This content exists only in a fresh disposable D1 test database and must not be used as customer-facing content.', 'published', 0, 0, 0, '${stamp}', '${stamp}'),
  ('sitemap-listing-live-dining', 'sitemap-business-live', 'sitemap-destination-live', 'sitemap-live-dining', 'Sitemap live dining', 'dining', 'Synthetic SEO test summary.', 'Synthetic local-only published listing copy exercises page SEO without describing a real place, service, offer, review, rating, host, or availability. This content exists only in a fresh disposable D1 test database and must not be used as customer-facing content.', 'published', 0, 0, 0, '${stamp}', '${stamp}'),
  ('sitemap-listing-live-tour', 'sitemap-business-live', 'sitemap-destination-live', 'sitemap-live-tour', 'Sitemap live tour', 'tour', 'Synthetic SEO test summary.', 'Synthetic local-only published listing copy exercises page SEO without describing a real place, service, offer, review, rating, host, or availability. This content exists only in a fresh disposable D1 test database and must not be used as customer-facing content.', 'published', 0, 0, 0, '${stamp}', '${stamp}'),
  ('sitemap-listing-draft', 'sitemap-business-live', 'sitemap-destination-live', 'sitemap-draft-listing', 'Sitemap draft listing', 'stay', 'Synthetic SEO test summary.', 'Synthetic short listing fixture.', 'draft', 0, 0, 0, '${stamp}', '${stamp}'),
  ('sitemap-listing-archived', 'sitemap-business-live', 'sitemap-destination-live', 'sitemap-archived-listing', 'Sitemap archived listing', 'experience', 'Synthetic SEO test summary.', 'Synthetic short listing fixture.', 'archived', 0, 0, 0, '${stamp}', '${stamp}'),
  ('sitemap-listing-placeholder', 'sitemap-business-live', 'sitemap-destination-live', 'sitemap-placeholder-listing', 'Sitemap placeholder listing', 'stay', 'Synthetic SEO test summary.', 'Synthetic short listing fixture.', 'published', 1, 0, 0, '${stamp}', '${stamp}'),
  ('sitemap-listing-noindex', 'sitemap-business-live', 'sitemap-destination-live', 'sitemap-noindex-listing', 'Sitemap noindex listing', 'tour', 'Synthetic SEO test summary.', 'Synthetic local-only published listing copy exercises page SEO without describing a real place, service, offer, review, rating, host, or availability. This content exists only in a fresh disposable D1 test database and must not be used as customer-facing content.', 'published', 0, 0, 1, '${stamp}', '${stamp}'),
  ('sitemap-listing-unapproved', 'sitemap-business-draft', 'sitemap-destination-live', 'sitemap-unapproved-listing', 'Sitemap unapproved listing', 'stay', 'Synthetic SEO test summary.', 'Synthetic local-only published listing copy exercises page SEO without describing a real place, service, offer, review, rating, host, or availability. This content exists only in a fresh disposable D1 test database and must not be used as customer-facing content.', 'published', 0, 0, 0, '${stamp}', '${stamp}'),
  ('sitemap-listing-thin', 'sitemap-business-live', 'sitemap-destination-live', 'sitemap-thin-listing', 'Sitemap thin listing', 'stay', 'Synthetic SEO test summary.', 'Synthetic short listing fixture.', 'published', 0, 0, 0, '${stamp}', '${stamp}');
`;
  await writeFile(seedPath, seedSql);
  runWrangler(['d1', 'execute', 'DB', '--local', '--config', configPath, '--persist-to', persistDir, '--file', seedPath], tempRoot, workerEnv);

  const port = await unusedPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  worker = spawn(wrangler, [
    'dev', '--local', '--config', configPath, '--persist-to', persistDir,
    '--ip', '127.0.0.1', '--port', String(port), '--show-interactive-dev-session=false',
  ], { cwd: tempRoot, env: workerEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  worker.stdout.on('data', chunk => { workerLogs += chunk.toString(); });
  worker.stderr.on('data', chunk => { workerLogs += chunk.toString(); });

  let response;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (worker.exitCode !== null) throw new Error(`Local Worker exited before becoming ready.\n${workerLogs}`);
    try {
      response = await fetch(`${baseUrl}/sitemap.xml`);
      if (response.status === 200) break;
    } catch {}
    await delay(250);
  }
  assert(response?.status === 200, `The local dynamic sitemap did not become ready.\n${workerLogs}`);
  assert((response.headers.get('content-type') || '').toLowerCase().startsWith('application/xml'), 'The sitemap did not use an application/xml content type.');

  const xml = await response.text();
  assert(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), 'The sitemap XML declaration is missing.');
  assert(xml.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'), 'The sitemap namespace is missing.');
  const locations = extractLocations(xml);
  const locationSet = new Set(locations);
  assert(locationSet.size === locations.length, 'The sitemap contains duplicate URLs.');
  assert(locations.every(location => new URL(location).origin === canonicalOrigin), 'A sitemap URL did not use the canonical workers.dev origin.');
  for (const pathName of basePaths) {
    assert(locationSet.has(new URL(pathName, canonicalOrigin).href), `The base page ${pathName} is missing.`);
  }
  const unpublishedPrivacy = await fetch(`${baseUrl}/privacy`);
  assert(unpublishedPrivacy.status === 404, 'The unpublished privacy draft must not be served.');
  assert(!locationSet.has(new URL('/privacy', canonicalOrigin).href), 'The unpublished privacy draft must stay out of the sitemap.');
  const draftPath = '/terms';
  assert(!locationSet.has(new URL(draftPath, canonicalOrigin).href), `Working legal draft ${draftPath} must stay out of the sitemap.`);
  const draftResponse = await fetch(`${baseUrl}${draftPath}`);
  const draftHtml = await draftResponse.text();
  assert(draftResponse.status === 200, `Working legal draft ${draftPath} was not served.`);
  assert(/<meta name="robots" content="noindex, follow">/.test(draftHtml), `Working legal draft ${draftPath} must be noindex.`);
  assert(locationSet.has(new URL('/directory', canonicalOrigin).href), 'The published real-listing directory hub is missing.');
  for (const excludedHub of ['/destinations', '/stays', '/experiences', '/journal']) {
    assert(!locationSet.has(new URL(excludedHub, canonicalOrigin).href), `Empty or placeholder-heavy hub ${excludedHub} appeared in the sitemap.`);
  }
  for (const expected of [
    '/destinations/sitemap-live-destination',
    '/stays/sitemap-live-stay',
    '/experiences/sitemap-live-experience',
    '/experiences/sitemap-live-dining',
    '/experiences/sitemap-live-tour',
  ]) {
    assert(locationSet.has(new URL(expected, canonicalOrigin).href), `The indexable URL ${expected} is missing.`);
  }
  for (const excluded of [
    'sitemap-draft-destination', 'sitemap-archived-destination', 'sitemap-placeholder-destination', 'sitemap-noindex-destination',
    'sitemap-draft-listing', 'sitemap-archived-listing', 'sitemap-placeholder-listing', 'sitemap-noindex-listing',
    'sitemap-unapproved-listing', 'sitemap-thin-listing',
    'amalfi-coast', 'maldives', 'ubud',
  ]) {
    assert(!locations.some(location => location.includes(excluded)), `Excluded or seeded placeholder URL ${excluded} appeared in the sitemap.`);
  }
  assert(locationSet.has(new URL('/stays/sitemap-live-stay', canonicalOrigin).href), 'An unverified but published listing was incorrectly excluded.');
  for (const [pathName, directive] of [
    ['/destinations/sitemap-live-destination', 'index, follow'],
    ['/destinations/sitemap-draft-destination', 'noindex, follow'],
    ['/destinations/sitemap-noindex-destination', 'noindex, follow'],
    ['/stays/sitemap-live-stay', 'index, follow'],
    ['/stays/sitemap-placeholder-listing', 'noindex, follow'],
    ['/stays/sitemap-noindex-listing', 'noindex, follow'],
    ['/stays/sitemap-thin-listing', 'noindex, follow'],
    ['/stays/sitemap-live-experience', 'noindex, follow'],
  ]) {
    const detailResponse = await fetch(`${baseUrl}${pathName}`);
    const detailHtml = await detailResponse.text();
    assert(detailResponse.status === 200, `Raw detail route ${pathName} was not served.`);
    assert(detailHtml.includes(`<meta name="robots" content="${directive}">`), `Raw detail route ${pathName} did not emit ${directive} before client hydration.`);
  }
  const unapprovedDetail = await fetch(`${baseUrl}/stays/sitemap-unapproved-listing`);
  assert(unapprovedDetail.status === 404, 'An unapproved business listing is not publicly exposed as a detail page.');
  assert(/<meta name="robots" content="noindex, follow">/.test(await unapprovedDetail.text()));
  const directoryResponse = await fetch(`${baseUrl}/directory`);
  const directoryHtml = await directoryResponse.text();
  assert(directoryResponse.status === 200);
  assert(!/<meta name="robots" content="noindex, follow">/.test(directoryHtml));
  assert(/href="\/stays\/sitemap-live-stay"/.test(directoryHtml), 'Server-rendered directory links to clean detail routes.');
  const emptyJournal = await (await fetch(`${baseUrl}/journal`)).text();
  assert(/<meta name="robots" content="noindex, follow">/.test(emptyJournal));
  for (const match of xml.matchAll(/<loc>([\s\S]*?)<\/loc>/g)) {
    assert(!/&(?!amp;|lt;|gt;|quot;|apos;)/.test(match[1]), 'A URL contains an unescaped XML ampersand.');
  }

  const head = await fetch(`${baseUrl}/sitemap.xml`, { method: 'HEAD' });
  assert(head.status === 200 && head.headers.get('content-type')?.toLowerCase().startsWith('application/xml'), 'HEAD did not return the sitemap headers.');
  assert((await head.text()) === '', 'HEAD unexpectedly returned a response body.');
  const rejectedMethod = await fetch(`${baseUrl}/sitemap.xml`, { method: 'POST' });
  assert(rejectedMethod.status === 405 && rejectedMethod.headers.get('allow') === 'GET, HEAD', 'Unsupported sitemap methods were not rejected.');

  console.log(`Isolated sitemap test passed: ${locations.length} canonical URLs; publication, archive, placeholder, noindex, listing-type routes, XML safety, HEAD, and method handling verified.`);
} finally {
  if (worker && worker.exitCode === null) {
    const exited = once(worker, 'exit').catch(() => {});
    worker.kill('SIGTERM');
    await Promise.race([exited, delay(3000)]);
  }
  await rm(tempRoot, { recursive: true, force: true });
}
