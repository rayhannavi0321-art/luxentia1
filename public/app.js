const API = '/api';
const toast = document.getElementById('toast');
let toastTimer;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 5000);
}

const visitorId = window.LuxentiaNotebook?.getVisitorId?.() || '';
const notebookSecret = window.LuxentiaNotebook?.getSecret?.() || '';

async function api(path, options = {}) {
  let accessToken = '';
  try { accessToken = await window.LuxentiaTravelerSession?.getAccessToken?.() || ''; } catch {}
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}), ...options.headers },
  });
  let result;
  try { result = await response.json(); } catch { result = {}; }
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
  return result;
}

// Mobile navigation
const menuButton = document.querySelector('.menu-toggle');
const nav = document.getElementById('site-nav');
menuButton.addEventListener('click', () => {
  const open = nav.classList.toggle('open');
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  menuButton.textContent = open ? '×' : '☰';
});
nav.querySelectorAll('a').forEach(link => link.addEventListener('click', () => {
  nav.classList.remove('open');
  menuButton.setAttribute('aria-expanded', 'false');
  menuButton.setAttribute('aria-label', 'Open navigation');
  menuButton.textContent = '☰';
}));

// Populate destinations from the Worker-backed catalogue; free text is still accepted.
const destinationInput = document.getElementById('quick-destination');
const destinationOptions = document.getElementById('destination-options');
let suggestionTimer;
destinationInput.addEventListener('input', () => {
  clearTimeout(suggestionTimer);
  const query = destinationInput.value.trim();
  suggestionTimer = setTimeout(async () => {
    try {
      const { destinations } = await api(`/destinations?q=${encodeURIComponent(query)}`);
      destinationOptions.replaceChildren(...destinations.map(item => {
        const option = document.createElement('option');
        option.value = item.name;
        return option;
      }));
    } catch { /* The form remains usable when suggestions are unavailable. */ }
  }, 140);
});
api('/destinations').then(({ destinations }) => {
  destinationOptions.replaceChildren(...destinations.map(item => {
    const option = document.createElement('option');
    option.value = item.name;
    return option;
  }));
}).catch(() => {});

const planner = document.getElementById('quick-planner');
const plannerButton = planner.querySelector('button[type="submit"]');
planner.addEventListener('submit', async event => {
  event.preventDefault();
  if (!planner.reportValidity()) return;
  const destination = destinationInput.value.trim();
  const date = document.getElementById('quick-date').value;
  const style = document.getElementById('quick-style').value;
  planner.classList.add('is-loading');
  plannerButton.textContent = 'Saving your trip…';
  try {
    const accessToken = await window.LuxentiaTravelerSession?.getAccessToken?.().catch(() => '') || '';
    if (accessToken) {
      await api('/account/trips', { method: 'POST', body: JSON.stringify({ name: destination, destination, travelDate: date, style }) });
    } else {
      await api('/plans', { method: 'POST', body: JSON.stringify({ visitorId, notebookSecret, destination, date, style }) });
    }
    window.LuxentiaAnalytics?.track('save', 'home');
    await refreshTrips();
    showToast(`${destination} is saved in My trip${accessToken ? ' and synced to your account' : ' in this browser'}.`);
    document.getElementById('trip-dialog').showModal();
  } catch (error) {
    showToast(`We couldn’t save that trip just now. ${error.message}`);
  } finally {
    planner.classList.remove('is-loading');
    plannerButton.innerHTML = 'Save this trip <span class="arrow">→</span>';
  }
});

// The card links open destination guides; the separate arrow button starts a trip draft.
document.querySelectorAll('.destination-plan').forEach(button => {
  const choose = () => {
    const card = button.closest('.destination-card');
    if (!card) return;
    destinationInput.value = card.dataset.destination;
    document.getElementById('quick-planner').scrollIntoView({ behavior: 'smooth', block: 'center' });
    destinationInput.focus({ preventScroll: true });
    showToast(`${card.dataset.destination} added to your trip planner. Choose a date or style, then save it.`);
  };
  button.addEventListener('click', choose);
});

const dialog = document.getElementById('trip-dialog');
const tripList = document.getElementById('trip-list');
const tripCount = document.getElementById('trip-count');
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
function tripMeta(trip) {
  const parts = [];
  if (trip.travel_date) {
    const date = new Date(`${trip.travel_date}T12:00:00`);
    parts.push(Number.isNaN(date.valueOf()) ? trip.travel_date : dateFmt.format(date));
  }
  if (trip.style) parts.push(trip.style);
  return parts.length ? parts.join(' · ') : 'A lovely idea, whenever you’re ready';
}

