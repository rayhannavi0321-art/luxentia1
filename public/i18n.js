import { enMessages } from './translations/en.js';

export const DEFAULT_LOCALE = 'en';
export const DEFAULT_CURRENCY = 'INR';

// Display-format examples only. This list does not mean that Luxentia accepts,
// converts, or can pay out in any of these currencies.
export const CURRENCIES_FOR_DISPLAY = Object.freeze([
  Object.freeze({ code: 'INR', messageKey: 'currency.inr' }),
  Object.freeze({ code: 'USD', messageKey: 'currency.usd' }),
  Object.freeze({ code: 'OMR', messageKey: 'currency.omr' }),
  Object.freeze({ code: 'EUR', messageKey: 'currency.eur' }),
  Object.freeze({ code: 'GBP', messageKey: 'currency.gbp' }),
]);

const catalogs = Object.freeze({ en: enMessages });
const currencyCodes = new Set(CURRENCIES_FOR_DISPLAY.map(({ code }) => code));

function canonicalLocale(locale) {
  if (locale == null || locale === '') return DEFAULT_LOCALE;
  if (typeof locale !== 'string') throw new TypeError('Locale must be a string.');
  try {
    return Intl.getCanonicalLocales(locale)[0] || DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

function languageOf(locale) {
  return canonicalLocale(locale).split('-')[0].toLowerCase();
}

/** Resolve a translation catalog, falling back to English until other catalogs exist. */
export function resolveTranslationLocale(locale = DEFAULT_LOCALE) {
  const language = languageOf(locale);
  return Object.hasOwn(catalogs, language) ? language : DEFAULT_LOCALE;
}

/** Keep English regional formatting (for example en-IN), but safely fall back for other languages. */
export function resolveFormattingLocale(locale = DEFAULT_LOCALE) {
  const canonical = canonicalLocale(locale);
  return languageOf(canonical) === 'en' ? canonical : DEFAULT_LOCALE;
}

/** Return a translated message, preserving missing keys and unresolved placeholders visibly. */
export function translate(key, values = {}, locale = DEFAULT_LOCALE) {
  if (typeof key !== 'string' || key.length === 0) {
    throw new TypeError('Translation key must be a non-empty string.');
  }
  if (values === null || typeof values !== 'object' || Array.isArray(values)) {
    throw new TypeError('Translation values must be an object.');
  }

  const catalog = catalogs[resolveTranslationLocale(locale)];
  const message = catalog[key];
  if (typeof message !== 'string') return key;

  return message.replace(/\{([a-zA-Z0-9_]+)\}/g, (placeholder, name) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

function assertFiniteNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError('Value must be a finite number.');
  }
  return value;
}

/** Format a number using the requested English locale (or English fallback). */
export function formatNumber(value, options = {}) {
  assertFiniteNumber(value);
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Number format options must be an object.');
  }
  const { locale = DEFAULT_LOCALE, ...numberOptions } = options;
  return new Intl.NumberFormat(resolveFormattingLocale(locale), numberOptions).format(value);
}

/**
 * Format an amount already denominated in `currency`; this function never converts it.
 * Only currencies explicitly listed for display are accepted.
 */
export function formatCurrency(amount, currency, options = {}) {
  assertFiniteNumber(amount);
  if (typeof currency !== 'string' || !/^[a-z]{3}$/i.test(currency)) {
    throw new TypeError('Currency must be a three-letter currency code.');
  }
  const code = currency.toUpperCase();
  if (!currencyCodes.has(code)) {
    throw new RangeError(`Currency is not configured for display: ${code}`);
  }
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Currency format options must be an object.');
  }
  const { locale = DEFAULT_LOCALE, ...numberOptions } = options;
  return new Intl.NumberFormat(resolveFormattingLocale(locale), {
    ...numberOptions,
    style: 'currency',
    currency: code,
  }).format(amount);
}

/** Format a Date or date-compatible value without applying a hidden time-zone conversion. */
export function formatDate(value, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Date format options must be an object.');
  }
  const { locale = DEFAULT_LOCALE, ...dateOptions } = options;
  const date = value instanceof Date ? new Date(value.valueOf()) : new Date(value);
  if (Number.isNaN(date.valueOf())) throw new TypeError('Value must be a valid date.');
  return new Intl.DateTimeFormat(resolveFormattingLocale(locale), dateOptions).format(date);
}
