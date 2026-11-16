import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import net from 'node:net';
import { hasFeaturedEntitlement, localMockBillingEnabled } from '../src/business-plan.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = path.join(root, 'node_modules', '.bin', 'wrangler');
const tempRoot = await mkdtemp(path.join(tmpdir(), 'luxentia-phase6-worker-'));
const persist = path.join(tempRoot, 'd1-persist');
const configPath = path.join(tempRoot, 'wrangler.jsonc');
const home = path.join(tempRoot, 'home');
const reviewKey = 'synthetic-local-review-key-only-for-disposable-d1-phase6-tests';
const proofHashKey = 'synthetic-only-proof-hmac-key-for-disposable-phase6-tests';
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
  throw new Error('Wrangler returned no JSON result for isolated Phase 6 fixture query.');
}
async function freePort() {
  const server = net.createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
async function jsonResponse(response) { return { status: response.status, body: await response.json() }; }
async function main() {
  assert.equal(localMockBillingEnabled({ BUSINESS_BILLING_MODE: 'local_mock' }, new Request('http://127.0.0.1/')), true);
  assert.equal(localMockBillingEnabled({ BUSINESS_BILLING_MODE: 'local_mock' }, new Request('https://luxentia.example/')), false,
    'The plan preview must refuse non-loopback hosts even if a mode is misconfigured.');
  assert.equal(localMockBillingEnabled({ BUSINESS_BILLING_MODE: 'disabled' }, new Request('http://localhost/')), false,
    'Production billing mode is disabled.');
  const mockPlan = { plan_tier: 'featured_profile', subscription_status: 'mock_active', billing_mode: 'local_mock' };
  assert.equal(hasFeaturedEntitlement(mockPlan, { BUSINESS_BILLING_MODE: 'local_mock' }, new Request('http://127.0.0.1/')), true);
  assert.equal(hasFeaturedEntitlement(mockPlan, { BUSINESS_BILLING_MODE: 'local_mock' }, new Request('https://luxentia.example/')), false,
    'A persisted local mock row cannot unlock paid content from a remote origin.');
  assert.equal(hasFeaturedEntitlement(mockPlan, { BUSINESS_BILLING_MODE: 'disabled' }, new Request('http://localhost/')), false,
    'Production billing mode remains fail-closed even if a mock row exists.');
  assert.equal(hasFeaturedEntitlement({ plan_tier: 'featured_profile', subscription_status: 'active', billing_mode: 'stripe' },
    { BUSINESS_BILLING_MODE: 'local_mock' }, new Request('http://localhost/')), false,
    'Real Stripe states cannot confer entitlements in this local implementation.');

  const config = {
    '$schema': path.join(root, 'node_modules', 'wrangler', 'config-schema.json'),
    name: 'luxentia-phase6-worker-isolated-test',
    main: path.join(root, 'src', 'worker.js'),
    compatibility_date: '2025-09-01', compatibility_flags: ['nodejs_compat'],
    assets: { directory: path.join(root, 'public'), binding: 'ASSETS', run_worker_first: [
      '/api/*', '/', '/privacy', '/partners', '/review', '/admin', '/admin.html', '/admin-directory', '/admin-directory.html',
      '/admin-directory.js', '/destinations/*', '/stays/*', '/experiences/*', '/journal', '/journal/*', '/sitemap.xml',
    ] },
    vars: {
      LUXENTIA_REVIEW_TOKEN: reviewKey, REVIEWER_EMAIL: 'phase6-reviewer@example.test', RETENTION_POLICY: 'no limit',
      REVIEW_PROOF_HASH_SECRET: proofHashKey, BUSINESS_BILLING_MODE: 'local_mock',
      HOST_WEBAUTHN_RP_ID: 'localhost', HOST_WEBAUTHN_ORIGIN: 'http://localhost:8787',
      SUPABASE_TRAVELER_AUTH_ENABLED: 'false', SUPABASE_EMAIL_LINK_ENABLED: 'false', SUPABASE_GOOGLE_ENABLED: 'false',
    },
    d1_databases: [{ binding: 'DB', database_name: 'luxentia-phase6-worker-isolated-test',
      database_id: '00000000-0000-4000-8000-000000000061', migrations_dir: path.join(root, 'migrations') }],
    r2_buckets: [{ binding: 'REVIEW_PHOTOS', bucket_name: 'luxentia-phase6-review-photos-isolated-test' }],
  };
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  runCli(['d1', 'migrations', 'apply', 'DB', '--local', '--config', configPath, '--persist-to', persist]);

  const timestamp = new Date().toISOString();
  const partnerId = '90000000-0000-4000-8000-000000000001';
  const otherPartnerId = '90000000-0000-4000-8000-000000000002';
  const listingId = 'listing-phase6-featured';
  const otherListingId = 'listing-phase6-free';
  const hostToken = 'a'.repeat(64);
  const hostHash = (await import('node:crypto')).createHash('sha256').update(hostToken).digest('hex');
  query(`INSERT INTO partner_submissions (id, request_type, business_name, business_category, business_specialty, business_country, destination,
      website, listing_title, listing_category, listing_subcategory, listing_destination, listing_detail, listing_description,
      contact_name, contact_email, business_description, consent_at, status, created_at)
    VALUES (${sql(partnerId)}, 'new_business', 'Synthetic Phase Six Host', 'small_business', 'dining', 'Indonesia', 'Ubud',
      'https://host.example.test', 'Beta Featured Listing', 'small_business', 'dining', 'Ubud', 'A synthetic category-specific detail for local tests.',
      'Synthetic description content longer than forty characters, only for the disposable local test.', 'Synthetic Host', 'phase6-host@example.test',
      'Synthetic local-only business profile description for the isolated Phase 6 test.', ${sql(timestamp)}, 'approved', ${sql(timestamp)}),
      (${sql(otherPartnerId)}, 'new_business', 'Synthetic Phase Six Free Host', 'small_business', 'dining', 'Indonesia', 'Ubud',
      'https://free.example.test', 'Alpha Free Listing', 'small_business', 'dining', 'Ubud', 'A synthetic detail for the other local test listing.',
      'A second synthetic description longer than forty characters, for an isolated local fixture only.', 'Synthetic Free Host', 'phase6-free@example.test',
      'Synthetic free local-only business profile description for the isolated Phase 6 test.', ${sql(timestamp)}, 'approved', ${sql(timestamp)});
    INSERT INTO businesses (id, partner_submission_id, name, category, specialty, country, website, description, status, is_placeholder, created_at, updated_at)
    VALUES ('business-phase6-featured', ${sql(partnerId)}, 'Synthetic Phase Six Host', 'small_business', 'dining', 'Indonesia', 'https://host.example.test',
      'Synthetic local-only business description.', 'approved', 0, ${sql(timestamp)}, ${sql(timestamp)}),
      ('business-phase6-free', ${sql(otherPartnerId)}, 'Synthetic Phase Six Free Host', 'small_business', 'dining', 'Indonesia', 'https://free.example.test',
      'Synthetic local-only business description.', 'approved', 0, ${sql(timestamp)}, ${sql(timestamp)});
    INSERT INTO listings (id, partner_submission_id, business_id, destination_id, slug, title, type, summary, description, status, is_placeholder, is_verified, created_at, updated_at)
    VALUES (${sql(listingId)}, ${sql(partnerId)}, 'business-phase6-featured', 'destination-ubud', 'phase6-featured-test', 'Beta Featured Listing', 'experience',
      'Synthetic test summary.', 'Synthetic local-only listing details.', 'published', 0, 0, ${sql(timestamp)}, ${sql(timestamp)}),
      (${sql(otherListingId)}, ${sql(otherPartnerId)}, 'business-phase6-free', 'destination-ubud', 'phase6-free-test', 'Alpha Free Listing', 'experience',
      'Synthetic test summary.', 'Synthetic local-only listing details.', 'published', 0, 0, ${sql(timestamp)}, ${sql(timestamp)});
    INSERT INTO host_accounts (id, partner_id, email, created_at) VALUES ('host-account-phase6', ${sql(partnerId)}, 'phase6-host@example.test', ${sql(timestamp)});
    INSERT INTO host_sessions (token_hash, account_id, partner_id, created_at, expires_at)
    VALUES (${sql(hostHash)}, 'host-account-phase6', ${sql(partnerId)}, ${sql(timestamp)}, ${sql(new Date(Date.now() + 60 * 60 * 1000).toISOString())});`);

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
    if (exited) throw new Error(`Isolated Phase 6 Worker exited early:\n${workerLogs}`);
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok && (await response.json()).database === 'connected') { ready = true; break; }
    } catch {}
    await delay(100);
  }
  assert.ok(ready, `Isolated Phase 6 Worker did not become ready:\n${workerLogs}`);

  const adminHeaders = { authorization: `Bearer ${reviewKey}` };
  const adminRead = path => fetch(`${base}${path}`, { headers: adminHeaders });
  const adminWrite = (path, body, method = 'POST') => fetch(`${base}${path}`, {
    method, headers: { ...adminHeaders, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const hostWrite = body => fetch(`${base}/api/host/listing`, {
    method: 'PATCH', headers: { cookie: `__Host-lx_host_session=${hostToken}`, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const hostRead = path => fetch(`${base}${path}`, { headers: { cookie: `__Host-lx_host_session=${hostToken}` } });

  const planBefore = await jsonResponse(await hostRead('/api/host/business-plan'));
  assert.equal(planBefore.status, 200);
  assert.equal(planBefore.body.plan.plan_tier, 'free_profile');
  assert.equal(planBefore.body.localMockAvailable, true);
  assert.equal(planBefore.body.realBillingEnabled, false);
  assert.ok(planBefore.body.plans.every(plan => plan.priceLabel === 'Pricing not set'));
  assert.equal((await hostRead('/api/host/analytics')).status, 403, 'Featured analytics must be gated on the free plan.');
  const unauthPlan = await fetch(`${base}/api/host/business-plan`);
  assert.equal(unauthPlan.status, 401, 'Plan status must remain host-authenticated.');

  const baseProfile = {
    businessName: 'Synthetic Phase Six Host Updated', destination: 'Ubud', website: 'https://host.example.test',
    businessDescription: 'Synthetic approved business description for Phase 6 isolated moderation tests.',
    listingTitle: 'Beta Featured Listing', listingSubcategory: 'dining', listingDestination: 'Ubud',
    listingDetail: 'Synthetic category-specific detail for the isolated local listing.',
    listingDescription: 'Synthetic listing description longer than forty characters for local Phase 6 verification.',
    hostPersonName: '', hostPhotoUrl: '', hostStory: '', localTip: '',
  };
  const freeExtraPhoto = await jsonResponse(await hostWrite({ ...baseProfile,
    photoUrl4: 'https://images.example.test/photo-4.jpg', photoAlt4: 'Synthetic fourth photo',
    photoAttribution4: 'Synthetic test credit', photoLicense4: 'https://images.example.test/license-4' }));
  assert.equal(freeExtraPhoto.status, 403, 'Free Profile must reject the fourth photo before moderation.');
  assert.equal(Number(query(`SELECT COUNT(*) AS count FROM partner_profile_changes WHERE partner_id = ${sql(partnerId)}`)[0].count), 0);

  const chosen = await jsonResponse(await fetch(`${base}/api/host/business-plan`, {
    method: 'POST', headers: { cookie: `__Host-lx_host_session=${hostToken}`, origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ tier: 'featured_profile' }),
  }));
  assert.equal(chosen.status, 200);
  assert.equal(chosen.body.plan.plan_tier, 'featured_profile');
  assert.equal(chosen.body.plan.subscription_status, 'mock_active');
  assert.equal(chosen.body.plan.billing_mode, 'local_mock');
  assert.match(chosen.body.message, /no billing action occurred/i);
  assert.equal((await fetch(`${base}/api/host/business-plan`, {
    method: 'POST', headers: { cookie: `__Host-lx_host_session=${hostToken}`, origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ tier: 'enterprise_forever' }),
  })).status, 400, 'Unknown/unspecified tiers are rejected.');
  const storedPlan = query(`SELECT plan_tier, subscription_status, billing_mode FROM business_plan_subscriptions WHERE partner_id = ${sql(partnerId)}`)[0];
  assert.deepEqual(storedPlan, { plan_tier: 'featured_profile', subscription_status: 'mock_active', billing_mode: 'local_mock' });
  const planColumns = query('PRAGMA table_info(business_plan_subscriptions)').map(row => row.name).join(',');
  assert.doesNotMatch(planColumns, /stripe|payment|price|checkout|customer/i, 'No payment-provider state or configured price is stored.');

  const featurePayload = { ...baseProfile, localTip: 'Ask for the house-made ginger tea before the afternoon rain.',
    featuredStory: 'A synthetic paid-feature story used only in the isolated local Phase 6 test; not a real host claim.',
    featuredVideoUrl: 'https://video.example.test/host-story',
  };
  for (let index = 1; index <= 6; index += 1) {
    featurePayload[`photoUrl${index}`] = `https://images.example.test/phase6-photo-${index}.jpg`;
    featurePayload[`photoAlt${index}`] = `Synthetic local test photo ${index}`;
    featurePayload[`photoAttribution${index}`] = `Synthetic local test credit ${index}`;
    featurePayload[`photoLicense${index}`] = `https://images.example.test/phase6-license-${index}`;
  }
  const proposed = await jsonResponse(await hostWrite(featurePayload));
  assert.equal(proposed.status, 200);
  assert.equal(proposed.body.submittedForReview, true, 'Host content proposals remain private pending review.');
  const preReview = await jsonResponse(await fetch(`${base}/api/directory/listings/phase6-featured-test`));
  assert.equal(preReview.status, 200);
  assert.equal(preReview.body.listing.localTip, '', 'Local tips are not public before moderator approval.');
  assert.equal(preReview.body.listing.featuredProfile, true, 'The active paid feature is labelled even while content remains moderated.');
  assert.equal(preReview.body.listing.featuredStory, '', 'Featured content proposals are private before moderator approval.');
  assert.equal(preReview.body.listing.media.length, 0, 'Proposed photos are not published before moderation.');
  const reviewQueue = await (await adminRead('/api/admin/review-queue?partnerStatus=all')).json();
  const pending = reviewQueue.profileChanges.find(item => item.id === proposed.body.changeId);
  assert.equal(pending.changes.localTip, featurePayload.localTip);
  assert.equal(pending.changes.featuredStory, featurePayload.featuredStory);
  assert.equal(pending.changes.featuredVideoUrl, featurePayload.featuredVideoUrl);
  assert.equal(pending.changes.photos.length, 6);
  assert.equal((await adminWrite(`/api/admin/partner-profile-changes/${proposed.body.changeId}/review`, { decision: 'approve', reviewerNote: 'Synthetic local moderation approval.' })).status, 200);

  const publicDetail = await jsonResponse(await fetch(`${base}/api/directory/listings/phase6-featured-test`));
  assert.equal(publicDetail.body.listing.localTip, featurePayload.localTip);
  assert.equal(publicDetail.body.listing.featuredStory, featurePayload.featuredStory);
  assert.equal(publicDetail.body.listing.featuredVideoUrl, featurePayload.featuredVideoUrl);
  assert.equal(publicDetail.body.listing.media.length, 6, 'Featured Profile exposes up to six approved host-proposed images.');
  assert.equal(publicDetail.body.listing.reviewSummary, null, 'A paid profile with no approved verified-stay reviews has no fabricated rating or review summary.');
  const collection = await (await fetch(`${base}/api/directory/listings`)).json();
  const alphaPosition = collection.listings.findIndex(item => item.id === otherListingId);
  const betaPosition = collection.listings.findIndex(item => item.id === listingId);
  assert.ok(alphaPosition >= 0 && betaPosition > alphaPosition,
    'Directory order remains title-based among eligible listings; a paid plan does not affect ranking or search ordering.');
  assert.equal(collection.listings[betaPosition].featuredProfile, true, 'Public cards label the paid Featured Profile feature.');
  assert.equal(collection.listings[alphaPosition].featuredProfile, false);

  const noConsentView = await fetch(`${base}/api/analytics/listing-views`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ listingId }),
  });
  assert.equal(noConsentView.status, 403, 'Listing views are not recorded without the optional-analytics preference.');
  assert.equal(Number(query(`SELECT COALESCE(SUM(view_count), 0) AS count FROM listing_analytics_daily_counts WHERE listing_id = ${sql(listingId)}`)[0].count), 0);
  const consentView = await fetch(`${base}/api/analytics/listing-views`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'x-luxentia-analytics-preference': 'optional' }, body: JSON.stringify({ listingId }),
  });
  assert.equal(consentView.status, 202);
  const hostAnalytics = await (await hostRead('/api/host/analytics')).json();
  assert.equal(hostAnalytics.views, 1, 'Featured hosts see only aggregate consented counts.');
  assert.equal((await hostRead('/api/host/reviews')).status, 200);

  const downgrade = await jsonResponse(await fetch(`${base}/api/host/business-plan`, {
    method: 'POST', headers: { cookie: `__Host-lx_host_session=${hostToken}`, origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ tier: 'free_profile' }),
  }));
  assert.equal(downgrade.status, 200);
  const downgradedDetail = await (await fetch(`${base}/api/directory/listings/phase6-featured-test`)).json();
  assert.equal(downgradedDetail.listing.featuredProfile, false);
  assert.equal(downgradedDetail.listing.featuredStory, '', 'Featured story is no longer publicly exposed when the paid feature is inactive.');
  assert.equal(downgradedDetail.listing.featuredVideoUrl, '');
  assert.equal(downgradedDetail.listing.media.length, 3, 'Only the Free Profile photo limit is publicly exposed after downgrade.');
  assert.equal((await hostRead('/api/host/analytics')).status, 403, 'Featured analytics are inaccessible after downgrade.');
  assert.equal(downgradedDetail.listing.reviewSummary, null, 'A plan change does not create or hide review records.');

  const draftData = { slug: 'phase6-private-draft', type: 'guide', title: 'Synthetic private draft for tests',
    excerpt: 'This synthetic excerpt exists only in a disposable D1 database for an isolated test.',
    bodyText: 'Synthetic draft copy for local testing only. It must remain private until explicitly published by an authorized reviewer.',
    seoTitle: 'Synthetic test draft', seoDescription: 'A synthetic draft description used only in an isolated local test.', destinationName: 'Ubud', status: 'draft', isPlaceholder: false };
  assert.equal((await fetch(`${base}/api/admin/journal/articles`)).status, 401, 'Journal authoring requires the reviewer key.');
  const draft = await jsonResponse(await adminWrite('/api/admin/journal/articles', draftData));
  assert.equal(draft.status, 201);
  assert.equal(draft.body.article.status, 'draft', 'A draft can be created without a publish confirmation.');
  const draftUpdate = await jsonResponse(await adminWrite(`/api/admin/journal/articles/${draft.body.article.id}`,
    { ...draftData, title: 'Updated synthetic private draft' }, 'PATCH'));
  assert.equal(draftUpdate.status, 200, 'A draft can be edited without a publish confirmation.');
  assert.equal(draftUpdate.body.article.status, 'draft');
  assert.equal((await fetch(`${base}/api/journal/articles/phase6-private-draft`)).status, 404);
  const draftPath = await fetch(`${base}/journal/phase6-private-draft`);
  assert.equal(draftPath.status, 404, 'Drafts are not public or indexable.');
  const placeholder = await jsonResponse(await adminWrite('/api/admin/journal/articles', { ...draftData, slug: 'phase6-placeholder', isPlaceholder: true }));
  assert.equal(placeholder.status, 201);
  const placeholderPublish = await jsonResponse(await adminWrite(`/api/admin/journal/articles/${placeholder.body.article.id}`, { ...draftData,
    slug: 'phase6-placeholder', status: 'published', isPlaceholder: true, confirmPublish: true }, 'PATCH'));
  assert.equal(placeholderPublish.status, 400, 'Explicit placeholders cannot be published.');

  const publishedData = { ...draftData, slug: 'phase6-local-seo-test', title: 'Synthetic Journal SEO test',
    excerpt: 'This synthetic Journal excerpt exists only in a disposable local D1 integration test, not as real travel advice.',
    bodyText: 'Synthetic Journal copy for this isolated local-only test. This text is not intended as real travel advice and contains no invented ratings or metrics. The local Worker renders this content into the initial HTML response so the clean article URL can be checked for metadata and indexing behavior.',
    seoTitle: 'Synthetic Journal SEO test title', seoDescription: 'A synthetic SEO description used only to test the local Journal metadata and canonical URL.', status: 'published', isPlaceholder: false };
  const unconfirmedPublish = await jsonResponse(await adminWrite('/api/admin/journal/articles',
    { ...publishedData, slug: 'phase6-unconfirmed-post' }));
  assert.equal(unconfirmedPublish.status, 400, 'Direct API publication without a confirmation field is rejected.');
  const falseConfirmationPublish = await jsonResponse(await adminWrite('/api/admin/journal/articles',
    { ...publishedData, slug: 'phase6-unconfirmed-post', confirmPublish: false }));
  assert.equal(falseConfirmationPublish.status, 400, 'Direct API publication with a false confirmation is rejected.');
  assert.equal(Number(query(`SELECT COUNT(*) AS count FROM journal_articles WHERE slug = ${sql('phase6-unconfirmed-post')}`)[0].count), 0,
    'Rejected direct publication attempts do not create article rows.');
  const transitionDraft = await jsonResponse(await adminWrite('/api/admin/journal/articles', { ...draftData, slug: 'phase6-transition-draft' }));
  assert.equal(transitionDraft.status, 201);
  const transitionBody = { ...publishedData, slug: 'phase6-patch-transition' };
  const unconfirmedTransition = await jsonResponse(await adminWrite(`/api/admin/journal/articles/${transitionDraft.body.article.id}`,
    transitionBody, 'PATCH'));
  assert.equal(unconfirmedTransition.status, 400, 'A draft-to-published API transition requires explicit confirmation.');
  const falseConfirmedTransition = await jsonResponse(await adminWrite(`/api/admin/journal/articles/${transitionDraft.body.article.id}`,
    { ...transitionBody, confirmPublish: false }, 'PATCH'));
  assert.equal(falseConfirmedTransition.status, 400, 'A draft-to-published transition fails closed when confirmation is false.');
  assert.equal(query(`SELECT status FROM journal_articles WHERE id = ${sql(transitionDraft.body.article.id)}`)[0].status, 'draft',
    'Rejected transitions leave the saved article private as a draft.');
  const confirmedTransition = await jsonResponse(await adminWrite(`/api/admin/journal/articles/${transitionDraft.body.article.id}`,
    { ...transitionBody, confirmPublish: true }, 'PATCH'));
  assert.equal(confirmedTransition.status, 200, JSON.stringify(confirmedTransition.body));
  assert.equal(confirmedTransition.body.article.status, 'published', 'A transition with explicit confirmation is accepted.');
  assert.equal((await fetch(`${base}/api/journal/articles/phase6-patch-transition`)).status, 200);
  const published = await jsonResponse(await adminWrite('/api/admin/journal/articles', { ...publishedData, confirmPublish: true }));
  assert.equal(published.status, 201, JSON.stringify(published.body));
  const publicApi = await (await fetch(`${base}/api/journal/articles/phase6-local-seo-test`)).json();
  assert.equal(publicApi.article.title, publishedData.title);
  const articlePage = await fetch(`${base}/journal/phase6-local-seo-test`);
  assert.equal(articlePage.status, 200);
  const articleHtml = await articlePage.text();
  assert.match(articleHtml, /<title>Synthetic Journal SEO test title — Luxentia<\/title>/);
  assert.match(articleHtml, /name="robots" content="index, follow"/);
  assert.match(articleHtml, /rel="canonical" href="https:\/\/luxentia\.getluxentia\.workers\.dev\/journal\/phase6-local-seo-test"/);
  assert.match(articleHtml, /application\/ld\+json" data-schema="article">\{"@context":"https:\/\/schema\.org","@type":"Article"/);
  assert.match(articleHtml, /Synthetic Journal copy for this isolated local-only test/);
  assert.match(articleHtml, /data-server-rendered="true"/);
  const journalIndex = await fetch(`${base}/journal`);
  assert.equal(journalIndex.status, 200);
  const indexHtml = await journalIndex.text();
  assert.match(indexHtml, /href="\/journal\/phase6-local-seo-test"/);
  assert.match(indexHtml, /data-server-rendered="true"/);
  const sitemap = await (await fetch(`${base}/sitemap.xml`)).text();
  assert.match(sitemap, /\/journal\/phase6-local-seo-test/);
  assert.doesNotMatch(sitemap, /phase6-private-draft|phase6-placeholder/);

  const productionConfig = await readFile(path.join(root, 'wrangler.jsonc'), 'utf8');
  assert.match(productionConfig, /"BUSINESS_BILLING_MODE": "disabled"/);
  assert.match(productionConfig, /"\/journal\/\*"/);
  const hostPortal = await readFile(path.join(root, 'public', 'host-portal.html'), 'utf8');
  assert.match(hostPortal, /Local tip/);
  assert.match(hostPortal, /No file uploads or video embeds/);
  assert.match(hostPortal, /paid features/);
  const reviewerPage = await readFile(path.join(root, 'public', 'review.html'), 'utf8');
  assert.match(reviewerPage, /Journal articles/);
  assert.match(reviewerPage, /ready for public publication/);
  const privacyNotice = await readFile(path.join(root, 'public', 'privacy.html'), 'utf8');
  assert.match(privacyNotice, /expired rows are pruned opportunistically when rate-limit requests arrive, without a guaranteed expiry deadline/i);
  assert.match(privacyNotice, /rows older than roughly 24 hours become eligible for pruning, which happens opportunistically when another rate-limit request arrives; there is no scheduled deletion or guaranteed expiry deadline/i);
  assert.match(privacyNotice, /this rate-limit data is separate from daily aggregate view counts, is not anonymous, and may be linkable while retained/i);
  assert.match(privacyNotice, /plain IP is not stored in the rate-limit table/i);
  console.log('PASS: Phase 6 disposable local Worker verified fail-closed real billing, loopback-only plan mock, moderated Local tips/Featured Profile content, consented aggregate views, ranking/review invariants, and Journal draft/SEO publication flows.');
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
