(() => {
  let choice = '';
  let revokedInTab = false;
  try { choice = localStorage.getItem('luxentia-storage-notice-v1') || ''; } catch {}
  try { revokedInTab = sessionStorage.getItem('luxentia-analytics-revoked-session-v1') === '1'; } catch {}
  if ((choice === 'essential-only' || choice === 'analytics') && !(choice === 'analytics' && revokedInTab)) {
    document.documentElement.classList.add('has-saved-cookie-choice');
  }
})();
