const form = document.getElementById('partner-form');
const requestType = document.getElementById('request-type');
const businessCategory = document.getElementById('business-category');
const businessSpecialty = document.getElementById('business-specialty');
const businessSpecialtyLabel = document.getElementById('business-specialty-label');
const businessSpecialtyHelp = document.getElementById('business-specialty-help');
const listingSubcategory = document.getElementById('listing-subcategory');
const listingSubcategoryLabel = document.getElementById('listing-subcategory-label');
const listingSubcategoryHelp = document.getElementById('listing-subcategory-help');
const listingDetail = document.getElementById('listing-detail');
const listingDetailLabel = document.getElementById('listing-detail-label');
const listingDetailHelp = document.getElementById('listing-detail-help');
const claimField = document.getElementById('claim-field');
const claimUrl = document.getElementById('claim-profile-url');
const statusNode = document.getElementById('form-status');
const submitButton = document.getElementById('partner-submit');
const listingFeeNote = document.getElementById('listing-fee-note');

async function loadHostProgramStatus() {
  if (!listingFeeNote) return;
  try {
    const response = await fetch('/api/host-program', { headers: { Accept: 'application/json' } });
    if (!response.ok) return;
    const program = await response.json();
    const term = Number.isInteger(program.termMonths) && program.termMonths > 0 ? program.termMonths : 12;
    if (Number.isFinite(program.listingFeeInr) && program.listingFeeInr > 0) {
      const price = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(program.listingFeeInr);
      listingFeeNote.textContent = `Applications are free. A planned one-time listing price of ${price} for ${term} months is configured in INR, but international checkout is not active and no payment is due or collected now. Foreign-currency conversion can only be offered after an eligible payment provider is approved and configured.`;
    } else {
      listingFeeNote.textContent = 'Applications are free. Listing pricing has not been set and international checkout is not active, so Luxentia will not charge you through this form. Any future INR listing price and supported currency conversion will be shown clearly before payment is enabled.';
    }
  } catch {
    // Keep the truthful static state if the optional status endpoint is unavailable.
  }
}

const segments = {
  real_estate: {
    businessLabel: 'Real-estate role',
    businessHelp: 'Choose how your property business operates.',
    businessOptions: [['agency', 'Agency / brokerage'], ['property_manager', 'Property management'], ['developer', 'Developer'], ['owner_operator', 'Owner / operator'], ['other', 'Other']],
    listingLabel: 'Property listing type',
    listingHelp: 'Choose the closest property category.',
    listingOptions: [['stay', 'Stay / holiday rental'], ['home', 'Home'], ['villa', 'Villa / resort'], ['project', 'Development / project'], ['land', 'Land'], ['other', 'Other property listing']],
    detailLabel: 'Property highlights',
    detailPlaceholder: 'Describe distinctive features using a city or region only.',
    detailHelp: 'Do not include an exact private address, price, transaction terms or live availability.',
  },
  tourism_company: {
    businessLabel: 'Tourism-company specialty',
    businessHelp: 'Choose the closest service your company provides.',
    businessOptions: [['tour_operator', 'Tour operator'], ['local_guide', 'Local guide'], ['destination_management', 'Destination management'], ['adventure_operator', 'Adventure operator'], ['transport', 'Transport / transfer'], ['travel_planner', 'Travel planner'], ['other', 'Other tourism company']],
    listingLabel: 'Tourism listing type',
    listingHelp: 'Choose the closest type of tourism offering.',
    listingOptions: [['guided_tour', 'Guided tour'], ['culture', 'Culture & heritage'], ['food_drink', 'Food & drink'], ['nature_adventure', 'Nature / adventure'], ['wellness', 'Wellness'], ['transport', 'Transport'], ['other', 'Other tourism offering']],
    detailLabel: 'What a guest can expect',
    detailPlaceholder: 'Share typical duration, group style or experience format.',
    detailHelp: 'Do not include dates, live availability, rates or guest information.',
  },
  small_business: {
    businessLabel: 'Local-business specialty',
    businessHelp: 'Choose the closest type of local business.',
    businessOptions: [['dining', 'Dining'], ['wellness', 'Wellness'], ['artisan_retail', 'Artisan / retail'], ['food_producer', 'Food producer'], ['cultural_venue', 'Cultural venue'], ['local_service', 'Local service'], ['other', 'Other small business']],
    listingLabel: 'Local listing type',
    listingHelp: 'Choose the closest product, service or experience type.',
    listingOptions: [['dining', 'Dining'], ['wellness', 'Wellness'], ['craft_retail', 'Craft / retail'], ['food_drink', 'Food & drink'], ['workshop_class', 'Workshop / class'], ['cultural_experience', 'Cultural experience'], ['local_service', 'Local service'], ['other', 'Other local listing']],
    detailLabel: 'Signature product or service',
    detailPlaceholder: 'Describe a distinctive product, service or moment that visitors can discover.',
    detailHelp: 'Do not add prices, guest details or real-time availability.',
  },
};

function setOptions(select, placeholder, choices) {
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = placeholder;
  select.replaceChildren(empty, ...choices.map(([value, label]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    return option;
  }));
}

