const loginForm = document.getElementById('login-form');
const loginPanel = document.getElementById('login-panel');
const adminPanel = document.getElementById('admin-panel');
const loginInput = document.getElementById('admin-key');
const loginStatus = document.getElementById('login-status');
const adminStatus = document.getElementById('admin-status');
const submissionQueue = document.getElementById('submission-queue');
const listingList = document.getElementById('listing-list');
const listingFilter = document.getElementById('listing-filter');
const editor = document.getElementById('editor');
const listingForm = document.getElementById('listing-form');
let adminKey = '';
let destinations = [];

const $ = id => document.getElementById(id);
function node(tag, value = '', className = '') {
  const item = document.createElement(tag);
  if (value !== undefined && value !== null) item.textContent = String(value);
  if (className) item.className = className;
  return item;
}
function status(message, isError = false, target = adminStatus) {
  target.textContent = message;
  target.className = `status${isError ? ' warning' : ''}`;
}
function safeDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'date unavailable' : date.toLocaleString();
}
function slugify(value) {
  return String(value || '').normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90);
}
async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { Accept: 'application/json', Authorization: `Bearer ${adminKey}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  });
  let result = {};
  try { result = await response.json(); } catch {}
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
  return result;
}
function clearEditor() {
  listingForm.reset();
  $('listing-id').value = '';
  $('business-id').value = '';
  $('destination').value = '';
  $('status').value = 'draft';
  $('type').value = 'experience';
  $('business-category').value = 'small_business';
  $('media-json').value = '';
  $('is-placeholder').checked = false;
  $('is-verified').checked = false;
  $('verification-note').value = '';
  $('editor-title').textContent = 'Create listing';
  editor.hidden = false;
  editor.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function fillEditor(listing) {
  listingForm.reset();
  $('listing-id').value = listing.id;
  $('business-id').value = listing.businessId || '';
  $('title').value = listing.title || '';
  $('slug').value = listing.slug || '';
  $('type').value = listing.type || 'experience';
  $('destination').value = listing.destinationId || '';
  $('status').value = listing.status || 'draft';
  $('location').value = listing.locationName || '';
  $('summary').value = listing.summary || '';
  $('description').value = listing.description || '';
  $('host-story').value = listing.hostStory || '';
  $('local-tip').value = listing.localTip || '';
  $('latitude').value = listing.mapPrecision === 'listing' ? String(listing.latitude ?? '') : '';
  $('longitude').value = listing.mapPrecision === 'listing' ? String(listing.longitude ?? '') : '';
  $('business-name').value = listing.businessDetails?.name || '';
  $('business-category').value = listing.businessDetails?.category || 'small_business';
  $('business-specialty').value = listing.businessDetails?.specialty || '';
  $('business-country').value = listing.businessDetails?.country || '';
  $('business-website').value = listing.businessDetails?.website || '';
  $('business-description').value = listing.businessDetails?.description || '';
  $('tags').value = (listing.tags || []).map(item => item.label).join(', ');
  $('moods').value = (listing.moods || []).map(item => item.label).join(', ');
  $('media-json').value = JSON.stringify((listing.media || []).map(item => ({
    url: item.url, altText: item.altText, attribution: item.attribution, licenseUrl: item.licenseUrl, isPlaceholder: item.isPlaceholder,
  })), null, 2);
  $('is-placeholder').checked = listing.isPlaceholder === true;
  $('is-verified').checked = listing.isVerified === true;
  $('verification-note').value = listing.verificationNote || '';
  $('editor-title').textContent = `Edit listing: ${listing.title}`;
  editor.hidden = false;
  editor.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function commaValues(value) { return value.split(',').map(part => part.trim()).filter(Boolean); }
async function loadDestinations() {
  const result = await api('/api/directory/destinations');
  destinations = result.destinations || [];
  const select = $('destination');
  select.replaceChildren(new Option('Choose a destination', ''));
  for (const destination of destinations) select.append(new Option(`${destination.name} · ${destination.country}`, destination.id));
}
function partnerCard(submission) {
  const card = node('article', '', 'submission');
  const heading = node('h3', submission.business_name);
  card.append(heading, node('p', `${submission.request_type.replaceAll('_', ' ')} · ${submission.business_category} · ${submission.destination} · submitted ${safeDate(submission.created_at)}`, 'small'));
  if (submission.listing_title) {
    card.append(node('p', `Proposed listing (not yet public): ${submission.listing_title} · ${submission.listing_subcategory || 'unspecified'} · ${submission.listing_destination || submission.destination}`));
    if (submission.listing_description) card.append(node('p', submission.listing_description));
  } else card.append(node('p', 'No proposed listing details; approval will create an editable draft from the business profile.'));
  const details = document.createElement('dl');
  for (const [label, value] of [['Contact', `${submission.contact_name}${submission.contact_role ? ` · ${submission.contact_role}` : ''}`], ['Private email', submission.contact_email], ['Private phone', submission.contact_phone], ['Website', submission.website], ['Business description', submission.business_description]]) {
    if (!value) continue;
    details.append(node('dt', label), node('dd', value));
  }
  card.append(details);
  const actions = node('div', '', 'actions');
  const approve = node('button', submission.request_type === 'claim_profile' ? 'Approve verified claim' : 'Approve to draft');
  const reject = node('button', 'Reject', 'reject');
  approve.type = reject.type = 'button';
  approve.addEventListener('click', () => decidePartner(submission.id, 'approve', approve, reject, submission.request_type));
  reject.addEventListener('click', () => decidePartner(submission.id, 'reject', reject, approve, submission.request_type));
  actions.append(approve, reject);
  card.append(actions);
  return card;
}
async function loadSubmissions() {
  submissionQueue.replaceChildren(node('p', 'Loading partner applications…', 'small'));
  try {
    const result = await api('/api/admin/directory/partner-submissions?status=pending_review');
    const submissions = result.submissions || [];
    if (!submissions.length) submissionQueue.replaceChildren(node('p', 'No pending partner applications.', 'small'));
    else submissionQueue.replaceChildren(...submissions.map(partnerCard));
  } catch (error) {
    submissionQueue.replaceChildren(node('p', error.message, 'warning'));
  }
}
async function decidePartner(id, decision, button, otherButton, requestType) {
  button.disabled = otherButton.disabled = true;
  status(decision === 'approve' ? 'Approving; creating a non-public directory draft…' : 'Recording rejection…');
  try {
    const result = await api(`/api/admin/partner-submissions/${encodeURIComponent(id)}/review`, {
      method: 'POST', body: JSON.stringify({ decision, reviewerNote: '' }),
    });
    if (decision === 'approve' && requestType !== 'claim_profile') status(`Approved. Draft listing ${result.listingId || ''} is not public until separately published.`);
    else if (decision === 'approve') status(`Claim approved. The existing listing remains ${result.listingStatus || 'in its current'} status.`);
    else status('Rejected. The application remains private and no listing was published.');
    await Promise.all([loadSubmissions(), loadListings()]);
  } catch (error) {
    status(error.message, true);
    button.disabled = otherButton.disabled = false;
  }
}
async function loadListings() {
  listingList.replaceChildren(node('p', 'Loading listings…', 'small'));
  try {
    const result = await api(`/api/admin/directory/listings?status=${encodeURIComponent(listingFilter.value)}`);
    const listings = result.listings || [];
    if (!listings.length) {
      listingList.replaceChildren(node('p', 'No listings for this status.', 'small'));
      return;
    }
    listingList.replaceChildren(...listings.map(listing => {
      const button = node('button', '', 'item');
      button.type = 'button';
      const info = node('span');
      info.append(node('strong', listing.title), node('small', `${listing.type} · ${listing.destination?.name || 'No destination'} · ${listing.business?.name || 'No linked business'}`));
      const labels = node('span');
      labels.append(node('span', listing.status, 'badge'));
      if (listing.isPlaceholder) labels.append(node('span', 'Sample', 'badge'));
      if (listing.isVerified) labels.append(node('span', 'Verified', 'badge'));
      button.append(info, labels);
      button.addEventListener('click', () => fillEditor(listing));
      return button;
    }));
  } catch (error) {
    listingList.replaceChildren(node('p', error.message, 'warning'));
  }
}
async function unlock() {
  await Promise.all([loadDestinations(), api('/api/admin/directory/listings?status=all')]);
  loginPanel.hidden = true;
  adminPanel.hidden = false;
  await Promise.all([loadSubmissions(), loadListings()]);
  status('Unlocked. The shared key is held only in this page memory.');
}
function lock() {
  adminKey = '';
  loginInput.value = '';
  loginPanel.hidden = false;
  adminPanel.hidden = true;
  editor.hidden = true;
  listingForm.reset();
  listingList.replaceChildren();
  submissionQueue.replaceChildren();
  loginInput.focus();
  status('', false, loginStatus);
  status('Locked; key cleared from memory.');
}
loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  adminKey = loginInput.value.trim();
  if (!adminKey) return;
  $('login-button').disabled = true;
  status('Checking access…', false, loginStatus);
  try {
    await unlock();
    loginInput.value = '';
    status('', false, loginStatus);
  } catch (error) {
    adminKey = '';
    loginInput.value = '';
    status(error.message, true, loginStatus);
  } finally { $('login-button').disabled = false; }
});
$('lock-button').addEventListener('click', lock);
$('new-listing').addEventListener('click', clearEditor);
$('cancel-editor').addEventListener('click', () => { editor.hidden = true; });
$('refresh-submissions').addEventListener('click', loadSubmissions);
listingFilter.addEventListener('change', loadListings);
$('title').addEventListener('input', () => { if (!$('listing-id').value) $('slug').value = slugify($('title').value); });
listingForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!listingForm.reportValidity()) return;
  let media;
  try { media = $('media-json').value.trim() ? JSON.parse($('media-json').value) : []; }
  catch { status('Gallery media must be valid JSON.', true); return; }
  if (!Array.isArray(media)) { status('Gallery media must be a JSON array.', true); return; }
  const business = {
    name: $('business-name').value.trim(), category: $('business-category').value,
    specialty: $('business-specialty').value.trim(), country: $('business-country').value.trim(),
    website: $('business-website').value.trim(), description: $('business-description').value.trim(),
  };
  const body = {
    title: $('title').value.trim(), slug: $('slug').value.trim(), type: $('type').value,
    summary: $('summary').value.trim(), description: $('description').value.trim(), destinationId: $('destination').value,
    locationName: $('location').value.trim(), latitude: $('latitude').value.trim() || null, longitude: $('longitude').value.trim() || null,
    hostStory: $('host-story').value.trim(), localTip: $('local-tip').value.trim(), status: $('status').value, business,
    ...( $('business-id').value ? { businessId: $('business-id').value } : {}),
    media, tags: commaValues($('tags').value), moods: commaValues($('moods').value),
    isPlaceholder: $('is-placeholder').checked, isVerified: $('is-verified').checked,
    verificationNote: $('verification-note').value.trim(),
  };
  const id = $('listing-id').value;
  const save = event.submitter;
  save.disabled = true;
  status('Saving listing…');
  try {
    const result = await api(id ? `/api/admin/directory/listings/${encodeURIComponent(id)}` : '/api/admin/directory/listings', {
      method: id ? 'PATCH' : 'POST', body: JSON.stringify(body),
    });
    editor.hidden = true;
    await loadListings();
    status(`${result.listing?.status === 'published' ? 'Listing published' : 'Draft saved'}: ${result.listing?.title || body.title}.`);
  } catch (error) { status(error.message, true); }
  finally { save.disabled = false; }
});
window.addEventListener('pagehide', () => {
  adminKey = '';
  adminPanel.hidden = true;
  loginPanel.hidden = false;
  listingForm.reset();
  listingList.replaceChildren();
  submissionQueue.replaceChildren();
});
