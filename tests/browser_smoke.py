import os
import json
import re
import time
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright

base = os.environ.get('BASE_URL', 'http://localhost:8787').rstrip('/')
assert __import__('urllib.parse', fromlist=['urlparse']).urlparse(base).hostname in ('127.0.0.1', 'localhost'), 'Browser tests are restricted to the local Worker; do not use production or a hosted preview.'
review_token = os.environ.get('LUXENTIA_REVIEW_TOKEN') or os.environ.get('PARTNER_REVIEW_TOKEN', '')
assert len(review_token) >= 32, 'Set LUXENTIA_REVIEW_TOKEN (or the legacy PARTNER_REVIEW_TOKEN) before running the browser test.'
errors = []
failed_responses = []


def wait_for_text(locator, expected, timeout=8):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if locator.inner_text().strip() == expected:
            return
        time.sleep(0.05)
    raise AssertionError(f'Expected {expected!r}, got {locator.inner_text()!r}')


def wait_for_text_contains(locator, expected, timeout=8):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if expected in locator.inner_text():
            return
        time.sleep(0.05)
    raise AssertionError(f'Expected {expected!r} in {locator.inner_text()!r}')


def wait_until(predicate, message, timeout=8):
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


def monitor(page):
    page.on('pageerror', lambda error: errors.append(str(error)))

    def record_console(message):
        if message.type != 'error':
            return
        if '401 (Unauthorized)' in message.text or 'status of 401' in message.text:
            return
        if 'status of 503 (Service Unavailable)' in message.text:
            # HTTP error responses are checked separately; the two retry cases intentionally return 503.
            return
        errors.append(message.text)

    def record_response(response):
        if response.status < 400:
            return
        if response.status == 401 and response.url.endswith('/api/host/session'):
            return
        url_path = response.url.split('?', 1)[0]
        if response.status == 503 and (url_path.endswith('/api/inquiries')
                                       or re.search(r'/api/listings/[a-f0-9-]{36}/inquiries$', url_path, re.I)):
            # The retry tests deliberately return a 503 after saving the inquiry.
            return
        failed_responses.append(f'{response.status} {response.url}')

    page.on('console', record_console)
    page.on('response', record_response)


def submit_partner(page, *, name, email, business_category='real_estate', business_specialty='agency', listing=True,
                   listing_subcategory='villa', listing_title='A Test Cove Property', claim_profile_id=None, navigate=True):
    if navigate:
        url = base + '/partners'
        if claim_profile_id:
            url += '?claim=' + claim_profile_id
        response = page.goto(url, wait_until='networkidle')
        assert response and response.status == 200, 'For Hosts page did not load'
        dismiss_cookie_notice(page)
    assert 'Let your place' in page.locator('h1').inner_text(), 'Host value proposition is missing'
    page.select_option('#request-type', 'claim_profile' if claim_profile_id else 'new_business')
    if claim_profile_id:
        expected_profile_url = f'{base}/#partner-{claim_profile_id}'
        wait_until(lambda: page.locator('#claim-profile-url').input_value() == expected_profile_url,
                   'Published profile link was not prefilled for the claim request')
        assert page.locator('#claim-field').is_visible(), 'Claim URL field did not appear'
    page.fill('#business-name', name)
    page.select_option('#business-category', business_category)
    page.select_option('#business-specialty', business_specialty)
    page.fill('#business-country', 'Italy')
    page.fill('#destination', 'Test Cove, Example')
    page.fill('#business-website', 'https://example.com/')
    page.fill('#contact-name', 'Preview Partner Tester')
    page.fill('#contact-role', 'Owner')
    page.fill('#contact-email', email)
    page.fill('#contact-phone', '+1 212 555 0199')
    page.fill('#business-description', 'A synthetic business profile used only to test Luxentia partner onboarding and review.')
    if listing:
        page.fill('#listing-title', listing_title)
        page.select_option('#listing-subcategory', listing_subcategory)
        page.fill('#listing-destination', 'Test Cove, Example')
        page.fill('#listing-detail', 'A synthetic segment-specific detail used to check the tailored first-listing workflow.')
        page.fill('#listing-description', 'A synthetic proposed listing to verify that category details remain private until review approval.')
    else:
        page.fill('#listing-title', '')
        page.select_option('#listing-subcategory', '')
        page.fill('#listing-destination', '')
        page.fill('#listing-detail', '')
        page.fill('#listing-description', '')
    page.check('#partner-consent')
    page.get_by_role('button', name='Submit free application').click()
    wait_for_text_contains(page.locator('#form-status'), 'nothing is public yet')
    match = re.search(r'Reference:\s*([a-f0-9-]{36})', page.locator('#form-status').inner_text(), re.I)
    assert match, 'Application response did not show a request reference'
    return match.group(1)


def unlock_review(page):
    response = page.goto(base + '/review', wait_until='networkidle')
    assert response and response.status == 200, 'Review dashboard page did not load'
    dismiss_cookie_notice(page)
    page.fill('#review-key', review_token)
    page.get_by_role('button', name='Unlock queue').click()
    page.wait_for_selector('#review-panel:not([hidden])')
    wait_for_text_contains(page.locator('#reviewer-identity'), 'Reviewer email on file')


def card_by_text(container, text):
    return container.locator('.submission').filter(has_text=text)


