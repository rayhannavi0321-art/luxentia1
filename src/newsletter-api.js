const SYNTHETIC_EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@example\.test$/i;
const TOKEN_RE = /^[a-f0-9]{64}$/i;
const DEFAULT_CONFIRMATION_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_UNSUBSCRIBE_TTL_MS = 365 * 24 * 60 * 60 * 1000;

function localTestMode(env, url) {
  return env.NEWSLETTER_TEST_MODE === 'true'
    && url.protocol === 'http:'
    && ['localhost', '127.0.0.1'].includes(url.hostname);
}

function syntheticEmail(value) {
  if (typeof value !== 'string') return '';
  const email = value.trim().toLowerCase();
  return email.length <= 254 && SYNTHETIC_EMAIL_RE.test(email) ? email : '';
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function hashToken(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function ttlFromTestSetting(env, name, fallback) {
  const seconds = Number(env[name]);
  return Number.isInteger(seconds) && seconds >= 1 && seconds <= 86400 ? seconds * 1000 : fallback;
}

function isoAt(milliseconds) {
  return new Date(milliseconds).toISOString();
}

export function createNewsletterApi({ json, text, readBody, sameOriginJsonRequest, consumeIpRateLimit }) {
  // This transient mock outbox exists only to exercise local flows. It is never persisted and has no sender.
  const mockOutbox = [];

  return async function newsletterApi(request, env, url) {
    const route = url.pathname;
    const isNewsletterRoute = route === '/api/newsletter/subscribe'
      || route === '/api/newsletter/confirm'
      || route === '/api/newsletter/unsubscribe'
      || route === '/api/_test/newsletter/outbox';
    if (!isNewsletterRoute) return null;

    const testMode = localTestMode(env, url);
    if (route === '/api/_test/newsletter/outbox') {
      if (!testMode) return json({ error: 'Not found.' }, 404);
      if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
      return json({ messages: mockOutbox.splice(0, mockOutbox.length).map(message => ({ ...message })) });
    }

    // No production capture or sender is configured. Fail before reading a submitted address.
    if (!testMode) {
      return json({ error: 'Newsletter sign-up is not available yet. No email address was collected and no email was sent.' }, 503);
    }
    if (!env.DB) return json({ error: 'Local newsletter storage is unavailable.' }, 503);
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    if (!sameOriginJsonRequest(request)) return json({ error: 'Use the Luxentia newsletter form to make this change.' }, 403);

    if (route === '/api/newsletter/subscribe') {
      if (consumeIpRateLimit && !await consumeIpRateLimit(env, request, 'newsletter-test-signup', 10)) {
        return json({ error: 'Too many local newsletter test requests. Try again later.' }, 429);
      }

      let data;
      try { data = await readBody(request, 1200); }
      catch (error) { return json({ error: error.message }, 400); }
      const email = syntheticEmail(data.email);
      if (!email) {
        return json({ error: 'Local newsletter tests accept synthetic @example.test addresses only.' }, 400);
      }

      const nowMs = Date.now();
      const now = isoAt(nowMs);
      const existing = await env.DB.prepare(`SELECT id, status FROM newsletter_subscriptions WHERE email = ?`).bind(email).first();
      if (existing?.status === 'confirmed') {
        return json({ status: 'confirmed', queued: false, message: 'This synthetic test address is already confirmed. No email was sent.' });
      }

      if (existing?.status === 'pending') {
        const active = await env.DB.prepare(`SELECT expires_at FROM newsletter_tokens
          WHERE subscription_id = ? AND purpose = 'confirmation' AND consumed_at IS NULL
          ORDER BY created_at DESC LIMIT 1`).bind(existing.id).first();
        if (active && Date.parse(active.expires_at) > nowMs) {
          return json({ status: 'pending', queued: false, message: 'A local mock confirmation is already available; no email was sent.' }, 202);
        }
      }

      const subscriberId = existing?.id || crypto.randomUUID();
      const token = randomToken();
      const tokenHash = await hashToken(token);
      const expiresAt = isoAt(nowMs + ttlFromTestSetting(env, 'NEWSLETTER_TEST_CONFIRMATION_TTL_SECONDS', DEFAULT_CONFIRMATION_TTL_MS));
      const statements = [];
      if (existing) {
        statements.push(env.DB.prepare(`UPDATE newsletter_subscriptions
          SET status = 'pending', updated_at = ?, confirmed_at = NULL, unsubscribed_at = NULL
          WHERE id = ?`).bind(now, subscriberId));
        statements.push(env.DB.prepare(`UPDATE newsletter_tokens SET consumed_at = COALESCE(consumed_at, ?)
          WHERE subscription_id = ? AND purpose = 'confirmation' AND consumed_at IS NULL`).bind(now, subscriberId));
        statements.push(env.DB.prepare(`UPDATE newsletter_tokens SET consumed_at = COALESCE(consumed_at, ?)
          WHERE subscription_id = ? AND purpose = 'unsubscribe' AND consumed_at IS NULL`).bind(now, subscriberId));
      } else {
        statements.push(env.DB.prepare(`INSERT INTO newsletter_subscriptions
          (id, email, status, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?)`)
          .bind(subscriberId, email, now, now));
      }
      statements.push(env.DB.prepare(`INSERT INTO newsletter_tokens
        (token_hash, subscription_id, purpose, created_at, expires_at)
        VALUES (?, ?, 'confirmation', ?, ?)`).bind(tokenHash, subscriberId, now, expiresAt));
      await env.DB.batch(statements);

      mockOutbox.push({ kind: 'confirmation', to: email, token, expiresAt, sent: false, transport: 'mock-only' });
      return json({ status: 'pending', queued: true, expiresAt, message: 'A local mock confirmation was recorded; no email was sent.' }, 202);
    }

    let data;
    try { data = await readBody(request, 1200); }
    catch (error) { return json({ error: error.message }, 400); }
    const token = text(data.token, 64);
    if (!TOKEN_RE.test(token)) return json({ error: 'A valid one-time link token is required.' }, 400);
    const tokenHash = await hashToken(token);
    const nowMs = Date.now();
    const now = isoAt(nowMs);

    if (route === '/api/newsletter/confirm') {
      const row = await env.DB.prepare(`SELECT t.subscription_id, t.expires_at, s.email, s.status
        FROM newsletter_tokens t JOIN newsletter_subscriptions s ON s.id = t.subscription_id
        WHERE t.token_hash = ? AND t.purpose = 'confirmation' AND t.consumed_at IS NULL`)
        .bind(tokenHash).first();
      if (!row) return json({ status: 'invalid', message: 'This confirmation link is invalid or already used.' }, 400);
      if (!Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) <= nowMs) {
        await env.DB.prepare(`UPDATE newsletter_tokens SET consumed_at = ?
          WHERE token_hash = ? AND consumed_at IS NULL`).bind(now, tokenHash).run();
        return json({ status: 'expired', message: 'This confirmation link has expired. Request a fresh local test link.' }, 410);
      }
      if (row.status !== 'pending') {
        await env.DB.prepare(`UPDATE newsletter_tokens SET consumed_at = ?
          WHERE token_hash = ? AND consumed_at IS NULL`).bind(now, tokenHash).run();
        return json({ status: 'invalid', message: 'This confirmation link is invalid or already used.' }, 400);
      }

      const unsubscribeToken = randomToken();
      const unsubscribeHash = await hashToken(unsubscribeToken);
      const unsubscribeExpiresAt = isoAt(nowMs + ttlFromTestSetting(env, 'NEWSLETTER_TEST_UNSUBSCRIBE_TTL_SECONDS', DEFAULT_UNSUBSCRIBE_TTL_MS));
      const results = await env.DB.batch([
        env.DB.prepare(`UPDATE newsletter_subscriptions SET status = 'confirmed', confirmed_at = ?, updated_at = ?
          WHERE id = ? AND status = 'pending' AND EXISTS (
            SELECT 1 FROM newsletter_tokens WHERE token_hash = ? AND purpose = 'confirmation'
              AND consumed_at IS NULL AND expires_at > ?
          )`).bind(now, now, row.subscription_id, tokenHash, now),
        env.DB.prepare(`INSERT INTO newsletter_tokens
          (token_hash, subscription_id, purpose, created_at, expires_at)
          SELECT ?, ?, 'unsubscribe', ?, ? WHERE changes() = 1`)
          .bind(unsubscribeHash, row.subscription_id, now, unsubscribeExpiresAt),
        env.DB.prepare(`UPDATE newsletter_tokens SET consumed_at = ?
          WHERE token_hash = ? AND purpose = 'confirmation' AND consumed_at IS NULL`)
          .bind(now, tokenHash),
      ]);
      if (results[0]?.meta?.changes !== 1) {
        return json({ status: 'invalid', message: 'This confirmation link is invalid or already used.' }, 400);
      }
      mockOutbox.push({ kind: 'unsubscribe-link', to: row.email, token: unsubscribeToken,
        expiresAt: unsubscribeExpiresAt, sent: false, transport: 'mock-only' });
      return json({ status: 'confirmed', message: 'The synthetic test subscription is confirmed. No email was sent.' });
    }

    const row = await env.DB.prepare(`SELECT t.subscription_id, t.expires_at, s.status
      FROM newsletter_tokens t JOIN newsletter_subscriptions s ON s.id = t.subscription_id
      WHERE t.token_hash = ? AND t.purpose = 'unsubscribe' AND t.consumed_at IS NULL`)
      .bind(tokenHash).first();
    if (!row) return json({ status: 'invalid', message: 'This unsubscribe link is invalid or already used.' }, 400);
    if (!Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) <= nowMs) {
      await env.DB.prepare(`UPDATE newsletter_tokens SET consumed_at = ?
        WHERE token_hash = ? AND consumed_at IS NULL`).bind(now, tokenHash).run();
      return json({ status: 'expired', message: 'This unsubscribe link has expired.' }, 410);
    }
    if (row.status !== 'confirmed') {
      await env.DB.prepare(`UPDATE newsletter_tokens SET consumed_at = ?
        WHERE token_hash = ? AND consumed_at IS NULL`).bind(now, tokenHash).run();
      return json({ status: 'invalid', message: 'This unsubscribe link is invalid or already used.' }, 400);
    }

    const results = await env.DB.batch([
      env.DB.prepare(`UPDATE newsletter_subscriptions SET status = 'unsubscribed', unsubscribed_at = ?, updated_at = ?
        WHERE id = ? AND status = 'confirmed' AND EXISTS (
          SELECT 1 FROM newsletter_tokens WHERE token_hash = ? AND purpose = 'unsubscribe'
            AND consumed_at IS NULL AND expires_at > ?
        )`).bind(now, now, row.subscription_id, tokenHash, now),
      env.DB.prepare(`UPDATE newsletter_tokens SET consumed_at = COALESCE(consumed_at, ?)
        WHERE subscription_id = ? AND purpose = 'unsubscribe' AND consumed_at IS NULL`)
        .bind(now, row.subscription_id),
    ]);
    if (results[0]?.meta?.changes !== 1) {
      return json({ status: 'invalid', message: 'This unsubscribe link is invalid or already used.' }, 400);
    }
    return json({ status: 'unsubscribed', immediate: true, message: 'This synthetic test address has been removed immediately. No email was sent.' });
  };
}
