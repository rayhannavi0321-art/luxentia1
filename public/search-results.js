export const SEARCH_MOODS = Object.freeze({
  quiet: { moods: ['quiet', 'unhurried', 'restorative'], tags: ['quiet', 'slow travel', 'wellness'] },
  romantic: { moods: ['romantic'], tags: ['romantic'] },
  family: { moods: ['family'], tags: ['family'] },
  adventurous: { moods: ['adventurous'], tags: ['adventure', 'nature'] },
  foodie: { moods: ['foodie', 'indulgent'], tags: ['culinary', 'food', 'foodie'] },
  wellness: { moods: ['wellness', 'restorative'], tags: ['wellness', 'restorative'] },
});

const CACHE_KEY = 'luxentia-public-search-catalog-v1';
const CACHE_TTL_MS = 30_000;
const TYPE_LABELS = { stay: 'Stay', experience: 'Experience', dining: 'Dining', tour: 'Tour' };
const DESTINATION_ORDER = ['amalfi-coast', 'maldives', 'ubud'];
const TYPE_ORDER = ['stay', 'experience', 'dining', 'tour'];
const VALID_TYPES = new Set(Object.keys(TYPE_LABELS));
const VALID_SORTS = new Set(['editorial', 'title']);
const VALID_VIEWS = new Set(['list', 'map']);
const DEFAULT_MAP_CENTER = { lat: 15, lon: 64 };
const DEFAULT_MAP_ZOOM = 2;
const TILE_SIZE = 256;
const MAX_MERCATOR_LAT = 85.0511287798066;

function normalizeText(value) {
  return String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function destinationText(destination) {
  if (!destination || typeof destination !== 'object') return '';
  return normalizeText([destination.name, destination.slug?.replaceAll('-', ' '), destination.region, destination.country].filter(Boolean).join(' '));
}

function moodTokens(items) {
  return (Array.isArray(items) ? items : []).flatMap(item => {
    if (typeof item === 'string') return [normalizeText(item)];
    if (!item || typeof item !== 'object') return [];
    return [normalizeText(item.slug?.replaceAll('-', ' ')), normalizeText(item.label)].filter(Boolean);
  });
}

export function matchesSearchMood(listing, mood) {
  const rule = SEARCH_MOODS[mood];
  if (!rule) return true;
  const moods = moodTokens(listing?.moods);
  const tags = moodTokens(listing?.tags);
  const moodRules = rule.moods.map(normalizeText);
  const tagRules = rule.tags.map(normalizeText);
  return moods.some(value => moodRules.includes(value)) || tags.some(value => tagRules.some(tag => value === tag || value.includes(tag)));
}

export function filterListings(listings, filters = {}) {
  const destinationQuery = normalizeText(filters.destination);
  return (Array.isArray(listings) ? listings : []).filter(listing => {
    if (filters.type && listing?.type !== filters.type) return false;
    if (filters.mood && !matchesSearchMood(listing, filters.mood)) return false;
    if (destinationQuery) {
      const haystack = destinationText(listing?.destination);
      if (!haystack || !haystack.includes(destinationQuery)) return false;
    }
    return true;
  });
}

function destinationRank(listing) {
  const slug = listing?.destination?.slug || '';
  const rank = DESTINATION_ORDER.indexOf(slug);
  return rank < 0 ? DESTINATION_ORDER.length : rank;
}

function typeRank(listing) {
  const rank = TYPE_ORDER.indexOf(listing?.type);
  return rank < 0 ? TYPE_ORDER.length : rank;
}

export function sortListings(listings, sort = 'editorial') {
  const output = Array.isArray(listings) ? [...listings] : [];
  if (sort === 'title') return output.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' }));
  return output.sort((a, b) => destinationRank(a) - destinationRank(b)
    || typeRank(a) - typeRank(b)
    || String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' }));
}

export function tilePoint(latitude, longitude, zoom) {
  if (latitude === null || latitude === undefined || latitude === '' || longitude === null || longitude === undefined || longitude === '') return null;
  const rawLat = Number(latitude);
  const lon = Number(longitude);
  if (!Number.isFinite(rawLat) || rawLat < -90 || rawLat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180 || !Number.isInteger(zoom) || zoom < 0 || zoom > 20) return null;
  const lat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, rawLat));
  const worldSize = TILE_SIZE * (2 ** zoom);
  const sin = Math.sin(lat * Math.PI / 180);
  return {
    x: ((lon + 180) / 360) * worldSize,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * worldSize,
    worldSize,
  };
}

