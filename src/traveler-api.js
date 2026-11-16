import { configuredSupabase, travelerAuthConfig } from './traveler-auth-config.js';

export { travelerAuthConfig } from './traveler-auth-config.js';

const UUID_RE = /^[a-f0-9-]{36}$/i;
const SHARE_TOKEN_RE = /^[a-f0-9]{64}$/i;
const MAX_ACCOUNT_TRIPS = 100;
const MAX_TRIP_PLACES = 60;

export async function resolveTravelerIdentity(request, env) {
  const config = travelerAuthConfig(env);
  if (!config.enabled) return { ok: false, status: 503, error: 'Traveler accounts are not enabled until an approved identity provider and email delivery setup are ready.' };
  const supabase = configuredSupabase(env);
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token || token.length > 8192) return { ok: false, status: 401, error: 'Sign in to access this traveler account.' };
  let response;
  try {
    response = await fetch(`${supabase.url}/auth/v1/user`, {
      headers: { apikey: supabase.anonKey, authorization: `Bearer ${token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    return { ok: false, status: 503, error: 'Traveler sign-in could not be verified right now. Please try again.' };
  }
  if (response.status === 401 || response.status === 403) return { ok: false, status: 401, error: 'Your sign-in has expired. Please sign in again.' };
  if (!response.ok) return { ok: false, status: 503, error: 'Traveler sign-in could not be verified right now. Please try again.' };
  let user;
  try { user = await response.json(); } catch { user = null; }
  const id = typeof user?.id === 'string' ? user.id : '';
  const email = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
  const verified = Boolean(user?.email_confirmed_at || user?.confirmed_at);
  if (!UUID_RE.test(id) || !email || !validEmail(email) || !verified) {
    return { ok: false, status: 403, error: 'A verified email address is required before traveler data can sync.' };
  }
  return { ok: true, user: { id, email, createdAt: typeof user.created_at === 'string' ? user.created_at : null } };
}

function validEmail(value) {
  return typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
async function deleteSupabaseIdentity(env, userId) {
  const supabase = configuredSupabase(env);
  const serviceRoleKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === 'string' ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : '';
  if (!supabase || !serviceRoleKey || serviceRoleKey.length > 4096 || serviceRoleKey === supabase.anonKey) {
    return { ready: false, deleted: false };
  }
  try {
    const response = await fetch(`${supabase.url}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers: { apikey: serviceRoleKey, authorization: `Bearer ${serviceRoleKey}`, accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    return { ready: true, deleted: response.ok };
  } catch {
    return { ready: true, deleted: false };
  }
}
function validDate(value) {
  if (!value) return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value ? null : value;
}
function positiveInteger(value, minimum, maximum) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : null;
}
function coordinates(data) {
  const hasLat = data.latitude !== undefined && data.latitude !== null && data.latitude !== '';
  const hasLon = data.longitude !== undefined && data.longitude !== null && data.longitude !== '';
  if (!hasLat && !hasLon) return { ok: true, latitude: null, longitude: null };
  const latitude = Number(data.latitude);
  const longitude = Number(data.longitude);
  if (!hasLat || !hasLon || !Number.isFinite(latitude) || !Number.isFinite(longitude)
    || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return { ok: false };
  return { ok: true, latitude, longitude };
}
function safePlaceUrl(value, safeHttpUrl, text) {
  const candidate = text(value, 500);
  if (!candidate) return '';
  if (/^\/(?!\/)[^\u0000-\u001f\\]*$/.test(candidate)) return candidate;
  return safeHttpUrl(candidate, 500) || null;
}
function makeShareToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function hashToken(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function notebookCredentialMatches(env, visitorId, notebookSecret) {
  const credential = await env.DB.prepare('SELECT credential_hash FROM traveler_notebook_credentials WHERE visitor_id = ?')
    .bind(visitorId).first();
  // No row means this notebook predates browser-key binding; its random visitor ID remains a bearer credential.
  if (!credential) return true;
  return Boolean(notebookSecret && await hashToken(notebookSecret) === credential.credential_hash);
}
function tripPlace(row) {
  return {
    id: row.id, name: row.name, place_url: row.place_url, day_number: row.day_number,
    sort_order: row.sort_order, latitude: row.latitude, longitude: row.longitude,
  };
}
async function placesForTrips(env, trips) {
  if (!trips.length) return [];
  const ids = trips.map(trip => trip.id);
  const placeholders = ids.map(() => '?').join(',');
  const { results } = await env.DB.prepare(`SELECT id, trip_id, name, place_url, day_number, sort_order, latitude, longitude
    FROM traveler_trip_places WHERE trip_id IN (${placeholders}) ORDER BY day_number, sort_order, created_at`).bind(...ids).all();
  return results || [];
}
async function ownedTrip(env, userId, tripId) {
  return env.DB.prepare(`SELECT id, user_id, source_plan_id, name, destination, travel_date, style,
      public_share_token_hash, created_at, updated_at
    FROM traveler_trips WHERE id = ? AND user_id = ?`).bind(tripId, userId).first();
}
async function linkVerifiedInquiries(env, user) {
  // Supabase's /user response is the verification step; only exact, verified-email matches are associated.
  await env.DB.prepare(`UPDATE inquiries SET traveler_user_id = ?
    WHERE traveler_user_id IS NULL AND lower(email) = ?`).bind(user.id, user.email).run();
}
async function accountSnapshot(env, user) {
  await linkVerifiedInquiries(env, user);
  const [tripResult, placeResult, inquiryResult] = await Promise.all([
    env.DB.prepare(`SELECT id, source_plan_id, name, destination, travel_date, style, public_share_token_hash, created_at, updated_at
      FROM traveler_trips WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?`).bind(user.id, MAX_ACCOUNT_TRIPS).all(),
    env.DB.prepare(`SELECT id, name, place_url, latitude, longitude, created_at, updated_at
      FROM traveler_saved_places WHERE user_id = ? ORDER BY created_at DESC LIMIT 200`).bind(user.id).all(),
    env.DB.prepare(`SELECT id, destination, timing, status, created_at
      FROM inquiries WHERE traveler_user_id = ? ORDER BY created_at DESC LIMIT 200`).bind(user.id).all(),
  ]);
  const trips = tripResult.results || [];
  const places = await placesForTrips(env, trips);
  const placesByTrip = new Map();
  for (const place of places) {
    if (!placesByTrip.has(place.trip_id)) placesByTrip.set(place.trip_id, []);
    placesByTrip.get(place.trip_id).push(tripPlace(place));
  }
  return {
    account: { email: user.email },
    trips: trips.map(trip => ({ id: trip.id, source_plan_id: trip.source_plan_id, name: trip.name || trip.destination,
      destination: trip.destination, travel_date: trip.travel_date, style: trip.style,
      is_shared: Boolean(trip.public_share_token_hash), created_at: trip.created_at, updated_at: trip.updated_at,
      places: placesByTrip.get(trip.id) || [] })),
    savedPlaces: placeResult.results || [],
    inquiries: inquiryResult.results || [],
    reviews: [],
    reviewStatus: 'not_available',
    emailStatus: 'not_configured',
  };
}

// Production callers use the provider verifier by default; isolated tests may inject synthetic identities.
export function createTravelerApi({ json, text, readBody, sameOriginJsonRequest, safeHttpUrl, consumeIpRateLimit,
  resolveIdentity = resolveTravelerIdentity, deleteIdentity = deleteSupabaseIdentity }) {
  async function requireUser(request, env) {
    const result = await resolveIdentity(request, env);
    return result.ok ? { user: result.user } : { response: json({ error: result.error }, result.status) };
  }
  function writeGate(request) {
    return sameOriginJsonRequest(request) ? null : json({ error: 'Use the Luxentia account page to make this change.' }, 403);
  }
  return async function travelerApi(request, env, url) {
    const route = url.pathname;
    const sharedMatch = route.match(/^\/api\/shared\/trips\/([a-f0-9]{64})$/i);
    if (sharedMatch) {
      if (request.method !== 'GET') return json({ error: 'Shared trips are read-only.' }, 405);
      const tokenHash = await hashToken(sharedMatch[1]);
      const trip = await env.DB.prepare(`SELECT id, name, destination, travel_date, style, created_at
        FROM traveler_trips WHERE public_share_token_hash = ?`).bind(tokenHash).first();
      if (!trip) return json({ error: 'This shared trip is no longer available.' }, 404);
      const { results } = await env.DB.prepare(`SELECT name, place_url, day_number, sort_order, latitude, longitude
        FROM traveler_trip_places WHERE trip_id = ? ORDER BY day_number, sort_order, created_at`).bind(trip.id).all();
      return json({ trip: { name: trip.name || trip.destination, destination: trip.destination,
        travel_date: trip.travel_date, style: trip.style, places: results || [] } });
    }

    if (route === '/api/account' && request.method === 'DELETE') {
      const denied = writeGate(request);
      if (denied) return denied;
      let data;
      try { data = await readBody(request, 1000); } catch (error) { return json({ error: error.message }, 400); }
      if (data.confirm !== true) return json({ error: 'Explicit account-deletion confirmation is required.' }, 400);
      const checked = await requireUser(request, env);
      if (checked.response) return checked.response;

      let providerResult;
      try { providerResult = await deleteIdentity(env, checked.user.id); } catch { providerResult = null; }
      if (providerResult?.ready !== true) {
        return json({ error: 'Account deletion is not configured. Your Luxentia account data was not changed.' }, 503);
      }
      if (providerResult.deleted !== true) {
        return json({ error: 'The identity provider could not delete your account. Your Luxentia account data was not changed.' }, 503);
      }

      try {
        await env.DB.batch([
          env.DB.prepare(`UPDATE inquiries SET name = '', email = '', traveler_user_id = NULL
            WHERE traveler_user_id = ? OR (traveler_user_id IS NULL AND lower(email) = ?)`)
            .bind(checked.user.id, checked.user.email),
          env.DB.prepare(`DELETE FROM traveler_trip_places
            WHERE trip_id IN (SELECT id FROM traveler_trips WHERE user_id = ?)`)
            .bind(checked.user.id),
          env.DB.prepare('DELETE FROM traveler_saved_places WHERE user_id = ?').bind(checked.user.id),
          env.DB.prepare('DELETE FROM traveler_trips WHERE user_id = ?').bind(checked.user.id),
        ]);
      } catch {
        return json({
          code: 'PROVIDER_DELETED_LOCAL_CLEANUP_FAILED',
          providerDeleted: true,
          error: 'Your identity account was deleted, but Luxentia could not finish clearing its local data. Please contact support.',
        }, 503);
      }
      return json({ ok: true });
    }

    if (route === '/api/account' || route === '/api/account/export') {
      if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
      const checked = await requireUser(request, env);
      if (checked.response) return checked.response;
      let snapshot;
      try { snapshot = await accountSnapshot(env, checked.user); }
      catch { return json({ error: 'Your account data could not be loaded. Please try again.' }, 503); }
      if (route.endsWith('/export')) {
        const inquiries = await env.DB.prepare(`SELECT id, name, email, destination, timing, notes, status, created_at
          FROM inquiries WHERE traveler_user_id = ? ORDER BY created_at DESC`).bind(checked.user.id).all();
        return json({ exportedAt: new Date().toISOString(), account: snapshot.account,
          trips: snapshot.trips, savedPlaces: snapshot.savedPlaces, inquiries: inquiries.results || [], reviews: snapshot.reviews });
      }
      return json(snapshot);
    }

    if (route === '/api/plans/migration-proof' && request.method === 'POST') {
      const denied = writeGate(request);
      if (denied) return denied;
      let data;
      try { data = await readBody(request, 1000); } catch (error) { return json({ error: error.message }, 400); }
      const visitorId = typeof data.visitorId === 'string' && UUID_RE.test(data.visitorId) ? data.visitorId : '';
      const notebookSecret = typeof data.notebookSecret === 'string' && SHARE_TOKEN_RE.test(data.notebookSecret) ? data.notebookSecret : '';
      if (!visitorId) return json({ error: 'The browser notebook could not be verified.' }, 400);
      if (consumeIpRateLimit && !await consumeIpRateLimit(env, request, 'plan-migration-proof', 10)) {
        return json({ error: 'Too many trip-sync attempts from this network. Try again later.' }, 429);
      }
      const existing = await env.DB.prepare('SELECT 1 AS found FROM saved_plans WHERE visitor_id = ? LIMIT 1').bind(visitorId).first();
      if (!existing) return json({ error: 'No browser-saved trips were found for this notebook.' }, 404);
      if (!await notebookCredentialMatches(env, visitorId, notebookSecret)) {
        return json({ error: 'This browser notebook key does not match the saved notebook.' }, 403);
      }
      const proof = makeShareToken();
      const now = new Date();
      const createdAt = now.toISOString();
      const expiresAt = new Date(now.valueOf() + 10 * 60 * 1000).toISOString();
      const tokenHash = await hashToken(proof);
      await env.DB.batch([
        env.DB.prepare('DELETE FROM traveler_plan_migration_proofs WHERE visitor_id = ? AND used_at IS NULL').bind(visitorId),
        env.DB.prepare('DELETE FROM traveler_plan_migration_proofs WHERE expires_at <= ? OR used_at IS NOT NULL').bind(createdAt),
        env.DB.prepare(`INSERT INTO traveler_plan_migration_proofs (token_hash, visitor_id, created_at, expires_at)
          VALUES (?, ?, ?, ?)`).bind(tokenHash, visitorId, createdAt, expiresAt),
      ]);
      return json({ proof, expiresAt });
    }

    if (route === '/api/account/migrate-plans' && request.method === 'POST') {
      const denied = writeGate(request);
      if (denied) return denied;
      const checked = await requireUser(request, env);
      if (checked.response) return checked.response;
      let data;
      try { data = await readBody(request, 1000); } catch (error) { return json({ error: error.message }, 400); }
      const visitorId = typeof data.visitorId === 'string' && UUID_RE.test(data.visitorId) ? data.visitorId : '';
      const proof = typeof data.proof === 'string' && SHARE_TOKEN_RE.test(data.proof) ? data.proof : '';
      const notebookSecret = typeof data.notebookSecret === 'string' && SHARE_TOKEN_RE.test(data.notebookSecret) ? data.notebookSecret : '';
      if (!visitorId || !proof) return json({ error: 'A valid browser notebook and one-time proof are required to sync trips.' }, 403);
      if (!await notebookCredentialMatches(env, visitorId, notebookSecret)) {
        return json({ error: 'This browser notebook could not be verified. The guest trips were left unchanged.' }, 403);
      }
      const proofHash = await hashToken(proof);
      const proofRow = await env.DB.prepare(`SELECT token_hash FROM traveler_plan_migration_proofs
        WHERE token_hash = ? AND visitor_id = ? AND used_at IS NULL AND expires_at > ?`)
        .bind(proofHash, visitorId, new Date().toISOString()).first();
      if (!proofRow) return json({ error: 'This browser-notebook proof is invalid, expired or already used. Request a new proof from the browser that holds the trips.' }, 403);
      const { results: plans } = await env.DB.prepare(`SELECT s.id, s.destination, s.travel_date, s.style, s.created_at
        FROM saved_plans s WHERE s.visitor_id = ? AND NOT EXISTS
          (SELECT 1 FROM traveler_trips t WHERE t.source_plan_id = s.id)
        ORDER BY s.created_at ASC`).bind(visitorId).all();
      const candidates = plans || [];
      const current = await env.DB.prepare('SELECT COUNT(*) AS count FROM traveler_trips WHERE user_id = ?').bind(checked.user.id).first();
      if (Number(current?.count || 0) + candidates.length > MAX_ACCOUNT_TRIPS) {
        return json({ error: `Your account can hold up to ${MAX_ACCOUNT_TRIPS} trips. Remove a trip before syncing this browser notebook.` }, 409);
      }
      if (!candidates.length) {
        await env.DB.prepare('UPDATE traveler_plan_migration_proofs SET used_at = ? WHERE token_hash = ? AND used_at IS NULL')
          .bind(new Date().toISOString(), proofHash).run();
        return json({ ok: true, migrated: 0 });
      }
      const proofClaim = crypto.randomUUID();
      const consumedAt = new Date().toISOString();
      const statements = [];
      statements.push(env.DB.prepare(`UPDATE traveler_plan_migration_proofs SET used_at = ?
        WHERE token_hash = ? AND visitor_id = ? AND used_at IS NULL AND expires_at > ?`)
        .bind(proofClaim, proofHash, visitorId, consumedAt));
      for (const plan of candidates) {
        const id = crypto.randomUUID();
        statements.push(env.DB.prepare(`INSERT INTO traveler_trips
          (id, user_id, source_plan_id, name, destination, travel_date, style, created_at, updated_at)
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? FROM saved_plans s WHERE s.id = ? AND s.visitor_id = ?
            AND EXISTS (SELECT 1 FROM traveler_plan_migration_proofs p
              WHERE p.token_hash = ? AND p.visitor_id = ? AND p.used_at = ?)`)
          .bind(id, checked.user.id, plan.id, plan.destination, plan.destination, plan.travel_date, plan.style || '', plan.created_at,
            consumedAt, plan.id, visitorId, proofHash, visitorId, proofClaim));
      }
      for (const plan of candidates) {
        statements.push(env.DB.prepare(`DELETE FROM saved_plans WHERE id = ? AND visitor_id = ? AND EXISTS
          (SELECT 1 FROM traveler_plan_migration_proofs p WHERE p.token_hash = ? AND p.visitor_id = ? AND p.used_at = ?)`)
          .bind(plan.id, visitorId, proofHash, visitorId, proofClaim));
      }
      statements.push(env.DB.prepare('UPDATE traveler_plan_migration_proofs SET used_at = ? WHERE token_hash = ? AND visitor_id = ? AND used_at = ?')
        .bind(consumedAt, proofHash, visitorId, proofClaim));
      try {
        const results = await env.DB.batch(statements);
        if (results[0]?.meta?.changes !== 1) return json({ error: 'This browser-notebook proof has already been used. Request a new proof from the browser that holds the trips.' }, 403);
      }
      catch (error) {
        if (/traveler trip limit reached/i.test(error?.message || '')) {
          return json({ error: `Your account can hold up to ${MAX_ACCOUNT_TRIPS} trips. The browser notebook was left unchanged.` }, 409);
        }
        return json({ error: 'Your saved trips could not be moved into the account. The browser notebook was left unchanged.' }, 503);
      }
      return json({ ok: true, migrated: candidates.length });
    }

    if (route === '/api/account/trips' && request.method === 'GET') {
      const checked = await requireUser(request, env);
      if (checked.response) return checked.response;
      try {
        const snapshot = await accountSnapshot(env, checked.user);
        return json({ trips: snapshot.trips });
      } catch { return json({ error: 'Your trips could not be loaded. Please try again.' }, 503); }
    }
    if (route === '/api/account/trips' && request.method === 'POST') {
      const denied = writeGate(request);
      if (denied) return denied;
      const checked = await requireUser(request, env);
      if (checked.response) return checked.response;
      let data;
      try { data = await readBody(request, 3000); } catch (error) { return json({ error: error.message }, 400); }
      const name = text(data.name, 100);
      const destination = text(data.destination, 120);
      const dateInput = text(data.travelDate, 10);
      const travelDate = dateInput ? validDate(dateInput) : '';
      const style = text(data.style, 60);
      if (!name || !destination) return json({ error: 'Add a trip name and destination.' }, 400);
      if (dateInput && travelDate === null) return json({ error: 'Choose a valid travel date.' }, 400);
      const count = await env.DB.prepare('SELECT COUNT(*) AS count FROM traveler_trips WHERE user_id = ?').bind(checked.user.id).first();
      if (Number(count?.count || 0) >= MAX_ACCOUNT_TRIPS) return json({ error: `Your account can hold up to ${MAX_ACCOUNT_TRIPS} trips.` }, 409);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      let inserted;
      try {
        inserted = await env.DB.prepare(`INSERT INTO traveler_trips (id, user_id, name, destination, travel_date, style, created_at, updated_at)
          SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM traveler_trips WHERE user_id = ?) < ?`)
          .bind(id, checked.user.id, name, destination, travelDate || null, style, now, now, checked.user.id, MAX_ACCOUNT_TRIPS).run();
      } catch (error) {
        if (/traveler trip limit reached/i.test(error?.message || '')) return json({ error: `Your account can hold up to ${MAX_ACCOUNT_TRIPS} trips.` }, 409);
        return json({ error: 'Your trip could not be saved. Please try again.' }, 503);
      }
      if (inserted.meta?.changes !== 1) return json({ error: `Your account can hold up to ${MAX_ACCOUNT_TRIPS} trips.` }, 409);
      return json({ trip: { id, name, destination, travel_date: travelDate || null, style, places: [], created_at: now, updated_at: now } }, 201);
    }

    const tripMatch = route.match(/^\/api\/account\/trips\/([a-f0-9-]{36})$/i);
    if (tripMatch) {
      const checked = await requireUser(request, env);
      if (checked.response) return checked.response;
      const trip = await ownedTrip(env, checked.user.id, tripMatch[1]);
      if (!trip) return json({ error: 'This trip was not found in your account.' }, 404);
      if (request.method === 'PATCH') {
        const denied = writeGate(request);
        if (denied) return denied;
        let data;
        try { data = await readBody(request, 2000); } catch (error) { return json({ error: error.message }, 400); }
        const name = data.name === undefined ? trip.name : text(data.name, 100);
        const destination = data.destination === undefined ? trip.destination : text(data.destination, 120);
        const dateInput = data.travelDate === undefined ? (trip.travel_date || '') : text(data.travelDate, 10);
        const travelDate = dateInput ? validDate(dateInput) : '';
        const style = data.style === undefined ? trip.style : text(data.style, 60);
        if (!name || !destination) return json({ error: 'Add a trip name and destination.' }, 400);
        if (dateInput && travelDate === null) return json({ error: 'Choose a valid travel date.' }, 400);
        await env.DB.prepare(`UPDATE traveler_trips SET name = ?, destination = ?, travel_date = ?, style = ?, updated_at = ?
          WHERE id = ? AND user_id = ?`).bind(name, destination, travelDate || null, style, new Date().toISOString(), trip.id, checked.user.id).run();
        return json({ ok: true });
      }
      if (request.method === 'DELETE') {
        const denied = writeGate(request);
        if (denied) return denied;
        await env.DB.prepare('DELETE FROM traveler_trips WHERE id = ? AND user_id = ?').bind(trip.id, checked.user.id).run();
        return json({ ok: true });
      }
      return json({ error: 'Method not allowed.' }, 405);
    }

    const shareMatch = route.match(/^\/api\/account\/trips\/([a-f0-9-]{36})\/share$/i);
    if (shareMatch) {
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      const denied = writeGate(request);
      if (denied) return denied;
      const checked = await requireUser(request, env);
      if (checked.response) return checked.response;
      let data;
      try { data = await readBody(request, 500); } catch (error) { return json({ error: error.message }, 400); }
      if (typeof data.enabled !== 'boolean') return json({ error: 'Choose whether this trip should be shared.' }, 400);
      const trip = await ownedTrip(env, checked.user.id, shareMatch[1]);
      if (!trip) return json({ error: 'This trip was not found in your account.' }, 404);
      const token = data.enabled ? makeShareToken() : null;
      const tokenHash = token ? await hashToken(token) : null;
      await env.DB.prepare('UPDATE traveler_trips SET public_share_token_hash = ?, updated_at = ? WHERE id = ? AND user_id = ?')
        .bind(tokenHash, new Date().toISOString(), trip.id, checked.user.id).run();
      return json({ shared: Boolean(token), token });
    }

    const tripPlacesMatch = route.match(/^\/api\/account\/trips\/([a-f0-9-]{36})\/places$/i);
    if (tripPlacesMatch) {
      const checked = await requireUser(request, env);
      if (checked.response) return checked.response;
      const trip = await ownedTrip(env, checked.user.id, tripPlacesMatch[1]);
      if (!trip) return json({ error: 'This trip was not found in your account.' }, 404);
      if (request.method === 'GET') {
        const { results } = await env.DB.prepare(`SELECT id, name, place_url, day_number, sort_order, latitude, longitude
          FROM traveler_trip_places WHERE trip_id = ? ORDER BY day_number, sort_order, created_at`).bind(trip.id).all();
        return json({ places: results || [] });
      }
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      const denied = writeGate(request);
      if (denied) return denied;
      let data;
      try { data = await readBody(request, 2500); } catch (error) { return json({ error: error.message }, 400); }
      const name = text(data.name, 160);
      const placeUrl = safePlaceUrl(data.url, safeHttpUrl, text);
      const day = positiveInteger(data.dayNumber ?? 1, 1, 60);
      const coords = coordinates(data);
      if (name.length < 2 || !day || placeUrl === null || !coords.ok) return json({ error: 'Check the place name, link, day and optional map coordinates.' }, 400);
      const count = await env.DB.prepare('SELECT COUNT(*) AS count FROM traveler_trip_places WHERE trip_id = ?').bind(trip.id).first();
      if (Number(count?.count || 0) >= MAX_TRIP_PLACES) return json({ error: `A trip can include up to ${MAX_TRIP_PLACES} places.` }, 409);
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      let inserted;
      try {
        inserted = await env.DB.prepare(`INSERT INTO traveler_trip_places
          (id, trip_id, name, place_url, day_number, sort_order, latitude, longitude, created_at)
          SELECT ?, ?, ?, ?, ?, COALESCE((SELECT MAX(sort_order) + 1 FROM traveler_trip_places WHERE trip_id = ? AND day_number = ?), 0), ?, ?, ?
          WHERE (SELECT COUNT(*) FROM traveler_trip_places WHERE trip_id = ?) < ?
            AND EXISTS (SELECT 1 FROM traveler_trips WHERE id = ? AND user_id = ?)`)
          .bind(id, trip.id, name, placeUrl, day, trip.id, day, coords.latitude, coords.longitude, createdAt,
            trip.id, MAX_TRIP_PLACES, trip.id, checked.user.id).run();
      } catch (error) {
        if (/traveler trip place limit reached/i.test(error?.message || '')) return json({ error: `A trip can include up to ${MAX_TRIP_PLACES} places.` }, 409);
        return json({ error: 'This place could not be added. Please try again.' }, 503);
      }
      if (inserted.meta?.changes !== 1) return json({ error: `A trip can include up to ${MAX_TRIP_PLACES} places.` }, 409);
      const order = await env.DB.prepare('SELECT sort_order FROM traveler_trip_places WHERE id = ? AND trip_id = ?').bind(id, trip.id).first();
      return json({ place: { id, name, place_url: placeUrl, day_number: day, sort_order: Number(order?.sort_order || 0), latitude: coords.latitude, longitude: coords.longitude } }, 201);
    }

    const tripPlaceMatch = route.match(/^\/api\/account\/trips\/([a-f0-9-]{36})\/places\/([a-f0-9-]{36})$/i);
    if (tripPlaceMatch) {
      const checked = await requireUser(request, env);
      if (checked.response) return checked.response;
      const trip = await ownedTrip(env, checked.user.id, tripPlaceMatch[1]);
      if (!trip) return json({ error: 'This trip was not found in your account.' }, 404);
      const place = await env.DB.prepare('SELECT id FROM traveler_trip_places WHERE id = ? AND trip_id = ?').bind(tripPlaceMatch[2], trip.id).first();
      if (!place) return json({ error: 'This place was not found in that trip.' }, 404);
      const denied = writeGate(request);
      if (denied) return denied;
      if (request.method === 'DELETE') {
        await env.DB.prepare('DELETE FROM traveler_trip_places WHERE id = ? AND trip_id = ?').bind(place.id, trip.id).run();
        return json({ ok: true });
      }
      if (request.method === 'PATCH') {
        let data;
        try { data = await readBody(request, 1000); } catch (error) { return json({ error: error.message }, 400); }
        const day = positiveInteger(data.dayNumber, 1, 60);
        if (!day) return json({ error: 'Choose a day from 1 to 60.' }, 400);
        const order = await env.DB.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM traveler_trip_places WHERE trip_id = ? AND day_number = ?')
          .bind(trip.id, day).first();
        await env.DB.prepare('UPDATE traveler_trip_places SET day_number = ?, sort_order = ? WHERE id = ? AND trip_id = ?')
          .bind(day, Number(order?.next || 0), place.id, trip.id).run();
        return json({ ok: true });
      }
      return json({ error: 'Method not allowed.' }, 405);
    }

    if (route === '/api/account/places' && request.method === 'GET') {
      const checked = await requireUser(request, env);
      if (checked.response) return checked.response;
      const { results } = await env.DB.prepare(`SELECT id, name, place_url, latitude, longitude, created_at, updated_at
        FROM traveler_saved_places WHERE user_id = ? ORDER BY created_at DESC LIMIT 200`).bind(checked.user.id).all();
      return json({ places: results || [] });
    }
    if (route === '/api/account/places' && request.method === 'POST') {
      const denied = writeGate(request);
      if (denied) return denied;
      const checked = await requireUser(request, env);
      if (checked.response) return checked.response;
      let data;
      try { data = await readBody(request, 1500); } catch (error) { return json({ error: error.message }, 400); }
      const name = text(data.name, 160);
      const placeUrl = safePlaceUrl(data.url, safeHttpUrl, text);
      const coords = coordinates(data);
      if (name.length < 2 || placeUrl === null || !coords.ok) return json({ error: 'Check the place name, link and optional map coordinates.' }, 400);
      const count = await env.DB.prepare('SELECT COUNT(*) AS count FROM traveler_saved_places WHERE user_id = ?').bind(checked.user.id).first();
      if (Number(count?.count || 0) >= 200) return json({ error: 'Your account has reached the saved-place limit.' }, 409);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      let inserted;
      try {
        inserted = await env.DB.prepare(`INSERT INTO traveler_saved_places (id, user_id, name, place_url, latitude, longitude, created_at, updated_at)
          SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM traveler_saved_places WHERE user_id = ?) < 200`)
          .bind(id, checked.user.id, name, placeUrl, coords.latitude, coords.longitude, now, now, checked.user.id).run();
      } catch (error) {
        if (/traveler saved place limit reached/i.test(error?.message || '')) return json({ error: 'Your account has reached the saved-place limit.' }, 409);
        return json({ error: 'This place could not be saved. Please try again.' }, 503);
      }
      if (inserted.meta?.changes !== 1) return json({ error: 'Your account has reached the saved-place limit.' }, 409);
      return json({ place: { id, name, place_url: placeUrl, latitude: coords.latitude, longitude: coords.longitude, created_at: now, updated_at: now } }, 201);
    }
    const savedPlaceMatch = route.match(/^\/api\/account\/places\/([a-f0-9-]{36})$/i);
    if (savedPlaceMatch && request.method === 'DELETE') {
      const denied = writeGate(request);
      if (denied) return denied;
      const checked = await requireUser(request, env);
      if (checked.response) return checked.response;
      const result = await env.DB.prepare('DELETE FROM traveler_saved_places WHERE id = ? AND user_id = ?').bind(savedPlaceMatch[1], checked.user.id).run();
      return json({ deleted: result.meta?.changes === 1 });
    }
    return null;
  };
}