async function refreshTrips() {
  const accessToken = await window.LuxentiaTravelerSession?.getAccessToken?.().catch(() => '') || '';
  const { plans = [], trips = [] } = accessToken
    ? await api('/account/trips')
    : await api('/plans', { headers: {
      'X-Luxentia-Notebook-ID': visitorId,
      'X-Luxentia-Notebook-Key': notebookSecret,
    } });
  const savedTrips = accessToken ? trips : plans;
  tripCount.textContent = String(savedTrips.length);
  tripList.replaceChildren();
  if (!savedTrips.length) {
    const empty = document.createElement('p');
    empty.className = 'trip-empty';
    empty.textContent = 'Your notebook is waiting for its first somewhere. Choose a destination above and save it here.';
    tripList.append(empty);
    return savedTrips;
  }
  for (const trip of savedTrips) {
    const item = document.createElement('article');
    item.className = 'trip-item';
    const text = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = trip.destination;
    const meta = document.createElement('p');
    meta.textContent = tripMeta(trip);
    text.append(name, meta);
    const actions = document.createElement('div');
    actions.className = 'trip-item-actions';
    const share = document.createElement('button');
    share.type = 'button';
    share.textContent = 'Ask about this';
    share.addEventListener('click', () => {
      document.getElementById('journey-place').value = trip.destination;
      document.getElementById('journey-time').value = trip.travel_date ? 'In the next 3 months' : '';
      const extra = [trip.style ? `Travel style: ${trip.style}.` : '', trip.travel_date ? `Ideal date: ${trip.travel_date}.` : ''].filter(Boolean).join(' ');
      if (extra) document.getElementById('journey-notes').value = extra;
      dialog.close();
      document.getElementById('concierge').scrollIntoView({ behavior: 'smooth' });
      document.getElementById('guest-name').focus({ preventScroll: true });
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      try {
        await api(accessToken ? `/account/trips/${encodeURIComponent(trip.id)}` : `/plans/${encodeURIComponent(trip.id)}`, {
          method: 'DELETE', body: JSON.stringify(accessToken ? {} : { visitorId, notebookSecret }),
        });
        await refreshTrips();
        showToast('That trip has been removed from your notebook.');
      } catch (error) {
        remove.disabled = false;
        showToast(`We couldn’t remove that trip. ${error.message}`);
      }
    });
    actions.append(share, remove);
    item.append(text, actions);
    tripList.append(item);
  }
  return savedTrips;
}

document.getElementById('trip-open').addEventListener('click', async () => {
  dialog.showModal();
  tripList.replaceChildren(Object.assign(document.createElement('p'), { className: 'trip-empty', textContent: 'Loading your saved trips…' }));
  try { await refreshTrips(); }
  catch (error) { tripList.replaceChildren(Object.assign(document.createElement('p'), { className: 'trip-empty', textContent: `Could not load saved trips. ${error.message}` })); }
});
document.getElementById('trip-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
document.getElementById('trip-inquiry-link').addEventListener('click', () => dialog.close());
refreshTrips().catch(() => { tripCount.textContent = '–'; });
window.addEventListener('luxentia:traveler-migration', event => {
  refreshTrips().catch(() => {});
  const migrated = Number(event.detail?.migrated || 0);
  if (migrated) showToast(`${migrated} saved ${migrated === 1 ? 'trip' : 'trips'} synced to your account.`);
  if (event.detail?.error) showToast(event.detail.error);
});

// Submit the contact request to the Worker. Contact details are not cached in the browser.
const inquiryForm = document.getElementById('journey-form');
const inquiryButton = inquiryForm.querySelector('button[type="submit"]');
let inquirySubmissionKey = crypto.randomUUID();
inquiryForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!inquiryForm.reportValidity()) return;
  const values = new FormData(inquiryForm);
  const payload = Object.fromEntries(values.entries());
  payload.consent = inquiryForm.elements.namedItem('consent').checked;
  payload.submissionKey = inquirySubmissionKey;
  inquiryForm.classList.add('is-loading');
  inquiryButton.disabled = true;
  inquiryButton.textContent = 'Sending your note…';
  try {
    const result = await api('/inquiries', { method: 'POST', body: JSON.stringify(payload) });
    window.LuxentiaAnalytics?.track('inquiry', 'home');
    const confirmation = result.message || 'Thank you. Your enquiry has been recorded.';
    const emailNote = result.emailConfirmation === 'sent' ? ' Receipt email sent.' : ' No receipt email was sent in this local build.';
    showToast(`${confirmation}${result.reference ? ` Reference: ${result.reference}.` : ''}${emailNote}`);
    inquiryForm.reset();
    inquirySubmissionKey = crypto.randomUUID();
  } catch (error) {
    showToast(`Your note wasn’t sent. Please try again. ${error.message}`);
  } finally {
    inquiryForm.classList.remove('is-loading');
    inquiryButton.disabled = false;
    inquiryButton.innerHTML = 'Start a conversation <span class="arrow">→</span>';
  }
});