with sync_playwright() as p:
    chromium_path = os.environ.get('CHROMIUM_PATH')
    if not chromium_path:
        chromium_path = next((path for path in ('/usr/bin/chromium', '/usr/bin/chromium-browser') if os.path.exists(path)), None)
    launch_options = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage']}
    if chromium_path:
        launch_options['executable_path'] = chromium_path
    browser = p.chromium.launch(**launch_options)
    page = browser.new_page(viewport={'width': 390, 'height': 844})
    monitor(page)
    response = page.goto(base, wait_until='networkidle')
    assert response and response.status == 200, 'Homepage did not load'
    assert 'Go beyond' in page.locator('h1').inner_text(), 'Luxury homepage hero is missing'
    assert page.locator('#quick-destination').is_visible(), 'Trip planner is not visible'
    assert page.get_by_role('button', name='Sign in or create a traveler account').is_visible(), 'Optional traveler account control is missing'
    page.get_by_role('button', name='Sign in or create a traveler account').click()
    assert page.locator('#auth-dialog[open]').is_visible(), 'Traveler sign-in dialog did not open'
    assert page.locator('#auth-google').is_disabled() and page.locator('#auth-email-submit').is_disabled(), 'Unconfigured provider controls should stay disabled locally'
    assert 'browse Luxentia without an account' in page.locator('#auth-intro').inner_text(), 'Open browsing was not explained'
    page.locator('#auth-close').click()
    wait_for_text(page.locator('#trip-count'), '0')

    page.fill('#quick-destination', 'Kyoto')
    page.locator('#quick-date').fill('2027-04-12')
    page.select_option('#quick-style', label='Foodie')
    page.get_by_role('button', name='Save this trip').click()
    page.wait_for_selector('#trip-dialog[open] .trip-item')
    assert page.locator('#trip-count').inner_text() == '1', 'Saved trip count did not update'
    assert page.locator('#trip-dialog .trip-item strong').inner_text() == 'Kyoto', 'Saved trip did not render'

    page.get_by_role('button', name='Ask about this').click()
    assert not page.locator('#trip-dialog').get_attribute('open'), 'Trip panel did not close before enquiry'
    assert page.locator('#journey-place').input_value() == 'Kyoto', 'Saved trip did not prefill inquiry'
    page.fill('#guest-name', 'Preview Browser Tester')
    page.fill('#guest-email', 'preview.browser@example.com')
    page.fill('#journey-notes', 'Synthetic browser test; no real travel request.')
    page.check('#guest-consent')
    traveler_request_keys = []
    traveler_response_dropped = {'value': False}

    def drop_first_traveler_response(route):
        payload = json.loads(route.request.post_data or '{}')
        traveler_request_keys.append(payload.get('submissionKey'))
        if not traveler_response_dropped['value']:
            traveler_response_dropped['value'] = True
            route.fetch()
            route.fulfill(status=503, content_type='application/json',
                          body=json.dumps({'error': 'Synthetic connection interruption after save.'}))
        else:
            route.continue_()

    page.route('**/api/inquiries', drop_first_traveler_response)
    page.get_by_role('button', name='Start a conversation').click()
    wait_for_text_contains(page.locator('#toast'), 'Your note wasn’t sent.',
                           timeout=8)
    assert page.locator('#guest-name').input_value() == 'Preview Browser Tester', 'Unconfirmed traveler inquiry was cleared before success'
    page.get_by_role('button', name='Start a conversation').click()
    wait_for_text_contains(page.locator('#toast'), 'already received')
    wait_for_text_contains(page.locator('#toast'), 'Reference:')
    page.wait_for_selector('#toast.visible')
    page.unroute('**/api/inquiries', drop_first_traveler_response)
    assert len(traveler_request_keys) == 2 and traveler_request_keys[0] and traveler_request_keys[0] == traveler_request_keys[1], \
        'Traveler retry did not reuse its submission key after the response was lost'
    assert page.locator('#guest-name').input_value() == '', 'Successful inquiry form did not clear'

    page.get_by_role('button', name='My trip').click()
    page.wait_for_selector('#trip-dialog[open] .trip-item')
    page.get_by_role('button', name='Remove').click()
    wait_for_text(page.locator('#trip-count'), '0')
    assert 'waiting for its first somewhere' in page.locator('#trip-list').inner_text(), 'Trip removal did not update notebook'
    page.locator('#trip-close').click()

    privacy = browser.new_page(viewport={'width': 390, 'height': 844})
    monitor(privacy)
    privacy_response = privacy.goto(base + '/privacy', wait_until='networkidle')
    assert privacy_response and privacy_response.status == 200, 'Privacy notice did not load'
    privacy_text = privacy.locator('body').inner_text().lower()
    assert 'business applications and claims' in privacy_text and 'retained indefinitely' in privacy_text, 'Privacy disclosure or current retention choice is missing'
    assert 'rayhanpatel9898@gmail.com' in privacy_text and 'not legal advice' in privacy_text \
        and 'or a statement that any particular law has been satisfied' in privacy_text, 'Privacy contact or legal-review disclaimer is missing'
    assert 'promises to reply within 24 hours' in privacy_text and 'outbound email is off in this local build' in privacy_text \
        and 'without a guaranteed expiry deadline' in privacy_text, 'Concierge, email or rate-limit retention disclosure is missing'
    assert 'host accounts:' in privacy_text and 'sign-in providers are disabled in this local build by default' in privacy_text, \
        'Local sign-in and host-account handling are described inaccurately'
    assert 'pseudonymous keys derived from request network information' in privacy_text \
        and 'plain ip is not stored in the rate-limit table' in privacy_text and 'no scheduled deletion' in privacy_text, \
        'Rate-limit data disclosure is incomplete or inaccurate'

    host = browser.new_page(viewport={'width': 390, 'height': 844})
    monitor(host)
    host_cdp = host.context.new_cdp_session(host)
    host_cdp.send('WebAuthn.enable')
    primary_authenticator_id = host_cdp.send('WebAuthn.addVirtualAuthenticator', {'options': {
        'protocol': 'ctap2', 'transport': 'internal', 'hasResidentKey': True,
        'hasUserVerification': True, 'isUserVerified': True, 'automaticPresenceSimulation': True,
    }})['authenticatorId']
    segment_page = host.goto(base + '/partners', wait_until='networkidle')
    assert segment_page and segment_page.status == 200, 'For Hosts page did not load'
    host_program_status = host.locator('#listing-fee-note').inner_text()
    assert 'Applications are free' in host_program_status and 'pricing has not been set' in host_program_status.lower(), 'Host page did not explain that fees are unset and applications are free'
    assert 'not active' in host_program_status.lower(), 'International checkout was presented as active'
    host_program_api = host.request.get(base + '/api/host-program').json()
    assert host_program_api['checkoutEnabled'] is False and host_program_api['listingFeeInr'] is None, 'Local host program unexpectedly enabled checkout or set a fee'
    host.select_option('#business-category', 'real_estate')
    assert host.locator('#listing-subcategory option[value="villa"]').count() == 1, 'Real-estate listing types did not appear'
    assert 'property' in host.locator('#listing-subcategory-label').inner_text().lower(), 'Real-estate listing label did not update'
    host.select_option('#business-category', 'tourism_company')
    assert host.locator('#business-specialty option[value="tour_operator"]').count() == 1, 'Tourism company specialties did not appear'
    assert host.locator('#listing-subcategory option[value="guided_tour"]').count() == 1, 'Tourism listing types did not appear'
    host.select_option('#business-category', 'small_business')
    assert host.locator('#business-specialty option[value="artisan_retail"]').count() == 1, 'Small-business specialties did not appear'
    assert host.locator('#listing-subcategory option[value="workshop_class"]').count() == 1, 'Small-business listing types did not appear'

    submission_id = submit_partner(host, name='Preview Browser Property', email='preview.browser.partner@example.com',
                                   business_category='real_estate', business_specialty='agency',
                                   listing_subcategory='villa', listing_title='Browser Test Garden Villa')
    anonymous = host.context.request.get(base + '/api/admin/review-queue')
    assert anonymous.status == 401, 'Review queue responded without its separate token'
    pending_profiles = host.context.request.get(base + '/api/partners').json()['profiles']
    pending_listings = host.context.request.get(base + '/api/listings').json()['listings']
    assert not any(item['id'] == submission_id for item in pending_profiles), 'Pending profile appeared in public directory'
    assert not any(item['id'] == submission_id for item in pending_listings), 'Pending listing appeared in public listing API'

    review = browser.new_page(viewport={'width': 390, 'height': 844})
    monitor(review)
    unlock_review(review)
    reviewer_identity = review.locator('#reviewer-identity').inner_text().lower()
    assert 'rayhanpatel9898@gmail.com' in reviewer_identity and 'review key controls access' in reviewer_identity, 'Reviewer account identity or actual access gate was not explained'
    assert 'no limit' in reviewer_identity and 'no automatic purge' in reviewer_identity, 'Selected retention setting was not shown to the authorized reviewer'
    inquiry_card = card_by_text(review.locator('#inquiry-queue'), 'preview.browser@example.com')
    assert inquiry_card.count() == 1, 'Authenticated reviewer did not see the private browser inquiry'
    assert 'Preview Browser Tester' in inquiry_card.inner_text(), 'Private traveler details are missing from the review queue'
    inquiry_card.get_by_label('Inquiry status').select_option('in_progress')
    inquiry_card.get_by_role('button', name='Save workflow').click()
    wait_until(lambda: 'in progress' in card_by_text(review.locator('#inquiry-queue'), 'preview.browser@example.com').inner_text().lower(),
               'Inquiry status did not update to in progress')
    wait_for_text_contains(review.locator('#queue-status'), 'No reply email was sent by this save action')
    with review.expect_download(timeout=5000) as inquiry_export_info:
        inquiry_card.get_by_role('button', name='Export traveler inquiry as JSON').click()
    inquiry_export = inquiry_export_info.value
    with open(inquiry_export.path(), 'r', encoding='utf-8') as exported_file:
        exported_inquiry = json.load(exported_file)
    assert exported_inquiry['recordType'] == 'traveler inquiry' and exported_inquiry['record']['email'] == 'preview.browser@example.com', 'Private inquiry JSON export omitted the source record'
    review.on('dialog', lambda dialog: dialog.accept())
    inquiry_card.get_by_role('button', name='Delete traveler inquiry').click()
    wait_until(lambda: card_by_text(review.locator('#inquiry-queue'), 'preview.browser@example.com').count() == 0,
               'Explicitly deleted inquiry remained in the review queue')

    legacy_card = card_by_text(review.locator('#legacy-application-queue'), 'Synthetic Legacy Business')
    assert legacy_card.count() == 1, 'Legacy production-shaped application was not visible in private review'
    assert 'original status: in_review' in legacy_card.inner_text().lower(), 'Legacy application status was not shown unchanged'
    assert legacy_card.get_by_role('button', name='Export legacy business application as JSON').is_visible(), 'Legacy application export control is missing'
    assert legacy_card.get_by_role('button', name='Delete legacy business application').is_visible(), 'Legacy application privacy deletion control is missing'
    assert legacy_card.get_by_role('button', name='Approve & publish').count() == 0 and legacy_card.get_by_role('button', name='Reject', exact=True).count() == 0, 'Legacy application unexpectedly has moderation actions'
    with review.expect_download(timeout=5000) as legacy_export_info:
        legacy_card.get_by_role('button', name='Export legacy business application as JSON').click()
    with open(legacy_export_info.value.path(), 'r', encoding='utf-8') as exported_file:
        exported_legacy = json.load(exported_file)
    assert exported_legacy['record']['application_status'] == 'in_review', 'Legacy JSON export changed or omitted its original status'

    business_card = card_by_text(review.locator('#submission-queue'), 'Preview Browser Property')
    assert business_card.count() == 1, 'Authenticated reviewer did not see the pending new host application'
    assert 'Preview Partner Tester' in business_card.inner_text(), 'Reviewer-only business contact details are missing'
    business_card_text = business_card.inner_text()
    assert 'business country · private' in business_card_text.lower() and 'Italy' in business_card_text, 'Business country was not shown privately to the reviewer'
    business_card.get_by_role('button', name='Approve & publish').click()
    wait_until(lambda: card_by_text(review.locator('#submission-queue'), 'Preview Browser Property').count() == 0,
               'Approved host application remained in the pending filter')
    approved_profiles = host.context.request.get(base + '/api/partners').json()['profiles']
    approved_listings = host.context.request.get(base + '/api/listings').json()['listings']
    assert not any(item['id'] == submission_id for item in approved_profiles), 'Partner approval published a profile before the listing was explicitly published'
    assert not any(item['id'] == submission_id for item in approved_listings), 'Partner approval published a listing before an explicit publication action'
    draft_response = host.context.request.get(base + '/api/admin/directory/listings?status=draft',
                                              headers={'Authorization': f'Bearer {review_token}'})
    assert draft_response.status == 200, 'Reviewer could not retrieve the approved partner draft'
    drafts = draft_response.json().get('listings', [])
    draft = next((item for item in drafts if item.get('partnerSubmissionId') == submission_id), None)
    assert draft and draft.get('status') == 'draft', 'Partner approval did not leave a private editable listing draft'
    publish_body = {
        'title': draft['title'], 'slug': f"browser-test-garden-villa-{submission_id}", 'type': 'stay',
        'summary': 'Synthetic browser-test listing; fictional and not an offer.',
        'description': 'Synthetic browser-test listing description for a local-only test; this is not a real property or offer.',
        'destinationId': 'destination-amalfi-coast', 'locationName': 'General destination only — synthetic test; no real property pin.',
        'latitude': None, 'longitude': None, 'hostStory': '', 'status': 'published', 'businessId': draft['businessId'],
        'isPlaceholder': False, 'isVerified': False, 'verificationNote': '', 'media': [],
    }
    publish_response = host.context.request.patch(
        base + f"/api/admin/directory/listings/{draft['id']}", data=json.dumps(publish_body),
        headers={'Authorization': f'Bearer {review_token}', 'Origin': base, 'Content-Type': 'application/json'},
    )
    assert publish_response.status == 200 and publish_response.json().get('listing', {}).get('status') == 'published', \
        f'Explicit local publication of the synthetic test listing failed: {publish_response.status} {publish_response.text()}'
    profiles = host.context.request.get(base + '/api/partners').json()['profiles']
    profile = next((item for item in profiles if item['id'] == submission_id), None)
    assert profile and profile['business_name'] == 'Preview Browser Property' and profile['business_category'] == 'real_estate', 'Approved property profile did not become public'
    assert 'contact_email' not in profile and 'contact_phone' not in profile and 'reviewer_note' not in profile and 'business_country' not in profile, 'Public profile leaked private contact, business country, or review data'
    listings = host.context.request.get(base + '/api/listings').json()['listings']
    assert any(item['id'] == submission_id and item['listing_title'] == 'Browser Test Garden Villa' and item['listing_subcategory'] == 'villa' for item in listings), 'Approved property listing did not become public'

    page.goto(base, wait_until='networkidle')
    page.wait_for_selector('#partner-listings:not([hidden])')
    partner_card = page.locator(f'#partner-{submission_id}')
    assert partner_card.is_visible(), 'Approved partner profile did not render on the homepage'
    assert partner_card.get_by_role('link', name='Visit business website').is_visible(), 'Approved website link was not rendered'
    claim_link = partner_card.get_by_role('link', name='Request to claim this profile')
    assert claim_link.get_attribute('href') == f'/partners?claim={submission_id}', 'Public profile claim link did not target this profile'
    claim_link.click()
    page.wait_for_url('**/partners?claim=*')
    claim_id = submit_partner(page, name='Preview Browser Claim', email='preview.browser.claim@example.com',
                              business_category='real_estate', business_specialty='property_manager',
                              listing_subcategory='home', listing_title='Updated Browser Garden Home',
                              claim_profile_id=submission_id, navigate=False)
    unlock_review(review)
    claim_card = card_by_text(review.locator('#submission-queue'), 'Preview Browser Claim')
    assert claim_card.count() == 1, 'Claim request did not reach the review queue'
    assert 'verify that this person is authorized' in claim_card.inner_text(), 'Claim authority warning is missing'
    claim_card.get_by_role('button', name='Verify claim & update profile').click()
    wait_until(lambda: card_by_text(review.locator('#submission-queue'), 'Preview Browser Claim').count() == 0,
               'Reviewed claim remained in the pending filter')
    profiles_after_claim = host.context.request.get(base + '/api/partners').json()['profiles']
    updated = next((item for item in profiles_after_claim if item['id'] == submission_id), None)
    assert updated and updated['business_name'] == 'Preview Browser Claim' and updated['business_specialty'] == 'property_manager', 'Verified claim did not update the existing profile'
    assert not any(item['id'] == claim_id for item in profiles_after_claim), 'Approved claim created a duplicate profile'
    updated_listings = host.context.request.get(base + '/api/listings').json()['listings']
    assert any(item['id'] == submission_id and item['listing_title'] == 'Updated Browser Garden Home' for item in updated_listings), 'Verified claim did not update the existing listing'

    rejected_id = submit_partner(host, name='Preview Browser Rejected Claim', email='preview.browser.rejected@example.com',
                                 business_category='real_estate', business_specialty='agency', listing=False,
                                 claim_profile_id=submission_id)
    unlock_review(review)
    rejected_card = card_by_text(review.locator('#submission-queue'), 'Preview Browser Rejected Claim')
    assert rejected_card.count() == 1, 'Rejection-test claim did not reach the queue'
    rejected_card.get_by_role('button', name='Reject', exact=True).click()
    wait_until(lambda: card_by_text(review.locator('#submission-queue'), 'Preview Browser Rejected Claim').count() == 0,
               'Rejected claim remained in the pending filter')
    profiles_after_reject = host.context.request.get(base + '/api/partners').json()['profiles']
    assert next(item for item in profiles_after_reject if item['id'] == submission_id)['business_name'] == 'Preview Browser Claim', 'Rejected claim changed the existing public profile'
    assert not any(item['id'] == rejected_id for item in profiles_after_reject), 'Rejected claim request appeared publicly'

    review.select_option('#status-filter', 'approved')
    approved_profile_card = review.locator(f'#submission-queue .submission[data-record-id="{submission_id}"]')
    wait_until(lambda: approved_profile_card.count() == 1, 'Approved profile could not be located to issue host access')
    approved_profile_card.get_by_role('button', name='Issue / reissue private invite').click()
    invite_input = approved_profile_card.locator('.host-invite-result input')
    wait_until(lambda: invite_input.count() == 1 and '#invite=' in invite_input.input_value(), 'Reviewer invitation link was not issued')
    invite_url = invite_input.input_value()
    assert invite_url.startswith(base + '/host-login#invite=') and '?invite=' not in invite_url, 'Invitation credential was not isolated in the URL fragment'
    assert 'one-use credential' in approved_profile_card.inner_text().lower(), 'Reviewer invitation warning is missing'

    host_login_response = host.goto(invite_url, wait_until='networkidle')
    assert host_login_response and host_login_response.status == 200, 'Host passkey invitation page did not load'
    dismiss_cookie_notice(host)
    assert host.locator('#activation-box').is_visible() and host.locator('#activation-button').is_visible(), 'Invitation did not reveal passkey setup'
    host.get_by_role('button', name='Register this device as a passkey').click()
    host.wait_for_url('**/host-portal', timeout=15000)
    host.wait_for_selector('#portal:not(.hidden)', timeout=10000)
    assert host.locator('#portal-title').inner_text() == 'Preview Browser Claim', 'Host account did not resolve to its approved claimed profile'
    assert 'preview.browser.claim@example.com' in host.locator('#account-identity').inner_text(), 'Host login email was not bound to the verified claim contact'
    assert host.locator('#listing-subcategory').input_value() == 'home', 'Host editor did not show the correct category-specific listing type'
    wait_until(lambda: host.locator('#passkey-list .inquiry').count() == 1, 'New host did not receive one registered passkey')
    host.get_by_role('button', name='Sign out').click()
    host.wait_for_url('**/host-login', timeout=10000)
    revoked_session = host.context.request.get(base + '/api/host/session')
    revoked_listing = host.context.request.get(base + '/api/host/listing')
    revoked_inquiries = host.context.request.get(base + '/api/host/inquiries')
    assert revoked_session.status == 401 and revoked_listing.status == 401 and revoked_inquiries.status == 401, \
        'Signing out did not immediately revoke access to the host session, listing, and inbox'
    host.get_by_role('button', name='Continue with passkey').click()
    host.wait_for_url('**/host-portal', timeout=15000)
    host.wait_for_selector('#portal:not(.hidden)', timeout=10000)
    assert host.locator('#portal-title').inner_text() == 'Preview Browser Claim', 'Host could not sign back in with the enrolled passkey'
    host_cdp.send('WebAuthn.removeVirtualAuthenticator', {'authenticatorId': primary_authenticator_id})
    backup_authenticator_id = host_cdp.send('WebAuthn.addVirtualAuthenticator', {'options': {
        'protocol': 'ctap2', 'transport': 'usb', 'hasResidentKey': True,
        'hasUserVerification': True, 'isUserVerified': True, 'automaticPresenceSimulation': True,
    }})['authenticatorId']
    host.get_by_role('button', name='Add a backup passkey').click()
    wait_until(lambda: host.locator('#passkey-list .inquiry').count() == 2, 'Host could not add a backup passkey')
    registered_passkeys = host.context.request.get(base + '/api/host/passkeys').json()['passkeys']
    assert len(registered_passkeys) == 2, 'Passkey security API did not return both registered credentials'
    host.on('dialog', lambda dialog: dialog.accept())
    host.locator('#passkey-list .button').first.click()
    wait_until(lambda: host.locator('#passkey-list .inquiry').count() == 1, 'Host could not remove one of its backup passkeys')
    remaining_passkeys = host.context.request.get(base + '/api/host/passkeys').json()['passkeys']
    assert len(remaining_passkeys) == 1 and host.locator('#passkey-list .button').is_disabled(), 'Portal did not protect the last remaining passkey'
    last_passkey_delete = host.context.request.delete(
        base + '/api/host/passkeys/' + remaining_passkeys[0]['id'],
        headers={'Origin': base, 'Content-Type': 'application/json'}, data=json.dumps({'confirm': True}))
    assert last_passkey_delete.status == 409, 'Host API allowed removal of the account’s final passkey'

    host.fill('#business-name', 'Preview Browser Host Managed')
    host.fill('#business-description', 'A synthetic approved business profile updated by its invited host in the local browser journey.')
    host.fill('#listing-name', 'Host Managed Garden Home')
    host.fill('#listing-detail', 'A quiet synthetic property description revised only by its authorized business host.')
    host.fill('#listing-description', 'A locally tested host edit to the approved listing description; no real offer is represented.')
    host.get_by_role('button', name='Submit changes for review').click()
    wait_for_text_contains(host.locator('#listing-status'), 'saved privately and will appear publicly only after Luxentia review')
    wait_until(lambda: host.locator('#profile-change-list .inquiry').filter(has_text='Update pending review').count() == 1,
               'Host profile update was not shown as pending review')
    wait_for_text_contains(host.locator('#profile-change-list'), 'remains private while Luxentia reviews it')
    assert host.locator('#portal-title').inner_text() == 'Preview Browser Claim', 'Pending host edits changed the approved profile before moderator approval'
    public_before_review = host.context.request.get(base + '/api/listings').json()['listings']
    assert any(item['id'] == submission_id and item['listing_title'] == 'Updated Browser Garden Home' for item in public_before_review), \
        'A pending host edit changed the public listing before review'
    assert not any(item['id'] == submission_id and item['listing_title'] == 'Host Managed Garden Home' for item in public_before_review), \
        'A pending host edit appeared publicly before review'

    unlock_review(review)
    profile_change_card = card_by_text(review.locator('#profile-change-queue'), 'Preview Browser Claim')
    wait_until(lambda: profile_change_card.count() == 1, 'Host profile edit did not reach the moderator queue')
    profile_change_card.get_by_role('button', name='Approve & publish changes').click()
    wait_until(lambda: profile_change_card.count() == 0, 'Approved host profile change remained in the pending queue')
    wait_for_text_contains(review.locator('#queue-status'), 'Host update approved and public records refreshed.')
    public_host_listing = host.context.request.get(base + '/api/listings').json()['listings']
    assert any(item['id'] == submission_id and item['listing_title'] == 'Host Managed Garden Home' for item in public_host_listing), \
        'Approved host edit did not update its own public listing'
    assert not any('preview.browser.claim@example.com' in str(item) for item in public_host_listing), 'Public listing API exposed host account email'


    host_two = browser.new_page(viewport={'width': 390, 'height': 844})
    monitor(host_two)
    host_two_cdp = host_two.context.new_cdp_session(host_two)
    host_two_cdp.send('WebAuthn.enable')
    host_two_cdp.send('WebAuthn.addVirtualAuthenticator', {'options': {
        'protocol': 'ctap2', 'transport': 'internal', 'hasResidentKey': True,
        'hasUserVerification': True, 'isUserVerified': True, 'automaticPresenceSimulation': True,
    }})
    second_submission_id = submit_partner(host_two, name='Preview Browser Tourism Company', email='preview.browser.tourism@example.com',
                                          business_category='tourism_company', business_specialty='tour_operator',
                                          listing_subcategory='guided_tour', listing_title='Browser Test Coast Walk')
    unlock_review(review)
    review.select_option('#status-filter', 'pending_review')
    second_business_card = card_by_text(review.locator('#submission-queue'), 'Preview Browser Tourism Company')
    wait_until(lambda: second_business_card.count() == 1, 'Second tourism host application did not render in the reviewer queue')
    second_business_card.get_by_role('button', name='Approve & publish').click()
    wait_until(lambda: card_by_text(review.locator('#submission-queue'), 'Preview Browser Tourism Company').count() == 0,
               'Second tourism profile remained in the pending filter')
    review.select_option('#status-filter', 'approved')
    second_approved_card = review.locator(f'#submission-queue .submission[data-record-id="{second_submission_id}"]')
    wait_until(lambda: second_approved_card.count() == 1, 'Second approved profile could not be located')
    second_approved_card.get_by_role('button', name='Issue / reissue private invite').click()
    second_invite_input = second_approved_card.locator('.host-invite-result input')
    wait_until(lambda: second_invite_input.count() == 1 and '#invite=' in second_invite_input.input_value(), 'Second host invitation was not issued')
    second_invite_url = second_invite_input.input_value()
    assert second_invite_url.startswith(base + '/host-login#invite='), 'Second host invite did not use the configured local origin'
    second_host_response = host_two.goto(second_invite_url, wait_until='networkidle')
    assert second_host_response and second_host_response.status == 200, 'Second host invitation page did not load'
    dismiss_cookie_notice(host_two)
    host_two.get_by_role('button', name='Register this device as a passkey').click()
    host_two.wait_for_url('**/host-portal', timeout=15000)
    host_two.wait_for_selector('#portal:not(.hidden)', timeout=10000)
    assert host_two.locator('#portal-title').inner_text() == 'Preview Browser Tourism Company', 'Second passkey was not bound to the second approved business'
    assert host_two.locator('#listing-subcategory').input_value() == 'guided_tour', 'Tourism host did not receive its own category-specific listing form'
    host_two.get_by_role('button', name='Sign out').click()
    host_two.wait_for_url('**/host-login', timeout=10000)
    host_two.get_by_role('button', name='Continue with passkey').click()
    host_two.wait_for_url('**/host-portal', timeout=15000)
    host_two.wait_for_selector('#portal:not(.hidden)', timeout=10000)
    assert host_two.locator('#portal-title').inner_text() == 'Preview Browser Tourism Company', 'Second host could not sign in to its own profile'

    second_drafts_response = review.context.request.get(
        base + '/api/admin/directory/listings?status=draft',
        headers={'Authorization': f'Bearer {review_token}'})
    assert second_drafts_response.status == 200, 'Reviewer could not retrieve the second approved partner draft'
    second_draft = next((item for item in second_drafts_response.json().get('listings', [])
                         if item.get('partnerSubmissionId') == second_submission_id), None)
    assert second_draft and second_draft.get('status') == 'draft', 'Partner approval did not leave the tourism listing private'
    listings_before_second_publish = host_two.context.request.get(base + '/api/listings').json()['listings']
    assert not any(item['id'] == second_submission_id for item in listings_before_second_publish), \
        'Partner approval automatically exposed the tourism listing before explicit publication'
    second_publish_body = {
        'title': second_draft['title'], 'slug': f'browser-test-coast-walk-{second_submission_id}', 'type': 'tour',
        'summary': 'Synthetic browser-test tourism listing; fictional and not an offer.',
        'description': 'Synthetic browser-test tourism description for a local-only test; not a real tour, route, or offer.',
        'destinationId': 'destination-amalfi-coast',
        'locationName': 'General destination only — synthetic test; no real tour route or meeting point.',
        'latitude': None, 'longitude': None, 'hostStory': '', 'status': 'published',
        'businessId': second_draft['businessId'], 'isPlaceholder': False, 'isVerified': False,
        'verificationNote': '', 'media': [],
    }
    second_publish_response = review.context.request.patch(
        base + f"/api/admin/directory/listings/{second_draft['id']}", data=json.dumps(second_publish_body),
        headers={'Authorization': f'Bearer {review_token}', 'Origin': base, 'Content-Type': 'application/json'},
    )
    assert second_publish_response.status == 200 and second_publish_response.json().get('listing', {}).get('status') == 'published', \
        f'Explicit local publication of the synthetic tourism listing failed: {second_publish_response.status} {second_publish_response.text()}'
    second_public_listings = host_two.context.request.get(base + '/api/listings').json()['listings']
    assert any(item['id'] == second_submission_id and item['listing_title'] == 'Browser Test Coast Walk'
               for item in second_public_listings), 'Explicitly published synthetic tourism listing was not public'
    second_public_detail_response = host_two.context.request.get(
        base + f"/api/directory/listings/{second_publish_body['slug']}")
    assert second_public_detail_response.status == 200, 'Published tourism listing was not available on its public detail API'
    second_public_detail = second_public_detail_response.json()['listing']
    assert second_public_detail.get('status') == 'published' and second_public_detail.get('isPlaceholder') is False \
        and second_public_detail.get('isVerified') is False, 'Synthetic tourism listing was not published as unverified, non-placeholder content'

    directory_response = host.goto(base + f'/directory?listing={submission_id}', wait_until='networkidle')
    assert directory_response and directory_response.status == 200, 'Public business directory did not load'
    directory_card = host.locator(f'#listing-{submission_id}')
    assert directory_card.is_visible() and 'Host Managed Garden Home' in directory_card.inner_text(), 'Host-updated profile did not render in public directory'
    directory_copy = directory_card.locator('.form').inner_text().lower()
    assert 'optional timing answer and message will be shared with this business' in directory_copy, 'Directory form did not explain that optional timing is shared'
    assert 'i agree to share my contact details, optional timing answer and message' in directory_copy, 'Directory form consent did not explicitly cover optional timing'
    directory_card.locator('input[name="name"]').fill('Preview Browser Listing Guest')
    directory_card.locator('input[name="email"]').fill('preview.browser.host.guest@example.com')
    directory_card.locator('select[name="timing"]').select_option('Next 3 months')
    directory_card.locator('textarea[name="notes"]').fill('A synthetic directory inquiry about this approved test listing and its details.')
    directory_card.locator('input[name="consent"]').check()
    listing_request_keys = []
    listing_response_dropped = {'value': False}

    def drop_first_listing_response(route):
        payload = json.loads(route.request.post_data or '{}')
        listing_request_keys.append(payload.get('submissionKey'))
        if not listing_response_dropped['value']:
            listing_response_dropped['value'] = True
            route.fetch()
            route.fulfill(status=503, content_type='application/json',
                          body=json.dumps({'error': 'Synthetic connection interruption after save.'}))
        else:
            route.continue_()

    listing_inquiry_route = f'**/api/listings/{submission_id}/inquiries'
    host.route(listing_inquiry_route, drop_first_listing_response)
    directory_card.get_by_role('button', name='Send private inquiry').click()
    wait_until(lambda: 'error' in directory_card.locator('.status').get_attribute('class').split(),
               'Lost listing-inquiry confirmation did not leave a visible retry state')
    assert directory_card.locator('input[name="email"]').input_value() == 'preview.browser.host.guest@example.com', \
        'Unconfirmed listing inquiry was cleared before success'
    directory_card.get_by_role('button', name='Send private inquiry').click()
    wait_for_text_contains(directory_card.locator('.status'), 'already received')
    wait_for_text_contains(directory_card.locator('.status'), 'available to Preview Browser Host Managed')
    wait_for_text_contains(directory_card.locator('.status'), 'Reference:')
    host.unroute(listing_inquiry_route, drop_first_listing_response)
    assert len(listing_request_keys) == 2 and listing_request_keys[0] and listing_request_keys[0] == listing_request_keys[1], \
        'Listing inquiry retry did not reuse its submission key after the response was lost'
    assert 'no email alert, availability check or booking is created' in directory_card.locator('.form').inner_text().lower(), 'Directory inquiry did not disclose its no-booking/no-alert boundary'

    second_directory_response = host_two.goto(base + f'/directory?listing={second_submission_id}', wait_until='networkidle')
    assert second_directory_response and second_directory_response.status == 200, 'Second listing directory form did not load'
    second_directory_card = host_two.locator(f'#listing-{second_submission_id}')
    assert second_directory_card.is_visible() and 'Browser Test Coast Walk' in second_directory_card.inner_text(), 'Second approved tourism listing did not render'
    second_directory_card.locator('input[name="name"]').fill('Preview Browser Tour Guest')
    second_directory_card.locator('input[name="email"]').fill('preview.browser.tour.guest@example.com')
    second_directory_card.locator('select[name="timing"]').select_option('Flexible')
    second_directory_card.locator('textarea[name="notes"]').fill('A synthetic directory inquiry about the approved tourism test listing.')
    second_directory_card.locator('input[name="consent"]').check()
    second_directory_card.get_by_role('button', name='Send private inquiry').click()
    wait_for_text_contains(second_directory_card.locator('.status'), 'available to Preview Browser Tourism Company')
    assert 'preview.browser.host.guest@example.com' not in host.context.request.get(base + '/api/listings').text(), 'Directory guest PII leaked through the public listing API'
    assert 'preview.browser.tour.guest@example.com' not in host_two.context.request.get(base + '/api/listings').text(), 'Second directory guest PII leaked through the public listing API'

    host.goto(base + '/host-portal', wait_until='networkidle')
    host.wait_for_selector('#portal:not(.hidden)', timeout=10000)
    listing_guest = host.locator('#inquiry-list .inquiry').filter(has_text='preview.browser.host.guest@example.com')
    wait_until(lambda: listing_guest.count() == 1, 'First invited host could not see its own listing inquiry')
    assert 'Considering: Next 3 months' in listing_guest.inner_text(), 'First host could not see the selected inquiry timing'
    assert listing_guest.get_by_label('Inquiry status').count() == 1, 'Host inquiry status control has no associated accessible label'
    host.get_by_role('button', name='Refresh inquiries').click()
    wait_for_text_contains(host.locator('#inquiry-refresh-status'), 'Inbox checked at')
    assert listing_guest.count() == 1, 'Manual refresh cleared the host inquiry before its response arrived'
    first_host_inquiries = host.context.request.get(base + '/api/host/inquiries').json()['inquiries']
    assert len(first_host_inquiries) == 1, 'First host could see another business inquiry'
    assert first_host_inquiries[0]['email'] == 'preview.browser.host.guest@example.com' \
        and all(item['email'] != 'preview.browser.tour.guest@example.com' for item in first_host_inquiries), \
        'First host inbox exposed the second business’s traveler contact details'
    first_inquiry_id = first_host_inquiries[0]['id']
    listing_guest.get_by_label('Inquiry status').select_option('in_progress')
    wait_for_text_contains(host.locator('#inquiry-status'), 'Changing status does not send a reply.')

    host_two.goto(base + '/host-portal', wait_until='networkidle')
    host_two.wait_for_selector('#portal:not(.hidden)', timeout=10000)
    tour_guest = host_two.locator('#inquiry-list .inquiry').filter(has_text='preview.browser.tour.guest@example.com')
    wait_until(lambda: tour_guest.count() == 1, 'Second invited host could not see its own listing inquiry')
    assert 'Considering: Flexible' in tour_guest.inner_text(), 'Second host could not see the selected inquiry timing'
    second_host_inquiries = host_two.context.request.get(base + '/api/host/inquiries').json()['inquiries']
    assert len(second_host_inquiries) == 1, 'Second host could see another business inquiry'
    assert second_host_inquiries[0]['email'] == 'preview.browser.tour.guest@example.com' \
        and all(item['email'] != 'preview.browser.host.guest@example.com' for item in second_host_inquiries), \
        'Second host inbox exposed the first business’s traveler contact details'
    second_inquiry_id = second_host_inquiries[0]['id']
    cross_first = host.context.request.patch(base + f'/api/host/inquiries/{second_inquiry_id}',
        headers={'Origin': base, 'Content-Type': 'application/json'}, data=json.dumps({'status': 'contacted'}))
    cross_second = host_two.context.request.patch(base + f'/api/host/inquiries/{first_inquiry_id}',
        headers={'Origin': base, 'Content-Type': 'application/json'}, data=json.dumps({'status': 'closed'}))
    assert cross_first.status == 404 and cross_second.status == 404, 'A host could access or change another business inquiry'
    cross_profile = host.context.request.patch(base + '/api/host/listing',
        headers={'Origin': base, 'Content-Type': 'application/json'}, data=json.dumps({'profileId': second_submission_id, 'businessName': 'Cross-tenant attempt'}))
    assert cross_profile.status == 400, 'A host could target another approved profile through the listing API'
    host_review_result = review.context.request.get(base + '/api/admin/review-queue?partnerStatus=all', headers={'Authorization': f'Bearer {review_token}'}).json()
    assert any(item.get('email') == 'preview.browser.host.guest@example.com' and item.get('partner_business_name') == 'Preview Browser Host Managed' for item in host_review_result['inquiries']), 'First listing inquiry was not visible to authorized internal review'
    assert any(item.get('email') == 'preview.browser.tour.guest@example.com' and item.get('partner_business_name') == 'Preview Browser Tourism Company' for item in host_review_result['inquiries']), 'Second listing inquiry was not visible to authorized internal review'

    reused_invite = browser.new_page(viewport={'width': 390, 'height': 844})
    reused_invite.goto(invite_url, wait_until='networkidle')
    dismiss_cookie_notice(reused_invite)
    reused_invite.get_by_role('button', name='Register this device as a passkey').click()
    wait_for_text_contains(reused_invite.locator('#activation-status'), 'invalid, expired, already used')
    reused_invite.close()

    unlock_review(review)
    listing_guest_card = card_by_text(review.locator('#inquiry-queue'), 'preview.browser.host.guest@example.com')
    assert listing_guest_card.count() == 1 and 'Listing inquiry' in listing_guest_card.inner_text(), 'Reviewer did not identify the host-bound inquiry'
    listing_guest_card.get_by_role('button', name='Delete listing inquiry').click()
    wait_until(lambda: card_by_text(review.locator('#inquiry-queue'), 'preview.browser.host.guest@example.com').count() == 0,
               'Synthetic directory inquiry remained after explicit cleanup')
    second_listing_guest_card = card_by_text(review.locator('#inquiry-queue'), 'preview.browser.tour.guest@example.com')
    assert second_listing_guest_card.count() == 1, 'Second synthetic listing inquiry was missing from authorized review'
    second_listing_guest_card.get_by_role('button', name='Delete listing inquiry').click()
    wait_until(lambda: card_by_text(review.locator('#inquiry-queue'), 'preview.browser.tour.guest@example.com').count() == 0,
               'Second synthetic directory inquiry remained after explicit cleanup')
    review.select_option('#status-filter', 'approved')
    approved_profile_card = review.locator(f'#submission-queue .submission[data-record-id="{submission_id}"]')
    wait_until(lambda: approved_profile_card.count() == 1, 'Approved profile could not be located for an explicit deletion test')
    approved_profile_card.get_by_role('button', name='Delete business application').click()
    wait_until(lambda: approved_profile_card.count() == 0, 'Explicitly deleted approved profile remained in the review queue')
    second_approved_card = review.locator(f'#submission-queue .submission[data-record-id="{second_submission_id}"]')
    wait_until(lambda: second_approved_card.count() == 1, 'Second approved profile could not be located for explicit deletion')
    second_approved_card.get_by_role('button', name='Delete business application').click()
    wait_until(lambda: second_approved_card.count() == 0, 'Explicitly deleted second profile remained in the review queue')
    profiles_after_delete = host.context.request.get(base + '/api/partners').json()['profiles']
    listings_after_delete = host.context.request.get(base + '/api/listings').json()['listings']
    assert not any(item['id'] == submission_id for item in profiles_after_delete), 'Deleted approved profile remained public'
    assert not any(item['id'] == submission_id for item in listings_after_delete), 'Deleted approved listing remained public'
    assert not any(item['id'] == second_submission_id for item in profiles_after_delete), 'Deleted second approved profile remained public'
    assert not any(item['id'] == second_submission_id for item in listings_after_delete), 'Deleted second approved listing remained public'
    assert host.context.request.get(base + '/api/host/session').status == 401, 'Deleting the first profile did not revoke its host session'
    assert host_two.context.request.get(base + '/api/host/session').status == 401, 'Deleting the second profile did not revoke its host session'
    for path in ('/', '/privacy', '/partners', '/directory', '/host-login', '/host-portal', '/review', '/api/health', '/api/partners', '/api/listings'):
        with urlopen(Request(base + path, method='GET')) as route_response:
            headers = {key.lower() for key in route_response.headers.keys()}
            for key in ('content-security-policy', 'x-frame-options', 'referrer-policy', 'x-content-type-options'):
                assert key in headers, f'Missing security header on {path}: {key}'
    assert not errors and not failed_responses, f'Browser errors: {errors}; failed responses: {failed_responses}'
    print('PASS: mobile traveler flow; protected review; legacy preservation; approved host invite; resident passkey registration, sign-in, backup management and recovery guard; own-profile editing; consented directory inquiries; host inquiry tracking; security headers; public PII redaction; and synthetic cleanup.')
    print('Browser-created synthetic inquiry/profile/claim/host rows were explicitly removed; the local legacy compatibility fixture remains for the preservation assertion.')
    browser.close()
