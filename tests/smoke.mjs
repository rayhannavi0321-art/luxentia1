const base = (process.env.BASE_URL || 'http://localhost:8787').replace(/\/+$/, '');
const reviewToken = process.env.LUXENTIA_REVIEW_TOKEN || process.env.PARTNER_REVIEW_TOKEN || '';
const json = async (path, init) => {
  const response = await fetch(`${base}${path}`, init);
  let body = {};
  try { body = await response.json(); } catch {}
  return { response, body };
};
const assert = (condition, message) => { if (!condition) throw new Error(message); };
assert(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'API tests are restricted to the local Worker; do not use production or a hosted preview.');
const auth = { authorization: `Bearer ${reviewToken}` };
const visitorId = crypto.randomUUID();
const notebookSecrets = new Map();
const secretFor = id => {
  if (!notebookSecrets.has(id)) notebookSecrets.set(id, crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', ''));
  return notebookSecrets.get(id);
};
const post = (path, body, origin = base) => json(path, {
  method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body),
});
const reviewPartner = (id, decision, reviewerNote = 'Synthetic local test review.') => json(`/api/admin/partner-submissions/${id}/review`, {
  method: 'POST', headers: { ...auth, 'content-type': 'application/json', origin: base }, body: JSON.stringify({ decision, reviewerNote }),
});
const reviewInquiry = (id, status, reviewerNote = 'Synthetic local inquiry note.') => json(`/api/admin/inquiries/${id}/review`, {
  method: 'POST', headers: { ...auth, 'content-type': 'application/json', origin: base }, body: JSON.stringify({ status, reviewerNote }),
});
const issueHostInvite = profileId => json('/api/admin/host-invites', {
  method: 'POST', headers: { ...auth, 'content-type': 'application/json', origin: base },
  body: JSON.stringify({ profileId, verifiedContact: true }),
});
const hostRequest = (path, cookie, method = 'GET', body) => json(path, {
  method,
  headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json', origin: base }) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const sessionCookie = response => {
  const header = response.headers.get('set-cookie') || '';
  const match = header.match(/(__Host-lx_host_session=[a-f0-9]{64})/i);
  return match ? match[1] : '';
};
const deleteRecord = (path, confirmed = true, headers = auth) => json(path, {
  method: 'DELETE', headers: { ...headers, 'content-type': 'application/json', origin: base }, body: JSON.stringify({ confirm: confirmed }),
});
assert(reviewToken.length >= 32, 'Set LUXENTIA_REVIEW_TOKEN (or the legacy PARTNER_REVIEW_TOKEN) before running the API tests.');

const health = await json('/api/health');
assert(health.response.ok && health.body.database === 'connected', 'D1 health check failed for new and legacy tables');
const all = await json('/api/destinations');
assert(all.response.ok && all.body.destinations.length >= 8, 'Destination catalogue did not load');
const searched = await json('/api/destinations?q=Kyoto');
assert(searched.response.ok && searched.body.destinations[0]?.name === 'Kyoto', 'Destination search failed');
const authConfig = await json('/api/auth/config');
assert(authConfig.response.ok && authConfig.body.enabled === false, 'Traveler auth must remain disabled until Supabase is configured');
assert(authConfig.body.providers?.google === false && authConfig.body.providers?.emailLink === false, 'Unconfigured traveler sign-in providers were enabled');
assert(!Object.hasOwn(authConfig.body, 'anonKey') && !Object.hasOwn(authConfig.body, 'url'), 'Unconfigured auth endpoint exposed credentials or project details');
const hostProgram = await json('/api/host-program');
assert(hostProgram.response.ok && hostProgram.body.applicationsFree === true, 'Host applications should remain free');
assert(hostProgram.body.listingFeeInr === null && hostProgram.body.currency === 'INR' && hostProgram.body.termMonths === 12, 'Unset listing price or recommended term was not returned safely');
assert(hostProgram.body.checkoutEnabled === false && hostProgram.body.checkoutStatus === 'not_configured', 'Listing checkout must remain disabled until a provider is approved and configured');

const saved = await post('/api/plans', { visitorId, notebookSecret: secretFor(visitorId), destination: 'Kyoto', date: '2027-04-12', style: 'Foodie' });
assert(saved.response.status === 201 && saved.body.plan?.id, 'Saving a trip failed');
const wrongNotebookKey = await post('/api/plans', { visitorId, notebookSecret: 'b'.repeat(64), destination: 'Osaka', date: '', style: 'Culture' });
assert(wrongNotebookKey.response.status === 403, 'A different notebook key was accepted for an already-bound browser notebook');
const arbitraryVisitorId = crypto.randomUUID();
const arbitraryProof = await post('/api/plans/migration-proof', { visitorId: arbitraryVisitorId, notebookSecret: secretFor(arbitraryVisitorId) });
assert(arbitraryProof.response.status === 404, 'A valid but arbitrary visitor ID without saved rows received a migration proof');
const unboundProof = await post('/api/plans/migration-proof', { visitorId, notebookSecret: 'c'.repeat(64) });
assert(unboundProof.response.status === 403, 'A visitor ID with saved rows but the wrong browser secret received a migration proof');
const boundProof = await post('/api/plans/migration-proof', { visitorId, notebookSecret: secretFor(visitorId) });
assert(boundProof.response.status === 200 && /^[a-f0-9]{64}$/i.test(boundProof.body.proof || ''), 'The browser-held notebook secret did not obtain a one-time migration proof');
const plans = await json('/api/plans', { headers: {
  'X-Luxentia-Notebook-ID': visitorId,
  'X-Luxentia-Notebook-Key': secretFor(visitorId),
} });
assert(plans.response.ok && plans.body.plans.length === 1 && plans.body.plans[0].destination === 'Kyoto', 'Retrieving the visitor-scoped trip failed');
const queryStringId = await json(`/api/plans?visitorId=${encodeURIComponent(visitorId)}`);
assert(queryStringId.response.status === 400, 'Trip reads must not accept visitor IDs in URLs.');
const noLeak = await json('/api/plans', { headers: { 'X-Luxentia-Notebook-ID': crypto.randomUUID() } });
assert(noLeak.response.ok && noLeak.body.plans.length === 0, 'Trip data leaked across browser IDs');
const crossOriginPlanWrite = await post('/api/plans', { visitorId, notebookSecret: secretFor(visitorId), destination: 'Kyoto', date: '', style: 'Test' }, 'https://attacker.example');
assert(crossOriginPlanWrite.response.status === 403, 'Cross-origin saved-trip creation was accepted');
const crossOriginPlanDelete = await json(`/api/plans/${saved.body.plan.id}`, {
  method: 'DELETE', headers: { 'content-type': 'application/json', origin: 'https://attacker.example' }, body: JSON.stringify({ visitorId }),
});
assert(crossOriginPlanDelete.response.status === 403, 'Cross-origin saved-trip deletion was accepted');
const idOnlyPlanDelete = await json(`/api/plans/${saved.body.plan.id}`, {
  method: 'DELETE', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ visitorId }),
});
assert(idOnlyPlanDelete.response.status === 403, 'A key-bound notebook trip was deleted using only its visitor ID.');
const removed = await json(`/api/plans/${saved.body.plan.id}`, {
  method: 'DELETE', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ visitorId, notebookSecret: secretFor(visitorId) }),
});
assert(removed.response.ok && removed.body.deleted, 'Removing a saved trip failed');

