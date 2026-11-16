function validSupabaseUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function validRedirectOrigin(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password
      || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function supabaseRedirectAllowlist(env = {}) {
  if (typeof env.SUPABASE_REDIRECT_ALLOWLIST !== 'string') return [];
  const entries = env.SUPABASE_REDIRECT_ALLOWLIST.split(',').map(value => value.trim());
  if (!entries.length || entries.length > 10 || entries.some(value => !value)) return [];
  const origins = entries.map(validRedirectOrigin);
  if (origins.some(origin => !origin)) return [];
  return [...new Set(origins)];
}

export function travelerAuthRedirect(config, currentHref) {
  if (!Array.isArray(config?.redirectAllowlist)) return null;
  try {
    const current = new URL(currentHref);
    if (!config.redirectAllowlist.includes(current.origin)) return null;
    return `${current.origin}/`;
  } catch {
    return null;
  }
}

export function configuredSupabase(env = {}) {
  const url = validSupabaseUrl(env.SUPABASE_URL);
  const anonKey = typeof env.SUPABASE_ANON_KEY === 'string' ? env.SUPABASE_ANON_KEY.trim() : '';
  if (!url || !anonKey || anonKey.length > 4096) return null;
  return { url, anonKey };
}

export function travelerAuthConfig(env = {}) {
  const supabase = configuredSupabase(env);
  const redirectAllowlist = supabaseRedirectAllowlist(env);
  const settingsReady = Boolean(supabase) && redirectAllowlist.length > 0;
  const emailLink = settingsReady
    && env.SUPABASE_EMAIL_LINK_ENABLED === 'true'
    && env.SUPABASE_EMAIL_SENDER_VERIFIED === 'true';
  const google = settingsReady
    && env.SUPABASE_GOOGLE_ENABLED === 'true'
    && env.SUPABASE_GOOGLE_OAUTH_READY === 'true';
  const enabled = env.SUPABASE_TRAVELER_AUTH_ENABLED === 'true' && (emailLink || google);
  return {
    enabled,
    providers: { emailLink: enabled && emailLink, google: enabled && google },
    ...(enabled && supabase ? { url: supabase.url, anonKey: supabase.anonKey, redirectAllowlist } : {}),
  };
}

export function availableTravelerProviders(config, currentHref) {
  const url = validSupabaseUrl(config?.url);
  const anonKey = typeof config?.anonKey === 'string' ? config.anonKey.trim() : '';
  const providers = config?.providers || {};
  const currentRedirect = travelerAuthRedirect(config, currentHref);
  const clientReady = config?.enabled === true && Boolean(url) && Boolean(anonKey)
    && anonKey.length <= 4096 && Boolean(currentRedirect)
    && (providers.google === true || providers.emailLink === true);
  return {
    clientReady,
    google: clientReady && providers.google === true,
    emailLink: clientReady && providers.emailLink === true,
  };
}
