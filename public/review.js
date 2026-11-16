const loginForm = document.getElementById('review-login');
const reviewInput = document.getElementById('review-key');
const loginStatus = document.getElementById('login-status');
const loginButton = document.getElementById('login-button');
const panel = document.getElementById('review-panel');
const submissionQueue = document.getElementById('submission-queue');
const inquiryQueue = document.getElementById('inquiry-queue');
const legacyApplicationQueue = document.getElementById('legacy-application-queue');
const legacyTripQueue = document.getElementById('legacy-trip-queue');
const queueStatus = document.getElementById('queue-status');
const statusFilter = document.getElementById('status-filter');
const reviewerIdentity = document.getElementById('reviewer-identity');
const verifiedReviewQueue = document.getElementById('verified-review-queue');
const verifiedReviewFilter = document.getElementById('verified-review-status');
const verifiedReviewStatus = document.getElementById('verified-review-status-message');
const profileChangeQueue = document.getElementById('profile-change-queue');
const analyticsSummary = document.getElementById('analytics-summary');
const analyticsStatus = document.getElementById('analytics-status');
const journalArticleQueue = document.getElementById('journal-article-queue');
const journalForm = document.getElementById('journal-form');
const journalFormStatus = document.getElementById('journal-form-status');
const journalPublishConfirm = document.getElementById('journal-publish-confirm');
let journalEditingId = '';
let reviewKey = '';
const privateReviewPhotoUrls = new Set();