const cappedVisitorId = crypto.randomUUID();
const cappedPlanIds = [];
for (let index = 0; index < 50; index += 1) {
  const created = await post('/api/plans', { visitorId: cappedVisitorId, notebookSecret: secretFor(cappedVisitorId), destination: 'Kyoto', date: '', style: 'Test' });
  assert(created.response.status === 201 && created.body.plan?.id, 'A browser could not save a trip below its 50-plan limit');
  cappedPlanIds.push(created.body.plan.id);
}
const overBrowserCap = await post('/api/plans', { visitorId: cappedVisitorId, notebookSecret: secretFor(cappedVisitorId), destination: 'Kyoto', date: '', style: 'Test' });
assert(overBrowserCap.response.status === 409, 'A browser could save more than 50 trips');
const additionalPlanRows = [];
for (let index = 0; index < 7; index += 1) {
  const extraVisitorId = crypto.randomUUID();
  const created = await post('/api/plans', { visitorId: extraVisitorId, notebookSecret: secretFor(extraVisitorId), destination: 'Kyoto', date: '', style: 'Test' });
  assert(created.response.status === 201 && created.body.plan?.id, 'A saved-trip request was throttled before the 60-attempt limit');
  additionalPlanRows.push({ id: created.body.plan.id, visitorId: extraVisitorId });
}
const ipCapVisitorId = crypto.randomUUID();
const overIpCap = await post('/api/plans', { visitorId: ipCapVisitorId, notebookSecret: secretFor(ipCapVisitorId), destination: 'Kyoto', date: '', style: 'Test' });
assert(overIpCap.response.status === 429, 'Saved-trip creation did not enforce its 60-attempt network limit');
for (const id of cappedPlanIds) {
  const cleanup = await json(`/api/plans/${id}`, {
    method: 'DELETE', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ visitorId: cappedVisitorId, notebookSecret: secretFor(cappedVisitorId) }),
  });
  assert(cleanup.response.ok && cleanup.body.deleted, 'Could not clean a synthetic saved trip for the browser-cap test');
}
for (const row of additionalPlanRows) {
  const cleanup = await json(`/api/plans/${row.id}`, {
    method: 'DELETE', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ visitorId: row.visitorId, notebookSecret: secretFor(row.visitorId) }),
  });
  assert(cleanup.response.ok && cleanup.body.deleted, 'Could not clean a synthetic saved trip for the IP-limit test');
}

