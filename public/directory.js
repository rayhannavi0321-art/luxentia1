const directory = document.getElementById('directory');
const categoryLabels = { real_estate: 'Real estate / property', tourism_company: 'Tourism company', small_business: 'Small business' };
const listingLabels = { stay: 'Stay / holiday rental', home: 'Home', villa: 'Villa / resort', project: 'Development / project', land: 'Land', guided_tour: 'Guided tour', culture: 'Culture & heritage', food_drink: 'Food & drink', nature_adventure: 'Nature / adventure', wellness: 'Wellness', transport: 'Transport', craft_retail: 'Craft / retail', workshop_class: 'Workshop / class', cultural_experience: 'Cultural experience', dining: 'Dining', local_service: 'Local service', other: 'Other listing' };
function make(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = String(value);
  return node;
}
function field(id, labelText, type, options = {}) {
  const wrapper = make('div', 'field');
  const label = make('label', '', labelText);
  label.htmlFor = id;
  const control = type === 'textarea' ? document.createElement('textarea') : document.createElement('input');
  control.id = id;
  control.name = options.name || id;
  if (type !== 'textarea') control.type = type;
  control.maxLength = options.maxLength || 1500;
  if (options.autocomplete) control.autocomplete = options.autocomplete;
  if (options.required) control.required = true;
  wrapper.append(label, control);
  return wrapper;
}
function cardFor(listing) {
  const card = make('article', 'card');
  card.dataset.listingId = listing.id;
  card.id = `listing-${listing.id}`;
  card.append(make('p', 'eyebrow', categoryLabels[listing.business_category] || 'Approved business'));
  card.append(make('h2', '', listing.business_name));
  card.append(make('p', 'meta', [listing.business_specialty, listing.destination].filter(Boolean).join(' · ')));
  card.append(make('p', '', listing.business_description));
  const offer = make('div', 'offer');
  offer.append(make('h3', '', listing.listing_title));
  offer.append(make('p', 'offer-meta', [listingLabels[listing.listing_subcategory] || 'Listing', listing.listing_destination].filter(Boolean).join(' · ')));
  if (listing.listing_detail) offer.append(make('p', '', listing.listing_detail));
  if (listing.listing_description) offer.append(make('p', '', listing.listing_description));
  card.append(offer);
  const form = make('form', 'form');
  const formHeading = make('h3', '', `Ask ${listing.business_name}`);
  const intro = make('p', '', 'Your name, email, optional timing answer and message will be shared with this business and available to authorized Luxentia reviewers. No email alert, availability check or booking is created.');
  form.append(formHeading, intro);
  const suffix = listing.id;
  form.append(field(`name-${suffix}`, 'Your name', 'text', { name: 'name', maxLength: 80, autocomplete: 'name', required: true }));
  form.append(field(`email-${suffix}`, 'Email address', 'email', { name: 'email', maxLength: 254, autocomplete: 'email', required: true }));
  const timing = document.createElement('div');
  timing.className = 'field';
  const timingLabel = make('label', '', 'When are you considering?');
  timingLabel.htmlFor = `timing-${suffix}`;
  const timingControl = document.createElement('select');
  timingControl.id = `timing-${suffix}`;
  timingControl.name = 'timing';
  for (const [value, label] of [['', 'Choose a time (optional)'], ['Flexible', 'Flexible'], ['Next 3 months', 'In the next 3 months'], ['3–6 months', 'In 3–6 months'], ['Just dreaming', 'Just dreaming for now']]) {
    const option = document.createElement('option'); option.value = value; option.textContent = label; timingControl.append(option);
  }
  timing.append(timingLabel, timingControl);
  form.append(timing, field(`message-${suffix}`, 'Your message', 'textarea', { name: 'notes', maxLength: 1500, required: true }));
  const honeypot = make('div', 'honeypot');
  const botLabel = make('label', '', 'Leave this field empty');
  botLabel.htmlFor = `website-${suffix}`;
  const bot = document.createElement('input'); bot.id = `website-${suffix}`; bot.name = 'websiteHoneypot'; bot.autocomplete = 'off';
  honeypot.append(botLabel, bot); form.append(honeypot);
  const consent = make('label', 'consent');
  const check = document.createElement('input'); check.type = 'checkbox'; check.name = 'consent'; check.required = true;
  consent.append(check, make('span', '', `I agree to share my contact details, optional timing answer and message with ${listing.business_name} for this inquiry, and with authorized Luxentia reviewers for safe handling. Privacy questions can be sent to Luxentia using the contact link.`));
  form.append(consent);
  const privacy = make('a', '', 'Privacy contact ↗'); privacy.href = 'mailto:rayhanpatel9898@gmail.com?subject=Privacy%20question';
  form.append(privacy);
  const submit = make('button', 'button', 'Send private inquiry →'); submit.type = 'submit'; form.append(submit);
  const status = make('p', 'status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); form.append(status);
  let submissionKey = crypto.randomUUID();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    submit.disabled = true;
    status.textContent = 'Sending to the private host account…';
    status.className = 'status';
    const formData = new FormData(form);
    const payload = Object.fromEntries(formData.entries());
    payload.consent = check.checked;
    payload.submissionKey = submissionKey;
    try {
      const response = await fetch(`/api/listings/${encodeURIComponent(listing.id)}/inquiries`, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      let result = {};
      try { result = await response.json(); } catch {}
      if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
      window.LuxentiaAnalytics?.track('inquiry', 'listing');
      form.reset();
      const emailNote = result.emailConfirmation === 'sent' ? ' Receipt email sent.' : ' No receipt email was sent in this local build.';
      status.textContent = `${result.message || 'Your inquiry is in the host account.'}${result.reference ? ` Reference: ${result.reference}.` : ''}${emailNote}`;
      status.className = 'status';
      submissionKey = crypto.randomUUID();
    } catch (error) {
      status.textContent = error.message || 'The inquiry could not be sent. Please try again.';
      status.className = 'status error';
    } finally { submit.disabled = false; }
  });
  card.append(form);
  return card;
}

async function loadDirectory() {
  const serverRendered = directory.dataset.serverRendered === 'true';
  try {
    const response = await fetch('/api/listings', { headers: { Accept: 'application/json' } });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The directory is unavailable.');
    const listings = Array.isArray(result.listings) ? result.listings : [];
    if (!listings.length) {
      if (!serverRendered) directory.replaceChildren(make('p', 'empty', 'No approved, non-placeholder listings are published yet. Sample records remain clearly marked and are not public offers.'));
      return;
    }
    directory.replaceChildren(...listings.map(cardFor));
    const selectedId = new URLSearchParams(location.search).get('listing');
    if (selectedId && /^[a-f0-9-]{36}$/i.test(selectedId)) {
      const selected = document.getElementById(`listing-${selectedId}`);
      if (selected) { selected.classList.add('highlight'); selected.scrollIntoView({ block: 'start' }); }
    }
  } catch (error) {
    if (!serverRendered) directory.replaceChildren(make('p', 'empty', error.message || 'The directory could not load. Please refresh the page.'));
  }
}
loadDirectory();
