const loginButton = document.getElementById('login-button');
const loginStatus = document.getElementById('login-status');
const activationButton = document.getElementById('activation-button');
const activationStatus = document.getElementById('activation-status');
const invitationSummary = document.getElementById('invitation-summary');
const activationBox = document.getElementById('activation-box');
const noInvite = document.getElementById('no-invite');
const webauthn = window.SimpleWebAuthnBrowser;
let inviteToken = '';

function showStatus(node, message, error = false) {
  node.textContent = message;
  node.className = `status${error ? ' error' : ''}`;
}
async function send(path, body) {
  const response = await fetch(path, {
    method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

const fragment = new URLSearchParams(window.location.hash.slice(1));
inviteToken = fragment.get('invite') || '';
if (inviteToken) {
  history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  noInvite.classList.add('hidden');
  activationButton.disabled = false;
  invitationSummary.textContent = 'Private invitation detected. Register a passkey on a device you control to finish setup.';
} else {
  activationBox.classList.remove('hidden');
  activationButton.disabled = true;
  showStatus(invitationSummary, 'Open the private link supplied by Luxentia to register a passkey.');
}

if (!window.isSecureContext || !webauthn?.startAuthentication || !webauthn?.startRegistration) {
  loginButton.disabled = true;
  activationButton.disabled = true;
  showStatus(loginStatus, 'Passkeys require a supported browser and a secure Luxentia connection.', true);
}

loginButton.addEventListener('click', async () => {
  loginButton.disabled = true;
  showStatus(loginStatus, 'Preparing secure passkey sign-in…');
  try {
    const challenge = await send('/api/host/passkeys/login/options', {});
    const response = await webauthn.startAuthentication({ optionsJSON: challenge.options });
    await send('/api/host/passkeys/login/verify', { challengeId: challenge.challengeId, response });
    location.replace('/host-portal');
  } catch (error) {
    showStatus(loginStatus, error.message || 'Passkey sign-in did not complete. Try again or contact Luxentia for a recovery invitation.', true);
    loginButton.disabled = false;
  }
});

activationButton.addEventListener('click', async () => {
  if (!inviteToken) return showStatus(activationStatus, 'Open the private invitation link from Luxentia to register a passkey.', true);
  activationButton.disabled = true;
  showStatus(activationStatus, 'Preparing your one-use passkey setup…');
  try {
    const challenge = await send('/api/host/passkeys/register/options', { token: inviteToken });
    const response = await webauthn.startRegistration({ optionsJSON: challenge.options });
    await send('/api/host/passkeys/register/verify', { token: inviteToken, challengeId: challenge.challengeId, response });
    inviteToken = '';
    location.replace('/host-portal');
  } catch (error) {
    showStatus(activationStatus, error.message || 'Passkey setup did not complete. Start again from your current invitation.', true);
    activationButton.disabled = false;
  }
});

if (!inviteToken) {
  fetch('/api/host/session', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
    .then(response => { if (response.ok) location.replace('/host-portal'); })
    .catch(() => {});
}