function getCachedCatalog() {
  try {
    const cache = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
    if (cache && Number.isFinite(cache.savedAt) && Date.now() - cache.savedAt < CACHE_TTL_MS && Array.isArray(cache.listings)) return cache.listings;
  } catch { /* Storage may be disabled; the public catalogue still loads from the API. */ }
  return null;
}

function storeCachedCatalog(listings) {
  try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), listings })); } catch { /* Ignore storage limits; results remain usable. */ }
}

async function fetchCatalog() {
  const cached = getCachedCatalog();
  if (cached) return cached;
  const response = await fetch('/api/directory/listings', { headers: { Accept: 'application/json' } });
  let result = {};
  try { result = await response.json(); } catch { /* The response is handled as a friendly load error below. */ }
  if (!response.ok) throw new Error(result.error || `Directory request failed (${response.status}).`);
  const listings = Array.isArray(result.listings) ? result.listings : [];
  storeCachedCatalog(listings);
  return listings;
}

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function listingImagePresentation(listing) {
  const media = Array.isArray(listing.media) ? listing.media[0] : null;
  const value = typeof media?.url === 'string' ? media.url.trim() : '';
  if (listing.isPlaceholder === true || media?.isPlaceholder === true || value === '/directory-placeholder.svg') {
    return {
      src: '/directory-placeholder.svg',
      alt: 'Sample illustration placeholder only; not a photograph of this listing.',
      caption: 'Sample illustration only · not a photograph.',
    };
  }
  if (value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')) {
    return { src: value, alt: 'Listing image preview.', caption: 'Directory image preview.' };
  }
  return {
    src: '/directory-placeholder.svg',
    alt: `Illustration placeholder only; not a photograph of ${listing.title || 'this listing'}.`,
    caption: 'Illustration placeholder only · not a listing photo.',
  };
}

function listingPath(listing) {
  const collection = listing.type === 'stay' ? 'stays' : 'experiences';
  return `/${collection}/${encodeURIComponent(listing.slug || '')}`;
}

export function buildListingIdeaPayload(listing) {
  if (!listing || listing.isPlaceholder === true) return null;
  const destination = typeof listing.destination?.name === 'string' ? listing.destination.name.trim() : '';
  const title = typeof listing.title === 'string' ? listing.title.trim() : '';
  if (!destination || !title) return null;
  return { destination, date: '', style: `Listing: ${title}`.slice(0, 60) };
}

