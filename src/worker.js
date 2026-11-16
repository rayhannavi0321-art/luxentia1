import { createHostApi, consumeIpRateLimit } from './host-auth.js';
import { buildPartnerDraftStatements, createDirectoryApi, PUBLIC_LISTING_ELIGIBILITY, syncClaimedPartner } from './directory-api.js';
import { configuredSupabase, travelerAuthConfig } from './traveler-auth-config.js';
import { createTravelerApi, resolveTravelerIdentity } from './traveler-api.js';
import { createNewsletterApi } from './newsletter-api.js';
import { createReviewApi } from './review-api.js';
import { sendTransactionalEmail } from './email-sender.js';
import { hasFeaturedEntitlement, readBusinessPlan } from './business-plan.js';
import { createJournalApi } from './journal-api.js';

const DESTINATIONS = [
  { slug: 'amalfi-coast', name: 'Amalfi Coast', country: 'Italy', category: 'Coastal retreat', blurb: 'Sea, soul & slow days' },
  { slug: 'maldives', name: 'The Maldives', country: 'Indian Ocean', category: 'Island hideaway', blurb: 'A world of your own' },
  { slug: 'ubud-bali', name: 'Ubud, Bali', country: 'Indonesia', category: 'Wild and wonderful', blurb: 'Stillness in the green' },
  { slug: 'kyoto', name: 'Kyoto', country: 'Japan', category: 'Culture & cuisine', blurb: 'Quiet rituals & old-world grace' },
  { slug: 'santorini', name: 'Santorini', country: 'Greece', category: 'Coastal retreat', blurb: 'Whitewashed villages & blue horizons' },
  { slug: 'marrakech', name: 'Marrakech', country: 'Morocco', category: 'Culture & cuisine', blurb: 'Courtyard calm & souk colour' },
  { slug: 'safari-kenya', name: 'Masai Mara', country: 'Kenya', category: 'Wild and wonderful', blurb: 'Open skies, unforgettable wildlife' },
  { slug: 'seychelles', name: 'Seychelles', country: 'Indian Ocean', category: 'Island hideaway', blurb: 'Granite coves & quiet shores' },
  { slug: 'tuscany', name: 'Tuscany', country: 'Italy', category: 'Culture & cuisine', blurb: 'Hill towns, gardens & long lunches' },
  { slug: 'rajasthan', name: 'Rajasthan', country: 'India', category: 'Culture & cuisine', blurb: 'Palaces, desert light & living history' },
];
const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const SITEMAP_ORIGIN = 'https://luxentia.getluxentia.workers.dev';
const SITEMAP_BASE_PATHS = ['/', '/about', '/contact', '/faq', '/cookies', '/accessibility', '/partners', '/how-we-choose'];
const UUID_RE = /^[a-f0-9-]{36}$/i;
const NOTEBOOK_SECRET_RE = /^[a-f0-9]{64}$/i;
const INQUIRY_KEY_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const BUSINESS_CATEGORIES = new Set(['real_estate', 'tourism_company', 'small_business']);
const LEGACY_TRIP_IDEAS = {
  'scenic-boat-tour': { title: 'Winter Park Scenic Boat Tour', type: 'Experience' },
  'rock-springs-kayaking': { title: 'Get Up And Go Kayaking: Rock Springs', type: 'Experience' },
  'floridays-resort': { title: 'Floridays Resort Orlando', type: 'Stay' },
  'waldorf-astoria': { title: 'Waldorf Astoria Orlando', type: 'Stay' },
};
const BUSINESS_SPECIALTIES = {
  real_estate: new Set(['agency', 'property_manager', 'developer', 'owner_operator', 'other']),
  tourism_company: new Set(['tour_operator', 'local_guide', 'destination_management', 'adventure_operator', 'transport', 'travel_planner', 'other']),
  small_business: new Set(['dining', 'wellness', 'artisan_retail', 'food_producer', 'cultural_venue', 'local_service', 'other']),
};
const LISTING_SUBCATEGORIES = {
  real_estate: new Set(['stay', 'home', 'villa', 'project', 'land', 'other']),
  tourism_company: new Set(['guided_tour', 'culture', 'food_drink', 'nature_adventure', 'wellness', 'transport', 'other']),
  small_business: new Set(['dining', 'wellness', 'craft_retail', 'food_drink', 'workshop_class', 'cultural_experience', 'local_service', 'other']),
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https: https://tile.openstreetmap.org; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
};

function securityHeaders(env = {}) {
  const headers = { ...SECURITY_HEADERS };
  const supabase = configuredSupabase(env);
  if (supabase) headers['Content-Security-Policy'] = SECURITY_HEADERS['Content-Security-Policy'].replace("connect-src 'self'", `connect-src 'self' ${supabase.url}`);
  return headers;
}
function secureResponse(response, env, request) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(securityHeaders(env))) headers.set(name, value);
  if (new URL(request.url).protocol === 'https:') headers.set('Strict-Transport-Security', 'max-age=31536000');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
