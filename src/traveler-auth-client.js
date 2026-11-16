import { createClient } from '@supabase/supabase-js';
import { availableTravelerProviders, travelerAuthRedirect } from './traveler-auth-config.js';

function takeEmailLinkCallback() {
  const url = new URL(window.location.href);
  const tokenHash = url.searchParams.get('token_hash');
  const type = url.searchParams.get('type');
  if (!tokenHash && !type) return null;
  url.searchParams.delete('token_hash');
  url.searchParams.delete('type');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  return { tokenHash: tokenHash || '', type: type || '' };
}

export async function initializeTravelerAuth() {
  const accountButton = document.getElementById('traveler-account');
  const dialog = document.getElementById('auth-dialog');
  const closeButton = document.getElementById('auth-close');
  const options = document.getElementById('auth-options');
  const signedIn = document.getElementById('auth-signed-in');
  const googleButton = document.getElementById('auth-google');
  const emailForm = document.getElementById('auth-email-form');
  const emailInput = document.getElementById('auth-email');
  const emailButton = document.getElementById('auth-email-submit');
  const signOutButton = document.getElementById('auth-sign-out');
  const status = document.getElementById('auth-status');
  const signedEmail = document.getElementById('auth-user-email');
  const intro = document.getElementById('auth-intro');

  if (!accountButton || !dialog) return;

  const emailLinkCallback = takeEmailLinkCallback();
  let client = null;
  let busy = false;
  function markSignupIntent() {
    try { sessionStorage.setItem('luxentia-signup-intent', String(Date.now())); } catch {}
  }
  function trackNewSignup(session) {
    try {
      const intentAt = Number(sessionStorage.getItem('luxentia-signup-intent'));
      sessionStorage.removeItem('luxentia-signup-intent');
      const createdAt = Date.parse(session?.user?.created_at || '');
      const now = Date.now();
      if (!intentAt || now - intentAt > 48 * 60 * 60 * 1000 || !Number.isFinite(createdAt)
        || createdAt < intentAt - 120_000 || createdAt > now + 120_000 || now - createdAt > 48 * 60 * 60 * 1000) return;
      window.LuxentiaAnalytics?.track('signup', 'auth');
    } catch {}
  }
  const syncAttempts = new Set();
  window.LuxentiaTravelerSession = {
    async getAccessToken() {
      if (!client) return '';
      try {
        const { data, error } = await client.auth.getSession();
        return error ? '' : (data.session?.access_token || '');
      } catch { return ''; }
    },
    async signOut() {
      if (!client) throw new Error('Traveler sign-in is not connected yet.');
      return client.auth.signOut();
    },
    async clearLocalSession() {
      if (!client) throw new Error('Traveler sign-in is not connected yet.');
      let signOutError = null;
      try {
        const result = await client.auth.signOut({ scope: 'local' });
        signOutError = result.error;
      } catch (error) { signOutError = error; }
      if (signOutError) {
        const { data, error } = await client.auth.getSession();
        if (error || data.session) throw signOutError;
      }
    },
  };

  function setStatus(message, tone = 'info') {
    status.textContent = message;
    status.dataset.tone = tone;
  }

  function setBusy(value) {
    busy = value;
    googleButton.disabled = value || googleButton.dataset.available !== 'true';
    emailButton.disabled = value || emailButton.dataset.available !== 'true';
    signOutButton.disabled = value;
    accountButton.disabled = value;
  }

  async function migrateBrowserTrips(session) {
    const visitorId = window.LuxentiaNotebook?.getVisitorId?.() || '';
    const notebookSecret = window.LuxentiaNotebook?.getSecret?.() || '';
    const userId = session?.user?.id || '';
    if (!session?.access_token || !/^[a-f0-9-]{36}$/i.test(visitorId) || !/^[a-f0-9]{64}$/i.test(notebookSecret) || !userId) return;
    const syncKey = `${userId}:${visitorId}`;
    if (syncAttempts.has(syncKey)) return;
    syncAttempts.add(syncKey);
    try {
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` };
      const proofResponse = await fetch('/api/plans/migration-proof', {
        method: 'POST',
        headers,
        body: JSON.stringify({ visitorId, notebookSecret }),
      });
      if (proofResponse.status === 404) {
        window.dispatchEvent(new CustomEvent('luxentia:traveler-migration', { detail: { migrated: 0 } }));
        return;
      }
      const proofResult = await proofResponse.json().catch(() => ({}));
      if (!proofResponse.ok || typeof proofResult.proof !== 'string') throw new Error(proofResult.error || 'Saved trips could not be verified.');
      const response = await fetch('/api/account/migrate-plans', {
        method: 'POST', headers,
        body: JSON.stringify({ visitorId, notebookSecret, proof: proofResult.proof }),
      });
      const result = await response.json().catch(() => ({}));
      window.dispatchEvent(new CustomEvent('luxentia:traveler-migration', {
        detail: response.ok ? { migrated: Number(result.migrated || 0) } : { error: result.error || 'Saved trips could not be synced.' },
      }));
    } catch (error) {
      window.dispatchEvent(new CustomEvent('luxentia:traveler-migration', { detail: { error: error.message || 'Saved trips could not be synced.' } }));
    }
  }

  async function finishEmailLink(callback) {
    if (!dialog.open) dialog.showModal();
    if (callback.type !== 'email' || !callback.tokenHash || callback.tokenHash.length > 4096) {
      setStatus('This one-time email link is invalid or incomplete. Request a fresh link and try again.', 'error');
      return;
    }
    setBusy(true);
    setStatus('Verifying your one-time email link…');
    try {
      const { error } = await client.auth.verifyOtp({ token_hash: callback.tokenHash, type: 'email' });
      if (error) throw error;
      const { data, error: sessionError } = await client.auth.getSession();
      if (sessionError || !data.session) throw sessionError || new Error('No verified session was returned.');
      showSession(data.session);
      setStatus('You’re signed in. Your traveler trips and profile data stay in Luxentia’s Cloudflare D1 database.');
    } catch {
      setStatus('This one-time email link could not be verified. Request a fresh link and try again.', 'error');
    } finally {
      setBusy(false);
    }
  }

  function showSession(session) {
    const email = session?.user?.email || '';
    const authenticated = Boolean(email);
    accountButton.textContent = authenticated ? 'Account' : 'Sign in';
    accountButton.setAttribute('aria-label', authenticated ? `Traveler account for ${email}` : 'Sign in or create a traveler account');
    accountButton.title = authenticated ? `Signed in as ${email}` : 'Optional traveler sign-in';
    signedEmail.textContent = email;
    signedIn.hidden = !authenticated;
    options.hidden = authenticated;
    intro.textContent = authenticated
      ? 'You’re signed in to your Luxentia traveler account.'
      : 'Create an account or sign in with Google or a one-time email link. You can browse Luxentia without an account.';
    if (authenticated) setStatus('Your traveler account is ready. Your browser notebook will sync to your account when available.');
    if (authenticated) trackNewSignup(session);
    window.dispatchEvent(new CustomEvent('luxentia:traveler-session', { detail: { session: session || null } }));
    if (authenticated) migrateBrowserTrips(session);
    if (!busy) setBusy(false);
  }

  accountButton.addEventListener('click', () => {
    setStatus(client ? 'Choose Google or request a secure sign-in link by email.' : 'Traveler sign-in is not connected yet. Browsing and trip planning remain open.');
    dialog.showModal();
  });
  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });

  let config;
  try {
    const response = await fetch('/api/auth/config', { headers: { Accept: 'application/json' } });
    config = await response.json();
    if (!response.ok) throw new Error(config.error || 'Sign-in settings could not be loaded.');
  } catch {
    setStatus(emailLinkCallback
      ? 'This one-time email link cannot be verified because traveler sign-in is unavailable. You can still browse and plan a trip.'
      : 'Traveler sign-in settings could not be loaded. You can still browse and plan a trip.', 'error');
    if (emailLinkCallback && !dialog.open) dialog.showModal();
    return;
  }

  const redirectTo = travelerAuthRedirect(config, window.location.href);
  const availability = availableTravelerProviders(config, window.location.href);
  googleButton.dataset.available = String(availability.google);
  emailButton.dataset.available = String(availability.emailLink);
  googleButton.disabled = googleButton.dataset.available !== 'true';
  emailButton.disabled = emailButton.dataset.available !== 'true';
  emailInput.disabled = emailButton.disabled;

  if (availability.clientReady) {
    try {
      client = createClient(config.url, config.anonKey, {
        auth: {
          flowType: 'pkce',
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: true,
        },
      });
      client.auth.onAuthStateChange((_event, session) => showSession(session));
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      showSession(data.session);
      if (emailLinkCallback) await finishEmailLink(emailLinkCallback);
      else setStatus(data.session
        ? 'Your traveler account is ready. Saved trips and profile data stay in Luxentia’s Cloudflare D1 database.'
        : 'Sign in with Google or request a secure email link. Browsing stays open to everyone.');
    } catch {
      client = null;
      googleButton.disabled = true;
      emailButton.disabled = true;
      emailInput.disabled = true;
      setStatus(emailLinkCallback
        ? 'This one-time email link could not be verified. Request a fresh link and try again.'
        : 'Traveler sign-in could not be initialized. You can still browse and plan a trip.', 'error');
    }
  } else {
    setStatus(emailLinkCallback
      ? 'This one-time email link cannot be verified because traveler sign-in is not connected. You can still browse and plan a trip.'
      : 'Traveler sign-in is not connected yet. Browse freely; saved trip ideas still work in this browser.', emailLinkCallback ? 'error' : 'info');
    if (emailLinkCallback && !dialog.open) dialog.showModal();
  }

  googleButton.addEventListener('click', async () => {
    if (!client || busy) return;
    setBusy(true);
    setStatus('Opening secure Google sign-in…');
    try {
      markSignupIntent();
      const { error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo },
      });
      if (error) throw error;
    } catch (error) {
      setBusy(false);
      setStatus(error.message || 'Google sign-in did not start. Please try again.', 'error');
    }
  });

  emailForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!client || busy || !emailForm.reportValidity()) return;
    const email = emailInput.value.trim();
    setBusy(true);
    setStatus('Sending your one-time sign-in link…');
    try {
      markSignupIntent();
      const { error } = await client.auth.signInWithOtp({
        email,
        options: {
          emailRedirectTo: redirectTo,
          shouldCreateUser: true,
        },
      });
      if (error) throw error;
      setStatus(`If ${email} can receive Luxentia sign-in links, a one-time link is on its way. Check your inbox and spam folder; the link works only once.`);
      emailInput.value = '';
    } catch (error) {
      setStatus(error.message || 'We could not send a sign-in link. Please try again.', 'error');
    } finally {
      setBusy(false);
    }
  });

  signOutButton.addEventListener('click', async () => {
    if (!client || busy) return;
    setBusy(true);
    try {
      const { error } = await client.auth.signOut();
      if (error) throw error;
      showSession(null);
      setStatus('You have signed out. You can keep browsing without an account.');
    } catch (error) {
      setStatus(error.message || 'We could not sign you out. Please try again.', 'error');
    } finally {
      setBusy(false);
    }
  });
}

initializeTravelerAuth().catch(() => {});
