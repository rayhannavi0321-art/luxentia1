const form = document.getElementById('contact-form');
const status = document.getElementById('contact-status');
const submit = form.querySelector('button[type="submit"]');
const contextNote = document.getElementById('listing-context');
const destinationField = document.getElementById('contact-destination');
const messageField = form.elements.namedItem('notes');
const params = new URLSearchParams(window.location.search);
const cleanParam = (name, max) => (params.get(name) || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const inquiryDestination = cleanParam('destination', 100) || 'General contact';
const inquiryListing = cleanParam('listing', 150);
const inquirySlug = cleanParam('listingSlug', 100);
const listingContext = inquiryListing
  ? `I’d like to ask about ${inquiryListing}${inquirySlug ? ` (Luxentia listing: ${inquirySlug})` : ''}.`
  : '';
let submissionKey = crypto.randomUUID();

destinationField.value = inquiryDestination;
if (listingContext) {
  contextNote.textContent = `Your note will be about “${inquiryListing}” in ${inquiryDestination}. You can edit the message below; it will be sent to Luxentia’s private review queue, not automatically to the provider.`;
  contextNote.hidden = false;
  messageField.value = listingContext;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const payload = Object.fromEntries(new FormData(form).entries());
  payload.consent = form.elements.namedItem('consent').checked;
  payload.submissionKey = submissionKey;
  submit.disabled = true;
  status.dataset.tone = 'normal';
  status.textContent = 'Sending your note to Luxentia’s private review queue…';
  try {
    const response = await fetch('/api/inquiries', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    let result = {};
    try { result = await response.json(); } catch {}
    if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
    window.LuxentiaAnalytics?.track('inquiry', 'contact');
    form.reset();
    destinationField.value = inquiryDestination;
    if (listingContext) messageField.value = listingContext;
    status.dataset.tone = 'normal';
    const emailNote = result.emailConfirmation === 'sent'
      ? ' A receipt email was sent.'
      : ' No receipt email was sent in this local build.';
    status.textContent = `${result.message || 'Thank you. Your note has been recorded.'}${result.reference ? ` Reference: ${result.reference}.` : ''}${emailNote}`;
    submissionKey = crypto.randomUUID();
  } catch (error) {
    status.dataset.tone = 'error';
    status.textContent = error.message || 'Your note could not be sent. Please try again.';
  } finally {
    submit.disabled = false;
  }
});