function sitemapFlag(value) {
  if (value === true || value === 1) return true;
  return typeof value === 'string' && ['1', 'true', 'yes', 'on', 'noindex'].includes(value.trim().toLowerCase());
}
function explicitlyFalse(value) {
  if (value === false || value === 0) return true;
  return typeof value === 'string' && ['0', 'false', 'no', 'off'].includes(value.trim().toLowerCase());
}
function sitemapIndexable(row) {
  if (!row || sitemapFlag(row.is_placeholder)) return false;
  if (Object.hasOwn(row, 'status') && String(row.status || '').trim().toLowerCase() !== 'published') return false;
  for (const key of ['noindex', 'no_index', 'is_noindex', 'is_no_index']) {
    if (sitemapFlag(row[key])) return false;
  }
  for (const key of ['indexable', 'is_indexable']) {
    if (Object.hasOwn(row, key) && row[key] !== null && explicitlyFalse(row[key])) return false;
  }
  for (const key of ['robots', 'meta_robots', 'robots_directive', 'meta_robots_directive']) {
    if (typeof row[key] === 'string' && /(?:^|[\s,])noindex(?:$|[\s,])/i.test(row[key])) return false;
  }
  return true;
}
function hasSubstantiveDescription(row, minimum = 120) {
  return typeof row?.description === 'string' && row.description.trim().length >= minimum;
}
function listingIndexable(row) {
  return sitemapIndexable(row) && row.status === 'published' && Number(row.is_placeholder || 0) === 0
    && hasSubstantiveDescription(row);
}
function destinationIndexable(row) {
  return sitemapIndexable(row) && hasSubstantiveDescription(row) && Number(row.real_listing_count || 0) > 0;
}
function xmlEscape(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  })[character]);
}
function sitemapResponse(paths, status = 200, method = 'GET') {
  const urls = paths.map(path => `<url><loc>${xmlEscape(new URL(path, SITEMAP_ORIGIN).href)}</loc></url>`).join('\n  ');
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ${urls}\n</urlset>`;
  const headers = new Headers({ ...securityHeaders(), 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
  if (status === 405) headers.set('Allow', 'GET, HEAD');
  return new Response(method === 'HEAD' ? null : body, { status, headers });
}
async function dynamicSitemap(env, method) {
  const [destinationResult, listingResult, journalResult] = await Promise.all([
    env.DB.prepare(`SELECT d.*,
      (SELECT COUNT(*) FROM listings l LEFT JOIN businesses b ON b.id = l.business_id
        WHERE l.destination_id = d.id AND l.status = 'published' AND l.is_placeholder = 0
          AND ${PUBLIC_LISTING_ELIGIBILITY}) AS real_listing_count
      FROM destinations d ORDER BY d.slug`).all(),
    env.DB.prepare(`SELECT l.* FROM listings l LEFT JOIN businesses b ON b.id = l.business_id
      WHERE l.status = 'published' AND ${PUBLIC_LISTING_ELIGIBILITY} ORDER BY l.slug`).all(),
    env.DB.prepare(`SELECT slug, status, is_placeholder, published_at FROM journal_articles
      WHERE status = 'published' AND is_placeholder = 0 AND published_at IS NOT NULL ORDER BY slug`).all(),
  ]);
  const paths = [...SITEMAP_BASE_PATHS];
  const destinations = (destinationResult.results || []).filter(destinationIndexable);
  const publishedListings = (listingResult.results || []).filter(row => sitemapIndexable(row)
    && row.status === 'published' && Number(row.is_placeholder || 0) === 0);
  const listings = publishedListings.filter(listingIndexable);
  const articles = (journalResult.results || []).filter(sitemapIndexable);
  if (publishedListings.length) paths.push('/directory');
  if (articles.length) paths.push('/journal');
  for (const destination of destinations) {
    if (typeof destination.slug !== 'string' || !destination.slug) continue;
    paths.push(`/destinations/${encodeURIComponent(destination.slug)}`);
  }
  for (const listing of listings) {
    if (!['stay', 'experience', 'dining', 'tour'].includes(listing.type)
      || typeof listing.slug !== 'string' || !listing.slug) continue;
    const collection = listing.type === 'stay' ? 'stays' : 'experiences';
    paths.push(`/${collection}/${encodeURIComponent(listing.slug)}`);
  }
  for (const article of articles) {
    if (typeof article.slug !== 'string' || !article.slug) continue;
    paths.push(`/journal/${encodeURIComponent(article.slug)}`);
  }
  return sitemapResponse(paths, 200, method);
}
async function detailSeo(env, routeMatch) {
  const [, collection, slug] = routeMatch;
  try {
    if (collection === 'journal') {
      const row = await env.DB.prepare(`SELECT * FROM journal_articles
        WHERE slug = ? AND status = 'published' AND is_placeholder = 0 AND published_at IS NOT NULL`).bind(slug).first();
      return { found: Boolean(row), robots: row ? 'index, follow' : 'noindex, follow', canonicalPath: `/journal/${encodeURIComponent(slug)}`, row };
    }
    if (collection === 'destinations') {
      const row = await env.DB.prepare(`SELECT d.*,
        (SELECT COUNT(*) FROM listings l LEFT JOIN businesses b ON b.id = l.business_id
          WHERE l.destination_id = d.id AND l.status = 'published' AND l.is_placeholder = 0
            AND ${PUBLIC_LISTING_ELIGIBILITY}) AS real_listing_count
        FROM destinations d WHERE d.slug = ?`).bind(slug).first();
      return { found: Boolean(row), robots: destinationIndexable(row) ? 'index, follow' : 'noindex, follow',
        canonicalPath: `/destinations/${encodeURIComponent(slug)}`, row };
    }
    const row = await env.DB.prepare(`SELECT l.*, b.name AS business_name, d.name AS destination_name FROM listings l
      LEFT JOIN businesses b ON b.id = l.business_id LEFT JOIN destinations d ON d.id = l.destination_id
      WHERE l.slug = ? AND l.status = 'published' AND ${PUBLIC_LISTING_ELIGIBILITY}`).bind(slug).first();
    const canonicalCollection = row ? (row.type === 'stay' ? 'stays' : 'experiences') : collection;
    const canonicalPath = `/${canonicalCollection}/${encodeURIComponent(row?.slug || slug)}`;
    const isCorrectCollection = row && collection === canonicalCollection;
    return { found: Boolean(row), robots: listingIndexable(row) && isCorrectCollection ? 'index, follow' : 'noindex, follow', canonicalPath, row };
  } catch {
    return { found: null, robots: 'noindex, follow', canonicalPath: `/${collection}/${encodeURIComponent(slug)}` };
  }
}
function renderListingDetail(template, row, canonicalUrl, robots) {
  const name = text(row.title, 180) || 'A Luxentia place';
  const description = text(row.description, 1800) || text(row.summary, 280) || 'A published Luxentia directory listing.';
  const summary = text(row.summary, 280) || description.slice(0, 240);
  const schema = JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebPage', name,
    description: summary, url: canonicalUrl, about: { '@type': 'Thing', name } }).replace(/</g, '\\u003c');
  const destination = text(row.destination_name || row.location_name, 160);
  return template
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${htmlEscape(name)} — Luxentia</title>`)
    .replace(/<meta name="description" content="[^"]*">/i, `<meta name="description" content="${htmlEscape(summary)}">`)
    .replace(/<meta name="robots" content="[^"]*">/i, `<meta name="robots" content="${robots}">`)
    .replace(/<meta property="og:title" content="[^"]*">/i, `<meta property="og:title" content="${htmlEscape(name)} — Luxentia">`)
    .replace(/<meta property="og:description" content="[^"]*">/i, `<meta property="og:description" content="${htmlEscape(summary)}">`)
    .replace(/<meta property="og:url" content="[^"]*">/i, `<meta property="og:url" content="${canonicalUrl}">`)
    .replace(/<link rel="canonical" href="[^"]*">/i, `<link rel="canonical" href="${canonicalUrl}">`)
    .replace(/<script type="application\/ld\+json" data-schema="listing">[\s\S]*?<\/script>/i,
      `<script type="application/ld+json" data-schema="listing">${schema}</script>`)
    .replace('<main id="main" class="detail-layout" data-detail-kind="listing">', '<main id="main" class="detail-layout" data-detail-kind="listing" data-server-rendered="true">')
    .replace(/(<h1 id="listing-title">)[\s\S]*?(<\/h1>)/i, `$1${htmlEscape(name)}$2`)
    .replace(/(<p id="listing-summary">)[\s\S]*?(<\/p>)/i, `$1${htmlEscape(summary)}$2`)
    .replace(/<p id="listing-destination"><\/p>/i, `<p id="listing-destination">${htmlEscape(destination)}</p>`)
    .replace(/(<p id="listing-description">)[\s\S]*?(<\/p>)/i, `$1${htmlEscape(description)}$2`);
}
function renderDestinationDetail(template, row, canonicalUrl, robots) {
  const name = text(row.name, 160) || 'A Luxentia destination';
  const description = text(row.description, 1800) || 'A destination guide from Luxentia.';
  const region = [text(row.region, 100), text(row.country, 100)].filter(Boolean).join(' · ');
  const schema = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Place', name, description,
    url: canonicalUrl, ...(row.country ? { containedInPlace: { '@type': 'Country', name: text(row.country, 100) } } : {}) }).replace(/</g, '\\u003c');
  return template
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${htmlEscape(name)} travel guide — Luxentia</title>`)
    .replace(/<meta name="description" content="[^"]*">/i, `<meta name="description" content="${htmlEscape(description.slice(0, 280))}">`)
    .replace(/<meta name="robots" content="[^"]*">/i, `<meta name="robots" content="${robots}">`)
    .replace(/<meta property="og:title" content="[^"]*">/i, `<meta property="og:title" content="${htmlEscape(name)} travel guide — Luxentia">`)
    .replace(/<meta property="og:description" content="[^"]*">/i, `<meta property="og:description" content="${htmlEscape(description.slice(0, 280))}">`)
    .replace(/<meta property="og:url" content="[^"]*">/i, `<meta property="og:url" content="${canonicalUrl}">`)
    .replace(/<link rel="canonical" href="[^"]*">/i, `<link rel="canonical" href="${canonicalUrl}">`)
    .replace(/<script type="application\/ld\+json" data-schema="destination">[\s\S]*?<\/script>/i,
      `<script type="application/ld+json" data-schema="destination">${schema}</script>`)
    .replace('<main id="main" class="detail-layout" data-detail-kind="destination">', '<main id="main" class="detail-layout" data-detail-kind="destination" data-server-rendered="true">')
    .replace(/(<h1 id="destination-title">)[\s\S]*?(<\/h1>)/i, `$1${htmlEscape(name)}$2`)
    .replace(/(<p id="destination-summary">)[\s\S]*?(<\/p>)/i, `$1${htmlEscape(region)}$2`)
    .replace(/(<p id="destination-description">)[\s\S]*?(<\/p>)/i, `$1${htmlEscape(description)}$2`);
}
function renderDirectoryIndex(template, rows) {
  const description = 'Explore published stays, experiences, dining and tours from approved businesses on Luxentia.';
  const cards = rows.map(row => {
    const path = `${row.type === 'stay' ? '/stays/' : '/experiences/'}${encodeURIComponent(row.slug)}`;
    const metadata = [row.business_name, row.destination_name || row.location_name].filter(Boolean).map(item => htmlEscape(item)).join(' · ');
    return `<article class="card directory-listing"><h2><a href="${path}">${htmlEscape(row.title)}</a></h2>`
      + `${metadata ? `<p class="meta">${metadata}</p>` : ''}${row.summary ? `<p>${htmlEscape(row.summary)}</p>` : ''}`
      + `<p class="offer-meta">Published listing · no live availability, booking, or payment</p></article>`;
  }).join('');
  const robots = rows.length ? '' : '<meta name="robots" content="noindex, follow">';
  const content = cards || '<p class="empty">No approved, non-placeholder listings are published yet. Sample records remain clearly marked and are not public offers.</p>';
  return template
    .replace(/<meta name="description" content="[^"]*">/i, `<meta name="description" content="${htmlEscape(description)}">`)
    .replace(/<meta name="robots" content="[^"]*">/i, robots)
    .replace(/<link rel="canonical" href="[^"]*">/i, `<link rel="canonical" href="${SITEMAP_ORIGIN}/directory">`)
    .replace(/<meta property="og:title" content="[^"]*">/i, '<meta property="og:title" content="Business directory — Luxentia">')
    .replace(/<meta property="og:description" content="[^"]*">/i, `<meta property="og:description" content="${htmlEscape(description)}">`)
    .replace(/<meta property="og:url" content="[^"]*">/i, `<meta property="og:url" content="${SITEMAP_ORIGIN}/directory">`)
    .replace(/<title>[\s\S]*?<\/title>/i, '<title>Business directory — Luxentia</title>')
    .replace(/<section id="directory" class="directory" aria-live="polite">[\s\S]*?<\/section>/i,
      `<section id="directory" class="directory" aria-live="polite" data-server-rendered="true">${content}</section>`);
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...securityHeaders(), ...JSON_HEADERS } });
}
function text(value, max) {
  return typeof value === 'string' ? value.trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, max) : '';
}
function hostProgramSettings(env) {
  const rawFee = text(env.LISTING_FEE_INR, 20);
  const feeIsValid = /^(?:[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(rawFee);
  const amount = feeIsValid ? Number(rawFee) : null;
  const rawMonths = text(env.LISTING_TERM_MONTHS, 3);
  const months = /^\d{1,2}$/.test(rawMonths) && Number(rawMonths) >= 1 && Number(rawMonths) <= 36
    ? Number(rawMonths) : 12;
  return {
    applicationsFree: true,
    listingFeeInr: Number.isFinite(amount) && amount > 0 ? amount : null,
    currency: 'INR',
    termMonths: months,
    checkoutEnabled: false,
    checkoutStatus: 'not_configured',
  };
}
export async function readBody(request, maxBytes = 8000) {
  const declared = request.headers.get('content-length');
  let declaredLength = null;
  if (declared !== null) {
    if (!/^\d+$/.test(declared.trim())) throw new Error('Please send valid form data.');
    declaredLength = Number(declared);
    if (!Number.isSafeInteger(declaredLength)) throw new Error('Please send valid form data.');
    if (declaredLength > maxBytes) throw new Error('Request is too large.');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Please send valid form data.');
  const chunks = [];
  let totalBytes = 0;
  while (true) {
    let item;
    try { item = await reader.read(); }
    catch { throw new Error('Please send valid form data.'); }
    if (item.done) break;
    totalBytes += item.value.byteLength;
    if (totalBytes > maxBytes) {
      try { await reader.cancel(); } catch {}
      throw new Error('Request is too large.');
    }
    chunks.push(item.value);
  }
  if (declaredLength !== null && declaredLength !== totalBytes) throw new Error('Please send valid form data.');
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let raw;
  try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error('Please send valid form data.'); }
  let data;
  try { data = JSON.parse(raw); }
  catch { throw new Error('Please send valid form data.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Please send valid form data.');
  return data;
}
function visitor(value) {
  const id = text(value, 36);
  return UUID_RE.test(id) ? id : null;
}
async function notebookCredentialMatches(env, visitorId, notebookSecret) {
  const credential = await env.DB.prepare('SELECT credential_hash FROM traveler_notebook_credentials WHERE visitor_id = ?').bind(visitorId).first();
  // A missing credential marks a legacy notebook; its visitor ID remains a bearer credential for compatibility.
  if (!credential) return true;
  if (typeof notebookSecret !== 'string' || !NOTEBOOK_SECRET_RE.test(notebookSecret)) return false;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(notebookSecret));
  const credentialHash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return credential.credential_hash === credentialHash;
}
function validDate(value) {
  if (!value) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value ? null : value;
}
function safeHttpUrl(value, max = 300) {
  const candidate = text(value, max);
  if (!candidate) return '';
  try {
    const url = new URL(candidate);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}
function sameOriginProfileId(value, request) {
  try {
    const profileUrl = new URL(value);
    const forwardedProto = (request.headers.get('x-forwarded-proto') || '').split(',')[0].trim();
    const forwardedHost = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
    const forwardedOrigin = forwardedProto && forwardedHost ? `${forwardedProto}://${forwardedHost}` : '';
    const origin = forwardedOrigin || request.headers.get('origin') || new URL(request.url).origin;
    const match = profileUrl.hash.match(/^#partner-([a-f0-9-]{36})$/i);
    if (profileUrl.origin !== origin || profileUrl.pathname !== '/' || profileUrl.search || !match) return '';
    return match[1];
  } catch {
    return '';
  }
}
async function sameToken(provided, expected) {
  const encoder = new TextEncoder();
  const [actualHash, expectedHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const actual = new Uint8Array(actualHash);
  const wanted = new Uint8Array(expectedHash);
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) difference |= actual[index] ^ wanted[index];
  return difference === 0;
}
async function reviewAuthorization(request, env) {
  const expected = env.LUXENTIA_REVIEW_TOKEN || env.PARTNER_REVIEW_TOKEN;
  if (typeof expected !== 'string' || expected.length < 32) return { ok: false, status: 503, error: 'Private review is not configured.' };
  const header = request.headers.get('authorization') || '';
  const provided = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!provided || provided.length > 256 || !(await sameToken(provided, expected))) {
    const allowed = await consumeIpRateLimit(env, request, 'review-key-ip', 10).catch(() => false);
    return allowed
      ? { ok: false, status: 401, error: 'A valid review key is required.' }
      : { ok: false, status: env.DB ? 429 : 503, error: env.DB ? 'Too many review-key attempts from this network. Try again later.' : 'Private review is temporarily unavailable.' };
  }
  return { ok: true };
}

async function authorizeConfirmedDelete(request, env) {
  if (!sameOriginJsonRequest(request)) return json({ error: 'Use the protected review page to delete a record.' }, 403);
  const authorization = await reviewAuthorization(request, env);
  if (!authorization.ok) return json({ error: authorization.error }, authorization.status);
  let data;
  try { data = await readBody(request, 1000); } catch (error) { return json({ error: error.message }, 400); }
  if (data.confirm !== true) return json({ error: 'Explicit deletion confirmation is required.' }, 400);
  return null;
}

