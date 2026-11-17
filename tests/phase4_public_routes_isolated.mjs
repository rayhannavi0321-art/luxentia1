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
const tempRoot = await mkdtemp(path.join(tmpdir(), 'luxentia-phase4-public-routes-'));
const persist = path.join(tempRoot, 'd1-persist');
const configPath = path.join(tempRoot, 'wrangler.jsonc');
const home = path.join(tempRoot, 'home');
const reviewKey = 'synthetic-local-review-key-only-for-disposable-d1-phase4-tests';
const proofHashKey = 'synthetic-only-proof-hmac-key-for-disposable-phase4-public-tests';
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
  throw new Error('Wrangler returned no JSON result for isolated R2 fixture query.');
}
async function freePort() {
  const server = net.createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
async function main() {
  const config = {
    '$schema': path.join(root, 'node_modules', 'wrangler', 'config-schema.json'),
    name: 'luxentia-phase4-public-routes-isolated-test',
    main: path.join(root, 'src', 'worker.js'),
    compatibility_date: '2025-09-01', compatibility_flags: ['nodejs_compat'],
    assets: { directory: path.join(root, 'public'), binding: 'ASSETS', run_worker_first: [
      '/api/*', '/', '/privacy', '/cookies', '/accessibility', '/terms', '/about', '/contact', '/faq', '/partners', '/review', '/review-form', '/how-we-choose', '/directory', '/host-login', '/host-portal',
      '/admin', '/admin.html', '/admin-directory', '/admin-directory.html', '/admin-directory.js',
      '/discover.html', '/dining.html', '/tours.html',
      '/destinations/*', '/stays/*', '/experiences/*', '/trip/*', '/my-trips', '/my-trips.html', '/sitemap.xml', '/search',
    ] },
    vars: {
      LUXENTIA_REVIEW_TOKEN: reviewKey, REVIEWER_EMAIL: 'phase4-reviewer@example.test', RETENTION_POLICY: 'no limit',
      REVIEW_PROOF_HASH_SECRET: proofHashKey,
      HOST_WEBAUTHN_RP_ID: 'localhost', HOST_WEBAUTHN_ORIGIN: 'http://localhost:8787',
      SUPABASE_TRAVELER_AUTH_ENABLED: 'false', SUPABASE_EMAIL_LINK_ENABLED: 'false', SUPABASE_GOOGLE_ENABLED: 'false',
    },
    d1_databases: [{ binding: 'DB', database_name: 'luxentia-phase4-public-routes-isolated-test',
      database_id: '00000000-0000-0000-0000-000000000014', migrations_dir: path.join(root, 'migrations') }],
    r2_buckets: [{ binding: 'REVIEW_PHOTOS', bucket_name: 'luxentia-review-photos-phase4-isolated-test' }],
  };
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  runCli(['d1', 'migrations', 'apply', 'DB', '--local', '--config', configPath, '--persist-to', persist]);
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
    if (exited) throw new Error(`Isolated app Worker exited early:\n${workerLogs}`);
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok && (await response.json()).database === 'connected') { ready = true; break; }
    } catch {}
    await delay(100);
  }
  assert.ok(ready, `Isolated app Worker did not become ready:\n${workerLogs}`);

  const methodologyResponse = await fetch(`${base}/how-we-choose`);
  const methodology = await methodologyResponse.text();
  assert.equal(methodologyResponse.status, 200);
  assert.match(methodologyResponse.headers.get('content-type') || '', /text\/html/);
  const privacyResponse = await fetch(`${base}/privacy`);
  assert.equal(privacyResponse.status, 200, 'The Phase 5 privacy notice must be publicly reachable.');
  const privacyHtml = await privacyResponse.text();
  assert.match(privacyHtml, /promises to reply within 24 hours/);
  assert.match(privacyHtml, /<meta name="robots" content="noindex, follow">/,
    'The working-draft privacy notice remains reachable but noindex.');
  for (const route of ['/accessibility', '/terms', '/about', '/contact', '/faq', '/directory']) {
    const page = await fetch(`${base}${route}`);
    assert.equal(page.status, 200, `${route} should be publicly reachable.`);
    const html = await page.text();
    assert.match(html, /within 24 hours/i, `${route} should state the approved 24-hour response promise.`);
    assert.doesNotMatch(html, /pending Rayhan’s confirmation/i, `${route} should not retain the old pending response text.`);
  }
  assert.equal((await fetch(`${base}/privacy.html`)).status, 200, 'The public privacy notice HTML asset should be served.');
  const termsResponse = await fetch(`${base}/terms`);
  assert.equal(termsResponse.status, 200, 'The Terms draft should be publicly reachable.');
  assert.match(await termsResponse.text(), /<meta name="robots" content="noindex, follow">/,
    'The working-draft Terms page remains reachable but noindex.');
  for (const route of ['/cookies', '/accessibility']) assert.equal((await fetch(`${base}${route}`)).status, 200, `${route} should be publicly reachable.`);
  const discoveryPages = [
    ['/discover.html', /Choose a starting point/, /data-catalog-view="destinations"/],
    ['/dining.html', /data-catalog-view="dining"/, /not ranked or boosted by payment/],
    ['/tours.html', /data-catalog-view="tours"/, /No schedules, capacity, prices/],
  ];
  for (const [route, expectedContent, trustContent] of discoveryPages) {
    const page = await fetch(`${base}${route}`);
    const html = await page.text();
    assert.equal(page.status, 200, `${route} should be publicly reachable.`);
    assert.match(html, expectedContent, `${route} should show its intended discovery content.`);
    assert.match(html, trustContent, `${route} should make its relevant limits clear.`);
  }
  const sitemap = await (await fetch(`${base}/sitemap.xml`)).text();
  for (const route of ['/cookies', '/accessibility']) assert.match(sitemap, new RegExp(`luxentia\\.getluxentia\\.workers\\.dev${route}`), `${route} should appear in the public sitemap.`);
  for (const route of ['/privacy', '/terms']) assert.doesNotMatch(sitemap, new RegExp(`luxentia\\.getluxentia\\.workers\\.dev${route}`), `${route} must remain out of the sitemap while it is a noindex draft.`);
  const privacyDraft = await readFile(path.join(root, 'docs', 'privacy-draft.html'), 'utf8');
  assert.match(privacyDraft, /<meta name="robots" content="noindex, nofollow">/,
    'The local privacy draft remains explicitly noindex and unpublished.');
  assert.match(privacyDraft, /approved business host account only where one is connected/,
    'The privacy draft qualifies host sharing on a connected approved account.');
  const contactPage = await readFile(path.join(root, 'public', 'contact.html'), 'utf8');
  assert.match(contactPage, /rayhanpatel9898@gmail\.com/);
  assert.doesNotMatch(contactPage, /rayhannavi0321@gmail\.com/);
  const homePage = await readFile(path.join(root, 'public', 'index.html'), 'utf8');
  assert.match(homePage, /Approved businesses have invite-only access to host tools/);
  assert.doesNotMatch(homePage, /no partner login/i);
  assert.match(methodology, /What we consider when curating/);
  assert.match(methodology, /booking reference or host-provided stay proof/);
  assert.match(methodology, /Payment does not buy a higher position/);
  assert.match(methodology, /moderator-only/);
  assert.doesNotMatch(methodology, /name="robots" content="noindex/);

  const reviewFormResponse = await fetch(`${base}/review-form`);
  const reviewForm = await reviewFormResponse.text();
  assert.equal(reviewFormResponse.status, 200);
  assert.match(reviewFormResponse.headers.get('content-type') || '', /text\/html/);
  assert.match(reviewForm, /name="robots" content="noindex, nofollow"/);
  assert.match(reviewForm, /rating/);
  assert.match(reviewForm, /Photos are optional/);
  assert.match(reviewForm, /moderator-only/);
  assert.match(reviewForm, /How we choose/);
  const photoConfigResponse = await fetch(`${base}/api/reviews/photo-config`);
  const photoConfig = await photoConfigResponse.json();
  assert.equal(photoConfig.available, true, 'The approved local R2 binding enables private moderation uploads.');
  assert.equal(photoConfig.publicServing, false, 'Public photo serving remains disabled pending safe image processing.');
  assert.match(photoConfig.message, /private moderation only/);
  console.log('PASS: real app Worker serves public Phase 5 policies and the existing public routes, while the old privacy draft remains separate and photos are moderator-only.');

  const regression = spawnSync(process.execPath, [path.join(root, 'tests', 'directory_api_isolated.mjs')], {
    cwd: root, encoding: 'utf8', timeout: 120_000,
    env: isolatedEnv({ BASE_URL: base, LUXENTIA_REVIEW_TOKEN: reviewKey, DIRECTORY_TEST_D1_ISOLATED: 'yes' }),
  });
  if (regression.error) throw regression.error;
  if (regression.status !== 0) throw new Error(`Directory regression suite failed:\n${(regression.stderr || regression.stdout || '').slice(-7000)}`);
  process.stdout.write(regression.stdout);
  console.log('PASS: directory API/clean-page regression suite ran on this disposable D1 and ephemeral loopback port, not 8787.');

  const timestamp = new Date().toISOString();
  const r2Partner = '50000000-0000-4000-8000-000000000001';
  const r2Inquiry = '50000000-0000-4000-8000-000000000002';
  const r2Listing = 'listing-phase4-r2-local';
  query(`INSERT INTO partner_submissions (id, request_type, business_name, business_category, business_specialty, destination, listing_title, contact_name, contact_email, business_description, consent_at, status, created_at)
    VALUES (${sql(r2Partner)}, 'new_business', 'Synthetic R2 Test Host', 'small_business', 'dining', 'Ubud', 'Synthetic R2 Photo Test', 'Synthetic Host', 'r2-host@example.test', 'Disposable local fixture only; not a real business.', ${sql(timestamp)}, 'approved', ${sql(timestamp)});
    INSERT INTO businesses (id, partner_submission_id, name, category, specialty, country, website, description, status, is_placeholder, created_at, updated_at)
    VALUES ('business-phase4-r2-local', ${sql(r2Partner)}, 'Synthetic R2 Test Host', 'small_business', 'dining', 'Indonesia', 'https://business.example.test', 'Disposable local business fixture only.', 'approved', 0, ${sql(timestamp)}, ${sql(timestamp)});
    INSERT INTO listings (id, partner_submission_id, business_id, destination_id, slug, title, type, status, is_placeholder, is_verified, description, created_at, updated_at)
    VALUES (${sql(r2Listing)}, ${sql(r2Partner)}, 'business-phase4-r2-local', 'destination-ubud', 'phase4-r2-local-photo-test', 'Synthetic R2 Photo Test', 'stay', 'published', 0, 0, 'Synthetic local listing description used only in the disposable acceptance fixture. It provides substantive detail so the SEO eligibility test exercises an indexable published listing.', ${sql(timestamp)}, ${sql(timestamp)});
    INSERT INTO inquiries (id, name, email, destination, created_at, consent_at, status, partner_id)
    VALUES (${sql(r2Inquiry)}, 'Synthetic Traveler', 'r2-traveler@example.test', 'Ubud', ${sql(timestamp)}, ${sql(timestamp)}, 'closed', ${sql(r2Partner)});`);
  const legacyBadPartnerA = '60000000-0000-4000-8000-000000000001';
  const legacyBadPartnerB = '60000000-0000-4000-8000-000000000002';
  const legacyBadPartnerC = '60000000-0000-4000-8000-000000000003';
  const legacyBadPartnerD = '60000000-0000-4000-8000-000000000004';
  query(`INSERT INTO partner_submissions (id, request_type, business_name, business_category, business_specialty, destination, listing_title, contact_name, contact_email, business_description, consent_at, status, created_at) VALUES
      (${sql(legacyBadPartnerA)}, 'new_business', 'Synthetic Unapproved Business Partner', 'small_business', 'dining', 'Ubud', 'Unapproved fixture listing', 'Synthetic Host', 'legacy-a@example.test', 'Disposable mismatch fixture.', ${sql(timestamp)}, 'approved', ${sql(timestamp)}),
      (${sql(legacyBadPartnerB)}, 'new_business', 'Synthetic Placeholder Partner', 'small_business', 'dining', 'Ubud', 'Placeholder fixture listing', 'Synthetic Host', 'legacy-b@example.test', 'Disposable mismatch fixture.', ${sql(timestamp)}, 'approved', ${sql(timestamp)}),
      (${sql(legacyBadPartnerC)}, 'new_business', 'Synthetic Mismatched Partner', 'small_business', 'dining', 'Ubud', 'Mismatched fixture listing', 'Synthetic Host', 'legacy-c@example.test', 'Disposable mismatch fixture.', ${sql(timestamp)}, 'approved', ${sql(timestamp)}),
      (${sql(legacyBadPartnerD)}, 'new_business', 'Synthetic Other Partner', 'small_business', 'dining', 'Ubud', 'Other fixture listing', 'Synthetic Host', 'legacy-d@example.test', 'Disposable mismatch fixture.', ${sql(timestamp)}, 'approved', ${sql(timestamp)});
    INSERT INTO businesses (id, partner_submission_id, name, category, specialty, country, description, status, is_placeholder, created_at, updated_at) VALUES
      ('legacy-business-draft', ${sql(legacyBadPartnerA)}, 'Synthetic Draft Business', 'small_business', 'dining', 'Indonesia', 'Not public.', 'draft', 0, ${sql(timestamp)}, ${sql(timestamp)}),
      ('legacy-business-placeholder', ${sql(legacyBadPartnerB)}, 'Synthetic Placeholder Business', 'small_business', 'dining', 'Indonesia', 'Placeholder listing fixture.', 'approved', 0, ${sql(timestamp)}, ${sql(timestamp)}),
      ('legacy-business-mismatch', ${sql(legacyBadPartnerD)}, 'Synthetic Mismatched Business', 'small_business', 'dining', 'Indonesia', 'Partner mismatch fixture.', 'approved', 0, ${sql(timestamp)}, ${sql(timestamp)});
    INSERT INTO listings (id, partner_submission_id, business_id, destination_id, slug, title, type, status, is_placeholder, is_verified, created_at, updated_at) VALUES
      ('legacy-unapproved-business-listing', ${sql(legacyBadPartnerA)}, 'legacy-business-draft', 'destination-ubud', 'legacy-unapproved-business', 'Unapproved business listing', 'stay', 'published', 0, 0, ${sql(timestamp)}, ${sql(timestamp)}),
      ('legacy-placeholder-listing', ${sql(legacyBadPartnerB)}, 'legacy-business-placeholder', 'destination-ubud', 'legacy-placeholder-listing', 'Placeholder listing', 'stay', 'published', 1, 0, ${sql(timestamp)}, ${sql(timestamp)}),
      ('legacy-mismatched-link-listing', ${sql(legacyBadPartnerC)}, 'legacy-business-mismatch', 'destination-ubud', 'legacy-mismatched-link', 'Mismatched linked listing', 'stay', 'published', 0, 0, ${sql(timestamp)}, ${sql(timestamp)});`);
  for (const [path, field] of [['/api/listings', 'listings'], ['/api/partners', 'profiles']]) {
    const legacyResponse = await (await fetch(`${base}${path}`)).json();
    assert.ok(legacyResponse[field].some(item => item.id === r2Partner), `${path} should retain an eligible published real business.`);
    for (const excludedId of [legacyBadPartnerA, legacyBadPartnerB, legacyBadPartnerC, legacyBadPartnerD]) {
      assert.ok(!legacyResponse[field].some(item => item.id === excludedId), `${path} exposed an unapproved business, placeholder, or inconsistent partner linkage.`);
    }
  }
  const noReviewDetailResponse = await fetch(`${base}/api/directory/listings/phase4-r2-local-photo-test`);
  const noReviewDetail = await noReviewDetailResponse.json();
  assert.equal(noReviewDetailResponse.status, 200);
  assert.equal(noReviewDetail.listing.reviewSummary, null, 'A listing without approved reviews has no fabricated rating or count.');
  const eligibleRawDetail = await (await fetch(`${base}/stays/phase4-r2-local-photo-test`)).text();
  assert.match(eligibleRawDetail, /<meta name="robots" content="index, follow">/, 'Eligible published records are indexable in the initial HTML response.');
  const wrongCollectionResponse = await fetch(`${base}/experiences/phase4-r2-local-photo-test`);
  const wrongCollectionHtml = await wrongCollectionResponse.text();
  assert.equal(wrongCollectionResponse.status, 200, 'The compatibility alias still serves the listing template.');
  assert.match(wrongCollectionHtml, /<meta name="robots" content="noindex, follow">/, 'A listing under the wrong collection alias is noindex in initial HTML.');
  assert.match(wrongCollectionHtml, /<link rel="canonical" href="https:\/\/luxentia\.getluxentia\.workers\.dev\/stays\/phase4-r2-local-photo-test">/,
    'A wrong collection alias canonicals to the listing’s real type route.');
  const catalogSource = await (await fetch(`${base}/catalog.js`)).text();
  assert.match(catalogSource, /if \(summary === null\) return 'Not yet reviewed'/);
  assert.match(catalogSource, /node\('strong', 'verified-review-label', 'Verified stay'\)/);
  assert.match(catalogSource, /Verification method:/);
  const adminHeaders = { authorization: `Bearer ${reviewKey}`, origin: base, 'content-type': 'application/json' };
  const inviteResponse = await fetch(`${base}/api/admin/review-invites`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({
    listingId: r2Listing, inquiryId: r2Inquiry, conversionConfirmed: true, proofMethod: 'booking_reference', proofReference: 'synthetic-local-r2-proof',
  }) });
  const invite = await inviteResponse.json();
  assert.equal(inviteResponse.status, 201, `Local R2 invite creation failed: ${JSON.stringify(invite)}`);
  const token = new URLSearchParams(new URL(invite.reviewUrl).hash.slice(1)).get('token');
  const proofReference = 'synthetic-local-r2-proof';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mMUqbD5z8DAwMDEAAUAGoABy5xWU6QAAAAASUVORK5CYII=', 'base64');
  const photoBody = {
    token, rating: 5, serviceRating: 4, settingRating: 4, valueRating: 4, atmosphereRating: 5,
    body: 'Synthetic local R2 photo test review with enough characters.', travelMonth: new Date(Date.now() - 31 * 86_400_000).toISOString().slice(0, 7),
    tripType: 'family', photos: [{ mimeType: 'image/png', dataBase64: png.toString('base64'), altText: 'Synthetic local PNG for storage verification.' }],
  };
  const submitResponse = await fetch(`${base}/api/reviews`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(photoBody) });
  const submitted = await submitResponse.json();
  assert.equal(submitResponse.status, 201, `Optional local R2 photo submission failed: ${JSON.stringify(submitted)}`);
  const pendingReview = (await (await fetch(`${base}/api/admin/reviews?status=pending`, { headers: { authorization: `Bearer ${reviewKey}` } })).json()).reviews
    .find(item => item.id === submitted.reviewId);
  assert.ok(pendingReview?.photos?.length === 1, 'Reviewer queue includes a private R2 photo preview path.');
  assert.equal((await fetch(`${base}${pendingReview.photos[0].url}`)).status, 401, 'Pending photo preview requires reviewer authorization.');
  const privatePreview = await fetch(`${base}${pendingReview.photos[0].url}`, { headers: { authorization: `Bearer ${reviewKey}` } });
  assert.equal(privatePreview.status, 200);
  assert.equal((await privatePreview.arrayBuffer()).byteLength, png.byteLength);
  const privatePublicUrl = pendingReview.photos[0].url.replace('/api/admin/reviews/photos/', '/api/reviews/photos/');
  assert.equal((await fetch(`${base}${privatePublicUrl}`)).status, 404, 'Pending photo is not publicly retrievable.');
  const approveResponse = await fetch(`${base}/api/admin/reviews/${submitted.reviewId}/moderate`, { method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ decision: 'approve', confirmCompletedStay: true, proofReference }) });
  const approval = await approveResponse.json();
  assert.equal(approveResponse.status, 200, `Local R2 review approval failed: ${JSON.stringify(approval)}`);
  const publishedReview = (await (await fetch(`${base}/api/reviews?listingId=${encodeURIComponent(r2Listing)}`)).json()).reviews[0];
  assert.equal(publishedReview?.photos?.length, 0, 'Approved reviews do not publish photos before image safety processing exists.');
  const publicPhoto = await fetch(`${base}${privatePublicUrl}`);
  assert.equal(publicPhoto.status, 404, 'Approved photos remain moderator-only.');
  const publicReviewsUrl = `${base}/api/reviews?listingId=${encodeURIComponent(r2Listing)}`;
  const publicDetailUrl = `${base}/api/directory/listings/phase4-r2-local-photo-test`;
  assert.equal((await fetch(publicReviewsUrl)).status, 200, 'The approved review is public before its listing is archived.');
  assert.equal((await fetch(publicDetailUrl)).status, 200, 'The approved listing detail is public before archival.');
  const approvedBeforeReopen = await (await fetch(publicReviewsUrl)).json();
  assert.equal(approvedBeforeReopen.reviews.length, 1, 'The eligible closed source inquiry supports one public approved review.');
  assert.deepEqual(approvedBeforeReopen.summary, { count: 1, average: 5 });
  query(`UPDATE inquiries SET status = 'new' WHERE id = ${sql(r2Inquiry)}`);
  const reopenedPublicResponse = await fetch(publicReviewsUrl);
  const reopenedPublic = await reopenedPublicResponse.json();
  assert.equal(reopenedPublicResponse.status, 200);
  assert.deepEqual(reopenedPublic.reviews, [], 'An already-approved review is hidden as soon as its source inquiry reopens.');
  assert.equal(reopenedPublic.summary, null, 'A reopened source inquiry contributes no public rating/count.');
  const reopenedDetail = await (await fetch(publicDetailUrl)).json();
  assert.equal(reopenedDetail.listing.reviewSummary, null, 'Listing details also suppress the summary while the source inquiry is open.');
  query(`UPDATE inquiries SET status = 'closed' WHERE id = ${sql(r2Inquiry)}`);
  const restoredPublic = await (await fetch(publicReviewsUrl)).json();
  assert.equal(restoredPublic.reviews.length, 1, 'Re-closing the inquiry restores visibility only because all other approval checks still hold.');
  for (const submissionStatus of ['pending_review', 'rejected']) {
    query(`UPDATE partner_submissions SET status = ${sql(submissionStatus)} WHERE id = ${sql(r2Partner)}`);
    const privateRawResponse = await fetch(`${base}/stays/phase4-r2-local-photo-test`);
    const privateRawDetail = await privateRawResponse.text();
    assert.equal(privateRawResponse.status, 404, `${submissionStatus} partner submissions must return not found.`);
    assert.match(privateRawDetail, /<meta name="robots" content="noindex, follow">/, `${submissionStatus} partner submissions remain noindex in the initial HTML. Received: ${privateRawDetail.slice(0, 500)}`);
    assert.equal((await fetch(publicReviewsUrl)).status, 404, `${submissionStatus} partner submissions cannot expose reviews.`);
    assert.equal((await fetch(publicDetailUrl)).status, 404, `${submissionStatus} partner submissions cannot expose listing details.`);
    const directoryIndex = await (await fetch(`${base}/api/directory/listings`)).json();
    assert.ok(!directoryIndex.listings.some(item => item.slug === 'phase4-r2-local-photo-test'),
      `${submissionStatus} partner submissions do not appear in public listing discovery.`);
  }
  query(`UPDATE partner_submissions SET status = 'approved' WHERE id = ${sql(r2Partner)}`);
  assert.equal((await fetch(publicReviewsUrl)).status, 200, 'Approved partner submissions may expose eligible published reviews.');
  assert.equal((await fetch(publicDetailUrl)).status, 200, 'Approved partner submissions may expose eligible published listing details.');
  query(`UPDATE listings SET status = 'archived' WHERE id = ${sql(r2Listing)}`);
  const archivedRawDetail = await (await fetch(`${base}/stays/phase4-r2-local-photo-test`)).text();
  assert.match(archivedRawDetail, /<meta name="robots" content="noindex, follow">/, 'Archived listings are noindex in the initial HTML.');
  assert.equal((await fetch(publicReviewsUrl)).status, 404, 'Public review details are unavailable after the listing is archived.');
  assert.equal((await fetch(publicDetailUrl)).status, 404, 'Public listing details are unavailable after the listing is archived.');
  assert.equal((await fetch(`${base}${privatePublicUrl}`)).status, 404, 'Public photo URLs remain unavailable after a listing is archived.');
  query(`UPDATE listings SET status = 'published' WHERE id = ${sql(r2Listing)};
    UPDATE businesses SET status = 'archived' WHERE id = 'business-phase4-r2-local'`);
  const unapprovedRawDetail = await (await fetch(`${base}/stays/phase4-r2-local-photo-test`)).text();
  assert.match(unapprovedRawDetail, /<meta name="robots" content="noindex, follow">/, 'Unapproved businesses are noindex in the initial HTML.');
  assert.equal((await fetch(publicReviewsUrl)).status, 404, 'Public reviews are unavailable after the linked business is no longer approved.');
  assert.equal((await fetch(publicDetailUrl)).status, 404, 'Public listing details are unavailable after the linked business is no longer approved.');
  assert.equal(query('SELECT COUNT(*) AS n FROM review_photos')[0].n, 1, 'D1 contains photo metadata only; bytes are served from the isolated R2 bucket.');
  console.log('PASS: public reviews/details disappear when a listing is archived or its business is no longer approved; photos remain moderator-only.');

  const searchBrowserRegression = spawnSync('python3', [path.join(root, 'tests', 'search_flow_browser.py')], {
    cwd: root, encoding: 'utf8', timeout: 120_000,
    env: isolatedEnv({ BASE_URL: base }),
  });
  if (searchBrowserRegression.error) throw searchBrowserRegression.error;
  if (searchBrowserRegression.status !== 0) throw new Error(`Search browser regression failed:\n${(searchBrowserRegression.stderr || searchBrowserRegression.stdout || '').slice(-7000)}`);
  process.stdout.write(searchBrowserRegression.stdout);
  console.log('PASS: search browser regression, including mobile width, ran against this disposable Worker and ephemeral loopback port, not 8787.');

  const browserRegression = spawnSync('python3', [path.join(root, 'tests', 'directory_public_browser.py')], {
    cwd: root, encoding: 'utf8', timeout: 120_000,
    env: isolatedEnv({ BASE_URL: base, DIRECTORY_TEST_D1_ISOLATED: 'yes' }),
  });
  if (browserRegression.error) throw browserRegression.error;
  if (browserRegression.status !== 0) throw new Error(`Public directory browser regression failed:\n${(browserRegression.stderr || browserRegression.stdout || '').slice(-7000)}`);
  process.stdout.write(browserRegression.stdout);
  console.log('PASS: public directory browser regression ran on this disposable D1 and ephemeral loopback port, not 8787.');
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