const badInquiry = await post('/api/inquiries', { name: 'x', email: 'invalid' });
assert(badInquiry.response.status === 400, 'Inquiry validation did not reject invalid details');
const missingConsent = await post('/api/inquiries', { name: 'Preview Test', email: 'preview.test@example.com', consent: false });
assert(missingConsent.response.status === 400 && missingConsent.body.error.includes('privacy note'), 'Missing inquiry consent was not rejected');
const wrongOrigin = await post('/api/inquiries', { name: 'Preview Test', email: 'preview.test@example.com', consent: true }, 'https://attacker.example');
assert(wrongOrigin.response.status === 403, 'Cross-origin inquiry intake was not accepted');
const inquiryKey = crypto.randomUUID();
const inquiryPayload = {
  name: 'Preview Test', email: 'preview.test@example.com', destination: 'Kyoto', timing: 'Just dreaming for now',
  notes: 'Synthetic local smoke test', consent: true, website: '', submissionKey: inquiryKey,
};
const invalidInquiryKey = await post('/api/inquiries', { ...inquiryPayload, submissionKey: 'not-a-valid-key' });
assert(invalidInquiryKey.response.status === 400, 'Malformed inquiry retry key was accepted');
const inquiry = await post('/api/inquiries', inquiryPayload);
assert(inquiry.response.status === 201 && inquiry.body.ok && inquiry.body.reference && inquiry.body.status === 'new', 'Inquiry intake did not enter the private new state');
const inquiryRetry = await post('/api/inquiries', inquiryPayload);
assert(inquiryRetry.response.status === 200 && inquiryRetry.body.duplicate && inquiryRetry.body.reference === inquiry.body.reference,
  'A retry after a lost traveler confirmation created a second inquiry instead of returning the saved reference');
const changedInquiryRetry = await post('/api/inquiries', { ...inquiryPayload, notes: 'Changed content must not overwrite an already received request.' });
assert(changedInquiryRetry.response.status === 409, 'Reusing an inquiry key for different traveler details was not rejected');
const anonymousReview = await json('/api/admin/review-queue');
assert(anonymousReview.response.status === 401, 'Combined private review queue was available without the review token');
const anonymousInquiryUpdate = await json(`/api/admin/inquiries/${inquiry.body.reference}/review`, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ status: 'contacted' }),
});
assert(anonymousInquiryUpdate.response.status === 401, 'Inquiry status could be changed without the review token');

const legacyListing = await post('/api/listing-applications', {
  category: 'tourism', company_name: 'Synthetic New Legacy Business', contact_name: 'Legacy Test',
  contact_email: 'preview.legacy@example.com', contact_phone: '+1 212 555 0199', service_area: 'Test Cove',
  website: 'https://example.com/', description: 'Synthetic application submitted using the original live-site contract.',
  website_confirm: '', consent: true,
});
assert(legacyListing.response.status === 201 && legacyListing.body.requestId, 'Old listing-applications endpoint did not persist a compatible submission');
const legacyBadOrigin = await post('/api/listing-applications', {
  category: 'tourism', company_name: 'Should Be Rejected', contact_name: 'Legacy Test',
  contact_email: 'preview.legacy.bad@example.com', consent: true,
}, 'https://attacker.example');
assert(legacyBadOrigin.response.status === 403, 'Cross-origin legacy business intake was not rejected');
const legacyTrip = await post('/api/trip-requests', {
  destination: 'Test Cove, Example', idea_id: 'scenic-boat-tour', idea_title: 'Winter Park Scenic Boat Tour',
  travel_type: 'Experience', start_date: '2027-04-12', end_date: '2027-04-15', travelers: 2,
  contact_name: 'Legacy Test', contact_email: 'preview.trip@example.com', contact_phone: '+1 212 555 0199',
  age: '34', gender: 'Prefer not to say', home_city: 'Test City', message: 'Synthetic old-contract request', website_confirm: '', consent: true,
});
assert(legacyTrip.response.status === 201 && legacyTrip.body.requestId, 'Old trip-requests endpoint did not persist a compatible submission');

