import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';

const ACCOUNT_LOGIN_LIMIT = 8;
const MAX_CREDENTIALS = 5;

function storedCredential(verification, { base64UrlEncode }) {
  if (!verification?.verified || !verification.registrationInfo) return null;
  const info = verification.registrationInfo;
  const credential = info.credential;
  if (!credential || typeof credential.id !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(credential.id)) return null;
  if (!(credential.publicKey instanceof Uint8Array) || !Number.isSafeInteger(credential.counter) || credential.counter < 0) return null;
  if (!['singleDevice', 'multiDevice'].includes(info.credentialDeviceType)) return null;
  return {
    id: crypto.randomUUID(),
    credentialId: credential.id,
    publicKey: base64UrlEncode(credential.publicKey),
    counter: credential.counter,
    transports: JSON.stringify(Array.isArray(credential.transports) ? credential.transports : []),
    deviceType: info.credentialDeviceType,
    backedUp: info.credentialBackedUp ? 1 : 0,
  };
}

export function createHostPasskeyApi(deps) {
  const {
    json,
    text,
    readBody,
    sameOriginJsonRequest,
    passkeySettings,
    consumeIpRateLimit,
    consumeHashedRateLimit,
    findHostSession,
    issueSession,
    sha256,
    randomHex,
    base64UrlEncode,
    base64UrlDecode,
    savePasskeyChallenge,
    validCredentialId,
    credentialTransports,
    withSessionCookie,
  } = deps;

  async function readJson(request, maxBytes = 16000) {
    try { return await readBody(request, maxBytes); }
    catch (error) { return { error: error.message }; }
  }

  async function discardChallenge(env, id, ceremony) {
    if (!/^[a-f0-9]{64}$/i.test(id || '')) return;
    await env.DB.prepare('DELETE FROM host_passkey_challenges WHERE id = ? AND ceremony = ?').bind(id, ceremony).run();
  }

  function validChallengeId(value) {
    return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
  }

  return async function handleHostPasskeyApi(request, env, url) {
    const route = url.pathname;

    if (route === '/api/host/passkeys/register/options' && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use the Luxentia invitation page to set up a passkey.' }, 403);
      const settings = passkeySettings(env);
      if (!settings) return json({ error: 'Passkey sign-in is not configured for this exact site origin.' }, 503);
      if (!await consumeIpRateLimit(env, request, 'host-passkey-register-ip', 10)) return json({ error: 'Too many account setup attempts. Try again later.' }, 429);
      const data = await readJson(request, 1000);
      if (data.error) return json({ error: data.error }, 400);
      if (Object.keys(data).some(key => key !== 'token')) return json({ error: 'Invalid invitation request.' }, 400);
      const token = text(data.token, 64);
      if (!/^[a-f0-9]{64}$/i.test(token)) return json({ error: 'This invitation is invalid or expired. Ask Luxentia for a new private link.' }, 400);
      const now = new Date().toISOString();
      const invite = await env.DB.prepare(`SELECT i.id, i.partner_id, i.email, p.business_name
        FROM host_invites i JOIN partner_submissions p ON p.id = i.partner_id
        WHERE i.token_hash = ? AND i.redeemed_at IS NULL AND i.expires_at > ?
          AND lower(i.email) = lower(p.contact_email) AND p.request_type = 'new_business' AND p.status = 'approved'`)
        .bind(await sha256(token), now).first();
      if (!invite) return json({ error: 'This invitation is invalid, expired, already used, or no longer eligible. Ask Luxentia for a new private link.' }, 400);

      const account = await env.DB.prepare('SELECT id, webauthn_user_id FROM host_accounts WHERE partner_id = ?').bind(invite.partner_id).first();
      const accountId = account?.id || crypto.randomUUID();
      const userHandle = account?.webauthn_user_id || base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)));
      const options = await generateRegistrationOptions({
        rpName: 'Luxentia',
        rpID: settings.rpID,
        userID: base64UrlDecode(userHandle),
        userName: invite.email,
        userDisplayName: invite.business_name,
        attestationType: 'none',
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      const challengeId = await savePasskeyChallenge(env, {
        ceremony: 'register-invite', challenge: options.challenge, partnerId: invite.partner_id,
        accountId, inviteId: invite.id, userHandle,
      });
      return json({ options, challengeId, businessName: invite.business_name, email: invite.email });
    }

    if (route === '/api/host/passkeys/register/verify' && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use the Luxentia invitation page to verify your passkey.' }, 403);
      const settings = passkeySettings(env);
      if (!settings) return json({ error: 'Passkey sign-in is not configured for this exact site origin.' }, 503);
      if (!await consumeIpRateLimit(env, request, 'host-passkey-register-ip', 10)) return json({ error: 'Too many account setup attempts. Try again later.' }, 429);
      const data = await readJson(request);
      if (data.error) return json({ error: data.error }, 400);
      if (Object.keys(data).some(key => !['token', 'challengeId', 'response'].includes(key)) || !validChallengeId(data.challengeId)) {
        return json({ error: 'The passkey setup challenge is invalid or expired. Start again from your invitation.' }, 400);
      }
      const token = text(data.token, 64);
      if (!/^[a-f0-9]{64}$/i.test(token) || !data.response || typeof data.response !== 'object') {
        return json({ error: 'The invitation or passkey response is invalid.' }, 400);
      }
      const now = new Date().toISOString();
      const challenge = await env.DB.prepare(`SELECT c.id, c.challenge, c.partner_id, c.account_id, c.invite_id, c.user_handle,
          i.email, p.business_name
        FROM host_passkey_challenges c
        JOIN host_invites i ON i.id = c.invite_id
        JOIN partner_submissions p ON p.id = i.partner_id
        WHERE c.id = ? AND c.ceremony = 'register-invite' AND c.expires_at > ?
          AND i.id = c.invite_id AND i.token_hash = ? AND i.redeemed_at IS NULL AND i.expires_at > ?
          AND lower(i.email) = lower(p.contact_email) AND p.request_type = 'new_business' AND p.status = 'approved'`)
        .bind(data.challengeId, now, await sha256(token), now).first();
      if (!challenge) return json({ error: 'This invitation or passkey setup challenge is invalid, expired, or already used.' }, 400);

      let verification;
      try {
        verification = await verifyRegistrationResponse({
          response: data.response,
          expectedChallenge: challenge.challenge,
          expectedOrigin: settings.origin,
          expectedRPID: settings.rpID,
          requireUserVerification: true,
        });
      } catch {
        await discardChallenge(env, challenge.id, 'register-invite');
        return json({ error: 'The passkey could not be verified. Start again from your invitation.' }, 400);
      }
      const credential = storedCredential(verification, { base64UrlEncode });
      if (!credential) {
        await discardChallenge(env, challenge.id, 'register-invite');
        return json({ error: 'The authenticator did not provide a valid passkey. Start again from your invitation.' }, 400);
      }

      const nowDate = new Date();
      const nowIso = nowDate.toISOString();
      const activationId = crypto.randomUUID();
      const sessionToken = randomHex();
      const sessionHash = await sha256(sessionToken);
      const sessionExpires = new Date(nowDate.valueOf() + 8 * 60 * 60 * 1000).toISOString();
      let results;
      try {
        results = await env.DB.batch([
          env.DB.prepare(`UPDATE host_invites SET redeemed_at = ?, redeemed_by = ?
            WHERE id = ? AND token_hash = ? AND redeemed_at IS NULL AND expires_at > ?
              AND lower(email) = lower((SELECT contact_email FROM partner_submissions
                WHERE id = partner_id AND request_type = 'new_business' AND status = 'approved'))
              AND EXISTS (SELECT 1 FROM host_passkey_challenges WHERE id = ? AND ceremony = 'register-invite'
                AND invite_id = ? AND expires_at > ?)`)
            .bind(nowIso, activationId, challenge.invite_id, await sha256(token), nowIso, challenge.id, challenge.invite_id, nowIso),
          env.DB.prepare(`INSERT INTO host_accounts (id, partner_id, email, created_at, webauthn_user_id)
            SELECT c.account_id, c.partner_id, i.email, ?, c.user_handle
            FROM host_passkey_challenges c JOIN host_invites i ON i.id = c.invite_id
            JOIN partner_submissions p ON p.id = i.partner_id
            WHERE c.id = ? AND c.ceremony = 'register-invite' AND c.expires_at > ?
              AND i.id = ? AND i.redeemed_by = ? AND p.request_type = 'new_business' AND p.status = 'approved'
            ON CONFLICT(partner_id) DO UPDATE SET email = excluded.email, webauthn_user_id = excluded.webauthn_user_id`)
            .bind(nowIso, challenge.id, nowIso, challenge.invite_id, activationId),
          env.DB.prepare(`DELETE FROM host_sessions WHERE partner_id = ? AND EXISTS
            (SELECT 1 FROM host_invites WHERE id = ? AND redeemed_by = ?)`)
            .bind(challenge.partner_id, challenge.invite_id, activationId),
          env.DB.prepare(`DELETE FROM host_credentials WHERE account_id =
            (SELECT id FROM host_accounts WHERE partner_id = ?) AND EXISTS
            (SELECT 1 FROM host_invites WHERE id = ? AND redeemed_by = ?)`)
            .bind(challenge.partner_id, challenge.invite_id, activationId),
          env.DB.prepare(`INSERT INTO host_credentials
            (id, account_id, credential_id, public_key, counter, transports, device_type, backed_up, created_at)
            SELECT ?, a.id, ?, ?, ?, ?, ?, ?, ? FROM host_accounts a
            JOIN host_passkey_challenges c ON c.account_id = a.id
            JOIN host_invites i ON i.id = c.invite_id
            WHERE a.partner_id = ? AND c.id = ? AND c.ceremony = 'register-invite' AND c.expires_at > ?
              AND i.redeemed_by = ? AND EXISTS (SELECT 1 FROM partner_submissions p
                WHERE p.id = a.partner_id AND p.request_type = 'new_business' AND p.status = 'approved')`)
            .bind(credential.id, credential.credentialId, credential.publicKey, credential.counter, credential.transports,
              credential.deviceType, credential.backedUp, nowIso, challenge.partner_id, challenge.id, nowIso, activationId),
          env.DB.prepare(`DELETE FROM host_passkey_challenges WHERE id = ? AND ceremony = 'register-invite'
            AND expires_at > ? AND EXISTS (SELECT 1 FROM host_invites WHERE id = ? AND redeemed_by = ?)`)
            .bind(challenge.id, nowIso, challenge.invite_id, activationId),
          env.DB.prepare(`INSERT INTO host_sessions (token_hash, account_id, partner_id, created_at, expires_at)
            SELECT ?, a.id, a.partner_id, ?, ? FROM host_accounts a
            WHERE a.partner_id = ? AND EXISTS (SELECT 1 FROM host_invites WHERE id = ? AND redeemed_by = ?)`)
            .bind(sessionHash, nowIso, sessionExpires, challenge.partner_id, challenge.invite_id, activationId),
        ]);
      } catch {
        await discardChallenge(env, challenge.id, 'register-invite');
        return json({ error: 'This passkey could not be added. If it is already registered, choose another authenticator or ask Luxentia for a fresh invite.' }, 409);
      }
      if (results[0].meta?.changes !== 1 || results[4].meta?.changes !== 1 || results[5].meta?.changes !== 1 || results[6].meta?.changes !== 1) {
        return json({ error: 'This invitation was already used or is no longer eligible. Ask Luxentia for a new private link.' }, 409);
      }
      return withSessionCookie(json, { ok: true, businessName: challenge.business_name, message: 'Your Luxentia passkey is ready.' }, sessionToken, 201);
    }

    if (route === '/api/host/passkeys/login/options' && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use the Luxentia host sign-in page.' }, 403);
      const settings = passkeySettings(env);
      if (!settings) return json({ error: 'Passkey sign-in is not configured for this exact site origin.' }, 503);
      if (!await consumeIpRateLimit(env, request, 'host-passkey-login-options-ip', 20)) return json({ error: 'Too many sign-in attempts from this network. Try again later.' }, 429);
      const data = await readJson(request, 1000);
      if (data.error) return json({ error: data.error }, 400);
      if (Object.keys(data).length) return json({ error: 'Invalid passkey sign-in request.' }, 400);
      const options = await generateAuthenticationOptions({ rpID: settings.rpID, allowCredentials: [], userVerification: 'required' });
      const challengeId = await savePasskeyChallenge(env, { ceremony: 'authenticate', challenge: options.challenge });
      return json({ options, challengeId });
    }

    if (route === '/api/host/passkeys/login/verify' && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use the Luxentia host sign-in page.' }, 403);
      const settings = passkeySettings(env);
      if (!settings) return json({ error: 'Passkey sign-in is not configured for this exact site origin.' }, 503);
      if (!await consumeIpRateLimit(env, request, 'host-passkey-login-verify-ip', 20)) return json({ error: 'Too many sign-in attempts from this network. Try again later.' }, 429);
      const data = await readJson(request);
      if (data.error) return json({ error: data.error }, 400);
      if (Object.keys(data).some(key => !['challengeId', 'response'].includes(key)) || !validChallengeId(data.challengeId)
        || !data.response || typeof data.response !== 'object' || !validCredentialId(data.response.id)) {
        return json({ error: 'The passkey response is invalid or expired. Start sign-in again.' }, 401);
      }
      const now = new Date().toISOString();
      const challenge = await env.DB.prepare(`SELECT id, challenge FROM host_passkey_challenges
        WHERE id = ? AND ceremony = 'authenticate' AND expires_at > ?`).bind(data.challengeId, now).first();
      if (!challenge) return json({ error: 'The passkey response is invalid or expired. Start sign-in again.' }, 401);
      const stored = await env.DB.prepare(`SELECT c.id AS credential_row_id, c.credential_id, c.public_key, c.counter, c.transports,
          a.id AS account_id, a.partner_id, a.email, a.webauthn_user_id
        FROM host_credentials c JOIN host_accounts a ON a.id = c.account_id
        JOIN partner_submissions p ON p.id = a.partner_id
        WHERE c.credential_id = ? AND p.request_type = 'new_business' AND p.status = 'approved'`)
        .bind(data.response.id).first();
      if (!stored) {
        await discardChallenge(env, challenge.id, 'authenticate');
        return json({ error: 'The passkey could not be verified for an approved Luxentia host account.' }, 401);
      }
      const nowDate = new Date();
      if (!await consumeHashedRateLimit(env, `host-passkey-account:${stored.account_id}`, ACCOUNT_LOGIN_LIMIT, nowDate)) {
        await discardChallenge(env, challenge.id, 'authenticate');
        return json({ error: 'Too many sign-in attempts for this account. Try again in 15 minutes.' }, 429);
      }
      if (data.response.response?.userHandle !== stored.webauthn_user_id) {
        await discardChallenge(env, challenge.id, 'authenticate');
        return json({ error: 'The passkey could not be verified for an approved Luxentia host account.' }, 401);
      }
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response: data.response,
          expectedChallenge: challenge.challenge,
          expectedOrigin: settings.origin,
          expectedRPID: settings.rpID,
          credential: {
            id: stored.credential_id,
            publicKey: base64UrlDecode(stored.public_key),
            counter: Number(stored.counter),
            transports: credentialTransports(stored.transports),
          },
          requireUserVerification: true,
        });
      } catch {
        await discardChallenge(env, challenge.id, 'authenticate');
        return json({ error: 'The passkey could not be verified. Start sign-in again.' }, 401);
      }
      if (!verification.verified || !verification.authenticationInfo.userVerified
        || verification.authenticationInfo.credentialID !== stored.credential_id) {
        await discardChallenge(env, challenge.id, 'authenticate');
        return json({ error: 'The passkey could not be verified. Start sign-in again.' }, 401);
      }

      const verifiedAt = nowDate.toISOString();
      const results = await env.DB.batch([
        env.DB.prepare(`DELETE FROM host_passkey_challenges WHERE id = ? AND ceremony = 'authenticate' AND expires_at > ?`)
          .bind(challenge.id, verifiedAt),
        env.DB.prepare(`UPDATE host_credentials SET counter = ?, last_used_at = ? WHERE id = ? AND account_id = ? AND counter = ?
          AND EXISTS (SELECT 1 FROM host_accounts a JOIN partner_submissions p ON p.id = a.partner_id
            WHERE a.id = host_credentials.account_id AND p.request_type = 'new_business' AND p.status = 'approved')`)
          .bind(verification.authenticationInfo.newCounter, verifiedAt, stored.credential_row_id, stored.account_id, Number(stored.counter)),
        env.DB.prepare(`UPDATE host_accounts SET last_login_at = ? WHERE id = ? AND EXISTS
          (SELECT 1 FROM partner_submissions p WHERE p.id = host_accounts.partner_id
            AND p.request_type = 'new_business' AND p.status = 'approved')`)
          .bind(verifiedAt, stored.account_id),
      ]);
      if (results.some(result => result.meta?.changes !== 1)) return json({ error: 'The passkey response was already used or the approved host account changed. Start sign-in again.' }, 401);
      await env.DB.prepare('DELETE FROM host_login_limits WHERE email_hash = ?')
        .bind(await sha256(`host-passkey-account:${stored.account_id}`)).run();
      const sessionToken = await issueSession(env, stored.account_id, stored.partner_id);
      return withSessionCookie(json, { ok: true }, sessionToken);
    }

    if (route === '/api/host/passkeys' && request.method === 'GET') {
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      const { results } = await env.DB.prepare(`SELECT id, created_at, last_used_at, device_type, backed_up
        FROM host_credentials WHERE account_id = ? ORDER BY created_at ASC`).bind(session.account_id).all();
      return json({ passkeys: results || [] });
    }

    if (route === '/api/host/passkeys/add/options' && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use the host portal to add a passkey.' }, 403);
      const settings = passkeySettings(env);
      if (!settings) return json({ error: 'Passkey sign-in is not configured for this exact site origin.' }, 503);
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      if (!await consumeIpRateLimit(env, request, 'host-passkey-add-ip', 10)) return json({ error: 'Too many passkey changes. Try again later.' }, 429);
      const data = await readJson(request, 1000);
      if (data.error) return json({ error: data.error }, 400);
      if (Object.keys(data).length) return json({ error: 'Invalid passkey request.' }, 400);
      const { results } = await env.DB.prepare('SELECT credential_id, transports FROM host_credentials WHERE account_id = ?')
        .bind(session.account_id).all();
      if (!session.webauthn_user_id || results.length >= MAX_CREDENTIALS) return json({ error: 'The account has reached its passkey limit or needs reviewer recovery.' }, 409);
      const options = await generateRegistrationOptions({
        rpName: 'Luxentia',
        rpID: settings.rpID,
        userID: base64UrlDecode(session.webauthn_user_id),
        userName: session.email,
        userDisplayName: session.business_name,
        attestationType: 'none',
        excludeCredentials: results.map(item => ({ id: item.credential_id, transports: credentialTransports(item.transports) })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      const challengeId = await savePasskeyChallenge(env, {
        ceremony: 'register-add', challenge: options.challenge, partnerId: session.partner_id,
        accountId: session.account_id, userHandle: session.webauthn_user_id,
      });
      return json({ options, challengeId });
    }

    if (route === '/api/host/passkeys/add/verify' && request.method === 'POST') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use the host portal to verify the new passkey.' }, 403);
      const settings = passkeySettings(env);
      if (!settings) return json({ error: 'Passkey sign-in is not configured for this exact site origin.' }, 503);
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      const data = await readJson(request);
      if (data.error) return json({ error: data.error }, 400);
      if (Object.keys(data).some(key => !['challengeId', 'response'].includes(key)) || !validChallengeId(data.challengeId)
        || !data.response || typeof data.response !== 'object') return json({ error: 'The passkey response is invalid or expired.' }, 400);
      const now = new Date().toISOString();
      const challenge = await env.DB.prepare(`SELECT id, challenge FROM host_passkey_challenges
        WHERE id = ? AND ceremony = 'register-add' AND account_id = ? AND partner_id = ? AND expires_at > ?`)
        .bind(data.challengeId, session.account_id, session.partner_id, now).first();
      if (!challenge) return json({ error: 'The passkey response is invalid or expired. Start again from your host portal.' }, 400);
      let verification;
      try {
        verification = await verifyRegistrationResponse({
          response: data.response,
          expectedChallenge: challenge.challenge,
          expectedOrigin: settings.origin,
          expectedRPID: settings.rpID,
          requireUserVerification: true,
        });
      } catch {
        await discardChallenge(env, challenge.id, 'register-add');
        return json({ error: 'The new passkey could not be verified. Start again.' }, 400);
      }
      const credential = storedCredential(verification, { base64UrlEncode });
      if (!credential) {
        await discardChallenge(env, challenge.id, 'register-add');
        return json({ error: 'The authenticator did not provide a valid passkey.' }, 400);
      }
      const createdAt = new Date().toISOString();
      let results;
      try {
        results = await env.DB.batch([
          env.DB.prepare(`INSERT INTO host_credentials
            (id, account_id, credential_id, public_key, counter, transports, device_type, backed_up, created_at)
            SELECT ?, a.id, ?, ?, ?, ?, ?, ?, ? FROM host_accounts a JOIN partner_submissions p ON p.id = a.partner_id
            JOIN host_passkey_challenges c ON c.account_id = a.id
            WHERE a.id = ? AND c.id = ? AND c.ceremony = 'register-add' AND c.expires_at > ?
              AND p.request_type = 'new_business' AND p.status = 'approved'
              AND (SELECT COUNT(*) FROM host_credentials WHERE account_id = a.id) < ?`)
            .bind(credential.id, credential.credentialId, credential.publicKey, credential.counter, credential.transports,
              credential.deviceType, credential.backedUp, createdAt, session.account_id, challenge.id, createdAt, MAX_CREDENTIALS),
          env.DB.prepare(`DELETE FROM host_passkey_challenges WHERE id = ? AND ceremony = 'register-add'
            AND account_id = ? AND expires_at > ?`).bind(challenge.id, session.account_id, createdAt),
        ]);
      } catch {
        await discardChallenge(env, challenge.id, 'register-add');
        return json({ error: 'That passkey is already registered or could not be added. Try a different authenticator.' }, 409);
      }
      if (results[0].meta?.changes !== 1 || results[1].meta?.changes !== 1) return json({ error: 'The passkey challenge was already used or expired.' }, 409);
      return json({ ok: true, message: 'Backup passkey added to this host account.' });
    }

    const deletePasskey = route.match(/^\/api\/host\/passkeys\/([a-f0-9-]{36})$/i);
    if (deletePasskey && request.method === 'DELETE') {
      if (!sameOriginJsonRequest(request)) return json({ error: 'Use the host portal to remove a passkey.' }, 403);
      const session = await findHostSession(request, env);
      if (!session) return json({ error: 'Host sign-in is required.' }, 401);
      const data = await readJson(request, 1000);
      if (data.error) return json({ error: data.error }, 400);
      if (Object.keys(data).some(key => key !== 'confirm') || data.confirm !== true) return json({ error: 'Confirm passkey removal.' }, 400);
      const count = await env.DB.prepare('SELECT COUNT(*) AS total FROM host_credentials WHERE account_id = ?')
        .bind(session.account_id).first();
      if (Number(count?.total || 0) <= 1) return json({ error: 'Keep at least one passkey. For lost access, ask Luxentia to re-verify your business contact and issue a recovery invite.' }, 409);
      const result = await env.DB.prepare(`DELETE FROM host_credentials WHERE id = ? AND account_id = ?
        AND (SELECT COUNT(*) FROM host_credentials WHERE account_id = ?) > 1`)
        .bind(deletePasskey[1], session.account_id, session.account_id).run();
      if (result.meta?.changes !== 1) return json({ error: 'Passkey not found, or this is the last credential.' }, 404);
      return json({ ok: true, message: 'Passkey removed.' });
    }

    return null;
  };
}