function sameOriginJsonRequest(request) {
  if ((request.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase() !== 'application/json') return false;
  const origin = request.headers.get('origin');
  try { return Boolean(origin) && origin === new URL(request.url).origin; } catch { return false; }
}
function validEmail(value, max = 254) {
  return value.length <= max && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
const ANALYTICS_EVENTS = new Set(['search', 'save', 'inquiry', 'signup']);
const ANALYTICS_SURFACES = new Set(['home', 'search', 'directory', 'listing', 'contact', 'auth', 'other']);
async function recordAnalyticsEvent(env, eventName, surface = 'other') {
  if (!ANALYTICS_EVENTS.has(eventName) || !ANALYTICS_SURFACES.has(surface)) return;
  const day = new Date().toISOString().slice(0, 10);
  await env.DB.prepare(`INSERT INTO analytics_daily_counts (day, event_name, surface, event_count)
    VALUES (?, ?, ?, 1) ON CONFLICT(day, event_name, surface)
    DO UPDATE SET event_count = MIN(analytics_daily_counts.event_count + 1, 2147483647)`)
    .bind(day, eventName, surface).run();
}
async function sendInquiryConfirmation(env, inquiry) {
  const reference = text(inquiry?.id, 36);
  const email = text(inquiry?.email, 254).toLowerCase();
  if (!reference || !validEmail(email)) return { status: 'failed' };
  const greeting = text(inquiry?.name, 80) || 'there';
  const destination = text(inquiry?.destination, 120);
  const message = await sendTransactionalEmail(env, {
    to: email,
    subject: 'We received your note — Luxentia',
    text: `Hello ${greeting},\n\nThank you for writing to Luxentia${destination ? ` about ${destination}` : ''}. Your note has reached our private concierge inbox. Response window: within 24 hours. This receipt is not a booking or availability confirmation.\n\nYour reference: ${reference}\n\nLuxentia\nrayhanpatel9898@gmail.com`,
  });
  const status = message.sent ? 'sent' : message.status === 'not_configured' ? 'not_configured' : 'failed';
  const sentAt = message.sent ? new Date().toISOString() : null;
  await env.DB.prepare('UPDATE inquiries SET confirmation_email_status = ?, confirmation_email_sent_at = ? WHERE id = ?')
    .bind(status, sentAt, reference).run().catch(() => {});
  return { status };
}
function pipelineStatus(row) {
  if (row?.status === 'closed') return 'closed';
  if (row?.pipeline_status === 'new' && row?.status === 'contacted') return 'in_progress';
  if (['new', 'in_progress', 'replied', 'closed'].includes(row?.pipeline_status)) return row.pipeline_status;
  return row?.status === 'contacted' ? 'in_progress' : 'new';
}
function legacyInquiryStatus(value) {
  return value === 'closed' ? 'closed' : value === 'new' ? 'new' : 'contacted';
}
function validInquiryKey(value) {
  return typeof value === 'string' && INQUIRY_KEY_RE.test(value);
}
async function findInquiryBySubmissionKey(env, key) {
  return env.DB.prepare(`SELECT id, name, email, destination, timing, notes, status, partner_id
    FROM inquiries WHERE intake_key = ?`).bind(key).first();
}
function replayInquiry(existing, submitted, message, extra = {}) {
  const matches = existing.name === submitted.name && existing.email === submitted.email
    && existing.destination === submitted.destination && existing.timing === submitted.timing
    && existing.notes === submitted.notes && (existing.partner_id || null) === (submitted.partnerId || null);
  if (!matches) return json({ error: 'This inquiry key was already used for different details. The changed message was not sent. Please submit again.' }, 409);
  return json({ ok: true, duplicate: true, reference: existing.id, status: existing.status, ...extra,
    message: `This inquiry was already received. ${message}` }, 200);
}
function validPhone(value, max = 32) {
  return !value || (value.length <= max && /^[+\d().\-\s]+$/.test(value) && value.replace(/\D/g, '').length >= 6);
}

const hostApi = createHostApi({ json, text, readBody, sameOriginJsonRequest, validEmail, safeHttpUrl, PUBLIC_LISTING_ELIGIBILITY,
  validInquiryKey, findInquiryBySubmissionKey, replayInquiry, reviewAuthorization, BUSINESS_SPECIALTIES, LISTING_SUBCATEGORIES,
  sendInquiryConfirmation, pipelineStatus, legacyInquiryStatus });
const directoryApi = createDirectoryApi({ json, text, readBody, sameOriginJsonRequest, safeHttpUrl, reviewAuthorization });
const reviewApi = createReviewApi({ json, text, readBody, sameOriginJsonRequest, reviewAuthorization,
  resolveIdentity: resolveTravelerIdentity, photoStorage: env => {
    const bucket = env.REVIEW_PHOTOS;
    if (!bucket || typeof bucket.put !== 'function' || typeof bucket.get !== 'function' || typeof bucket.delete !== 'function') return null;
    return {
      put: ({ key, bytes, contentType }) => bucket.put(key, bytes, { httpMetadata: { contentType } }),
      get: key => bucket.get(key),
      delete: key => bucket.delete(key),
    };
  } });
const travelerApi = createTravelerApi({ json, text, readBody, sameOriginJsonRequest, safeHttpUrl, consumeIpRateLimit });
const newsletterApi = createNewsletterApi({ json, text, readBody, sameOriginJsonRequest, consumeIpRateLimit });
const journalApi = createJournalApi({ json, text, readBody, sameOriginJsonRequest, reviewAuthorization });

async function createPartnerSubmission(request, env) {
  let data;
  try { data = await readBody(request, 12000); } catch (error) { return json({ error: error.message }, 400); }
  if (text(data.websiteHoneypot, 200)) return json({ ok: true, message: 'Thank you. Your request has been received for review.' }, 202);

  const requestType = text(data.requestType, 24);
  const businessName = text(data.businessName, 120);
  const businessCategory = text(data.businessCategory, 24);
  const businessSpecialty = text(data.businessSpecialty, 40);
  const businessCountry = text(data.businessCountry, 100);
  const destination = text(data.destination, 120);
  const website = safeHttpUrl(data.businessWebsite);
  const submittedClaimUrl = text(data.claimProfileUrl, 300);
  const rawClaimProfileUrl = safeHttpUrl(submittedClaimUrl);
  const claimProfileId = requestType === 'claim_profile' ? sameOriginProfileId(submittedClaimUrl, request) : '';
  const claimProfileUrl = requestType === 'claim_profile' && claimProfileId ? rawClaimProfileUrl : '';
  const contactName = text(data.contactName, 100);
  const contactRole = text(data.contactRole, 60);
  const contactEmail = text(data.contactEmail, 254).toLowerCase();
  const contactPhone = text(data.contactPhone, 32);
  const businessDescription = text(data.businessDescription, 1400);
  const listingTitle = text(data.listingTitle, 120);
  const listingCategory = listingTitle ? businessCategory : '';
  const listingSubcategory = text(data.listingSubcategory, 40);
  const listingDestination = text(data.listingDestination, 120) || destination;
  const listingDetail = text(data.listingDetail, 700);
  const listingDescription = text(data.listingDescription, 1400);

  if (!['new_business', 'claim_profile'].includes(requestType)) return json({ error: 'Choose whether to submit a new profile or request to claim one.' }, 400);
  if (businessName.length < 2) return json({ error: 'Enter the business name.' }, 400);
  if (!BUSINESS_CATEGORIES.has(businessCategory)) return json({ error: 'Choose real estate, a tourism company, or a small business.' }, 400);
  if (!BUSINESS_SPECIALTIES[businessCategory]?.has(businessSpecialty)) return json({ error: 'Choose a specialty for this business type.' }, 400);
  if (businessCountry.length < 2) return json({ error: 'Enter the country where the business is based.' }, 400);
  if (destination.length < 2) return json({ error: 'Enter the main destination for this business.' }, 400);
  if (website === null) return json({ error: 'Enter a valid business website URL, including https://, or leave it blank.' }, 400);
  if (rawClaimProfileUrl === null) return json({ error: 'Enter a valid profile URL, including https://.' }, 400);
  if (requestType === 'claim_profile' && !claimProfileId) return json({ error: 'Use the Claim this profile link on a published Luxentia profile, or paste that profile’s Luxentia link.' }, 400);
  if (requestType === 'claim_profile') {
    const profile = await env.DB.prepare("SELECT id, business_category, listing_title FROM partner_submissions WHERE id = ? AND request_type = 'new_business' AND status = 'approved'").bind(claimProfileId).first();
    if (!profile) return json({ error: 'That approved Luxentia profile could not be found. Claim requests are only available for profiles already in the public directory.' }, 400);
    if (profile.business_category !== businessCategory && profile.listing_title && !listingTitle) return json({ error: 'When changing a claimed profile’s business type, include a replacement listing that matches the new category.' }, 400);
  }
  if (contactName.length < 2) return json({ error: 'Enter the name of the person we should contact.' }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) return json({ error: 'Enter a valid contact email address.' }, 400);
  if (contactPhone && !/^[+\d().\-\s]{7,32}$/.test(contactPhone)) return json({ error: 'Enter a valid phone number or leave it blank.' }, 400);
  if (businessDescription.length < 30) return json({ error: 'Tell us a little more about the business (at least 30 characters).' }, 400);
  if (data.consent !== true) return json({ error: 'Please confirm the partner submission note before sending.' }, 400);

  const hasListingData = Boolean(listingTitle || listingSubcategory || data.listingDestination || listingDetail || listingDescription);
  if (hasListingData) {
    if (listingTitle.length < 3) return json({ error: 'Add a title for the proposed listing.' }, 400);
    if (!LISTING_SUBCATEGORIES[businessCategory]?.has(listingSubcategory)) return json({ error: 'Choose a listing type for this business category.' }, 400);
    if (listingDestination.length < 2) return json({ error: 'Enter the listing destination.' }, 400);
    if (listingDetail.length < 20) return json({ error: 'Add at least 20 characters of category-specific listing detail.' }, 400);
    if (listingDescription.length < 40) return json({ error: 'Describe the proposed listing in at least 40 characters.' }, 400);
  }

  if (!await consumeIpRateLimit(env, request, 'partner-submission', 10)) return json({ error: 'Too many business requests from this network. Please try again later.' }, 429);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO partner_submissions (
    id, request_type, business_name, business_category, business_specialty, business_country, destination, website, claim_profile_url, claimed_profile_id,
    contact_name, contact_role, contact_email, contact_phone, business_description,
    listing_title, listing_category, listing_subcategory, listing_destination, listing_detail, listing_description,
    consent_at, status, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?) `)
    .bind(id, requestType, businessName, businessCategory, businessSpecialty, businessCountry, destination, website, claimProfileUrl, claimProfileId, contactName, contactRole, contactEmail, contactPhone, businessDescription, listingTitle, listingCategory, listingSubcategory, listingTitle ? listingDestination : '', listingDetail, listingDescription, now, now)
    .run();
  return json({ ok: true, reference: id, status: 'pending_review', message: 'Thank you. Your profile or listing is now in the Luxentia review queue; nothing is public yet.' }, 201);
}

const LEGACY_TRIP_FIELDS = new Set(['destination', 'idea_id', 'idea_title', 'travel_type', 'start_date', 'end_date', 'travelers', 'contact_name', 'contact_email', 'contact_phone', 'age', 'gender', 'home_city', 'message', 'website_confirm', 'consent']);
const LEGACY_LISTING_FIELDS = new Set(['category', 'company_name', 'contact_name', 'contact_email', 'contact_phone', 'service_area', 'website', 'description', 'website_confirm', 'consent']);

async function createLegacyTripRequest(request, env) {
  let data;
  try { data = await readBody(request, 16000); } catch (error) { return json({ error: error.message }, 400); }
  if (Object.keys(data).some(key => !LEGACY_TRIP_FIELDS.has(key))) return json({ error: 'Please submit a valid form.' }, 400);
  if (text(data.website_confirm, 200)) return json({ error: 'Please submit a valid form.' }, 400);
  const stringFields = ['destination', 'idea_id', 'idea_title', 'travel_type', 'start_date', 'end_date', 'contact_name', 'contact_email', 'contact_phone', 'gender', 'home_city', 'message', 'website_confirm'];
  if (stringFields.some(key => Object.hasOwn(data, key) && typeof data[key] !== 'string')) return json({ error: 'Please submit a valid form.' }, 400);
  if (Object.hasOwn(data, 'travelers') && typeof data.travelers !== 'number') return json({ error: 'Please submit a valid form.' }, 400);
  if (Object.hasOwn(data, 'age') && data.age !== null && typeof data.age !== 'number' && typeof data.age !== 'string') return json({ error: 'Please submit a valid form.' }, 400);
  const destination = text(data.destination, 120);
  const ideaId = text(data.idea_id, 60);
  const ideaTitle = text(data.idea_title, 140);
  const travelType = text(data.travel_type, 40);
  const idea = LEGACY_TRIP_IDEAS[ideaId];
  const startDate = validDate(text(data.start_date, 10));
  const endDate = validDate(text(data.end_date, 10));
  const travelers = data.travelers;
  const contactName = text(data.contact_name, 100);
  const contactEmail = text(data.contact_email, 180).toLowerCase();
  const contactPhone = text(data.contact_phone, 30);
  const ageInput = data.age;
  const ageText = typeof ageInput === 'string' ? ageInput.trim() : ageInput;
  const age = ageText === undefined || ageText === null || ageText === '' ? null : typeof ageText === 'number' ? ageText : /^\d+$/.test(ageText) ? Number(ageText) : NaN;
  const gender = text(data.gender, 80);
  const homeCity = text(data.home_city, 120);
  const message = text(data.message, 1000);
  const limits = [['destination', 120], ['idea_id', 60], ['idea_title', 140], ['travel_type', 40], ['start_date', 10], ['end_date', 10], ['contact_name', 100], ['contact_email', 180], ['contact_phone', 30], ['gender', 80], ['home_city', 120], ['message', 1000], ['website_confirm', 200]];
  if (limits.some(([field, max]) => typeof data[field] === 'string' && data[field].length > max)) return json({ error: 'One or more fields are too long.' }, 400);
  if (!destination || !ideaId || !ideaTitle || !travelType || !contactName || !validEmail(contactEmail, 180)) return json({ error: 'Check the required fields and try again.' }, 400);
  if (!idea || idea.title !== ideaTitle || idea.type !== travelType) return json({ error: 'Choose a valid travel idea and try again.' }, 400);
  if (!validPhone(contactPhone, 30)) return json({ error: 'Check the phone number, including its country code, and try again.' }, 400);
  if (age !== null && (!Number.isSafeInteger(age) || age < 0)) return json({ error: 'Enter age as a whole number of zero or greater.' }, 400);
  if (!Number.isInteger(travelers) || travelers < 1 || travelers > 12) return json({ error: 'Choose between 1 and 12 travelers.' }, 400);
  if (startDate === null || endDate === null || (startDate && endDate && endDate < startDate)) return json({ error: 'Check the trip dates and try again.' }, 400);
  if (data.consent !== true) return json({ error: 'Please agree to the request information notice before sending.' }, 400);
  const id = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO trip_requests
    (id, destination, idea_id, idea_title, travel_type, start_date, end_date, travelers, contact_name, contact_email, contact_phone, age, gender, home_city, message, consent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
    .bind(id, destination, ideaId, ideaTitle, travelType, startDate || null, endDate || null, travelers, contactName, contactEmail, contactPhone || null, age, gender || null, homeCity || null, message || null).run();
  return json({ ok: true, requestId: id }, 201);
}

async function createLegacyListingApplication(request, env) {
  let data;
  try { data = await readBody(request, 16000); } catch (error) { return json({ error: error.message }, 400); }
  if (Object.keys(data).some(key => !LEGACY_LISTING_FIELDS.has(key))) return json({ error: 'Please submit a valid form.' }, 400);
  if (text(data.website_confirm, 200)) return json({ error: 'Please submit a valid form.' }, 400);
  const stringFields = ['category', 'company_name', 'contact_name', 'contact_email', 'contact_phone', 'service_area', 'website', 'description', 'website_confirm'];
  if (stringFields.some(key => Object.hasOwn(data, key) && typeof data[key] !== 'string')) return json({ error: 'Please submit a valid form.' }, 400);
  const limits = [['category', 30], ['company_name', 140], ['contact_name', 100], ['contact_email', 180], ['contact_phone', 30], ['service_area', 180], ['website', 300], ['description', 1000], ['website_confirm', 200]];
  if (limits.some(([field, max]) => typeof data[field] === 'string' && data[field].length > max)) return json({ error: 'One or more fields are too long.' }, 400);
  const category = text(data.category, 30);
  const companyName = text(data.company_name, 140);
  const contactName = text(data.contact_name, 100);
  const contactEmail = text(data.contact_email, 180).toLowerCase();
  const contactPhone = text(data.contact_phone, 30);
  const serviceArea = text(data.service_area, 180);
  const website = text(data.website, 300);
  const description = text(data.description, 1000);
  if (!['tourism', 'real-estate'].includes(category)) return json({ error: 'Choose a valid directory category.' }, 400);
  if (!companyName || !contactName || !validEmail(contactEmail, 180)) return json({ error: 'Check the required fields and try again.' }, 400);
  if (!validPhone(contactPhone, 30)) return json({ error: 'Check the phone number, including its country code, and try again.' }, 400);
  if (website && safeHttpUrl(website, 300) === null) return json({ error: 'Enter a valid website without embedded credentials, starting with http:// or https://.' }, 400);
  if (data.consent !== true) return json({ error: 'Please agree to the application information notice before sending.' }, 400);
  const id = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO listing_applications
    (id, category, company_name, contact_name, contact_email, contact_phone, service_area, website, description, consent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
    .bind(id, category, companyName, contactName, contactEmail, contactPhone || null, serviceArea || null, website || null, description || null).run();
  return json({ ok: true, requestId: id }, 201);
}

async function handleApi(request, env, url) {
  const route = url.pathname;
  const newsletterResponse = await newsletterApi(request, env, url);
  if (newsletterResponse) return newsletterResponse;
  if (route === '/api/analytics/listing-views' && request.method === 'POST') {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Send listing-view events only from Luxentia pages.' }, 403);
    if (request.headers.get('x-luxentia-analytics-preference') !== 'optional') return json({ error: 'Optional analytics is not enabled for this request.' }, 403);
    let data;
    try { data = await readBody(request, 300); } catch (error) { return json({ error: error.message }, 400); }
    if (Object.keys(data).length !== 1 || typeof data.listingId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(data.listingId)) {
      return json({ error: 'Only a valid public listing ID is accepted.' }, 400);
    }
    if (!await consumeIpRateLimit(env, request, 'listing-view-analytics-ip', 120)) return json({ error: 'Please try again later.' }, 429);
    const listing = await env.DB.prepare(`SELECT l.id FROM listings l LEFT JOIN businesses b ON b.id = l.business_id
      WHERE l.id = ? AND l.status = 'published' AND ${PUBLIC_LISTING_ELIGIBILITY}`).bind(data.listingId).first();
    if (!listing) return json({ error: 'Listing not found.' }, 404);
    if (!await consumeIpRateLimit(env, request, 'listing-view-analytics', 120, listing.id)) return json({ error: 'Please try again later.' }, 429);
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare(`INSERT INTO listing_analytics_daily_counts (listing_id, day, view_count) VALUES (?, ?, 1)
      ON CONFLICT(listing_id, day) DO UPDATE SET view_count = MIN(listing_analytics_daily_counts.view_count + 1, 2147483647)`)
      .bind(listing.id, day).run();
    return json({ ok: true }, 202);
  }
  if (route === '/api/analytics/events' && request.method === 'POST') {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Send events only from Luxentia pages.' }, 403);
    if (request.headers.get('x-luxentia-analytics-preference') !== 'optional') return json({ error: 'Optional analytics is not enabled for this request.' }, 403);
    let data;
    try { data = await readBody(request, 500); } catch (error) { return json({ error: error.message }, 400); }
    if (Object.keys(data).some(key => !['event', 'surface'].includes(key))) return json({ error: 'Only an event name and page surface are accepted.' }, 400);
    const eventName = text(data.event, 16);
    const surface = text(data.surface, 16);
    if (!ANALYTICS_EVENTS.has(eventName) || !ANALYTICS_SURFACES.has(surface)) return json({ error: 'Choose a supported event and page surface.' }, 400);
    if (!await consumeIpRateLimit(env, request, 'analytics-events', 120)) return json({ error: 'Please try again later.' }, 429);
    await recordAnalyticsEvent(env, eventName, surface);
    return json({ ok: true }, 202);
  }
  if (route === '/api/health' && request.method === 'GET') {
    try {
      await Promise.all([
        env.DB.prepare('SELECT 1 FROM saved_plans LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM inquiries LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM listing_applications LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM trip_requests LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM partner_submissions LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM host_accounts LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM host_sessions LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM host_invites LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM host_login_limits LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM destinations LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM businesses LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM listings LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM media LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM tags LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM moods LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM traveler_trips LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM traveler_trip_places LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM traveler_saved_places LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM traveler_plan_migration_proofs LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM newsletter_subscriptions LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM newsletter_tokens LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM review_invites LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM reviews LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM review_photos LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM review_replies LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM review_ip_activity LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM partner_profile_changes LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM analytics_daily_counts LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM business_plan_subscriptions LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM listing_analytics_daily_counts LIMIT 0').first(),
        env.DB.prepare('SELECT 1 FROM journal_articles LIMIT 0').first(),
        env.DB.prepare('SELECT pipeline_status FROM inquiries LIMIT 0').first(),
        env.DB.prepare('SELECT traveler_user_id FROM inquiries LIMIT 0').first(),
      ]);
      return json({ ok: true, service: 'luxentia-journeys-directory', database: 'connected', phase: 5 });
    } catch {
      return json({ ok: false, service: 'luxentia-journeys', database: 'unavailable' }, 503);
    }
  }
  if (route === '/api/destinations' && request.method === 'GET') {
    const q = text(url.searchParams.get('q') || '', 80).toLocaleLowerCase();
    const destinations = q ? DESTINATIONS.filter(item => `${item.name} ${item.country} ${item.category} ${item.blurb}`.toLocaleLowerCase().includes(q)) : DESTINATIONS;
    return json({ destinations });
  }
  if (route === '/api/auth/config' && request.method === 'GET') {
    return json(travelerAuthConfig(env));
  }
  if (route === '/api/host-program' && request.method === 'GET') {
    return json(hostProgramSettings(env));
  }
  if (!env.DB) return json({ error: 'Storage is not configured yet.' }, 503);

  const directoryResponse = await directoryApi(request, env, url);
  if (directoryResponse) return directoryResponse;

  const journalResponse = await journalApi(request, env, url);
  if (journalResponse) return journalResponse;

  const hostResponse = await hostApi(request, env, url);
  if (hostResponse) return hostResponse;

  const reviewResponse = await reviewApi(request, env, url);
  if (reviewResponse) return reviewResponse;

  const travelerResponse = await travelerApi(request, env, url);
  if (travelerResponse) return travelerResponse;

  if (route === '/api/trip-requests' || route === '/api/listing-applications') {
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the form on this site to submit a request.' }, 403);
    if (!await consumeIpRateLimit(env, request, 'legacy-intake', 10)) return json({ error: 'Too many requests from this network. Please try again later.' }, 429);
    return route === '/api/trip-requests'
      ? createLegacyTripRequest(request, env)
      : createLegacyListingApplication(request, env);
  }

  if (route === '/api/plans' && request.method === 'GET') {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return json({ error: 'Use the Luxentia trip planner to read this notebook.' }, 403);
    const visitorId = visitor(request.headers.get('x-luxentia-notebook-id'));
    if (!visitorId) return json({ error: 'A valid browser trip ID is required.' }, 400);
    const notebookSecret = request.headers.get('x-luxentia-notebook-key') || '';
    if (!await notebookCredentialMatches(env, visitorId, notebookSecret)) {
      return json({ error: 'This browser notebook key is required and must match the saved notebook.' }, 403);
    }
    const { results } = await env.DB.prepare('SELECT id, destination, travel_date, style, created_at FROM saved_plans WHERE visitor_id = ? ORDER BY created_at DESC LIMIT 50').bind(visitorId).all();
    return json({ plans: results || [] });
  }
  if (route === '/api/plans' && request.method === 'POST') {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the Luxentia trip planner to save a trip.' }, 403);
    let data;
    try { data = await readBody(request, 3000); } catch (error) { return json({ error: error.message }, 400); }
    const visitorId = visitor(data.visitorId);
    const notebookSecret = typeof data.notebookSecret === 'string' && NOTEBOOK_SECRET_RE.test(data.notebookSecret) ? data.notebookSecret : '';
    const destination = text(data.destination, 120);
    const style = text(data.style, 60);
    const dateInput = text(data.date, 10);
    const travelDate = dateInput ? validDate(dateInput) : '';
    if (!visitorId) return json({ error: 'A valid browser trip ID is required.' }, 400);
    if (!destination) return json({ error: 'Choose a destination before saving your trip.' }, 400);
    if (dateInput && travelDate === null) return json({ error: 'Choose a valid travel date.' }, 400);
    if (!await consumeIpRateLimit(env, request, 'saved-plan-create', 60)) return json({ error: 'Too many saved trips from this network. Please try again later.' }, 429);
    let credential = await env.DB.prepare('SELECT credential_hash FROM traveler_notebook_credentials WHERE visitor_id = ?').bind(visitorId).first();
    if (credential) {
      if (!notebookSecret) return json({ error: 'A browser-held notebook key is required to save a trip.' }, 400);
      const secretDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(notebookSecret));
      const credentialHash = [...new Uint8Array(secretDigest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      if (credential.credential_hash !== credentialHash) {
        return json({ error: 'This browser notebook key does not match the saved notebook.' }, 403);
      }
    } else {
      const legacyPlans = await env.DB.prepare('SELECT 1 AS found FROM saved_plans WHERE visitor_id = ? LIMIT 1').bind(visitorId).first();
      if (!legacyPlans && notebookSecret) {
        const secretDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(notebookSecret));
        const credentialHash = [...new Uint8Array(secretDigest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
        await env.DB.prepare(`INSERT OR IGNORE INTO traveler_notebook_credentials (visitor_id, credential_hash, created_at)
          SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM saved_plans WHERE visitor_id = ?)`)
          .bind(visitorId, credentialHash, new Date().toISOString(), visitorId).run();
        credential = await env.DB.prepare('SELECT credential_hash FROM traveler_notebook_credentials WHERE visitor_id = ?').bind(visitorId).first();
        if (!credential || credential.credential_hash !== credentialHash) {
          return json({ error: 'This browser notebook could not be verified. Please refresh and try again.' }, 403);
        }
      } else if (!legacyPlans) {
        return json({ error: 'A browser-held notebook key is required to save a trip.' }, 400);
      }
    }
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const inserted = await env.DB.prepare(`INSERT INTO saved_plans (id, visitor_id, destination, travel_date, style, created_at)
      SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM saved_plans WHERE visitor_id = ?) < 50`)
      .bind(id, visitorId, destination, travelDate || null, style, createdAt, visitorId).run();
    if (inserted.meta?.changes !== 1) return json({ error: 'This browser has reached the 50-saved-trip limit. Remove a saved trip before adding another.' }, 409);
    return json({ plan: { id, destination, travel_date: travelDate || null, style, created_at: createdAt } }, 201);
  }
  const planMatch = route.match(/^\/api\/plans\/([a-f0-9-]{36})$/i);
  if (planMatch && request.method === 'DELETE') {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the Luxentia trip planner to remove a saved trip.' }, 403);
    let data;
    try { data = await readBody(request, 1000); } catch (error) { return json({ error: error.message }, 400); }
    const visitorId = visitor(data.visitorId);
    const notebookSecret = typeof data.notebookSecret === 'string' && NOTEBOOK_SECRET_RE.test(data.notebookSecret) ? data.notebookSecret : '';
    if (!visitorId) return json({ error: 'A valid browser trip ID is required.' }, 400);
    const credential = await env.DB.prepare('SELECT credential_hash FROM traveler_notebook_credentials WHERE visitor_id = ?').bind(visitorId).first();
    if (credential) {
      if (!notebookSecret) return json({ error: 'A browser-held notebook key is required to remove this trip.' }, 403);
      const secretDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(notebookSecret));
      const credentialHash = [...new Uint8Array(secretDigest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      if (credential.credential_hash !== credentialHash) {
        return json({ error: 'This browser notebook key does not match the saved notebook.' }, 403);
      }
    }
    const result = await env.DB.prepare('DELETE FROM saved_plans WHERE id = ? AND visitor_id = ?').bind(planMatch[1], visitorId).run();
    return json({ deleted: result.meta?.changes === 1 });
  }
  if (route === '/api/inquiries' && request.method === 'POST') {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the form on this site to send an inquiry.' }, 403);
    let data;
    try { data = await readBody(request, 6000); } catch (error) { return json({ error: error.message }, 400); }
    if (text(data.website, 200)) return json({ ok: true, message: 'Thank you. Your inquiry has been received.' }, 202);
    const submissionKey = data.submissionKey === undefined ? '' : text(data.submissionKey, 36);
    if (data.submissionKey !== undefined && !validInquiryKey(submissionKey)) return json({ error: 'Please refresh the form and try again.' }, 400);
    const name = text(data.name, 80);
    const email = text(data.email, 254).toLowerCase();
    const destination = text(data.destination, 120);
    const timing = text(data.timing, 60);
    const notes = text(data.notes, 1500);
    if (data.consent !== true) return json({ error: 'Please confirm the privacy note before sending.' }, 400);
    if (name.length < 2) return json({ error: 'Please enter your name.' }, 400);
    if (!validEmail(email)) return json({ error: 'Please enter a valid email address.' }, 400);
    const submitted = { name, email, destination, timing, notes, partnerId: null };
    const duplicateMessage = 'Your inquiry remains in Luxentia’s private review queue. This is not a booking or an automatic message to a provider.';
    if (submissionKey) {
      const existing = await findInquiryBySubmissionKey(env, submissionKey);
      if (existing) return replayInquiry(existing, submitted, duplicateMessage);
    }
    let travelerUserId = null;
    if (request.headers.get('authorization')) {
      const identity = await resolveTravelerIdentity(request, env);
      if (!identity.ok) return json({ error: identity.error }, identity.status);
      travelerUserId = identity.user.id;
    }
    if (!await consumeIpRateLimit(env, request, 'traveler-inquiry', 10)) return json({ error: 'Too many inquiries from this network. Please try again later.' }, 429);
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const insert = travelerUserId
      ? (submissionKey
        ? env.DB.prepare('INSERT OR IGNORE INTO inquiries (id, name, email, destination, timing, notes, consent_at, created_at, intake_key, traveler_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        : env.DB.prepare('INSERT INTO inquiries (id, name, email, destination, timing, notes, consent_at, created_at, traveler_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'))
      : (submissionKey
        ? env.DB.prepare('INSERT OR IGNORE INTO inquiries (id, name, email, destination, timing, notes, consent_at, created_at, intake_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        : env.DB.prepare('INSERT INTO inquiries (id, name, email, destination, timing, notes, consent_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'));
    const inserted = submissionKey
      ? await (travelerUserId
        ? insert.bind(id, name, email, destination, timing, notes, createdAt, createdAt, submissionKey, travelerUserId)
        : insert.bind(id, name, email, destination, timing, notes, createdAt, createdAt, submissionKey)).run()
      : await (travelerUserId
        ? insert.bind(id, name, email, destination, timing, notes, createdAt, createdAt, travelerUserId)
        : insert.bind(id, name, email, destination, timing, notes, createdAt, createdAt)).run();
    if (submissionKey && inserted.meta?.changes !== 1) {
      const existing = await findInquiryBySubmissionKey(env, submissionKey);
      if (existing) return replayInquiry(existing, submitted, duplicateMessage);
      return json({ error: 'We could not confirm whether your inquiry was saved. Please retry from this form.' }, 503);
    }
    const emailConfirmation = await sendInquiryConfirmation(env, { id, name, email, destination });
    return json({ ok: true, reference: id, status: 'new', emailConfirmation: emailConfirmation.status,
      message: 'Thank you. Your note is in Luxentia’s private concierge inbox. Response window: within 24 hours. This is not a booking or an availability confirmation.' }, 201);
  }
  if (route === '/api/partner-submissions' && request.method === 'POST') {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the form on this site to submit a business request.' }, 403);
    return createPartnerSubmission(request, env);
  }
  if (route === '/api/listings' && request.method === 'GET') {
    const { results } = await env.DB.prepare(`SELECT id, business_name, business_category, business_specialty, destination, website, business_description,
      listing_title, listing_category, listing_subcategory, listing_destination, listing_detail, listing_description, reviewed_at
      FROM partner_submissions p WHERE status = 'approved' AND request_type = 'new_business' AND listing_title != ''
        AND EXISTS (SELECT 1 FROM listings l LEFT JOIN businesses b ON b.id = l.business_id
          WHERE l.partner_submission_id = p.id AND l.status = 'published' AND l.is_placeholder = 0
            AND ${PUBLIC_LISTING_ELIGIBILITY})
      ORDER BY reviewed_at DESC LIMIT 100`).all();
    return json({ listings: results || [] });
  }
  if (route === '/api/partners' && request.method === 'GET') {
    const { results } = await env.DB.prepare(`SELECT id, business_name, business_category, business_specialty, destination, website, business_description,
      listing_title, listing_category, listing_subcategory, listing_destination, listing_detail, listing_description, reviewed_at
      FROM partner_submissions p WHERE p.status = 'approved' AND p.request_type = 'new_business'
        AND EXISTS (SELECT 1 FROM listings l LEFT JOIN businesses b ON b.id = l.business_id
          WHERE l.partner_submission_id = p.id AND l.status = 'published' AND l.is_placeholder = 0
            AND ${PUBLIC_LISTING_ELIGIBILITY})
      ORDER BY p.reviewed_at DESC LIMIT 100`).all();
    return json({ profiles: results || [] });
  }
  if (route === '/api/admin/review-queue' && request.method === 'GET') {
    const authorization = await reviewAuthorization(request, env);
    if (!authorization.ok) return json({ error: authorization.error }, authorization.status);
    const partnerStatus = text(url.searchParams.get('partnerStatus') || 'pending_review', 24);
    if (!['pending_review', 'approved', 'rejected', 'all'].includes(partnerStatus)) return json({ error: 'Choose a valid business review status.' }, 400);
    const partnerSql = `SELECT id, request_type, business_name, business_category, business_specialty, business_country, destination, website,
      claim_profile_url, claimed_profile_id, contact_name, contact_role, contact_email, contact_phone, business_description,
      listing_title, listing_category, listing_subcategory, listing_destination, listing_detail, listing_description, status, created_at, reviewed_at, reviewer_note
      FROM partner_submissions ${partnerStatus === 'all' ? '' : 'WHERE status = ?'} ORDER BY created_at ASC LIMIT 100`;
    const partnerQuery = partnerStatus === 'all' ? env.DB.prepare(partnerSql).all() : env.DB.prepare(partnerSql).bind(partnerStatus).all();
    const [partners, inquiries, legacyApplications, legacyTrips, profileChanges] = await Promise.all([
      partnerQuery,
      env.DB.prepare(`SELECT i.id, i.name, i.email, i.destination, i.timing, i.notes, i.consent_at, i.status, i.pipeline_status,
          i.assigned_owner, i.internal_notes, i.reply_subject, i.reply_body, i.reply_sent_at,
          i.confirmation_email_status, i.confirmation_email_sent_at, i.reviewer_note, i.created_at, i.reviewed_at,
          i.partner_id, p.business_name AS partner_business_name,
          (SELECT l.id FROM listings l WHERE l.partner_submission_id = i.partner_id AND l.status = 'published' AND l.is_placeholder = 0 LIMIT 1) AS partner_listing_id
        FROM inquiries i LEFT JOIN partner_submissions p ON p.id = i.partner_id
        ORDER BY i.created_at DESC LIMIT 100`).all(),
      env.DB.prepare(`SELECT id, category, company_name, contact_name, contact_email, contact_phone, service_area, website, description, consent, application_status, submitted_at
        FROM listing_applications ORDER BY submitted_at DESC LIMIT 100`).all(),
      env.DB.prepare(`SELECT id, destination, idea_id, idea_title, travel_type, start_date, end_date, travelers, contact_name, contact_email, contact_phone, message, consent, request_status, submitted_at, age, gender, home_city
        FROM trip_requests ORDER BY submitted_at DESC LIMIT 100`).all(),
      env.DB.prepare(`SELECT c.id, c.partner_id, c.account_id, c.payload_json, c.status, c.reviewer_note, c.created_at,
          p.business_name, p.business_category, p.destination, ha.email AS account_email
        FROM partner_profile_changes c JOIN partner_submissions p ON p.id = c.partner_id
        JOIN host_accounts ha ON ha.id = c.account_id
        WHERE c.status = 'pending_review' ORDER BY c.created_at ASC LIMIT 100`).all(),
    ]);
    return json({
      submissions: partners.results || [],
      inquiries: (inquiries.results || []).map(item => ({ ...item, status: pipelineStatus(item), reviewer_note: item.internal_notes || item.reviewer_note || '' })),
      profileChanges: (profileChanges.results || []).map(item => {
        let changes = {};
        try { changes = JSON.parse(item.payload_json); } catch {}
        return { id: item.id, partner_id: item.partner_id, account_id: item.account_id, business_name: item.business_name,
          business_category: item.business_category, destination: item.destination, account_email: item.account_email,
          status: item.status, reviewer_note: item.reviewer_note, created_at: item.created_at, changes };
      }),
      legacyApplications: legacyApplications.results || [],
      legacyTripRequests: legacyTrips.results || [],
      partnerStatus,
      reviewerEmail: text(env.REVIEWER_EMAIL, 254),
      retentionPolicy: text(env.RETENTION_POLICY, 40) || 'no limit',
    });
  }
  if (route === '/api/admin/partner-submissions' && request.method === 'GET') {
    const authorization = await reviewAuthorization(request, env);
    if (!authorization.ok) return json({ error: authorization.error }, authorization.status);
    const status = text(url.searchParams.get('status') || 'pending_review', 24);
    if (!['pending_review', 'approved', 'rejected'].includes(status)) return json({ error: 'Choose a valid review status.' }, 400);
    const { results } = await env.DB.prepare(`SELECT id, request_type, business_name, business_category, business_specialty, business_country, destination, website,
      claim_profile_url, claimed_profile_id, contact_name, contact_role, contact_email, contact_phone, business_description,
      listing_title, listing_category, listing_subcategory, listing_destination, listing_detail, listing_description, status, created_at, reviewed_at, reviewer_note
      FROM partner_submissions WHERE status = ? ORDER BY created_at ASC LIMIT 100`).bind(status).all();
    return json({ submissions: results || [], reviewStatus: status });
  }
  if (route === '/api/admin/analytics' && request.method === 'GET') {
    const authorization = await reviewAuthorization(request, env);
    if (!authorization.ok) return json({ error: authorization.error }, authorization.status);
    const { results } = await env.DB.prepare(`SELECT event_name, surface, SUM(event_count) AS event_count
      FROM analytics_daily_counts WHERE day >= date('now', '-89 days')
      GROUP BY event_name, surface ORDER BY event_name, surface`).all();
    return json({ periodDays: 90, totals: results || [] });
  }
  const inquiryReviewMatch = route.match(/^\/api\/admin\/inquiries\/([a-f0-9-]{36})\/review$/i);
  if (inquiryReviewMatch && request.method === 'POST') {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the protected review page to update an inquiry.' }, 403);
    const authorization = await reviewAuthorization(request, env);
    if (!authorization.ok) return json({ error: authorization.error }, authorization.status);
    let data;
    try { data = await readBody(request, 2000); } catch (error) { return json({ error: error.message }, 400); }
    const suppliedStatus = text(data.status, 16);
    const status = suppliedStatus === 'contacted' ? 'in_progress' : suppliedStatus;
    if (!['new', 'in_progress', 'replied', 'closed'].includes(status)) return json({ error: 'Choose a valid inquiry status.' }, 400);
    if (Object.keys(data).some(key => !['status', 'assignedOwner', 'internalNotes', 'reviewerNote'].includes(key))) return json({ error: 'Only status, owner, and internal notes can be updated here.' }, 400);
    const assignedOwner = text(data.assignedOwner, 120);
    const internalNotes = text(data.internalNotes ?? data.reviewerNote, 2000);
    if (status === 'replied') {
      const alreadyReplied = await env.DB.prepare('SELECT reply_sent_at FROM inquiries WHERE id = ?').bind(inquiryReviewMatch[1]).first();
      if (!alreadyReplied?.reply_sent_at) return json({ error: 'Only a confirmed sent email can mark this inquiry replied.' }, 409);
    }
    const reviewedAt = new Date().toISOString();
    const result = await env.DB.prepare(`UPDATE inquiries SET status = ?, pipeline_status = ?, assigned_owner = ?, internal_notes = ?,
      reviewer_note = ?, reviewed_at = ? WHERE id = ?`)
      .bind(legacyInquiryStatus(status), status, assignedOwner, internalNotes, internalNotes, reviewedAt, inquiryReviewMatch[1]).run();
    if (result.meta?.changes !== 1) return json({ error: 'This inquiry was not found.' }, 404);
    return json({ ok: true, id: inquiryReviewMatch[1], status, assignedOwner, reviewedAt });
  }
  const inquiryReplyMatch = route.match(/^\/api\/admin\/inquiries\/([a-f0-9-]{36})\/reply$/i);
  if (inquiryReplyMatch && request.method === 'POST') {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the protected review page to reply to an inquiry.' }, 403);
    const authorization = await reviewAuthorization(request, env);
    if (!authorization.ok) return json({ error: authorization.error }, authorization.status);
    let data;
    try { data = await readBody(request, 5000); } catch (error) { return json({ error: error.message }, 400); }
    if (Object.keys(data).some(key => !['subject', 'body'].includes(key))) return json({ error: 'Only a subject and reply message are accepted.' }, 400);
    const subject = text(data.subject, 160);
    const body = text(data.body, 3000);
    if (subject.length < 3 || body.length < 10 || /[\r\n]/.test(subject)) return json({ error: 'Enter a valid subject and a reply of at least 10 characters.' }, 400);
    const inquiry = await env.DB.prepare('SELECT id, name, email, pipeline_status FROM inquiries WHERE id = ?')
      .bind(inquiryReplyMatch[1]).first();
    if (!inquiry) return json({ error: 'This inquiry was not found.' }, 404);
    if (inquiry.pipeline_status === 'closed') return json({ error: 'Reopen this inquiry before sending a reply.' }, 409);
    const delivery = await sendTransactionalEmail(env, {
      to: inquiry.email,
      subject,
      text: `${body}\n\nLuxentia concierge · Response window: within 24 hours.\nrayhanpatel9898@gmail.com`,
      replyTo: 'rayhanpatel9898@gmail.com',
    });
    if (!delivery.sent) return json({ error: delivery.status === 'not_configured'
      ? 'Reply was not sent: outbound email is disabled in this local build.'
      : 'The email provider did not confirm delivery. The inquiry was not marked replied.' }, 503);
    const now = new Date().toISOString();
    await env.DB.prepare(`UPDATE inquiries SET status = 'contacted', pipeline_status = 'replied', reply_subject = ?, reply_body = ?,
      reply_sent_at = ?, reviewed_at = ? WHERE id = ?`).bind(subject, body, now, now, inquiry.id).run();
    return json({ ok: true, id: inquiry.id, status: 'replied', sentAt: now }, 202);
  }
  const profileChangeReviewMatch = route.match(/^\/api\/admin\/partner-profile-changes\/([a-f0-9-]{36})\/review$/i);
  if (profileChangeReviewMatch && request.method === 'POST') {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the protected review page to moderate a host profile change.' }, 403);
    const authorization = await reviewAuthorization(request, env);
    if (!authorization.ok) return json({ error: authorization.error }, authorization.status);
    let data;
    try { data = await readBody(request, 1000); } catch (error) { return json({ error: error.message }, 400); }
    if (Object.keys(data).some(key => !['decision', 'reviewerNote'].includes(key)) || !['approve', 'reject'].includes(data.decision)) {
      return json({ error: 'Choose approve or reject and provide only a private reviewer note.' }, 400);
    }
    const change = await env.DB.prepare(`SELECT c.id, c.partner_id, c.payload_json FROM partner_profile_changes c
      JOIN partner_submissions p ON p.id = c.partner_id WHERE c.id = ? AND c.status = 'pending_review'
        AND p.request_type = 'new_business' AND p.status = 'approved'`).bind(profileChangeReviewMatch[1]).first();
    if (!change) return json({ error: 'This pending host change was not found or its business is no longer approved.' }, 409);
    let payload;
    try { payload = JSON.parse(change.payload_json); } catch { return json({ error: 'The saved host change could not be read.' }, 500); }
    const reviewedAt = new Date().toISOString();
    const reviewerNote = text(data.reviewerNote, 500);
    if (data.decision === 'reject') {
      const result = await env.DB.prepare(`UPDATE partner_profile_changes SET status = 'rejected', reviewer_note = ?, reviewed_at = ?
        WHERE id = ? AND status = 'pending_review'`).bind(reviewerNote, reviewedAt, change.id).run();
      if (result.meta?.changes !== 1) return json({ error: 'The host change was already reviewed.' }, 409);
      return json({ ok: true, id: change.id, status: 'rejected', reviewedAt });
    }
    const currentListing = await env.DB.prepare(`SELECT id, type, destination_id, local_tip, featured_story, featured_video_url FROM listings
      WHERE partner_submission_id = ? AND status = 'published' AND is_placeholder = 0 LIMIT 1`).bind(change.partner_id).first();
    const listingTitle = payload.listingTitle || payload.businessName;
    const listingDescription = payload.listingDescription || payload.businessDescription;
    const statements = [
      env.DB.prepare(`UPDATE partner_submissions SET business_name = ?, destination = ?, website = ?, business_description = ?,
        listing_title = ?, listing_category = ?, listing_subcategory = ?, listing_destination = ?, listing_detail = ?, listing_description = ?, host_updated_at = ?
        WHERE id = ? AND request_type = 'new_business' AND status = 'approved'`)
        .bind(payload.businessName, payload.destination, payload.website, payload.businessDescription,
          payload.listingTitle, payload.listingTitle ? payload.category : '', payload.listingTitle ? payload.listingSubcategory : '',
          payload.listingTitle ? payload.listingDestination : '', payload.listingTitle ? payload.listingDetail : '',
          payload.listingTitle ? payload.listingDescription : '', reviewedAt, change.partner_id),
      env.DB.prepare(`UPDATE businesses SET name = ?, website = ?, description = ?, updated_at = ?
        WHERE partner_submission_id = ? AND status = 'approved'`).bind(payload.businessName, payload.website, payload.businessDescription, reviewedAt, change.partner_id),
    ];
    if (currentListing) {
      const destinationName = payload.listingDestination || payload.destination;
      const destinationRow = await env.DB.prepare('SELECT id FROM destinations WHERE lower(name) = lower(?) OR slug = ? LIMIT 1')
        .bind(destinationName, destinationName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).first();
      const plan = await readBusinessPlan(env, change.partner_id);
      const featuredActive = hasFeaturedEntitlement(plan, env, request);
      statements.push(env.DB.prepare(`UPDATE listings SET title = ?, summary = ?, description = ?, location_name = ?,
        destination_id = COALESCE(?, destination_id), host_person_name = ?, host_photo_url = ?, host_story = ?, local_tip = ?,
        featured_story = ?, featured_video_url = ?, updated_at = ?
        WHERE id = ? AND partner_submission_id = ? AND status = 'published' AND is_placeholder = 0`)
        .bind(listingTitle, listingDescription.slice(0, 240), listingDescription, destinationName, destinationRow?.id || null,
          payload.hostPersonName || '', payload.hostPhotoUrl || '', payload.hostStory || '', payload.localTip ?? currentListing.local_tip ?? '',
          featuredActive ? (payload.featuredStory ?? currentListing.featured_story ?? '') : currentListing.featured_story ?? '',
          featuredActive ? (payload.featuredVideoUrl ?? currentListing.featured_video_url ?? '') : currentListing.featured_video_url ?? '',
          reviewedAt, currentListing.id, change.partner_id));
      const photoLimit = featuredActive ? 6 : 3;
      statements.push(env.DB.prepare('DELETE FROM media WHERE listing_id = ? AND submitted_by_host = 1 AND sort_order < ?')
        .bind(currentListing.id, photoLimit));
      for (const [index, photo] of (Array.isArray(payload.photos) ? payload.photos.slice(0, photoLimit) : []).entries()) {
        statements.push(env.DB.prepare(`INSERT INTO media (id, listing_id, url, alt_text, attribution, license_url, is_placeholder, sort_order, created_at, submitted_by_host)
          VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 1)`)
          .bind(crypto.randomUUID(), currentListing.id, photo.url, photo.altText, photo.attribution, photo.licenseUrl, index, reviewedAt));
      }
    } else if (payload.hostPersonName || payload.hostPhotoUrl || payload.hostStory || payload.localTip
      || payload.featuredStory || payload.featuredVideoUrl || (Array.isArray(payload.photos) && payload.photos.length)) {
      return json({ error: 'The listing attached to this host profile is no longer published. No changes were applied.' }, 409);
    }
    statements.push(env.DB.prepare(`UPDATE partner_profile_changes SET status = 'approved', reviewer_note = ?, reviewed_at = ?
      WHERE id = ? AND status = 'pending_review'`).bind(reviewerNote, reviewedAt, change.id));
    const applied = await env.DB.batch(statements);
    if (Number(applied?.[0]?.meta?.changes || 0) !== 1 || Number(applied?.at(-1)?.meta?.changes || 0) !== 1
      || (currentListing && Number(applied?.[2]?.meta?.changes || 0) !== 1)) {
      return json({ error: 'The profile could not be updated safely. Refresh the queue and verify this business.' }, 409);
    }
    return json({ ok: true, id: change.id, status: 'approved', reviewedAt });
  }
  const reviewMatch = route.match(/^\/api\/admin\/partner-submissions\/([a-f0-9-]{36})\/review$/i);
  if (reviewMatch && request.method === 'POST') {
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the protected review page to review a business request.' }, 403);
    const authorization = await reviewAuthorization(request, env);
    if (!authorization.ok) return json({ error: authorization.error }, authorization.status);
    let data;
    try { data = await readBody(request, 2000); } catch (error) { return json({ error: error.message }, 400); }
    const decision = text(data.decision, 16);
    if (!['approve', 'reject'].includes(decision)) return json({ error: 'Choose approve or reject.' }, 400);
    const status = decision === 'approve' ? 'approved' : 'rejected';
    const reviewedAt = new Date().toISOString();
    const note = text(data.reviewerNote, 500);
    const submission = await env.DB.prepare("SELECT * FROM partner_submissions WHERE id = ? AND status = 'pending_review'").bind(reviewMatch[1]).first();
    if (!submission) return json({ error: 'This submission was not found or has already been reviewed.' }, 409);
    if (decision === 'approve' && submission.request_type === 'claim_profile') {
      const profile = await env.DB.prepare("SELECT id FROM partner_submissions WHERE id = ? AND request_type = 'new_business' AND status = 'approved'").bind(submission.claimed_profile_id).first();
      if (!profile) return json({ error: 'The approved profile linked to this claim is no longer available.' }, 409);
      const updateProfile = submission.listing_title
        ? env.DB.prepare(`UPDATE partner_submissions SET business_name = ?, business_category = ?, business_specialty = ?, business_country = ?, destination = ?, website = ?,
          business_description = ?, contact_name = ?, contact_role = ?, contact_email = ?, contact_phone = ?,
          listing_title = ?, listing_category = ?, listing_subcategory = ?, listing_destination = ?, listing_detail = ?, listing_description = ?, reviewed_at = ?
          WHERE id = ? AND request_type = 'new_business' AND status = 'approved'`).bind(
          submission.business_name, submission.business_category, submission.business_specialty, submission.business_country, submission.destination, submission.website,
          submission.business_description, submission.contact_name, submission.contact_role, submission.contact_email, submission.contact_phone,
          submission.listing_title, submission.listing_category, submission.listing_subcategory, submission.listing_destination, submission.listing_detail, submission.listing_description,
          reviewedAt, submission.claimed_profile_id,
        )
        : env.DB.prepare(`UPDATE partner_submissions SET business_name = ?, business_category = ?, business_specialty = ?, business_country = ?, destination = ?, website = ?,
          business_description = ?, contact_name = ?, contact_role = ?, contact_email = ?, contact_phone = ?, reviewed_at = ?
          WHERE id = ? AND request_type = 'new_business' AND status = 'approved'`).bind(
          submission.business_name, submission.business_category, submission.business_specialty, submission.business_country, submission.destination, submission.website,
          submission.business_description, submission.contact_name, submission.contact_role, submission.contact_email, submission.contact_phone,
          reviewedAt, submission.claimed_profile_id,
        );
      const recordClaim = env.DB.prepare(`UPDATE partner_submissions SET status = 'approved', reviewer_note = ?, reviewed_at = ?
        WHERE id = ? AND status = 'pending_review'`).bind(note, reviewedAt, reviewMatch[1]);
      const results = await env.DB.batch([updateProfile, recordClaim]);
      if (results[0].meta?.changes !== 1 || results[1].meta?.changes !== 1) return json({ error: 'The claim could not be applied. Refresh the queue and check the profile status.' }, 409);
      const directoryProfile = await syncClaimedPartner(env, submission, submission.claimed_profile_id, reviewedAt);
      return json({ ok: true, id: reviewMatch[1], status, updatedProfileId: submission.claimed_profile_id, reviewedAt,
        ...(directoryProfile ? { listingId: directoryProfile.listingId, listingStatus: directoryProfile.status } : {}) });
    }
    const updateSubmission = env.DB.prepare(`UPDATE partner_submissions SET status = ?, reviewer_note = ?, reviewed_at = ?
      WHERE id = ? AND status = 'pending_review'`).bind(status, note, reviewedAt, reviewMatch[1]);
    const batch = [updateSubmission];
    let directoryDraft = null;
    if (decision === 'approve') {
      directoryDraft = await buildPartnerDraftStatements(env, submission, reviewedAt);
      batch.push(...directoryDraft.statements);
    }
    const results = await env.DB.batch(batch);
    if (results[0].meta?.changes !== 1) return json({ error: 'This submission was not found or has already been reviewed.' }, 409);
    return json({ ok: true, id: reviewMatch[1], status, reviewedAt,
      ...(directoryDraft ? { listingId: directoryDraft.listingId, listingSlug: directoryDraft.slug, listingStatus: 'draft' } : {}) });
  }
  const deleteInquiryMatch = route.match(/^\/api\/admin\/inquiries\/([a-f0-9-]{36})$/i);
  if (deleteInquiryMatch && request.method === 'DELETE') {
    const denied = await authorizeConfirmedDelete(request, env);
    if (denied) return denied;
    const result = await env.DB.prepare('DELETE FROM inquiries WHERE id = ?').bind(deleteInquiryMatch[1]).run();
    if (result.meta?.changes !== 1) return json({ error: 'This inquiry was not found.' }, 404);
    return json({ ok: true, deletedRecords: 1 });
  }
  const deletePartnerMatch = route.match(/^\/api\/admin\/partner-submissions\/([a-f0-9-]{36})$/i);
  if (deletePartnerMatch && request.method === 'DELETE') {
    const denied = await authorizeConfirmedDelete(request, env);
    if (denied) return denied;
    const record = await env.DB.prepare('SELECT id, request_type, status FROM partner_submissions WHERE id = ?').bind(deletePartnerMatch[1]).first();
    if (!record) return json({ error: 'This business record was not found.' }, 404);
    if (record.request_type === 'new_business') {
      const claimsBefore = await env.DB.prepare("SELECT COUNT(*) AS count FROM partner_submissions WHERE request_type = 'claim_profile' AND claimed_profile_id = ?")
        .bind(record.id).first();
      const results = await env.DB.batch([
        env.DB.prepare("DELETE FROM partner_submissions WHERE request_type = 'claim_profile' AND claimed_profile_id = ?").bind(record.id),
        env.DB.prepare("DELETE FROM partner_submissions WHERE id = ? AND request_type = 'new_business'").bind(record.id),
      ]);
      const [remainingProfile, remainingClaims] = await Promise.all([
        env.DB.prepare('SELECT 1 AS found FROM partner_submissions WHERE id = ?').bind(record.id).first(),
        env.DB.prepare("SELECT 1 AS found FROM partner_submissions WHERE request_type = 'claim_profile' AND claimed_profile_id = ? LIMIT 1").bind(record.id).first(),
      ]);
      if (remainingProfile || remainingClaims) return json({ error: 'This business profile could not be deleted.' }, 409);
      const claimsDeleted = Number(claimsBefore?.count || results[0].meta?.changes || 0);
      return json({ ok: true, deletedRecords: claimsDeleted + 1, publicProfileRemoved: record.status === 'approved' });
    }
    const result = await env.DB.prepare("DELETE FROM partner_submissions WHERE id = ? AND request_type = 'claim_profile'").bind(record.id).run();
    if (result.meta?.changes !== 1) return json({ error: 'This business request could not be deleted.' }, 409);
    return json({ ok: true, deletedRecords: 1, publicProfileRemoved: false });
  }
  const deleteLegacyApplicationMatch = route.match(/^\/api\/admin\/legacy-applications\/([a-f0-9-]{36})$/i);
  if (deleteLegacyApplicationMatch && request.method === 'DELETE') {
    const denied = await authorizeConfirmedDelete(request, env);
    if (denied) return denied;
    const result = await env.DB.prepare('DELETE FROM listing_applications WHERE id = ?').bind(deleteLegacyApplicationMatch[1]).run();
    if (result.meta?.changes !== 1) return json({ error: 'This legacy business application was not found.' }, 404);
    return json({ ok: true, deletedRecords: 1 });
  }
  const deleteLegacyTripMatch = route.match(/^\/api\/admin\/legacy-trip-requests\/([a-f0-9-]{36})$/i);
  if (deleteLegacyTripMatch && request.method === 'DELETE') {
    const denied = await authorizeConfirmedDelete(request, env);
    if (denied) return denied;
    const result = await env.DB.prepare('DELETE FROM trip_requests WHERE id = ?').bind(deleteLegacyTripMatch[1]).run();
    if (result.meta?.changes !== 1) return json({ error: 'This legacy traveler request was not found.' }, 404);
    return json({ ok: true, deletedRecords: 1 });
  }
  return json({ error: 'Not found.' }, 404);
}

async function brandedErrorResponse(request, env, status) {
  const page = status === 404 ? '/404' : '/500';
  let asset = null;
  try { asset = await env.ASSETS.fetch(new Request(new URL(page, request.url), request)); } catch {}
  const fallback = status === 404
    ? '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex, follow"><title>Page not found — Luxentia</title></head><body style="font:16px system-ui;background:#fcfaf6;color:#18251f;padding:10vh 8vw"><p>LUXENTIA · 404</p><h1>This path wandered off.</h1><p><a href="/">Return home</a> · <a href="/contact">Ask for help</a></p></body></html>'
    : '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex, follow"><title>Something went wrong — Luxentia</title></head><body style="font:16px system-ui;background:#fcfaf6;color:#18251f;padding:10vh 8vw"><p>LUXENTIA · 500</p><h1>We hit a quiet snag.</h1><p>Please try again shortly or <a href="/contact">contact Luxentia</a>.</p></body></html>';
  const headers = new Headers(asset?.ok ? asset.headers : { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  headers.set('Cache-Control', 'no-store');
  for (const [name, value] of Object.entries(securityHeaders(env))) headers.set(name, value);
  return new Response(request.method === 'HEAD' ? null : asset?.ok ? asset.body : fallback, { status, headers });
}
function htmlEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}
function renderJournalArticle(template, row) {
  const canonicalUrl = `${SITEMAP_ORIGIN}/journal/${encodeURIComponent(row.slug)}`;
  const title = text(row.seo_title || row.title, 160) || 'Luxentia Journal';
  const description = text(row.seo_description || row.excerpt, 280) || 'A considered guide from the Luxentia Journal.';
  const label = row.article_type === '48-hours' ? '48 hours in…' : row.article_type === 'local-insider' ? 'Local insider notes' : 'Destination guide';
  const paragraphs = String(row.body_text || '').split(/\n\s*\n/).map(item => item.trim()).filter(Boolean)
    .map(item => `<p>${htmlEscape(item).replace(/\n/g, '<br>')}</p>`).join('');
  const articleUrl = canonicalUrl;
  const schema = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Article', headline: row.title,
    description, datePublished: row.published_at, dateModified: row.updated_at, mainEntityOfPage: articleUrl,
    publisher: { '@type': 'Organization', name: 'Luxentia' } }).replace(/</g, '\\u003c');
  return template
    .replace('<article id="journal-article" aria-busy="true">', '<article id="journal-article" data-server-rendered="true">')
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${htmlEscape(title)} — Luxentia</title>`)
    .replace(/<meta name="description" content="[^"]*">/i, `<meta name="description" content="${htmlEscape(description)}">`)
    .replace(/<meta name="robots" content="[^"]*">/i, '<meta name="robots" content="index, follow">')
    .replace(/<meta property="og:title" content="[^"]*">/i, `<meta property="og:title" content="${htmlEscape(title)} — Luxentia">`)
    .replace(/<meta property="og:description" content="[^"]*">/i, `<meta property="og:description" content="${htmlEscape(description)}">`)
    .replace(/<meta property="og:url" content="[^"]*">/i, `<meta property="og:url" content="${articleUrl}">`)
    .replace(/<link rel="canonical" href="[^"]*">/i, `<link rel="canonical" href="${articleUrl}">`)
    .replace(/<script type="application\/ld\+json" data-schema="article">[\s\S]*?<\/script>/i,
      `<script type="application/ld+json" data-schema="article">${schema}</script>`)
    .replace(/(<p class="eyebrow" id="article-type">)[\s\S]*?(<\/p>)/i, `$1${htmlEscape(label)}$2`)
    .replace(/(<h1 id="article-title">)[\s\S]*?(<\/h1>)/i, `$1${htmlEscape(row.title)}$2`)
    .replace(/(<p id="article-excerpt" class="journal-lead">)[\s\S]*?(<\/p>)/i, `$1${htmlEscape(row.excerpt)}$2`)
    .replace(/(<p id="article-meta" class="journal-meta">)[\s\S]*?(<\/p>)/i,
      `$1${htmlEscape([row.destination_name, row.published_at ? new Date(row.published_at).toISOString().slice(0, 10) : ''].filter(Boolean).join(' · '))}$2`)
    .replace(/<div id="article-body" class="journal-body">[\s\S]*?<\/div>/i, `<div id="article-body" class="journal-body">${paragraphs}</div>`);
}
function renderJournalIndex(template, rows) {
  const labels = { guide: 'Destination guide', '48-hours': '48 hours in…', 'local-insider': 'Local insider notes' };
  const cards = rows.map(row => `<article class="journal-card"><p class="eyebrow">${htmlEscape(labels[row.article_type] || 'Journal')}</p>`
    + `<h3><a href="/journal/${encodeURIComponent(row.slug)}">${htmlEscape(row.title)}</a></h3>`
    + `${row.destination_name ? `<p class="journal-meta">${htmlEscape(row.destination_name)}</p>` : ''}`
    + `<p>${htmlEscape(row.excerpt)}</p><p class="journal-meta">${htmlEscape(String(row.published_at || '').slice(0, 10))}</p></article>`).join('');
  const content = cards || '<p class="journal-empty">The Journal is being prepared. No articles have been published yet. Drafts remain private until their details are checked.</p>';
  return template.replace(/<div id="journal-list" class="journal-grid" aria-live="polite" aria-busy="true">[\s\S]*?<\/div>/i,
    `<div id="journal-list" class="journal-grid" aria-live="polite" data-server-rendered="true">${content}</div>`)
    .replace(/<meta name="robots" content="[^"]*">/i, rows.length ? '' : '<meta name="robots" content="noindex, follow">');
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/directory.html' && ['GET', 'HEAD'].includes(request.method)) {
      return secureResponse(new Response(null, { status: 308, headers: { Location: `/directory${url.search}` } }), env, request);
    }
    if (url.pathname === '/sitemap.xml') {
      if (!['GET', 'HEAD'].includes(request.method)) return secureResponse(sitemapResponse([], 405, request.method), env, request);
      try { return secureResponse(await dynamicSitemap(env, request.method), env, request); }
      catch (error) {
        console.error('Sitemap generation failed:', error?.message || 'unknown error');
        return secureResponse(sitemapResponse(SITEMAP_BASE_PATHS, 503, request.method), env, request);
      }
    }
    if (url.pathname.startsWith('/api/')) {
      if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(request.method)) return secureResponse(json({ error: 'Method not allowed.' }, 405), env, request);
      try { return secureResponse(await handleApi(request, env, url), env, request); }
      catch (error) {
        console.error('API request failed:', error?.message || 'unknown error');
        return secureResponse(json({ error: 'Something went wrong. Please try again shortly.' }, 500), env, request);
      }
    }
    const journalIndexRoute = ['/journal', '/journal/'].includes(url.pathname) && ['GET', 'HEAD'].includes(request.method);
    const directoryIndexRoute = ['/directory', '/directory/'].includes(url.pathname) && ['GET', 'HEAD'].includes(request.method);
    const cleanDetailPath = url.pathname.match(/^\/(destinations|stays|experiences|journal)\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/);
    const sharedTripPath = url.pathname.match(/^\/trip\/([a-f0-9]{64})\/?$/i);
    let assetRequest = request;
    if (cleanDetailPath && ['GET', 'HEAD'].includes(request.method)) {
      const templateUrl = new URL(request.url);
      templateUrl.pathname = cleanDetailPath[1] === 'destinations' ? '/destination-detail'
        : cleanDetailPath[1] === 'journal' ? '/journal-article' : '/listing-detail';
      assetRequest = new Request(templateUrl, request);
    } else if (journalIndexRoute) {
      const templateUrl = new URL(request.url);
      // Asset binding maps the extensionless path to journal.html. Asking it for
      // /journal.html canonicalizes back to /journal and loops through this route.
      templateUrl.pathname = '/journal';
      assetRequest = new Request(templateUrl, request);
    } else if (directoryIndexRoute) {
      const templateUrl = new URL(request.url);
      templateUrl.pathname = '/directory';
      assetRequest = new Request(templateUrl, request);
    } else if (sharedTripPath && ['GET', 'HEAD'].includes(request.method)) {
      const templateUrl = new URL(request.url);
      templateUrl.pathname = '/shared-trip';
      assetRequest = new Request(templateUrl, request);
    }
    let response;
    try { response = await env.ASSETS.fetch(assetRequest); }
    catch (error) {
      console.error('Static asset request failed:', error?.message || 'unknown error');
      return secureResponse(await brandedErrorResponse(request, env, 500), env, request);
    }
    if (journalIndexRoute && request.method === 'GET' && response.ok) {
      const { results } = await env.DB.prepare(`SELECT slug, article_type, title, excerpt, destination_name, published_at
        FROM journal_articles WHERE status = 'published' AND is_placeholder = 0 AND published_at IS NOT NULL
        ORDER BY published_at DESC, title COLLATE NOCASE LIMIT 100`).all();
      const html = renderJournalIndex(await response.text(), results || []);
      const responseHeaders = new Headers(response.headers);
      responseHeaders.delete('content-length'); responseHeaders.delete('content-encoding'); responseHeaders.delete('etag');
      response = new Response(html, { status: response.status, statusText: response.statusText, headers: responseHeaders });
    }
    if (directoryIndexRoute && request.method === 'GET' && response.ok) {
      try {
        const { results } = await env.DB.prepare(`SELECT l.slug, l.title, l.type, l.summary, l.location_name,
            b.name AS business_name, d.name AS destination_name
          FROM listings l LEFT JOIN businesses b ON b.id = l.business_id LEFT JOIN destinations d ON d.id = l.destination_id
          WHERE l.status = 'published' AND l.is_placeholder = 0 AND ${PUBLIC_LISTING_ELIGIBILITY}
          ORDER BY l.title COLLATE NOCASE LIMIT 200`).all();
        const html = renderDirectoryIndex(await response.text(), results || []);
        const responseHeaders = new Headers(response.headers);
        responseHeaders.delete('content-length'); responseHeaders.delete('content-encoding'); responseHeaders.delete('etag');
        response = new Response(html, { status: response.status, statusText: response.statusText, headers: responseHeaders });
      } catch (error) {
        console.error('Directory rendering failed:', error?.message || 'unknown error');
        return secureResponse(await brandedErrorResponse(request, env, 500), env, request);
      }
    }
    if (cleanDetailPath && ['GET', 'HEAD'].includes(request.method) && response.ok) {
      const seo = await detailSeo(env, cleanDetailPath);
      if (seo.found === false) return secureResponse(await brandedErrorResponse(request, env, 404), env, request);
      if (seo.found === null) return secureResponse(await brandedErrorResponse(request, env, 500), env, request);
      const { robots, canonicalPath } = seo;
      if (request.method === 'HEAD') {
        const headHeaders = new Headers(response.headers);
        for (const [name, value] of Object.entries(securityHeaders(env))) headHeaders.set(name, value);
        return secureResponse(new Response(null, { status: 200, headers: headHeaders }), env, request);
      }
      const canonicalUrl = new URL(canonicalPath, SITEMAP_ORIGIN).href;
      let html = await response.text();
      if (cleanDetailPath[1] === 'journal') {
        const article = seo.row;
        if (!article) return secureResponse(await brandedErrorResponse(request, env, 404), env, request);
        html = renderJournalArticle(html, article);
      } else if (cleanDetailPath[1] === 'destinations') {
        html = renderDestinationDetail(html, seo.row, canonicalUrl, robots);
      } else {
        html = renderListingDetail(html, seo.row, canonicalUrl, robots);
      }
      const responseHeaders = new Headers(response.headers);
      responseHeaders.delete('content-length');
      responseHeaders.delete('content-encoding');
      responseHeaders.delete('etag');
      response = new Response(html, { status: response.status, statusText: response.statusText, headers: responseHeaders });
    }
    if (response.status === 404) return secureResponse(await brandedErrorResponse(request, env, 404), env, request);
    if (response.status >= 500) return secureResponse(await brandedErrorResponse(request, env, 500), env, request);
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(securityHeaders(env))) headers.set(name, value);
    return secureResponse(new Response(response.body, { status: response.status, statusText: response.statusText, headers }), env, request);
  },
};
