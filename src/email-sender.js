const RESEND_EMAILS_ENDPOINT = 'https://api.resend.com/emails';
const MAX_SUBJECT_LENGTH = 200;
const MAX_BODY_LENGTH = 100_000;
const DEFAULT_TIMEOUT_MS = 10_000;

function normalizeDomain(value) {
  if (typeof value !== 'string') return '';
  const domain = value.trim().toLowerCase().replace(/\.$/, '');
  if (!domain || domain.length > 253 || !domain.includes('.')) return '';
  const labels = domain.split('.');
  if (labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return '';
  return domain;
}

function validEmail(value) {
  return typeof value === 'string'
    && value.length <= 254
    && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
}

function senderAddress(value) {
  if (typeof value !== 'string' || value.length > 320 || /[\r\n\u0000]/.test(value)) return '';
  const trimmed = value.trim();
  const angle = trimmed.match(/<([^<>]+)>\s*$/);
  const address = angle ? angle[1].trim() : trimmed;
  return validEmail(address) ? address : '';
}

export function resendEmailReadiness(env = {}) {
  if (env.TRANSACTIONAL_EMAIL_ENABLED !== 'true') return { ready: false, reason: 'disabled' };
  if (env.EMAIL_PROVIDER !== 'resend') return { ready: false, reason: 'provider_not_selected' };
  if (typeof env.RESEND_API_KEY !== 'string' || !env.RESEND_API_KEY.trim()) {
    return { ready: false, reason: 'api_key_missing' };
  }
  if (env.RESEND_SENDER_DOMAIN_VERIFIED !== 'true') {
    return { ready: false, reason: 'sender_domain_not_verified' };
  }

  const verifiedDomain = normalizeDomain(env.RESEND_VERIFIED_DOMAIN);
  const from = typeof env.RESEND_FROM === 'string' ? env.RESEND_FROM.trim() : '';
  const address = senderAddress(from);
  if (!verifiedDomain || !address || address.split('@').at(-1).toLowerCase() !== verifiedDomain) {
    return { ready: false, reason: 'sender_domain_mismatch' };
  }
  return { ready: true, from };
}

function cleanEmailBody(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_BODY_LENGTH;
}

export async function sendTransactionalEmail(env, message, options = {}) {
  const readiness = resendEmailReadiness(env);
  if (!readiness.ready) return { sent: false, status: 'not_configured', reason: readiness.reason };

  const to = typeof message?.to === 'string' ? message.to.trim() : '';
  const subject = typeof message?.subject === 'string' ? message.subject.trim() : '';
  if (!validEmail(to) || /\.test$/i.test(to.split('@').at(-1))
    || !subject || subject.length > MAX_SUBJECT_LENGTH || /[\r\n]/.test(subject)) {
    return { sent: false, status: 'invalid_message' };
  }
  if (!cleanEmailBody(message?.html) && !cleanEmailBody(message?.text)) {
    return { sent: false, status: 'invalid_message' };
  }
  if (message?.replyTo !== undefined && !validEmail(message.replyTo)) {
    return { sent: false, status: 'invalid_message' };
  }

  const payload = {
    from: readiness.from,
    to: [to],
    subject,
    ...(cleanEmailBody(message.html) ? { html: message.html } : {}),
    ...(cleanEmailBody(message.text) ? { text: message.text } : {}),
    ...(message.replyTo ? { reply_to: message.replyTo } : {}),
  };
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') return { sent: false, status: 'transport_unavailable' };

  const timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs >= 1 && options.timeoutMs <= 30_000
    ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(RESEND_EMAILS_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) return { sent: false, status: 'provider_rejected', httpStatus: response.status };
    let result;
    try { result = await response.json(); } catch { result = null; }
    if (!result || typeof result.id !== 'string' || !result.id) {
      return { sent: false, status: 'provider_response_invalid' };
    }
    return { sent: true, status: 'sent', id: result.id };
  } catch {
    return { sent: false, status: 'transport_error' };
  } finally {
    clearTimeout(timeout);
  }
}
