import { createHostPasskeyApi } from './host-passkeys.js';
import { createReviewInvite } from './review-api.js';
import { BUSINESS_PLANS, hasFeaturedEntitlement, localMockBillingEnabled, readBusinessPlan } from './business-plan.js';
import { buildListingInquiryNotes } from './booking-intent.js';

const COOKIE = '__Host-lx_host_session';
const SESSION_HOURS = 8;
const INVITE_HOURS = 48;
const CHALLENGE_MS = 5 * 60 * 1000;
const LOCK_WINDOW_MS = 15 * 60 * 1000;
const DIRECTORY_IP_LIMIT = 20;
const DIRECTORY_LISTING_LIMIT = 5;
const RATE_RETENTION_MS = 24 * 60 * 60 * 1000;

function toHex(bytes) {
  return [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('');
}
function randomHex(size = 32) {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}
function base64UrlEncode(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function base64UrlDecode(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(normalized);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
async function sha256(value) {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}
function passkeySettings(env) {
  const rpID = typeof env.HOST_WEBAUTHN_RP_ID === 'string' ? env.HOST_WEBAUTHN_RP_ID.trim().toLowerCase() : '';
  const origin = typeof env.HOST_WEBAUTHN_ORIGIN === 'string' ? env.HOST_WEBAUTHN_ORIGIN.trim() : '';
  if (!rpID || !origin || rpID.length > 253) return null;
  try {
    const parsed = new URL(origin);
    if (parsed.origin !== origin || parsed.hostname.toLowerCase() !== rpID || parsed.username || parsed.password
      || parsed.pathname !== '/' || parsed.search || parsed.hash) return null;
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && rpID === 'localhost')) return null;
    return { rpID, origin };
  } catch { return null; }
}
async function pruneRateLimits(env, now = new Date()) {
  const cutoff = new Date(now.valueOf() - RATE_RETENTION_MS).toISOString();
  await env.DB.prepare('DELETE FROM host_login_limits WHERE window_started_at < ?').bind(cutoff).run();
}
async function reserveAttemptCounter(env, keyHash, limit, now = new Date()) {
  const nowIso = now.toISOString();
  const windowStart = new Date(now.valueOf() - LOCK_WINDOW_MS).toISOString();
  await env.DB.prepare(`INSERT INTO host_login_limits (email_hash, failed_attempts, window_started_at, locked_until)
    VALUES (?, 1, ?, NULL) ON CONFLICT(email_hash) DO UPDATE SET
    failed_attempts = CASE WHEN host_login_limits.window_started_at >= ? THEN host_login_limits.failed_attempts + 1 ELSE 1 END,
    window_started_at = CASE WHEN host_login_limits.window_started_at >= ? THEN host_login_limits.window_started_at ELSE excluded.window_started_at END,
    locked_until = NULL`).bind(keyHash, nowIso, windowStart, windowStart).run();
  // The increment is atomic in D1. Under concurrent requests, reading a newer
  // count can throttle early, but can never undercount parallel guesses.
  const row = await env.DB.prepare('SELECT failed_attempts FROM host_login_limits WHERE email_hash = ?').bind(keyHash).first();
  return Number(row?.failed_attempts || 0) <= limit;
}
export async function consumeHashedRateLimit(env, key, limit, now = new Date()) {
  await pruneRateLimits(env, now);
  return reserveAttemptCounter(env, await sha256(key), limit, now);
}
export async function consumeIpRateLimit(env, request, scope, limit, detail = '', now = new Date()) {
  // Cloudflare overwrites CF-Connecting-IP at its edge. Direct local requests
  // cannot authenticate a caller-supplied forwarding header, so use one bucket.
  let hostname = '';
  try { hostname = new URL(request.url).hostname.toLowerCase(); } catch {}
  const localRequest = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname);
  const ip = localRequest ? 'local-development' : request.headers.get('cf-connecting-ip')?.trim() || 'unknown';
  return consumeHashedRateLimit(env, `${scope}:${ip}:${detail}`, limit, now);
}
async function savePasskeyChallenge(env, { ceremony, challenge, partnerId = null, accountId = null, inviteId = null, userHandle = null }) {
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.valueOf() + CHALLENGE_MS).toISOString();
  const id = randomHex();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM host_passkey_challenges WHERE expires_at <= ?').bind(createdAt),
    env.DB.prepare(`INSERT INTO host_passkey_challenges
      (id, ceremony, challenge, partner_id, account_id, invite_id, user_handle, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, ceremony, challenge, partnerId, accountId, inviteId, userHandle, createdAt, expiresAt),
  ]);
  return id;
}
function validCredentialId(value) {
  return typeof value === 'string' && value.length <= 1024 && /^[A-Za-z0-9_-]+$/.test(value);
}
function credentialTransports(value) {
  try {
    const transports = JSON.parse(value || '[]');
    return Array.isArray(transports) ? transports.filter(item => typeof item === 'string') : [];
  } catch { return []; }
}
function getCookie(request) {
  const cookie = request.headers.get('cookie') || '';
  for (const part of cookie.split(';')) {
    const splitAt = part.indexOf('=');
    if (splitAt > 0 && part.slice(0, splitAt).trim() === COOKIE) return part.slice(splitAt + 1).trim();
  }
  return '';
}
function withSessionCookie(json, data, token, status = 200) {
  const response = json(data, status);
  response.headers.set('Set-Cookie', `${COOKIE}=${token}; Path=/; Max-Age=${SESSION_HOURS * 3600}; HttpOnly; Secure; SameSite=Strict`);
  return response;
}
function withoutSessionCookie(json, data) {
  const response = json(data);
  response.headers.set('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
  return response;
}
function baseProfile(profile) {
  return {
    id: profile.partner_id,
    businessName: profile.business_name,
    category: profile.business_category,
    specialty: profile.business_specialty,
    destination: profile.destination,
    website: profile.website,
    businessDescription: profile.business_description,
    listingTitle: profile.listing_title,
    listingCategory: profile.listing_category,
    listingSubcategory: profile.listing_subcategory,
    listingDestination: profile.listing_destination,
    listingDetail: profile.listing_detail,
    listingDescription: profile.listing_description,
    listingId: profile.listing_id || '',
    hostPersonName: profile.host_person_name || '',
    hostPhotoUrl: profile.host_photo_url || '',
    hostStory: profile.host_story || '',
    localTip: profile.local_tip || '',
    featuredStory: profile.featured_story || '',
    featuredVideoUrl: profile.featured_video_url || '',
    accountEmail: profile.email,
  };
}

export function createHostApi(deps) {
  const { json, text, readBody, sameOriginJsonRequest, validEmail, safeHttpUrl, PUBLIC_LISTING_ELIGIBILITY,
    validInquiryKey, findInquiryBySubmissionKey, replayInquiry, reviewAuthorization, BUSINESS_SPECIALTIES, LISTING_SUBCATEGORIES,
    sendInquiryConfirmation, pipelineStatus, legacyInquiryStatus } = deps;

  async function findHostSession(request, env) {
    const token = getCookie(request);
    if (!/^[a-f0-9]{64}$/i.test(token)) return null;
    const tokenHash = await sha256(token);
    const now = new Date().toISOString();
    return env.DB.prepare(`SELECT hs.token_hash, hs.account_id, hs.partner_id, ha.email, ha.webauthn_user_id,
        p.business_name, p.business_category, p.business_specialty, p.destination, p.website, p.business_description,
        p.listing_title, p.listing_category, p.listing_subcategory, p.listing_destination, p.listing_detail, p.listing_description,
        (SELECT l.id FROM listings l WHERE l.partner_submission_id = p.id AND l.status = 'published' AND l.is_placeholder = 0 LIMIT 1) AS listing_id,
        (SELECT l.host_person_name FROM listings l WHERE l.partner_submission_id = p.id AND l.status = 'published' AND l.is_placeholder = 0 LIMIT 1) AS host_person_name,
        (SELECT l.host_photo_url FROM listings l WHERE l.partner_submission_id = p.id AND l.status = 'published' AND l.is_placeholder = 0 LIMIT 1) AS host_photo_url,
        (SELECT l.host_story FROM listings l WHERE l.partner_submission_id = p.id AND l.status = 'published' AND l.is_placeholder = 0 LIMIT 1) AS host_story,
        (SELECT l.local_tip FROM listings l WHERE l.partner_submission_id = p.id AND l.status = 'published' AND l.is_placeholder = 0 LIMIT 1) AS local_tip,
        (SELECT l.featured_story FROM listings l WHERE l.partner_submission_id = p.id AND l.status = 'published' AND l.is_placeholder = 0 LIMIT 1) AS featured_story,
        (SELECT l.featured_video_url FROM listings l WHERE l.partner_submission_id = p.id AND l.status = 'published' AND l.is_placeholder = 0 LIMIT 1) AS featured_video_url
      FROM host_sessions hs
      JOIN host_accounts ha ON ha.id = hs.account_id
      JOIN partner_submissions p ON p.id = hs.partner_id
      WHERE hs.token_hash = ? AND hs.expires_at > ? AND p.request_type = 'new_business' AND p.status = 'approved'`)
      .bind(tokenHash, now).first();
  }

  async function issueSession(env, accountId, partnerId) {
    const token = randomHex();
    const tokenHash = await sha256(token);
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.valueOf() + SESSION_HOURS * 60 * 60 * 1000).toISOString();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM host_sessions WHERE expires_at <= ?').bind(nowIso),
      env.DB.prepare('INSERT INTO host_sessions (token_hash, account_id, partner_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
        .bind(tokenHash, accountId, partnerId, nowIso, expiresAt),
      env.DB.prepare(`DELETE FROM host_sessions WHERE account_id = ? AND token_hash NOT IN
        (SELECT token_hash FROM host_sessions WHERE account_id = ? ORDER BY created_at DESC LIMIT 5)`).bind(accountId, accountId),
    ]);
    return token;
  }

  async function hostProfile(env, session, request) {
    const profile = baseProfile(session);
    profile.businessPlan = await readBusinessPlan(env, session.partner_id);
    profile.featuredEntitled = hasFeaturedEntitlement(profile.businessPlan, env, request);
    profile.galleryPhotos = session.listing_id
      ? (await env.DB.prepare(`SELECT url, alt_text, attribution, license_url FROM media
          WHERE listing_id = ? AND submitted_by_host = 1 AND sort_order < ? ORDER BY sort_order, id`)
        .bind(session.listing_id, profile.featuredEntitled ? 6 : 3).all()).results || []
      : [];
    return profile;
  }

  const passkeyApi = createHostPasskeyApi({ json, text, readBody, sameOriginJsonRequest, passkeySettings,
    consumeIpRateLimit, consumeHashedRateLimit, findHostSession, issueSession, sha256, randomHex,
    base64UrlEncode, base64UrlDecode, savePasskeyChallenge, validCredentialId, credentialTransports, withSessionCookie });

  return async function handleHostApi(request, env, url) {
    const passkeyResponse = await passkeyApi(request, env, url);
    if (passkeyResponse) return passkeyResponse;
    const route = url.pathname;
    if (route === '/api/admin/host-invites' && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use the protected review page to issue a host invite.' }, 403);
      const authorization = await reviewAuthorization(request, env);
      if (!authorization.ok) return json({ error: authorization.error }, authorization.status);
      const settings = passkeySettings(env);
      if (!settings) return json({ error: 'Passkey sign-in is not configured for this exact site origin.' }, 503);
      let data;
      try { data = await readBody(request, 1000); } catch (error) { return json({ error: error.message }, 400); }
      if (Object.keys(data).some(key => !['profileId', 'verifiedContact'].includes(key)) || data.verifiedContact !== true) {
        return json({ error: 'Confirm independent business-contact verification before issuing access.' }, 400);
      }
      const profileId = text(data.profileId, 36);
      if (!/^[a-f0-9-]{36}$/i.test(profileId)) return json({ error: 'Choose an approved business profile.' }, 400);
      const profile = await env.DB.prepare(`SELECT id, business_name, contact_email FROM partner_submissions
        WHERE id = ? AND request_type = 'new_business' AND status = 'approved'`)
        .bind(profileId).first();
      if (!profile || !validEmail(profile.contact_email, 254)) return json({ error: 'Only an approved business with a valid contact email can receive a host invite.' }, 409);
      const token = randomHex();
      const now = new Date();
      const nowIso = now.toISOString();
      const expiresAt = new Date(now.valueOf() + INVITE_HOURS * 60 * 60 * 1000).toISOString();
      const inviteId = crypto.randomUUID();
      await env.DB.batch([
        env.DB.prepare('DELETE FROM host_invites WHERE partner_id = ? AND redeemed_at IS NULL').bind(profileId),
        env.DB.prepare(`INSERT INTO host_invites (id, partner_id, email, token_hash, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?)`)
          .bind(inviteId, profileId, profile.contact_email.toLowerCase(), await sha256(token), nowIso, expiresAt),
      ]);
      return json({ ok: true, businessName: profile.business_name, email: profile.contact_email, expiresAt,
        inviteUrl: `${settings.origin}/host-login#invite=${token}` }, 201);
    }

    if ((route === '/api/host/activate' || route === '/api/host/login') && request.method === 'POST') {
      return json({ error: 'Password activation and sign-in are disabled. Use a reviewer-issued invitation and passkey.' }, 410);
    }

    if (route === '/api/host/session' && request.method === 'GET') {
      const session = await findHostSession(request, env);
      return session ? json({ authenticated: true, profile: await hostProfile(env, session, request) }) : json({ error: 'Host sign-in is required.' }, 401);
    }

    if (route === '/api/host/business-plan' && request.method === 'GET') {
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      const plan = await readBusinessPlan(env, session.partner_id);
      return json({ plan, plans: BUSINESS_PLANS, localMockAvailable: localMockBillingEnabled(env, request), realBillingEnabled: false,
        message: 'Plan selection is a local mock only. No Stripe account, checkout, payment, or charge is connected.' });
    }

    if (route === '/api/host/business-plan' && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use your authenticated host portal to preview a plan.' }, 403);
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      if (!localMockBillingEnabled(env, request)) return json({ error: 'Business plan changes are disabled here. Real billing is not configured.' }, 503);
      let data;
      try { data = await readBody(request, 500); } catch (error) { return json({ error: error.message }, 400); }
      if (Object.keys(data).some(key => key !== 'tier') || !BUSINESS_PLANS.some(plan => plan.id === data.tier)) {
        return json({ error: 'Choose one of the available business plans.' }, 400);
      }
      const isFree = data.tier === 'free_profile';
      const now = new Date().toISOString();
      await env.DB.prepare(`INSERT INTO business_plan_subscriptions (partner_id, plan_tier, subscription_status, billing_mode, updated_at)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(partner_id) DO UPDATE SET plan_tier = excluded.plan_tier,
          subscription_status = excluded.subscription_status, billing_mode = excluded.billing_mode, updated_at = excluded.updated_at`)
        .bind(session.partner_id, data.tier, isFree ? 'free' : 'mock_active', isFree ? 'none' : 'local_mock', now).run();
      return json({ ok: true, plan: await readBusinessPlan(env, session.partner_id),
        message: isFree ? 'Free Profile selected in this local preview; no billing action occurred.' : 'Plan preview changed locally only; no billing action occurred.' });
    }

    if (route === '/api/host/analytics' && request.method === 'GET') {
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      const plan = await readBusinessPlan(env, session.partner_id);
      if (!hasFeaturedEntitlement(plan, env, request)) return json({ error: 'Consent-based listing analytics are a labelled Featured Profile feature.' }, 403);
      if (!session.listing_id) return json({ periodDays: 90, views: 0, days: [], message: 'No published listing is available for analytics.' });
      const cutoff = new Date(Date.now() - 89 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const { results } = await env.DB.prepare(`SELECT day, view_count FROM listing_analytics_daily_counts
        WHERE listing_id = ? AND day >= ? ORDER BY day DESC LIMIT 90`).bind(session.listing_id, cutoff).all();
      const days = (results || []).map(row => ({ day: row.day, views: Number(row.view_count || 0) }));
      return json({ periodDays: 90, views: days.reduce((sum, row) => sum + row.views, 0), days,
        message: 'Counts include only consented listing views. No visitor identities or individual browsing histories are available.' });
    }

    if (route === '/api/host/logout' && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use the host portal to sign out.' }, 403);
      const token = getCookie(request);
      if (/^[a-f0-9]{64}$/i.test(token)) await env.DB.prepare('DELETE FROM host_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
      return withoutSessionCookie(json, { ok: true });
    }

    if (route === '/api/host/listing' && request.method === 'GET') {
      const session = await findHostSession(request, env);
      return session ? json({ profile: await hostProfile(env, session, request) }) : json({ error: 'Host sign-in is required.' }, 401);
    }

    if (route === '/api/host/listing' && request.method === 'PATCH') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use the host portal to update your listing.' }, 403);
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      let data;
      try { data = await readBody(request, 12_000); } catch (error) { return json({ error: error.message }, 400); }
      const photoFields = Array.from({ length: 6 }, (_, index) => [`photoUrl${index + 1}`, `photoAlt${index + 1}`, `photoAttribution${index + 1}`, `photoLicense${index + 1}`]).flat();
      const allowed = new Set(['businessName', 'destination', 'website', 'businessDescription', 'listingTitle', 'listingSubcategory', 'listingDestination', 'listingDetail', 'listingDescription', 'hostPersonName', 'hostPhotoUrl', 'hostStory', 'localTip', 'featuredStory', 'featuredVideoUrl', ...photoFields]);
      if (Object.keys(data).some(key => !allowed.has(key))) return json({ error: 'Only your approved business profile and listing fields can be changed.' }, 400);
      const businessName = text(data.businessName, 120);
      const destination = text(data.destination, 120);
      const website = safeHttpUrl(data.website, 300);
      const businessDescription = text(data.businessDescription, 1400);
      const listingTitle = text(data.listingTitle, 120);
      const listingSubcategory = text(data.listingSubcategory, 40);
      const listingDestination = text(data.listingDestination, 120) || destination;
      const listingDetail = text(data.listingDetail, 700);
      const listingDescription = text(data.listingDescription, 1400);
      const hostPersonName = text(data.hostPersonName, 120);
      const hostPhotoUrl = safeHttpUrl(data.hostPhotoUrl, 1000);
      const hostStory = text(data.hostStory, 1400);
      const plan = await readBusinessPlan(env, session.partner_id);
      const featuredEnabled = hasFeaturedEntitlement(plan, env, request);
      const photoLimit = featuredEnabled ? 6 : 3;
      const localTip = text(data.localTip ?? session.local_tip, 500);
      const featuredStory = text(data.featuredStory ?? session.featured_story, 1800);
      const featuredVideoUrl = safeHttpUrl(data.featuredVideoUrl ?? session.featured_video_url, 1000);
      if (!featuredEnabled && (data.featuredStory || data.featuredVideoUrl)) return json({ error: 'A Featured Profile local mock is required to propose the paid story or video-link feature.' }, 403);
      if (featuredVideoUrl === null || (featuredVideoUrl && new URL(featuredVideoUrl).protocol !== 'https:')) return json({ error: 'Featured video links must be valid HTTPS URLs; video uploads and embeds are not supported.' }, 400);
      const photos = [];
      for (let index = 1; index <= 6; index += 1) {
        const urlInput = text(data[`photoUrl${index}`], 1000);
        const altText = text(data[`photoAlt${index}`], 180);
        const attribution = text(data[`photoAttribution${index}`], 180);
        const licenseUrlInput = text(data[`photoLicense${index}`], 1000);
        const photoUrl = safeHttpUrl(urlInput, 1000);
        const licenseUrl = safeHttpUrl(licenseUrlInput, 1000);
        if (photoUrl === null || licenseUrl === null) return json({ error: 'Gallery photo and license links must be valid HTTPS URLs.' }, 400);
        if (index > photoLimit && (urlInput || altText || attribution || licenseUrlInput)) return json({ error: 'Up to three proposed photos are available on Free Profile; six require the Featured Profile local mock.' }, 403);
        if (urlInput || altText || attribution || licenseUrlInput) {
          if (!photoUrl || !altText || altText.length < 5 || !attribution || !licenseUrl
            || new URL(photoUrl).protocol !== 'https:' || new URL(licenseUrl).protocol !== 'https:') {
            return json({ error: `Complete photo ${index} with an HTTPS image URL, descriptive alt text, source attribution, and HTTPS license URL, or clear all its fields.` }, 400);
          }
          photos.push({ url: photoUrl, altText, attribution, licenseUrl });
        }
      }
      if (businessName.length < 2 || destination.length < 2 || businessDescription.length < 30) return json({ error: 'Enter a business name, destination, and description of at least 30 characters.' }, 400);
      if (website === null) return json({ error: 'Enter a valid http:// or https:// business website, or leave it blank.' }, 400);
      if (hostPhotoUrl === null || (hostPhotoUrl && new URL(hostPhotoUrl).protocol !== 'https:')) return json({ error: 'Enter a valid HTTPS portrait URL, or leave it blank.' }, 400);
      if (localTip.length > 500) return json({ error: 'Keep the Local tip under 500 characters.' }, 400);
      const hasHostProfile = Boolean(hostPersonName || hostPhotoUrl || hostStory);
      if (hasHostProfile && (hostPersonName.length < 2 || !hostPhotoUrl || hostStory.length < 40)) {
        return json({ error: 'A public host profile needs the host’s name, an HTTPS portrait URL, and a story of at least 40 characters. Clear all three to remove it.' }, 400);
      }
      if (hasHostProfile && !session.listing_id) return json({ error: 'A public host profile can only be attached to your own published, non-placeholder listing.' }, 409);
      if (photos.length && !session.listing_id) return json({ error: 'Photos can only be proposed for your own published, non-placeholder listing.' }, 409);
      if ((featuredStory || featuredVideoUrl) && !session.listing_id) return json({ error: 'Featured story and video-link proposals require your own published, non-placeholder listing.' }, 409);
      if (listingTitle) {
        if (listingTitle.length < 3 || !LISTING_SUBCATEGORIES[session.business_category]?.has(listingSubcategory)
          || listingDestination.length < 2 || listingDetail.length < 20 || listingDescription.length < 40) {
          return json({ error: 'For a listing, include a valid category-specific type, location, 20+ characters of detail, and 40+ characters of description.' }, 400);
        }
      } else if (listingSubcategory || data.listingDestination || listingDetail || listingDescription) {
        return json({ error: 'Clear the title and all listing details together, or complete every required listing field.' }, 400);
      }
      const pending = await env.DB.prepare(`SELECT id FROM partner_profile_changes WHERE partner_id = ? AND status = 'pending_review'`)
        .bind(session.partner_id).first();
      if (pending) return json({ error: 'A profile update is already waiting for Luxentia review. You can submit another change after it is reviewed.' }, 409);
      const now = new Date().toISOString();
      const payload = {
        businessName, category: session.business_category, destination, website, businessDescription,
        listingTitle, listingSubcategory, listingDestination: listingTitle ? listingDestination : '',
        listingDetail: listingTitle ? listingDetail : '', listingDescription: listingTitle ? listingDescription : '',
        hostPersonName, hostPhotoUrl: hostPhotoUrl || '', hostStory, localTip, featuredStory, featuredVideoUrl: featuredVideoUrl || '', photoLimit, photos,
      };
      const changeId = crypto.randomUUID();
      try {
        await env.DB.prepare(`INSERT INTO partner_profile_changes (id, partner_id, account_id, payload_json, status, created_at)
          SELECT ?, ?, ?, ?, 'pending_review', ? WHERE EXISTS (
            SELECT 1 FROM partner_submissions WHERE id = ? AND request_type = 'new_business' AND status = 'approved')`)
          .bind(changeId, session.partner_id, session.account_id, JSON.stringify(payload), now, session.partner_id).run();
      } catch {
        return json({ error: 'A profile update is already waiting for review, or this approved host profile is no longer available.' }, 409);
      }
      return json({ ok: true, submittedForReview: true, changeId, createdAt: now,
        message: 'Your update is saved privately and will appear publicly only after Luxentia review.' });
    }

    if (route === '/api/host/profile-changes' && request.method === 'GET') {
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      const { results } = await env.DB.prepare(`SELECT id, status, reviewer_note, created_at, reviewed_at
        FROM partner_profile_changes WHERE partner_id = ? ORDER BY created_at DESC LIMIT 10`).bind(session.partner_id).all();
      return json({ changes: results || [] });
    }

    if (route === '/api/host/inquiries' && request.method === 'GET') {
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      const { results } = await env.DB.prepare(`SELECT id, name, email, destination, timing, notes, consent_at, status, pipeline_status, created_at, reviewed_at
        FROM inquiries WHERE partner_id = ? ORDER BY created_at DESC LIMIT 100`).bind(session.partner_id).all();
      const inquiries = (results || []).map(item => ({ ...item, status: pipelineStatus(item) }));
      const counts = { total: inquiries.length, new: 0, in_progress: 0, replied: 0, closed: 0 };
      for (const item of inquiries) counts[item.status] += 1;
      return json({ inquiries, counts });
    }

    const hostInquiryMatch = route.match(/^\/api\/host\/inquiries\/([a-f0-9-]{36})$/i);
    if (hostInquiryMatch && request.method === 'PATCH') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use your host portal to update an inquiry.' }, 403);
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      let data;
      try { data = await readBody(request, 1000); } catch (error) { return json({ error: error.message }, 400); }
      const suppliedStatus = text(data.status, 16);
      const status = suppliedStatus === 'contacted' ? 'in_progress' : suppliedStatus;
      if (Object.keys(data).some(key => key !== 'status') || !['new', 'in_progress', 'closed'].includes(status)) return json({ error: 'Choose new, in progress, or closed.' }, 400);
      const now = new Date().toISOString();
      const storedStatus = legacyInquiryStatus(status);
      const results = await env.DB.batch([
        env.DB.prepare(`UPDATE inquiries SET status = ?, pipeline_status = ?, host_updated_at = ?,
          host_response_at = CASE WHEN ? = 'in_progress' THEN COALESCE(host_response_at, ?) ELSE host_response_at END
        WHERE id = ? AND partner_id = ?`)
          .bind(storedStatus, status, now, status, now, hostInquiryMatch[1], session.partner_id),
        env.DB.prepare(`UPDATE review_invites SET revoked_at = ? WHERE inquiry_id = ?
          AND redeemed_at IS NULL AND revoked_at IS NULL AND ? != 'closed'
          AND EXISTS (SELECT 1 FROM inquiries q WHERE q.id = review_invites.inquiry_id
            AND q.partner_id = ? AND q.status = ?)`)
          .bind(now, hostInquiryMatch[1], storedStatus, session.partner_id, storedStatus),
      ]);
      if (Number(results?.[0]?.meta?.changes || 0) !== 1) return json({ error: 'This inquiry was not found in your business account.' }, 404);
      return json({ ok: true, status, updatedAt: now });
    }

    if (route === '/api/host/review-invites' && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use your host portal to issue a review invitation.' }, 403);
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      if (!session.listing_id) return json({ error: 'A published, non-placeholder listing is required.' }, 409);
      let data;
      try { data = await readBody(request, 2000); } catch (error) { return json({ error: error.message }, 400); }
      if (text(data.listingId, 100) !== session.listing_id) return json({ error: 'That listing is not available to this host.' }, 404);
      const result = await createReviewInvite(env, request, data, { text, partnerId: session.partner_id, invitedBy: 'host' });
      if (result.error) return json({ error: result.error }, result.status || 400);
      return json(result, 201);
    }

    if (route === '/api/host/reviews' && request.method === 'GET') {
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      const { results } = await env.DB.prepare(`SELECT r.id, r.body, r.rating, r.created_at, l.title AS listing_title,
          rr.body AS reply_body, rr.created_at AS reply_created_at
        FROM reviews r JOIN listings l ON l.id = r.listing_id
        LEFT JOIN review_replies rr ON rr.review_id = r.id
        WHERE r.partner_id = ? AND l.partner_submission_id = ? AND r.status = 'approved' AND r.verified_at IS NOT NULL
        ORDER BY r.created_at DESC LIMIT 100`).bind(session.partner_id, session.partner_id).all();
      return json({ reviews: (results || []).map(row => ({ id: row.id, body: row.body, rating: Number(row.rating),
        createdAt: row.created_at, listingTitle: row.listing_title,
        reply: row.reply_body ? { body: row.reply_body, createdAt: row.reply_created_at } : null })) });
    }

    const hostReviewReplyMatch = route.match(/^\/api\/host\/reviews\/([a-f0-9-]{36})\/reply$/i);
    if (hostReviewReplyMatch && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use your host portal to post a public reply.' }, 403);
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      let data;
      try { data = await readBody(request, 2000); } catch (error) { return json({ error: error.message }, 400); }
      if (Object.keys(data).some(key => key !== 'body')) return json({ error: 'Only a public reply is accepted.' }, 400);
      const body = text(data.body, 1500);
      if (body.length < 5) return json({ error: 'Write a reply of at least five characters.' }, 400);
      const review = await env.DB.prepare(`SELECT r.id FROM reviews r JOIN listings l ON l.id = r.listing_id
        WHERE r.id = ? AND r.partner_id = ? AND l.partner_submission_id = ?
          AND r.status = 'approved' AND r.verified_at IS NOT NULL`)
        .bind(hostReviewReplyMatch[1], session.partner_id, session.partner_id).first();
      if (!review) return json({ error: 'That approved verified-stay review is not available to this host.' }, 404);
      const existing = await env.DB.prepare('SELECT id FROM review_replies WHERE review_id = ?').bind(review.id).first();
      if (existing) return json({ error: 'A public reply has already been posted for this review and cannot be edited or replaced.' }, 409);
      const now = new Date().toISOString();
      try {
        await env.DB.prepare(`INSERT INTO review_replies (id, review_id, partner_id, body, created_at) VALUES (?, ?, ?, ?, ?)`)
          .bind(crypto.randomUUID(), review.id, session.partner_id, body, now).run();
      } catch {
        return json({ error: 'A public reply has already been posted for this review.' }, 409);
      }
      return json({ ok: true, reply: { body, createdAt: now } }, 201);
    }

    const listingInquiryMatch = route.match(/^\/api\/listings\/([a-f0-9-]{36})\/inquiries$/i);
    const detailInquiryMatch = route.match(/^\/api\/directory\/listings\/([a-z0-9-]{1,100})\/inquiries$/i);
    if ((listingInquiryMatch || detailInquiryMatch) && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use the Luxentia listing inquiry form to contact a business.' }, 403);
      let data;
      try { data = await readBody(request, 6000); } catch (error) { return json({ error: error.message }, 400); }
      if (text(data.websiteHoneypot, 200)) return json({ ok: true, message: 'Thank you. Your inquiry has been received.' }, 202);
      const allowed = new Set(['name', 'email', 'timing', 'notes', 'consent', 'websiteHoneypot', 'submissionKey',
        'checkIn', 'checkOut', 'preferredDate', 'partySize']);
      if (Object.keys(data).some(key => !allowed.has(key))) return json({ error: 'Please submit the directory inquiry form.' }, 400);
      for (const key of ['checkIn', 'checkOut', 'preferredDate', 'partySize']) {
        if (Object.hasOwn(data, key) && typeof data[key] !== 'string') return json({ error: 'Please submit valid trip details.' }, 400);
      }
      const submissionKey = data.submissionKey === undefined ? '' : text(data.submissionKey, 36);
      if (data.submissionKey !== undefined && !validInquiryKey(submissionKey)) return json({ error: 'Please refresh the form and try again.' }, 400);
      const profile = listingInquiryMatch
        ? await env.DB.prepare(`SELECT p.id AS partner_id, b.name AS business_name, l.id AS listing_id, l.title AS listing_title, l.type
          FROM partner_submissions p
          JOIN listings l ON l.partner_submission_id = p.id AND l.status = 'published' AND l.is_placeholder = 0
          JOIN businesses b ON b.id = l.business_id AND b.status = 'approved' AND b.is_placeholder = 0
            AND b.partner_submission_id = p.id
          WHERE p.id = ? AND p.request_type = 'new_business' AND p.status = 'approved' AND p.listing_title != ''
            AND ${PUBLIC_LISTING_ELIGIBILITY}`)
          .bind(listingInquiryMatch[1]).first()
        : await env.DB.prepare(`SELECT p.id AS partner_id, b.name AS business_name, l.id AS listing_id, l.title AS listing_title, l.type
          FROM listings l
          JOIN businesses b ON b.id = l.business_id AND b.status = 'approved' AND b.is_placeholder = 0
          LEFT JOIN partner_submissions p ON p.id = l.partner_submission_id
          WHERE l.slug = ? AND l.status = 'published' AND l.is_placeholder = 0
            AND ${PUBLIC_LISTING_ELIGIBILITY}`)
          .bind(detailInquiryMatch[1]).first();
      if (!profile) return json({ error: 'That approved listing is not available.' }, 404);
      const name = text(data.name, 80);
      const email = text(data.email, 254).toLowerCase();
      const timing = text(data.timing, 60);
      const requestNotes = buildListingInquiryNotes({
        listingType: profile.type,
        checkIn: text(data.checkIn, 10), checkOut: text(data.checkOut, 10),
        preferredDate: text(data.preferredDate, 10), partySize: text(data.partySize, 2),
        message: text(data.notes, 1300),
      });
      if (!requestNotes.ok) return json({ error: requestNotes.error }, 400);
      const notes = text(requestNotes.notes, 1500);
      if (data.consent !== true) return json({ error: 'Please confirm that your contact details, message, and any requested dates or party size may be stored for this inquiry and shared with an approved host account where connected.' }, 400);
      if (name.length < 2 || !validEmail(email, 254)) return json({ error: 'Enter your name and a valid email address.' }, 400);
      const partnerId = profile.partner_id || null;
      const submitted = { name, email, destination: profile.listing_title, timing, notes, partnerId };
      const visibility = partnerId
        ? 'It remains available to the approved host account for this listing and to authorized Luxentia reviewers.'
        : 'It remains in Luxentia’s private concierge inbox; no host account is connected to this listing.';
      const duplicateMessage = `${visibility} No availability was checked and no booking, email to the host, or payment was created.`;
      if (submissionKey) {
        const existing = await findInquiryBySubmissionKey(env, submissionKey);
        if (existing) return replayInquiry(existing, submitted, duplicateMessage, { businessName: profile.business_name });
      }
      const now = new Date();
      if (!await consumeIpRateLimit(env, request, 'directory-inquiry-ip', DIRECTORY_IP_LIMIT, '', now)) return json({ error: 'Too many inquiries from this network. Please try again later.' }, 429);
      if (!await consumeIpRateLimit(env, request, 'directory-listing', DIRECTORY_LISTING_LIMIT, partnerId || profile.listing_id, now)) return json({ error: 'Too many recent inquiries for this listing. Please try again later.' }, 429);
      const id = crypto.randomUUID();
      const nowIso = now.toISOString();
      const eligibleListing = `FROM listings l
        JOIN businesses b ON b.id = l.business_id AND b.status = 'approved' AND b.is_placeholder = 0
        LEFT JOIN partner_submissions p ON p.id = l.partner_submission_id
        WHERE l.id = ? AND p.id IS ? AND l.status = 'published' AND l.is_placeholder = 0
          AND ${PUBLIC_LISTING_ELIGIBILITY}`;
      const insert = submissionKey
        ? env.DB.prepare(`INSERT OR IGNORE INTO inquiries (id, name, email, destination, timing, notes, consent_at, created_at, partner_id, intake_key)
          SELECT ?, ?, ?, l.title, ?, ?, ?, ?, p.id, ? ${eligibleListing}`)
        : env.DB.prepare(`INSERT INTO inquiries (id, name, email, destination, timing, notes, consent_at, created_at, partner_id)
          SELECT ?, ?, ?, l.title, ?, ?, ?, ?, p.id ${eligibleListing}`);
      const inserted = submissionKey
        ? await insert.bind(id, name, email, timing, notes, nowIso, nowIso, submissionKey, profile.listing_id, partnerId).run()
        : await insert.bind(id, name, email, timing, notes, nowIso, nowIso, profile.listing_id, partnerId).run();
      if (submissionKey && inserted.meta?.changes !== 1) {
        const existing = await findInquiryBySubmissionKey(env, submissionKey);
        if (existing) return replayInquiry(existing, submitted, duplicateMessage, { businessName: profile.business_name });
        return json({ error: 'That approved listing is not available.' }, 404);
      }
      if (!submissionKey && inserted.meta?.changes !== 1) return json({ error: 'That approved listing is not available.' }, 404);
      const emailConfirmation = await sendInquiryConfirmation(env, { id, name, email, destination: profile.listing_title });
      return json({ ok: true, reference: id, status: 'new', businessName: profile.business_name, emailConfirmation: emailConfirmation.status,
        message: `Your request is in Luxentia’s private inquiry queue. ${visibility} No live availability was checked; this is not a reservation, booking confirmation, or payment.` }, 201);
    }

    return null;
  };
}