const business = {
  requestType: 'new_business', businessName: 'Preview Test Property', businessCategory: 'real_estate', businessSpecialty: 'agency',
  businessCountry: 'Italy',
  destination: 'Test Bay, Example', businessWebsite: 'https://example.com/', claimProfileUrl: '',
  contactName: 'Preview Tester', contactRole: 'Owner', contactEmail: 'preview.partner@example.com', contactPhone: '+1 212 555 0199',
  businessDescription: 'A synthetic property business used only to test the moderated partner profile flow.',
  listingTitle: 'Test Garden Villa', listingSubcategory: 'villa', listingDestination: 'Test Bay, Example',
  listingDetail: 'A quiet garden, shaded terrace and coastal views in a walkable neighbourhood.',
  listingDescription: 'A synthetic property listing used to test review and publication; it is not a real property or offer.',
  websiteHoneypot: '', consent: true,
};
const invalidClaim = await post('/api/partner-submissions', { ...business, requestType: 'claim_profile', claimProfileUrl: '', contactEmail: 'preview.claim@example.com' });
assert(invalidClaim.response.status === 400 && invalidClaim.body.error.includes('Claim this profile'), 'Claim request without a Luxentia profile link was accepted');
const externalClaim = await post('/api/partner-submissions', { ...business, requestType: 'claim_profile', claimProfileUrl: 'https://example.com/existing-profile', contactEmail: 'preview.claim.external@example.com' });
assert(externalClaim.response.status === 400, 'Claim request for an external URL was accepted');
const invalidUrl = await post('/api/partner-submissions', { ...business, businessWebsite: 'javascript:alert(1)' });
assert(invalidUrl.response.status === 400, 'Non-HTTP business URL was accepted');
const missingBusinessCountry = await post('/api/partner-submissions', { ...business, businessCountry: '' });
assert(missingBusinessCountry.response.status === 400 && missingBusinessCountry.body.error.includes('country'), 'International host intake did not require a business country');
const invalidSegmentListing = await post('/api/partner-submissions', { ...business, listingSubcategory: 'guided_tour' });
assert(invalidSegmentListing.response.status === 400, 'A tourism listing type was accepted for a real-estate profile');
const missingSegmentDetail = await post('/api/partner-submissions', { ...business, listingDetail: '' });
assert(missingSegmentDetail.response.status === 400, 'Category-specific listing details were not required');
const noPartnerConsent = await post('/api/partner-submissions', { ...business, consent: false });
assert(noPartnerConsent.response.status === 400, 'Partner submission without consent was accepted');

const otherSegments = [
  {
    requestType: 'new_business', businessName: 'Preview Tourism Company', businessCategory: 'tourism_company', businessSpecialty: 'tour_operator',
    businessCountry: 'Italy',
    destination: 'Test Bay, Example', businessWebsite: 'https://example.com/', claimProfileUrl: '', contactName: 'Tourism Tester', contactRole: 'Owner',
    contactEmail: 'preview.tourism@example.com', contactPhone: '', businessDescription: 'A synthetic tourism company used only to test category-specific onboarding and listing review.',
    listingTitle: 'Coastal Heritage Walk', listingSubcategory: 'guided_tour', listingDestination: 'Test Bay, Example',
    listingDetail: 'A two-hour small-group walk led by a local guide, with a focus on heritage and coastal ecology.',
    listingDescription: 'A synthetic guided-tour description used only to test tourism company intake and approval controls.', websiteHoneypot: '', consent: true,
  },
  {
    requestType: 'new_business', businessName: 'Preview Local Maker', businessCategory: 'small_business', businessSpecialty: 'artisan_retail',
    businessCountry: 'Japan',
    destination: 'Test Bay, Example', businessWebsite: 'https://example.com/', claimProfileUrl: '', contactName: 'Maker Tester', contactRole: 'Owner',
    contactEmail: 'preview.smallbusiness@example.com', contactPhone: '', businessDescription: 'A synthetic local small business used to test its tailored onboarding and listing details.',
    listingTitle: 'Handmade Market Visit', listingSubcategory: 'workshop_class', listingDestination: 'Test Bay, Example',
    listingDetail: 'A short hands-on workshop introducing visitors to locally sourced materials and traditional techniques.',
    listingDescription: 'A synthetic local-business listing used only to test the private review and publication flow.', websiteHoneypot: '', consent: true,
  },
];
const segmentRefs = [];
for (const segment of otherSegments) {
  const result = await post('/api/partner-submissions', segment);
  assert(result.response.status === 201 && result.body.status === 'pending_review', `Could not submit ${segment.businessCategory} category data`);
  segmentRefs.push(result.body.reference);
}
const submission = await post('/api/partner-submissions', business);
assert(submission.response.status === 201 && submission.body.status === 'pending_review' && submission.body.reference, 'New partner profile/listing did not enter review');
const privateProfiles = await json('/api/partners');
assert(privateProfiles.response.ok && !privateProfiles.body.profiles.some(item => item.id === submission.body.reference), 'Pending partner profile was public before review');
const privateListings = await json('/api/listings');
assert(privateListings.response.ok && !privateListings.body.listings.some(item => item.id === submission.body.reference), 'Pending listing was public before review');
const anonymousHostInvite = await post('/api/admin/host-invites', { profileId: submission.body.reference, verifiedContact: true });
assert(anonymousHostInvite.response.status === 401, 'Host invitation could be issued without the reviewer key');
const pendingHostInvite = await issueHostInvite(submission.body.reference);
assert(pendingHostInvite.response.status === 409, 'A pending business received host account access before approval');
const passwordActivationDisabled = await post('/api/host/activate', { token: '0'.repeat(64), password: 'synthetic-disabled-password' });
assert(passwordActivationDisabled.response.status === 410, 'Legacy host password activation was not disabled');
const passwordLoginDisabled = await post('/api/host/login', { email: 'preview.partner@example.com', password: 'synthetic-disabled-password' });
assert(passwordLoginDisabled.response.status === 410, 'Legacy host password login was not disabled');
const legacyPublicCheck = await json('/api/partners');
assert(!legacyPublicCheck.body.profiles.some(item => item.id === 'legacy-business-fixture-0001'), 'Legacy business application appeared in the public directory');
const pendingQueue = await json('/api/admin/review-queue?partnerStatus=pending_review', { headers: auth });
assert(pendingQueue.response.ok, 'Authenticated combined review queue did not load');
assert(pendingQueue.body.reviewerEmail === 'rayhanpatel9898@gmail.com' && pendingQueue.body.retentionPolicy === 'no limit', 'Confirmed reviewer/retention settings were not returned to the authenticated dashboard');
assert(pendingQueue.body.submissions.some(item => item.id === submission.body.reference && item.business_specialty === 'agency' && item.business_country === business.businessCountry && item.listing_detail === business.listingDetail), 'New partner details or private business country were missing from the protected queue');
for (const reference of segmentRefs) assert(pendingQueue.body.submissions.some(item => item.id === reference), 'A segment-specific request was missing from the review queue');
assert(pendingQueue.body.inquiries.some(item => item.id === inquiry.body.reference && item.status === 'new' && item.email === 'preview.test@example.com'), 'Private inquiry did not appear in the protected queue');
assert(pendingQueue.body.legacyApplications.some(item => item.id === 'legacy-business-fixture-0001' && item.application_status === 'in_review'), 'Synthetic legacy application was not shown read-only with its original status');
assert(pendingQueue.body.legacyTripRequests.some(item => item.id === legacyTrip.body.requestId && item.request_status === 'new'), 'Legacy trip request was not visible to authorized review');
assert(pendingQueue.body.legacyApplications.some(item => item.id === legacyListing.body.requestId && item.application_status === 'new'), 'New submission through the old business endpoint did not retain the original status contract');

