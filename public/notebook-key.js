(() => {
  const VISITOR_KEY = 'luxentia-visitor-id-v1';
  const NOTEBOOK_SECRET_KEY = 'luxentia-notebook-secret-v1';
  const UUID_RE = /^[a-f0-9-]{36}$/i;
  const SECRET_RE = /^[a-f0-9]{64}$/i;

  function getVisitorId() {
    try {
      let id = localStorage.getItem(VISITOR_KEY);
      if (!UUID_RE.test(id || '')) {
        id = crypto.randomUUID();
        localStorage.setItem(VISITOR_KEY, id);
      }
      return id;
    } catch {
      return '';
    }
  }

  function getSecret() {
    try {
      let secret = localStorage.getItem(NOTEBOOK_SECRET_KEY);
      if (!SECRET_RE.test(secret || '')) {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        secret = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
        localStorage.setItem(NOTEBOOK_SECRET_KEY, secret);
      }
      return secret;
    } catch {
      return '';
    }
  }

  window.LuxentiaNotebook = Object.freeze({ getVisitorId, getSecret });
})();
