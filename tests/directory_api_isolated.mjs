const base = (process.env.BASE_URL || 'http://127.0.0.1:8788').replace(/\/+$/, '');
const token = process.env.LUXENTIA_REVIEW_TOKEN || '';
const parsedBase = new URL(base);
if (!['127.0.0.1', 'localhost'].includes(parsedBase.hostname)) throw new Error('Directory tests are restricted to a local Worker; do not use production or a hosted preview.');
if (process.env.DIRECTORY_TEST_D1_ISOLATED !== 'yes') throw new Error('Refusing write tests without DIRECTORY_TEST_D1_ISOLATED=yes; start the Worker with its own --persist-to directory first.');
if (token.length < 32) throw new Error('A local review key is required in LUXENTIA_REVIEW_TOKEN.');
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const json = async (path, init = {}) => {
  const response = await fetch(`${base}${path}`, init);
  let body = {};
  try { body = await response.json(); } catch {}
  return { response, body };
};
const auth = { authorization: `Bearer ${token}` };
const post = (path, body, extra = {}) => json(path, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...extra }, body: JSON.stringify(body),
});
const patch = (path, body, extra = {}) => json(path, {
  method: 'PATCH', headers: { 'content-type': 'application/json', origin: base, ...extra }, body: JSON.stringify(body),
});

const health = await json('/api/health');
assert(health.response.ok && health.body.database === 'connected', 'Health check failed against the isolated D1 database.');

const destinations = await json('/api/directory/destinations');
assert(destinations.response.ok && destinations.body.destinations.length === 3, 'The directory should contain exactly three seeded destinations.');
assert(destinations.body.destinations.every(item => item.isPlaceholder && item.listingCount >= 6), 'Each destination should be labeled as a sample and contain the six seed listings.');
for (const slug of ['amalfi-coast', 'maldives', 'ubud']) {
  const page = await json(`/api/directory/destinations/${slug}`);
  const seedListings = (page.body.listings || []).filter(item => item.id.startsWith('sample-listing-'));
  assert(page.response.ok && page.body.destination.slug === slug && seedListings.length === 6, `Destination page data or six seed listings did not load for ${slug}.`);
}
const stays = await json('/api/directory/listings?type=stay&destination=amalfi-coast');
const seededStays = (stays.body.listings || []).filter(item => item.id.startsWith('sample-listing-amalfi-'));
assert(stays.response.ok && seededStays.length === 2 && seededStays.every(item => item.type === 'stay'), 'Stay/type/destination filtering failed for the seed inventory.');
const experience = await json('/api/directory/listings?type=not-a-type');
assert(experience.response.status === 400, 'An unsupported public listing type was accepted.');
const sampleSlug = 'amalfi-sample-cliffside-stay';
const sample = await json(`/api/directory/listings/${sampleSlug}`);
assert(sample.response.ok && sample.body.listing.isPlaceholder === true && sample.body.listing.isVerified === false, 'Sample detail was not visibly marked as fictional and unverified.');
assert(sample.body.listing.mapPrecision === 'destination' && sample.body.listing.latitude === 40.6281, 'Sample map must use a destination centroid and identify its precision.');
assert(sample.body.listing.media[0]?.isPlaceholder === true && sample.body.listing.media[0]?.url === '/directory-placeholder.svg', 'Sample gallery image was not explicitly marked as a placeholder.');
assert(sample.body.listing.tags.length > 0 && sample.body.listing.moods.length > 0, 'Sample tags and moods are missing.');
assert(!Object.hasOwn(sample.body.listing, 'rating') && !Object.hasOwn(sample.body.listing, 'reviews'), 'Placeholder output must not fabricate reviews or ratings.');
for (const path of ['/destinations', '/stays', '/experiences', '/contact']) {
  const collection = await fetch(`${base}${path}`, { redirect: 'manual' });
  assert(collection.status === 200 && (collection.headers.get('content-type') || '').includes('text/html'), `Existing page route ${path} stopped resolving.`);
}
const detailPages = [
  ['/destinations/amalfi-coast', 'data-detail-kind="destination"'],
  ['/destinations/ubud', 'data-detail-kind="destination"'],
  ['/destinations/ubud/?source=smoke', 'data-detail-kind="destination"'],
  ['/stays/amalfi-sample-cliffside-stay', 'data-detail-kind="listing"'],
  ['/experiences/maldives-sample-manta-watch', 'data-detail-kind="listing"'],
];
for (const [path, marker] of detailPages) {
  const response = await fetch(`${base}${path}`, { redirect: 'manual' });
  const html = await response.text();
  assert(response.status === 200 && (response.headers.get('content-type') || '').includes('text/html') && html.includes(marker), `Clean detail route ${path} did not return its template directly.`);
  assert(html.includes('<meta name="robots" content="noindex, follow">'), `Fictional placeholder detail ${path} should be noindex in the initial HTML.`);
  const canonicalPath = path.split('?')[0].replace(/\/$/, '');
  const canonicalUrl = `https://luxentia.getluxentia.workers.dev${canonicalPath}`;
  assert(html.includes(`<link rel="canonical" href="${canonicalUrl}">`), `Clean detail route ${path} did not provide its canonical URL in the raw HTML.`);
  assert(html.includes(`<meta property="og:url" content="${canonicalUrl}">`), `Clean detail route ${path} did not provide its Open Graph URL in the raw HTML.`);
}
const missingDetailPage = await fetch(`${base}/stays/luxentia-test-page-that-does-not-exist`, { redirect: 'manual' });
assert(missingDetailPage.status === 404, 'An unknown clean detail URL should return a branded 404 status.');
assert((await missingDetailPage.text()).includes('This path wandered off.'), 'Unknown clean detail URLs should show the branded 404 page.');
const missingDraft = await json('/api/directory/listings/partner-nonexistent');
assert(missingDraft.response.status === 404, 'A missing or unpublished listing was exposed through the public detail API.');