// Public partner discovery is populated only by approved profiles from the Worker.
const partnerSection = document.getElementById('partner-listings');
const partnerGrid = document.getElementById('partner-listing-grid');
if (partnerSection && partnerGrid) {
  const categoryLabels = { real_estate: 'Real estate', tourism_company: 'Tourism company', small_business: 'Small business' };
  const specialtyLabels = { agency: 'Agency / brokerage', property_manager: 'Property management', developer: 'Developer', owner_operator: 'Owner / operator', tour_operator: 'Tour operator', local_guide: 'Local guide', destination_management: 'Destination management', adventure_operator: 'Adventure operator', transport: 'Transport', travel_planner: 'Travel planner', dining: 'Dining', wellness: 'Wellness', artisan_retail: 'Artisan / retail', food_producer: 'Food producer', cultural_venue: 'Cultural venue', local_service: 'Local service', other: 'Specialist business' };
  const listingLabels = { stay: 'Stay / holiday rental', home: 'Home', villa: 'Villa / resort', project: 'Development / project', land: 'Land', guided_tour: 'Guided tour', culture: 'Culture & heritage', food_drink: 'Food & drink', nature_adventure: 'Nature / adventure', wellness: 'Wellness', transport: 'Transport', craft_retail: 'Craft / retail', workshop_class: 'Workshop / class', cultural_experience: 'Cultural experience', local_service: 'Local service', other: 'Other listing' };
  api('/partners').then(({ profiles }) => {
    if (!Array.isArray(profiles) || profiles.length === 0) return;
    for (const profile of profiles) {
      const card = document.createElement('article');
      card.className = 'partner-card';
      card.id = `partner-${profile.id}`;
      const eyebrow = document.createElement('p');
      eyebrow.className = 'eyebrow';
      eyebrow.textContent = 'Approved partner profile';
      const title = document.createElement('h3');
      title.textContent = profile.business_name;
      const meta = document.createElement('p');
      meta.className = 'partner-card-meta';
      meta.textContent = [categoryLabels[profile.business_category] || 'Travel business', specialtyLabels[profile.business_specialty] || '', profile.destination].filter(Boolean).join(' · ');
      const description = document.createElement('p');
      description.textContent = profile.business_description;
      card.append(eyebrow, title, meta, description);
      if (profile.listing_title) {
        const offer = document.createElement('div');
        offer.className = 'partner-offer';
        const offerTitle = document.createElement('strong');
        offerTitle.textContent = profile.listing_title;
        const offerMeta = document.createElement('p');
        offerMeta.className = 'partner-card-meta';
        offerMeta.textContent = [listingLabels[profile.listing_subcategory] || '', profile.listing_destination].filter(Boolean).join(' · ');
        const offerDetail = document.createElement('p');
        offerDetail.textContent = profile.listing_detail || '';
        const offerText = document.createElement('p');
        offerText.textContent = profile.listing_description || '';
        offer.append(offerTitle, offerMeta, offerDetail, offerText);
        card.append(offer);
        const inquiryLink = document.createElement('a');
        inquiryLink.className = 'partner-site';
        inquiryLink.href = `/directory?listing=${encodeURIComponent(profile.id)}#listing-${encodeURIComponent(profile.id)}`;
        inquiryLink.textContent = 'Ask this business ↗';
        card.append(inquiryLink);
      }
      if (profile.website) {
        try {
          const website = new URL(profile.website);
          if (['http:', 'https:'].includes(website.protocol)) {
            const link = document.createElement('a');
            link.className = 'partner-site';
            link.href = website.href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = 'Visit business website ↗';
            card.append(link);
          }
        } catch { /* Invalid links are omitted rather than rendered. */ }
      }
      const claim = document.createElement('a');
      claim.className = 'partner-site';
      claim.href = `/partners?claim=${encodeURIComponent(profile.id)}`;
      claim.textContent = 'Request to claim this profile ↗';
      card.append(claim);
      partnerGrid.append(card);
    }
    partnerSection.hidden = false;
  }).catch(() => { /* The editorial homepage remains usable if the directory is unavailable. */ });
}
