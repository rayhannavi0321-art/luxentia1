(() => {
  const gate = document.getElementById('account-gate');
  const accountData = document.getElementById('account-data');
  const accountStatus = document.getElementById('account-status');
  const tripList = document.getElementById('trip-list');
  const savedPlaceList = document.getElementById('saved-place-list');
  const inquiryList = document.getElementById('inquiry-list');
  const reviewList = document.getElementById('review-list');
  const toastText = (message, tone = 'info') => { accountStatus.textContent = message; accountStatus.dataset.tone = tone; };
  let account = null;
  let tripData = [];
  let savedPlaces = [];

  async function token() {
    try { return await window.LuxentiaTravelerSession?.getAccessToken?.() || ''; }
    catch { return ''; }
  }
  async function api(path, options = {}) {
    const accessToken = await token();
    const response = await fetch(`/api${path}`, {
      ...options,
      headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}), ...options.headers },
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || `Request failed (${response.status})`);
      error.code = typeof result.code === 'string' ? result.code : '';
      error.providerDeleted = result.providerDeleted === true;
      throw error;
    }
    return result;
  }
  const post = (path, data) => api(path, { method: 'POST', body: JSON.stringify(data) });
  const update = (path, data) => api(path, { method: 'PATCH', body: JSON.stringify(data) });
  const remove = path => api(path, { method: 'DELETE', body: JSON.stringify({}) });
  const formatDate = value => {
    if (!value) return '';
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
  };
  const externalOrLocalLink = value => {
    if (typeof value !== 'string' || !value) return '';
    if (/^\/(?!\/)[^\u0000-\u001f\\]*$/.test(value)) return value;
    try {
      const url = new URL(value);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  };
  function setSignedIn(isSignedIn, email = '') {
    gate.hidden = isSignedIn;
    accountData.hidden = !isSignedIn;
    document.getElementById('account-email').textContent = email;
    document.getElementById('traveler-account').textContent = isSignedIn ? 'Account' : 'Sign in';
  }
  function clearAccountView(message) {
    account = null;
    tripData = [];
    savedPlaces = [];
    document.getElementById('account-email').textContent = '';
    for (const list of [tripList, savedPlaceList, inquiryList, reviewList]) list.replaceChildren();
    setSignedIn(false);
    gate.textContent = message;
  }
  async function loadAccount() {
    const accessToken = await token();
    if (!accessToken) { setSignedIn(false); return; }
    try {
      const result = await api('/account');
      account = result;
      tripData = result.trips || [];
      savedPlaces = result.savedPlaces || [];
      setSignedIn(true, result.account?.email || '');
      renderTrips();
      renderSavedPlaces();
      renderInquiries(result.inquiries || []);
      renderReviews(result.reviews || [], result.reviewStatus);
    } catch (error) {
      setSignedIn(false);
      gate.textContent = error.message || 'Sign in is required to view account data.';
    }
  }
  function renderTrips() {
    tripList.replaceChildren();
    if (!tripData.length) {
      const empty = document.createElement('p');
      empty.className = 'trip-empty';
      empty.textContent = 'Your account notebook is ready for its first trip. Browser-saved trips sync after sign-in when the account provider is configured.';
      tripList.append(empty);
      return;
    }
    for (const trip of tripData) {
      const card = document.createElement('article');
      card.className = 'trip-card';
      const head = document.createElement('div');
      head.className = 'trip-card-head';
      const title = document.createElement('h3');
      title.textContent = trip.name || trip.destination;
      const meta = document.createElement('p');
      meta.className = 'trip-meta';
      meta.textContent = [trip.destination, formatDate(trip.travel_date), trip.style].filter(Boolean).join(' · ');
      head.append(title);
      card.append(head, meta);

      const editForm = document.createElement('form');
      editForm.className = 'trip-name-edit';
      const nameInput = document.createElement('input');
      nameInput.name = 'name'; nameInput.maxLength = 100; nameInput.required = true; nameInput.value = trip.name || trip.destination; nameInput.setAttribute('aria-label', 'Trip name');
      const saveName = document.createElement('button');
      saveName.className = 'button button-outline'; saveName.type = 'submit'; saveName.textContent = 'Save name';
      editForm.append(nameInput, saveName);
      editForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (!nameInput.value.trim()) return;
        try { await update(`/account/trips/${encodeURIComponent(trip.id)}`, { name: nameInput.value.trim() }); await loadAccount(); toastText('Trip name saved.'); }
        catch (error) { toastText(error.message); }
      });
      card.append(editForm);

      const placeForm = document.createElement('form');
      placeForm.className = 'place-form';
      const fields = [
        ['name', 'Place name', 'text', 'A gallery, garden or café'],
        ['url', 'Link', 'text', 'https://… or /page'],
        ['dayNumber', 'Day', 'number', '1'],
        ['latitude', 'Latitude', 'number', 'Optional'],
        ['longitude', 'Longitude', 'number', 'Optional'],
      ];
      for (const [name, label, type, placeholder] of fields) {
        const wrapper = document.createElement('label'); wrapper.textContent = label;
        const input = document.createElement('input'); input.name = name; input.type = type; input.placeholder = placeholder;
        if (name === 'name') { input.required = true; input.maxLength = 160; }
        if (name === 'dayNumber') { input.required = true; input.min = '1'; input.max = '60'; input.value = '1'; }
        if (name === 'latitude') { input.min = '-90'; input.max = '90'; input.step = 'any'; }
        if (name === 'longitude') { input.min = '-180'; input.max = '180'; input.step = 'any'; }
        wrapper.append(input); placeForm.append(wrapper);
      }
      const addButton = document.createElement('button'); addButton.type = 'submit'; addButton.textContent = 'Add place'; placeForm.append(addButton);
      placeForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (!placeForm.reportValidity()) return;
        const data = Object.fromEntries(new FormData(placeForm).entries());
        try {
          await post(`/account/trips/${encodeURIComponent(trip.id)}/places`, {
            name: data.name, url: data.url, dayNumber: Number(data.dayNumber),
            latitude: data.latitude === '' ? null : Number(data.latitude), longitude: data.longitude === '' ? null : Number(data.longitude),
          });
          await loadAccount(); toastText('Place added to this trip.');
        } catch (error) { toastText(error.message); }
      });
      card.append(placeForm);

      const places = Array.isArray(trip.places) ? trip.places : [];
      const groups = new Map();
      for (const place of places) {
        const day = Number(place.day_number) || 1;
        if (!groups.has(day)) groups.set(day, []);
        groups.get(day).push(place);
      }
      for (const [day, dayPlaces] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
        const group = document.createElement('section'); group.className = 'itinerary-day';
        const heading = document.createElement('h4'); heading.textContent = `Day ${day}`; group.append(heading);
        for (const place of dayPlaces) {
          const row = document.createElement('div'); row.className = 'itinerary-place';
          const linkValue = externalOrLocalLink(place.place_url);
          const label = document.createElement(linkValue ? 'a' : 'span');
          label.textContent = place.name;
          if (linkValue) { label.href = linkValue; if (/^https?:/i.test(linkValue)) { label.target = '_blank'; label.rel = 'noopener noreferrer'; } }
          const coordinates = document.createElement('small');
          coordinates.textContent = place.latitude === null || place.longitude === null ? 'No map coordinates' : `${Number(place.latitude).toFixed(4)}, ${Number(place.longitude).toFixed(4)}`;
          const daySelect = document.createElement('select'); daySelect.setAttribute('aria-label', `Move ${place.name} to a day`);
          for (let index = 1; index <= 14; index += 1) { const option = document.createElement('option'); option.value = String(index); option.textContent = `Day ${index}`; option.selected = index === Number(place.day_number); daySelect.append(option); }
          daySelect.addEventListener('change', async () => {
            try { await update(`/account/trips/${trip.id}/places/${place.id}`, { dayNumber: Number(daySelect.value) }); await loadAccount(); }
            catch (error) { toastText(error.message); }
          });
          const deletePlace = document.createElement('button'); deletePlace.type = 'button'; deletePlace.textContent = 'Remove';
          deletePlace.addEventListener('click', async () => { try { await remove(`/account/trips/${trip.id}/places/${place.id}`); await loadAccount(); } catch (error) { toastText(error.message); } });
          row.append(label, coordinates, daySelect, deletePlace); group.append(row);
        }
        card.append(group);
      }

      const map = document.createElement('div'); map.className = 'trip-map'; map.setAttribute('aria-label', 'Trip map');
      window.LuxentiaTripMap?.(map, places);
      card.append(map);

      const tools = document.createElement('div'); tools.className = 'trip-tools';
      const shareButton = document.createElement('button'); shareButton.type = 'button'; shareButton.textContent = trip.is_shared ? 'Create / rotate public link' : 'Create public link';
      shareButton.addEventListener('click', async () => {
        try {
          const result = await post(`/account/trips/${trip.id}/share`, { enabled: true });
          const link = `${window.location.origin}/trip/${result.token}`;
          const output = document.createElement('div'); output.className = 'share-output';
          const input = document.createElement('input'); input.readOnly = true; input.value = link; input.setAttribute('aria-label', 'Read-only trip link');
          const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copy';
          copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(link); toastText('Trip link copied.'); } catch { input.select(); toastText('Select and copy the trip link.'); } });
          output.append(input, copy); card.querySelector('.share-output')?.remove(); card.insertBefore(output, tools);
          trip.is_shared = true;
        } catch (error) { toastText(error.message); }
      });
      tools.append(shareButton);
      if (trip.is_shared) {
        const revoke = document.createElement('button'); revoke.type = 'button'; revoke.textContent = 'Revoke public link';
        revoke.addEventListener('click', async () => { try { await post(`/account/trips/${trip.id}/share`, { enabled: false }); await loadAccount(); toastText('The public link was revoked.'); } catch (error) { toastText(error.message); } });
        tools.append(revoke);
      }
      const deleteTrip = document.createElement('button'); deleteTrip.type = 'button'; deleteTrip.className = 'danger-button'; deleteTrip.textContent = 'Delete trip';
      deleteTrip.addEventListener('click', async () => {
        if (!window.confirm('Delete this trip and its itinerary places? This cannot be undone.')) return;
        try { await remove(`/account/trips/${trip.id}`); await loadAccount(); toastText('Trip deleted.'); }
        catch (error) { toastText(error.message); }
      });
      tools.append(deleteTrip);
      card.append(tools);
      tripList.append(card);
    }
  }
  function renderSavedPlaces() {
    savedPlaceList.replaceChildren();
    if (!savedPlaces.length) {
      const empty = document.createElement('p'); empty.className = 'trip-empty'; empty.textContent = 'No places saved yet.'; savedPlaceList.append(empty); return;
    }
    for (const place of savedPlaces) {
      const card = document.createElement('article'); card.className = 'saved-place-card';
      const detail = document.createElement('div');
      const title = document.createElement('h3'); title.textContent = place.name; detail.append(title);
      const url = externalOrLocalLink(place.place_url);
      if (url) { const link = document.createElement('a'); link.href = url; link.textContent = place.place_url; if (/^https?:/i.test(url)) { link.target = '_blank'; link.rel = 'noopener noreferrer'; } detail.append(link); }
      const coords = document.createElement('p'); coords.textContent = place.latitude === null || place.longitude === null ? 'No coordinates saved' : `${place.latitude}, ${place.longitude}`; detail.append(coords);
      const actions = document.createElement('div'); actions.className = 'place-actions';
      const select = document.createElement('select'); select.setAttribute('aria-label', `Choose a trip for ${place.name}`);
      const placeholder = document.createElement('option'); placeholder.value = ''; placeholder.textContent = 'Choose a trip'; select.append(placeholder);
      for (const trip of tripData) { const option = document.createElement('option'); option.value = trip.id; option.textContent = trip.name || trip.destination; select.append(option); }
      const add = document.createElement('button'); add.type = 'button'; add.textContent = 'Add to trip';
      add.addEventListener('click', async () => {
        if (!select.value) { toastText('Choose a trip first.'); return; }
        try { await post(`/account/trips/${select.value}/places`, { name: place.name, url: place.place_url, dayNumber: 1, latitude: place.latitude, longitude: place.longitude }); await loadAccount(); toastText('Saved place added to your trip.'); }
        catch (error) { toastText(error.message); }
      });
      const removePlace = document.createElement('button'); removePlace.type = 'button'; removePlace.textContent = 'Remove';
      removePlace.addEventListener('click', async () => { try { await remove(`/account/places/${place.id}`); await loadAccount(); } catch (error) { toastText(error.message); } });
      actions.append(select, add, removePlace); card.append(detail, actions); savedPlaceList.append(card);
    }
  }
  function renderInquiries(inquiries) {
    inquiryList.replaceChildren();
    if (!inquiries.length) { const empty = document.createElement('p'); empty.className = 'trip-empty'; empty.textContent = 'No inquiries are linked to this verified account yet.'; inquiryList.append(empty); return; }
    const labels = { new: 'Received', contacted: 'Being handled', closed: 'Replied' };
    for (const inquiry of inquiries) {
      const item = document.createElement('article'); item.className = 'inquiry-card';
      const body = document.createElement('div');
      const title = document.createElement('h3'); title.textContent = inquiry.destination || 'Travel inquiry';
      const summary = document.createElement('p'); summary.textContent = [inquiry.timing, formatDate(inquiry.created_at)].filter(Boolean).join(' · ');
      body.append(title, summary);
      const status = document.createElement('span'); status.className = 'status-pill'; status.textContent = labels[inquiry.status] || 'Received';
      item.append(body, status); inquiryList.append(item);
    }
  }
  function renderReviews(reviews, status) {
    reviewList.replaceChildren();
    const verifiedReviews = window.LuxentiaReviewPolicy?.verifiedBookingReviews?.(reviews) || [];
    if (status !== 'available') {
      const note = document.createElement('p');
      note.className = 'trip-empty';
      note.textContent = 'Traveler review writing and review history are not available yet. Luxentia does not invent reviews for this account.';
      reviewList.append(note);
      return;
    }
    if (!verifiedReviews.length) {
      const empty = document.createElement('p');
      empty.className = 'trip-empty';
      empty.textContent = 'No reviews linked to verified bookings are available for this account yet.';
      reviewList.append(empty);
      return;
    }
    for (const review of verifiedReviews) {
      const item = document.createElement('article');
      item.className = 'inquiry-card';
      const body = document.createElement('div');
      const title = document.createElement('h3');
      title.textContent = review.listing_name || review.destination || 'Traveler review';
      body.append(title);
      if (review.body) {
        const excerpt = document.createElement('p');
        excerpt.textContent = review.body;
        body.append(excerpt);
      }
      item.append(body);
      reviewList.append(item);
    }
  }

  document.getElementById('traveler-account').addEventListener('click', () => document.getElementById('auth-dialog').showModal());
  document.getElementById('auth-close').addEventListener('click', () => document.getElementById('auth-dialog').close());
  document.getElementById('auth-dialog').addEventListener('click', event => { if (event.target.id === 'auth-dialog') event.currentTarget.close(); });
  window.addEventListener('luxentia:traveler-session', event => {
    if (!event.detail?.session) {
      account = null; tripData = []; savedPlaces = [];
      document.getElementById('account-email').textContent = '';
      for (const list of [tripList, savedPlaceList, inquiryList, reviewList]) list.replaceChildren();
      setSignedIn(false);
      return;
    }
    loadAccount();
  });
  window.addEventListener('luxentia:traveler-migration', event => {
    if (event.detail?.error) toastText(event.detail.error);
    loadAccount();
  });
  document.getElementById('trip-create-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!event.currentTarget.reportValidity()) return;
    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      await post('/account/trips', { name: data.name, destination: data.destination, travelDate: data.travelDate, style: data.style });
      event.currentTarget.reset(); await loadAccount(); toastText('Trip created.');
    } catch (error) { toastText(error.message); }
  });
  document.getElementById('saved-place-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!event.currentTarget.reportValidity()) return;
    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      await post('/account/places', { name: data.name, url: data.url, latitude: data.latitude === '' ? null : Number(data.latitude), longitude: data.longitude === '' ? null : Number(data.longitude) });
      event.currentTarget.reset(); await loadAccount(); toastText('Place saved.');
    } catch (error) { toastText(error.message); }
  });
  document.getElementById('export-account').addEventListener('click', async event => {
    const button = event.currentTarget; button.disabled = true;
    try {
      const data = await api('/account/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = objectUrl; link.download = `luxentia-account-export-${new Date().toISOString().slice(0, 10)}.json`; link.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000); toastText('Your account export has downloaded.');
    } catch (error) { toastText(error.message); }
    finally { button.disabled = false; }
  });
  document.getElementById('account-sign-out').addEventListener('click', async () => {
    try {
      const result = await window.LuxentiaTravelerSession?.signOut?.();
      if (result?.error) throw result.error;
      toastText('Signed out.');
    } catch (error) { toastText(error.message || 'Sign out could not be completed.'); }
  });
  const deleteDialog = document.getElementById('account-delete-dialog');
  const deleteButton = document.getElementById('account-delete');
  const deleteCancel = document.getElementById('account-delete-cancel');
  const deleteConfirm = document.getElementById('account-delete-confirm');
  deleteButton.addEventListener('click', () => {
    deleteDialog.showModal();
  });
  deleteCancel.addEventListener('click', () => deleteDialog.close());
  deleteConfirm.addEventListener('click', async () => {
    deleteConfirm.disabled = true;
    deleteCancel.disabled = true;
    try {
      await api('/account', { method: 'DELETE', body: JSON.stringify({ confirm: true }) });
      deleteDialog.close();
      let clearError = null;
      try {
        const session = window.LuxentiaTravelerSession;
        if (typeof session?.clearLocalSession !== 'function') throw new Error('This browser could not clear its local sign-in session.');
        await session.clearLocalSession();
      } catch (error) { clearError = error; }
      const message = clearError
        ? 'Your account was deleted, but this browser could not clear its local sign-in session. Close this page and clear the browser session before using this account again.'
        : 'Your account has been permanently deleted and this browser is signed out. Inquiry rows remain in Luxentia’s history, unlinked from your account, with your name and email cleared.';
      clearAccountView(message);
    } catch (error) {
      if (error.code === 'PROVIDER_DELETED_LOCAL_CLEANUP_FAILED' && error.providerDeleted === true) {
        deleteDialog.close();
        let clearError = null;
        try {
          const session = window.LuxentiaTravelerSession;
          if (typeof session?.clearLocalSession !== 'function') throw new Error('This browser could not clear its local sign-in session.');
          await session.clearLocalSession();
        } catch (sessionError) { clearError = sessionError; }
        const message = clearError
          ? 'Your identity-provider account was deleted, but Luxentia could not finish clearing your local account data and this browser could not clear its session. Some local account data may remain. Contact rayhanpatel9898@gmail.com.'
          : 'Your identity-provider account was deleted, but Luxentia could not finish clearing your local account data. This browser session has been cleared; some local account data may remain. Contact rayhanpatel9898@gmail.com.';
        clearAccountView(message);
      } else {
        deleteDialog.close();
        toastText(error.message || 'Your account could not be deleted. Your session and account data are still available.', 'error');
      }
    } finally {
      deleteConfirm.disabled = false;
      deleteCancel.disabled = false;
    }
  });
  loadAccount();
})();
