import assert from 'node:assert/strict';
import {
  availableTravelerProviders,
  configuredSupabase,
  supabaseRedirectAllowlist,
  travelerAuthConfig,
  travelerAuthRedirect,
} from '../src/traveler-auth-config.js';

const appOrigin = 'https://luxentia.example';
const localOrigin = 'http://127.0.0.1:8787';
const common = {
  SUPABASE_URL: 'https://luxentia-test.supabase.co',
  SUPABASE_ANON_KEY: 'public-test-publishable-key',
  SUPABASE_REDIRECT_ALLOWLIST: appOrigin,
  SUPABASE_TRAVELER_AUTH_ENABLED: 'true',
};

const disabled = travelerAuthConfig({});
assert.deepEqual(disabled, { enabled: false, providers: { emailLink: false, google: false } },
  'No project, key, redirect allowlist or provider readiness must leave sign-in disabled and reveal no project config.');
assert.deepEqual(travelerAuthConfig({
  SUPABASE_URL: common.SUPABASE_URL,
  SUPABASE_REDIRECT_ALLOWLIST: localOrigin,
  SUPABASE_TRAVELER_AUTH_ENABLED: 'false',
}), disabled, 'The supplied local project URL without a key or provider readiness must remain disabled.');

const emailReady = travelerAuthConfig({
  ...common,
  SUPABASE_EMAIL_LINK_ENABLED: 'true',
  SUPABASE_EMAIL_SENDER_VERIFIED: 'true',
});
assert.deepEqual(emailReady, {
  enabled: true,
  providers: { emailLink: true, google: false },
  url: common.SUPABASE_URL,
  anonKey: common.SUPABASE_ANON_KEY,
  redirectAllowlist: [appOrigin],
}, 'Passwordless email can be enabled independently only after sender readiness and an exact redirect allowlist.');

const googleReady = travelerAuthConfig({
  ...common,
  SUPABASE_GOOGLE_ENABLED: 'true',
  SUPABASE_GOOGLE_OAUTH_READY: 'true',
});
assert.equal(googleReady.enabled, true, 'Google alone should be enough to activate optional sign-in.');
assert.deepEqual(googleReady.providers, { emailLink: false, google: true });

const bothReady = travelerAuthConfig({
  ...common,
  SUPABASE_EMAIL_LINK_ENABLED: 'true',
  SUPABASE_EMAIL_SENDER_VERIFIED: 'true',
  SUPABASE_GOOGLE_ENABLED: 'true',
  SUPABASE_GOOGLE_OAUTH_READY: 'true',
});
assert.deepEqual(bothReady.providers, { emailLink: true, google: true });
assert.equal(travelerAuthConfig({ ...common, SUPABASE_EMAIL_LINK_ENABLED: 'true' }).enabled, false,
  'Email sign-in must stay disabled until sender readiness is explicit.');
assert.equal(travelerAuthConfig({ ...common, SUPABASE_GOOGLE_ENABLED: 'true' }).enabled, false,
  'Google sign-in must stay disabled until OAuth readiness is explicit.');
assert.equal(travelerAuthConfig({ ...common, SUPABASE_TRAVELER_AUTH_ENABLED: 'false', SUPABASE_GOOGLE_ENABLED: 'true', SUPABASE_GOOGLE_OAUTH_READY: 'true' }).enabled, false,
  'The global kill switch must override provider readiness.');
assert.equal(travelerAuthConfig({ ...common, SUPABASE_ANON_KEY: '' , SUPABASE_GOOGLE_ENABLED: 'true', SUPABASE_GOOGLE_OAUTH_READY: 'true' }).enabled, false,
  'A missing public key must keep the provider disabled.');
assert.equal(travelerAuthConfig({ ...common, SUPABASE_REDIRECT_ALLOWLIST: '', SUPABASE_GOOGLE_ENABLED: 'true', SUPABASE_GOOGLE_OAUTH_READY: 'true' }).enabled, false,
  'A missing redirect allowlist must keep the provider disabled.');
