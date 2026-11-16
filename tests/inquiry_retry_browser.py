import json
import os
import time
import uuid
from urllib.error import HTTPError
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright

base = os.environ.get('BASE_URL', 'http://localhost:8787').rstrip('/')
assert urlparse(base).hostname in ('127.0.0.1', 'localhost'), 'Inquiry browser tests are restricted to the local Worker.'
review_token = os.environ.get('LUXENTIA_REVIEW_TOKEN') or os.environ.get('PARTNER_REVIEW_TOKEN', '')
assert len(review_token) >= 32, 'Set the local review token before running the inquiry browser test.'


def api(path, method='GET', body=None, authenticated=False):
    headers = {'Accept': 'application/json'}
    if authenticated:
        headers['Authorization'] = f'Bearer {review_token}'
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers.update({'Origin': base, 'Content-Type': 'application/json'})
    request = Request(base + path, data=data, headers=headers, method=method)
    try:
        with urlopen(request, timeout=20) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        try:
            return error.code, json.load(error)
        finally:
            error.close()


def wait_for(predicate, message, timeout=10):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.05)
    raise AssertionError(message)

def dismiss_cookie_notice(page):
    dismiss = page.locator('#cookie-consent-dismiss')
    if dismiss.is_visible():
        dismiss.click()


suffix = uuid.uuid4().hex[:10]
business_name = f'Retry Test Business {suffix}'
business_email = f'retry.business.{suffix}@example.com'
guest_email = f'retry.guest.{suffix}@example.com'
profile_id = ''
browser = None