const reviewedInquiry = await reviewInquiry(inquiry.body.reference, 'in_progress', 'Synthetic workflow status test.');
assert(reviewedInquiry.response.ok && reviewedInquiry.body.status === 'in_progress', 'Moderator could not update inquiry workflow status');
const invalidInquiryStatus = await reviewInquiry(inquiry.body.reference, 'published');
assert(invalidInquiryStatus.response.status === 400, 'Invalid inquiry status was accepted');
const afterInquiryReview = await json('/api/admin/review-queue?partnerStatus=pending_review', { headers: auth });
assert(afterInquiryReview.body.inquiries.some(item => item.id === inquiry.body.reference && item.status === 'in_progress' && item.reviewer_note === 'Synthetic workflow status test.'), 'Inquiry workflow state/note did not persist');
const reviewedInquiryRetry = await post('/api/inquiries', inquiryPayload);
assert(reviewedInquiryRetry.response.status === 200 && reviewedInquiryRetry.body.duplicate
  && reviewedInquiryRetry.body.reference === inquiry.body.reference && reviewedInquiryRetry.body.status === 'contacted',
  'A retried traveler inquiry did not return its existing reference and legacy-compatible status');
assert(afterInquiryReview.body.legacyApplications.some(item => item.id === 'legacy-business-fixture-0001' && item.application_status === 'in_review' && item.company_name === 'Synthetic Legacy Business'), 'Review actions changed the existing legacy application or its status');
assert(afterInquiryReview.body.legacyApplications.some(item => item.id === legacyListing.body.requestId && item.application_status === 'new'), 'Review actions changed the new legacy-contract application status');
const publicInquiryCheck = await json('/api/partners');
assert(!JSON.stringify(publicInquiryCheck.body).includes('preview.test@example.com'), 'Traveler inquiry PII leaked through a public endpoint');

