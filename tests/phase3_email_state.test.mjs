import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const draft = await readFile(new URL('../docs/phase-3-email-templates.md', import.meta.url), 'utf8');
const api = await readFile(new URL('../src/newsletter-api.js', import.meta.url), 'utf8');
const migration = await readFile(new URL('../migrations/0012_newsletter_subscriptions.sql', import.meta.url), 'utf8');
const home = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const account = await readFile(new URL('../public/my-trips.html', import.meta.url), 'utf8');
const privacy = await readFile(new URL('../docs/privacy-draft.html', import.meta.url), 'utf8');
const sitemap = await readFile(new URL('../public/sitemap.xml', import.meta.url), 'utf8');
const section = heading => {
  const marker = `## ${heading}`;
  const start = draft.indexOf(marker);
  assert.notEqual(start, -1, `Email template section is missing: ${heading}`);
  const contentStart = draft.indexOf('\n', start) + 1;
  const nextSection = draft.indexOf('\n## ', contentStart);
  return draft.slice(contentStart, nextSection === -1 ? undefined : nextSection);
};

assert.match(migration, /status IN \('pending', 'confirmed', 'unsubscribed'\)/,
  'D1 must restrict newsletter state to pending, confirmed or unsubscribed.');
assert.match(migration, /token_hash TEXT PRIMARY KEY/);
assert.doesNotMatch(migration, /token\s+TEXT/i, 'D1 must not store raw confirmation or unsubscribe tokens.');
assert.match(api, /env\.NEWSLETTER_TEST_MODE === 'true'/);
assert.match(api, /url\.protocol === 'http:'[\s\S]*127\.0\.0\.1/,
  'The mock flow must be restricted to loopback local HTTP.');
assert.match(api, /@example\\\.test/,
  'The local newsletter API must accept synthetic addresses only.');
assert.match(api, /No email address was collected and no email was sent/,
  'The API must fail closed before reading submitted addresses when test mode is off.');
assert.match(api, /crypto\.subtle\.digest/);
assert.match(api, /expires_at > \?/);
assert.match(api, /consumed_at/);
assert.doesNotMatch(api, /fetch\(|sendEmail|sendMail|smtp|resend/i,
  'No real email provider or sender implementation may be present.');
assert.doesNotMatch(home, /\/api\/newsletter|newsletter-signup|digest-signup/i,
  'The public home page must not expose a dead signup control.');
assert.match(account, /not collecting newsletter addresses or sending emails/i);
assert.match(account, /id="auth-google"[^>]*disabled/i);
assert.match(account, /id="auth-email-submit"[^>]*disabled/i);
assert.match(account, /id="account-delete-dialog"/i,
  'The signed-in account page must expose its accessible deletion confirmation dialog.');
assert.match(account, /This deletion is permanent and cannot be undone/i);
assert.match(account, /inquiry rows will remain/i);
assert.match(account, /unlinked from the account.*name and email address.*cleared/i);
assert.match(privacy, /working draft for review/i, 'The privacy document remains an internal review draft.');
assert.match(privacy, /not legal advice or a statement that any particular law has been satisfied/i);
assert.match(privacy, /name="robots" content="noindex, follow"/i);
await assert.rejects(readFile(new URL('../public/privacy.html', import.meta.url), 'utf8'), { code: 'ENOENT' },
  'The internal privacy draft must not be present in public static assets.');
assert.doesNotMatch(sitemap, /\/privacy(?:<|\/)/i, 'The unpublished privacy draft must not be listed in the public sitemap.');
assert.match(sitemap, /\/cookies(?:<|\/)/i, 'The cookie policy should be discoverable in the sitemap.');
assert.match(sitemap, /\/accessibility(?:<|\/)/i, 'The accessibility statement should be discoverable in the sitemap.');

const digest = section('The Luxentia Edit — monthly digest');
assert.match(digest, /\*\*Subject:\*\*/);
assert.match(digest, /\*\*Preheader:\*\*/);
assert.match(digest, /verified facts/i);
assert.match(digest, /nothing here is a booking or a paid ranking/i);
assert.match(digest, /\[Unsubscribe link\]/i);

const confirmation = section('Newsletter double-opt-in confirmation');
assert.match(confirmation, /confirm your email address/i);
assert.match(confirmation, /will not receive the digest unless you confirm/i);
assert.match(confirmation, /unique, expiring link/i);
assert.match(confirmation, /ignore this/i);

const unsubscribe = section('Unsubscribe confirmation');
assert.match(unsubscribe, /removed from the monthly digest list/i);
assert.match(unsubscribe, /No further digest emails will be sent/i);

const reminder = section('Saved-trip reminder');
assert.match(reminder, /No booking has been made/i);
assert.match(reminder, /Manage reminder preferences/i);

const received = section('Inquiry status: received');
const handling = section('Inquiry status: being handled');
const replied = section('Inquiry status: replied');
assert.match(received, /private inquiry queue/i);
assert.match(received, /not a booking/i);
assert.match(received, /not been sent automatically to a provider/i);
assert.match(handling, /team member is handling your inquiry/i);
assert.match(replied, /reviewed reply or a secure link/i);

const requirements = section('Activation requirements');
assert.match(requirements, /Do not collect real newsletter addresses or send messages until a verified sender/i);
assert.match(requirements, /unique, expiring, one-use double-opt-in link/i);
assert.match(requirements, /working, immediate, expiring, one-use unsubscribe link/i);
assert.match(requirements, /opt-in per trip, cancellable/i);
assert.match(requirements, /verified account\/consented address/i);

console.log('Phase 3 safeguards passed: email templates remain drafts, newsletter UI is inactive, the privacy draft stays outside public assets, and local test-mode safeguards are present.');