try:
    status, submission = api('/api/partner-submissions', 'POST', {
        'requestType': 'new_business',
        'businessName': business_name,
        'businessCategory': 'small_business',
        'businessSpecialty': 'artisan_retail',
        'businessCountry': 'India',
        'destination': 'Synthetic Mobile Test Destination',
        'businessWebsite': '',
        'claimProfileUrl': '',
        'contactName': 'Synthetic Retry Tester',
        'contactRole': 'Owner',
        'contactEmail': business_email,
        'contactPhone': '',
        'businessDescription': 'Synthetic local business created only to test durable inquiry retries on mobile.',
        'listingTitle': f'Retry Workshop {suffix}',
        'listingSubcategory': 'workshop_class',
        'listingDestination': 'Synthetic Mobile Test Destination',
        'listingDetail': 'A synthetic workshop with a short guided introduction and hands-on activity.',
        'listingDescription': 'A synthetic local listing used only to test the mobile inquiry flow and safe response retries.',
        'websiteHoneypot': '',
        'consent': True,
    })
    assert status == 201 and submission.get('reference'), f'Synthetic approved listing setup failed: {submission.get("error", status)}'
    profile_id = submission['reference']
    status, approval = api(f'/api/admin/partner-submissions/{profile_id}/review', 'POST',
                           {'decision': 'approve', 'reviewerNote': 'Synthetic local browser test.'}, authenticated=True)
    assert status == 200 and approval.get('status') == 'approved', f'Synthetic listing approval failed: {approval.get("error", status)}'
    status, draft_response = api('/api/admin/directory/listings?status=draft', authenticated=True)
    assert status == 200, 'Could not retrieve the approved synthetic listing draft.'
    draft = next((item for item in draft_response.get('listings', []) if item.get('partnerSubmissionId') == profile_id), None)
    assert draft and draft.get('status') == 'draft', 'Partner approval did not leave a private synthetic listing draft.'
    status, publication = api(f'/api/admin/directory/listings/{draft["id"]}', 'PATCH', {
        'title': draft['title'],
        'slug': f'retry-workshop-{suffix}',
        'type': 'experience',
        'summary': 'Synthetic listing for a local inquiry retry test; not a real business offer.',
        'description': 'Synthetic local-only workshop listing used to verify inquiry retries after explicit publication; it is not a real business offer.',
        'destinationId': 'destination-ubud',
        'locationName': 'Ubud · synthetic test listing only',
        'latitude': None,
        'longitude': None,
        'status': 'published',
        'businessId': draft['businessId'],
        'isPlaceholder': False,
        'isVerified': False,
        'verificationNote': '',
        'media': [],
    }, authenticated=True)
    assert status == 200 and publication.get('listing', {}).get('status') == 'published', \
        f'Could not explicitly publish the synthetic retry fixture: {publication.get("error", status)}'

    chromium_path = os.environ.get('CHROMIUM_PATH')
    if not chromium_path:
        chromium_path = next((path for path in ('/usr/bin/chromium', '/usr/bin/chromium-browser') if os.path.exists(path)), None)
    with sync_playwright() as playwright:
        options = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage']}
        if chromium_path:
            options['executable_path'] = chromium_path
        browser = playwright.chromium.launch(**options)
        page = browser.new_page(viewport={'width': 390, 'height': 844})
        response = page.goto(f'{base}/directory?listing={profile_id}', wait_until='networkidle')
        assert response and response.status == 200, 'Local directory did not load on mobile.'
        dismiss_cookie_notice(page)
        card = page.locator(f'#listing-{profile_id}')
        assert card.is_visible() and business_name in card.inner_text(), 'Synthetic approved listing was not routed into the mobile directory.'
        card.locator('input[name="name"]').fill('Synthetic Mobile Guest')
        card.locator('input[name="email"]').fill(guest_email)
        card.locator('select[name="timing"]').select_option('Next 3 months')
        card.locator('textarea[name="notes"]').fill('Synthetic mobile retry inquiry with enough detail for the approved listing.')
        card.locator('input[name="consent"]').check()

        request_keys = []
        dropped = {'value': False, 'status': None}

        def drop_first_response(route):
            payload = json.loads(route.request.post_data or '{}')
            request_keys.append(payload.get('submissionKey'))
            if not dropped['value']:
                dropped['value'] = True
                upstream = route.fetch()
                dropped['status'] = upstream.status
                route.abort()
            else:
                route.continue_()

        route_pattern = f'**/api/listings/{profile_id}/inquiries'
        page.route(route_pattern, drop_first_response)
        form_status = card.locator('.status')
        card.get_by_role('button', name='Send private inquiry').click()
        wait_for(lambda: 'error' in (form_status.get_attribute('class') or '').split(),
                 'The mobile form did not show a retry state after the response was dropped.')
        assert card.locator('input[name="email"]').input_value() == guest_email, 'Unconfirmed mobile inquiry was cleared.'
        card.get_by_role('button', name='Send private inquiry').click()
        wait_for(lambda: 'already received' in form_status.inner_text().lower(),
                 'Retry did not show that the original inquiry had already been received.')
        assert business_name in form_status.inner_text() and 'Reference:' in form_status.inner_text(), \
            'Mobile confirmation omitted the host destination or inquiry reference.'
        assert dropped['status'] == 201, 'The simulated lost response did not follow a successful first save.'
        assert len(request_keys) == 2 and request_keys[0] and request_keys[0] == request_keys[1], \
            'Mobile retry did not reuse the original submission key.'
        page.unroute(route_pattern, drop_first_response)

        status, queue = api('/api/admin/review-queue?partnerStatus=all', authenticated=True)
        rows = [item for item in queue.get('inquiries', []) if item.get('email') == guest_email]
        assert status == 200 and len(rows) == 1 and rows[0].get('partner_id') == profile_id \
            and rows[0].get('partner_business_name') == business_name, \
            'Retry created multiple records or routed the inquiry to the wrong business.'
        print('PASS: mobile listing inquiry survived a dropped confirmation, retried once, and appeared exactly once in the correct private business queue.')
finally:
    if profile_id:
        try:
            status, queue = api('/api/admin/review-queue?partnerStatus=all', authenticated=True)
            if status == 200:
                for item in queue.get('inquiries', []):
                    if item.get('email') == guest_email:
                        api(f'/api/admin/inquiries/{item["id"]}', 'DELETE', {'confirm': True}, authenticated=True)
                api(f'/api/admin/partner-submissions/{profile_id}', 'DELETE', {'confirm': True}, authenticated=True)
        except Exception as error:
            raise RuntimeError('Local test cleanup failed; inspect only the synthetic retry test records.') from error