function listingCard(listing) {
  const card = element('article', 'catalog-item search-card');
  const figure = element('figure', 'catalog-media');
  const image = element('img');
  const imagePresentation = listingImagePresentation(listing);
  image.src = imagePresentation.src;
  image.alt = imagePresentation.alt;
  image.loading = 'lazy';
  image.decoding = 'async';
  const imageCaption = element('figcaption', 'media-caption', imagePresentation.caption);
  if (imagePresentation.src !== '/directory-placeholder.svg') {
    image.addEventListener('error', () => {
      image.src = '/directory-placeholder.svg';
      image.alt = `Illustration placeholder only; not a photograph of ${listing.title || 'this listing'}.`;
      imageCaption.textContent = 'Illustration placeholder only · not a listing photo.';
    }, { once: true });
  }
  figure.append(image, imageCaption);
  card.append(figure);

  const copy = element('div', 'catalog-item-copy');
  const destination = listing.destination?.name || 'Destination not specified';
  copy.append(element('p', 'eyebrow', `${TYPE_LABELS[listing.type] || 'Place'} · ${destination}`));
  if (listing.isPlaceholder === true) {
    copy.append(element('span', 'sample-status', 'Fictional placeholder · not real or verified'));
  } else {
    const trustText = listing.isVerified === true ? 'Verified by Luxentia' : 'Not verified by Luxentia';
    copy.append(element('span', 'sample-status', trustText));
  }
  const titleLink = element('a', 'catalog-title-link');
  titleLink.href = listingPath(listing);
  titleLink.append(element('h2', '', listing.title || 'Untitled listing'));
  copy.append(titleLink);
  copy.append(element('p', 'catalog-summary', listing.summary || listing.description || 'Details will be added when supplied by a published listing.'));

  const tags = [...(Array.isArray(listing.moods) ? listing.moods : []), ...(Array.isArray(listing.tags) ? listing.tags : [])]
    .map(item => typeof item === 'string' ? item : item?.label)
    .filter(Boolean)
    .slice(0, 5);
  if (tags.length) {
    const list = element('ul', 'search-tags');
    for (const tag of tags) list.append(element('li', '', tag));
    copy.append(list);
  }
  const actions = element('div', 'search-card-actions');
  const detail = element('a', '', 'View details ↗');
  detail.href = listingPath(listing);
  const tripIdea = buildListingIdeaPayload(listing);
  if (tripIdea) {
    const save = element('button', 'search-save-button', 'Save trip idea');
    save.type = 'button';
    const saveStatus = element('p', 'search-save-status');
    saveStatus.setAttribute('role', 'status');
    saveStatus.setAttribute('aria-live', 'polite');
    save.addEventListener('click', async () => {
      const visitorId = window.LuxentiaNotebook?.getVisitorId?.() || '';
      const notebookSecret = window.LuxentiaNotebook?.getSecret?.() || '';
      if (!visitorId || !notebookSecret) {
        saveStatus.textContent = 'Browser storage is unavailable. Use the trip planner on the homepage instead.';
        return;
      }
      save.disabled = true;
      saveStatus.textContent = 'Saving this destination idea…';
      try {
        const response = await fetch('/api/plans', {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ visitorId, notebookSecret, ...tripIdea }),
        });
        let result = {};
        try { result = await response.json(); } catch {}
        if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
        window.LuxentiaAnalytics?.track('save', 'search');
        save.textContent = 'Saved as trip idea';
        saveStatus.textContent = `${listing.title} was saved as a browser trip idea for ${tripIdea.destination}. No availability, booking or payment was checked.`;
      } catch (error) {
        save.disabled = false;
        saveStatus.textContent = `Could not save this trip idea. ${error.message}`;
      }
    });
    actions.append(detail, save, saveStatus);
  } else {
    actions.append(detail);
  }
  copy.append(actions);
  card.append(copy);
  return card;
}

