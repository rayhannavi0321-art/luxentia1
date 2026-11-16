import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WRANGLER = ROOT / 'node_modules' / '.bin' / 'wrangler'
CONFIG = ROOT / 'wrangler.local.jsonc'
AUTH_ORIGIN = 'https://luxentia-auth-test.invalid'
SYNTHETIC_USER_ID = '82c48436-755a-4c8f-ae72-4ed41705b4bf'
requests = {'otp': [], 'otp_redirects': [], 'verify': [], 'authorize': [], 'logout': [], 'unexpected': []}
provider_faults = {'otp': False}


def get_free_port():
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        return listener.getsockname()[1]


def run_local_cli(args):
    result = subprocess.run(args, cwd=ROOT, text=True, capture_output=True, timeout=120)
    if result.returncode != 0:
        raise RuntimeError(f'Local test setup failed ({" ".join(args)}): {(result.stderr or result.stdout)[-3000:]}')


def mock_supabase(route):
    request = route.request
    path = urlparse(request.url).path
    cors_headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    }
    if request.method == 'OPTIONS':
        route.fulfill(status=204, headers=cors_headers, body='')
        return
    if path == '/auth/v1/otp' and request.method == 'POST':
        requests['otp'].append(json.loads(request.post_data or '{}'))
        requests['otp_redirects'].append(parse_qs(urlparse(request.url).query).get('redirect_to', [''])[0])
        if provider_faults['otp']:
            provider_faults['otp'] = False
            route.fulfill(status=400, headers={**cors_headers, 'Content-Type': 'application/json'}, body='{"message":"synthetic provider error"}')
            return
        # Intercepted synthetic success only; this request cannot send a real email.
        route.fulfill(status=200, headers={**cors_headers, 'Content-Type': 'application/json'}, body='{}')
        return
    if path == '/auth/v1/verify' and request.method == 'POST':
        payload = json.loads(request.post_data or '{}')
        requests['verify'].append(payload)
        route.fulfill(status=200, headers={**cors_headers, 'Content-Type': 'application/json'}, body=json.dumps({
            'access_token': 'synthetic-access-token',
            'token_type': 'bearer',
            'expires_in': 3600,
            'expires_at': int(time.time()) + 3600,
            'refresh_token': 'synthetic-refresh-token',
            'user': {
                'id': SYNTHETIC_USER_ID,
                'aud': 'authenticated',
                'role': 'authenticated',
                'email': 'traveler@example.test',
                'email_confirmed_at': '2026-11-09T00:00:00Z',
                'app_metadata': {'provider': 'email', 'providers': ['email']},
                'user_metadata': {},
                'created_at': '2026-11-09T00:00:00Z',
            },
        }))
        return
    if path == '/auth/v1/logout' and request.method == 'POST':
        requests['logout'].append(request.url)
        # A deleted provider identity may reject refresh-token revocation; local sign-out must still clear this browser.
        route.fulfill(status=403, headers={**cors_headers, 'Content-Type': 'application/json'}, body='{"message":"synthetic deleted identity"}')
        return
    if path == '/auth/v1/authorize':
        requests['authorize'].append(request.url)
        # Stop before any OAuth provider or external consent page is contacted.
        route.abort()
        return
    requests['unexpected'].append({'method': request.method, 'path': path})
    route.fulfill(status=404, headers={**cors_headers, 'Content-Type': 'application/json'}, body='{}')


def wait_for_status(page, fragment, timeout=8):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if fragment in page.locator('#auth-status').inner_text():
            return
        time.sleep(0.1)
    raise AssertionError(f'Auth status did not contain {fragment!r}: {page.locator("#auth-status").inner_text()!r}')