const approve = await reviewPartner(submission.body.reference, 'approve');
assert(approve.response.ok && approve.body.status === 'approved', 'Moderator could not approve a new profile');
const duplicateReview = await reviewPartner(submission.body.reference, 'approve');
assert(duplicateReview.response.status === 409, 'A reviewed submission could be approved twice');
const approvedDraftProfiles = await json('/api/partners');
assert(approvedDraftProfiles.response.ok && !approvedDraftProfiles.body.profiles.some(item => item.id === submission.body.reference), 'An approved partner profile was public before its directory listing was published');
const approvedDraftListings = await json('/api/listings');
assert(approvedDraftListings.response.ok && !approvedDraftListings.body.listings.some(item => item.id === submission.body.reference), 'An approved partner listing was public before explicit publication');
const draftAdmin = await json('/api/admin/directory/listings?status=draft', { headers: auth });
const partnerDraft = draftAdmin.body.listings?.find(item => item.partnerSubmissionId === submission.body.reference);
assert(partnerDraft?.status === 'draft' && partnerDraft.title === business.listingTitle, 'Partner approval did not create the expected private directory draft');
const listingsBeforePublication = await json('/api/listings');
assert(listingsBeforePublication.response.ok && !(listingsBeforePublication.body.listings || []).some(item => item.id === submission.body.reference), 'Partner approval automatically exposed a listing before explicit publication');
const publishBody = {
  title: partnerDraft.title, slug: `smoke-test-villa-${submission.body.reference}`, type: 'stay',
  summary: 'Synthetic smoke-test listing — fictional and not an offer.',
  description: 'Synthetic test listing description with more than forty characters; this is not a real property or offer.',
  destinationId: 'destination-amalfi-coast', locationName: 'General destination only — synthetic test; no real property pin.',
  latitude: null, longitude: null, hostStory: '', status: 'published', businessId: partnerDraft.businessId,
  business: {
    name: business.businessName, category: business.businessCategory, specialty: business.businessSpecialty,
    country: business.businessCountry, website: business.businessWebsite, description: business.businessDescription,
  },
  media: [], isPlaceholder: false, isVerified: false, verificationNote: '',
};
const publishedDraft = await json(`/api/admin/directory/listings/${partnerDraft.id}`, {
  method: 'PATCH', headers: { ...auth, 'content-type': 'application/json', origin: base }, body: JSON.stringify(publishBody),
});
assert(publishedDraft.response.ok && publishedDraft.body.listing?.status === 'published', `Admin could not publish the approved partner draft: ${publishedDraft.body.error || publishedDraft.response.status}`);
const publishedDirectoryListing = await json(`/api/directory/listings/${publishBody.slug}`);
assert(publishedDirectoryListing.response.ok && !publishedDirectoryListing.body.listing.isPlaceholder && !publishedDirectoryListing.body.listing.isVerified, 'The explicitly published synthetic listing lost its unverified status');
const publicProfiles = await json('/api/partners');
const publicProfile = (publicProfiles.body.profiles || []).find(item => item.id === submission.body.reference);
assert(publicProfiles.response.ok && publicProfile?.business_name === business.businessName && publicProfile.business_specialty === 'agency', 'Explicitly published synthetic partner profile was not exposed with its specialty');
assert(!('contact_email' in publicProfile) && !('contact_phone' in publicProfile) && !('reviewer_note' in publicProfile) && !('claim_profile_url' in publicProfile) && !('business_country' in publicProfile), 'Private partner data leaked in the public profile');
const publicListingsResponse = await json('/api/listings');
const publicListing = (publicListingsResponse.body.listings || []).find(item => item.id === submission.body.reference);
assert(publicListingsResponse.response.ok && publicListing?.listing_title === business.listingTitle && publicListing.listing_subcategory === 'villa' && publicListing.listing_detail === business.listingDetail, 'Explicitly published synthetic property details were not exposed');
assert(!('contact_email' in publicListing) && !('reviewer_note' in publicListing), 'Private partner data leaked in the public listing');

