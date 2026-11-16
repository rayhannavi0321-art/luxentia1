import { publicReviewSummary } from './review-api.js';
import { hasFeaturedEntitlement } from './business-plan.js';
const LISTING_TYPES = new Set(['stay', 'experience', 'dining', 'tour']);
const LISTING_STATUSES = new Set(['draft', 'published', 'archived']);
const BUSINESS_CATEGORIES = new Set(['real_estate', 'tourism_company', 'small_business']);
const PLACEHOLDER_NOTICE = 'Fictional placeholder only — not a real listing, place, offer, host, image, rating, review, or verified business.';
export const PUBLIC_LISTING_ELIGIBILITY = `(l.is_placeholder = 1 OR (b.status = 'approved' AND b.is_placeholder = 0
  AND (l.partner_submission_id IS NULL OR EXISTS (SELECT 1 FROM partner_submissions p
    WHERE p.id = l.partner_submission_id AND p.status = 'approved' AND p.request_type = 'new_business'))
  AND (b.partner_submission_id IS NULL OR EXISTS (SELECT 1 FROM partner_submissions bp
    WHERE bp.id = b.partner_submission_id AND bp.status = 'approved' AND bp.request_type = 'new_business'))
  AND (l.partner_submission_id IS NULL OR b.partner_submission_id IS NULL OR l.partner_submission_id = b.partner_submission_id)))`;

