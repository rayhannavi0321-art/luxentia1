const INVITE_DAYS = 14;
const NEW_ACCOUNT_DAYS = 14;
const SAME_IP_REVIEW_LIMIT = 20;
const LISTING_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const UUID_RE = /^[a-f0-9-]{36}$/i;
const TOKEN_RE = /^[a-f0-9]{64}$/i;
const TRIP_TYPES = new Set(['solo', 'couple', 'family', 'friends', 'business', 'other']);
const PROOF_METHODS = new Set(['booking_reference', 'host_stay_proof']);
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_PHOTO_BYTES = 1_500_000;
const MAX_TOTAL_PHOTO_BYTES = 3_000_000;
const MAX_PHOTOS = 3;

function hex(bytes) {
  return [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('');
}
async function sha256(value) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}
function proofHashSecretConfigured(env) {
  const secret = env.REVIEW_PROOF_HASH_SECRET;
  return typeof secret === 'string' && new TextEncoder().encode(secret).byteLength >= 32;
}
async function hashProofReference(env, value) {
  const secret = env.REVIEW_PROOF_HASH_SECRET;
  if (!proofHashSecretConfigured(env)) return null;
  try {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`luxentia:review-proof:v1:${value}`));
    return hex(digest);
  } catch { return null; }
}
function constantTimeHexEqual(first, second) {
  if (typeof first !== 'string' || typeof second !== 'string' || first.length !== second.length) return false;
  let difference = 0;
  for (let index = 0; index < first.length; index += 1) difference |= first.charCodeAt(index) ^ second.charCodeAt(index);
  return difference === 0;
}
function randomHex(size = 32) {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return hex(bytes);
}
function randomId() { return crypto.randomUUID(); }
function validMonth(value, now = new Date()) {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return false;
  const [year, month] = value.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1, 1));
  const current = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return target.valueOf() <= current.valueOf() && year >= 1900;
}
function score(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 5 ? number : null;
}
function methodLabel(method, invitedBy) {
  const proof = method === 'booking_reference' ? 'booking reference' : 'host-provided stay proof';
  const invite = invitedBy === 'host' ? 'the host' : 'Luxentia';
  return `${proof}; invitation by ${invite}; matching reference and completed stay checked by Luxentia`;
}
function parseReasons(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string').slice(0, 12) : [];
  } catch { return []; }
}
function moderationEligibilityExists() {
  return `EXISTS (
    SELECT 1 FROM review_invites i
    JOIN inquiries q ON q.id = i.inquiry_id
    JOIN listings l ON l.id = i.listing_id
    JOIN partner_submissions p ON p.id = i.partner_id
    JOIN businesses b ON b.id = l.business_id
    WHERE i.id = reviews.invite_id AND i.inquiry_id = reviews.source_inquiry_id
      AND i.partner_id = reviews.partner_id AND i.listing_id = reviews.listing_id
      AND q.id = reviews.source_inquiry_id AND q.partner_id = reviews.partner_id AND q.status = 'closed'
      AND i.redeemed_at IS NOT NULL AND i.revoked_at IS NULL
      AND i.proof_hash_version = 1 AND length(i.proof_reference_hash) = 64
      AND i.proof_method IN ('booking_reference', 'host_stay_proof') AND i.invited_by IN ('host', 'luxentia')
      AND i.stay_confirmed_at IS NOT NULL AND length(i.stay_confirmed_by) > 0
      AND l.id = reviews.listing_id AND l.partner_submission_id = p.id
      AND l.status = 'published' AND l.is_placeholder = 0
      AND p.id = reviews.partner_id AND p.status = 'approved' AND p.request_type = 'new_business'
      AND b.status = 'approved' AND b.is_placeholder = 0
      AND (b.partner_submission_id IS NULL OR b.partner_submission_id = p.id)
  )`;
}
function mimeMatches(bytes, mimeType) {
  if (mimeType === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === 'image/png') return bytes.length >= 8
    && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  if (mimeType === 'image/webp') return bytes.length >= 12
    && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  return false;
}
function parsePhotos(values, text) {
  if (values === undefined) return { ok: true, photos: [] };
  if (!Array.isArray(values) || values.length > MAX_PHOTOS) return { ok: false, error: 'Add up to three supported photos.' };
  const photos = [];
  let totalBytes = 0;
  for (const value of values) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'A photo attachment is invalid.' };
    const mimeType = text(value.mimeType, 40).toLowerCase();
    const encoded = typeof value.dataBase64 === 'string' ? value.dataBase64 : '';
    const altText = text(value.altText, 200);
    if (!PHOTO_TYPES.has(mimeType) || !altText || !encoded || encoded.length > Math.ceil(MAX_PHOTO_BYTES * 4 / 3) + 8
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
      return { ok: false, error: 'Use a JPEG, PNG, or WebP photo with alt text.' };
    }
    let binary;
    try { binary = atob(encoded); } catch { return { ok: false, error: 'A photo attachment is not valid base64.' }; }
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    if (!bytes.length || bytes.length > MAX_PHOTO_BYTES || !mimeMatches(bytes, mimeType)) {
      return { ok: false, error: 'A photo is too large or its file content does not match its declared image type.' };
    }
    totalBytes += bytes.length;
    if (totalBytes > MAX_TOTAL_PHOTO_BYTES) return { ok: false, error: 'The combined photo attachments are too large.' };
    photos.push({ mimeType, bytes, altText });
  }
  return { ok: true, photos };
}
async function hashClientIp(request, env) {
  const secret = env.LUXENTIA_REVIEW_TOKEN || env.PARTNER_REVIEW_TOKEN;
  if (typeof secret !== 'string' || secret.length < 32) return null;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const ip = request.headers.get('cf-connecting-ip')?.trim() || 'local-development';
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`review-ip:v1:${ip}`));
  return hex(digest);
}
async function incrementReviewIpActivity(env, request, nowIso) {
  const ipHash = await hashClientIp(request, env);
  if (!ipHash) return { ok: false, count: 0 };
  const cutoff = new Date(Date.parse(nowIso) - 24 * 60 * 60 * 1000).toISOString();
  const row = await env.DB.prepare(`INSERT INTO review_ip_activity (ip_hash, review_count, window_started_at)
    VALUES (?, 1, ?)
    ON CONFLICT(ip_hash) DO UPDATE SET
      review_count = CASE WHEN review_ip_activity.window_started_at < ? THEN 1 ELSE review_ip_activity.review_count + 1 END,
      window_started_at = CASE WHEN review_ip_activity.window_started_at < ? THEN excluded.window_started_at ELSE review_ip_activity.window_started_at END
    RETURNING review_count`).bind(ipHash, nowIso, cutoff, cutoff).first();
  await env.DB.prepare('DELETE FROM review_ip_activity WHERE window_started_at < ?').bind(cutoff).run();
  return { ok: true, count: Number(row?.review_count || 0) };
}
function publishedListingQuery() {
  return `SELECT l.id, l.title, l.slug, l.type, l.is_placeholder, l.status, p.id AS partner_id, p.business_name
    FROM listings l JOIN partner_submissions p ON p.id = l.partner_submission_id
    JOIN businesses b ON b.id = l.business_id
    WHERE l.id = ? AND l.status = 'published' AND l.is_placeholder = 0
      AND p.request_type = 'new_business' AND p.status = 'approved'
      AND b.status = 'approved' AND b.is_placeholder = 0
      AND (b.partner_submission_id IS NULL OR b.partner_submission_id = p.id)`;
}
async function loadInvitation(env, tokenHash, nowIso) {
  return env.DB.prepare(`SELECT i.id, i.listing_id, i.partner_id, i.inquiry_id, i.proof_method, i.proof_hash_version,
      i.invited_by, i.stay_confirmed_at,
      i.proof_reference_hash, i.expires_at, l.title AS listing_title, l.slug AS listing_slug, l.type AS listing_type
    FROM review_invites i
    JOIN listings l ON l.id = i.listing_id
    JOIN partner_submissions p ON p.id = i.partner_id
    JOIN businesses b ON b.id = l.business_id
    JOIN inquiries q ON q.id = i.inquiry_id AND q.partner_id = i.partner_id
    WHERE i.token_hash = ? AND i.redeemed_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?
      AND i.stay_confirmed_at IS NOT NULL AND i.proof_hash_version = 1 AND length(i.proof_reference_hash) = 64
      AND q.status = 'closed' AND b.status = 'approved' AND b.is_placeholder = 0
      AND l.status = 'published' AND l.is_placeholder = 0
      AND p.status = 'approved' AND p.request_type = 'new_business'`).bind(tokenHash, nowIso).first();
}
function validateConversion(data, text) {
  const proofMethod = text(data.proofMethod, 40);
  const proofReference = text(data.proofReference, 500);
  if (data.conversionConfirmed !== true) return { error: 'Confirm that this inquiry converted into a completed stay before creating an invitation.' };
  if (!PROOF_METHODS.has(proofMethod) || proofReference.length < 3) return { error: 'Choose a supported stay-proof method and enter its private reference.' };
  return { proofMethod, proofReference };
}
export async function createReviewInvite(env, request, data, { text, partnerId, invitedBy }) {
  const listingId = text(data.listingId, 100);
  const inquiryId = text(data.inquiryId, 36);
  if (!LISTING_ID_RE.test(listingId) || !UUID_RE.test(inquiryId)) return { error: 'Choose an approved listing and its converted inquiry.', status: 400 };
  if (Object.keys(data).some(key => !['listingId', 'inquiryId', 'conversionConfirmed', 'proofMethod', 'proofReference'].includes(key))) {
    return { error: 'Only listing, inquiry, conversion confirmation, and stay-proof fields are accepted.', status: 400 };
  }
  const proof = validateConversion(data, text);
  if (proof.error) return { error: proof.error, status: 400 };
  const proofHash = await hashProofReference(env, proof.proofReference.trim());
  if (!proofHash) return { error: 'Review proof hashing is not configured. A dedicated server-side REVIEW_PROOF_HASH_SECRET is required.', status: 503 };
  const listing = await env.DB.prepare(publishedListingQuery()).bind(listingId).first();
  if (!listing || (partnerId && listing.partner_id !== partnerId)) return { error: 'That approved listing is not available to this host.', status: 404 };
  const resolvedPartnerId = listing.partner_id;
  const inquiry = await env.DB.prepare(`SELECT id FROM inquiries WHERE id = ? AND partner_id = ? AND status = 'closed'`)
    .bind(inquiryId, resolvedPartnerId).first();
  if (!inquiry) return { error: 'Only a closed inquiry belonging to this approved business can receive a review invitation; contacted status is not a completed stay.' , status: 409 };
  const now = new Date();
  const nowIso = now.toISOString();
  const [prior, priorReview] = await Promise.all([
    env.DB.prepare(`SELECT id, redeemed_at, expires_at, proof_hash_version FROM review_invites WHERE inquiry_id = ? AND revoked_at IS NULL
      ORDER BY created_at DESC LIMIT 1`).bind(inquiryId).first(),
    env.DB.prepare('SELECT id FROM reviews WHERE source_inquiry_id = ? LIMIT 1').bind(inquiryId).first(),
  ]);
  if (priorReview || prior?.redeemed_at) return { error: 'This inquiry has already received a review submission and cannot be invited again.' , status: 409 };
  if (prior?.proof_hash_version === 1 && prior.expires_at > nowIso) return { error: 'This inquiry already has an unexpired review invitation.' , status: 409 };
  const token = randomHex();
  const tokenHash = await sha256(token);
  const expiresAt = new Date(now.valueOf() + INVITE_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const inviteId = randomId();
  const confirmedBy = invitedBy === 'host' ? `host:${resolvedPartnerId}` : 'luxentia:reviewer';
  try {
    const results = await env.DB.batch([
      env.DB.prepare(`UPDATE review_invites SET revoked_at = ? WHERE inquiry_id = ? AND redeemed_at IS NULL
        AND revoked_at IS NULL AND (proof_hash_version != 1 OR expires_at <= ?)`).bind(nowIso, inquiryId, nowIso),
      env.DB.prepare(`INSERT INTO review_invites
        (id, listing_id, partner_id, inquiry_id, token_hash, proof_method, proof_reference_hash, proof_hash_version, invited_by,
         stay_confirmed_at, stay_confirmed_by, created_at, expires_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM inquiries q WHERE q.id = ? AND q.partner_id = ? AND q.status = 'closed')`)
        .bind(inviteId, listingId, resolvedPartnerId, inquiryId, tokenHash, proof.proofMethod, proofHash, invitedBy,
          nowIso, confirmedBy, nowIso, expiresAt, inquiryId, resolvedPartnerId),
    ]);
    if (Number(results?.[1]?.meta?.changes || 0) !== 1) {
      return { error: 'The inquiry must remain closed and belong to this approved business when the invitation is issued.', status: 409 };
    }
  } catch {
    return { error: 'This inquiry already has an active invitation or stay review.' , status: 409 };
  }
  const origin = new URL(request.url).origin;
  return { ok: true, inviteId, expiresAt, reviewUrl: `${origin}/review-form#token=${token}` };
}
function reviewAdminItem(row, photoCount = 0) {
  return {
    id: row.id, listingId: row.listing_id, listingTitle: row.listing_title, listingSlug: row.listing_slug,
    rating: Number(row.rating), serviceRating: Number(row.service_rating), settingRating: Number(row.setting_rating),
    valueRating: Number(row.value_rating), atmosphereRating: Number(row.atmosphere_rating), body: row.body,
    travelMonth: row.travel_month, tripType: row.trip_type, status: row.status, flagged: row.flagged === 1,
    flagReasons: parseReasons(row.flag_reasons), reviewerNote: row.reviewer_note || '', createdAt: row.created_at,
    photoCount, verification: {
      method: row.proof_method, invitedBy: row.invited_by,
      proofHashRecorded: row.proof_hash_version === 1 && Boolean(row.proof_reference_hash),
      stayConfirmedAt: row.stay_confirmed_at, confirmedBy: row.stay_confirmed_by,
    },
  };
}
export async function publicReviewSummary(env, listingId) {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS count, AVG(r.rating) AS average
    FROM reviews r JOIN review_invites i ON i.id = r.invite_id
    JOIN listings l ON l.id = r.listing_id JOIN partner_submissions p ON p.id = r.partner_id
    JOIN businesses b ON b.id = l.business_id
    JOIN inquiries q ON q.id = r.source_inquiry_id AND q.partner_id = r.partner_id
    WHERE r.listing_id = ? AND r.status = 'approved' AND r.verified_at IS NOT NULL
      AND r.source_inquiry_id = i.inquiry_id AND i.listing_id = r.listing_id AND i.partner_id = r.partner_id
      AND q.status = 'closed' AND i.revoked_at IS NULL
      AND l.status = 'published' AND l.is_placeholder = 0
      AND p.status = 'approved' AND p.request_type = 'new_business'
      AND b.status = 'approved' AND b.is_placeholder = 0
      AND l.partner_submission_id = p.id AND (b.partner_submission_id IS NULL OR b.partner_submission_id = p.id)
      AND i.proof_method IN ('booking_reference', 'host_stay_proof') AND i.invited_by IN ('host', 'luxentia')
      AND i.proof_hash_version = 1 AND i.stay_confirmed_at IS NOT NULL AND length(i.stay_confirmed_by) > 0
      AND length(i.proof_reference_hash) = 64`)
    .bind(listingId).first();
  const count = Number(row?.count || 0);
  return count ? { count, average: Number(Number(row.average).toFixed(1)) } : null;
}
function publicReview(row, photos) {
  return {
    id: row.id, rating: Number(row.rating), serviceRating: Number(row.service_rating),
    settingRating: Number(row.setting_rating), valueRating: Number(row.value_rating),
    atmosphereRating: Number(row.atmosphere_rating), body: row.body, travelMonth: row.travel_month,
    tripType: row.trip_type, createdAt: row.created_at, verifiedAt: row.verified_at,
    verificationMethod: row.verification_method, photos,
    reply: row.reply_body ? { body: row.reply_body, createdAt: row.reply_created_at } : null,
  };
}
function isOriginJson(request, sameOriginJsonRequest) { return sameOriginJsonRequest(request); }
export function createReviewApi({ json, text, readBody, sameOriginJsonRequest, reviewAuthorization, resolveIdentity = null, photoStorage = null }) {
  async function makeAdminInvite(request, env) {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the protected review page to issue a review invitation.' }, 403);
    const auth = await reviewAuthorization(request, env);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    let data;
    try { data = await readBody(request, 2000); } catch (error) { return json({ error: error.message }, 400); }
    const result = await createReviewInvite(env, request, data, { text, partnerId: null, invitedBy: 'luxentia' });
    if (result.error) return json({ error: result.error }, result.status || 400);
    return json(result, 201);
  }
  return async function handleReviewApi(request, env, url) {
    const route = url.pathname;
    const storage = typeof photoStorage === 'function' ? photoStorage(env) : photoStorage;
    if (route === '/api/admin/review-invites' && request.method === 'POST') return makeAdminInvite(request, env);

    if (route === '/api/reviews/photo-config' && request.method === 'GET') {
      return json({
        available: Boolean(storage && typeof storage.put === 'function' && typeof storage.get === 'function' && typeof storage.delete === 'function'),
        publicServing: false,
        message: 'Photos can be attached for private moderation only; public photo access is disabled until safe image validation is available.',
      });
    }

    if (route === '/api/reviews/invite' && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Open the one-time invitation on Luxentia to continue.' }, 403);
      let data;
      try { data = await readBody(request, 1000); } catch (error) { return json({ error: error.message }, 400); }
      const token = typeof data.token === 'string' ? data.token.trim() : '';
      if (Object.keys(data).some(key => key !== 'token') || !TOKEN_RE.test(token)) return json({ error: 'This review invitation is invalid, expired, or already used.' }, 404);
      if (!proofHashSecretConfigured(env)) return json({ error: 'Review proof hashing is not configured. A dedicated server-side REVIEW_PROOF_HASH_SECRET is required.' }, 503);
      const invitation = await loadInvitation(env, await sha256(token), new Date().toISOString());
      if (!invitation) return json({ error: 'This review invitation is invalid, expired, or already used.' }, 404);
      return json({ invitation: {
        listingId: invitation.listing_id, listingTitle: invitation.listing_title, listingSlug: invitation.listing_slug,
        listingType: invitation.listing_type, expiresAt: invitation.expires_at,
      } });
    }

    if (route === '/api/reviews' && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Submit a review from the Luxentia invitation form.' }, 403);
      let data;
      try { data = await readBody(request, 4_500_000); } catch (error) { return json({ error: error.message }, 400); }
      const allowed = new Set(['token', 'rating', 'serviceRating', 'settingRating', 'valueRating', 'atmosphereRating', 'body', 'travelMonth', 'tripType', 'photos']);
      if (Object.keys(data).some(key => !allowed.has(key))) return json({ error: 'This review contains an unsupported field.' }, 400);
      const token = typeof data.token === 'string' ? data.token.trim() : '';
      if (!TOKEN_RE.test(token)) return json({ error: 'This review invitation is invalid, expired, or already used.' }, 404);
      const rating = score(data.rating);
      const serviceRating = score(data.serviceRating);
      const settingRating = score(data.settingRating);
      const valueRating = score(data.valueRating);
      const atmosphereRating = score(data.atmosphereRating);
      const body = text(data.body, 4000);
      const tripType = text(data.tripType, 24);
      const travelMonth = text(data.travelMonth, 7);
      if ([rating, serviceRating, settingRating, valueRating, atmosphereRating].some(value => value === null)) {
        return json({ error: 'Give an overall rating and all four sub-ratings from 1 to 5.' }, 400);
      }
      if (body.length < 20 || !validMonth(travelMonth) || !TRIP_TYPES.has(tripType)) {
        return json({ error: 'Write at least 20 characters and choose a valid past travel month and trip type.' }, 400);
      }
      const photoValidation = parsePhotos(data.photos, text);
      if (!photoValidation.ok) return json({ error: photoValidation.error }, 400);
      if (photoValidation.photos.length && (!storage || typeof storage.put !== 'function' || typeof storage.delete !== 'function')) {
        return json({ error: 'Photo storage is not configured. Submit the review without photos; selected images will not be stored.' }, 503);
      }
      if (!proofHashSecretConfigured(env)) return json({ error: 'Review proof hashing is not configured. A dedicated server-side REVIEW_PROOF_HASH_SECRET is required.' }, 503);
      const now = new Date();
      const nowIso = now.toISOString();
      const invitation = await loadInvitation(env, await sha256(token), nowIso);
      if (!invitation) return json({ error: 'This review invitation is invalid, expired, or already used.' }, 404);
      const currentListing = await env.DB.prepare(publishedListingQuery()).bind(invitation.listing_id).first();
      if (!currentListing || currentListing.partner_id !== invitation.partner_id) return json({ error: 'This listing is no longer eligible for reviews.' }, 409);

      let accountAgeDays = null;
      const authHeader = request.headers.get('authorization') || '';
      if (authHeader.startsWith('Bearer ')) {
        if (typeof resolveIdentity !== 'function') return json({ error: 'Traveler identity could not be verified for this request.' }, 401);
        const identity = await resolveIdentity(request, env);
        if (!identity?.ok) return json({ error: identity?.error || 'Traveler identity could not be verified.' }, identity?.status || 401);
        const createdAt = identity.user?.createdAt || identity.user?.created_at;
        const created = createdAt ? Date.parse(createdAt) : NaN;
        if (Number.isFinite(created)) accountAgeDays = Math.max(0, Math.floor((now.valueOf() - created) / 86_400_000));
      }
      const ipActivity = await incrementReviewIpActivity(env, request, nowIso);
      if (!ipActivity.ok) return json({ error: 'Verified reviews are not configured yet.' }, 503);
      if (ipActivity.count > SAME_IP_REVIEW_LIMIT) return json({ error: 'Too many review submissions from this network. Please try again later.' }, 429);
      const normalizedBody = body.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
      const bodyFingerprint = await sha256(normalizedBody);
      const duplicate = await env.DB.prepare('SELECT id FROM reviews WHERE body_fingerprint = ? LIMIT 1').bind(bodyFingerprint).first();
      const reasons = [];
      if (ipActivity.count >= 3) reasons.push('multiple_reviews_from_same_network');
      if (duplicate) reasons.push('duplicate_text');
      if (accountAgeDays !== null && accountAgeDays <= NEW_ACCOUNT_DAYS) reasons.push('new_account');
      const flagged = reasons.length > 0 ? 1 : 0;
      const reviewId = randomId();
      const redemptionId = randomId();
      const tokenHash = await sha256(token);
      const consumed = env.DB.prepare(`UPDATE review_invites SET redeemed_at = ?, redemption_id = ?
        WHERE id = ? AND token_hash = ? AND expires_at > ? AND redeemed_at IS NULL AND revoked_at IS NULL
          AND proof_hash_version = 1 AND EXISTS (SELECT 1 FROM inquiries q
            JOIN listings l ON l.id = review_invites.listing_id
            JOIN partner_submissions p ON p.id = review_invites.partner_id
            JOIN businesses b ON b.id = l.business_id
            WHERE q.id = review_invites.inquiry_id AND q.partner_id = review_invites.partner_id AND q.status = 'closed'
              AND l.status = 'published' AND l.is_placeholder = 0 AND p.status = 'approved'
              AND p.request_type = 'new_business' AND b.status = 'approved' AND b.is_placeholder = 0)`)
        .bind(nowIso, redemptionId, invitation.id, tokenHash, nowIso);
      const addReview = env.DB.prepare(`INSERT INTO reviews
        (id, invite_id, source_inquiry_id, listing_id, partner_id, rating, service_rating, setting_rating, value_rating, atmosphere_rating,
         body, body_fingerprint, travel_month, trip_type, status, flagged, flag_reasons, created_at, account_age_days)
        SELECT ?, i.id, i.inquiry_id, i.listing_id, i.partner_id, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?
        FROM review_invites i JOIN listings l ON l.id = i.listing_id JOIN partner_submissions p ON p.id = i.partner_id
        JOIN businesses b ON b.id = l.business_id
        JOIN inquiries q ON q.id = i.inquiry_id AND q.partner_id = i.partner_id
        WHERE i.id = ? AND i.redemption_id = ? AND i.redeemed_at = ? AND l.status = 'published' AND l.is_placeholder = 0
          AND i.proof_hash_version = 1 AND i.revoked_at IS NULL AND q.status = 'closed'
          AND p.status = 'approved' AND p.request_type = 'new_business'
          AND b.status = 'approved' AND b.is_placeholder = 0`)
        .bind(reviewId, rating, serviceRating, settingRating, valueRating, atmosphereRating, body, bodyFingerprint,
          travelMonth, tripType, flagged, JSON.stringify(reasons), nowIso, accountAgeDays,
          invitation.id, redemptionId, nowIso);
      const storedPhotos = [];
      try {
        for (const photo of photoValidation.photos) {
          const photoId = randomId();
          const key = `review/${reviewId}/${photoId}`;
          await storage.put({ key, bytes: photo.bytes, contentType: photo.mimeType });
          storedPhotos.push({ id: photoId, key, mimeType: photo.mimeType, altText: photo.altText });
        }
        const statements = [consumed, addReview, ...storedPhotos.map(photo => env.DB.prepare(`INSERT INTO review_photos
          (id, review_id, storage_key, content_type, alt_text, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
          .bind(photo.id, reviewId, photo.key, photo.mimeType, photo.altText, nowIso))];
        const results = await env.DB.batch(statements);
        if (Number(results?.[0]?.meta?.changes || 0) !== 1 || Number(results?.[1]?.meta?.changes || 0) !== 1) {
          if (typeof storage?.delete === 'function') {
            await Promise.all(storedPhotos.map(photo => storage.delete(photo.key).catch(() => {})));
          }
          return json({ error: 'This review invitation was already used or expired.' }, 409);
        }
      } catch (error) {
        if (typeof storage?.delete === 'function') {
          await Promise.all(storedPhotos.map(photo => storage.delete(photo.key).catch(() => {})));
        }
        if (/UNIQUE constraint failed: reviews\.source_inquiry_id/i.test(error?.message || '')) {
          return json({ error: 'This inquiry already has a verified review or another submission in progress.' }, 409);
        }
        throw error;
      }
      return json({ ok: true, reviewId, status: 'pending', flagged: Boolean(flagged), message: 'Thank you. Your review is private while Luxentia checks the stay proof and moderates the review. It is not public yet.' }, 201);
    }

    if (route === '/api/reviews' && request.method === 'GET') {
      const listingId = text(url.searchParams.get('listingId') || '', 100);
      if (!LISTING_ID_RE.test(listingId)) return json({ error: 'Choose a valid listing.' }, 400);
      const listing = await env.DB.prepare(publishedListingQuery()).bind(listingId).first();
      if (!listing) return json({ error: 'Listing not found.' }, 404);
      const { results } = await env.DB.prepare(`SELECT r.id, r.rating, r.service_rating, r.setting_rating, r.value_rating,
          r.atmosphere_rating, r.body, r.travel_month, r.trip_type, r.created_at, r.verified_at, r.verification_method,
          rr.body AS reply_body, rr.created_at AS reply_created_at
        FROM reviews r JOIN review_invites i ON i.id = r.invite_id
        JOIN listings l ON l.id = r.listing_id
        JOIN partner_submissions p ON p.id = r.partner_id
        JOIN businesses b ON b.id = l.business_id
        JOIN inquiries q ON q.id = r.source_inquiry_id AND q.partner_id = r.partner_id
        LEFT JOIN review_replies rr ON rr.review_id = r.id
        WHERE r.listing_id = ? AND r.status = 'approved' AND r.verified_at IS NOT NULL
          AND r.source_inquiry_id = i.inquiry_id AND i.listing_id = r.listing_id AND i.partner_id = r.partner_id
          AND q.status = 'closed' AND i.revoked_at IS NULL
          AND i.proof_hash_version = 1 AND i.stay_confirmed_at IS NOT NULL AND length(i.proof_reference_hash) = 64
          AND length(i.stay_confirmed_by) > 0 AND i.proof_method IN ('booking_reference', 'host_stay_proof')
          AND i.invited_by IN ('host', 'luxentia')
          AND l.status = 'published' AND l.is_placeholder = 0
          AND p.status = 'approved' AND p.request_type = 'new_business'
          AND b.status = 'approved' AND b.is_placeholder = 0
          AND l.partner_submission_id = p.id AND (b.partner_submission_id IS NULL OR b.partner_submission_id = p.id)
        ORDER BY r.created_at DESC LIMIT 100`).bind(listingId).all();
      const reviews = (results || []).map(row => publicReview(row, []));
      return json({ reviews, summary: await publicReviewSummary(env, listingId) });
    }

    const adminPhotoMatch = route.match(/^\/api\/admin\/reviews\/photos\/([a-f0-9-]{36})$/i);
    if (adminPhotoMatch && request.method === 'GET') {
      const auth = await reviewAuthorization(request, env);
      if (!auth.ok) return json({ error: auth.error }, auth.status);
      if (!storage || typeof storage.get !== 'function') return json({ error: 'Photo storage is not configured.' }, 404);
      const photo = await env.DB.prepare('SELECT storage_key, content_type FROM review_photos WHERE id = ?')
        .bind(adminPhotoMatch[1]).first();
      if (!photo) return json({ error: 'Photo not found.' }, 404);
      const object = await storage.get(photo.storage_key);
      if (!object) return json({ error: 'Photo not found.' }, 404);
      return new Response(object.body || object, { headers: {
        'Content-Type': photo.content_type, 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
      } });
    }

    const publicPhotoMatch = route.match(/^\/api\/reviews\/photos\/([a-f0-9-]{36})$/i);
    if (publicPhotoMatch && request.method === 'GET') {
      const response = json({ error: 'Public review photos are temporarily unavailable while image safety checks are completed.' }, 404);
      response.headers.set('Cache-Control', 'no-store');
      return response;
    }

    if (route === '/api/admin/reviews' && request.method === 'GET') {
      const auth = await reviewAuthorization(request, env);
      if (!auth.ok) return json({ error: auth.error }, auth.status);
      const status = text(url.searchParams.get('status') || 'pending', 12);
      if (!['pending', 'approved', 'rejected', 'all'].includes(status)) return json({ error: 'Choose pending, approved, rejected, or all.' }, 400);
      const where = status === 'all' ? '' : 'WHERE r.status = ?';
      const sql = `SELECT r.id, r.listing_id, r.partner_id, r.rating, r.service_rating, r.setting_rating, r.value_rating,
          r.atmosphere_rating, r.body, r.travel_month, r.trip_type, r.status, r.flagged, r.flag_reasons, r.reviewer_note,
          r.created_at, i.proof_method, i.invited_by, i.proof_reference_hash, i.proof_hash_version, i.stay_confirmed_at, i.stay_confirmed_by,
          l.title AS listing_title, l.slug AS listing_slug,
          (SELECT COUNT(*) FROM review_photos rp WHERE rp.review_id = r.id) AS photo_count
        FROM reviews r JOIN review_invites i ON i.id = r.invite_id JOIN listings l ON l.id = r.listing_id
        ${where} ORDER BY r.flagged DESC, r.created_at ASC LIMIT 200`;
      const query = status === 'all' ? env.DB.prepare(sql).all() : env.DB.prepare(sql).bind(status).all();
      const { results } = await query;
      const reviews = [];
      for (const row of results || []) {
        const photoRows = await env.DB.prepare('SELECT id, alt_text FROM review_photos WHERE review_id = ? ORDER BY created_at, id').bind(row.id).all();
        const review = reviewAdminItem(row, Number(row.photo_count || 0));
        review.photos = (photoRows.results || []).map(photo => ({ id: photo.id, url: `/api/admin/reviews/photos/${photo.id}`, altText: photo.alt_text }));
        reviews.push(review);
      }
      return json({ reviews });
    }

    const moderateMatch = route.match(/^\/api\/admin\/reviews\/([a-f0-9-]{36})\/moderate$/i);
    if (moderateMatch && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use the protected review page to moderate reviews.' }, 403);
      const auth = await reviewAuthorization(request, env);
      if (!auth.ok) return json({ error: auth.error }, auth.status);
      let data;
      try { data = await readBody(request, 2000); } catch (error) { return json({ error: error.message }, 400); }
      const allowed = new Set(['decision', 'confirmCompletedStay', 'proofReference', 'reviewerNote']);
      const decision = text(data.decision, 16);
      const reviewerNote = text(data.reviewerNote, 500);
      if (Object.keys(data).some(key => !allowed.has(key)) || !['approve', 'reject', 'flag'].includes(decision)) {
        return json({ error: 'Choose approve, reject, or flag.' }, 400);
      }
      const review = await env.DB.prepare(`SELECT r.id, r.status, r.flagged, r.flag_reasons, r.source_inquiry_id, i.proof_method, i.invited_by,
          i.proof_reference_hash, i.proof_hash_version, i.stay_confirmed_at, i.stay_confirmed_by, l.status AS listing_status, l.is_placeholder,
          b.status AS business_status, b.is_placeholder AS business_is_placeholder,
          q.status AS inquiry_status,
          p.status AS partner_status, p.request_type
        FROM reviews r JOIN review_invites i ON i.id = r.invite_id AND i.inquiry_id = r.source_inquiry_id
          AND i.partner_id = r.partner_id AND i.listing_id = r.listing_id
        JOIN listings l ON l.id = r.listing_id AND l.partner_submission_id = r.partner_id
        JOIN partner_submissions p ON p.id = r.partner_id
        JOIN inquiries q ON q.id = i.inquiry_id AND q.id = r.source_inquiry_id AND q.partner_id = r.partner_id
        JOIN businesses b ON b.id = l.business_id AND (b.partner_submission_id IS NULL OR b.partner_submission_id = p.id)
        WHERE r.id = ?`).bind(moderateMatch[1]).first();
      if (!review || review.status !== 'pending') return json({ error: 'This review is not awaiting moderation.' }, 409);
      if (review.inquiry_status !== 'closed') return json({ error: 'This review cannot be moderated while its source inquiry is reopened.' }, 409);
      const now = new Date().toISOString();
      if (decision === 'flag') {
        const reasons = parseReasons(review.flag_reasons);
        if (!reasons.includes('manual_moderation')) reasons.push('manual_moderation');
        const result = await env.DB.prepare(`UPDATE reviews SET flagged = 1, flag_reasons = ?, reviewer_note = ?
          WHERE id = ? AND status = 'pending' AND source_inquiry_id IS NOT NULL
            AND ${moderationEligibilityExists()}`).bind(JSON.stringify(reasons), reviewerNote, review.id).run();
        if (result.meta?.changes !== 1) return json({ error: 'This review changed or its stay eligibility changed while it was being moderated.' }, 409);
        return json({ ok: true, id: review.id, status: 'pending', flagged: true });
      }
      if (decision === 'reject') {
        const result = await env.DB.prepare(`UPDATE reviews SET status = 'rejected', moderated_at = ?, reviewer_note = ?
          WHERE id = ? AND status = 'pending' AND source_inquiry_id IS NOT NULL
            AND ${moderationEligibilityExists()}`).bind(now, reviewerNote, review.id).run();
        if (result.meta?.changes !== 1) return json({ error: 'This review changed or its stay eligibility changed while it was being moderated.' }, 409);
        return json({ ok: true, id: review.id, status: 'rejected' });
      }
      if (data.confirmCompletedStay !== true) return json({ error: 'Explicitly confirm that the completed-stay proof was checked before approval.' }, 400);
      const proofReference = text(data.proofReference, 500);
      if (proofReference.length < 3) {
        return json({ error: 'Enter the exact stay-proof reference recorded for this invitation after checking it with the business.' }, 400);
      }
      const proofHash = await hashProofReference(env, proofReference.trim());
      if (!proofHash) return json({ error: 'Review proof hashing is not configured. A dedicated server-side REVIEW_PROOF_HASH_SECRET is required.' }, 503);
      if (!constantTimeHexEqual(proofHash, review.proof_reference_hash)) {
        return json({ error: 'Enter the exact stay-proof reference recorded for this invitation after checking it with the business.' }, 400);
      }
      if (!review.stay_confirmed_at || typeof review.proof_reference_hash !== 'string' || review.proof_reference_hash.length !== 64
        || review.proof_hash_version !== 1 || !review.source_inquiry_id
        || review.listing_status !== 'published' || review.is_placeholder === 1
        || review.business_status !== 'approved' || review.business_is_placeholder === 1 || review.partner_status !== 'approved'
        || review.request_type !== 'new_business') {
        return json({ error: 'A host/Luxentia stay-proof confirmation and an eligible approved listing are required before approval.' }, 409);
      }
      const verificationMethod = methodLabel(review.proof_method, review.invited_by);
      const result = await env.DB.prepare(`UPDATE reviews SET status = 'approved', flagged = 0, moderated_at = ?, reviewer_note = ?,
          verified_at = ?, verified_by = 'luxentia_admin', verification_method = ?
        WHERE id = ? AND status = 'pending' AND source_inquiry_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM review_invites i
            JOIN inquiries q ON q.id = i.inquiry_id
            JOIN listings l ON l.id = i.listing_id
            JOIN partner_submissions p ON p.id = i.partner_id
            JOIN businesses b ON b.id = l.business_id
            WHERE i.id = reviews.invite_id AND i.inquiry_id = reviews.source_inquiry_id
              AND i.partner_id = reviews.partner_id AND i.listing_id = reviews.listing_id
              AND q.id = reviews.source_inquiry_id AND q.partner_id = reviews.partner_id AND q.status = 'closed'
              AND i.redeemed_at IS NOT NULL AND i.revoked_at IS NULL
              AND i.proof_hash_version = 1 AND i.proof_reference_hash = ? AND length(i.proof_reference_hash) = 64
              AND i.proof_method IN ('booking_reference', 'host_stay_proof') AND i.invited_by IN ('host', 'luxentia')
              AND i.stay_confirmed_at IS NOT NULL AND length(i.stay_confirmed_by) > 0
              AND l.id = reviews.listing_id AND l.partner_submission_id = p.id
              AND l.status = 'published' AND l.is_placeholder = 0
              AND p.id = reviews.partner_id AND p.status = 'approved' AND p.request_type = 'new_business'
              AND b.status = 'approved' AND b.is_placeholder = 0
              AND (b.partner_submission_id IS NULL OR b.partner_submission_id = p.id)
          )`).bind(now, reviewerNote, now, verificationMethod, review.id, proofHash).run();
      if (result.meta?.changes !== 1) return json({ error: 'This review changed while it was being moderated.' }, 409);
      return json({ ok: true, id: review.id, status: 'approved', verifiedAt: now, verificationMethod });
    }
    return null;
  };
}