const invite = await issueHostInvite(submission.body.reference);
assert(invite.response.status === 201 && invite.body.businessName === business.businessName && invite.body.email === business.contactEmail, 'Only the approved profile contact should receive the invitation');
assert(invite.body.inviteUrl.includes('/host-login#invite=') && !invite.body.inviteUrl.includes('?invite='), 'Host invitation token was not kept in a URL fragment');
const invitationToken = invite.body.inviteUrl.match(/#invite=([a-f0-9]{64})$/i)?.[1];
assert(invitationToken && Date.parse(invite.body.expiresAt) - Date.now() > 47 * 60 * 60 * 1000, 'Host invitation was not a time-limited one-use link');
const registrationOptions = await post('/api/host/passkeys/register/options', { token: invitationToken });
assert(registrationOptions.response.ok && registrationOptions.body.challengeId && registrationOptions.body.options?.rp?.id === 'localhost', 'Invited host did not receive exact localhost passkey registration options');
assert(registrationOptions.body.options.authenticatorSelection?.residentKey === 'required'
  && registrationOptions.body.options.authenticatorSelection?.userVerification === 'required', 'Host setup did not require a discoverable passkey with user verification');
const crossOriginRegistrationOptions = await post('/api/host/passkeys/register/options', { token: invitationToken }, 'https://attacker.example');
assert(crossOriginRegistrationOptions.response.status === 403, 'Cross-origin passkey registration options were accepted');
const invalidRegistrationResponse = await post('/api/host/passkeys/register/verify', {
  token: invitationToken, challengeId: registrationOptions.body.challengeId,
  response: { id: 'invalid', type: 'public-key', response: {} },
});
assert(invalidRegistrationResponse.response.status === 400, 'Invalid WebAuthn registration response was accepted');
const replayedRegistrationResponse = await post('/api/host/passkeys/register/verify', {
  token: invitationToken, challengeId: registrationOptions.body.challengeId,
  response: { id: 'invalid', type: 'public-key', response: {} },
});
assert(replayedRegistrationResponse.response.status === 400, 'Passkey registration challenge was reusable');
const anonymousPasskeys = await json('/api/host/passkeys');
const anonymousHostListing = await json('/api/host/listing');
const anonymousHostInquiries = await json('/api/host/inquiries');
assert(anonymousPasskeys.response.status === 401 && anonymousHostListing.response.status === 401 && anonymousHostInquiries.response.status === 401,
  'Host credentials, listing or inquiries were available without an authenticated host session');
const authenticationOptions = await post('/api/host/passkeys/login/options', {});
assert(authenticationOptions.response.ok && authenticationOptions.body.challengeId && authenticationOptions.body.options?.rpId === 'localhost'
  && authenticationOptions.body.options?.userVerification === 'required' && authenticationOptions.body.options?.allowCredentials?.length === 0,
  'Discoverable passkey sign-in did not return a generic, user-verified challenge');
const invalidAuthentication = await post('/api/host/passkeys/login/verify', {
  challengeId: authenticationOptions.body.challengeId,
  response: { id: 'A'.repeat(32), type: 'public-key', response: { userHandle: null } },
});
assert(invalidAuthentication.response.status === 401, 'Invalid WebAuthn sign-in response was accepted');
const concurrentLoginOptions = await Promise.all(Array.from({ length: 25 }, () => post('/api/host/passkeys/login/options', {})));
assert(concurrentLoginOptions.some(result => result.response.status === 429), 'Parallel passkey sign-in option requests bypassed the atomic IP rate limit');

const profileUrl = `${base}/#partner-${submission.body.reference}`;
const claim = await post('/api/partner-submissions', {
  ...business, requestType: 'claim_profile', businessName: 'Preview Updated Property', businessSpecialty: 'property_manager',
  claimProfileUrl: profileUrl, contactEmail: 'preview.claim@example.com',
  businessDescription: 'A verified synthetic claim request used to test updating an existing Luxentia profile in place.',
  listingTitle: 'Updated Garden Villa', listingSubcategory: 'home',
  listingDetail: 'A refreshed property summary with a quiet courtyard and coastal views for visitors.',
  listingDescription: 'Updated synthetic property details after the profile claim has been reviewed and approved.',
});
assert(claim.response.status === 201 && claim.body.status === 'pending_review', `Claim did not enter review (${claim.response.status}: ${claim.body.error || 'no validation detail'})`);
const claimApproved = await reviewPartner(claim.body.reference, 'approve', 'Synthetic claim verified; update existing profile.');
assert(claimApproved.response.ok && claimApproved.body.updatedProfileId === submission.body.reference, 'Verified claim was not applied to the existing profile');
const afterClaim = await json('/api/partners');
const updatedProfile = afterClaim.body.profiles.find(item => item.id === submission.body.reference);
assert(updatedProfile?.business_name === 'Preview Updated Property' && updatedProfile.business_specialty === 'property_manager', 'Claim approval did not update the existing profile details');
assert(!afterClaim.body.profiles.some(item => item.id === claim.body.reference), 'Approved claim created a duplicate public profile');
const updatedListing = (await json('/api/listings')).body.listings.find(item => item.id === submission.body.reference);
assert(updatedListing?.listing_title === 'Updated Garden Villa' && updatedListing.listing_subcategory === 'home', 'Verified claim did not update the existing first listing');
const listingInquiryKey = crypto.randomUUID();
const listingInquiryPayload = {
  name: 'Preview Listing Guest', email: 'preview.listing.guest@example.com', timing: 'Next 3 months',
  notes: 'Synthetic local inquiry for an approved listing, used to verify tenant routing and retry safety.',
  consent: true, submissionKey: listingInquiryKey,
};
const listingInquiry = await post(`/api/listings/${submission.body.reference}/inquiries`, listingInquiryPayload);
assert(listingInquiry.response.status === 201 && listingInquiry.body.reference && listingInquiry.body.businessName === 'Preview Updated Property',
  'Approved listing inquiry was not durably accepted for its business');
const listingInquiryRetry = await post(`/api/listings/${submission.body.reference}/inquiries`, listingInquiryPayload);
assert(listingInquiryRetry.response.status === 200 && listingInquiryRetry.body.duplicate
  && listingInquiryRetry.body.reference === listingInquiry.body.reference && listingInquiryRetry.body.businessName === 'Preview Updated Property',
  'Listing inquiry retry did not return the original business-bound reference');
const changedListingRetry = await post(`/api/listings/${submission.body.reference}/inquiries`, {
  ...listingInquiryPayload, notes: 'Changed listing inquiry details must not replace the original submission.',
});
assert(changedListingRetry.response.status === 409, 'A listing inquiry key was accepted with changed content');
const listingQueue = await json('/api/admin/review-queue?partnerStatus=all', { headers: auth });
const routedListingInquiries = listingQueue.body.inquiries.filter(item => item.id === listingInquiry.body.reference);
assert(routedListingInquiries.length === 1 && routedListingInquiries[0].partner_id === submission.body.reference
  && routedListingInquiries[0].partner_business_name === 'Preview Updated Property',
  'Listing inquiry was not stored exactly once with its correct business routing');

const rejectedClaim = await post('/api/partner-submissions', {
  ...business, requestType: 'claim_profile', businessName: 'Preview Rejected Claim', claimProfileUrl: profileUrl,
  contactEmail: 'preview.claim.rejected@example.com', listingTitle: '', listingSubcategory: '', listingDestination: '', listingDetail: '', listingDescription: '',
});
assert(rejectedClaim.response.status === 201, 'Second profile claim for the rejection test did not enter review');
const rejected = await reviewPartner(rejectedClaim.body.reference, 'reject', 'Synthetic rejection test.');
assert(rejected.response.ok && rejected.body.status === 'rejected', 'Moderator could not reject a claim request');
const finalProfiles = await json('/api/partners');
assert(finalProfiles.body.profiles.find(item => item.id === submission.body.reference)?.business_name === 'Preview Updated Property', 'Rejected claim changed the public profile');
assert(!finalProfiles.body.profiles.some(item => item.id === rejectedClaim.body.reference), 'Rejected claim request appeared publicly');
const finalQueue = await json('/api/admin/review-queue?partnerStatus=all', { headers: auth });
assert(finalQueue.body.legacyApplications.some(item => item.id === 'legacy-business-fixture-0001' && item.application_status === 'in_review'), 'Legacy fixture status changed after partner moderation');

const anonymousInquiryDelete = await json(`/api/admin/inquiries/${inquiry.body.reference}`, {
  method: 'DELETE', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ confirm: true }),
});
assert(anonymousInquiryDelete.response.status === 401, 'Inquiry deletion was available without the review key');
const missingDeleteConfirmation = await deleteRecord(`/api/admin/inquiries/${inquiry.body.reference}`, false);
assert(missingDeleteConfirmation.response.status === 400, 'Record deletion proceeded without explicit confirmation');
const inquiryDelete = await deleteRecord(`/api/admin/inquiries/${inquiry.body.reference}`);
assert(inquiryDelete.response.ok && inquiryDelete.body.deletedRecords === 1, 'Authorized inquiry deletion failed');
const listingInquiryDelete = await deleteRecord(`/api/admin/inquiries/${listingInquiry.body.reference}`);
assert(listingInquiryDelete.response.ok && listingInquiryDelete.body.deletedRecords === 1, 'Authorized listing inquiry deletion failed');