function slugify(value) {
  return String(value || '').normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90);
}
function validSlug(value) { return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 100; }
function idText(value, max = 100) { return typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value) && value.length <= max ? value : ''; }
function bool(value) { return value === true || value === 1; }
function nullableCoord(value, min, max) {
  if (value === undefined || value === null || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : undefined;
}
function mediaUrl(value, safeHttpUrl) {
  const candidate = typeof value === 'string' ? value.trim() : '';
  if (!candidate || candidate.length > 1000) return null;
  if (candidate.startsWith('/') && !candidate.startsWith('//') && !candidate.includes('\\')) return candidate;
  return safeHttpUrl(candidate, 1000) || null;
}
function publicDestination(row, listingCount = 0) {
  if (!row) return null;
  return {
    id: row.id, slug: row.slug, name: row.name, region: row.region, country: row.country,
    description: row.description, latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
    isPlaceholder: bool(row.is_placeholder), listingCount: Number(listingCount || 0),
  };
}
function publicMedia(row) {
  return { id: row.id, url: row.url, altText: row.alt_text, attribution: row.attribution,
    licenseUrl: row.license_url, isPlaceholder: bool(row.is_placeholder), sortOrder: Number(row.sort_order || 0) };
}
function publicTag(row) { return { id: row.id, slug: row.slug, label: row.label }; }
function publicMood(row) { return { id: row.id, slug: row.slug, label: row.label }; }
function publicBusiness(row) {
  if (!row?.business_id) return null;
  return { id: row.business_id, name: row.business_name, website: row.business_website || '', description: row.business_description || '' };
}
function safeHostPhoto(value) {
  if (typeof value !== 'string' || !value || value.length > 1000) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
function publicListing(row, { media = [], tags = [], moods = [], detail = false, reviewSummary = null, responseMetric = null,
  env, request } = {}) {
  const placeholder = bool(row.is_placeholder);
  const featured = !placeholder && hasFeaturedEntitlement(row, env, request);
  const destination = row.destination_id ? {
    id: row.destination_id, slug: row.destination_slug, name: row.destination_name,
    region: row.destination_region || '', country: row.destination_country || '',
    latitude: row.destination_latitude === null ? null : Number(row.destination_latitude),
    longitude: row.destination_longitude === null ? null : Number(row.destination_longitude),
  } : null;
  const result = {
    id: row.id, slug: row.slug, title: row.title, type: row.type, summary: row.summary,
    description: row.description, destination, locationName: row.location_name,
    business: publicBusiness(row), media: media.map(publicMedia), tags: tags.map(publicTag), moods: moods.map(publicMood),
    featuredProfile: featured,
    isPlaceholder: placeholder, placeholderNotice: placeholder ? PLACEHOLDER_NOTICE : '',
    isVerified: bool(row.is_verified), verifiedAt: row.verified_at || null, status: row.status,
  };
  if (detail) {
    const precise = row.latitude !== null && row.latitude !== undefined && row.longitude !== null && row.longitude !== undefined;
    result.hostStory = row.host_story || '';
    result.localTip = row.local_tip || '';
    result.featuredStory = featured ? row.featured_story || '' : '';
    result.featuredVideoUrl = featured ? row.featured_video_url || '' : '';
    result.reviewSummary = placeholder ? null : reviewSummary;
    const hostPhotoUrl = safeHostPhoto(row.host_photo_url);
    result.hostProfile = !placeholder && row.partner_submission_id && row.host_person_name && row.host_story && hostPhotoUrl
      ? { personName: row.host_person_name, photoUrl: hostPhotoUrl, story: row.host_story,
          responseTimeLabel: responseMetric?.label || null, responseTimeSampleSize: Number(responseMetric?.sampleSize || 0),
          responseTimeWindowDays: 90 }
      : null;
    result.mapPrecision = precise ? 'listing' : 'destination';
    result.latitude = precise ? Number(row.latitude) : destination?.latitude ?? null;
    result.longitude = precise ? Number(row.longitude) : destination?.longitude ?? null;
  }
  return result;
}
function listingSelect(where) {
  return `SELECT l.id, l.partner_submission_id, l.business_id, l.destination_id, l.slug, l.title, l.type, l.summary, l.description,
      l.location_name, l.latitude, l.longitude, l.host_story, l.host_person_name, l.host_photo_url, l.local_tip, l.featured_story, l.featured_video_url,
      ps.plan_tier, ps.subscription_status, ps.billing_mode, l.status, l.is_placeholder, l.is_verified, l.verified_at, l.verification_note,
      d.slug AS destination_slug, d.name AS destination_name, d.region AS destination_region, d.country AS destination_country,
      d.latitude AS destination_latitude, d.longitude AS destination_longitude, d.is_placeholder AS destination_is_placeholder,
      b.name AS business_name, b.website AS business_website, b.description AS business_description, b.category AS business_category,
      b.specialty AS business_specialty, b.country AS business_country, b.status AS business_status
    FROM listings l LEFT JOIN destinations d ON d.id = l.destination_id LEFT JOIN businesses b ON b.id = l.business_id
      LEFT JOIN business_plan_subscriptions ps ON ps.partner_id = l.partner_submission_id ${where}`;
}
async function hostResponseMetric(env, row) {
  if (!row.partner_submission_id || bool(row.is_placeholder)) return { label: null, sampleSize: 0 };
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const { results } = await env.DB.prepare(`SELECT (julianday(host_response_at) - julianday(created_at)) * 24 AS hours,
      created_at
    FROM inquiries WHERE partner_id = ? AND host_response_at IS NOT NULL AND host_response_at >= created_at
      AND created_at >= ? ORDER BY created_at DESC LIMIT 200`).bind(row.partner_submission_id, cutoff).all();
  const hours = (results || []).map(item => Number(item.hours)).filter(value => Number.isFinite(value) && value >= 0)
    .sort((first, second) => first - second);
  if (hours.length < 3) return { label: null, sampleSize: hours.length };
  const middle = Math.floor(hours.length / 2);
  const median = hours.length % 2 ? hours[middle] : (hours[middle - 1] + hours[middle]) / 2;
  const duration = median < 1 ? 'under 1 hour' : median < 24 ? `about ${Math.max(1, Math.round(median))} hours` : `about ${(median / 24).toFixed(1)} days`;
  return { label: `Median time to host-marked contact: ${duration}, based on ${hours.length} recent inquiries with a host-recorded contacted status.`, sampleSize: hours.length };
}
async function listingRelations(env, listingId, hostMediaLimit = 3) {
  const [media, tags, moods] = await Promise.all([
    env.DB.prepare(`SELECT id, url, alt_text, attribution, license_url, is_placeholder, sort_order FROM media
      WHERE listing_id = ? AND (submitted_by_host = 0 OR (submitted_by_host = 1 AND sort_order < ?)) ORDER BY sort_order, id`)
      .bind(listingId, hostMediaLimit).all(),
    env.DB.prepare('SELECT t.id, t.slug, t.label FROM tags t JOIN listing_tags lt ON lt.tag_id = t.id WHERE lt.listing_id = ? ORDER BY t.label').bind(listingId).all(),
    env.DB.prepare('SELECT m.id, m.slug, m.label FROM moods m JOIN listing_moods lm ON lm.mood_id = m.id WHERE lm.mood_id = m.id AND lm.listing_id = ? ORDER BY m.label').bind(listingId).all(),
  ]);
  return { media: media.results || [], tags: tags.results || [], moods: moods.results || [] };
}
async function getPublicListing(env, request, slug, detail = false) {
  const row = await env.DB.prepare(listingSelect(`WHERE l.slug = ? AND l.status = 'published' AND ${PUBLIC_LISTING_ELIGIBILITY}`)).bind(slug).first();
  if (!row) return null;
  const [relations, reviewSummary, responseMetric] = await Promise.all([
    listingRelations(env, row.id, hasFeaturedEntitlement(row, env, request) ? 6 : 3),
    detail ? publicReviewSummary(env, row.id) : null,
    detail ? hostResponseMetric(env, row) : null,
  ]);
  return publicListing(row, { ...relations, detail, reviewSummary, responseMetric, env, request });
}
async function getAdminListing(env, id, request) {
  const row = await env.DB.prepare(listingSelect('WHERE l.id = ?')).bind(id).first();
  if (!row) return null;
  const relations = await listingRelations(env, row.id, 10);
  return {
    ...publicListing(row, { ...relations, detail: true, env, request }), partnerSubmissionId: row.partner_submission_id || null,
    destinationId: row.destination_id || '', businessId: row.business_id || '', businessDetails: row.business_id ? {
      id: row.business_id, name: row.business_name, category: row.business_category, specialty: row.business_specialty,
      country: row.business_country, website: row.business_website, description: row.business_description,
    } : null,
    verificationNote: row.verification_note || '',
  };
}
async function destinationRows(env, query = '') {
  const all = await env.DB.prepare(`SELECT d.*,
      (SELECT COUNT(*) FROM listings l LEFT JOIN businesses b ON b.id = l.business_id
        WHERE l.destination_id = d.id AND l.status = 'published' AND ${PUBLIC_LISTING_ELIGIBILITY}) AS listing_count
    FROM destinations d ORDER BY d.name`).all();
  const q = query.toLocaleLowerCase();
  return (all.results || []).filter(row => !q || `${row.name} ${row.region} ${row.country} ${row.description}`.toLocaleLowerCase().includes(q));
}
async function resolveDestinationId(env, name) {
  const wanted = String(name || '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!wanted) return null;
  const { results } = await env.DB.prepare('SELECT id, name, slug FROM destinations').all();
  const match = (results || []).find(row => {
    const target = `${row.name} ${row.slug.replaceAll('-', ' ')}`.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return wanted === target || wanted.includes(row.name.toLocaleLowerCase()) || target.includes(wanted);
  });
  return match?.id || null;
}
function partnerListingType(submission) {
  if (['stay', 'home', 'villa'].includes(submission.listing_subcategory)) return 'stay';
  if (submission.listing_subcategory === 'dining' || submission.business_specialty === 'dining') return 'dining';
  if (['guided_tour', 'transport'].includes(submission.listing_subcategory)) return 'tour';
  if (submission.business_category === 'real_estate') return 'stay';
  return 'experience';
}
export async function buildPartnerDraftStatements(env, submission, now) {
  const businessId = `business-${submission.id}`;
  const listingId = `listing-${submission.id}`;
  const slug = `partner-${String(submission.id).replaceAll('-', '')}`.slice(0, 100);
  const listingTitle = submission.listing_title || submission.business_name;
  const listingDescription = submission.listing_description || submission.business_description || '';
  const listingDestination = submission.listing_destination || submission.destination || '';
  const destinationId = await resolveDestinationId(env, listingDestination);
  const businessStatement = env.DB.prepare(`INSERT INTO businesses
      (id, partner_submission_id, name, category, specialty, country, website, description, contact_name, contact_email, contact_phone, status, is_placeholder, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', 0, ?, ?)
    ON CONFLICT(partner_submission_id) DO UPDATE SET name = excluded.name, category = excluded.category, specialty = excluded.specialty,
      country = excluded.country, website = excluded.website, description = excluded.description, contact_name = excluded.contact_name,
      contact_email = excluded.contact_email, contact_phone = excluded.contact_phone, status = 'approved', updated_at = excluded.updated_at`)
    .bind(businessId, submission.id, submission.business_name, submission.business_category, submission.business_specialty || '',
      submission.business_country || '', submission.website || '', submission.business_description || '', submission.contact_name || '',
      submission.contact_email || '', submission.contact_phone || '', submission.created_at || now, now);
  const listingStatement = env.DB.prepare(`INSERT INTO listings
      (id, partner_submission_id, business_id, destination_id, slug, title, type, summary, description, location_name, host_story, status, is_placeholder, is_verified, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'draft', 0, 0, ?, ?)
    ON CONFLICT(partner_submission_id) DO UPDATE SET business_id = excluded.business_id,
      destination_id = COALESCE(excluded.destination_id, listings.destination_id), title = excluded.title, type = excluded.type,
      summary = excluded.summary, description = excluded.description, location_name = excluded.location_name,
      status = CASE WHEN listings.status = 'draft' THEN 'draft' ELSE listings.status END, updated_at = excluded.updated_at`)
    .bind(listingId, submission.id, businessId, destinationId, slug, listingTitle, partnerListingType(submission), listingDescription.slice(0, 240),
      listingDescription, listingDestination, submission.created_at || now, now);
  return { statements: [businessStatement, listingStatement], businessId, listingId, slug, status: 'draft' };
}
export async function syncClaimedPartner(env, submission, profileId, now) {
  const profile = await env.DB.prepare("SELECT * FROM partner_submissions WHERE id = ? AND request_type = 'new_business' AND status = 'approved'").bind(profileId).first();
  if (!profile) return null;
  const existingBusiness = await env.DB.prepare('SELECT id FROM businesses WHERE partner_submission_id = ?').bind(profileId).first();
  const data = { ...profile, ...submission, id: profileId, created_at: profile.created_at };
  if (!submission.listing_title) {
    for (const field of ['listing_title', 'listing_category', 'listing_subcategory', 'listing_destination', 'listing_detail', 'listing_description']) {
      data[field] = profile[field] || '';
    }
  }
  const { statements, businessId, listingId, slug } = await buildPartnerDraftStatements(env, data, now);
  if (existingBusiness) {
    // Preserve existing publication and verification state when a verified profile claim is approved.
    const listing = await env.DB.prepare('SELECT id, status, is_verified FROM listings WHERE partner_submission_id = ?').bind(profileId).first();
    const business = statements[0];
    const listingStatement = listing
      ? env.DB.prepare(`UPDATE listings SET title = ?, type = ?, summary = ?, description = ?, location_name = ?, updated_at = ? WHERE partner_submission_id = ?`)
        .bind(data.listing_title || data.business_name, partnerListingType(data), (data.listing_description || data.business_description || '').slice(0, 240),
          data.listing_description || data.business_description || '', data.listing_destination || data.destination || '', now, profileId)
      : statements[1];
    await env.DB.batch([business, listingStatement]);
    return { businessId: existingBusiness.id, listingId: listing?.id || listingId, slug, status: listing?.status || 'draft' };
  }
  await env.DB.batch(statements);
  return { businessId, listingId, slug, status: 'draft' };
}
function parseTags(values, text) {
  if (!Array.isArray(values) || values.length > 12) return null;
  const normalized = [];
  for (const value of values) {
    const label = text(typeof value === 'string' ? value : value?.label, 60);
    const supplied = typeof value === 'object' && value ? text(value.slug, 60) : '';
    const slug = slugify(supplied || label);
    if (!label || !validSlug(slug)) return null;
    if (!normalized.some(item => item.slug === slug)) normalized.push({ slug, label });
  }
  return normalized;
}
function parseMedia(values, deps) {
  if (!Array.isArray(values) || values.length > 10) return null;
  const output = [];
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const url = mediaUrl(value.url, deps.safeHttpUrl);
    const altText = deps.text(value.altText, 240);
    const attribution = deps.text(value.attribution, 240);
    const licenseUrl = value.licenseUrl ? deps.safeHttpUrl(value.licenseUrl, 500) : '';
    const isPlaceholder = value.isPlaceholder === true;
    if (!url || !altText || (!isPlaceholder && (!attribution || !licenseUrl))) return null;
    output.push({ url, altText, attribution, licenseUrl: licenseUrl || '', isPlaceholder, sortOrder: index });
  }
  return output;
}
function parseBusiness(value, text, safeHttpUrl) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const name = text(value.name, 120);
  const category = text(value.category, 40);
  const specialty = text(value.specialty, 60);
  const country = text(value.country, 100);
  const website = safeHttpUrl(value.website, 500);
  const description = text(value.description, 1800);
  if (name.length < 2 || !BUSINESS_CATEGORIES.has(category) || website === null) return null;
  return { name, category, specialty, country, website, description };
}
export function createDirectoryApi(deps) {
  const { json, text, readBody, sameOriginJsonRequest, safeHttpUrl, reviewAuthorization } = deps;

  async function requireAdmin(request, env) {
    const authorization = await reviewAuthorization(request, env);
    return authorization.ok ? null : json({ error: authorization.error }, authorization.status);
  }
  async function saveListing(request, env, routeId = '') {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the protected directory admin page to change listings.' }, 403);
    const authError = await requireAdmin(request, env);
    if (authError) return authError;
    let data;
    try { data = await readBody(request, 30000); } catch (error) { return json({ error: error.message }, 400); }
    const allowed = new Set(['title', 'slug', 'type', 'summary', 'description', 'destinationId', 'locationName', 'latitude', 'longitude', 'hostStory', 'localTip', 'status', 'businessId', 'business', 'media', 'tags', 'moods', 'isPlaceholder', 'isVerified', 'verificationNote']);
    if (Object.keys(data).some(key => !allowed.has(key))) return json({ error: 'This listing contains an unsupported field.' }, 400);
    const current = routeId ? await env.DB.prepare('SELECT * FROM listings WHERE id = ?').bind(routeId).first() : null;
    if (routeId && !current) return json({ error: 'This listing was not found.' }, 404);
    const title = text(data.title ?? current?.title, 160);
    const slug = slugify(text(data.slug ?? current?.slug ?? title, 100));
    const type = text(data.type ?? current?.type, 20);
    const summary = text(data.summary ?? current?.summary, 300);
    const description = text(data.description ?? current?.description, 4000);
    const destinationId = idText(data.destinationId ?? current?.destination_id, 100);
    const locationName = text(data.locationName ?? current?.location_name, 180);
    const latitude = nullableCoord(data.latitude === undefined ? current?.latitude : data.latitude, -90, 90);
    const longitude = nullableCoord(data.longitude === undefined ? current?.longitude : data.longitude, -180, 180);
    const hostStory = text(data.hostStory ?? current?.host_story, 3000);
    const localTip = text(data.localTip ?? current?.local_tip, 500);
    const status = text(data.status ?? current?.status ?? 'draft', 20);
    const isPlaceholder = data.isPlaceholder === undefined ? bool(current?.is_placeholder) : data.isPlaceholder === true;
    const verifiedRequest = data.isVerified === undefined ? bool(current?.is_verified) : data.isVerified === true;
    const verificationNote = text(data.verificationNote ?? current?.verification_note, 600);
    if (title.length < 3 || !validSlug(slug) || !LISTING_TYPES.has(type) || !LISTING_STATUSES.has(status)) return json({ error: 'Enter a title, URL-safe slug, supported listing type, and valid status.' }, 400);
    if (latitude === undefined || longitude === undefined || ((latitude === null) !== (longitude === null))) return json({ error: 'Enter both valid map coordinates, or leave both blank.' }, 400);
    if (isPlaceholder && latitude !== null) return json({ error: 'Fictional placeholder listings cannot use precise listing coordinates.' }, 400);
    if (destinationId && !await env.DB.prepare('SELECT id FROM destinations WHERE id = ?').bind(destinationId).first()) return json({ error: 'Choose a destination from the directory.' }, 400);
    if (status === 'published' && (!destinationId || description.length < 40)) return json({ error: 'To publish, choose a destination and add at least 40 characters of description.' }, 400);
    if (isPlaceholder && verifiedRequest) return json({ error: 'Fictional placeholder listings cannot be verified.' }, 400);
    if (verifiedRequest && verificationNote.length < 15) return json({ error: 'Add a reviewer note of at least 15 characters before marking a listing verified.' }, 400);
    const media = data.media === undefined ? null : parseMedia(data.media, deps);
    const tags = data.tags === undefined ? null : parseTags(data.tags, text);
    const moods = data.moods === undefined ? null : parseTags(data.moods, text);
    if (media === null && data.media !== undefined) return json({ error: 'Every media item needs a URL and alt text; real imagery also needs a credit and license URL.' }, 400);
    if (tags === null && data.tags !== undefined) return json({ error: 'Use up to 12 valid tags.' }, 400);
    if (moods === null && data.moods !== undefined) return json({ error: 'Use up to 12 valid moods.' }, 400);
    const existingPlaceholderMedia = !media && routeId && isPlaceholder
      ? (await env.DB.prepare('SELECT url, alt_text, is_placeholder FROM media WHERE listing_id = ?').bind(routeId).all()).results.map(row => ({
        url: row.url, altText: row.alt_text, isPlaceholder: bool(row.is_placeholder),
      }))
      : [];
    const effectiveMedia = media || existingPlaceholderMedia;
    const invalidPlaceholderMedia = effectiveMedia.some(item => item.isPlaceholder
      && (item.url !== '/directory-placeholder.svg' || !/(placeholder|illustration)/i.test(item.altText)));
    const realMediaOnPlaceholder = isPlaceholder && effectiveMedia.some(item => !item.isPlaceholder || item.url !== '/directory-placeholder.svg');
    if (invalidPlaceholderMedia || realMediaOnPlaceholder) return json({ error: 'Fictional placeholder listings may use only the labelled local placeholder illustration.' }, 400);
    let businessId = idText(data.businessId ?? current?.business_id, 100) || null;
    const business = data.business === undefined ? null : parseBusiness(data.business, text, safeHttpUrl);
    if (data.business !== undefined && !business) return json({ error: 'A business needs a name, supported category, and a valid http(s) website URL or blank website.' }, 400);
    const now = new Date().toISOString();
    const statements = [];
    if (business) {
      if (businessId) {
        const found = await env.DB.prepare('SELECT id FROM businesses WHERE id = ?').bind(businessId).first();
        if (!found) return json({ error: 'The linked business was not found.' }, 400);
        statements.push(env.DB.prepare(`UPDATE businesses SET name = ?, category = ?, specialty = ?, country = ?, website = ?, description = ?, updated_at = ? WHERE id = ?`)
          .bind(business.name, business.category, business.specialty, business.country, business.website, business.description, now, businessId));
      } else {
        businessId = `business-${crypto.randomUUID()}`;
        statements.push(env.DB.prepare(`INSERT INTO businesses (id, name, category, specialty, country, website, description, status, is_placeholder, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', 0, ?, ?)`)
          .bind(businessId, business.name, business.category, business.specialty, business.country, business.website, business.description, now, now));
      }
    }
    if (status === 'published' && !businessId) return json({ error: 'Link a business before publishing this listing.' }, 400);
    const listingId = routeId || crypto.randomUUID();
    const verifiedAt = verifiedRequest ? (current?.verified_at || now) : null;
    const listingStatement = routeId
      ? env.DB.prepare(`UPDATE listings SET business_id = ?, destination_id = ?, slug = ?, title = ?, type = ?, summary = ?, description = ?, location_name = ?,
          latitude = ?, longitude = ?, host_story = ?, local_tip = ?, status = ?, is_placeholder = ?, is_verified = ?, verified_at = ?, verification_note = ?, updated_at = ? WHERE id = ?`)
        .bind(businessId, destinationId || null, slug, title, type, summary, description, locationName, latitude, longitude, hostStory, localTip, status,
          isPlaceholder ? 1 : 0, verifiedRequest ? 1 : 0, verifiedAt, verifiedRequest ? verificationNote : '', now, listingId)
      : env.DB.prepare(`INSERT INTO listings (id, business_id, destination_id, slug, title, type, summary, description, location_name, latitude, longitude, host_story, local_tip,
          status, is_placeholder, is_verified, verified_at, verification_note, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) `)
        .bind(listingId, businessId, destinationId || null, slug, title, type, summary, description, locationName, latitude, longitude, hostStory, localTip, status,
          isPlaceholder ? 1 : 0, verifiedRequest ? 1 : 0, verifiedAt, verifiedRequest ? verificationNote : '', now, now);
    statements.push(listingStatement);
    if (media) {
      statements.push(env.DB.prepare('DELETE FROM media WHERE listing_id = ?').bind(listingId));
      for (const item of media) statements.push(env.DB.prepare(`INSERT INTO media (id, listing_id, url, alt_text, attribution, license_url, is_placeholder, sort_order, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(crypto.randomUUID(), listingId, item.url, item.altText, item.attribution, item.licenseUrl, item.isPlaceholder ? 1 : 0, item.sortOrder, now));
    }
    if (tags) {
      statements.push(env.DB.prepare('DELETE FROM listing_tags WHERE listing_id = ?').bind(listingId));
      for (const item of tags) {
        const id = `tag-${item.slug}`;
        statements.push(env.DB.prepare('INSERT OR IGNORE INTO tags (id, slug, label, created_at) VALUES (?, ?, ?, ?)').bind(id, item.slug, item.label, now));
        statements.push(env.DB.prepare('INSERT OR IGNORE INTO listing_tags (listing_id, tag_id) VALUES (?, ?)').bind(listingId, id));
      }
    }
    if (moods) {
      statements.push(env.DB.prepare('DELETE FROM listing_moods WHERE listing_id = ?').bind(listingId));
      for (const item of moods) {
        const id = `mood-${item.slug}`;
        statements.push(env.DB.prepare('INSERT OR IGNORE INTO moods (id, slug, label, created_at) VALUES (?, ?, ?, ?)').bind(id, item.slug, item.label, now));
        statements.push(env.DB.prepare('INSERT OR IGNORE INTO listing_moods (listing_id, mood_id) VALUES (?, ?)').bind(listingId, id));
      }
    }
    await env.DB.batch(statements);
    const listing = await getAdminListing(env, listingId, request);
    return json({ ok: true, listing }, routeId ? 200 : 201);
  }

  return async function handleDirectoryApi(request, env, url) {
    const route = url.pathname;
    if (route === '/api/directory/destinations' && request.method === 'GET') {
      const rows = await destinationRows(env, text(url.searchParams.get('q') || '', 100));
      return json({ destinations: rows.map(row => publicDestination(row, row.listing_count)) });
    }
    const destinationMatch = route.match(/^\/api\/directory\/destinations\/([a-z0-9-]{1,100})$/);
    if (destinationMatch && request.method === 'GET') {
      const row = await env.DB.prepare(`SELECT d.*,
          (SELECT COUNT(*) FROM listings l LEFT JOIN businesses b ON b.id = l.business_id
            WHERE l.destination_id = d.id AND l.status = 'published' AND ${PUBLIC_LISTING_ELIGIBILITY}) AS listing_count
        FROM destinations d WHERE d.slug = ?`).bind(destinationMatch[1]).first();
      if (!row) return json({ error: 'Destination not found.' }, 404);
      const listingRows = await env.DB.prepare(`${listingSelect(`WHERE l.destination_id = ? AND l.status = 'published' AND ${PUBLIC_LISTING_ELIGIBILITY} ORDER BY l.title`)}`)
        .bind(row.id).all();
      const listings = await Promise.all((listingRows.results || []).map(async item => publicListing(item,
        { ...(await listingRelations(env, item.id, hasFeaturedEntitlement(item, env, request) ? 6 : 3)), env, request })));
      return json({ destination: publicDestination(row, row.listing_count), listings });
    }
    if (route === '/api/directory/listings' && request.method === 'GET') {
      const type = text(url.searchParams.get('type') || '', 20);
      if (type && !LISTING_TYPES.has(type)) return json({ error: 'Choose stay, experience, dining, or tour.' }, 400);
      const destinationSlug = text(url.searchParams.get('destination') || '', 100);
      const destination = destinationSlug ? await env.DB.prepare('SELECT id FROM destinations WHERE slug = ?').bind(destinationSlug).first() : null;
      if (destinationSlug && !destination) return json({ listings: [] });
      const where = ["l.status = 'published'", PUBLIC_LISTING_ELIGIBILITY];
      const binds = [];
      if (type) { where.push('l.type = ?'); binds.push(type); }
      if (destination) { where.push('l.destination_id = ?'); binds.push(destination.id); }
      const listingRows = await env.DB.prepare(`${listingSelect(`WHERE ${where.join(' AND ')} ORDER BY l.title LIMIT 200`)}`).bind(...binds).all();
      const listings = await Promise.all((listingRows.results || []).map(async row => publicListing(row,
        { ...(await listingRelations(env, row.id, hasFeaturedEntitlement(row, env, request) ? 6 : 3)), env, request })));
      return json({ listings });
    }
    const publicListingMatch = route.match(/^\/api\/directory\/listings\/([a-z0-9-]{1,100})$/);
    if (publicListingMatch && request.method === 'GET') {
      const listing = await getPublicListing(env, request, publicListingMatch[1], true);
      return listing ? json({ listing }) : json({ error: 'Listing not found.' }, 404);
    }

    if (route.startsWith('/api/admin/directory/')) {
      const authError = await requireAdmin(request, env);
      if (authError) return authError;
      if (route === '/api/admin/directory/listings' && request.method === 'GET') {
        const status = text(url.searchParams.get('status') || 'all', 20);
        if (!['all', ...LISTING_STATUSES].includes(status)) return json({ error: 'Choose draft, published, archived, or all.' }, 400);
        const where = status === 'all' ? '' : 'WHERE l.status = ?';
        const query = env.DB.prepare(`${listingSelect(`${where} ORDER BY CASE l.status WHEN 'draft' THEN 0 WHEN 'published' THEN 1 ELSE 2 END, l.updated_at DESC LIMIT 300`)}`);
        const result = status === 'all' ? await query.all() : await query.bind(status).all();
        const listings = await Promise.all((result.results || []).map(row => getAdminListing(env, row.id, request)));
        return json({ listings });
      }
      if (route === '/api/admin/directory/listings' && request.method === 'POST') return saveListing(request, env);
      const adminListingMatch = route.match(/^\/api\/admin\/directory\/listings\/([A-Za-z0-9_-]{1,100})$/);
      if (adminListingMatch && request.method === 'PATCH') return saveListing(request, env, adminListingMatch[1]);
      if (route === '/api/admin/directory/partner-submissions' && request.method === 'GET') {
        const status = text(url.searchParams.get('status') || 'pending_review', 24);
        if (!['pending_review', 'approved', 'rejected'].includes(status)) return json({ error: 'Choose a valid partner status.' }, 400);
        const { results } = await env.DB.prepare(`SELECT id, request_type, business_name, business_category, business_specialty, business_country, destination, website,
            contact_name, contact_role, contact_email, contact_phone, business_description, listing_title, listing_subcategory, listing_destination,
            listing_detail, listing_description, status, created_at, reviewed_at, reviewer_note
          FROM partner_submissions WHERE status = ? ORDER BY created_at ASC LIMIT 100`).bind(status).all();
        return json({ submissions: results || [], status });
      }
      return json({ error: 'Not found.' }, 404);
    }
    return null;
  };
}
