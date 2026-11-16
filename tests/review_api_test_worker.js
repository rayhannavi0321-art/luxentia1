import { createHostApi, consumeIpRateLimit } from '../src/host-auth.js';
import { createDirectoryApi } from '../src/directory-api.js';
import { createReviewApi } from '../src/review-api.js';

const mockPhotos = new Map();
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
function text(value, max = 1000) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
}
function validEmail(value, max = 254) {
  return typeof value === 'string' && value.length <= max && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
function safeHttpUrl(value, max = 2000) {
  const candidate = text(value, max);
  if (!candidate) return '';
  try {
    const url = new URL(candidate);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}
async function readBody(request, maxBytes = 16_000) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new Error('Request body is too large.');
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) throw new Error('Request body is too large.');
  if (!raw) return {};
  const value = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Send a JSON object.');
  return value;
}
function sameOriginJsonRequest(request) {
  const origin = request.headers.get('origin');
  return Boolean(origin && origin === new URL(request.url).origin
    && (request.headers.get('content-type') || '').toLowerCase().startsWith('application/json'));
}
async function reviewAuthorization(request, env) {
  const expected = env.LUXENTIA_REVIEW_TOKEN;
  const header = request.headers.get('authorization') || '';
  const provided = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (typeof expected !== 'string' || expected.length < 32) return { ok: false, status: 503, error: 'Private review is not configured.' };
  const [actual, wanted] = await Promise.all([
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(provided)),
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(expected)),
  ]);
  const a = new Uint8Array(actual); const b = new Uint8Array(wanted); let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  if (!provided || difference) {
    await consumeIpRateLimit(env, request, 'isolated-review-key', 50).catch(() => false);
    return { ok: false, status: 401, error: 'A valid review key is required.' };
  }
  return { ok: true };
}
async function resolveIdentity(request, env) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/, '');
  if (!token.startsWith('synthetic-')) return { ok: false, status: 401, error: 'Synthetic test identity required.' };
  const createdAt = token.includes('new-account') ? env.TEST_NEW_ACCOUNT_CREATED_AT : '2020-01-01T00:00:00.000Z';
  return { ok: true, user: { id: '00000000-0000-4000-8000-000000000001', email: 'reviewer@example.test', createdAt } };
}
const hostApi = createHostApi({
  json, text, readBody, sameOriginJsonRequest, validEmail, safeHttpUrl,
  recordAnalyticsEvent: async () => {},
  sendInquiryConfirmation: async () => ({ status: 'not_configured' }),
  pipelineStatus: row => row?.pipeline_status || (row?.status === 'contacted' ? 'in_progress' : row?.status || 'new'),
  legacyInquiryStatus: status => status === 'closed' ? 'closed' : status === 'new' ? 'new' : 'contacted',
  validInquiryKey: () => false,
  findInquiryBySubmissionKey: async () => null,
  replayInquiry: async () => json({ error: 'Not implemented in this test Worker.' }, 501),
  reviewAuthorization,
  BUSINESS_SPECIALTIES: {},
  LISTING_SUBCATEGORIES: { real_estate: new Set(['stay']), tourism_company: new Set(['guided_tour']) },
});
const directoryApi = createDirectoryApi({ json, text, readBody, sameOriginJsonRequest, safeHttpUrl, reviewAuthorization });
const reviewApi = createReviewApi({
  json, text, readBody, sameOriginJsonRequest, reviewAuthorization, resolveIdentity,
  photoStorage: {
    async put({ key, bytes, contentType }) { mockPhotos.set(key, { bytes: new Uint8Array(bytes), contentType }); },
    async get(key) { const object = mockPhotos.get(key); return object ? { body: object.bytes, contentType: object.contentType } : null; },
    async delete(key) { mockPhotos.delete(key); },
  },
});
function reopenBeforeModeration(db, inquiryId) {
  let reopened = false;
  function wrapStatement(statement) {
    return new Proxy(statement, { get(target, property) {
      if (property === 'bind') return (...values) => wrapStatement(target.bind(...values));
      if (property === 'run') return async (...args) => {
        if (!reopened) {
          reopened = true;
          await db.prepare("UPDATE inquiries SET status = 'new' WHERE id = ? AND status = 'closed'").bind(inquiryId).run();
        }
        return target.run(...args);
      };
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    } });
  }
  return new Proxy(db, { get(target, property) {
    if (property === 'prepare') return query => {
      const statement = target.prepare(query);
      return !reopened && /^\s*UPDATE\s+reviews\s+SET\s+(?:status\s*=\s*'approved'|flagged\s*=\s*1|status\s*=\s*'rejected')/i.test(query)
        ? wrapStatement(statement) : statement;
    };
    const value = Reflect.get(target, property, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/health' && request.method === 'GET') {
      try {
        await Promise.all([
          env.DB.prepare('SELECT 1 FROM review_invites LIMIT 0').first(),
          env.DB.prepare('SELECT 1 FROM reviews LIMIT 0').first(),
          env.DB.prepare('SELECT 1 FROM review_photos LIMIT 0').first(),
          env.DB.prepare('SELECT 1 FROM review_replies LIMIT 0').first(),
          env.DB.prepare('SELECT 1 FROM review_ip_activity LIMIT 0').first(),
        ]);
        return json({ ok: true, database: 'connected' });
      } catch { return json({ ok: false, database: 'unavailable' }, 503); }
    }
    if (url.pathname.startsWith('/api/')) {
      if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(request.method)) return json({ error: 'Method not allowed.' }, 405);
      const moderationRoute = /^\/api\/admin\/reviews\/[a-f0-9-]{36}\/moderate$/i.test(url.pathname);
      const raceInquiryId = moderationRoute ? request.headers.get('x-test-reopen-inquiry-before-moderation') : null;
      const reviewEnv = raceInquiryId ? { ...env, DB: reopenBeforeModeration(env.DB, raceInquiryId) } : env;
      for (const api of [directoryApi, hostApi, reviewApi]) {
        try {
          const response = await api(request, api === reviewApi ? reviewEnv : env, url);
          if (response) return response;
        } catch (error) {
          console.error('Isolated API error:', error?.message || 'unknown error');
          return json({ error: 'Isolated API request failed.' }, 500);
        }
      }
      return json({ error: 'Not found.' }, 404);
    }
    return json({ error: 'Not found.' }, 404);
  },
};
