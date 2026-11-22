(() => {
  const key = 'luxentia-storage-notice-v1';
  const sessionRevocationKey = 'luxentia-analytics-revoked-session-v1';
  let notice = document.getElementById('cookie-consent');

  if (!document.querySelector('[data-luxentia-cookie-style]')) {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = '/cookie-consent.css';
    style.dataset.luxentiaCookieStyle = 'true';
    document.head.append(style);
  }

  const button = (id, label, className = '') => {
    const element = document.createElement('button');
    element.id = id;
    element.type = 'button';
    element.textContent = label;
    if (className) element.className = className;
    return element;
  };

  if (!notice && document.body) {
    notice = document.createElement('aside');
    notice.className = 'cookie-consent';
    notice.id = 'cookie-consent';
    notice.setAttribute('role', 'region');
    notice.setAttribute('aria-label', 'Cookie and analytics choices');
    notice.setAttribute('tabindex', '-1');

    const message = document.createElement('p');
    const heading = document.createElement('strong');
    heading.textContent = 'Privacy & storage. ';
    message.append(heading, document.createTextNode('Essential storage supports saved trips and sign-in. Core destination search may send the destination you type to Luxentia, separately from optional analytics. Optional first-party analytics records daily totals only if you allow it. “Use essential only” keeps those counts off. See the '));
    const cookies = document.createElement('a');
    cookies.href = '/cookies';
    cookies.textContent = 'cookie policy';
    const privacy = document.createElement('a');
    privacy.href = 'mailto:rayhanpatel9898@gmail.com?subject=Privacy%20question';
    privacy.textContent = 'email Luxentia';
    message.append(cookies, document.createTextNode('. For privacy questions, '), privacy, document.createTextNode('.'));

    const actions = document.createElement('div');
    actions.className = 'cookie-consent-actions';
    notice.append(message, actions);
    document.body.append(notice);
  }

  if (!notice) return;
  notice.setAttribute('aria-label', 'Cookie and analytics choices');
  if (!notice.hasAttribute('tabindex')) notice.setAttribute('tabindex', '-1');
  let actions = notice.querySelector('.cookie-consent-actions');
  if (!actions) {
    actions = document.createElement('div');
    actions.className = 'cookie-consent-actions';
    notice.append(actions);
  }

  let essential = document.getElementById('cookie-consent-dismiss');
  if (!essential) essential = button('cookie-consent-dismiss', 'Use essential only');
  if (essential.parentElement !== actions) actions.append(essential);
  essential.textContent = 'Use essential only';

  let analytics = document.getElementById('cookie-consent-allow-analytics');
  if (!analytics) analytics = button('cookie-consent-allow-analytics', 'Allow optional analytics', 'secondary');
  if (analytics.parentElement !== actions) actions.append(analytics);
  analytics.textContent = 'Allow optional analytics';
  analytics.classList.add('secondary');

  const readChoice = () => {
    try {
      const choice = localStorage.getItem(key);
      return choice === 'essential-only' || choice === 'analytics' ? choice : '';
    } catch { return ''; }
  };
  const saveChoice = choice => {
    try {
      localStorage.setItem(key, choice);
      return localStorage.getItem(key) === choice;
    } catch { return false; }
  };
  const tabHasRevocation = () => {
    try { return sessionStorage.getItem(sessionRevocationKey) === '1'; }
    catch { return false; }
  };
  const revokeNow = () => {
    const tracker = window.LuxentiaAnalytics;
    if (tracker?.revoke) return tracker.revoke();
    try {
      sessionStorage.setItem(sessionRevocationKey, '1');
      return sessionStorage.getItem(sessionRevocationKey) === '1';
    } catch { return false; }
  };
  const clearRevocation = () => {
    const tracker = window.LuxentiaAnalytics;
    if (tracker?.allow) return tracker.allow();
    try {
      sessionStorage.removeItem(sessionRevocationKey);
      return sessionStorage.getItem(sessionRevocationKey) !== '1';
    } catch { return true; }
  };
  const showStatus = message => {
    let status = notice.querySelector('.cookie-consent-status');
    if (!status) {
      status = document.createElement('p');
      status.className = 'cookie-consent-status';
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      notice.append(status);
    }
    status.textContent = message;
  };
  const clearStatus = () => {
    const status = notice.querySelector('.cookie-consent-status');
    if (status) status.textContent = '';
  };

  const choice = readChoice();
  notice.hidden = Boolean(choice && !(choice === 'analytics' && tabHasRevocation()));

  essential.addEventListener('click', () => {
    const tabRevocationSaved = revokeNow();
    if (saveChoice('essential-only')) {
      clearStatus();
      notice.hidden = true;
      return;
    }
    notice.hidden = false;
    showStatus(tabRevocationSaved
      ? 'Your opt-out is active for this page and this browser tab, but the saved preference could not be updated. A previous opt-in may still apply in another tab or after this tab closes.'
      : 'Your opt-out is active on this page, but storage could not save it. The previous opt-in may resume after navigation or reload; enable browser storage or clear this site’s saved preference.');
  });
  analytics.addEventListener('click', () => {
    if (!saveChoice('analytics')) {
      notice.hidden = false;
      showStatus('This browser could not save your choice, so optional analytics remains off.');
      return;
    }
    if (!clearRevocation()) {
      notice.hidden = false;
      showStatus('Your analytics choice was saved, but the opt-out for this browser tab could not be cleared. Optional analytics remains off in this tab; please retry when storage is available.');
      return;
    }
    clearStatus();
    notice.hidden = true;
  });

  const open = () => {
    notice.hidden = false;
    notice.focus();
  };
  window.LuxentiaCookiePreferences = Object.freeze({ open });
  document.getElementById('cookie-preferences-open')?.addEventListener('click', event => {
    event.preventDefault();
    open();
  });
})();