const unauthenticated = await json('/api/admin/directory/listings?status=all');
assert(unauthenticated.response.status === 401, 'Directory administration was available without the shared reviewer key.');
const crossOriginWrite = await post('/api/admin/directory/listings', {
  title: 'Blocked cross-origin listing', slug: 'blocked-cross-origin-listing', type: 'stay', description: 'This request must not be allowed to write from another origin.',
}, { ...auth, origin: 'https://attacker.example' });
assert(crossOriginWrite.response.status === 403, 'A cross-origin admin write was accepted.');
const legacyDestinations = await json('/api/destinations');
assert(legacyDestinations.response.ok && legacyDestinations.body.destinations.length >= 8, 'The legacy destination endpoint was unexpectedly changed.');
const planVisitorId = crypto.randomUUID();
const notebookSecret = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
const noDatePlan = await post('/api/plans', { visitorId: planVisitorId, notebookSecret, destination: 'Amalfi Coast', style: 'Listing idea', date: '' });
assert(noDatePlan.response.status === 201 && noDatePlan.body.plan?.travel_date === null, 'A no-date Save-to-trip request was not saved as a trip note.');
const invalidDatePlan = await post('/api/plans', { visitorId: crypto.randomUUID(), notebookSecret: crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', ''), destination: 'Amalfi Coast', style: 'Invalid date test', date: 'not-a-date' });
assert(invalidDatePlan.response.status === 400, 'A malformed optional travel date was accepted.');
const adminHtml = await fetch(`${base}/admin-directory`);
assert(adminHtml.ok && (await adminHtml.text()).includes('shared reviewer key'), 'The separate admin shell is not served.');
const adminJs = await fetch(`${base}/admin-directory.js`);
assert(adminJs.ok, 'The protected admin interface script is missing.');

const stamp = Date.now();
const businessName = `Synthetic Directory Partner ${stamp}`;
const application = {
  requestType: 'new_business', businessName, businessCategory: 'real_estate', businessSpecialty: 'agency', businessCountry: 'Italy',
  destination: 'Amalfi Coast', businessWebsite: 'https://example.com/', claimProfileUrl: '', contactName: 'Isolation Test',
  contactRole: 'Owner', contactEmail: `directory.${stamp}@example.com`, contactPhone: '',
  businessDescription: 'Synthetic profile used only in the isolated directory API test database.',
  listingTitle: 'Synthetic Villa Draft', listingSubcategory: 'villa', listingDestination: 'Amalfi Coast',
  listingDetail: 'Synthetic local listing details for a safe draft workflow test.',
  listingDescription: 'Synthetic listing content used only to verify draft publication controls in the isolated database.',
  websiteHoneypot: '', consent: true,
};
const createdApplication = await post('/api/partner-submissions', application);
assert(createdApplication.response.status === 201 && createdApplication.body.reference, 'Partner submission intake failed.');
const submissionId = createdApplication.body.reference;
const approved = await post(`/api/admin/partner-submissions/${submissionId}/review`, {
  decision: 'approve', reviewerNote: 'Synthetic local approval test; no real business.',
}, auth);
assert(approved.response.ok && approved.body.status === 'approved' && approved.body.listingStatus === 'draft' && approved.body.listingId, 'Approval did not create a draft directory listing.');
const draftAdmin = await json('/api/admin/directory/listings?status=draft', { headers: auth });
const draft = draftAdmin.body.listings?.find(item => item.partnerSubmissionId === submissionId);
assert(draft && draft.title === 'Synthetic Villa Draft' && draft.status === 'draft', 'The approved application was not represented as an editable draft.');
const draftPublic = await json(`/api/directory/listings/${draft.slug}`);
assert(draftPublic.response.status === 404, 'The new partner listing was public before an explicit publish action.');
const oldPublicAdapter = await json('/api/listings');
assert(oldPublicAdapter.response.ok && !(oldPublicAdapter.body.listings || []).some(item => item.id === submissionId), 'The legacy public listing adapter exposed an un-published partner draft.');
const draftProfileAdapter = await json('/api/partners');
assert(draftProfileAdapter.response.ok && !(draftProfileAdapter.body.profiles || []).some(item => item.id === submissionId), 'The legacy public profile adapter exposed an approved-but-draft partner.');

const publishBody = {
  title: draft.title, slug: `synthetic-villa-${stamp}`, type: 'stay', summary: 'Synthetic test listing — fictional and not an offer.',
  description: 'Synthetic test listing description with more than forty characters; this is not a real property or offer.',
  destinationId: 'destination-amalfi-coast', locationName: 'General destination only — synthetic test; no real property pin.',
  latitude: null, longitude: null, hostStory: '', status: 'published', businessId: draft.businessId,
  business: { name: businessName, category: 'real_estate', specialty: 'agency', country: 'Italy', website: 'https://example.com/', description: 'Synthetic profile used only in the isolated directory API test database.' },
  media: [{ url: '/directory-placeholder.svg', altText: 'Test placeholder illustration only; not a real listing photograph.', isPlaceholder: true }],
  tags: ['test-tag', { slug: 'coast', label: 'Coast' }], moods: ['curious'], isPlaceholder: true, isVerified: false, verificationNote: '',
};
const published = await patch(`/api/admin/directory/listings/${draft.id}`, publishBody, auth);
assert(published.response.ok && published.body.listing.status === 'published', `Admin publish failed: ${published.body.error || published.response.status}`);
const publicListing = await json(`/api/directory/listings/${publishBody.slug}`);
assert(publicListing.response.ok && publicListing.body.listing.isPlaceholder && !publicListing.body.listing.isVerified, 'Published synthetic data lost its placeholder/unverified labels.');
assert(publicListing.body.listing.media[0]?.isPlaceholder && publicListing.body.listing.tags.some(tag => tag.slug === 'test-tag') && publicListing.body.listing.moods.some(mood => mood.slug === 'curious'), 'Listing media, tags, or moods were not saved.');
assert(!Object.hasOwn(publicListing.body.listing.business || {}, 'contactEmail'), 'Private partner contact details leaked into a public listing.');
const publishedOldAdapter = await json('/api/listings');
assert(publishedOldAdapter.response.ok && !publishedOldAdapter.body.listings.some(item => item.id === submissionId), 'The legacy listing adapter exposed a published placeholder as a real partner listing.');
const publishedProfileAdapter = await json('/api/partners');
assert(publishedProfileAdapter.response.ok && !publishedProfileAdapter.body.profiles.some(item => item.id === submissionId), 'The legacy profile adapter exposed a partner whose only published listing is a placeholder.');
const claim = await post('/api/partner-submissions', {
  ...application, requestType: 'claim_profile', businessName: `Updated ${businessName}`, businessSpecialty: 'property_manager',
  claimProfileUrl: `${base}/#partner-${submissionId}`, contactEmail: `claim.${stamp}@example.com`,
  businessDescription: 'Synthetic verified-claim update for the isolated directory test only.',
  listingTitle: 'Updated synthetic villa', listingSubcategory: 'home', listingDetail: 'Synthetic updated home details.',
  listingDescription: 'Updated synthetic listing content for testing claim synchronization and publication-state preservation.',
});
assert(claim.response.status === 201 && claim.body.status === 'pending_review', 'Synthetic claim did not enter the private review queue.');
const claimReview = await post(`/api/admin/partner-submissions/${claim.body.reference}/review`, {
  decision: 'approve', reviewerNote: 'Synthetic local claim test; no verification of a real business.',
}, auth);
assert(claimReview.response.ok && claimReview.body.updatedProfileId === submissionId && claimReview.body.listingStatus === 'published', 'Claim approval did not preserve the linked listing publication state.');
const updatedClaimListing = await json(`/api/directory/listings/${publishBody.slug}`);
assert(updatedClaimListing.response.ok && updatedClaimListing.body.listing.title === 'Updated synthetic villa'
  && updatedClaimListing.body.listing.isPlaceholder && !updatedClaimListing.body.listing.isVerified,
  'Claim synchronization changed the placeholder verification state or failed to update the listing.');

const precisePlaceholder = await patch(`/api/admin/directory/listings/${draft.id}`, { latitude: 40.6, longitude: 14.5 }, auth);
assert(precisePlaceholder.response.status === 400, 'A fictional placeholder listing accepted precise listing coordinates.');
const externalPlaceholderImage = await patch(`/api/admin/directory/listings/${draft.id}`, {
  media: [{ url: 'https://example.com/placeholder.jpg', altText: 'Placeholder illustration only.', isPlaceholder: true }],
}, auth);
assert(externalPlaceholderImage.response.status === 400, 'Placeholder media accepted a non-local image URL.');
const realImageOnPlaceholder = await patch(`/api/admin/directory/listings/${draft.id}`, {
  media: [{ url: 'https://example.com/real.jpg', altText: 'Synthetic licensed photo.', attribution: 'Synthetic source', licenseUrl: 'https://example.com/license', isPlaceholder: false }],
}, auth);
assert(realImageOnPlaceholder.response.status === 400, 'A fictional placeholder listing accepted non-placeholder imagery.');

const coordinateDraft = await post('/api/admin/directory/listings', {
  title: 'Coordinate reset synthetic test', slug: `coordinate-reset-${stamp}`, type: 'experience', status: 'draft',
  description: 'Synthetic listing used to verify that admins can clear an existing precise map pin.', destinationId: 'destination-ubud',
  business: { name: `Coordinate reset host ${stamp}`, category: 'tourism_company', specialty: 'tour_operator', country: 'Indonesia', website: '', description: 'Synthetic test host, not a real tourism business.' },
}, auth);
assert(coordinateDraft.response.status === 201, 'Could not create the synthetic coordinate reset draft.');
const withPin = await patch(`/api/admin/directory/listings/${coordinateDraft.body.listing.id}`, { latitude: -8.51, longitude: 115.26 }, auth);
assert(withPin.response.ok && withPin.body.listing.mapPrecision === 'listing', 'A non-placeholder listing could not save a precise map pin.');
const withoutPin = await patch(`/api/admin/directory/listings/${coordinateDraft.body.listing.id}`, { latitude: null, longitude: null }, auth);
assert(withoutPin.response.ok && withoutPin.body.listing.mapPrecision === 'destination'
  && withoutPin.body.listing.latitude === -8.5069, 'Explicit null coordinates did not clear the precise pin and fall back to the destination centroid.');

const realMediaMissingLicense = await post('/api/admin/directory/listings', {
  title: 'Rights check draft', slug: `rights-check-${stamp}`, type: 'experience', status: 'draft',
  description: 'This is a long enough draft description to verify the image rights validation path.', destinationId: 'destination-ubud',
  media: [{ url: 'https://example.com/image.jpg', altText: 'Test image without attribution' }],
}, auth);
assert(realMediaMissingLicense.response.status === 400, 'A real image reference without attribution/license was accepted.');
const missingBusinessPublish = await post('/api/admin/directory/listings', {
  title: 'Missing business publish test', slug: `missing-business-${stamp}`, type: 'experience', status: 'published',
  description: 'This is a long enough description to test that a published listing needs a linked business.', destinationId: 'destination-ubud',
}, auth);
assert(missingBusinessPublish.response.status === 400, 'A published listing without a linked business was accepted.');
const verifyPlaceholder = await patch(`/api/admin/directory/listings/${draft.id}`, { ...publishBody, status: 'draft', isVerified: true, verificationNote: 'Synthetic test reason, not a verification.' }, auth);
assert(verifyPlaceholder.response.status === 400, 'A fictional placeholder listing could be marked verified.');

console.log('Directory API isolated tests passed: migration-backed destinations/listings, placeholder safety, draft gating, partner approval, admin authorization/CSRF, media attribution, and legacy compatibility.');