const rejectedClaimDelete = await deleteRecord(`/api/admin/partner-submissions/${rejectedClaim.body.reference}`);
assert(rejectedClaimDelete.response.ok && rejectedClaimDelete.body.deletedRecords === 1, 'Authorized claim-request deletion failed');
for (const reference of segmentRefs) {
  const deleted = await deleteRecord(`/api/admin/partner-submissions/${reference}`);
  assert(deleted.response.ok, 'Authorized pending business application deletion failed');
}
const legacyBusinessDelete = await deleteRecord(`/api/admin/legacy-applications/${legacyListing.body.requestId}`);
assert(legacyBusinessDelete.response.ok && legacyBusinessDelete.body.deletedRecords === 1, 'Explicit deletion of a newly created legacy-contract application failed');
const legacyTripDelete = await deleteRecord(`/api/admin/legacy-trip-requests/${legacyTrip.body.requestId}`);
assert(legacyTripDelete.response.ok && legacyTripDelete.body.deletedRecords === 1, 'Explicit deletion of a legacy traveler request failed');
const profileDelete = await deleteRecord(`/api/admin/partner-submissions/${submission.body.reference}`);
assert(profileDelete.response.ok && profileDelete.body.publicProfileRemoved === true && profileDelete.body.deletedRecords >= 2, 'Approved profile deletion did not remove its linked claim history');
const afterDeleteProfiles = await json('/api/partners');
const afterDeleteListings = await json('/api/listings');
assert(!afterDeleteProfiles.body.profiles.some(item => item.id === submission.body.reference), 'Explicitly deleted profile remained public');
assert(!afterDeleteListings.body.listings.some(item => item.id === submission.body.reference), 'Explicitly deleted profile listing remained public');
const afterDeleteQueue = await json('/api/admin/review-queue?partnerStatus=all', { headers: auth });
assert(!afterDeleteQueue.body.inquiries.some(item => item.id === inquiry.body.reference), 'Deleted inquiry remained in the private review queue');
assert(!afterDeleteQueue.body.inquiries.some(item => item.id === listingInquiry.body.reference), 'Deleted listing inquiry remained in the private review queue');
assert(!afterDeleteQueue.body.submissions.some(item => [submission.body.reference, claim.body.reference, rejectedClaim.body.reference, ...segmentRefs].includes(item.id)), 'Deleted business/profile/claim data remained in the review queue');
assert(afterDeleteQueue.body.legacyApplications.some(item => item.id === 'legacy-business-fixture-0001' && item.application_status === 'in_review'), 'Explicit cleanup of synthetic records changed the preserved legacy fixture');

console.log('PASS: traveler journey; private review/auth; invitation-gated passkey challenge validation; password endpoints disabled; generic discoverable sign-in; atomic rate limiting; anonymous host-route denial; legacy compatibility; explicit authorized export/delete workflow; synthetic cleanup; original fixture preservation; partner review; and PII redaction.');
console.log('API-created synthetic rows were removed through the protected delete routes; only the local legacy compatibility fixture remains for the browser test.');
