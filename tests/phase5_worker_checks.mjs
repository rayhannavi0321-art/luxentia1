import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import worker from '../src/worker.js';

async function verifyErrorPages() {
  const assetBinding = { async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/404') return new Response('<h1>This path wandered off.</h1>', { headers: { 'content-type': 'text/html' } });
    if (path === '/500') return new Response('<h1>We hit a quiet snag.</h1>', { headers: { 'content-type': 'text/html' } });
    return new Response('synthetic asset status', { status: path === '/synthetic-server-error' ? 500 : 404 });
  } };
  const notFound = await worker.fetch(new Request('https://luxentia.test/synthetic-missing-page'), { ASSETS: assetBinding });
  assert.equal(notFound.status, 404);
  assert.match(await notFound.text(), /This path wandered off\./);
  const serverError = await worker.fetch(new Request('https://luxentia.test/synthetic-server-error'), { ASSETS: assetBinding });
  assert.equal(serverError.status, 500);
  assert.match(await serverError.text(), /We hit a quiet snag\./);
}

export async function runPhase5WorkerChecks({ base, reviewKey, partnerId, listingId, query, sql }) {
  await verifyErrorPages();
  const reviewer = { authorization: `Bearer ${reviewKey}` };
  const adminRead = path => fetch(`${base}${path}`, { headers: reviewer });
  const adminWrite = (path, body) => fetch(`${base}${path}`, {
    method: 'POST', headers: { ...reviewer, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const hostToken = randomBytes(32).toString('hex');
  const hostHash = createHash('sha256').update(hostToken).digest('hex');
  const hostCookie = `__Host-lx_host_session=${hostToken}`;
  const hostWrite = (path, body) => fetch(`${base}${path}`, {
    method: 'PATCH', headers: { cookie: hostCookie, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const readJson = async response => ({ status: response.status, body: await response.json() });
  const timestamp = new Date().toISOString();

  const publicInquiryResponse = await fetch(`${base}/api/inquiries`, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.41' },
    body: JSON.stringify({ name: 'Synthetic Phase Five', email: 'phase5-local@example.test', destination: 'General contact',
      timing: 'Flexible', notes: 'Synthetic local-only Phase 5 confirmation test.', consent: true, submissionKey: randomUUID() }),
  });
  const publicInquiry = await readJson(publicInquiryResponse);
  assert.equal(publicInquiry.status, 201, 'A valid contact inquiry is stored.');
  assert.equal(publicInquiry.body.emailConfirmation, 'not_configured', 'The local build reports that no receipt email was sent.');
  assert.match(publicInquiry.body.message, /Response window: within 24 hours/);
  const confirmationRecord = query(`SELECT pipeline_status, confirmation_email_status, confirmation_email_sent_at FROM inquiries WHERE id = ${sql(publicInquiry.body.reference)}`)[0];
  assert.equal(confirmationRecord.pipeline_status, 'new');
  assert.equal(confirmationRecord.confirmation_email_status, 'not_configured');
  assert.equal(confirmationRecord.confirmation_email_sent_at, null);
  const listingInquiry = await readJson(await fetch(`${base}/api/listings/${encodeURIComponent(partnerId)}/inquiries`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.42' },
    body: JSON.stringify({ name: 'Synthetic Listing Traveler', email: 'phase5-listing@example.test', timing: 'Flexible',
      notes: 'A synthetic listing inquiry used only to verify local consent-gated analytics.', consent: true, submissionKey: randomUUID() }),
  }));
  assert.equal(listingInquiry.status, 201, 'A valid listing inquiry is stored separately from the analytics choice.');
  assert.equal(listingInquiry.body.emailConfirmation, 'not_configured');
  assert.match(listingInquiry.body.message, /not a reservation/);
  const detailInquiry = await readJson(await fetch(`${base}/api/directory/listings/phase5-worker-test-listing/inquiries`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.44' },
    body: JSON.stringify({ name: 'Synthetic Detail Traveler', email: 'phase5-detail@example.test', notes: 'A synthetic preferred-date request for local testing.',
      preferredDate: '2030-02-10', partySize: '2', consent: true, submissionKey: randomUUID() }),
  }));
  assert.equal(detailInquiry.status, 201, 'A clean public listing slug accepts a non-binding date/party inquiry.');
  assert.match(detailInquiry.body.message, /No live availability was checked/);
  const storedDetailNotes = query(`SELECT notes FROM inquiries WHERE id = ${sql(detailInquiry.body.reference)}`)[0].notes;
  assert.match(storedDetailNotes, /Requested date \(not availability\): 2030-02-10; party size 2\./);
  const partialDetailInquiry = await readJson(await fetch(`${base}/api/directory/listings/phase5-worker-test-listing/inquiries`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.45' },
    body: JSON.stringify({ name: 'Synthetic Detail Traveler', email: 'phase5-detail@example.test', notes: 'A partial date request must be rejected.',
      preferredDate: '2030-02-10', partySize: '', consent: true, submissionKey: randomUUID() }),
  }));
  assert.equal(partialDetailInquiry.status, 400, 'A partial date/party request is rejected before insertion.');
  const placeholderDetailInquiry = await readJson(await fetch(`${base}/api/directory/listings/amalfi-sample-cliffside-stay/inquiries`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.46' },
    body: JSON.stringify({ name: 'Synthetic Detail Traveler', email: 'phase5-detail@example.test', notes: 'A placeholder must not accept a real inquiry.', consent: true, submissionKey: randomUUID() }),
  }));
  assert.equal(placeholderDetailInquiry.status, 404, 'A fictional sample listing cannot receive a host inquiry.');
  const acceptedListingInquiryCount = Number(query(`SELECT COUNT(*) AS count FROM inquiries WHERE partner_id = ${sql(partnerId)}`)[0].count);
  const submitFixtureInquiry = key => fetch(`${base}/api/listings/${encodeURIComponent(partnerId)}/inquiries`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.43' },
    body: JSON.stringify({ name: 'Synthetic Listing Traveler', email: 'phase5-listing@example.test', timing: 'Flexible',
      notes: 'Synthetic local-only listing publication gate regression test.', consent: true, submissionKey: key }),
  });
  const deniedListingStates = [
    ['draft', `UPDATE listings SET status = 'draft' WHERE id = ${sql(listingId)};`, `UPDATE listings SET status = 'published' WHERE id = ${sql(listingId)};`],
    ['unapproved business', `UPDATE businesses SET status = 'draft' WHERE id = 'business-phase5-worker-test';`, `UPDATE businesses SET status = 'approved' WHERE id = 'business-phase5-worker-test';`],
    ['unapproved submission', `UPDATE partner_submissions SET status = 'pending_review' WHERE id = ${sql(partnerId)};`, `UPDATE partner_submissions SET status = 'approved' WHERE id = ${sql(partnerId)};`],
    ['placeholder listing', `UPDATE listings SET is_placeholder = 1 WHERE id = ${sql(listingId)};`, `UPDATE listings SET is_placeholder = 0 WHERE id = ${sql(listingId)};`],
  ];
  for (const [label, disableSql, restoreSql] of deniedListingStates) {
    query(disableSql);
    const denied = await readJson(await submitFixtureInquiry(randomUUID()));
    assert.equal(denied.status, 404, `Listing inquiry is rejected while its ${label} gate is closed.`);
    query(restoreSql);
    assert.equal(Number(query(`SELECT COUNT(*) AS count FROM inquiries WHERE partner_id = ${sql(partnerId)}`)[0].count),
      acceptedListingInquiryCount, `A denied ${label} inquiry is not inserted.`);
  }

  const rawDetailResponse = await fetch(`${base}/experiences/phase5-worker-test-listing`);
  const rawDetailHtml = await rawDetailResponse.text();
  assert.equal(rawDetailResponse.status, 200, 'The published synthetic fixture has a clean detail route.');
  assert.match(rawDetailHtml, /<title>Synthetic Ubud Table — Luxentia<\/title>/, 'Listing-specific metadata is present before hydration.');
  assert.match(rawDetailHtml, /<meta name="robots" content="index, follow">/, 'Substantive eligible listing pages are indexable.');
  assert.match(rawDetailHtml, /<link rel="canonical" href="https:\/\/luxentia\.getluxentia\.workers\.dev\/experiences\/phase5-worker-test-listing">/);
  assert.match(rawDetailHtml, /Synthetic local-only published listing body/, 'Published listing copy is server-rendered into the HTML.');
  const rawDirectoryResponse = await fetch(`${base}/directory`);
  const rawDirectoryHtml = await rawDirectoryResponse.text();
  assert.equal(rawDirectoryResponse.status, 200);
  assert.doesNotMatch(rawDirectoryHtml, /<meta name="robots" content="noindex, follow">/,
    'A non-empty real directory page may be indexed.');
  assert.match(rawDirectoryHtml, /href="\/experiences\/phase5-worker-test-listing"/, 'Directory cards provide crawlable clean detail links.');
  const dynamicSitemap = await (await fetch(`${base}/sitemap.xml`)).text();
  assert.match(dynamicSitemap, /https:\/\/luxentia\.getluxentia\.workers\.dev\/directory/);
  assert.match(dynamicSitemap, /https:\/\/luxentia\.getluxentia\.workers\.dev\/experiences\/phase5-worker-test-listing/);
  assert.doesNotMatch(dynamicSitemap, /https:\/\/luxentia\.getluxentia\.workers\.dev\/(?:destinations|stays|experiences)<\/loc>/,
    'Placeholder-only collection hubs are omitted from the sitemap.');
  const emptyJournal = await (await fetch(`${base}/journal`)).text();
  assert.match(emptyJournal, /<meta name="robots" content="noindex, follow">/, 'An empty journal index is noindex until an article is published.');
  const collectionHub = await (await fetch(`${base}/experiences`)).text();
  assert.match(collectionHub, /<meta name="robots" content="noindex, follow">/, 'Placeholder-heavy collection pages stay out of search until curated content exists.');
  const inquiryCountsBeforeOptIn = Number(query("SELECT COALESCE(SUM(event_count), 0) AS count FROM analytics_daily_counts WHERE event_name = 'inquiry'")[0].count);
  assert.equal(inquiryCountsBeforeOptIn, 0, 'Direct and listing inquiry storage must not create analytics counts without opt-in.');

  const tripRequest = await readJson(await fetch(`${base}/api/trip-requests`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.71' },
    body: JSON.stringify({ destination: 'Orlando', idea_id: 'floridays-resort', idea_title: 'Floridays Resort Orlando',
      travel_type: 'Stay', start_date: '', end_date: '', travelers: 2, contact_name: 'Synthetic Trip Lead',
      contact_email: 'phase5-trip@example.test', contact_phone: '+1 555 0100', consent: true }),
  }));
  assert.equal(tripRequest.status, 201, 'The existing traveller trip-request form still stores valid requests.');
  assert.equal(Number(query(`SELECT COUNT(*) AS count FROM trip_requests WHERE id = ${sql(tripRequest.body.requestId)}`)[0].count), 1);
  const listingApplication = await readJson(await fetch(`${base}/api/listing-applications`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.72' },
    body: JSON.stringify({ category: 'tourism', company_name: 'Synthetic Tourism Partner', contact_name: 'Synthetic Applicant',
      contact_email: 'phase5-business@example.test', contact_phone: '', service_area: 'Ubud',
      website: 'https://business.example.test', description: 'A synthetic business application used only by local integration tests.', consent: true }),
  }));
  assert.equal(listingApplication.status, 201, 'The existing business application form still stores valid applications.');
  assert.equal(Number(query(`SELECT COUNT(*) AS count FROM listing_applications WHERE id = ${sql(listingApplication.body.requestId)}`)[0].count), 1);

  const inquiryId = '70000000-0000-4000-8000-000000000001';
  query(`INSERT INTO inquiries (id, name, email, destination, timing, notes, created_at, consent_at, status, partner_id)
    VALUES (${sql(inquiryId)}, 'Synthetic Queue Traveler', 'queue-traveler@example.test', 'Ubud', 'Flexible',
      'Synthetic private queue fixture only.', ${sql(timestamp)}, ${sql(timestamp)}, 'new', ${sql(partnerId)});`);
  const noAuthQueue = await fetch(`${base}/api/admin/review-queue?partnerStatus=all`);
  assert.equal(noAuthQueue.status, 401, `The private inbox requires reviewer authorization (received ${noAuthQueue.status}: ${await noAuthQueue.text()}).`);
  const initialQueue = await readJson(await adminRead('/api/admin/review-queue?partnerStatus=all'));
  assert.equal(initialQueue.status, 200, `Authorized inbox request failed: ${JSON.stringify(initialQueue.body)}`);
  const initialInquiry = initialQueue.body.inquiries.find(item => item.id === inquiryId);
  assert.equal(initialInquiry.status, 'new');
  assert.ok(initialQueue.body.legacyTripRequests.some(item => item.id === tripRequest.body.requestId),
    'Existing traveller trip requests also appear in the private reviewer inbox.');
  assert.ok(initialQueue.body.legacyApplications.some(item => item.id === listingApplication.body.requestId),
    'Existing business applications also appear in the private reviewer inbox.');

  const updated = await readJson(await adminWrite(`/api/admin/inquiries/${inquiryId}/review`, {
    status: 'in_progress', assignedOwner: 'Rayhan', internalNotes: 'Synthetic private note; not visible to traveler or host.',
  }));
  assert.equal(updated.status, 200);
  assert.equal(updated.body.status, 'in_progress');
  const workflowQueue = await readJson(await adminRead('/api/admin/review-queue?partnerStatus=all'));
  const workflowInquiry = workflowQueue.body.inquiries.find(item => item.id === inquiryId);
  assert.equal(workflowInquiry.status, 'in_progress');
  assert.equal(workflowInquiry.assigned_owner, 'Rayhan');
  assert.equal(workflowInquiry.internal_notes, 'Synthetic private note; not visible to traveler or host.');
  assert.equal((await adminWrite(`/api/admin/inquiries/${inquiryId}/review`, { status: 'replied' })).status, 409,
    'The inbox cannot mark a message replied before a provider confirms delivery.');
  const replyAttempt = await readJson(await adminWrite(`/api/admin/inquiries/${inquiryId}/reply`, {
    subject: 'Synthetic local test reply', body: 'A synthetic reply that must not be sent from this local-only test.',
  }));
  assert.equal(replyAttempt.status, 503, 'The reply route fails closed while live email is disabled.');
  assert.match(replyAttempt.body.error, /outbound email is disabled/);
  const afterUnsentReply = query(`SELECT pipeline_status, reply_sent_at FROM inquiries WHERE id = ${sql(inquiryId)}`)[0];
  assert.equal(afterUnsentReply.pipeline_status, 'in_progress');
  assert.equal(afterUnsentReply.reply_sent_at, null);
  assert.equal((await readJson(await adminWrite(`/api/admin/inquiries/${inquiryId}/review`, { status: 'closed', assignedOwner: 'Rayhan', internalNotes: 'Closed after synthetic test.' }))).status, 200);

  const unauthAnalytics = await fetch(`${base}/api/admin/analytics`);
  assert.equal(unauthAnalytics.status, 401, 'Aggregate analytics is reviewer-only.');
  const noConsentEvent = await fetch(`${base}/api/analytics/events`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.49' },
    body: JSON.stringify({ event: 'inquiry', surface: 'contact' }),
  });
  assert.equal(noConsentEvent.status, 403, 'The server refuses optional event writes without the client analytics-preference signal.');
  assert.equal(Number(query("SELECT COALESCE(SUM(event_count), 0) AS count FROM analytics_daily_counts WHERE event_name = 'inquiry'")[0].count), 0);
  for (const [index, event, surface] of [[1, 'search', 'home'], [2, 'save', 'search'], [3, 'signup', 'auth'], [4, 'inquiry', 'contact']]) {
    const tracked = await fetch(`${base}/api/analytics/events`, {
      method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'cf-connecting-ip': `203.0.113.${50 + index}`, 'x-luxentia-analytics-preference': 'optional' },
      body: JSON.stringify({ event, surface }),
    });
    assert.equal(tracked.status, 202, `${event} aggregate event is accepted.`);
  }
  const rejectedExtra = await fetch(`${base}/api/analytics/events`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.60', 'x-luxentia-analytics-preference': 'optional' },
    body: JSON.stringify({ event: 'search', surface: 'home', email: 'must-not-be-accepted@example.test' }),
  });
  assert.equal(rejectedExtra.status, 400, 'The event endpoint rejects identifiers and arbitrary fields.');
  const analytics = await readJson(await adminRead('/api/admin/analytics'));
  assert.equal(analytics.status, 200);
  for (const event of ['search', 'save', 'signup', 'inquiry']) {
    assert.ok(analytics.body.totals.some(row => row.event_name === event && Number(row.event_count) > 0), `${event} is present as an aggregate total.`);
  }
  const analyticsRows = query('SELECT COUNT(*) AS count FROM analytics_daily_counts')[0];
  assert.ok(Number(analyticsRows.count) >= 4, 'Analytics persist daily aggregates only.');
  assert.doesNotMatch(JSON.stringify(query('SELECT * FROM analytics_daily_counts')), /phase5-local@example\.test|203\.0\.113|Synthetic Phase Five/);

  query(`UPDATE businesses SET status = 'approved' WHERE partner_submission_id = ${sql(partnerId)};
    UPDATE partner_submissions SET listing_category = 'small_business', listing_subcategory = 'dining',
      listing_destination = 'Ubud', listing_detail = 'A synthetic listing detail used only by this local test.',
      listing_description = 'A synthetic directory listing description longer than forty characters for local verification.'
    WHERE id = ${sql(partnerId)};
    INSERT INTO host_accounts (id, partner_id, email, created_at)
    VALUES ('host-account-phase5-local', ${sql(partnerId)}, 'phase5-host@example.test', ${sql(timestamp)});
    INSERT INTO host_sessions (token_hash, account_id, partner_id, created_at, expires_at)
    VALUES (${sql(hostHash)}, 'host-account-phase5-local', ${sql(partnerId)}, ${sql(timestamp)}, ${sql(new Date(Date.now() + 60 * 60 * 1000).toISOString())});`);

  const profilePayload = {
    businessName: 'Synthetic R2 Host Updated', destination: 'Ubud', website: 'https://business.example.test',
    businessDescription: 'Synthetic approved business description changed only in this local integration fixture.',
    listingTitle: 'Synthetic Ubud Dining Update', listingSubcategory: 'dining', listingDestination: 'Ubud',
    listingDetail: 'A synthetic listing detail for the isolated profile review test.',
    listingDescription: 'A synthetic directory description that is comfortably longer than forty characters.',
    hostPersonName: 'Synthetic Host Contact', hostPhotoUrl: 'https://images.example.test/synthetic-host.jpg',
    hostStory: 'A synthetic host story that is long enough for the public profile test fixture.',
    photoUrl1: 'https://images.example.test/synthetic-gallery.jpg', photoAlt1: 'Synthetic gallery photo for tests',
    photoAttribution1: 'Synthetic test attribution', photoLicense1: 'https://images.example.test/license',
  };
  const stagedProfile = await readJson(await hostWrite('/api/host/listing', profilePayload));
  assert.equal(stagedProfile.status, 200);
  assert.equal(stagedProfile.body.submittedForReview, true);
  const beforeApproval = await readJson(await fetch(`${base}/api/directory/listings/phase5-worker-test-listing`));
  assert.equal(beforeApproval.status, 200);
  assert.equal(beforeApproval.body.listing.hostProfile, null, 'Host edits are not public before moderator approval.');
  assert.equal(beforeApproval.body.listing.title, 'Synthetic Ubud Table');
  const pendingQueue = await readJson(await adminRead('/api/admin/review-queue?partnerStatus=all'));
  const pendingChange = pendingQueue.body.profileChanges.find(item => item.id === stagedProfile.body.changeId);
  assert.ok(pendingChange, 'The moderator inbox includes staged host changes.');
  assert.equal(pendingChange.changes.hostPersonName, 'Synthetic Host Contact');
  const unauthDecision = await fetch(`${base}/api/admin/partner-profile-changes/${stagedProfile.body.changeId}/review`, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'approve' }),
  });
  assert.equal(unauthDecision.status, 401, 'Host changes cannot be approved without reviewer authorization.');
  const decision = await readJson(await adminWrite(`/api/admin/partner-profile-changes/${stagedProfile.body.changeId}/review`, {
    decision: 'approve', reviewerNote: 'Synthetic local approval test.',
  }));
  assert.equal(decision.status, 200);
  assert.equal(decision.body.status, 'approved');
  const afterApproval = await readJson(await fetch(`${base}/api/directory/listings/phase5-worker-test-listing`));
  assert.equal(afterApproval.status, 200);
  assert.equal(afterApproval.body.listing.title, 'Synthetic Ubud Dining Update');
  assert.equal(afterApproval.body.listing.hostProfile.personName, 'Synthetic Host Contact');
  const approvedMedia = query(`SELECT url, alt_text, attribution, license_url, submitted_by_host FROM media WHERE listing_id = ${sql(listingId)} AND url = 'https://images.example.test/synthetic-gallery.jpg'`)[0];
  assert.equal(approvedMedia.submitted_by_host, 1, 'Approved host photos remain marked as host-submitted.');
  assert.equal(approvedMedia.attribution, 'Synthetic test attribution');
  assert.equal(query(`SELECT status FROM partner_profile_changes WHERE id = ${sql(stagedProfile.body.changeId)}`)[0].status, 'approved');

  console.log('PASS: Phase 5 real Worker inbox, 24-hour response promise, disabled email, staged host text/photos, reviewer approval and first-party aggregate analytics.');
}
