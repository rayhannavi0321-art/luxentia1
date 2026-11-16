(() => {
  const planner = document.getElementById('quick-planner');
  const destinationInput = document.getElementById('quick-destination');
  const dateInput = document.getElementById('quick-date');
  const moodInput = document.getElementById('quick-style');
  const searchButton = document.getElementById('planner-search');
  const CACHE_KEY = 'luxentia-public-search-catalog-v1';
  const CACHE_TTL_MS = 30_000;
  let warmingCatalog;

  function hasFreshPublicCache() {
    try {
      const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
      return Boolean(cached && Number.isFinite(cached.savedAt) && Date.now() - cached.savedAt < CACHE_TTL_MS && Array.isArray(cached.listings));
    } catch { return false; }
  }

  function warmPublicCatalog() {
    if (warmingCatalog || hasFreshPublicCache()) return warmingCatalog;
    warmingCatalog = fetch('/api/directory/listings', { headers: { Accept: 'application/json' } })
      .then(async response => {
        let result = {};
        try { result = await response.json(); } catch { return; }
        if (!response.ok || !Array.isArray(result.listings)) return;
        try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), listings: result.listings })); } catch { /* Safe public data can always be fetched again on the results page. */ }
      })
      .catch(() => {})
      .finally(() => { warmingCatalog = null; });
    return warmingCatalog;
  }

  function goToSearch() {
    if (!planner.reportValidity()) return;
    window.LuxentiaAnalytics?.track('search', 'home');
    const params = new URLSearchParams();
    const destination = destinationInput.value.trim();
    const date = dateInput.value;
    const mood = moodInput.value;
    if (destination) params.set('destination', destination);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) params.set('date', date);
    if (mood) params.set('mood', mood);
    params.set('sort', 'editorial');
    window.location.assign(`/search?${params.toString()}`);
  }

  if (planner && destinationInput && dateInput && moodInput && searchButton) {
    planner.action = '/search';
    planner.method = 'get';
    destinationInput.addEventListener('input', warmPublicCatalog, { once: true });
    searchButton.addEventListener('click', goToSearch);
    planner.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
      event.preventDefault();
      goToSearch();
    });
  }
})();