const categoryLabels = { real_estate: 'Real estate / property', tourism_company: 'Tourism company', small_business: 'Small business' };
const businessSpecialtyLabels = { agency: 'Agency / brokerage', property_manager: 'Property management', developer: 'Developer', owner_operator: 'Owner / operator', tour_operator: 'Tour operator', local_guide: 'Local guide', destination_management: 'Destination management', adventure_operator: 'Adventure operator', transport: 'Transport / transfer', travel_planner: 'Travel planner', dining: 'Dining', wellness: 'Wellness', artisan_retail: 'Artisan / retail', food_producer: 'Food producer', cultural_venue: 'Cultural venue', local_service: 'Local service', other: 'Other specialty' };
const listingLabels = { stay: 'Stay / holiday rental', home: 'Home', villa: 'Villa / resort', project: 'Development / project', land: 'Land', guided_tour: 'Guided tour', culture: 'Culture & heritage', food_drink: 'Food & drink', nature_adventure: 'Nature / adventure', wellness: 'Wellness', transport: 'Transport', craft_retail: 'Craft / retail', workshop_class: 'Workshop / class', cultural_experience: 'Cultural experience', local_service: 'Local service', other: 'Other listing' };
const requestLabels = { new_business: 'New business profile', claim_profile: 'Claim-profile request' };

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = String(value);
  return node;
}
function setStatus(node, message, error = false) {
  node.textContent = message;
  node.className = `status${error ? ' error' : ''}`;
}
function formatDate(value) {
  if (!value) return 'time unavailable';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'time unavailable' : date.toLocaleString();
}
async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { Accept: 'application/json', Authorization: `Bearer ${reviewKey}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  });
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
function exportRecord(kind, record) {
  const payload = { recordType: kind, exportedAt: new Date().toISOString(), record };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = `luxentia-${kind}-${record.id}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  setStatus(queueStatus, `Exported ${kind.replaceAll('_', ' ')} as JSON.`);
}
function addRecordControls(card, kind, resource, record) {
  const controls = element('div', 'record-controls');
  const exportButton = element('button', 'quiet-button', 'Export JSON');
  exportButton.type = 'button';
  exportButton.setAttribute('aria-label', `Export ${kind.replaceAll('_', ' ')} as JSON`);
  exportButton.addEventListener('click', () => exportRecord(kind, record));
  const deleteButton = element('button', 'reject', 'Delete record');
  deleteButton.type = 'button';
  deleteButton.setAttribute('aria-label', `Delete ${kind.replaceAll('_', ' ')}`);
  deleteButton.addEventListener('click', () => deleteRecord(kind, resource, record));
  controls.append(exportButton, deleteButton);
  card.append(controls);
}
async function deleteRecord(kind, resource, record) {
  const recordName = record.business_name || record.company_name || record.name || record.destination || kind.replaceAll('_', ' ');
  const removesPublicProfile = resource === 'partner-submissions' && record.request_type === 'new_business' && record.status === 'approved';
  const legacyWarning = resource.startsWith('legacy-') ? ' This permanently removes the row from its original legacy table.' : '';
  const profileWarning = removesPublicProfile ? ' The approved public profile and its linked claim requests will also be removed.' : '';
  if (!window.confirm(`Permanently delete ${recordName}? This cannot be undone.${profileWarning}${legacyWarning}`)) return;
  setStatus(queueStatus, `Deleting ${kind.replaceAll('_', ' ')}…`);
  try {
    const result = await request(`/api/admin/${resource}/${encodeURIComponent(record.id)}`, {
      method: 'DELETE', body: JSON.stringify({ confirm: true }),
    });
    await loadQueue();
    const removedProfile = result.publicProfileRemoved ? ' The public profile and linked claims were removed.' : '';
    setStatus(queueStatus, `${kind.replaceAll('_', ' ')} deleted.${removedProfile}`);
  } catch (error) {
    setStatus(queueStatus, error.message, true);
  }
}
function setReviewerContext(result) {
  const email = result.reviewerEmail || 'not configured';
  const retention = result.retentionPolicy || 'no limit';
  reviewerIdentity.textContent = `Reviewer email on file: ${email}. The separate review key controls access; this page does not verify email ownership. Selected retention: ${retention}; no automatic purge.`;
}
function safeExternalLink(value, label) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    const link = element('a', '', label);
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  } catch { return null; }
}
function makeDetails(rows) {
  const dl = element('dl');
  for (const [label, value] of rows) {
    if (value === null || value === undefined || value === '') continue;
    dl.append(element('dt', '', label), element('dd', '', value));
  }
  return dl;
}
function renderItems(container, items, renderer, emptyMessage) {
  container.replaceChildren();
  if (!items.length) {
    container.append(element('p', 'empty', emptyMessage));
    return;
  }
  for (const item of items) container.append(renderer(item));
}
function safeApiPhotoPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return null;
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin || url.username || url.password || url.search || url.hash || !url.pathname.startsWith('/api/')) return null;
    return url.pathname;
  } catch { return null; }
}
async function loadPrivateReviewPhoto(path, image) {
  try {
    const response = await fetch(path, { headers: { Authorization: `Bearer ${reviewKey}`, Accept: 'image/jpeg, image/png, image/webp' } });
    if (!response.ok) throw new Error('Private photo preview is unavailable.');
    const objectUrl = URL.createObjectURL(await response.blob());
    privateReviewPhotoUrls.add(objectUrl);
    image.src = objectUrl;
  } catch {
    image.replaceWith(element('p', 'submission-meta', 'Private photo preview could not be loaded.'));
  }
}
function clearPrivateReviewPhotoUrls() {
  for (const objectUrl of privateReviewPhotoUrls) URL.revokeObjectURL(objectUrl);
  privateReviewPhotoUrls.clear();
}
function firstValue(record, keys) {
  for (const key of keys) if (record[key] !== undefined && record[key] !== null && record[key] !== '') return record[key];
  return '';
}
function makeVerifiedReview(review) {
  const card = element('article', 'submission verified-review');
  const head = element('div', 'submission-head');
  const titleWrap = element('div');
  const listing = firstValue(review, ['listingTitle', 'listing_title', 'listing_name', 'partner_business_name', 'business_name']) || 'Listing unavailable';
  titleWrap.append(element('h3', '', listing));
  titleWrap.append(element('p', 'submission-meta', `Submitted ${formatDate(firstValue(review, ['submitted_at', 'created_at', 'submittedAt', 'createdAt']))}`));
  head.append(titleWrap, element('span', 'badge', firstValue(review, ['status']) || verifiedReviewFilter.value));
  card.append(head);

  const ratings = review.ratings && typeof review.ratings === 'object' ? review.ratings : {};
  const ratingGrid = element('div', 'rating-grid');
  const ratingRows = [
    ['Overall', firstValue(review, ['rating', 'overall_rating']) || firstValue(ratings, ['overall', 'overall_rating', 'rating'])],
    ['Service', firstValue(review, ['serviceRating', 'service_rating']) || firstValue(ratings, ['service'])],
    ['Setting', firstValue(review, ['settingRating', 'setting_rating']) || firstValue(ratings, ['setting'])],
    ['Value', firstValue(review, ['valueRating', 'value_rating']) || firstValue(ratings, ['value'])],
    ['Atmosphere', firstValue(review, ['atmosphereRating', 'atmosphere_rating']) || firstValue(ratings, ['atmosphere'])],
  ];
  for (const [label, value] of ratingRows) {
    const cell = element('div', 'rating');
    cell.append(document.createTextNode(`${label} rating`), element('strong', '', value === '' ? '—' : `${value}/5`));
    ratingGrid.append(cell);
  }
  card.append(ratingGrid);
  card.append(makeDetails([
    ['Travel month', firstValue(review, ['travelMonth', 'travel_month', 'month_of_stay', 'stay_month']) || 'Not provided'],
    ['Trip type', firstValue(review, ['tripType', 'trip_type', 'travel_type']) || 'Not provided'],
  ]));
  const reviewText = firstValue(review, ['review_text', 'body', 'comment', 'text']);
  card.append(element('p', '', reviewText || 'No review text supplied.'));

  const photos = firstValue(review, ['photos', 'photo_paths', 'photo_urls']);
  const photoList = Array.isArray(photos) ? photos : [];
  const validPhotos = photoList.map((photo, index) => ({
    path: safeApiPhotoPath(typeof photo === 'string' ? photo : firstValue(photo || {}, ['path', 'url'])),
    altText: typeof photo === 'object' && photo ? firstValue(photo, ['altText', 'alt_text']) : `Verified review photo ${index + 1}`,
  })).filter(photo => photo.path);
  if (validPhotos.length) {
    const gallery = element('div', 'review-photos');
    for (const [index, photo] of validPhotos.entries()) {
      const image = document.createElement('img');
      image.alt = photo.altText || `Verified review photo ${index + 1}`;
      image.loading = 'lazy';
      gallery.append(image);
      loadPrivateReviewPhoto(photo.path, image);
    }
    card.append(gallery);
  } else if (Number(review.photoCount || review.photo_count || 0) > 0) {
    card.append(element('p', 'submission-meta', `${Number(review.photoCount || review.photo_count)} photo(s) attached. Private previews are unavailable until an approved storage binding is configured.`));
  } else if (photoList.length) {
    card.append(element('p', 'submission-meta', 'No photos with a validated same-origin API path are available to display.'));
  } else {
    card.append(element('p', 'submission-meta', 'No review photos submitted.'));
  }

  const flags = firstValue(review, ['flagReasons', 'auto_flag_reasons', 'automatic_flag_reasons', 'flag_reasons']);
  const flagList = Array.isArray(flags) ? flags : (flags ? [flags] : []);
  const flagText = flagList.map(reason => typeof reason === 'string' ? reason : firstValue(reason || {}, ['reason', 'label', 'code'])).filter(Boolean).join(' · ') || 'None';
  card.append(makeDetails([['Automatic flag reasons', flagText]]));
  const proof = review.proof_metadata && typeof review.proof_metadata === 'object' ? review.proof_metadata
    : review.proofMetadata && typeof review.proofMetadata === 'object' ? review.proofMetadata
      : review.verification && typeof review.verification === 'object' ? review.verification : {};
  const confirmationBy = firstValue(proof, ['confirmedBy', 'stay_confirmed_by']);
  const confirmationSummary = typeof confirmationBy === 'string' && confirmationBy.startsWith('host:')
    ? 'Host assertion recorded at invitation; independent check still required.'
    : confirmationBy === 'luxentia:reviewer' ? 'Luxentia invitation-time assertion; independent moderator check still required.'
      : confirmationBy || 'Not provided';
  const proofRows = [
    ['Proof type', firstValue(proof, ['method', 'type', 'proof_type']) || firstValue(review, ['proof_type']) || 'Not provided'],
    ['Invitation issued by', firstValue(proof, ['invitedBy', 'invited_by']) || 'Not provided'],
    ['Proof reference', proof.proofHashRecorded ? 'Reference hash recorded; the raw reference is not retained.' : 'Not provided'],
    ['Stay confirmation', confirmationSummary],
    ['Confirmation recorded', firstValue(proof, ['stayConfirmedAt', 'stay_confirmed_at']) ? formatDate(firstValue(proof, ['stayConfirmedAt', 'stay_confirmed_at'])) : 'Not provided'],
  ];
  if (proofRows.every(([, value]) => value === 'Not provided')) proofRows.push(['Proof metadata summary', 'No proof metadata supplied']);
  card.append(makeDetails(proofRows));
  card.append(element('p', 'review-proof-warning', 'An invitation or host assertion alone is not proof of a completed stay. Check the selected proof method with the approved business using its contact details on file, then enter the exact reference below. Luxentia stores only its hash; the raw reference is not retained.'));

  if ((review.status || verifiedReviewFilter.value) === 'pending') {
    const actions = element('div', 'review-actions');
    const noteField = element('div', 'field');
    const noteLabel = element('label', '', 'Private reviewer note');
    const note = document.createElement('textarea');
    note.maxLength = 500;
    note.placeholder = 'Optional internal moderation note.';
    noteLabel.append(note);
    noteField.append(noteLabel);
    const proofField = element('div', 'field');
    const proofLabel = element('label', '', 'Exact proof reference checked with the business');
    const proofReference = document.createElement('input');
    proofReference.type = 'text';
    proofReference.maxLength = 500;
    proofReference.autocomplete = 'off';
    proofReference.required = true;
    proofReference.setAttribute('aria-label', 'Exact stay proof reference checked with the business');
    proofLabel.append(proofReference);
    proofField.append(proofLabel);
    const confirmationLabel = element('label', 'approval-check');
    const confirmation = document.createElement('input');
    confirmation.type = 'checkbox';
    confirmationLabel.append(confirmation, document.createTextNode('I checked this exact reference with the approved business and independently confirmed that the stay was completed.'));
    const buttons = element('div', 'record-controls');
    const flag = element('button', 'quiet-button', 'Flag');
    const reject = element('button', 'reject', 'Reject');
    const approve = element('button', '', 'Approve verified review');
    for (const button of [flag, reject, approve]) button.type = 'button';
    flag.addEventListener('click', () => moderateVerifiedReview(review.id, 'flag', note.value, flag, buttons));
    reject.addEventListener('click', () => moderateVerifiedReview(review.id, 'reject', note.value, reject, buttons));
    approve.addEventListener('click', () => {
      if (proofReference.value.trim().length < 3 || !confirmation.checked) {
        setStatus(verifiedReviewStatus, 'Enter the exact proof reference and confirm that you checked it with the business and verified the completed stay.', true);
        (proofReference.value.trim().length < 3 ? proofReference : confirmation).focus();
        return;
      }
      if (!window.confirm('Approve this review as a verified completed stay? You must have checked the exact proof reference with the business; an invitation or host assertion alone is not proof.')) return;
      moderateVerifiedReview(review.id, 'approve', note.value, approve, buttons, true, proofReference.value.trim());
    });
    actions.append(noteField, proofField);
    actions.append(confirmationLabel);
    actions.append(buttons);
    buttons.append(flag, reject, approve);
    card.append(actions);
  }
  return card;
}
async function loadVerifiedReviewQueue() {
  clearPrivateReviewPhotoUrls();
  verifiedReviewQueue.replaceChildren(element('p', 'empty', 'Loading verified reviews…'));
  setStatus(verifiedReviewStatus, '');
  try {
    const result = await request(`/api/admin/reviews?status=${encodeURIComponent(verifiedReviewFilter.value)}`);
    const reviews = Array.isArray(result) ? result : (result.reviews || result.items || []);
    renderItems(verifiedReviewQueue, reviews, makeVerifiedReview, `No ${verifiedReviewFilter.value} verified reviews.`);
    setStatus(verifiedReviewStatus, reviews.length ? `${reviews.length} ${verifiedReviewFilter.value} verified review${reviews.length === 1 ? '' : 's'} shown.` : `No ${verifiedReviewFilter.value} verified reviews.`);
  } catch (error) {
    verifiedReviewQueue.replaceChildren();
    setStatus(verifiedReviewStatus, error.message, true);
    if (error.message.includes('review key') || error.message.includes('not configured')) lockQueue();
  }
}
async function moderateVerifiedReview(id, decision, reviewerNote, clickedButton, buttons, confirmCompletedStay = false, proofReference = '') {
  buttons.querySelectorAll('button').forEach(button => { button.disabled = true; });
  setStatus(verifiedReviewStatus, `Recording verified-review ${decision} decision…`);
  const body = decision === 'flag' ? { decision: 'flag' }
    : decision === 'approve' ? { decision: 'approve', confirmCompletedStay, proofReference, reviewerNote }
      : { decision: 'reject', reviewerNote };
  try {
    await request(`/api/admin/reviews/${encodeURIComponent(id)}/moderate`, { method: 'POST', body: JSON.stringify(body) });
    await loadVerifiedReviewQueue();
    setStatus(verifiedReviewStatus, `Verified review ${decision === 'flag' ? 'flagged' : `${decision}ed`}.`);
  } catch (error) {
    buttons.querySelectorAll('button').forEach(button => { button.disabled = false; });
    setStatus(verifiedReviewStatus, error.message, true);
  }
}
function makeHostInviteControls(submission) {
  const panel = element('section', 'host-access');
  panel.append(element('h4', '', 'Host account access'));
  panel.append(element('p', '', 'Issue a 48-hour private setup/reset link only after independently verifying the person with the business using its existing contact details. Deliver the link one-to-one; it contains a one-use credential.'));
  const issue = element('button', '', 'Issue / reissue private invite');
  issue.type = 'button';
  const result = element('div', 'host-invite-result');
  issue.addEventListener('click', async () => {
    if (!window.confirm(`Have you independently verified that the person is authorized to represent ${submission.business_name} using the business contact on file? This creates a private, 48-hour setup/reset link. When used, it replaces that host account password and ends its existing sessions.`)) return;
    issue.disabled = true;
    setStatus(queueStatus, 'Issuing the approved business a private, single-use host invitation…');
    result.replaceChildren();
    try {
      const invitation = await request('/api/admin/host-invites', {
        method: 'POST', body: JSON.stringify({ profileId: submission.id, verifiedContact: true }),
      });
      const label = element('label', '', `Send privately to ${invitation.email}; expires ${formatDate(invitation.expiresAt)}. Do not post this link in a public or shared group.`);
      const input = document.createElement('input'); input.type = 'text'; input.readOnly = true; input.value = invitation.inviteUrl; input.setAttribute('aria-label', 'One-time host invitation link');
      const copy = element('button', 'quiet-button', 'Copy one-time link'); copy.type = 'button';
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(input.value); setStatus(queueStatus, 'One-time link copied. Deliver it only to the verified business contact.'); }
        catch { input.focus(); input.select(); setStatus(queueStatus, 'Select and copy the one-time link, then deliver it only to the verified business contact.'); }
      });
      result.append(label, input, copy);
      setStatus(queueStatus, 'A single-use host link is ready. It is not emailed automatically and will disappear from this page when the queue is reloaded.');
    } catch (error) { setStatus(queueStatus, error.message, true); }
    finally { issue.disabled = false; }
  });
  panel.append(issue, result);
  return panel;
}
function makeSubmission(submission) {
  const card = element('article', 'submission');
  card.dataset.recordId = submission.id;
  const head = element('div', 'submission-head');
  const titleWrap = element('div');
  const title = element('h3', '', submission.business_name);
  const meta = element('p', 'submission-meta', `${requestLabels[submission.request_type] || 'Business request'} · ${categoryLabels[submission.business_category] || submission.business_category} · ${businessSpecialtyLabels[submission.business_specialty] || submission.business_specialty} · ${submission.destination} · submitted ${formatDate(submission.created_at)}`);
  titleWrap.append(title, meta);
  head.append(titleWrap, element('span', 'badge', submission.status.replaceAll('_', ' ')));
  card.append(head);

  if (submission.request_type === 'claim_profile') {
    card.append(element('p', 'claim-warning', 'Claim request: independently verify that this person is authorized to represent the business before approving. Approval updates the existing profile in place; host login access is a separate reviewer-issued invitation.'));
  }
  card.append(element('p', '', submission.business_description));
  card.append(makeDetails([
    ['Contact', `${submission.contact_name}${submission.contact_role ? ` · ${submission.contact_role}` : ''}`],
    ['Business country · private', submission.business_country],
    ['Private email', submission.contact_email],
    ['Private phone', submission.contact_phone],
    ['Business website', submission.website],
  ]));
  const profileLink = safeExternalLink(submission.claim_profile_url, 'Open the profile proposed for claim ↗');
  if (profileLink) card.append(profileLink);
  if (submission.listing_title) {
    const listing = element('section', 'listing-preview');
    listing.append(element('p', 'eyebrow', 'Proposed listing · not public until approved'));
    listing.append(element('h4', '', submission.listing_title));
    listing.append(element('p', 'submission-meta', `${categoryLabels[submission.listing_category] || submission.listing_category} · ${listingLabels[submission.listing_subcategory] || submission.listing_subcategory} · ${submission.listing_destination}`));
    if (submission.listing_detail) listing.append(element('p', '', submission.listing_detail));
    listing.append(element('p', '', submission.listing_description));
    card.append(listing);
  } else {
    card.append(element('p', 'submission-meta', 'Profile-only request; no listing was included.'));
  }
  if (submission.reviewer_note) card.append(element('p', '', `Previous private review note: ${submission.reviewer_note}`));
  if (submission.status === 'approved' && submission.request_type === 'new_business') card.append(makeHostInviteControls(submission));

  if (submission.status === 'pending_review') {
    const actions = element('div', 'review-actions');
    const noteField = element('div', 'field');
    const noteLabel = element('label', '', 'Private reviewer note');
    const note = document.createElement('textarea');
    note.maxLength = 500;
    note.placeholder = 'Optional note for the Luxentia team; never shown publicly.';
    noteLabel.append(note);
    noteField.append(noteLabel);
    const approve = element('button', '', submission.request_type === 'claim_profile' ? 'Verify claim & update profile' : 'Approve & publish');
    const reject = element('button', 'reject', 'Reject');
    approve.type = 'button';
    reject.type = 'button';
    approve.addEventListener('click', () => decidePartner(submission.id, 'approve', note.value, approve, reject, submission.request_type === 'claim_profile'));
    reject.addEventListener('click', () => decidePartner(submission.id, 'reject', note.value, reject, approve));
    actions.append(noteField, approve, reject);
    card.append(actions);
  }
  addRecordControls(card, 'business application', 'partner-submissions', submission);
  return card;
}
function makeInquiry(inquiry) {
  const card = element('article', 'submission');
  card.dataset.recordId = inquiry.id;
  const head = element('div', 'submission-head');
  const titleWrap = element('div');
  const listingInquiry = Boolean(inquiry.partner_id && inquiry.partner_business_name);
  const title = element('h3', '', listingInquiry ? `Listing inquiry · ${inquiry.partner_business_name}` : (inquiry.destination ? `Travel inquiry · ${inquiry.destination}` : 'Travel inquiry'));
  const meta = element('p', 'submission-meta', `${listingInquiry ? 'Sent through the public business directory · ' : ''}Received ${formatDate(inquiry.created_at)} · consent recorded ${formatDate(inquiry.consent_at)} · confirmation email: ${inquiry.confirmation_email_status || 'not attempted'}`);
  titleWrap.append(title, meta);
  head.append(titleWrap, element('span', 'badge', inquiry.status));
  card.append(head, makeDetails([
    ['Name', inquiry.name], ['Private email', inquiry.email], ['Destination / listing', inquiry.destination], ['For business', listingInquiry ? inquiry.partner_business_name : ''], ['Timing', inquiry.timing],
    ['Last reply sent', inquiry.reply_sent_at ? formatDate(inquiry.reply_sent_at) : 'No reply sent'],
  ]));
  if (inquiry.notes) card.append(element('p', '', inquiry.notes));
  const actions = element('div', 'review-actions inquiry-workflow');
  const ownerField = element('div', 'field');
  const ownerLabel = element('label', '', 'Assigned owner');
  const owner = document.createElement('input'); owner.maxLength = 120; owner.value = inquiry.assigned_owner || ''; owner.placeholder = 'Team member or owner';
  ownerLabel.append(owner); ownerField.append(ownerLabel);
  const statusField = element('div', 'field');
  const statusLabel = element('label', '', 'Inquiry status');
  const state = document.createElement('select');
  for (const [value, label] of [['new', 'New'], ['in_progress', 'In progress'], ['replied', 'Replied'], ['closed', 'Closed']]) {
    const option = document.createElement('option'); option.value = value; option.textContent = label;
    if (value === 'replied' && !inquiry.reply_sent_at) option.disabled = true;
    state.append(option);
  }
  state.value = inquiry.status || 'new'; statusLabel.append(state); statusField.append(statusLabel);
  const noteField = element('div', 'field');
  const noteLabel = element('label', '', 'Internal notes · private to Luxentia');
  const note = document.createElement('textarea'); note.maxLength = 2000; note.value = inquiry.internal_notes || inquiry.reviewer_note || '';
  note.placeholder = 'Add private context; never shown to the traveller or business.';
  noteLabel.append(note); noteField.append(noteLabel);
  const save = element('button', 'quiet-button', 'Save workflow'); save.type = 'button';
  save.addEventListener('click', () => updateInquiry(inquiry.id, state.value, owner.value, note.value, save, actions));
  actions.append(ownerField, statusField, noteField, save);
  card.append(actions);

  const replyForm = element('form', 'reply-form');
  const replyHeading = element('h4', '', 'Reply to traveller');
  const templateField = element('div', 'field');
  const templateLabel = element('label', '', 'Reply template');
  const template = document.createElement('select');
  for (const [value, label] of [['', 'Choose a starting point'], ['thanks', 'Thanks — we are following up'], ['question', 'Ask one more question']]) {
    const option = document.createElement('option'); option.value = value; option.textContent = label; template.append(option);
  }
  templateLabel.append(template); templateField.append(templateLabel);
  const subjectField = element('div', 'field'); const subjectLabel = element('label', '', 'Email subject');
  const subject = document.createElement('input'); subject.maxLength = 160; subject.value = `Re: Your Luxentia inquiry`;
  subjectLabel.append(subject); subjectField.append(subjectLabel);
  const bodyField = element('div', 'field'); const bodyLabel = element('label', '', 'Email reply');
  const replyBody = document.createElement('textarea'); replyBody.maxLength = 3000; replyBody.required = true; replyBody.minLength = 10;
  replyBody.placeholder = 'Choose a template, then review and edit it before sending.';
  bodyLabel.append(replyBody); bodyField.append(bodyLabel);
  template.addEventListener('change', () => {
    const firstName = (inquiry.name || '').split(/\s+/)[0] || 'there';
    const topic = inquiry.destination ? ` about ${inquiry.destination}` : '';
    if (template.value === 'thanks') replyBody.value = `Hello ${firstName},\n\nThank you for reaching out${topic}. We have your note and are following up. We’ll write again if we need more information.\n\nWarmly,\nLuxentia concierge`;
    else if (template.value === 'question') replyBody.value = `Hello ${firstName},\n\nThank you for reaching out${topic}. Could you share a little more detail so we can help with your question?\n\nWarmly,\nLuxentia concierge`;
  });
  const send = element('button', '', 'Send email reply'); send.type = 'submit';
  const replyStatus = element('p', 'status'); replyStatus.setAttribute('role', 'status'); replyStatus.setAttribute('aria-live', 'polite');
  replyForm.append(replyHeading, templateField, subjectField, bodyField, send, replyStatus);
  replyForm.addEventListener('submit', async event => {
    event.preventDefault(); if (!replyForm.reportValidity()) return;
    send.disabled = true; setStatus(replyStatus, 'Sending reply…');
    try {
      await request(`/api/admin/inquiries/${encodeURIComponent(inquiry.id)}/reply`, {
        method: 'POST', body: JSON.stringify({ subject: subject.value.trim(), body: replyBody.value.trim() }),
      });
      await loadQueue(); setStatus(queueStatus, 'Email reply sent; inquiry marked replied.');
    } catch (error) { setStatus(replyStatus, error.message, true); send.disabled = false; }
  });
  card.append(replyForm);
  if (listingInquiry && inquiry.partner_listing_id && inquiry.status === 'closed') {
    card.append(makeLuxentiaReviewInvite(inquiry));
  }
  addRecordControls(card, listingInquiry ? 'listing inquiry' : 'traveler inquiry', 'inquiries', inquiry);
  return card;
}
function makeProfileChange(change) {
  const card = element('article', 'submission');
  const head = element('div', 'submission-head');
  const titleWrap = element('div');
  titleWrap.append(element('h3', '', change.business_name || 'Approved business'),
    element('p', 'submission-meta', `Submitted ${formatDate(change.created_at)} · host account ${change.account_email || 'unavailable'}`));
  head.append(titleWrap, element('span', 'badge', 'pending review'));
  card.append(head);
  const values = change.changes || {};
  card.append(makeDetails([
    ['Proposed business name', values.businessName], ['Destination', values.destination], ['Website', values.website],
    ['Business description', values.businessDescription], ['Listing title', values.listingTitle],
    ['Listing type', values.listingSubcategory], ['Listing location', values.listingDestination],
    ['Listing details', values.listingDetail], ['Listing description', values.listingDescription],
    ['Host name', values.hostPersonName], ['Host portrait URL', values.hostPhotoUrl], ['Host story', values.hostStory],
    ['Local tip · verify before publication', values.localTip],
    ['Featured Profile · paid feature story', values.featuredStory], ['Featured Profile · external video link', values.featuredVideoUrl],
  ]));
  if (Number(values.photoLimit) > 3 || values.featuredStory || values.featuredVideoUrl) {
    card.append(element('p', 'claim-warning', 'Featured Profile paid-feature proposal. Confirm the active plan and review all content/media rights. This does not affect directory ranking, search order, verified-only review eligibility, or review visibility. Video is an external link only; no video is uploaded or embedded.'));
  }
  const photos = Array.isArray(values.photos) ? values.photos : [];
  if (photos.length) {
    card.append(element('p', 'submission-meta', 'Proposed gallery photos (verify source attribution and license before approval)'));
    const list = element('ul');
    for (const [index, photo] of photos.entries()) {
      const item = element('li');
      const link = safeExternalLink(photo.url, photo.altText || `Photo ${index + 1}`);
      if (link) item.append(link);
      item.append(document.createTextNode(` · ${photo.attribution || 'no attribution'} · `));
      const license = safeExternalLink(photo.licenseUrl, 'license');
      if (license) item.append(license);
      list.append(item);
    }
    card.append(list);
  }
  const actions = element('div', 'review-actions');
  const noteField = element('div', 'field');
  const label = element('label', '', 'Private reviewer note');
  const note = document.createElement('textarea'); note.maxLength = 500; note.placeholder = 'Optional note returned to the host.';
  label.append(note); noteField.append(label);
  const approve = element('button', '', 'Approve & publish changes'); approve.type = 'button';
  const reject = element('button', 'reject', 'Reject changes'); reject.type = 'button';
  approve.addEventListener('click', () => reviewProfileChange(change.id, 'approve', note.value, approve, reject));
  reject.addEventListener('click', () => reviewProfileChange(change.id, 'reject', note.value, reject, approve));
  actions.append(noteField, approve, reject); card.append(actions);
  return card;
}
async function reviewProfileChange(id, decision, reviewerNote, primary, secondary) {
  primary.disabled = true; secondary.disabled = true;
  setStatus(queueStatus, `${decision === 'approve' ? 'Approving' : 'Rejecting'} host profile change…`);
  try {
    await request(`/api/admin/partner-profile-changes/${encodeURIComponent(id)}/review`, {
      method: 'POST', body: JSON.stringify({ decision, reviewerNote }),
    });
    await loadQueue();
    setStatus(queueStatus, decision === 'approve' ? 'Host update approved and public records refreshed.' : 'Host update rejected; the public profile remains unchanged.');
  } catch (error) { primary.disabled = false; secondary.disabled = false; setStatus(queueStatus, error.message, true); }
}
async function loadAnalytics() {
  analyticsSummary.replaceChildren(element('p', 'empty', 'Loading aggregate event totals…'));
  try {
    const result = await request('/api/admin/analytics');
    const totals = Array.isArray(result.totals) ? result.totals : [];
    const events = ['search', 'save', 'inquiry', 'signup'];
    analyticsSummary.replaceChildren(...events.map(eventName => {
      const count = totals.filter(row => row.event_name === eventName).reduce((sum, row) => sum + Number(row.event_count || 0), 0);
      const card = element('div', 'analytics-total', `${eventName[0].toUpperCase()}${eventName.slice(1)} · last ${Number(result.periodDays || 90)} days`);
      card.append(element('strong', '', count)); return card;
    }));
    setStatus(analyticsStatus, 'Daily totals include only opted-in events and contain no visitor or account identifiers.');
  } catch (error) { analyticsSummary.replaceChildren(element('p', 'empty', error.message)); setStatus(analyticsStatus, error.message, true); }
}
function clearJournalForm() {
  journalEditingId = '';
  journalForm.reset();
  document.getElementById('journal-form-heading').textContent = 'New Journal draft';
  document.getElementById('journal-save').textContent = 'Save Journal article';
  journalPublishConfirm.required = false;
  setStatus(journalFormStatus, '');
}
function fillJournalForm(article) {
  journalEditingId = article.id;
  journalForm.elements.namedItem('title').value = article.title || '';
  journalForm.elements.namedItem('slug').value = article.slug || '';
  journalForm.elements.namedItem('type').value = article.type || 'guide';
  journalForm.elements.namedItem('destinationName').value = article.destinationName || '';
  journalForm.elements.namedItem('excerpt').value = article.excerpt || '';
  journalForm.elements.namedItem('bodyText').value = article.bodyText || '';
  journalForm.elements.namedItem('seoTitle').value = article.seoTitle || '';
  journalForm.elements.namedItem('seoDescription').value = article.seoDescription || '';
  journalForm.elements.namedItem('status').value = article.status || 'draft';
  document.getElementById('journal-placeholder').checked = article.isPlaceholder === true;
  journalPublishConfirm.checked = false;
  journalPublishConfirm.required = article.status === 'published';
  document.getElementById('journal-form-heading').textContent = `Edit Journal article · ${article.status}`;
  document.getElementById('journal-save').textContent = 'Save Journal article';
  document.getElementById('journal-form-heading').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  setStatus(journalFormStatus, `Editing “${article.title}”.`);
}
function renderJournalArticleAdmin(article) {
  const card = element('article', 'submission');
  const head = element('div', 'submission-head');
  head.append(element('h3', '', article.title || 'Untitled Journal article'), element('span', 'badge', article.status || 'draft'));
  card.append(head, element('p', 'submission-meta', `/journal/${article.slug || ''} · updated ${formatDate(article.updatedAt)}`));
  if (article.isPlaceholder) card.append(element('p', 'claim-warning', 'Sample/placeholder article · must remain private and cannot be published.'));
  if (article.status === 'published') card.append(element('p', 'submission-meta', 'Public canonical URL: https://luxentia.getluxentia.workers.dev/journal/' + article.slug));
  if (article.excerpt) card.append(element('p', '', article.excerpt));
  const edit = element('button', 'quiet-button', 'Edit article');
  edit.type = 'button';
  edit.addEventListener('click', () => fillJournalForm(article));
  card.append(edit);
  return card;
}
async function loadJournalArticles() {
  journalArticleQueue.replaceChildren(element('p', 'empty', 'Loading Journal articles…'));
  try {
    const result = await request('/api/admin/journal/articles?status=all');
    const articles = Array.isArray(result.articles) ? result.articles : [];
    if (!articles.length) journalArticleQueue.replaceChildren(element('p', 'empty', 'No Journal articles yet. Create a truthful draft; no sample articles are preloaded.'));
    else journalArticleQueue.replaceChildren(...articles.map(renderJournalArticleAdmin));
  } catch (error) {
    journalArticleQueue.replaceChildren(element('p', 'empty', error.message));
  }
}
async function saveJournalArticle(event) {
  event.preventDefault();
  const statusValue = journalForm.elements.namedItem('status').value;
  journalPublishConfirm.required = statusValue === 'published';
  if (statusValue === 'published' && (!journalPublishConfirm.checked || document.getElementById('journal-placeholder').checked)) {
    setStatus(journalFormStatus, 'Publishing needs explicit confirmation and cannot use sample/placeholder copy.', true);
    journalPublishConfirm.focus(); return;
  }
  const values = Object.fromEntries(new FormData(journalForm).entries());
  const title = String(values.title || '').trim();
  const excerpt = String(values.excerpt || '').trim();
  const payload = {
    slug: String(values.slug || '').trim() || title,
    type: values.type,
    title,
    excerpt,
    bodyText: values.bodyText,
    seoTitle: String(values.seoTitle || '').trim() || title,
    seoDescription: String(values.seoDescription || '').trim() || excerpt,
    destinationName: values.destinationName || '',
    status: statusValue,
    isPlaceholder: document.getElementById('journal-placeholder').checked,
    confirmPublish: statusValue === 'published' && journalPublishConfirm.checked,
  };
  const save = document.getElementById('journal-save');
  save.disabled = true;
  setStatus(journalFormStatus, statusValue === 'published' ? 'Publishing the checked article…' : 'Saving the private Journal draft…');
  try {
    await request(journalEditingId ? `/api/admin/journal/articles/${encodeURIComponent(journalEditingId)}` : '/api/admin/journal/articles', {
      method: journalEditingId ? 'PATCH' : 'POST', body: JSON.stringify(payload),
    });
    setStatus(journalFormStatus, statusValue === 'published' ? 'Article published on the public Journal.' : 'Journal article saved privately.');
    clearJournalForm();
    await loadJournalArticles();
  } catch (error) { setStatus(journalFormStatus, error.message, true); }
  finally { save.disabled = false; }
}
function makeLuxentiaReviewInvite(inquiry) {
  const form = element('form', 'review-actions');
  form.append(element('p', 'claim-warning', 'Luxentia may issue an invitation only after this inquiry converted into a completed stay. The one-time link is not proof; the approved host’s stay-proof attestation is still reviewed before publication.'));
  const methodLabel = element('label', '', 'Stay-proof method');
  const method = document.createElement('select'); method.required = true;
  for (const [value, label] of [['', 'Choose a proof method'], ['booking_reference', 'Booking reference'], ['host_stay_proof', 'Host-provided stay proof']]) {
    const option = document.createElement('option'); option.value = value; option.textContent = label; method.append(option);
  }
  methodLabel.append(method);
  const referenceLabel = element('label', '', 'Private proof reference (only a hash is retained)');
  const reference = document.createElement('input'); reference.type = 'text'; reference.maxLength = 500; reference.required = true; reference.autocomplete = 'off'; referenceLabel.append(reference);
  const confirmLabel = element('label', 'approval-check');
  const confirmation = document.createElement('input'); confirmation.type = 'checkbox'; confirmation.required = true;
  confirmLabel.append(confirmation, document.createTextNode('I confirm this inquiry converted into a completed stay and the business has confirmed the proof.'));
  const submit = element('button', '', 'Issue Luxentia review invitation'); submit.type = 'submit';
  const statusNode = element('p', 'status'); statusNode.setAttribute('role', 'status'); statusNode.setAttribute('aria-live', 'polite');
  form.append(methodLabel, referenceLabel, confirmLabel, submit, statusNode);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    submit.disabled = true;
    setStatus(statusNode, 'Issuing a one-time invitation…');
    try {
      const result = await request('/api/admin/review-invites', { method: 'POST', body: JSON.stringify({
        listingId: inquiry.partner_listing_id, inquiryId: inquiry.id, conversionConfirmed: true,
        proofMethod: method.value, proofReference: reference.value.trim(),
      }) });
      const output = element('div', 'host-invite-result');
      const label = element('label', '', `One-time link · expires ${formatDate(result.expiresAt)} · share privately.`);
      const input = document.createElement('input'); input.type = 'text'; input.readOnly = true; input.value = result.reviewUrl;
      const copy = element('button', 'quiet-button', 'Copy one-time link'); copy.type = 'button';
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(input.value); setStatus(statusNode, 'One-time link copied. Deliver it privately to the verified traveler.'); }
        catch { input.focus(); input.select(); setStatus(statusNode, 'Select and copy the link, then deliver it privately.'); }
      });
      output.append(label, input, copy, statusNode);
      form.replaceChildren(output);
      setStatus(statusNode, 'The invitation is ready. It is not emailed automatically, and it is not itself proof of a stay.');
    } catch (error) { setStatus(statusNode, error.message, true); submit.disabled = false; }
  });
  return form;
}
function makeLegacyApplication(application) {
  const card = element('article', 'submission');
  card.dataset.recordId = application.id;
  const head = element('div', 'submission-head');
  const titleWrap = element('div');
  const title = element('h3', '', application.company_name);
  const meta = element('p', 'submission-meta', `Legacy record · ${application.category} · submitted ${formatDate(application.submitted_at)}`);
  titleWrap.append(title, meta);
  head.append(titleWrap, element('span', 'badge', `original status: ${application.application_status}`));
  card.append(head, element('p', 'claim-warning', 'Legacy application: original status is read-only for moderation. Export/delete are separate privacy controls; deletion requires explicit confirmation.'));
  if (application.description) card.append(element('p', '', application.description));
  card.append(makeDetails([
    ['Contact', application.contact_name], ['Private email', application.contact_email], ['Private phone', application.contact_phone],
    ['Business website', application.website], ['Service area', application.service_area], ['Consent recorded', application.consent ? 'Yes' : 'No'],
  ]));
  addRecordControls(card, 'legacy business application', 'legacy-applications', application);
  return card;
}
function makeLegacyTripRequest(trip) {
  const card = element('article', 'submission');
  card.dataset.recordId = trip.id;
  const head = element('div', 'submission-head');
  const titleWrap = element('div');
  const title = element('h3', '', [trip.idea_title, trip.destination].filter(Boolean).join(' · ') || 'Legacy traveler request');
  const meta = element('p', 'submission-meta', `Legacy record · submitted ${formatDate(trip.submitted_at)}`);
  titleWrap.append(title, meta);
  head.append(titleWrap, element('span', 'badge', `original status: ${trip.request_status}`));
  card.append(head, element('p', 'claim-warning', 'Legacy traveler request: original status is read-only for moderation. Export/delete are separate privacy controls; deletion requires explicit confirmation.'));
  if (trip.message) card.append(element('p', '', trip.message));
  card.append(makeDetails([
    ['Traveler', trip.contact_name], ['Private email', trip.contact_email], ['Private phone', trip.contact_phone],
    ['Travel type', trip.travel_type], ['Travelers', trip.travelers], ['Dates', [trip.start_date, trip.end_date].filter(Boolean).join(' to ')],
    ['Age', trip.age], ['Gender', trip.gender], ['Home city', trip.home_city], ['Consent recorded', trip.consent ? 'Yes' : 'No'],
  ]));
  addRecordControls(card, 'legacy traveler request', 'legacy-trip-requests', trip);
  return card;
}
async function loadQueue() {
  submissionQueue.replaceChildren(element('p', 'empty', 'Loading business applications…'));
  inquiryQueue.replaceChildren(element('p', 'empty', 'Loading traveler inquiries…'));
  profileChangeQueue.replaceChildren(element('p', 'empty', 'Loading host profile changes…'));
  legacyApplicationQueue.replaceChildren(element('p', 'empty', 'Loading original applications…'));
  legacyTripQueue.replaceChildren(element('p', 'empty', 'Loading original traveler requests…'));
  void loadVerifiedReviewQueue();
  setStatus(queueStatus, '');
  try {
    const result = await request(`/api/admin/review-queue?partnerStatus=${encodeURIComponent(statusFilter.value)}`);
    setReviewerContext(result);
    renderItems(submissionQueue, result.submissions || [], makeSubmission, 'No business applications for this status.');
    renderItems(inquiryQueue, result.inquiries || [], makeInquiry, 'No traveler inquiries have been submitted.');
    renderItems(profileChangeQueue, result.profileChanges || [], makeProfileChange, 'No host profile changes are waiting for review.');
    renderItems(legacyApplicationQueue, result.legacyApplications || [], makeLegacyApplication, 'No legacy business applications.');
    renderItems(legacyTripQueue, result.legacyTripRequests || [], makeLegacyTripRequest, 'No legacy traveler requests.');
    void loadJournalArticles();
    const counts = [
      `${(result.submissions || []).length} business`, `${(result.inquiries || []).length} inquiries`, `${(result.profileChanges || []).length} host changes`,
      `${(result.legacyApplications || []).length} legacy business`, `${(result.legacyTripRequests || []).length} legacy travel`,
    ];
    setStatus(queueStatus, `${counts.join(' · ')} shown. Legacy statuses are read-only for moderation; privacy export/delete actions are separate.`);
  } catch (error) {
    for (const container of [submissionQueue, inquiryQueue, profileChangeQueue, legacyApplicationQueue, legacyTripQueue]) container.replaceChildren();
    setStatus(queueStatus, error.message, true);
    if (error.message.includes('review key') || error.message.includes('not configured')) lockQueue();
  }
}
async function decidePartner(id, decision, note, primaryButton, otherButton, isClaim = false) {
  primaryButton.disabled = true;
  otherButton.disabled = true;
  setStatus(queueStatus, decision === 'approve' ? (isClaim ? 'Applying the verified claim to the existing profile…' : 'Publishing the approved profile…') : 'Recording the review decision…');
  try {
    const result = await request(`/api/admin/partner-submissions/${encodeURIComponent(id)}/review`, {
      method: 'POST', body: JSON.stringify({ decision, reviewerNote: note }),
    });
    setStatus(queueStatus, decision === 'approve' ? (isClaim
      ? 'Verified claim applied. The existing profile was updated in place; its publication state was preserved.'
      : `Approved. Draft listing ${result.listingId || ''} is not public until separately published.`)
      : 'Rejected. The submission remains private and does not appear publicly.');
    await loadQueue();
  } catch (error) {
    primaryButton.disabled = false;
    otherButton.disabled = false;
    setStatus(queueStatus, error.message, true);
  }
}
async function updateInquiry(id, status, owner, note, button, actions) {
  button.disabled = true;
  actions.querySelectorAll('button').forEach(item => { item.disabled = true; });
  setStatus(queueStatus, 'Updating the private inquiry status…');
  try {
    await request(`/api/admin/inquiries/${encodeURIComponent(id)}/review`, {
      method: 'POST', body: JSON.stringify({ status, assignedOwner: owner, internalNotes: note }),
    });
    await loadQueue();
    setStatus(queueStatus, `Inquiry workflow saved as ${status.replaceAll('_', ' ')}. No reply email was sent by this save action.`);
  } catch (error) {
    actions.querySelectorAll('button').forEach(item => { item.disabled = false; });
    setStatus(queueStatus, error.message, true);
  }
}
function lockQueue() {
  reviewKey = '';
  reviewInput.value = '';
  reviewerIdentity.textContent = '';
  panel.hidden = true;
  loginForm.hidden = false;
  for (const container of [submissionQueue, inquiryQueue, profileChangeQueue, legacyApplicationQueue, legacyTripQueue, verifiedReviewQueue, analyticsSummary, journalArticleQueue]) container.replaceChildren();
  clearJournalForm();
  setStatus(verifiedReviewStatus, '');
}
loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  reviewKey = reviewInput.value;
  if (!reviewKey) return;
  loginButton.disabled = true;
  setStatus(loginStatus, 'Checking access…');
  try {
    const result = await request(`/api/admin/review-queue?partnerStatus=${encodeURIComponent(statusFilter.value)}`);
    loginForm.hidden = true;
    panel.hidden = false;
    reviewInput.value = '';
    setReviewerContext(result);
    renderItems(submissionQueue, result.submissions || [], makeSubmission, 'No business applications for this status.');
    renderItems(inquiryQueue, result.inquiries || [], makeInquiry, 'No traveler inquiries have been submitted.');
    renderItems(profileChangeQueue, result.profileChanges || [], makeProfileChange, 'No host profile changes are waiting for review.');
    renderItems(legacyApplicationQueue, result.legacyApplications || [], makeLegacyApplication, 'No legacy business applications.');
    renderItems(legacyTripQueue, result.legacyTripRequests || [], makeLegacyTripRequest, 'No legacy traveler requests.');
    void loadVerifiedReviewQueue();
    void loadAnalytics();
    void loadJournalArticles();
    setStatus(queueStatus, `${(result.submissions || []).length} business · ${(result.inquiries || []).length} inquiries · ${(result.profileChanges || []).length} host changes · ${(result.legacyApplications || []).length} legacy business · ${(result.legacyTripRequests || []).length} legacy travel shown.`);
    setStatus(loginStatus, '');
  } catch (error) {
    reviewKey = '';
    reviewInput.value = '';
    setStatus(loginStatus, error.message, true);
  } finally {
    loginButton.disabled = false;
  }
});
statusFilter.addEventListener('change', () => { if (reviewKey) loadQueue(); });
verifiedReviewFilter.addEventListener('change', () => { if (reviewKey) loadVerifiedReviewQueue(); });
document.getElementById('refresh-analytics').addEventListener('click', () => { if (reviewKey) loadAnalytics(); });
document.getElementById('refresh-journal').addEventListener('click', () => { if (reviewKey) loadJournalArticles(); });
document.getElementById('journal-clear').addEventListener('click', clearJournalForm);
journalForm.elements.namedItem('status').addEventListener('change', event => {
  journalPublishConfirm.required = event.target.value === 'published';
  journalPublishConfirm.checked = false;
});
journalForm.addEventListener('submit', saveJournalArticle);
document.getElementById('lock-queue').addEventListener('click', lockQueue);
window.addEventListener('pagehide', lockQueue);