assert.equal(travelerAuthConfig({ ...common, SUPABASE_REDIRECT_ALLOWLIST: 'https://luxentia.example/account', SUPABASE_GOOGLE_ENABLED: 'true', SUPABASE_GOOGLE_OAUTH_READY: 'true' }).enabled, false,
  'Redirect paths other than the root must fail closed.');

for (const invalidUrl of [
  'http://luxentia-test.supabase.co',
  'https://user:password@luxentia-test.supabase.co',
  'https://luxentia-test.supabase.co/auth/v1',
  'https://luxentia-test.supabase.co?redirect=elsewhere',
]) {
  assert.equal(configuredSupabase({ ...common, SUPABASE_URL: invalidUrl }), null,
    `Unsafe or malformed project URL must fail closed: ${invalidUrl}`);
  assert.equal(travelerAuthConfig({ ...common, SUPABASE_URL: invalidUrl, SUPABASE_GOOGLE_ENABLED: 'true', SUPABASE_GOOGLE_OAUTH_READY: 'true' }).enabled, false,
    'Invalid project URLs must not activate a provider.');
}
assert.equal(configuredSupabase({ ...common, SUPABASE_ANON_KEY: '' }), null, 'A missing public key must fail closed.');
assert.equal(configuredSupabase({ ...common, SUPABASE_ANON_KEY: 'x'.repeat(4097) }), null, 'An unreasonable key value must fail closed.');

assert.deepEqual(supabaseRedirectAllowlist({ SUPABASE_REDIRECT_ALLOWLIST: `${appOrigin}/, ${localOrigin}/` }),
  [appOrigin, localOrigin], 'Exact HTTPS origins and loopback-only local HTTP origins are normalized.');
for (const invalidList of [
  'http://luxentia.example',
  'https://luxentia.example/account',
  'https://user:pass@luxentia.example',
  'https://luxentia.example?next=https://evil.example',
  'http://192.168.1.10:8787',
  `${appOrigin},`,
]) {
  assert.deepEqual(supabaseRedirectAllowlist({ SUPABASE_REDIRECT_ALLOWLIST: invalidList }), [],
    `Unsafe or malformed redirect allowlists must fail closed: ${invalidList}`);
}
assert.equal(travelerAuthRedirect(googleReady, `${appOrigin}/trips?view=1`), `${appOrigin}/`,
  'Allowed callback redirects are normalized to the exact site root.');
assert.equal(travelerAuthRedirect(googleReady, 'https://attacker.example/'), null,
  'An unlisted origin must not receive an auth redirect.');
assert.equal(travelerAuthRedirect(googleReady, 'javascript:alert(1)'), null,
  'Non-HTTP redirect targets must be rejected.');

const googleAvailability = availableTravelerProviders(googleReady, `${appOrigin}/`);
assert.deepEqual(googleAvailability, { clientReady: true, google: true, emailLink: false });
const emailAvailability = availableTravelerProviders(emailReady, `${appOrigin}/`);
assert.deepEqual(emailAvailability, { clientReady: true, google: false, emailLink: true });
assert.deepEqual(availableTravelerProviders(googleReady, 'https://unlisted.example/'),
  { clientReady: false, google: false, emailLink: false }, 'The browser must fail closed on an unlisted current origin.');
for (const malformed of [
  { enabled: true, providers: { google: true } },
  { ...googleReady, url: 'http://luxentia-test.supabase.co' },
  { ...googleReady, anonKey: '' },
  { ...googleReady, providers: { google: 'true', emailLink: false } },
  { ...googleReady, providers: { google: false, emailLink: false } },
  { ...googleReady, redirectAllowlist: [] },
]) {
  assert.deepEqual(availableTravelerProviders(malformed, `${appOrigin}/`), { clientReady: false, google: false, emailLink: false },
    'The browser must not expose an enabled control when client, provider or redirect config is incomplete.');
}

console.log('Traveler auth config checks passed: explicit provider readiness, strict HTTPS/loopback redirect allowlists, exact-origin redirect enforcement, and fail-closed UI availability.');
