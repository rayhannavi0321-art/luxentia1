const loading = document.getElementById('auth-loading');
const portal = document.getElementById('portal');
const listingForm = document.getElementById('listing-form');
const listingStatus = document.getElementById('listing-status');
const inquiryList = document.getElementById('inquiry-list');
const inquiryStatus = document.getElementById('inquiry-status');
const inquiryRefreshStatus = document.getElementById('inquiry-refresh-status');
const refreshInquiriesButton = document.getElementById('refresh-inquiries');
const passkeyList = document.getElementById('passkey-list');
const passkeyStatus = document.getElementById('passkey-status');
const addPasskeyButton = document.getElementById('add-passkey');
const profileChangeList = document.getElementById('profile-change-list');
const inquiryCounts = document.getElementById('inquiry-counts');
const hostReviewList = document.getElementById('host-review-list');
const hostReviewStatus = document.getElementById('host-review-status');
const refreshHostReviewsButton = document.getElementById('refresh-host-reviews');
const saveButton = document.getElementById('save-listing');
const logoutButton = document.getElementById('logout');
const planStatus = document.getElementById('business-plan-status');
const planCurrent = document.getElementById('business-plan-current');
const planGrid = document.getElementById('business-plan-grid');
const featuredFields = document.getElementById('featured-fields');
const analyticsLocked = document.getElementById('business-analytics-locked');
const analyticsContent = document.getElementById('business-analytics-content');
const webauthn = window.SimpleWebAuthnBrowser;
const categoryLabels = { real_estate: 'REAL ESTATE / PROPERTY', tourism_company: 'TOURISM COMPANY', small_business: 'SMALL BUSINESS' };
const listingOptions = {
  real_estate: [['stay', 'Stay / holiday rental'], ['home', 'Home'], ['villa', 'Villa / resort'], ['project', 'Development / project'], ['land', 'Land'], ['other', 'Other']],
  tourism_company: [['guided_tour', 'Guided tour'], ['culture', 'Culture & heritage'], ['food_drink', 'Food & drink'], ['nature_adventure', 'Nature / adventure'], ['wellness', 'Wellness'], ['transport', 'Transport'], ['other', 'Other']],
  small_business: [['dining', 'Dining'], ['wellness', 'Wellness'], ['craft_retail', 'Craft / retail'], ['food_drink', 'Food & drink'], ['workshop_class', 'Workshop / class'], ['cultural_experience', 'Cultural experience'], ['local_service', 'Local service'], ['other', 'Other']],
};
function status(node, value, error = false) { node.textContent = value; node.className = `status${error ? ' error' : ''}`; }
async function api(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', ...options,
    headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
  let body = {};
  try { body = await response.json(); } catch {}
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}
function fillProfile(profile) {
  document.getElementById('business-category').textContent = categoryLabels[profile.category] || 'APPROVED HOST';
  document.getElementById('portal-title').textContent = profile.businessName;
  document.getElementById('account-identity').textContent = `Signed in as ${profile.accountEmail} · ${profile.destination}`;
  const values = {
    businessName: profile.businessName, destination: profile.destination, website: profile.website,
    businessDescription: profile.businessDescription, listingTitle: profile.listingTitle,
    listingSubcategory: profile.listingSubcategory, listingDestination: profile.listingDestination,
    listingDetail: profile.listingDetail, listingDescription: profile.listingDescription,
    hostPersonName: profile.hostPersonName, hostPhotoUrl: profile.hostPhotoUrl, hostStory: profile.hostStory,
    localTip: profile.localTip, featuredStory: profile.featuredStory, featuredVideoUrl: profile.featuredVideoUrl,
  };
  for (const [name, value] of Object.entries(values)) listingForm.elements.namedItem(name).value = value || '';
  const photos = Array.isArray(profile.galleryPhotos) ? profile.galleryPhotos : [];
  for (let index = 1; index <= 6; index += 1) {
    const photo = photos[index - 1] || {};
    for (const [suffix, value] of [['Url', photo.url], ['Alt', photo.alt_text], ['Attribution', photo.attribution], ['License', photo.license_url]]) {
      const input = listingForm.elements.namedItem(`photo${suffix}${index}`);
      if (input) input.value = value || '';
    }
  }
  const select = listingForm.elements.namedItem('listingSubcategory');
  const options = document.createDocumentFragment();
  const blank = document.createElement('option'); blank.value = ''; blank.textContent = 'Choose a listing type'; options.append(blank);
  for (const [value, label] of listingOptions[profile.category] || []) { const option = document.createElement('option'); option.value = value; option.textContent = label; options.append(option); }
  select.replaceChildren(options);
  select.value = profile.listingSubcategory || '';
}
async function loadBusinessAnalytics() {
  try {
    const result = await api('/api/host/analytics');
    document.getElementById('listing-views-value').textContent = String(Number(result.views || 0));
    document.getElementById('listing-views-caption').textContent = `Consented listing views · last ${Number(result.periodDays || 90)} days. ${result.message || ''}`;
  } catch (error) {
    document.getElementById('listing-views-value').textContent = 'Unavailable';
    document.getElementById('listing-views-caption').textContent = error.message;
  }
}
function applyBusinessPlan(data) {
  const plan = data.plan || {};
  window.businessPlanMockAvailable = Boolean(data.localMockAvailable);
  const names = Object.fromEntries((data.plans || []).map(item => [item.id, item.name]));
  const tier = plan.plan_tier || 'free_profile';
  const entitled = plan.subscription_status === 'mock_active' && plan.billing_mode === 'local_mock'
    && ['featured_profile', 'concierge_partner'].includes(tier);
  planCurrent.textContent = `Current plan: ${names[tier] || 'Free Profile'} · ${plan.subscription_status === 'mock_active' ? 'local mock only' : 'free'}${data.localMockAvailable ? ' · preview controls available on this local address' : ' · plan changes disabled outside local development'}.`;
  for (const button of planGrid.querySelectorAll('.plan-select')) {
    const current = button.dataset.tier === tier;
    button.disabled = !data.localMockAvailable;
    button.textContent = current ? 'Current plan preview' : `Preview ${names[button.dataset.tier] || 'plan'}`;
    button.setAttribute('aria-pressed', String(current));
  }
  featuredFields.hidden = !entitled;
  featuredFields.disabled = !entitled;
  analyticsLocked.hidden = entitled;
  analyticsContent.hidden = !entitled;
  if (entitled) loadBusinessAnalytics();
}
async function loadBusinessPlan() {
  try { applyBusinessPlan(await api('/api/host/business-plan')); }
  catch (error) {
    window.businessPlanMockAvailable = false;
    planCurrent.textContent = `Business plan details are unavailable. ${error.message}`;
    for (const button of planGrid.querySelectorAll('.plan-select')) button.disabled = true;
    featuredFields.hidden = true; featuredFields.disabled = true;
    analyticsLocked.hidden = false; analyticsContent.hidden = true;
  }
}
async function selectBusinessPlan(tier, button) {
  button.disabled = true;
  status(planStatus, 'Updating the local plan preview… no payment is being made.');
  try {
    const result = await api('/api/host/business-plan', { method: 'POST', body: JSON.stringify({ tier }) });
    window.hostProfile = (await api('/api/host/listing')).profile;
    fillProfile(window.hostProfile);
    await loadBusinessPlan();
    status(planStatus, result.message || 'Local plan preview updated. No billing action occurred.');
  } catch (error) { status(planStatus, error.message, true); }
  finally { button.disabled = !window.businessPlanMockAvailable; }
}
function renderInviteResult(result, container) {
  if (typeof result.reviewUrl !== 'string' || !result.reviewUrl) throw new Error('The invitation response did not include a review link.');
  const output = document.createElement('div'); output.className = 'invite-result'; output.setAttribute('aria-live', 'polite');
  const label = document.createElement('label'); label.textContent = 'One-time review invitation';
  const url = document.createElement('input'); url.type = 'text'; url.readOnly = true; url.value = result.reviewUrl; url.setAttribute('aria-label', 'One-time review invitation URL');
  const copy = document.createElement('button'); copy.type = 'button'; copy.className = 'button'; copy.textContent = 'Copy privately';
  const copyStatus = document.createElement('p'); copyStatus.setAttribute('role', 'status');
  copy.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable in this browser. Select the invitation URL to copy it manually.');
      await navigator.clipboard.writeText(result.reviewUrl);
      copyStatus.textContent = 'Invitation URL copied. Share it privately with the traveller.';
    } catch (error) { copyStatus.textContent = error.message || 'Could not copy the invitation URL. Select the URL above to copy it manually.'; }
  });
  const expiry = document.createElement('p');
  expiry.textContent = `Expires: ${result.expiresAt ? formatDate(result.expiresAt) : 'not provided'}. This one-time invitation authorizes review submission; it is not proof of a completed stay. The submitted stay proof still requires Luxentia moderation before a Verified stay badge appears.`;
  output.append(label, url, copy, copyStatus, expiry);
  container.replaceChildren(output);
}
function renderInquiry(item, listingId) {
  const card = document.createElement('article'); card.className = 'inquiry'; card.dataset.recordId = item.id;
  const heading = document.createElement('h3'); heading.textContent = item.name;
  const meta = document.createElement('p'); meta.className = 'meta';
  meta.textContent = [item.destination || 'Listing inquiry', item.timing ? `Considering: ${item.timing}` : '', `received ${new Date(item.created_at).toLocaleString()}`].filter(Boolean).join(' · ');
  const email = document.createElement('p'); email.textContent = `Email: ${item.email}`;
  const message = document.createElement('p'); message.textContent = item.notes;
  const statusLabel = document.createElement('label'); statusLabel.textContent = 'Inquiry status';
  const select = document.createElement('select');
  select.id = `inquiry-status-${item.id}`;
  statusLabel.htmlFor = select.id;
  for (const [value, label] of [['new', 'New'], ['in_progress', 'In progress'], ['replied', 'Replied by Luxentia'], ['closed', 'Closed']]) { const option = document.createElement('option'); option.value = value; option.textContent = label; if (value === 'replied') option.disabled = true; select.append(option); }
  select.value = item.status;
  select.addEventListener('change', async () => {
    select.disabled = true;
    try {
      await api(`/api/host/inquiries/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: JSON.stringify({ status: select.value }) });
      item.status = select.value;
      inviteForm.hidden = item.status !== 'closed';
      status(inquiryStatus, `Inquiry marked ${select.value.replaceAll('_', ' ')}. Changing status does not send a reply.`);
    }
    catch (error) { status(inquiryStatus, error.message, true); select.value = item.status; }
    finally { select.disabled = false; }
  });

  const inviteForm = document.createElement('form'); inviteForm.className = 'invite-form';
  inviteForm.hidden = item.status !== 'closed';
  const inviteHeading = document.createElement('h3'); inviteHeading.textContent = 'Completed stay review invitation';
  const inviteIntro = document.createElement('p'); inviteIntro.textContent = 'Only Closed inquiries can receive an invitation. Enter the completed-stay proof reference; Luxentia will check it with the approved business before any Verified stay badge is shown. The raw reference is not retained.';
  const methodLabel = document.createElement('label'); methodLabel.textContent = 'Proof method';
  const safeRecordId = String(item.id).replace(/[^a-zA-Z0-9_-]/g, '-');
  const method = document.createElement('select'); method.required = true; method.setAttribute('aria-label', 'Completed-stay proof method');
  method.id = `invite-proof-method-${safeRecordId}`; methodLabel.htmlFor = method.id;
  const chooseMethod = document.createElement('option'); chooseMethod.value = ''; chooseMethod.textContent = 'Choose a proof method'; method.append(chooseMethod);
  for (const [value, label] of [['booking_reference', 'Booking reference'], ['host_stay_proof', 'Host-provided stay proof']]) { const option = document.createElement('option'); option.value = value; option.textContent = label; method.append(option); }
  const referenceLabel = document.createElement('label'); referenceLabel.textContent = 'Completed-stay proof reference';
  const reference = document.createElement('input'); reference.type = 'text'; reference.required = true; reference.maxLength = 500; reference.autocomplete = 'off'; reference.setAttribute('aria-label', 'Completed-stay proof reference');
  reference.id = `invite-proof-reference-${safeRecordId}`; referenceLabel.htmlFor = reference.id;
  reference.addEventListener('input', () => reference.setCustomValidity(reference.value.trim() ? '' : 'Enter a completed-stay proof reference.'));
  const confirmLabel = document.createElement('label'); confirmLabel.className = 'checkbox-field';
  const confirmation = document.createElement('input'); confirmation.type = 'checkbox'; confirmation.required = true; confirmation.value = 'true';
  const confirmationText = document.createElement('span'); confirmationText.textContent = 'I explicitly confirm this inquiry converted into a completed stay.';
  confirmLabel.append(confirmation, confirmationText);
  const create = document.createElement('button'); create.type = 'submit'; create.className = 'button'; create.textContent = 'Create one-time review invitation';
  const inviteStatus = document.createElement('p'); inviteStatus.className = 'status'; inviteStatus.setAttribute('role', 'status'); inviteStatus.setAttribute('aria-live', 'polite');
  inviteForm.append(inviteHeading, inviteIntro, methodLabel, method, referenceLabel, reference, confirmLabel, create, inviteStatus);
  inviteForm.addEventListener('submit', async event => {
    event.preventDefault();
    reference.setCustomValidity(reference.value.trim() ? '' : 'Enter a completed-stay proof reference.');
    if (!inviteForm.reportValidity()) return;
    create.disabled = true;
    status(inviteStatus, 'Creating a one-time review invitation…');
    try {
      const result = await api('/api/host/review-invites', { method: 'POST', body: JSON.stringify({
        listingId, inquiryId: item.id, conversionConfirmed: true, proofMethod: method.value, proofReference: reference.value.trim(),
      }) });
      renderInviteResult(result, inviteForm);
      create.textContent = 'Invitation created';
    } catch (error) { status(inviteStatus, error.message || 'Could not create the review invitation.', true); create.disabled = false; }
  });
  card.append(heading, meta, email, message, statusLabel, select, inviteForm);
  return card;
}
async function loadInquiries() {
  refreshInquiriesButton.disabled = true;
  status(inquiryRefreshStatus, 'Checking for new inquiries…');
  try {
    const result = await api('/api/host/inquiries');
    const records = Array.isArray(result.inquiries) ? result.inquiries : [];
    const counts = result.counts || {};
    inquiryCounts.textContent = `Total ${Number(counts.total || 0)} · New ${Number(counts.new || 0)} · In progress ${Number(counts.in_progress || 0)} · Replied ${Number(counts.replied || 0)} · Closed ${Number(counts.closed || 0)}`;
    const content = document.createDocumentFragment();
    if (!records.length) {
      const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = 'No listing inquiries yet. When a traveller uses the public directory form for your approved listing, their message will appear here.'; content.append(empty);
    } else {
      const listingId = window.hostProfile?.listingId;
      for (const record of records) content.append(renderInquiry(record, listingId));
    }
    inquiryList.replaceChildren(content);
    const checkedAt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date());
    status(inquiryRefreshStatus, `Inbox checked at ${checkedAt}.`);
  } catch (error) {
    status(inquiryRefreshStatus, `Could not check for new inquiries. ${error.message}`, true);
  } finally { refreshInquiriesButton.disabled = false; }
}
async function loadProfileChanges() {
  if (!profileChangeList) return;
  try {
    const result = await api('/api/host/profile-changes');
    const changes = Array.isArray(result.changes) ? result.changes : [];
    if (!changes.length) {
      const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = 'No profile changes have been submitted yet.';
      profileChangeList.replaceChildren(empty); return;
    }
    profileChangeList.replaceChildren(...changes.map(change => {
      const card = document.createElement('article'); card.className = 'inquiry';
      const heading = document.createElement('h3'); heading.textContent = `Update ${change.status.replaceAll('_', ' ')}`;
      const meta = document.createElement('p'); meta.className = 'meta'; meta.textContent = `Submitted ${formatDate(change.created_at)}${change.reviewed_at ? ` · reviewed ${formatDate(change.reviewed_at)}` : ''}`;
      const note = document.createElement('p'); note.textContent = change.reviewer_note || (change.status === 'pending_review' ? 'Your update remains private while Luxentia reviews it.' : 'No reviewer note was added.');
      card.append(heading, meta, note); return card;
    }));
  } catch (error) {
    const item = document.createElement('p'); item.className = 'empty'; item.textContent = error.message;
    profileChangeList.replaceChildren(item);
  }
}
function renderHostReview(item) {
  const card = document.createElement('article'); card.className = 'inquiry';
  const heading = document.createElement('h3'); heading.textContent = item.listingTitle || 'Your approved listing';
  const meta = document.createElement('p'); meta.className = 'meta';
  meta.textContent = `Verified stay · ${Number(item.rating)}/5 · ${formatDate(item.createdAt)}`;
  const body = document.createElement('p'); body.textContent = item.body || '';
  card.append(heading, meta, body);
  if (item.reply && typeof item.reply.body === 'string') {
    const label = document.createElement('strong'); label.textContent = 'Your public reply';
    const reply = document.createElement('p'); reply.textContent = item.reply.body;
    const posted = document.createElement('p'); posted.className = 'meta'; posted.textContent = `Posted ${formatDate(item.reply.createdAt)} · replies cannot be edited or replaced.`;
    card.append(label, reply, posted);
    return card;
  }
  const form = document.createElement('form'); form.className = 'invite-form';
  const label = document.createElement('label'); label.textContent = 'One public response';
  const input = document.createElement('textarea'); input.required = true; input.minLength = 5; input.maxLength = 1500;
  input.setAttribute('aria-label', 'One-time public reply to this review');
  const button = document.createElement('button'); button.type = 'submit'; button.className = 'button'; button.textContent = 'Post one public reply';
  const formStatus = document.createElement('p'); formStatus.className = 'status'; formStatus.setAttribute('role', 'status'); formStatus.setAttribute('aria-live', 'polite');
  form.append(label, input, button, formStatus);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    button.disabled = true;
    status(formStatus, 'Posting your one public reply…');
    try {
      await api(`/api/host/reviews/${encodeURIComponent(item.id)}/reply`, { method: 'POST', body: JSON.stringify({ body: input.value.trim() }) });
      status(hostReviewStatus, 'Your public response is posted and cannot be changed.');
      await loadHostReviews();
    } catch (error) { status(formStatus, error.message, true); button.disabled = false; }
  });
  card.append(form);
  return card;
}
async function loadHostReviews() {
  refreshHostReviewsButton.disabled = true;
  try {
    const result = await api('/api/host/reviews');
    const records = Array.isArray(result.reviews) ? result.reviews : [];
    if (!records.length) {
      const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = 'No approved verified-stay reviews yet.';
      hostReviewList.replaceChildren(empty);
    } else hostReviewList.replaceChildren(...records.map(renderHostReview));
    status(hostReviewStatus, 'Only approved verified-stay reviews for your business are shown.');
  } catch (error) {
    const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = error.message;
    hostReviewList.replaceChildren(empty);
    status(hostReviewStatus, error.message, true);
  } finally { refreshHostReviewsButton.disabled = false; }
}
function formatDate(value) {
  if (!value) return 'not yet used';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'date unavailable' : date.toLocaleString();
}
function renderPasskey(item, total) {
  const card = document.createElement('article'); card.className = 'inquiry';
  const heading = document.createElement('h3');
  heading.textContent = item.device_type === 'multiDevice' ? 'Multi-device passkey' : 'Device-bound passkey';
  const meta = document.createElement('p'); meta.className = 'meta';
  meta.textContent = `Added ${formatDate(item.created_at)} · last used ${formatDate(item.last_used_at)}${item.backed_up ? ' · authenticator reports a backup' : ''}`;
  const remove = document.createElement('button'); remove.className = 'button'; remove.type = 'button'; remove.textContent = 'Remove this passkey';
  remove.disabled = total <= 1;
  remove.setAttribute('aria-label', `Remove ${heading.textContent.toLowerCase()}`);
  remove.addEventListener('click', async () => {
    if (total <= 1) return status(passkeyStatus, 'Keep at least one passkey. For lost access, contact Luxentia to request a verified recovery invitation.', true);
    if (!window.confirm('Remove this passkey from your Luxentia host account?')) return;
    remove.disabled = true;
    try {
      await api(`/api/host/passkeys/${encodeURIComponent(item.id)}`, { method: 'DELETE', body: JSON.stringify({ confirm: true }) });
      status(passkeyStatus, 'Passkey removed.');
      await loadPasskeys();
    } catch (error) { status(passkeyStatus, error.message, true); remove.disabled = false; }
  });
  card.append(heading, meta, remove);
  return card;
}
async function loadPasskeys() {
  passkeyList.replaceChildren();
  try {
    const result = await api('/api/host/passkeys');
    const records = Array.isArray(result.passkeys) ? result.passkeys : [];
    if (!records.length) {
      const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = 'No passkeys were returned for this account. Contact Luxentia before changing access.'; passkeyList.append(empty);
      return;
    }
    for (const record of records) passkeyList.append(renderPasskey(record, records.length));
  } catch (error) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = error.message; passkeyList.append(empty); }
}
async function addPasskey() {
  if (!webauthn?.startRegistration || !window.isSecureContext) return status(passkeyStatus, 'Passkeys need a supported browser and secure connection.', true);
  addPasskeyButton.disabled = true;
  status(passkeyStatus, 'Preparing a backup passkey…');
  try {
    const challenge = await api('/api/host/passkeys/add/options', { method: 'POST', body: JSON.stringify({}) });
    const response = await webauthn.startRegistration({ optionsJSON: challenge.options });
    const result = await api('/api/host/passkeys/add/verify', { method: 'POST', body: JSON.stringify({ challengeId: challenge.challengeId, response }) });
    status(passkeyStatus, result.message || 'Backup passkey added.');
    await loadPasskeys();
  } catch (error) { status(passkeyStatus, error.message || 'Passkey setup did not complete.', true); }
  finally { addPasskeyButton.disabled = false; }
}
async function start() {
  try {
    const result = await api('/api/host/session');
    window.hostProfile = result.profile;
    fillProfile(result.profile);
    loading.classList.add('hidden'); portal.classList.remove('hidden');
    await Promise.all([loadInquiries(), loadProfileChanges(), loadPasskeys(), loadHostReviews(), loadBusinessPlan()]);
  } catch {
    location.replace('/host-login');
  }
}
listingForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!listingForm.reportValidity()) return;
  saveButton.disabled = true;
  status(listingStatus, 'Submitting your profile update for Luxentia review…');
  const values = new FormData(listingForm);
  const payload = Object.fromEntries(values.entries());
  try {
    const result = await api('/api/host/listing', { method: 'PATCH', body: JSON.stringify(payload) });
    status(listingStatus, result.message || 'Your update is saved privately and will appear publicly only after Luxentia review.');
    await loadProfileChanges();
  } catch (error) { status(listingStatus, error.message, true); }
  finally { saveButton.disabled = false; }
});
addPasskeyButton.addEventListener('click', addPasskey);
for (const button of planGrid.querySelectorAll('.plan-select')) {
  button.addEventListener('click', () => selectBusinessPlan(button.dataset.tier, button));
}
refreshInquiriesButton.addEventListener('click', loadInquiries);
refreshHostReviewsButton.addEventListener('click', loadHostReviews);
logoutButton.addEventListener('click', async () => {
  logoutButton.disabled = true;
  try { await api('/api/host/logout', { method: 'POST', body: JSON.stringify({}) }); }
  finally { location.replace('/host-login'); }
});
start();
