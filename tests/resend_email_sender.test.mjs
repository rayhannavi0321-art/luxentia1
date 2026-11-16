import assert from 'node:assert/strict';
import { resendEmailReadiness, sendTransactionalEmail } from '../src/email-sender.js';

const message = {
  to: 'traveler@example.org',
  subject: 'Your Luxentia inquiry update',
  text: 'Your inquiry has an update. This is not a booking.',
};
let networkCalls = 0;
const neverNetwork = async () => {
  networkCalls += 1;
  throw new Error('The test must not make a real network request.');
};

const off = await sendTransactionalEmail({}, message, { fetchImpl: neverNetwork });
assert.deepEqual(off, { sent: false, status: 'not_configured', reason: 'disabled' });
assert.equal(networkCalls, 0, 'Sending must be disabled by default.');

const unverified = {
  EMAIL_PROVIDER: 'resend',
  TRANSACTIONAL_EMAIL_ENABLED: 'true',
  RESEND_API_KEY: 'test-only-not-a-real-key',
  RESEND_FROM: 'Luxentia <hello@luxentia.example>',
  RESEND_VERIFIED_DOMAIN: 'luxentia.example',
  RESEND_SENDER_DOMAIN_VERIFIED: 'false',
};
assert.equal(resendEmailReadiness(unverified).ready, false);
assert.equal((await sendTransactionalEmail(unverified, message, { fetchImpl: neverNetwork })).reason,
  'sender_domain_not_verified');
assert.equal(networkCalls, 0, 'An unverified sender must never reach the transport.');

const mismatched = { ...unverified, RESEND_SENDER_DOMAIN_VERIFIED: 'true', RESEND_FROM: 'hello@other.example' };
assert.equal(resendEmailReadiness(mismatched).reason, 'sender_domain_mismatch');
assert.equal((await sendTransactionalEmail(mismatched, message, { fetchImpl: neverNetwork })).status, 'not_configured');
assert.equal(networkCalls, 0, 'A sender outside the verified domain must never reach the transport.');

const ready = { ...unverified, RESEND_SENDER_DOMAIN_VERIFIED: 'true', RESEND_FROM: 'hello@@luxentia.example' };
assert.equal(resendEmailReadiness(ready).ready, false, 'A malformed From address must not become ready.');
ready.RESEND_FROM = 'Luxentia <hello@luxentia.example>';
assert.deepEqual(resendEmailReadiness(ready), { ready: true, from: 'Luxentia <hello@luxentia.example>' });

const syntheticRecipient = await sendTransactionalEmail(ready,
  { ...message, to: 'newsletter@example.test' }, { fetchImpl: neverNetwork });
assert.equal(syntheticRecipient.status, 'invalid_message');
assert.equal(networkCalls, 0, 'Synthetic test addresses must never be delivered to Resend.');

let captured;
const sent = await sendTransactionalEmail(ready, {
  ...message,
  html: '<p>Your inquiry has an update.</p>',
  replyTo: 'privacy@luxentia.example',
}, {
  fetchImpl: async (url, init) => {
    networkCalls += 1;
    captured = { url, init, body: JSON.parse(init.body) };
    return { ok: true, status: 200, json: async () => ({ id: 'email_test_123' }) };
  },
});
assert.deepEqual(sent, { sent: true, status: 'sent', id: 'email_test_123' });
assert.equal(networkCalls, 1);
assert.equal(captured.url, 'https://api.resend.com/emails');
assert.equal(captured.init.method, 'POST');
assert.equal(captured.init.headers.Authorization, 'Bearer test-only-not-a-real-key');
assert.deepEqual(captured.body, {
  from: 'Luxentia <hello@luxentia.example>',
  to: ['traveler@example.org'],
  subject: message.subject,
  html: '<p>Your inquiry has an update.</p>',
  text: message.text,
  reply_to: 'privacy@luxentia.example',
});

const rejected = await sendTransactionalEmail(ready, message, {
  fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ message: 'private provider detail' }) }),
});
assert.deepEqual(rejected, { sent: false, status: 'provider_rejected', httpStatus: 401 });

const invalidMessage = await sendTransactionalEmail(ready, { ...message, subject: 'Bad\nSubject' }, { fetchImpl: neverNetwork });
assert.equal(invalidMessage.status, 'invalid_message');
assert.equal(networkCalls, 1, 'Invalid messages must be rejected before network access.');

console.log('Resend sender tests passed: default-off, explicit provider/key/verified-domain gates, strict sender-domain match, synthetic-recipient rejection, and mocked transport only.');
