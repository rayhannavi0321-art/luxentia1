(() => {
  const events = new Set(['search', 'save', 'inquiry', 'signup']);
  const surfaces = new Set(['home', 'search', 'directory', 'listing', 'contact', 'auth', 'other']);
  const consentKey = 'luxentia-storage-notice-v1';
  const sessionRevocationKey = 'luxentia-analytics-revoked-session-v1';
  let revokedInMemory = false;

  const sessionRevoked = () => {
    try { return sessionStorage.getItem(sessionRevocationKey) === '1'; }
    catch { return false; }
  };
  const optedIn = () => {
    if (revokedInMemory || sessionRevoked()) return false;
    try { return localStorage.getItem(consentKey) === 'analytics'; }
    catch { return false; }
  };

  window.LuxentiaAnalytics = Object.freeze({
    revoke() {
      revokedInMemory = true;
      try {
        sessionStorage.setItem(sessionRevocationKey, '1');
        return sessionStorage.getItem(sessionRevocationKey) === '1';
      } catch { return false; }
    },
    allow() {
      try { sessionStorage.removeItem(sessionRevocationKey); } catch {}
      revokedInMemory = false;
      return !sessionRevoked();
    },
    track(event, surface = 'other') {
      if (!events.has(event) || !optedIn()) return Promise.resolve(false);
      const safeSurface = surfaces.has(surface) ? surface : 'other';
      return fetch('/api/analytics/events', {
        method: 'POST',
        credentials: 'omit',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Luxentia-Analytics-Preference': 'optional',
        },
        body: JSON.stringify({ event, surface: safeSurface }),
        keepalive: true,
      }).then(response => response.ok).catch(() => false);
    },
    trackListingView(listingId) {
      if (!optedIn() || typeof listingId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(listingId)) return Promise.resolve(false);
      return fetch('/api/analytics/listing-views', {
        method: 'POST', credentials: 'omit', keepalive: true,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Luxentia-Analytics-Preference': 'optional' },
        body: JSON.stringify({ listingId }),
      }).then(response => response.ok).catch(() => false);
    },
  });
})();
