const DIRECTORY_API = '/api/directory';
const PLACEHOLDER_IMAGE = '/directory-placeholder.svg';
const TYPE_LABELS = { stay: 'Stay', experience: 'Experience', dining: 'Dining', tour: 'Tour' };
const COLLECTION_TYPES = { stays: ['stay'], experiences: ['experience', 'dining', 'tour'], dining: ['dining'], tours: ['tour'] };
const COLLECTION_EMPTY_MESSAGES = { stays: 'No published stays are available yet.', experiences: 'No published experiences are available yet.', dining: 'No published dining listings are available yet.', tours: 'No published tour listings are available yet.' };
const $ = (selector, root = document) => root.querySelector(selector);

function node(tag, className = '', value = '') {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (value !== undefined && value !== null) item.textContent = String(value);
  return item;
}
function validHttpUrl(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url;
  } catch { return null; }
}
function coordinates(latitude, longitude) {
  if (latitude === null || latitude === undefined || latitude === '' || longitude === null || longitude === undefined || longitude === '') return null;
  const lat = Number(latitude); const lon = Number(longitude);
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 ? { lat, lon } : null;
}
function localImageUrl(value) {
  const url = validHttpUrl(new URL(value || PLACEHOLDER_IMAGE, location.origin).href);
  return url && url.origin === location.origin ? url.href : null;
}
const LISTING_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
function safeContentUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try { return validHttpUrl(new URL(value, location.origin).href); } catch { return null; }
}
function ratingValue(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 1 && number <= 5 ? number : null;
}
function reviewSummaryLabel(summary) {
  if (summary === null) return 'Not yet reviewed';
  if (!summary || typeof summary !== 'object') return 'Review summary unavailable';
  const countNumber = summary.count === null || summary.count === undefined || summary.count === '' ? null : Number(summary.count);
  const count = countNumber !== null && Number.isInteger(countNumber) && countNumber >= 0 ? countNumber : null;
  if (count === 0) return 'Not yet reviewed';
  const average = ratingValue(summary.average);
  const parts = [];
  if (average !== null) parts.push(`${average.toFixed(1)} average`);
  if (count !== null && count > 0) parts.push(`${count} ${count === 1 ? 'review' : 'reviews'}`);
  return parts.length ? parts.join(' · ') : 'Review summary unavailable';
}
function renderReviewCard(review) {
  if (!review || typeof review !== 'object') review = {};
  const card = node('article', 'review-card');
  const heading = node('div', 'review-card-heading');
  heading.append(node('strong', 'verified-review-label', 'Verified stay'));
  if (typeof review.verificationMethod === 'string' && review.verificationMethod.trim()) {
    heading.append(node('span', 'verification-method', `Verification method: ${review.verificationMethod.trim()}`));
  }
  card.append(heading);
  if (typeof review.verifiedAt === 'string' && Number.isFinite(new Date(review.verifiedAt).valueOf())) {
    card.append(node('p', 'review-verified-date', `Verified ${new Date(review.verifiedAt).toLocaleDateString()}`));
  }
  const ratings = [
    ['Overall', review.rating], ['Service', review.serviceRating], ['Setting', review.settingRating],
    ['Value', review.valueRating], ['Atmosphere', review.atmosphereRating],
  ].filter(([, value]) => ratingValue(value) !== null);
  if (ratings.length) {
    const ratingList = node('ul', 'review-ratings');
    ratings.forEach(([label, value]) => ratingList.append(node('li', '', `${label}: ${ratingValue(value)}/5`)));
    card.append(ratingList);
  }
  if (typeof review.body === 'string' && review.body.trim()) card.append(node('p', 'review-body', review.body.trim()));
  const details = [];
  if (typeof review.travelMonth === 'string' && review.travelMonth.trim()) details.push(review.travelMonth.trim());
  if (typeof review.tripType === 'string' && review.tripType.trim()) details.push(review.tripType.trim());
  if (details.length) card.append(node('p', 'review-details', details.join(' · ')));
  const photos = Array.isArray(review.photos) ? review.photos : [];
  const photoList = node('div', 'review-photos');
  for (const photo of photos) {
    const url = safeContentUrl(photo?.url);
    if (!url) continue;
    const image = node('img');
    image.src = url.href;
    image.alt = typeof photo?.altText === 'string' && photo.altText.trim() ? photo.altText.trim() : 'Guest review photo';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    photoList.append(image);
  }
  if (photoList.childElementCount) card.append(photoList);
  if (review.reply && typeof review.reply.body === 'string' && review.reply.body.trim()) {
    const reply = node('div', 'review-reply');
    reply.append(node('strong', '', 'Host response'));
    reply.append(node('p', '', review.reply.body.trim()));
    if (typeof review.reply.createdAt === 'string' && Number.isFinite(new Date(review.reply.createdAt).valueOf())) {
      reply.append(node('time', '', new Date(review.reply.createdAt).toLocaleDateString()));
    }
    card.append(reply);
  }
  return card;
}
async function loadListingReviews(listing) {
  const panel = $('#listing-reviews');
  const summary = $('#reviews-summary');
  const list = $('#review-list');
  if (!panel || listing.isPlaceholder === true) return;
  panel.hidden = false;
  summary.textContent = reviewSummaryLabel(listing.reviewSummary);
  list.replaceChildren();
  const listingId = typeof listing.id === 'string' && LISTING_ID_PATTERN.test(listing.id) ? listing.id : '';
  if (!listingId) return;
  list.append(node('p', 'catalog-note', 'Loading reviews…'));
  try {
    const query = new URLSearchParams({ listingId });
    const response = await fetch(`/api/reviews?${query.toString()}`, { headers: { Accept: 'application/json' } });
    let data = {};
    try { data = await response.json(); } catch {}
    if (!response.ok) throw new Error('Reviews could not be loaded.');
    summary.textContent = reviewSummaryLabel(data.summary === undefined ? listing.reviewSummary : data.summary);
    list.replaceChildren();
    const reviews = Array.isArray(data.reviews) ? data.reviews : [];
    if (reviews.length) reviews.forEach(review => list.append(renderReviewCard(review)));
    else if (data.summary === null || (data.summary?.count !== null && data.summary?.count !== undefined && Number(data.summary.count) === 0)) {
      // The exact summary above is the complete empty state; no review-card placeholders are shown.
    } else if (Number(data.summary?.count) > 0) {
      list.append(node('p', 'catalog-note', 'Review details are not available right now.'));
    }
  } catch {
    list.replaceChildren();
    list.append(node('p', 'catalog-note', 'Review details are temporarily unavailable.'));
  }
}
async function getJson(path) {
  const response = await fetch(`${DIRECTORY_API}${path}`, { headers: { Accept: 'application/json' } });
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) throw new Error(data.error || `Directory request failed (${response.status}).`);
  return data;
}
function setMeta(selector, attr, value) {
  let meta = $(selector);
  if (!meta) {
    meta = node('meta');
    meta.setAttribute(attr, selector.includes('property=') ? selector.match(/property="([^"]+)/)?.[1] : selector.match(/name="([^"]+)/)?.[1]);
    document.head.append(meta);
  }
  meta.content = value;
}
function setSeo({ title, description, canonical, image = PLACEHOLDER_IMAGE, noIndex = false, schema = null }) {
  document.title = title;
  setMeta('meta[name="description"]', 'name', description);
  setMeta('meta[property="og:type"]', 'property', 'website');
  setMeta('meta[property="og:title"]', 'property', title);
  setMeta('meta[property="og:description"]', 'property', description);
  setMeta('meta[property="og:url"]', 'property', canonical);
  setMeta('meta[property="og:image"]', 'property', new URL(image, location.origin).href);
  let canonicalLink = $('link[rel="canonical"]');
  if (!canonicalLink) { canonicalLink = node('link'); canonicalLink.rel = 'canonical'; document.head.append(canonicalLink); }
  canonicalLink.href = canonical;
  let robots = $('meta[name="robots"]');
  if (noIndex) {
    if (!robots) { robots = node('meta'); robots.name = 'robots'; document.head.append(robots); }
    robots.content = 'noindex, follow';
  } else if (robots) robots.remove();
  const schemaNode = $('script[data-schema]');
  if (schemaNode) {
    if (schema) schemaNode.textContent = JSON.stringify({ '@context': 'https://schema.org', ...schema });
    else schemaNode.remove();
  }
}
function pageError(container, message, retry) {
  container.replaceChildren();
  const note = node('p', 'catalog-note', message);
  container.append(note);
  if (retry) {
    const button = node('button', 'button secondary', 'Try again');
    button.type = 'button';
    button.addEventListener('click', retry, { once: true });
    container.append(button);
  }
}
function mediaFigure(media, compact = false) {
  const figure = node('figure', compact ? 'catalog-media catalog-media-compact' : 'detail-media');
  const isPlaceholder = media?.isPlaceholder === true;
  const requestedUrl = media?.url ? localImageUrl(media.url) : null;
  const fallbackSrc = new URL(PLACEHOLDER_IMAGE, location.origin).href;
  const src = isPlaceholder || !requestedUrl ? fallbackSrc : requestedUrl;
  const img = node('img');
  const caption = node('figcaption', 'media-caption');
  img.src = src;
  img.alt = isPlaceholder
    ? (media?.altText || 'Illustration placeholder, not a photograph of this listing.')
    : (!requestedUrl ? 'Local illustration placeholder; external image preview is unavailable.' : (media?.altText || 'Directory listing image.'));
  img.loading = 'lazy';
  img.addEventListener('error', () => {
    if (img.src !== fallbackSrc) {
      img.src = fallbackSrc;
      img.alt = 'Local illustration placeholder; image preview is unavailable.';
      caption.replaceChildren(node('span', 'placeholder-label', 'Illustration placeholder only · original image unavailable.'));
    }
  }, { once: true });
  figure.append(img);
  if (isPlaceholder) {
    caption.append(node('span', 'placeholder-label', 'Placeholder image · illustration only'));
    caption.append(node('span', '', 'Not a photograph of this place or listing.'));
  } else {
    if (!requestedUrl) caption.append(node('span', '', 'External image preview unavailable; the local placeholder is shown.'));
    const attribution = String(media?.attribution || '').trim();
    const license = validHttpUrl(media?.licenseUrl || '');
    if (attribution && license) {
      caption.append(node('span', 'media-credit', `Image credit: ${attribution} · `));
      const link = node('a', '', 'License');
      link.href = license.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.referrerPolicy = 'no-referrer';
      caption.append(link);
    }
    const source = validHttpUrl(media?.url || '');
    if (source) {
      caption.append(document.createTextNode(' · '));
      const sourceLink = node('a', '', 'Image source');
      sourceLink.href = source.href;
      sourceLink.target = '_blank';
      sourceLink.rel = 'noopener noreferrer';
      sourceLink.referrerPolicy = 'no-referrer';
      caption.append(sourceLink);
    }
  }
  figure.append(caption);
  return figure;
}
function tagList(items, className = 'tag-list') {
  const list = node('ul', className);
  for (const item of items || []) {
    const label = typeof item?.label === 'string' ? item.label : '';
    if (label) list.append(node('li', '', label));
  }
  return list;
}
function verifiedArea(listing, addId = false) {
  const area = node('div', 'verified-badge');
  if (addId) area.id = 'verified-badge';
  const verified = listing?.isPlaceholder !== true && listing?.isVerified === true;
  area.append(node('strong', '', verified ? 'Verified by Luxentia' : 'Verification status'));
  const verifiedDate = listing?.verifiedAt ? new Date(listing.verifiedAt) : null;
  const dateLabel = verifiedDate && Number.isFinite(verifiedDate.valueOf()) ? ` · ${verifiedDate.toLocaleDateString()}` : '';
  const status = verified
    ? `Verified${dateLabel}`
    : (listing?.isPlaceholder === true ? 'Not verified · placeholder listings cannot be verified.' : 'Not verified');
  area.append(node('span', 'verification-status', status));
  return area;
}
function listingUrl(listing) {
  const base = listing.type === 'stay' ? '/stays/' : '/experiences/';
  return `${base}${encodeURIComponent(listing.slug)}`;
}
function listingCard(listing) {
  const article = node('article', 'catalog-item');
  const media = Array.isArray(listing.media) && listing.media.length ? listing.media[0] : null;
  article.append(mediaFigure(media, true));
  const copy = node('div', 'catalog-item-copy');
  const label = node('p', 'eyebrow', `${TYPE_LABELS[listing.type] || 'Place'}${listing.destination?.name ? ` · ${listing.destination.name}` : ''}`);
  copy.append(label);
  if (listing.isPlaceholder === true) {
    copy.append(node('span', 'placeholder-label', 'Placeholder listing · Not a real offer'));
  }
  const titleLink = node('a', 'catalog-title-link');
  titleLink.href = listingUrl(listing);
  titleLink.append(node('h2', '', listing.title || 'Untitled listing'));
  copy.append(titleLink);
  if (listing.featuredProfile === true) copy.append(node('p', 'paid-feature-label', 'Featured Profile · paid profile features; not a ranking or review signal.'));
  copy.append(node('p', 'catalog-summary', listing.summary || ''));
  if (listing.isPlaceholder === true && listing.placeholderNotice) {
    copy.append(node('p', 'placeholder-notice', listing.placeholderNotice));
  }
  if (listing.tags?.length) copy.append(tagList(listing.tags));
  copy.append(verifiedArea(listing));
  const action = node('a', 'back-link', 'View details ↗');
  action.href = listingUrl(listing);
  copy.append(action);
  article.append(copy);
  return article;
}
function destinationCard(destination) {
  const card = node('a', 'destination-card');
  card.href = `/destinations/${encodeURIComponent(destination.slug)}`;
  const image = node('img');
  image.src = PLACEHOLDER_IMAGE;
  image.alt = 'Sample image placeholder; illustration only, not a photograph of this destination.';
  image.loading = 'lazy';
  card.append(image);
  const copy = node('span', 'destination-card-copy');
  copy.append(node('span', 'eyebrow', `${destination.region || 'Destination'} · ${destination.country || ''}`.trim()));
  if (destination.isPlaceholder === true) copy.append(node('span', 'placeholder-label', 'Sample destination profile'));
  copy.append(node('strong', '', destination.name || 'Destination'));
  copy.append(node('span', '', destination.isPlaceholder === true
    ? `${destination.listingCount || 0} sample listings · profile copy is placeholder content`
    : `${destination.listingCount || 0} selected places`));
  card.append(copy);
  return card;
}
function mapPanel(container, { label, latitude, longitude, precision = 'destination', isPlaceholder = false }) {
  container.replaceChildren();
  const name = node('strong', '', label || 'Location details unavailable');
  container.append(name);
  const point = coordinates(latitude, longitude);
  if (point) {
      const { lat, lon } = point;
      const zoom = precision === 'listing' && !isPlaceholder ? 15 : 9;
      container.append(node('p', '', precision === 'listing' && !isPlaceholder
        ? 'Map marker uses listing-provided coordinates.'
        : 'Approximate destination location only; this is not a property or venue pin.'));
      const mapUrl = `https://www.openstreetmap.org/?mlat=${encodeURIComponent(lat)}&mlon=${encodeURIComponent(lon)}#map=${zoom}/${encodeURIComponent(lat)}/${encodeURIComponent(lon)}`;
      const link = node('a', 'button secondary', 'Open map ↗');
      link.href = mapUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.referrerPolicy = 'no-referrer';
      container.append(link);
      return;
  }
  container.append(node('p', '', 'No map coordinates are available.'));
}
async function saveTrip({ destination, style, button, status }) {
  button.disabled = true;
  status.textContent = 'Saving to your trip notebook…';
  try {
    const response = await fetch('/api/plans', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitorId: window.LuxentiaNotebook?.getVisitorId?.() || '',
        notebookSecret: window.LuxentiaNotebook?.getSecret?.() || '', destination, date: '', style: style.slice(0, 60) }),
    });
    let result = {};
    try { result = await response.json(); } catch {}
    if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
    status.textContent = `Saved to your trip notebook for ${destination}.`;
    button.textContent = 'Saved to trip';
  } catch (error) {
    status.textContent = `Could not save your trip yet. ${error.message}`;
  } finally { button.disabled = button.textContent === 'Saved to trip'; }
}
function localToday() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function setupListingInquiry(listing) {
  const form = $('#listing-inquiry-form');
  const isPlaceholder = listing.isPlaceholder === true;
  const topLink = $('#send-inquiry');
  const placeholderNote = $('#placeholder-inquiry-note');
  form.hidden = isPlaceholder;
  topLink.hidden = isPlaceholder;
  placeholderNote.hidden = !isPlaceholder;
  if (isPlaceholder) return;

  const isStay = listing.type === 'stay';
  $('#stay-request-fields').hidden = !isStay;
  $('#experience-request-fields').hidden = isStay;
  $('#inquiry-intro').textContent = isStay
    ? 'Ask about a stay by sharing the dates and guest count you prefer. Your inquiry goes to Luxentia for review and to the approved host account where connected. No availability is checked, and this is not a reservation or payment.'
    : 'Ask about an experience by sharing a preferred date and party size. Your inquiry goes to Luxentia for review and to the approved host account where connected. No schedule or capacity is checked, and this is not a booking or payment.';
  $('#listing-inquiry-submit').textContent = isStay ? 'Ask about these dates' : 'Ask about this date';

  const today = localToday();
  const checkIn = $('#request-check-in');
  const checkOut = $('#request-check-out');
  const preferredDate = $('#request-preferred-date');
  const stayPartySize = $('#request-stay-party-size');
  const activityPartySize = $('#request-party-size');
  [checkIn, checkOut, preferredDate].forEach(input => { input.min = today; });
  const syncCheckoutMin = () => { checkOut.min = checkIn.value || today; };
  checkIn.addEventListener('input', syncCheckoutMin);
  checkIn.addEventListener('change', syncCheckoutMin);

  let submissionKey = crypto.randomUUID();
  let submissionFingerprint = '';
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const status = $('#listing-inquiry-status');
    const hasStayDetails = Boolean(checkIn.value || checkOut.value || stayPartySize.value);
    const hasActivityDetails = Boolean(preferredDate.value || activityPartySize.value);
    const requestComplete = isStay
      ? (!hasStayDetails || Boolean(checkIn.value && checkOut.value && stayPartySize.value))
      : (!hasActivityDetails || Boolean(preferredDate.value && activityPartySize.value));
    if (!requestComplete) {
      status.textContent = isStay
        ? 'Add check-in, check-out, and guest count together, or leave all three blank.'
        : 'Add both a preferred date and party size, or leave both blank.';
      status.className = 'form-status error';
      return;
    }
    if (isStay && checkIn.value && checkOut.value <= checkIn.value) {
      status.textContent = 'Check-out must be after check-in.';
      status.className = 'form-status error';
      return;
    }

    const submit = $('#listing-inquiry-submit');
    const payload = {
      name: $('#listing-inquiry-name').value.trim(),
      email: $('#listing-inquiry-email').value.trim(),
      notes: $('#listing-inquiry-message').value.trim(),
      consent: $('#listing-inquiry-consent').checked,
      websiteHoneypot: $('#listing-inquiry-website').value,
      checkIn: isStay ? checkIn.value : '',
      checkOut: isStay ? checkOut.value : '',
      preferredDate: isStay ? '' : preferredDate.value,
      partySize: isStay ? stayPartySize.value : activityPartySize.value,
    };
    const fingerprint = JSON.stringify(payload);
    if (submissionFingerprint && submissionFingerprint !== fingerprint) submissionKey = crypto.randomUUID();
    submissionFingerprint = fingerprint;
    payload.submissionKey = submissionKey;
    submit.disabled = true;
    status.textContent = 'Sending your private inquiry…';
    status.className = 'form-status';
    try {
      const response = await fetch(`/api/directory/listings/${encodeURIComponent(listing.slug)}/inquiries`, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      let result = {};
      try { result = await response.json(); } catch {}
      if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
      window.LuxentiaAnalytics?.track('inquiry', 'listing');
      form.reset();
      syncCheckoutMin();
      submissionKey = crypto.randomUUID();
      submissionFingerprint = '';
      const emailNote = result.emailConfirmation === 'sent' ? ' A receipt email was sent.' : ' No receipt email was sent.';
      status.textContent = `${result.message || 'Your note is in Luxentia’s private inquiry queue.'}${result.reference ? ` Reference: ${result.reference}.` : ''}${emailNote}`;
      status.className = 'form-status';
    } catch (error) {
      status.textContent = error.message || 'The inquiry could not be sent. Please try again.';
      status.className = 'form-status error';
    } finally { submit.disabled = false; }
  });
}
function renderListingGallery(container, listing) {
  container.replaceChildren();
  const media = Array.isArray(listing.media) ? [...listing.media].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)) : [];
  if (!media.length) media.push({ isPlaceholder: true, url: PLACEHOLDER_IMAGE, altText: 'Sample image placeholder; not a photograph of this listing.' });
  for (const item of media.slice(0, 8)) container.append(mediaFigure(item));
}
function applyDestinationDetail(destination, listings) {
  const title = destination.name || 'Destination';
  const desc = destination.description || 'Discover selected places and ideas for this destination.';
  $('#destination-title').textContent = title;
  $('#destination-eyebrow').textContent = [destination.region, destination.country].filter(Boolean).join(' · ') || 'A Luxentia destination';
  $('#destination-summary').textContent = destination.isPlaceholder === true ? 'Sample destination profile · details are placeholder copy.' : desc;
  $('#destination-description').textContent = desc;
  const placeholder = $('#destination-placeholder');
  if (placeholder) placeholder.hidden = destination.isPlaceholder !== true;
  const gallery = $('#destination-gallery');
  gallery.replaceChildren(mediaFigure({ isPlaceholder: true, url: PLACEHOLDER_IMAGE, altText: 'Sample illustration placeholder, not a destination photograph.' }));
  const list = $('#destination-listings');
  list.replaceChildren();
  if (listings.length) listings.forEach(item => list.append(listingCard(item)));
  else list.append(node('p', 'catalog-note', 'No published directory listings are available for this destination yet.'));
  mapPanel($('#destination-map'), { label: [title, destination.region, destination.country].filter(Boolean).join(', '), latitude: destination.latitude, longitude: destination.longitude, precision: 'destination', isPlaceholder: destination.isPlaceholder === true });
  const saveButton = $('#save-destination');
  const saveStatus = $('#save-destination-status');
  if (saveButton) {
    saveButton.disabled = false;
    saveButton.addEventListener('click', () => saveTrip({ destination: title, style: 'Destination idea', button: saveButton, status: saveStatus }));
  }
  const inquiry = $('#destination-inquiry');
  if (inquiry) inquiry.href = `/contact?${new URLSearchParams({ destination: title }).toString()}`;
  const canonical = new URL(`/destinations/${encodeURIComponent(destination.slug)}`, location.origin).href;
  const point = coordinates(destination.latitude, destination.longitude);
  setSeo({ title: `${title} — Destinations | Luxentia`, description: destination.isPlaceholder === true ? `Sample destination profile for ${title}. Details are placeholder copy; directory listings are clearly marked and not bookable.` : desc.slice(0, 160), canonical, noIndex: destination.isPlaceholder === true, schema: { '@type': 'Place', name: title, description: desc, address: { '@type': 'PostalAddress', addressRegion: destination.region || '', addressCountry: destination.country || '' }, ...(point ? { geo: { '@type': 'GeoCoordinates', latitude: point.lat, longitude: point.lon } } : {}) } });
}
function applyListingDetail(listing) {
  const title = listing.title || 'Luxentia listing';
  const isPlaceholder = listing.isPlaceholder === true;
  if (!isPlaceholder) window.LuxentiaAnalytics?.trackListingView(listing.id);
  const destinationName = listing.destination?.name || 'Destination details unavailable';
  $('#listing-kind').textContent = `${TYPE_LABELS[listing.type] || 'Luxentia place'}${listing.featuredProfile === true ? ' · Featured Profile (paid features)' : ''}`;
  $('#listing-title').textContent = title;
  $('#listing-summary').textContent = listing.summary || '';
  $('#listing-destination').textContent = destinationName;
  $('#listing-description').textContent = listing.description || '';
  const tip = typeof listing.localTip === 'string' ? listing.localTip.trim() : '';
  $('#local-tip-copy').textContent = tip;
  $('#local-tip-panel').hidden = !tip || isPlaceholder;
  const featured = listing.featuredProfile === true && !isPlaceholder;
  $('#featured-profile-panel').hidden = !featured;
  const featuredStory = typeof listing.featuredStory === 'string' ? listing.featuredStory.trim() : '';
  $('#featured-story-copy').textContent = featuredStory;
  $('#featured-story-panel').hidden = !featured || !featuredStory;
  const featuredVideoUrl = validHttpUrl(listing.featuredVideoUrl || '');
  const videoLink = $('#featured-video-link');
  if (featured && featuredVideoUrl?.protocol === 'https:') {
    videoLink.href = featuredVideoUrl.href;
    $('#featured-video-panel').hidden = false;
  } else {
    videoLink.removeAttribute('href');
    $('#featured-video-panel').hidden = true;
  }
  const hostPanel = $('#host-panel');
  hostPanel.hidden = isPlaceholder;
  const hostProfile = listing.hostProfile && typeof listing.hostProfile === 'object' ? listing.hostProfile : null;
  const hostProfileNode = $('#host-profile');
  hostProfileNode.replaceChildren();
  hostProfileNode.hidden = true;
  if (!isPlaceholder && hostProfile) {
    const personName = typeof hostProfile.personName === 'string' ? hostProfile.personName.trim() : '';
    const responseTimeLabel = typeof hostProfile.responseTimeLabel === 'string' ? hostProfile.responseTimeLabel.trim() : '';
    const photoUrl = safeContentUrl(hostProfile.photoUrl);
    if (photoUrl) {
      const image = node('img', 'host-profile-photo');
      image.src = photoUrl.href;
      image.alt = personName ? `Profile photo for ${personName}` : 'Host profile photo';
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      hostProfileNode.append(image);
    }
    const identity = node('div', 'host-profile-copy');
    if (personName) identity.append(node('strong', 'host-profile-name', personName));
    identity.append(node('span', 'host-response-time', responseTimeLabel || 'Host-marked contact time is being measured; no estimate yet.'));
    if (identity.childElementCount) hostProfileNode.append(identity);
    hostProfileNode.hidden = hostProfileNode.childElementCount === 0;
  }
  const suppliedStory = typeof hostProfile?.story === 'string' && hostProfile.story.trim()
    ? hostProfile.story.trim()
    : (typeof listing.hostStory === 'string' && listing.hostStory.trim() ? listing.hostStory.trim() : 'No host story has been supplied.');
  $('#host-story').textContent = suppliedStory;
  const placeholderLabel = $('#placeholder-label');
  placeholderLabel.hidden = !isPlaceholder;
  placeholderLabel.textContent = isPlaceholder ? 'Placeholder listing · Not a real offer' : '';
  loadListingReviews(listing);
  if (isPlaceholder && listing.placeholderNotice) {
    const notice = node('p', 'intro-note placeholder-notice', listing.placeholderNotice);
    $('#listing-title').after(notice);
  }
  renderListingGallery($('#listing-gallery'), listing);
  const tags = $('#listing-tags');
  tags.replaceChildren();
  (listing.tags || []).forEach(item => { if (item.label) tags.append(node('li', '', item.label)); });
  const moods = $('#listing-moods');
  moods.replaceChildren();
  (listing.moods || []).forEach(item => { if (item.label) moods.append(node('li', '', item.label)); });
  mapPanel($('#listing-map'), { label: [listing.locationName, destinationName].filter(Boolean).join(' · '), latitude: listing.latitude, longitude: listing.longitude, precision: listing.mapPrecision, isPlaceholder });
  $('#map-precision').textContent = listing.mapPrecision === 'listing' && !isPlaceholder ? 'Location uses listing-provided coordinates.' : 'Approximate destination only; no property or venue pin is shown.';
  $('#verified-badge').replaceWith(verifiedArea(listing, true));
  const website = $('#business-website');
  const business = listing.business;
  const websiteUrl = validHttpUrl(business?.website || '');
  if (business?.name) $('#business-name').textContent = business.name;
  if (websiteUrl && !isPlaceholder) {
    website.href = websiteUrl.href;
    website.target = '_blank';
    website.rel = 'noopener noreferrer';
    website.referrerPolicy = 'no-referrer';
    website.hidden = false;
  } else {
    website.hidden = true;
    $('#business-name').textContent = isPlaceholder ? 'Placeholder host — not a real business.' : (business?.name || 'Business website not provided.');
  }
  setupListingInquiry(listing);
  const saveButton = $('#save-to-trip');
  const saveStatus = $('#save-status');
  saveButton.disabled = isPlaceholder;
  if (isPlaceholder) {
    saveStatus.textContent = 'Fictional sample listings cannot be saved as real trip ideas.';
  } else {
    saveButton.addEventListener('click', () => saveTrip({ destination: destinationName, style: `Listing: ${title}`, button: saveButton, status: saveStatus }));
  }
  const base = listing.type === 'stay' ? 'Stays' : 'Experiences';
  const description = isPlaceholder ? `${title}. Fictional sample listing only — not a real offer. ${listing.placeholderNotice || ''}` : (listing.summary || listing.description || title).slice(0, 160);
  const schemaType = isPlaceholder ? 'WebPage' : (listing.type === 'stay' ? 'LodgingBusiness' : (listing.type === 'dining' ? 'Restaurant' : 'TouristAttraction'));
  const canonical = new URL(listingUrl(listing), location.origin).href;
  const routeCollection = location.pathname.split('/').filter(Boolean)[0] || '';
  const expectedCollection = listingUrl(listing).split('/')[1];
  const wrongCollection = routeCollection !== expectedCollection;
  setSeo({ title: `${title} — ${base} | Luxentia`, description: description.slice(0, 280), canonical, noIndex: isPlaceholder || wrongCollection, schema: isPlaceholder ? { '@type': 'WebPage', name: title, description } : { '@type': schemaType, name: business?.name || title, description: listing.description || listing.summary || title, url: canonical, ...(websiteUrl ? { sameAs: websiteUrl.href } : {}) } });
}
async function loadDestinations(container) {
  container.setAttribute('aria-busy', 'true');
  try {
    const { destinations = [] } = await getJson('/destinations');
    container.replaceChildren();
    if (!destinations.length) container.append(node('p', 'catalog-note', 'No destinations are available yet.'));
    else destinations.forEach(item => container.append(destinationCard(item)));
  } catch (error) { pageError(container, `Destinations could not be loaded. ${error.message}`, () => loadDestinations(container)); }
  finally { container.removeAttribute('aria-busy'); }
}
async function loadCollection(container, view) {
  container.setAttribute('aria-busy', 'true');
  const types = COLLECTION_TYPES[view];
  if (!types) {
    container.removeAttribute('aria-busy');
    pageError(container, 'This collection is not available.');
    return;
  }
  try {
    const responses = await Promise.all(types.map(type => getJson(`/listings?type=${encodeURIComponent(type)}`)));
    const listings = responses.flatMap(result => result.listings || []);
    listings.sort((a, b) => `${a.destination?.name || ''}${a.title || ''}`.localeCompare(`${b.destination?.name || ''}${b.title || ''}`));
    container.replaceChildren();
    if (!listings.length) container.append(node('p', 'catalog-note', COLLECTION_EMPTY_MESSAGES[view]));
    else listings.forEach(item => container.append(listingCard(item)));
  } catch (error) { pageError(container, `Directory listings could not be loaded. ${error.message}`, () => loadCollection(container, view)); }
  finally { container.removeAttribute('aria-busy'); }
}
async function loadDestinationDetail() {
  const slug = location.pathname.split('/').filter(Boolean).at(-1);
  const title = $('#destination-title');
  if (!slug || !title) return;
  try {
    const result = await getJson(`/destinations/${encodeURIComponent(slug)}`);
    applyDestinationDetail(result.destination, result.listings || []);
  } catch (error) {
    title.textContent = 'Destination unavailable';
    $('#destination-summary').textContent = error.message;
    setSeo({ title: 'Destination unavailable — Luxentia', description: 'This destination is unavailable in the Luxentia directory.', canonical: new URL(location.pathname, location.origin).href, noIndex: true });
  }
}
async function loadListingDetail() {
  const slug = location.pathname.split('/').filter(Boolean).at(-1);
  if (!slug || !$('#listing-title')) return;
  try {
    const result = await getJson(`/listings/${encodeURIComponent(slug)}`);
    applyListingDetail(result.listing);
  } catch (error) {
    $('#listing-title').textContent = 'Listing unavailable';
    $('#listing-summary').textContent = error.message;
    setSeo({ title: 'Listing unavailable — Luxentia', description: 'This listing is unavailable in the Luxentia directory.', canonical: new URL(location.pathname, location.origin).href, noIndex: true });
  }
}

const collectionPage = $('[data-catalog-view]');
if (collectionPage?.dataset.catalogView === 'destinations') loadDestinations($('#destination-grid'));
if (collectionPage && Object.hasOwn(COLLECTION_TYPES, collectionPage.dataset.catalogView)) {
  loadCollection($('#catalog-results'), collectionPage.dataset.catalogView);
}
if ($('[data-detail-kind="destination"]')) loadDestinationDetail();
if ($('[data-detail-kind="listing"]')) loadListingDetail();