function configureCategory() {
  const config = segments[businessCategory.value];
  setOptions(businessSpecialty, config ? 'Choose a specialty' : 'Choose a business type first', config?.businessOptions || []);
  setOptions(listingSubcategory, config ? 'Choose a listing type (if submitting one)' : 'Choose a business type first', config?.listingOptions || []);
  businessSpecialtyLabel.textContent = config?.businessLabel || 'Business specialty';
  businessSpecialtyHelp.textContent = config?.businessHelp || 'Choose the closest fit for your business.';
  listingSubcategoryLabel.textContent = config?.listingLabel || 'Listing type';
  listingSubcategoryHelp.textContent = config?.listingHelp || 'Choose the closest type for your proposed listing.';
  listingDetailLabel.textContent = config?.detailLabel || 'Category-specific detail';
  listingDetail.placeholder = config?.detailPlaceholder || 'Choose a business type first to see what details are useful.';
  listingDetailHelp.textContent = config?.detailHelp || 'No prices, exact private addresses, or live availability.';
}

function updateClaimField() {
  const claiming = requestType.value === 'claim_profile';
  claimField.hidden = !claiming;
  claimUrl.required = claiming;
  if (!claiming) claimUrl.value = '';
}

businessCategory.addEventListener('change', configureCategory);
requestType.addEventListener('change', updateClaimField);
configureCategory();
updateClaimField();
loadHostProgramStatus();

async function prefillClaim(profileId) {
  if (!/^[a-f0-9-]{36}$/i.test(profileId)) {
    statusNode.textContent = 'That profile link is not valid. Open a published Luxentia profile and use its claim link.';
    statusNode.className = 'form-status error';
    return;
  }
  requestType.value = 'claim_profile';
  updateClaimField();
  claimUrl.value = `${window.location.origin}/#partner-${profileId}`;
  statusNode.textContent = 'Loading the published profile…';
  try {
    const response = await fetch('/api/partners', { headers: { Accept: 'application/json' } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The profile could not be loaded.');
    const profile = (data.profiles || []).find(item => item.id === profileId);
    if (!profile) {
      requestType.value = 'new_business';
      updateClaimField();
      throw new Error('That profile is no longer in the public directory. Choose a new profile request instead.');
    }
    form.elements.namedItem('businessName').value = profile.business_name || '';
    businessCategory.value = profile.business_category || '';
    configureCategory();
    businessSpecialty.value = profile.business_specialty || '';
    form.elements.namedItem('destination').value = profile.destination || '';
    form.elements.namedItem('businessWebsite').value = profile.website || '';
    form.elements.namedItem('businessDescription').value = profile.business_description || '';
    form.elements.namedItem('listingTitle').value = profile.listing_title || '';
    listingSubcategory.value = profile.listing_subcategory || '';
    form.elements.namedItem('listingDestination').value = profile.listing_destination || '';
    listingDetail.value = profile.listing_detail || '';
    form.elements.namedItem('listingDescription').value = profile.listing_description || '';
    statusNode.textContent = 'Published profile details are prefilled. Check them, add your private contact details, then send the claim request for human verification.';
    statusNode.className = 'form-status';
    document.getElementById('apply').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    statusNode.textContent = error.message || 'The profile could not be loaded.';
    statusNode.className = 'form-status error';
  }
}

const claimProfileId = new URLSearchParams(window.location.search).get('claim');
if (claimProfileId) prefillClaim(claimProfileId);

form.addEventListener('submit', async event => {
  event.preventDefault();
  statusNode.textContent = '';
  statusNode.className = 'form-status';
  if (!form.reportValidity()) return;

  const values = new FormData(form);
  const payload = Object.fromEntries(values.entries());
  payload.consent = form.elements.namedItem('consent').checked;
  const listingFields = ['listingTitle', 'listingSubcategory', 'listingDestination', 'listingDetail', 'listingDescription'];
  const hasListing = listingFields.some(key => String(payload[key] || '').trim());
  if (hasListing && (!payload.listingTitle.trim() || !payload.listingSubcategory || payload.listingDetail.trim().length < 20 || payload.listingDescription.trim().length < 40)) {
    statusNode.textContent = 'For a first listing, include its title, the category-specific listing type and detail, and a description of at least 40 characters. Or leave all listing fields blank to send a profile request only.';
    statusNode.classList.add('error');
    document.getElementById('listing-title').focus();
    return;
  }

  submitButton.disabled = true;
  submitButton.textContent = 'Sending for review…';
  form.classList.add('is-loading');
  try {
    const response = await fetch('/api/partner-submissions', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    let result = {};
    try { result = await response.json(); } catch {}
    if (!response.ok) throw new Error(result.error || 'We could not send this request. Please try again.');
    form.reset();
    configureCategory();
    updateClaimField();
    statusNode.textContent = `${result.message || 'Your request is in the review queue.'} Reference: ${result.reference || 'received'}.`;
    statusNode.className = 'form-status success';
    statusNode.focus();
  } catch (error) {
    statusNode.textContent = error.message || 'We could not send this request just now. Please try again.';
    statusNode.classList.add('error');
  } finally {
    submitButton.disabled = false;
    submitButton.innerHTML = 'Submit free application <span aria-hidden="true">→</span>';
    form.classList.remove('is-loading');
  }
});
