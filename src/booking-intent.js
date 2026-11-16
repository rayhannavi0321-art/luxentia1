const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SUPPORTED_TYPES = new Set(['stay', 'experience', 'dining', 'tour']);

function validDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validPartySize(value) {
  return typeof value === 'string' && /^(?:[1-9]|1\d|20)$/.test(value);
}

function cleanMessage(value) {
  return typeof value === 'string'
    ? value.trim().replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, 1300)
    : '';
}

export function buildListingInquiryNotes({
  listingType,
  checkIn = '',
  checkOut = '',
  preferredDate = '',
  partySize = '',
  message = '',
  today = new Date().toISOString().slice(0, 10),
}) {
  const travelerMessage = cleanMessage(message);
  if (travelerMessage.length < 15) {
    return { ok: false, error: 'Please add a message of at least 15 characters.' };
  }

  const hasTripDetails = Boolean(checkIn || checkOut || preferredDate || partySize);
  if (!hasTripDetails) return { ok: true, notes: travelerMessage, hasTripDetails: false };
  if (!SUPPORTED_TYPES.has(listingType)) {
    return { ok: false, error: 'Trip details cannot be attached to this listing.' };
  }

  let tripDetails;
  if (listingType === 'stay') {
    if (preferredDate) return { ok: false, error: 'For a stay, use check-in and check-out dates.' };
    if (!checkIn || !checkOut || !partySize) {
      return { ok: false, error: 'For a stay request, provide check-in, check-out, and guest count together, or leave all three blank.' };
    }
    if (!validDate(checkIn) || !validDate(checkOut) || !validDate(today) || checkIn < today || checkOut <= checkIn) {
      return { ok: false, error: 'Enter valid future check-in and check-out dates, with check-out after check-in.' };
    }
    if (!validPartySize(partySize)) return { ok: false, error: 'Guest count must be between 1 and 20.' };
    tripDetails = `Requested stay dates (not availability): check-in ${checkIn}; check-out ${checkOut}; guests ${partySize}.`;
  } else {
    if (checkIn || checkOut) return { ok: false, error: 'For this listing, use a preferred date and party size.' };
    if (!preferredDate || !partySize) {
      return { ok: false, error: 'For a date request, provide both a preferred date and party size, or leave both blank.' };
    }
    if (!validDate(preferredDate) || !validDate(today) || preferredDate < today) {
      return { ok: false, error: 'Enter a valid preferred date that is today or later.' };
    }
    if (!validPartySize(partySize)) return { ok: false, error: 'Party size must be between 1 and 20.' };
    tripDetails = `Requested date (not availability): ${preferredDate}; party size ${partySize}.`;
  }

  return {
    ok: true,
    notes: `${tripDetails}\n\nTraveler message: ${travelerMessage}`,
    hasTripDetails: true,
  };
}