persist = tempfile.mkdtemp(prefix='luxentia-traveler-auth-test-')
port = get_free_port()
base = f'http://127.0.0.1:{port}'
worker = None
try:
    # The Worker uses a dummy D1 ID and a reserved .invalid URL; every provider request is intercepted below.
    run_local_cli([
        str(WRANGLER), 'd1', 'migrations', 'apply', 'DB', '--local', '--config', str(CONFIG), '--persist-to', persist,
    ])
    worker_args = [
        str(WRANGLER), 'dev', '--local', '--config', str(CONFIG), '--persist-to', persist,
        '--ip', '127.0.0.1', '--port', str(port), '--show-interactive-dev-session=false',
    ]
    for variable, value in [
        ('SUPABASE_URL', AUTH_ORIGIN),
        ('SUPABASE_ANON_KEY', 'synthetic-public-key-not-a-credential'),
        ('SUPABASE_REDIRECT_ALLOWLIST', base),
        ('SUPABASE_TRAVELER_AUTH_ENABLED', 'true'),
        ('SUPABASE_EMAIL_LINK_ENABLED', 'true'),
        ('SUPABASE_EMAIL_SENDER_VERIFIED', 'true'),
        ('SUPABASE_GOOGLE_ENABLED', 'true'),
        ('SUPABASE_GOOGLE_OAUTH_READY', 'true'),
    ]:
        worker_args.extend(['--var', f'{variable}:{value}'])
    worker = subprocess.Popen(worker_args, cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    expected_config = {
        'enabled': True,
        'url': AUTH_ORIGIN,
        'anonKey': 'synthetic-public-key-not-a-credential',
        'redirectAllowlist': [base],
        'providers': {'emailLink': True, 'google': True},
    }
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if worker.poll() is not None:
            raise RuntimeError('The isolated test Worker stopped before becoming ready.')
        try:
            with urlopen(base + '/api/auth/config', timeout=2) as response:
                configured = json.load(response)
                assert configured == expected_config, 'The local Worker did not expose only the expected synthetic ready-provider config.'
            with urlopen(base + '/', timeout=2) as response:
                assert AUTH_ORIGIN in response.headers.get('Content-Security-Policy', ''), 'The homepage CSP did not allow the configured Auth origin.'
                break
        except Exception:
            time.sleep(0.1)
    else:
        raise RuntimeError('Timed out waiting for the isolated loopback Worker.')

    with sync_playwright() as p:
        chromium_path = os.environ.get('CHROMIUM_PATH')
        if not chromium_path:
            chromium_path = next((path for path in ('/usr/bin/chromium', '/usr/bin/chromium-browser') if Path(path).exists()), None)
        launch_options = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage']}
        if chromium_path:
            launch_options['executable_path'] = chromium_path
        browser = p.chromium.launch(**launch_options)
        context = browser.new_context(viewport={'width': 390, 'height': 844})
        context.route(f'{AUTH_ORIGIN}/**', mock_supabase)
        page = context.new_page()

        response = page.goto(base + '/', wait_until='networkidle')
        assert response and response.status == 200, 'Local homepage did not load.'
        page.locator('#traveler-account').click()
        assert page.locator('#auth-google').is_enabled(), 'Google control should be enabled only for the synthetic ready provider.'
        assert page.locator('#auth-email-submit').is_enabled(), 'Email control should be enabled only for the synthetic ready provider.'

        page.locator('#auth-email').fill('traveler@example.test')
        page.locator('#auth-email-submit').click()
        wait_for_status(page, 'one-time link is on its way')
        assert len(requests['otp']) == 1, 'The email form did not call the intercepted Auth OTP endpoint.'
        assert requests['otp'][0].get('email') == 'traveler@example.test', 'The test email was not passed to the Auth endpoint.'
        assert requests['otp_redirects'][0] == base + '/', 'The email link must return only to the exact allowlisted app root.'

        provider_faults['otp'] = True
        page.locator('#auth-email').fill('traveler-error@example.test')
        page.locator('#auth-email-submit').click()
        wait_for_status(page, 'synthetic provider error')
        assert len(requests['otp']) == 2, 'The mocked provider error path should make one intercepted OTP request.'

        response = page.goto(base + '/?token_hash=synthetic-one-use-token&type=email', wait_until='domcontentloaded')
        assert response and response.status == 200, 'Local email-link callback did not load.'
        wait_for_status(page, 'You’re signed in')
        assert 'token_hash=' not in page.url and 'type=email' not in page.url, 'The one-use token must be removed from the address bar.'
        assert page.locator('#auth-user-email').inner_text() == 'traveler@example.test', 'Synthetic verified identity was not reflected in the UI.'
        assert len(requests['verify']) == 1, 'The token-hash callback did not call the intercepted verification endpoint.'
        assert requests['verify'][0].get('token_hash') == 'synthetic-one-use-token'
        assert requests['verify'][0].get('type') == 'email'

        unexpected_before_local_clear = len(requests['unexpected'])
        remaining_token = page.evaluate("async () => { await window.LuxentiaTravelerSession.clearLocalSession(); return await window.LuxentiaTravelerSession.getAccessToken(); }")
        assert remaining_token == '', 'Local-only sign-out must clear the cached browser access token.'
        assert len(requests['logout']) == 1 and 'scope=local' in requests['logout'][0], 'The session clear must request only local-scope token revocation.'
        assert len(requests['unexpected']) == unexpected_before_local_clear, 'The local-scope logout must be handled by the provider mock.'

        # Google is intercepted before the browser could contact Google or leave the local test flow.
        google_context = browser.new_context(viewport={'width': 390, 'height': 844})
        google_context.route(f'{AUTH_ORIGIN}/**', mock_supabase)
        google_page = google_context.new_page()
        google_page.goto(base + '/', wait_until='networkidle')
        google_page.locator('#traveler-account').click()
        assert google_page.locator('#auth-google').is_enabled(), 'Google provider readiness should enable its control.'
        try:
            google_page.locator('#auth-google').click(timeout=5000, no_wait_after=True)
        except Exception:
            # Aborting the intercepted authorize navigation can surface as an expected navigation error.
            pass
        google_page.wait_for_timeout(250)
        assert requests['authorize'], 'Google sign-in did not construct an OAuth authorize redirect.'
        authorize = urlparse(requests['authorize'][-1])
        assert authorize.netloc == urlparse(AUTH_ORIGIN).netloc and parse_qs(authorize.query).get('provider') == ['google']
        redirect_to = parse_qs(authorize.query).get('redirect_to', [''])[0]
        assert redirect_to == base + '/', 'Google OAuth must return to the current Luxentia origin, not an arbitrary destination.'
        assert not requests['unexpected'], f'Unexpected Auth network request in the mocked test: {requests["unexpected"]}'

        # The same local Worker is reachable at localhost, but that browser origin is intentionally not allowlisted.
        unlisted_context = browser.new_context(viewport={'width': 390, 'height': 844})
        unlisted_context.route(f'{AUTH_ORIGIN}/**', mock_supabase)
        unlisted_page = unlisted_context.new_page()
        unlisted_page.goto(f'http://localhost:{port}/', wait_until='networkidle')
        unlisted_page.locator('#traveler-account').click()
        assert unlisted_page.locator('#auth-google').is_disabled(), 'An unlisted browser origin must not enable Google sign-in.'
        assert unlisted_page.locator('#auth-email-submit').is_disabled(), 'An unlisted browser origin must not enable magic-link sign-in.'
        assert len(requests['otp']) == 2, 'An unlisted origin must not call the mocked provider or send an email.'

        unlisted_context.close()
        google_context.close()
        context.close()
        browser.close()

    print('Traveler auth browser test passed: mocked email success/error and token callback; local-only sign-out; exact allowlisted Google/email redirects; unlisted-origin controls stayed disabled; no provider request escaped the mock.')
finally:
    if worker and worker.poll() is None:
        worker.terminate()
        try:
            worker.wait(timeout=5)
        except subprocess.TimeoutExpired:
            worker.kill()
            worker.wait(timeout=5)
    shutil.rmtree(persist, ignore_errors=True)
