import { createTravelerApi } from '../src/traveler-api.js';

// This entrypoint is exclusively for an isolated local D1 regression test.
// It does not configure or enable Supabase or any production identity provider.
const TEST_USERS = new Map([
  ['synthetic-account-a-token', { id: '82c48436-755a-4c8f-ae72-4ed41705b4bf', email: 'traveler-a@example.test' }],
  ['synthetic-account-b-token', { id: '1a37c6f4-d509-4a6c-97ee-3917666e57b4', email: 'traveler-b@example.test' }],
]);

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
async function verifySyntheticIdentity(request) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const user = TEST_USERS.get(token);
  return user
    ? { ok: true, user: { ...user } }
    : { ok: false, status: 401, error: 'A fixed synthetic test identity is required.' };
}

const travelerApi = createTravelerApi({
  json,
  text,
  readBody,
  sameOriginJsonRequest,
  safeHttpUrl,
  consumeIpRateLimit: async () => true,
  resolveIdentity: verifySyntheticIdentity,
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const readonlyRoute = request.method === 'GET' && ['/api/account', '/api/account/export', '/api/account/trips', '/api/account/places'].includes(url.pathname);
    const createRoute = request.method === 'POST' && ['/api/account/trips', '/api/account/places'].includes(url.pathname);
    const tripPlaceRoute = /^\/api\/account\/trips\/[a-f0-9-]{36}\/places$/i.test(url.pathname) && ['GET', 'POST'].includes(request.method);
    if (!readonlyRoute && !createRoute && !tripPlaceRoute) {
      return json({ error: 'This isolated traveler test exposes only synthetic account and quota routes.' }, 404);
    }
    return await travelerApi(request, env, url) || json({ error: 'Not found.' }, 404);
  },
};
