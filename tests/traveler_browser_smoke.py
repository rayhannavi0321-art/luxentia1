import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

base = os.environ.get('BASE_URL', 'http://127.0.0.1:8788').rstrip('/')
assert urlparse(base).hostname in ('127.0.0.1', 'localhost'), 'Browser test is restricted to the local Worker.'
errors = []
plan_reads = []
directory_reads = []
analytics_requests = []
inquiry_responses = []

with sync_playwright() as p:
    chromium_path = os.environ.get('CHROMIUM_PATH')
    if not chromium_path:
        chromium_path = next((path for path in ('/usr/bin/chromium', '/usr/bin/chromium-browser') if os.path.exists(path)), None)
    launch_options = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage']}
    if chromium_path:
        launch_options['executable_path'] = chromium_path
    browser = p.chromium.launch(**launch_options)
    context = browser.new_context(viewport={'width': 390, 'height': 844})
    page = context.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('request', lambda request: plan_reads.append(request)
            if request.method == 'GET' and request.url.split('?', 1)[0].endswith('/api/plans') else None)
    page.on('request', lambda request: analytics_requests.append(request)
            if request.method == 'POST' and request.url.split('?', 1)[0].endswith('/api/analytics/events') else None)
    page.on('request', lambda request: directory_reads.append(request)
            if request.method == 'GET' and request.url.split('?', 1)[0].endswith('/api/directory/listings') else None)
    page.on('response', lambda response: inquiry_responses.append(response)
            if response.request.method == 'POST' and response.url.split('?', 1)[0].endswith('/api/inquiries') else None)

    response = page.goto(base + '/', wait_until='networkidle')
    assert response and response.status == 200, 'Homepage did not load.'
    assert 'Go beyond' in page.locator('h1').inner_text(), 'Existing premium homepage was not preserved.'
    notebook = page.evaluate("({ visitorId: window.LuxentiaNotebook?.getVisitorId?.(), secret: window.LuxentiaNotebook?.getSecret?.() })")
    assert len(notebook['visitorId'] or '') == 36, 'Browser notebook ID was not initialized.'
    assert len(notebook['secret'] or '') == 64 and all(character in '0123456789abcdef' for character in notebook['secret'].lower()), 'Separate 256-bit browser notebook key was not initialized.'
    assert page.locator('#quick-destination').is_visible(), 'Public trip planning is not available.'
    banner = page.locator('#cookie-consent')
    assert banner.is_visible(), 'Essential-storage notice should appear for a fresh browser.'
    page.get_by_role('button', name='Use essential only').click()
    assert banner.is_hidden(), 'Essential-storage preference did not dismiss the notice.'
    assert page.evaluate("localStorage.getItem('luxentia-storage-notice-v1')") == 'essential-only'

    account_button = page.locator('#traveler-account')
    account_button.click()
    assert page.locator('#auth-dialog[open]').is_visible(), 'Traveler sign-in dialog did not open.'
    assert page.locator('#auth-google').is_disabled() and page.locator('#auth-email-submit').is_disabled(), 'Unconfigured providers must stay disabled.'
    assert 'not connected yet' in page.locator('#auth-status').inner_text().lower(), 'The disabled provider blocker was not explained.'
    page.locator('#auth-close').click()

    page.fill('#quick-destination', 'Kyoto')
    page.locator('#quick-date').fill('2027-04-12')
    page.select_option('#quick-style', value='foodie')
    page.wait_for_timeout(100)
    assert directory_reads, 'Core destination lookup should remain available before analytics opt-in.'
    page.get_by_role('button', name='Save this trip').click()
    page.wait_for_selector('#trip-dialog[open] .trip-item')
    assert page.locator('#trip-dialog .trip-item strong').inner_text() == 'Kyoto', 'Anonymous saved trip did not display.'
    assert analytics_requests == [], 'A saved trip must not send an optional event after choosing essential-only.'
    notebook_read = plan_reads[-1]
    assert '?' not in notebook_read.url, 'Notebook reads must not put the visitor ID or key in the URL.'
    assert notebook_read.headers.get('x-luxentia-notebook-id') == notebook['visitorId'], 'Browser notebook ID was not sent in its request header.'
    assert notebook_read.headers.get('x-luxentia-notebook-key') == notebook['secret'], 'Browser notebook key was not sent in its separate request header.'
    page.get_by_role('button', name='Remove', exact=True).click()
    page.wait_for_selector('#trip-dialog[open] .trip-empty')

    response = page.goto(base + '/contact', wait_until='networkidle')
    assert response and response.status == 200, 'The real concierge contact form did not load under essential-only.'
    page.fill('#contact-name', 'Synthetic Essential-Only Traveler')
    page.fill('#contact-email', 'essential-only@example.test')
    page.fill('#contact-message', 'A synthetic local browser inquiry used to verify the essential-only choice.')
    page.check('input[name="consent"]')
    page.get_by_role('button', name='Send your note').click()
    page.wait_for_function("document.querySelector('#contact-status').textContent.includes('Response window: within 24 hours')")
    assert any(item.status == 201 for item in inquiry_responses), 'The concierge inquiry should be accepted independently of analytics.'
    assert analytics_requests == [], 'Submitting the actual concierge form under essential-only must not send an analytics event.'

    response = page.goto(base + '/my-trips', wait_until='networkidle')
    assert response and response.status == 200, 'Traveler dashboard page did not load.'
    assert page.locator('#account-gate').is_visible(), 'Account page should remain gated until provider setup.'
    assert 'Supabase project' in page.locator('#account-gate').inner_text(), 'Account provider blocker was not explained.'
    assert page.locator('#account-data').is_hidden(), 'Signed-out page exposed account data.'
    assert page.locator('#auth-email-submit').is_disabled(), 'Email sign-in must not claim to work before sender setup.'
    assert page.locator('#review-list').count() == 1, 'The account profile should reserve a reviews-written section.'
    account_copy = page.locator('#account-data').text_content().lower()
    assert 'not collecting newsletter addresses' in account_copy, 'Email preferences must not imply an active signup.'
    assert page.locator('#account-data form').count() == 2, 'No fake newsletter or deletion form should be exposed.'
    assert page.locator('#cookie-consent').is_hidden(), 'The essential-storage choice should persist across Luxentia pages.'

    response = page.goto(base + '/privacy', wait_until='networkidle')
    assert response and response.status == 200, 'Public Phase 5 privacy notice did not load locally.'
    assert page.locator('meta[name="robots"]').count() == 0, 'The published Phase 5 privacy notice should not inherit the old draft’s noindex directive.'
    assert 'working draft for review' in page.locator('.lead').inner_text().lower(), 'Privacy page should remain clearly labeled as a legal review draft.'
    privacy_copy = page.locator('main').text_content().lower()
    assert 'allow optional analytics' in privacy_copy and 'use essential only' in privacy_copy, 'Privacy notice should explain the analytics choice.'
    assert 'typed or submitted destination text' in privacy_copy and 'whether or not optional analytics is enabled' in privacy_copy, 'Privacy notice should disclose core destination search requests before analytics opt-in.'

    html_pages = sorted(Path(__file__).resolve().parents[1].joinpath('public').glob('*.html'))
    assert html_pages and all('/cookie-consent.js' in path.read_text() for path in html_pages), 'Every static HTML page should initialize the essential-storage notice.'
    consent_context = browser.new_context(viewport={'width': 390, 'height': 844})
    consent_page = consent_context.new_page()
    consent_base = base.replace('127.0.0.1', 'localhost', 1)
    consent_analytics_requests = []
    consent_page.on('request', lambda request: consent_analytics_requests.append(request.all_headers())
                    if request.method == 'POST' and request.url.split('?', 1)[0].endswith('/api/analytics/events') else None)
    consent_response = consent_page.goto(consent_base + '/about.html', wait_until='networkidle')
    assert consent_response and consent_response.status == 200, 'A public editorial page did not load locally.'
    generated_banner = consent_page.locator('#cookie-consent')
    assert generated_banner.is_visible(), 'Pages without baked-in markup should generate the essential-storage notice.'
    assert 'only if you allow it' in generated_banner.inner_text().lower()
    assert consent_page.get_by_role('button', name='Use essential only').count() == 1
    assert consent_page.get_by_role('button', name='Allow optional analytics').count() == 1, 'The notice should offer an explicit analytics opt-in.'
    consent_page.get_by_role('button', name='Use essential only').click()
    assert generated_banner.is_hidden(), 'Essential-only acknowledgement did not hide the notice.'
    assert consent_page.evaluate("localStorage.getItem('luxentia-storage-notice-v1')") == 'essential-only'
    assert consent_page.evaluate('document.cookie') == '', 'The consent acknowledgement must not create optional cookies.'
    assert consent_page.locator('script[src*="analytics"],script[src*="advert"]').count() == 0, 'Optional analytics or advertising scripts must remain absent.'
    consent_page.goto(consent_base + '/terms.html', wait_until='networkidle')
    assert consent_page.locator('#cookie-consent').count() == 1 and consent_page.locator('#cookie-consent').is_hidden(), 'The essential-only choice should persist across public pages.'
    consent_page.goto(consent_base + '/cookies', wait_until='networkidle')
    consent_page.get_by_role('button', name='Change cookie preferences').click()
    assert generated_banner.is_visible(), 'Visitors should be able to reopen cookie preferences.'
    consent_page.get_by_role('button', name='Allow optional analytics').click()
    assert consent_page.evaluate("localStorage.getItem('luxentia-storage-notice-v1')") == 'analytics'
    assert generated_banner.is_hidden(), 'Analytics opt-in should persist and hide the notice.'
    consent_page.goto(consent_base + '/contact', wait_until='networkidle')
    # A synthetic HTTP-only same-site session cookie proves the browser would attach credentials when requested;
    # credentials:'omit' must suppress it just as it suppresses the real secure host-session cookie.
    consent_context.add_cookies([{'name': 'host_session_probe', 'value': 'a' * 64, 'url': consent_base + '/',
                                  'httpOnly': True, 'sameSite': 'Strict'}])
    host_session_headers = []
    consent_page.on('request', lambda request: host_session_headers.append(request.all_headers())
                    if request.url.split('?', 1)[0].endswith('/api/health') else None)
    assert consent_page.evaluate("fetch('/api/health', { credentials: 'include' }).then(response => response.ok)") is True
    assert host_session_headers and 'host_session_probe=' in host_session_headers[0].get('cookie', ''), 'The synthetic host-session cookie should exist for the credential-omission check.'
    assert consent_page.evaluate("window.LuxentiaAnalytics.track('inquiry', 'contact')") is True
    assert len(consent_analytics_requests) == 1, 'Explicit analytics opt-in should send one aggregate event.'
    assert consent_analytics_requests[0].get('x-luxentia-analytics-preference') == 'optional'
    assert 'host_session_probe=' not in consent_analytics_requests[0].get('cookie', ''), 'Analytics requests must omit host-session cookies.'

    consent_page.evaluate("""() => {
      const originalSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === 'luxentia-storage-notice-v1' && value === 'essential-only') throw new DOMException('blocked', 'QuotaExceededError');
        return originalSetItem.call(this, key, value);
      };
      window.LuxentiaCookiePreferences.open();
    }""")
    assert generated_banner.is_visible()
    consent_page.get_by_role('button', name='Use essential only').click()
    assert generated_banner.is_visible(), 'A failed opt-out save must keep the consent notice open.'
    opt_out_status = consent_page.locator('.cookie-consent-status').inner_text().lower()
    assert 'active for this page and this browser tab' in opt_out_status, f'Failed opt-out notice was inaccurate or missing: {opt_out_status}'
    assert consent_page.evaluate("localStorage.getItem('luxentia-storage-notice-v1')") == 'analytics', 'The test must retain the previous readable opt-in after the write failure.'
    assert consent_page.evaluate("sessionStorage.getItem('luxentia-analytics-revoked-session-v1')") == '1'
    assert consent_page.evaluate("window.LuxentiaAnalytics.track('search', 'home')") is False, 'Revocation must immediately suppress tracking despite the old readable opt-in.'
    assert len(consent_analytics_requests) == 1, 'Failed-persistence opt-out must send no further event.'
    consent_page.goto(consent_base + '/terms.html', wait_until='networkidle')
    assert consent_page.locator('#cookie-consent').is_visible(), 'The per-tab revocation override must keep the notice open after navigation.'
    consent_page.goto(consent_base + '/contact', wait_until='networkidle')
    assert consent_page.evaluate("window.LuxentiaAnalytics.track('save', 'contact')") is False, 'Per-tab revocation must survive same-tab navigation.'
    assert len(consent_analytics_requests) == 1
    consent_context.close()

    page.goto(base + '/trip/' + ('a' * 64), wait_until='networkidle')
    assert page.locator('#shared-status').is_visible(), 'Read-only trip page did not display its status.'
    assert 'no longer available' in page.locator('#shared-status').inner_text().lower(), 'Invalid public link should not expose any trip.'

    assert not errors, 'Browser JavaScript errors: ' + '; '.join(errors)
    browser.close()

print('Traveler browser smoke checks passed: public browsing, essential-only event suppression, analytics opt-in and persistence, provider gating, public privacy notice, and invalid share-link handling.')
