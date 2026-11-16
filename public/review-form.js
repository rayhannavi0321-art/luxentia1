const loading = document.getElementById('invite-loading');
const panel = document.getElementById('review-panel');
const form = document.getElementById('review-form');
const statusNode = document.getElementById('review-status');
const complete = document.getElementById('review-complete');
const submitButton = document.getElementById('submit-review');
const photoInput = document.getElementById('review-photos');
const photoAltFields = document.getElementById('review-photo-alt-fields');
const photoNote = document.getElementById('photo-storage-note');
let invitationToken = '';
let photoStorageAvailable = false;
function setStatus(message, error = false) {
  statusNode.textContent = message;
  statusNode.className = `form-status${error ? ' error' : ''}`;
}
async function api(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', ...options,
    headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
  let body = {};
  try { body = await response.json(); } catch {}
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status}).`);
  return body;
}
function errorPanel(message) {
  loading.replaceChildren();
  const heading = document.createElement('h2'); heading.className = 'invite-title'; heading.textContent = 'Invitation unavailable';
  const text = document.createElement('p'); text.textContent = message;
  const link = document.createElement('a'); link.className = 'back-link'; link.href = '/how-we-choose'; link.textContent = 'How we choose and verify reviews ↗';
  loading.append(heading, text, link);
}
async function checkPhotoStorage() {
  try {
    const result = await api('/api/reviews/photo-config');
    photoStorageAvailable = result.available === true;
  } catch { photoStorageAvailable = false; }
  photoInput.disabled = !photoStorageAvailable;
  photoNote.textContent = photoStorageAvailable
    ? 'Optional photos can be attached for private moderation only; they are moderator-only and will not be published while image safety checks are pending. Add up to three JPEG, PNG or WebP images (1.5 MB each, 3 MB total); provide a short description for each. Only share images you have permission to provide.'
    : 'Photo uploads are unavailable because approved photo storage is not configured. Photos are optional; continue without them. Review photos are not publicly served.';
}
function refreshPhotoAltFields() {
  photoAltFields.replaceChildren();
  const files = [...(photoInput.files || [])];
  photoInput.setCustomValidity(files.length > 3 ? 'Choose no more than three photos.' : '');
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  if (files.some(file => file.size <= 0 || file.size > 1_500_000) || totalBytes > 3_000_000) {
    photoInput.setCustomValidity('Each photo must be 1.5 MB or smaller, with no more than 3 MB total.');
  }
  for (const [index, file] of files.entries()) {
    const field = document.createElement('div'); field.className = 'form-field';
    const label = document.createElement('label');
    const input = document.createElement('input'); input.type = 'text'; input.maxLength = 200; input.required = true;
    input.setAttribute('aria-label', `Description for photo ${index + 1}`);
    label.textContent = `Photo ${index + 1} description for accessibility`;
    label.append(input); field.append(label);
    const hint = document.createElement('p'); hint.textContent = `${file.name || `Photo ${index + 1}`} · ${Math.ceil(file.size / 1024)} KB`;
    field.append(hint); photoAltFields.append(field);
  }
}
async function photoAttachments() {
  const files = [...(photoInput.files || [])];
  if (!files.length) return [];
  if (!photoStorageAvailable) throw new Error('Photo storage is not configured. Remove the selected photos and submit without attachments.');
  if (!form.reportValidity()) throw new Error('Check the photo file and accessibility description fields.');
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  if (files.length > 3 || files.some(file => file.size <= 0 || file.size > 1_500_000 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) || totalBytes > 3_000_000) {
    throw new Error('Use up to three JPEG, PNG or WebP photos, at 1.5 MB each and 3 MB total.');
  }
  const descriptions = [...photoAltFields.querySelectorAll('input')].map(input => input.value.trim());
  if (descriptions.length !== files.length || descriptions.some(value => !value)) throw new Error('Describe each selected photo for accessibility.');
  return Promise.all(files.map(async (file, index) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    return { mimeType: file.type, dataBase64: btoa(binary), altText: descriptions[index] };
  }));
}
async function start() {
  const params = new URLSearchParams(location.hash.slice(1));
  invitationToken = params.get('token') || '';
  // Keep the single-use token out of subsequent navigation, screenshots, and referrers.
  history.replaceState(null, '', `${location.pathname}${location.search}`);
  if (!/^[a-f0-9]{64}$/i.test(invitationToken)) return errorPanel('This one-time link is missing, expired, or already used. Ask the business to issue a new invitation after a completed stay.');
  try {
    const result = await api('/api/reviews/invite', { method: 'POST', body: JSON.stringify({ token: invitationToken }) });
    const invitation = result.invitation;
    if (!invitation || typeof invitation.listingTitle !== 'string') throw new Error('This invitation is not available.');
    document.getElementById('listing-title').textContent = invitation.listingTitle;
    const type = invitation.listingType === 'stay' ? 'Stay review' : 'Experience review';
    document.getElementById('listing-type').textContent = type;
    const month = document.getElementById('travel-month');
    month.max = new Date().toISOString().slice(0, 7);
    const listingLink = document.getElementById('listing-link');
    listingLink.href = invitation.listingSlug
      ? `${invitation.listingType === 'stay' ? '/stays' : '/experiences'}/${encodeURIComponent(invitation.listingSlug)}` : '/';
    loading.hidden = true;
    panel.hidden = false;
    checkPhotoStorage();
  } catch (error) {
    errorPanel(error.message || 'This one-time invitation is unavailable.');
  }
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!invitationToken || !form.reportValidity()) return;
  const data = new FormData(form);
  const payload = {
    token: invitationToken,
    rating: data.get('rating'), serviceRating: data.get('serviceRating'), settingRating: data.get('settingRating'),
    valueRating: data.get('valueRating'), atmosphereRating: data.get('atmosphereRating'),
    body: data.get('body'), travelMonth: data.get('travelMonth'), tripType: data.get('tripType'),
  };
  submitButton.disabled = true;
  setStatus('Preparing your review for private moderation…');
  try {
    payload.photos = await photoAttachments();
    setStatus('Sending your review privately for moderation…');
    const result = await api('/api/reviews', { method: 'POST', body: JSON.stringify(payload) });
    invitationToken = '';
    panel.hidden = true;
    complete.hidden = false;
    const paragraph = complete.querySelector('.lead');
    paragraph.textContent = result.message || 'Your review is not public while Luxentia checks completed-stay proof and moderates the submission.';
  } catch (error) {
    setStatus(error.message || 'Your review could not be submitted. Check the form and try again.', true);
    submitButton.disabled = false;
  }
});
photoInput.addEventListener('change', refreshPhotoAltFields);
start();
