import { createTravelerApi, travelerAuthConfig } from '../src/traveler-api.js';

const TARGET_USER = { id: '4be0d5d4-bce7-4a59-9f17-264b491bd101', email: 'traveler-delete@example.test' };
const OTHER_USER = { id: '4be0d5d4-bce7-4a59-9f17-264b491bd102', email: 'unrelated-traveler@example.test' };
const TARGET_TOKEN = 'synthetic-local-traveler-access-token';
const OTHER_TOKEN = 'synthetic-local-other-traveler-access-token';
const UNVERIFIED_TOKEN = 'synthetic-local-unverified-traveler-access-token';
const providerDeleteCalls = [];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
function text(value, max) {
  return typeof value === 'string' ? value.trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, max) : '';
}
async function readBody(request, maxBytes = 8000) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > maxBytes) throw new Error('Request is too large.');
  const raw = await request.text();
  if (raw.length > maxBytes) throw new Error('Request is too large.');
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch { throw new Error('Please send valid form data.'); }
}
function sameOriginJsonRequest(request) {
  if ((request.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase() !== 'application/json') return false;
  try { return request.headers.get('origin') === new URL(request.url).origin; } catch { return false; }
}
function safeHttpUrl(value, max = 300) {
  const candidate = text(value, max);
  if (!candidate) return '';
  try {
    const url = new URL(candidate);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}
async function resolveSyntheticIdentity(request) {
  const authorization = request.headers.get('authorization') || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  if (token === TARGET_TOKEN) return { ok: true, user: { ...TARGET_USER } };
  if (token === OTHER_TOKEN) return { ok: true, user: { ...OTHER_USER } };
  if (token === UNVERIFIED_TOKEN) return { ok: false, status: 403, error: 'A verified email address is required.' };
  return { ok: false, status: 401, error: 'A fixed synthetic test identity is required.' };
}
async function deleteSyntheticIdentity(env, userId) {
  const serviceRoleKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === 'string' ? env.SUPABASE_SERVICE_ROLE_KEY : '';
  if (!serviceRoleKey || serviceRoleKey === env.SUPABASE_ANON_KEY) return { ready: false, deleted: false };
  providerDeleteCalls.push(userId);
  if (env.TEST_DELETE_PROVIDER_MODE === 'success') return { ready: true, deleted: true };
  if (env.TEST_DELETE_PROVIDER_MODE === 'failure') return { ready: true, deleted: false };
  return { ready: false, deleted: false };
}

const travelerApi = createTravelerApi({
  json,
  text,
  readBody,
  sameOriginJsonRequest,
  safeHttpUrl,
  consumeIpRateLimit: async () => true,
  resolveIdentity: resolveSyntheticIdentity,
  deleteIdentity: deleteSyntheticIdentity,
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/health' && request.method === 'GET') {
      try {
        await env.DB.prepare('SELECT 1').first();
        return json({ ok: true, database: 'connected' });
      } catch { return json({ ok: false, database: 'unavailable' }, 503); }
    }
    if (url.pathname === '/api/auth/config' && request.method === 'GET') return json(travelerAuthConfig(env));
    if (url.pathname === '/__test__/provider-delete-calls' && request.method === 'GET') return json({ calls: providerDeleteCalls });
    if (url.pathname === '/__test__/provider-delete-calls/reset' && request.method === 'POST') {
      providerDeleteCalls.length = 0;
      return json({ ok: true });
    }
    return await travelerApi(request, env, url) || json({ error: 'Not found.' }, 404);
  },
};
