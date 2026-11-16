import assert from 'node:assert/strict';
import {
  CURRENCIES_FOR_DISPLAY,
  DEFAULT_CURRENCY,
  DEFAULT_LOCALE,
  formatCurrency,
  formatDate,
  formatNumber,
  resolveFormattingLocale,
  resolveTranslationLocale,
  translate,
} from '../public/i18n.js';

assert.equal(DEFAULT_LOCALE, 'en');
assert.equal(DEFAULT_CURRENCY, 'INR');
assert.deepEqual(CURRENCIES_FOR_DISPLAY.map(({ code }) => code), ['INR', 'USD', 'OMR', 'EUR', 'GBP']);
assert.ok(Object.isFrozen(CURRENCIES_FOR_DISPLAY));
assert.ok(CURRENCIES_FOR_DISPLAY.every(Object.isFrozen));

assert.equal(translate('brand.tagline'), 'A finer way to wander');
assert.equal(translate('brand.name', {}, 'en-IN'), 'Luxentia');
assert.equal(resolveTranslationLocale('en-GB'), 'en');
assert.equal(resolveTranslationLocale('hi-IN'), 'en', 'Untranslated languages fall back to the English catalog.');
assert.equal(resolveFormattingLocale('en-IN'), 'en-IN', 'English regional formatting preferences are preserved.');
assert.equal(resolveFormattingLocale('hi-IN'), 'en', 'Unsupported language formatting falls back to English.');
assert.equal(resolveFormattingLocale('not_a_locale'), 'en', 'Malformed locale tags fail safely to English.');
assert.equal(translate('trip.dayLabel', { day: 3 }), 'Day 3');
assert.equal(translate('trip.savedCount', { count: 4 }), 'Saved places: 4');
assert.equal(translate('trip.dayLabel', {}), 'Day {day}', 'Missing interpolation values remain visible.');
assert.equal(translate('missing.translation.key'), 'missing.translation.key');
assert.equal(translate('currency.displayOnlyNotice'), 'Amounts are shown in the selected currency; no currency conversion is applied.');
assert.throws(() => translate('', {}), TypeError);
assert.throws(() => translate('brand.name', null), TypeError);

assert.equal(
  formatNumber(1234567.5, { locale: 'en-IN', maximumFractionDigits: 1 }),
  new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 }).format(1234567.5),
);
assert.equal(
  formatNumber(1234567.5, { locale: 'hi-IN', maximumFractionDigits: 1 }),
  new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(1234567.5),
);
assert.equal(
  formatCurrency(123456.5, 'INR', { locale: 'en-IN', minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(123456.5),
);
assert.equal(
  formatCurrency(1250, 'usd', { locale: 'en-US' }),
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(1250),
);
assert.equal(
  formatCurrency(12.345, 'OMR', { locale: 'en-GB' }),
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'OMR' }).format(12.345),
);
assert.equal(
  formatCurrency(100, 'USD', { locale: 'en-US' }),
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(100),
  'The supplied amount is formatted directly in its stated currency; no exchange rate is applied.',
);
assert.throws(() => formatCurrency(1, 'JPY'), RangeError, 'Currencies outside the display list are rejected, not silently treated as supported.');
assert.throws(() => formatCurrency(1, 'US'), TypeError);
assert.throws(() => formatCurrency(Number.NaN, 'USD'), TypeError);
assert.throws(() => formatNumber(Infinity), TypeError);
assert.throws(() => formatNumber(1, null), TypeError);

const fixedDate = new Date('2026-11-11T12:00:00.000Z');
assert.equal(
  formatDate(fixedDate, { locale: 'en-US', timeZone: 'UTC', dateStyle: 'medium' }),
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'medium' }).format(fixedDate),
);
assert.throws(() => formatDate('not a date'), TypeError);
assert.throws(() => formatDate(fixedDate, null), TypeError);

console.log('i18n/currency tests passed: English fallback, regional English formatting, visible translation fallback, Intl number/date/currency rendering, validation, and no conversion/provider dependencies.');