function destinationOptions(listings) {
  const found = new Map();
  for (const listing of listings) {
    const destination = listing?.destination;
    if (!destination?.name) continue;
    const key = destination.slug || normalizeText(destination.name);
    if (!found.has(key)) found.set(key, destination);
  }
  return [...found.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' }));
}

export function emptyStateMessage(listings, filters = {}) {
  const catalog = Array.isArray(listings) ? listings : [];
  if (!catalog.length) return 'Luxentia’s public directory has no published listings available right now.';
  const onlyPlaceholders = catalog.every(item => item?.isPlaceholder === true);
  if (!onlyPlaceholders) return 'Try another destination or mood, or clear a filter. This directory does not check date availability.';
  return filters.mood === 'family'
    ? 'No fictional sample listings are tagged for family travel. Try another mood or clear your filters; samples do not represent live inventory.'
    : 'Try another destination or mood, or clear a filter to see more. The current catalogue is fictional and does not represent live inventory.';
}

function buildEmptyState({ listings, filters, onClear }) {
  const hasCatalog = Array.isArray(listings) && listings.length > 0;
  const panel = element('div', 'search-empty');
  panel.append(element('h2', '', hasCatalog ? 'No matches just yet.' : 'There are no published listings yet.'));
  panel.append(element('p', '', emptyStateMessage(listings, filters)));
  if (hasCatalog) {
    const clear = element('button', 'button', 'Clear filters');
    clear.type = 'button';
    clear.addEventListener('click', onClear);
    panel.append(clear);
  }
  return panel;
}

function validCoord(value, min, max) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

function makeMapGroups(listings) {
  const groups = new Map();
  for (const listing of listings) {
    const destination = listing?.destination;
    const lat = validCoord(destination?.latitude, -90, 90);
    const lon = validCoord(destination?.longitude, -180, 180);
    if (lat === null || lon === null) continue;
    const key = destination.slug || `${lat.toFixed(3)}:${lon.toFixed(3)}`;
    if (!groups.has(key)) groups.set(key, { key, destination, lat, lon, count: 0 });
    groups.get(key).count += 1;
  }
  return [...groups.values()];
}

function mapPage() {
  const searchParams = new URLSearchParams(location.search);
  const rawType = searchParams.get('type') || '';
  const rawMood = searchParams.get('mood') || '';
  const rawSort = searchParams.get('sort') || 'editorial';
  const rawView = searchParams.get('view') || 'list';
  const dateCandidate = searchParams.get('date') || '';
  const state = {
    filters: {
      destination: searchParams.get('destination') || '',
      type: VALID_TYPES.has(rawType) ? rawType : '',
      mood: Object.hasOwn(SEARCH_MOODS, rawMood) ? rawMood : '',
      sort: VALID_SORTS.has(rawSort) ? rawSort : 'editorial',
      date: /^\d{4}-\d{2}-\d{2}$/.test(dateCandidate) ? dateCandidate : '',
    },
    view: VALID_VIEWS.has(rawView) ? rawView : 'list',
    allListings: [],
    visibleListings: [],
    mapCenter: { ...DEFAULT_MAP_CENTER },
    mapZoom: DEFAULT_MAP_ZOOM,
    drag: null,
    filterTimer: 0,
  };

  const form = document.getElementById('search-filters');
  const destinationInput = document.getElementById('filter-destination');
  const destinationList = document.getElementById('search-destinations');
  const typeSelect = document.getElementById('filter-type');
  const moodSelect = document.getElementById('filter-mood');
  const sortSelect = document.getElementById('filter-sort');
  const dateInput = document.getElementById('filter-date');
  const results = document.getElementById('search-results');
  const resultsStatus = document.getElementById('results-status');
  const dateNote = document.getElementById('date-note');
  const mapView = document.getElementById('map-view');
  const mapStage = document.getElementById('map-stage');
  const mapTiles = document.getElementById('map-tiles');
  const mapPins = document.getElementById('map-pins');
  const shareStatus = document.getElementById('share-status');
  const sampleNotice = document.getElementById('sample-notice');
  const sampleCopy = sampleNotice.querySelector('span');

  destinationInput.value = state.filters.destination;
  typeSelect.value = state.filters.type;
  moodSelect.value = state.filters.mood;
  sortSelect.value = state.filters.sort;
  dateInput.value = state.filters.date;

  function filtersFromControls() {
    const type = typeSelect.value;
    const mood = moodSelect.value;
    const sort = sortSelect.value;
    return {
      destination: destinationInput.value.trim(),
      type: VALID_TYPES.has(type) ? type : '',
      mood: Object.hasOwn(SEARCH_MOODS, mood) ? mood : '',
      sort: VALID_SORTS.has(sort) ? sort : 'editorial',
      date: /^\d{4}-\d{2}-\d{2}$/.test(dateInput.value) ? dateInput.value : '',
    };
  }

  function syncUrl() {
    const params = new URLSearchParams();
    if (state.filters.destination) params.set('destination', state.filters.destination);
    if (state.filters.date) params.set('date', state.filters.date);
    if (state.filters.type) params.set('type', state.filters.type);
    if (state.filters.mood) params.set('mood', state.filters.mood);
    params.set('sort', state.filters.sort || 'editorial');
    if (state.view === 'map') params.set('view', 'map');
    const query = params.toString();
    history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}`);
  }

  function selectedDestination(listings) {
    const query = state.filters.destination;
    if (!query) return null;
    const normalized = normalizeText(query);
    return listings.find(item => destinationText(item?.destination).includes(normalized))?.destination || null;
  }

  function recenterMap(listings) {
    const destination = selectedDestination(listings);
    const lat = validCoord(destination?.latitude, -90, 90);
    const lon = validCoord(destination?.longitude, -180, 180);
    if (lat !== null && lon !== null) {
      state.mapCenter = { lat, lon };
      state.mapZoom = 6;
    } else {
      state.mapCenter = { ...DEFAULT_MAP_CENTER };
      state.mapZoom = DEFAULT_MAP_ZOOM;
    }
  }

  function setDateNote() {
    if (!state.filters.date) {
      dateNote.hidden = true;
      dateNote.textContent = '';
      return;
    }
    const parsed = new Date(`${state.filters.date}T12:00:00`);
    const label = Number.isNaN(parsed.valueOf()) ? state.filters.date : new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(parsed);
    dateNote.hidden = false;
    dateNote.textContent = `Planning date: ${label}. This is saved in the shareable search only; Luxentia does not check availability.`;
  }

  function updateNotice() {
    const placeholderCount = state.allListings.filter(item => item?.isPlaceholder === true).length;
    if (state.allListings.length && placeholderCount === state.allListings.length) {
      sampleNotice.hidden = false;
      sampleCopy.textContent = `All ${state.allListings.length} current listings are fictional placeholders—not real places, offers, businesses or verified hosts. No booking or availability is offered here.`;
    } else if (placeholderCount) {
      sampleNotice.hidden = false;
      sampleCopy.textContent = `${placeholderCount} sample listings are fictional and not verified; each is clearly marked. Other listings display their own verification status. No booking or availability is offered here.`;
    } else {
      sampleNotice.hidden = true;
    }
  }

  function drawResults() {
    const filtered = filterListings(state.allListings, state.filters);
    const ordered = sortListings(filtered, state.filters.sort);
    state.visibleListings = ordered;
    results.replaceChildren();
    if (!ordered.length) {
      results.append(buildEmptyState({
        listings: state.allListings,
        filters: state.filters,
        onClear: clearFilters,
      }));
    } else {
      ordered.forEach(listing => results.append(listingCard(listing)));
    }
    const placeholders = ordered.filter(item => item?.isPlaceholder === true).length;
    resultsStatus.textContent = ordered.length
      ? `${ordered.length} result${ordered.length === 1 ? '' : 's'}${placeholders ? ` · ${placeholders} fictional sample${placeholders === 1 ? '' : 's'}` : ''} · ${state.filters.sort === 'title' ? 'Name A–Z' : 'Destination & type order'}`
      : 'No results for these filters';
    results.removeAttribute('aria-busy');
    setDateNote();
    updateNotice();
    if (state.view === 'map') drawMap(ordered);
  }

  function updateFilters({ recenter = true } = {}) {
    state.filters = filtersFromControls();
    syncUrl();
    if (recenter) recenterMap(filterListings(state.allListings, state.filters));
    drawResults();
  }

  function clearFilters() {
    destinationInput.value = '';
    typeSelect.value = '';
    moodSelect.value = '';
    sortSelect.value = 'editorial';
    dateInput.value = '';
    state.view = 'list';
    setViewButtons();
    updateFilters();
  }

  function setViewButtons() {
    for (const button of document.querySelectorAll('[data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
    mapView.hidden = state.view !== 'map';
    results.hidden = state.view === 'map';
  }

  function setView(view) {
    if (!VALID_VIEWS.has(view)) return;
    state.view = view;
    setViewButtons();
    syncUrl();
    if (view === 'map') requestAnimationFrame(() => drawMap(state.visibleListings));
  }

  function addDestinationSuggestions(listings) {
    const destinations = destinationOptions(listings);
    destinationList.replaceChildren(...destinations.map(destination => {
      const option = element('option');
      option.value = destination.name;
      option.label = [destination.region, destination.country].filter(Boolean).join(' · ');
      return option;
    }));
  }

  function positionPins(groups, left, top, width, height) {
    mapPins.replaceChildren();
    for (const group of groups) {
      const point = tilePoint(group.lat, group.lon, state.mapZoom);
      if (!point) continue;
      const x = point.x - left;
      const y = point.y - top;
      if (x < -40 || x > width + 40 || y < -40 || y > height + 40) continue;
      const pin = element('button', 'map-pin');
      pin.type = 'button';
      const label = group.destination.name || 'Approximate destination';
      pin.setAttribute('aria-label', `${label}: approximate destination marker for ${group.count} result${group.count === 1 ? '' : 's'}, not a property or venue pin`);
      pin.title = `${label} · approximate destination area only`;
      pin.style.left = `${x}px`;
      pin.style.top = `${y}px`;
      const count = element('span', '', group.count > 99 ? '99+' : group.count);
      pin.append(count);
      pin.addEventListener('click', () => {
        destinationInput.value = label;
        updateFilters({ recenter: true });
      });
      mapPins.append(pin);
    }
  }

  function drawMap(listings) {
    if (state.view !== 'map') return;
    const width = mapStage.clientWidth;
    const height = mapStage.clientHeight;
    if (!width || !height) return;
    mapTiles.replaceChildren();
    mapPins.replaceChildren();
    const groups = makeMapGroups(listings);
    mapStage.querySelector('.map-empty')?.remove();
    if (!groups.length) {
      mapStage.append(element('p', 'map-empty', 'No approximate destination pins are available for this search.'));
      return;
    }
    const template = mapStage.dataset.tileTemplate || '';
    let tileOrigin = '';
    try { tileOrigin = new URL(template.replace('{z}', '2').replace('{x}', '1').replace('{y}', '1')).origin; } catch { return; }
    if (tileOrigin !== 'https://tile.openstreetmap.org') return;

    const zoom = state.mapZoom;
    const center = tilePoint(state.mapCenter.lat, state.mapCenter.lon, zoom);
    if (!center) return;
    const left = center.x - width / 2;
    const top = center.y - height / 2;
    const worldSize = center.worldSize;
    const firstX = Math.floor(left / TILE_SIZE);
    const lastX = Math.ceil((left + width) / TILE_SIZE) - 1;
    const firstY = Math.floor(top / TILE_SIZE);
    const lastY = Math.ceil((top + height) / TILE_SIZE) - 1;
    const tileCount = 2 ** zoom;

    // Only request tiles intersecting the visible map viewport. No prefetch or offline tile cache is used.
    for (let y = firstY; y <= lastY; y += 1) {
      if (y < 0 || y >= tileCount) continue;
      for (let rawX = firstX; rawX <= lastX; rawX += 1) {
        const x = ((rawX % tileCount) + tileCount) % tileCount;
        const image = element('img', 'map-tile');
        image.alt = '';
        image.setAttribute('aria-hidden', 'true');
        image.decoding = 'async';
        image.loading = 'eager';
        image.referrerPolicy = 'strict-origin-when-cross-origin';
        image.draggable = false;
        image.src = template.replace('{z}', String(zoom)).replace('{x}', String(x)).replace('{y}', String(y));
        image.style.left = `${rawX * TILE_SIZE - left}px`;
        image.style.top = `${y * TILE_SIZE - top}px`;
        mapTiles.append(image);
      }
    }
    positionPins(groups, left, top, width, height);
  }

  function setZoom(nextZoom) {
    state.mapZoom = Math.max(2, Math.min(16, nextZoom));
    drawMap(state.visibleListings);
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    window.LuxentiaAnalytics?.track('search', 'search');
    updateFilters();
  });
  destinationInput.addEventListener('input', () => {
    window.clearTimeout(state.filterTimer);
    state.filterTimer = window.setTimeout(() => updateFilters(), 90);
  });
  for (const control of [typeSelect, moodSelect, sortSelect, dateInput]) control.addEventListener('change', () => updateFilters());
  document.getElementById('clear-filters').addEventListener('click', clearFilters);
  for (const button of document.querySelectorAll('[data-view]')) button.addEventListener('click', () => setView(button.dataset.view));
  document.getElementById('zoom-in').addEventListener('click', () => setZoom(state.mapZoom + 1));
  document.getElementById('zoom-out').addEventListener('click', () => setZoom(state.mapZoom - 1));
  document.getElementById('copy-search-link').addEventListener('click', async () => {
    const link = location.href;
    try {
      await navigator.clipboard.writeText(link);
      shareStatus.textContent = 'Search link copied. It includes the current filters and view.';
    } catch {
      const helper = element('textarea');
      helper.value = link;
      helper.setAttribute('readonly', '');
      helper.style.position = 'fixed';
      helper.style.left = '-10000px';
      document.body.append(helper);
      helper.select();
      const copied = document.execCommand('copy');
      helper.remove();
      shareStatus.textContent = copied ? 'Search link copied. It includes the current filters and view.' : 'Copy the current address from your browser to share these filters.';
    }
  });

  mapStage.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button, a')) return;
    state.drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0, center: { ...state.mapCenter } };
    mapStage.setPointerCapture(event.pointerId);
    mapStage.classList.add('is-dragging');
  });
  mapStage.addEventListener('pointermove', event => {
    if (!state.drag || state.drag.pointerId !== event.pointerId) return;
    state.drag.dx = event.clientX - state.drag.x;
    state.drag.dy = event.clientY - state.drag.y;
    const transform = `translate(${state.drag.dx}px, ${state.drag.dy}px)`;
    mapTiles.style.transform = transform;
    mapPins.style.transform = transform;
  });
  function finishDrag(event) {
    if (!state.drag || state.drag.pointerId !== event.pointerId) return;
    const drag = state.drag;
    state.drag = null;
    mapStage.classList.remove('is-dragging');
    mapTiles.style.transform = '';
    mapPins.style.transform = '';
    if (Math.abs(drag.dx) < 3 && Math.abs(drag.dy) < 3) return;
    const center = tilePoint(drag.center.lat, drag.center.lon, state.mapZoom);
    if (!center) return;
    const nextX = ((center.x - drag.dx) % center.worldSize + center.worldSize) % center.worldSize;
    const nextY = Math.max(0, Math.min(center.worldSize, center.y - drag.dy));
    const n = Math.PI - 2 * Math.PI * nextY / center.worldSize;
    state.mapCenter = {
      lon: nextX / center.worldSize * 360 - 180,
      lat: 180 / Math.PI * Math.atan(Math.sinh(n)),
    };
    drawMap(state.visibleListings);
  }
  mapStage.addEventListener('pointerup', finishDrag);
  mapStage.addEventListener('pointercancel', finishDrag);
  mapStage.addEventListener('keydown', event => {
    if (event.target !== mapStage) return;
    const offsets = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] };
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    const point = tilePoint(state.mapCenter.lat, state.mapCenter.lon, state.mapZoom);
    if (!point) return;
    const x = ((point.x + offset[0]) % point.worldSize + point.worldSize) % point.worldSize;
    const y = Math.max(0, Math.min(point.worldSize, point.y + offset[1]));
    const n = Math.PI - 2 * Math.PI * y / point.worldSize;
    state.mapCenter = { lon: x / point.worldSize * 360 - 180, lat: 180 / Math.PI * Math.atan(Math.sinh(n)) };
    drawMap(state.visibleListings);
  });
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (state.view === 'map') drawMap(state.visibleListings); }).observe(mapStage);

  function showError(error) {
    results.replaceChildren();
    const panel = element('div', 'search-empty');
    panel.append(element('h2', '', 'The directory could not load.'));
    panel.append(element('p', '', `Please try again. ${error?.message || 'The catalogue is temporarily unavailable.'}`));
    const retry = element('button', 'button', 'Try again');
    retry.type = 'button';
    retry.addEventListener('click', () => loadCatalog(true), { once: true });
    panel.append(retry);
    results.append(panel);
    resultsStatus.textContent = 'Search is temporarily unavailable';
    results.removeAttribute('aria-busy');
  }

  async function loadCatalog(force = false) {
    results.setAttribute('aria-busy', 'true');
    resultsStatus.setAttribute('aria-busy', 'true');
    resultsStatus.textContent = 'Loading the directory…';
    try {
      if (force) {
        try { sessionStorage.removeItem(CACHE_KEY); } catch { /* The fresh network request still proceeds. */ }
      }
      state.allListings = await fetchCatalog();
      addDestinationSuggestions(state.allListings);
      recenterMap(filterListings(state.allListings, state.filters));
      drawResults();
    } catch (error) {
      showError(error);
    } finally {
      resultsStatus.removeAttribute('aria-busy');
    }
  }

  setViewButtons();
  syncUrl();
  loadCatalog();
}

if (typeof document !== 'undefined' && document.getElementById('search-filters')) mapPage();
