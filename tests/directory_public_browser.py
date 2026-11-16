import json
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

base = os.environ.get('BASE_URL', 'http://127.0.0.1:8788').rstrip('/')
if urlparse(base).hostname not in {'127.0.0.1', 'localhost'}:
    raise SystemExit('Public directory browser test is restricted to a local Worker.')
if os.environ.get('DIRECTORY_TEST_D1_ISOLATED') != 'yes':
    raise SystemExit('Refusing the trip-save write test without DIRECTORY_TEST_D1_ISOLATED=yes; use a dedicated local D1 persistence directory.')

with sync_playwright() as playwright:
    system_chromium = os.environ.get('CHROMIUM_EXECUTABLE', '/usr/bin/chromium')
    launch_options = {'headless': True}
    if Path(system_chromium).exists():
        launch_options.update(executable_path=system_chromium, args=['--no-sandbox'])
    browser = playwright.chromium.launch(**launch_options)
    page = browser.new_page()
    page_errors = []
    page.on('pageerror', lambda error: page_errors.append(str(error)))
    page.route('**/hero-maldives-optimized.webp', lambda route: route.fulfill(status=404))

    response = page.goto(f'{base}/destinations', wait_until='networkidle')
    if not response or response.status != 200:
        raise AssertionError('The destinations index did not load.')
    page.locator('#destination-grid .destination-card').first.wait_for(timeout=10000)
    if page.locator('#destination-grid .destination-card').count() != 3:
        raise AssertionError('The destinations index did not hydrate all three directory destinations.')
    consent_banner = page.locator('#cookie-consent')
    if consent_banner.is_visible():
        page.get_by_role('button', name='Use essential only').click()
        expect(consent_banner).to_be_hidden()

    page.set_viewport_size({'width': 390, 'height': 844})
    for path in ['/', '/destinations', '/stays', '/experiences']:
        mobile_page = page.goto(f'{base}{path}', wait_until='networkidle')
        if not mobile_page or mobile_page.status != 200:
            raise AssertionError(f'Mobile route {path} did not load.')
        if path == '/':
            expect(page.locator('.hero-photo')).to_have_attribute('src', '/directory-placeholder.svg', timeout=10000)
            expect(page.locator('.hero .image-fallback-label')).to_contain_text('Illustration placeholder only', timeout=10000)
        if page.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth'):
            raise AssertionError(f'Mobile route {path} overflows horizontally at 390px.')
    page.set_viewport_size({'width': 1365, 'height': 1000})

    response = page.goto(f'{base}/destinations/amalfi-coast', wait_until='networkidle')
    if not response or response.status != 200 or page.url.rstrip('/').endswith('/destination-detail'):
        raise AssertionError('The clean destination URL did not retain its path while serving the detail page.')
    expect(page.locator('#destination-title')).to_have_text('Amalfi Coast', timeout=10000)
    if page.locator('#destination-listings .catalog-item').count() < 6:
        raise AssertionError('The destination detail page did not render its six seeded listings.')
    if not page.locator('#destination-placeholder').is_visible():
        raise AssertionError('The destination sample label is not visible.')
    destination_schema = page.locator('script[data-schema]').text_content() or '{}'
    if '"@type":"Place"' not in destination_schema:
        raise AssertionError('The destination detail page did not publish Place structured data.')
    page.locator('#save-destination').click()
    page.get_by_text('Saved to your trip notebook for Amalfi Coast.', exact=True).wait_for(timeout=10000)
    destination_query_page = page.goto(f'{base}/destinations/amalfi-coast/?source=smoke', wait_until='networkidle')
    if not destination_query_page or destination_query_page.status != 200:
        raise AssertionError('The destination detail with a trailing slash and query did not load.')
    destination_canonical = f'{base}/destinations/amalfi-coast'
    if page.locator('link[rel="canonical"]').get_attribute('href') != destination_canonical:
        raise AssertionError('The hydrated destination canonical did not normalize its trailing slash and query string.')
    if page.locator('meta[property="og:url"]').get_attribute('content') != destination_canonical:
        raise AssertionError('The hydrated destination Open Graph URL did not normalize its trailing slash and query string.')

    stay_path = '/stays/amalfi-sample-cliffside-stay'
    response = page.goto(f'{base}{stay_path}', wait_until='networkidle')
    if not response or response.status != 200 or page.url.rstrip('/') != f'{base}{stay_path}':
        raise AssertionError('The clean stay URL did not load without redirecting.')
    expect(page.locator('#listing-title')).to_contain_text('Cliffside rooms', timeout=10000)
    if page.locator('#listing-tags li').count() < 1 or page.locator('#listing-moods li').count() < 1:
        raise AssertionError('The stay page did not render listing tags and moods.')
    if 'Fictional placeholder host story' not in page.locator('#host-story').inner_text():
        raise AssertionError('The sample host story was not visibly identified as placeholder content.')
    if 'Not verified' not in page.locator('#verified-badge').inner_text():
        raise AssertionError('A placeholder listing did not show its unverified badge state.')
    if not page.locator('#business-website').is_hidden():
        raise AssertionError('A sample placeholder business website was incorrectly shown as real.')
    if 'Approximate destination only' not in page.locator('#map-precision').inner_text():
        raise AssertionError('The sample listing map did not identify destination-level precision.')
    if page.locator('#listing-gallery img').count() < 1 or 'placeholder' not in page.locator('#listing-gallery img').first.get_attribute('alt').lower():
        raise AssertionError('The listing gallery did not use clearly labelled placeholder imagery.')
    expect(page.locator('#save-to-trip')).to_be_disabled()
    if 'cannot be saved as real trip ideas' not in page.locator('#save-status').inner_text():
        raise AssertionError('A fictional listing detail did not explain why Save-to-trip is disabled.')
    page.set_viewport_size({'width': 390, 'height': 844})
    mobile_destination = page.goto(f'{base}/destinations/amalfi-coast', wait_until='networkidle')
    if not mobile_destination or mobile_destination.status != 200:
        raise AssertionError('The destination detail did not load at a 390px viewport.')
    expect(page.locator('#destination-title')).to_have_text('Amalfi Coast', timeout=10000)
    if page.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth'):
        raise AssertionError('The destination detail overflows horizontally at 390px.')
    mobile_stay = page.goto(f'{base}{stay_path}/?source=smoke', wait_until='networkidle')
    if not mobile_stay or mobile_stay.status != 200:
        raise AssertionError('The listing detail did not load at a 390px viewport.')
    expect(page.locator('#listing-title')).to_contain_text('Cliffside rooms', timeout=10000)
    expect(page.locator('#save-to-trip')).to_be_disabled()
    expectedCanonical = f'{base}{stay_path}'
    if page.locator('link[rel="canonical"]').get_attribute('href') != expectedCanonical:
        raise AssertionError('The hydrated listing canonical did not remove its trailing slash and query string.')
    if page.locator('meta[property="og:url"]').get_attribute('content') != expectedCanonical:
        raise AssertionError('The hydrated listing Open Graph URL did not remove its trailing slash and query string.')
    if page.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth'):
        raise AssertionError('The listing detail overflows horizontally at 390px.')
    expect(page.locator('#send-inquiry')).to_be_hidden()
    expect(page.locator('#listing-inquiry-form')).to_be_hidden()
    expect(page.locator('#placeholder-inquiry-note')).to_be_visible()

    experience_path = '/experiences/maldives-sample-manta-watch'
    response = page.goto(f'{base}{experience_path}', wait_until='networkidle')
    if not response or response.status != 200 or page.url.rstrip('/') != f'{base}{experience_path}':
        raise AssertionError('The clean experience URL did not load without redirecting.')
    expect(page.locator('#listing-kind')).to_have_text('Experience', timeout=10000)
    if 'Maldives' not in page.locator('#listing-destination').inner_text():
        raise AssertionError('The experience page did not load data for its path slug.')

    synthetic_listing = {
        'id': 'synthetic-listing-id', 'slug': 'synthetic-stay', 'title': 'Synthetic Test Stay', 'type': 'stay',
        'summary': 'Synthetic local-only listing used to test the inquiry form.',
        'description': 'This synthetic listing is used only by a browser regression test.',
        'destination': {'name': 'Ubud', 'country': 'Indonesia'}, 'business': {'name': 'Synthetic Local Host', 'website': ''},
        'isPlaceholder': False, 'isVerified': False, 'media': [], 'tags': [], 'moods': [], 'mapPrecision': 'destination',
    }
    listing_detail_html = (Path(__file__).resolve().parents[1] / 'public' / 'listing-detail.html').read_text()
    page.route(f'{base}/stays/synthetic-stay',
               lambda route: route.fulfill(status=200, content_type='text/html', body=listing_detail_html))
    page.route(f'{base}/api/directory/listings/synthetic-stay',
               lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps({'listing': synthetic_listing})))
    submitted_requests = []
    def mock_inquiry(route):
        submitted_requests.append(json.loads(route.request.post_data or '{}'))
        route.fulfill(status=201, content_type='application/json', body=json.dumps({
            'ok': True, 'reference': 'synthetic-local-reference', 'emailConfirmation': 'disabled',
            'message': 'Your request is in Luxentia’s private inquiry queue. No live availability was checked; this is not a reservation, booking confirmation, or payment.',
        }))
    page.route(f'{base}/api/directory/listings/synthetic-stay/inquiries', mock_inquiry)
    synthetic_page = page.goto(f'{base}/stays/synthetic-stay', wait_until='networkidle')
    if not synthetic_page or synthetic_page.status != 200:
        raise AssertionError('The synthetic real listing detail did not load.')
    expect(page.locator('#listing-inquiry-form')).to_be_visible(timeout=10000)
    page.locator('#listing-inquiry-name').fill('Synthetic Traveler')
    page.locator('#listing-inquiry-email').fill('traveler@example.test')
    page.locator('#request-check-in').fill('2030-02-10')
    page.locator('#request-check-out').fill('2030-02-14')
    page.locator('#request-stay-party-size').fill('3')
    page.locator('#listing-inquiry-message').fill('Please tell me more about this synthetic stay and its location.')
    page.locator('#listing-inquiry-consent').check()
    page.locator('#listing-inquiry-submit').click()
    expect(page.locator('#listing-inquiry-status')).to_contain_text('not a reservation', timeout=10000)
    if len(submitted_requests) != 1:
        raise AssertionError('The request form did not submit exactly once to the mocked local endpoint.')
    request_payload = submitted_requests[0]
    if request_payload.get('checkIn') != '2030-02-10' or request_payload.get('checkOut') != '2030-02-14' or request_payload.get('partySize') != '3':
        raise AssertionError('The stay request did not carry the chosen dates and guest count.')
    if request_payload.get('consent') is not True or 'synthetic stay' not in request_payload.get('notes', '').lower():
        raise AssertionError('The stay request omitted the user’s message or consent.')

    for path in ['/stays', '/experiences', '/about', '/contact', '/faq', '/terms']:
        result = page.goto(f'{base}{path}', wait_until='networkidle')
        if not result or result.status != 200:
            raise AssertionError(f'Existing page route {path} did not resolve.')

    fallback_fixture = {
        'listing': {
            'id': 'synthetic-image-fallback', 'slug': 'amalfi-sample-lemon-grove-stay', 'title': 'Synthetic missing-photo listing',
            'type': 'stay', 'summary': 'Synthetic test fixture only.', 'description': 'Not a real property or offer.',
            'destination': {'slug': 'amalfi-coast', 'name': 'Amalfi Coast', 'region': 'Campania', 'country': 'Italy'},
            'business': {'name': 'Synthetic test business', 'website': ''},
            'media': [{'url': '/broken-catalog-image-smoke.jpg', 'altText': 'A vanished test photograph.',
                       'attribution': 'Synthetic photo credit', 'licenseUrl': 'https://example.test/license'}],
            'tags': [], 'moods': [], 'isPlaceholder': False, 'isVerified': False, 'status': 'published',
            'mapPrecision': 'destination', 'latitude': 40.6, 'longitude': 14.5, 'hostStory': '', 'reviewSummary': None,
        },
    }
    page.route('**/api/directory/listings/amalfi-sample-lemon-grove-stay',
               lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps(fallback_fixture)))
    page.route('**/broken-catalog-image-smoke.jpg', lambda route: route.fulfill(status=404))
    failed_photo_page = page.goto(f'{base}/stays/amalfi-sample-lemon-grove-stay', wait_until='networkidle')
    if not failed_photo_page or failed_photo_page.status != 200:
        raise AssertionError(f'The synthetic failed-photo listing page did not load (status={failed_photo_page.status if failed_photo_page else None}, url={page.url}).')
    expect(page.locator('#listing-title')).to_contain_text('Synthetic missing-photo listing', timeout=10000)
    fallback_caption = page.locator('#listing-gallery figcaption')
    expect(fallback_caption).to_contain_text('Illustration placeholder only', timeout=10000)
    expect(fallback_caption).not_to_contain_text('Synthetic photo credit')
    if not page.locator('#listing-gallery img').get_attribute('src').endswith('/directory-placeholder.svg'):
        raise AssertionError('A failed catalog image did not switch to the local illustration.')

    wrong_collection_fixture = {
        'listing': {
            'id': 'synthetic-wrong-collection', 'slug': 'amalfi-sample-lemon-grove-stay', 'title': 'Synthetic wrong-collection stay',
            'type': 'stay', 'summary': 'Synthetic test fixture only.', 'description': 'Not a real property or offer.',
            'destination': {'slug': 'amalfi-coast', 'name': 'Amalfi Coast', 'region': 'Campania', 'country': 'Italy'},
            'business': {'name': 'Synthetic test business', 'website': ''}, 'media': [], 'tags': [], 'moods': [],
            'isPlaceholder': False, 'isVerified': False, 'status': 'published', 'mapPrecision': 'destination',
            'latitude': 40.6, 'longitude': 14.5, 'hostStory': '', 'reviewSummary': None,
        },
    }
    page.route('**/api/directory/listings/amalfi-sample-lemon-grove-stay',
               lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps(wrong_collection_fixture)))
    wrong_alias = page.goto(f'{base}/experiences/amalfi-sample-lemon-grove-stay', wait_until='networkidle')
    if not wrong_alias or wrong_alias.status != 200:
        raise AssertionError('The wrong-collection detail alias did not load.')
    expect(page.locator('#listing-title')).to_contain_text('Synthetic wrong-collection stay', timeout=10000)
    wrong_canonical = f'{base}/stays/amalfi-sample-lemon-grove-stay'
    if page.locator('link[rel="canonical"]').get_attribute('href') != wrong_canonical:
        raise AssertionError('A stay under an experiences alias did not hydrate to its canonical stays URL.')
    if page.locator('meta[name="robots"]').get_attribute('content') != 'noindex, follow':
        raise AssertionError('A wrong-collection stay alias became indexable after hydration.')

    if page_errors:
        raise AssertionError('Browser JavaScript errors occurred: ' + '; '.join(page_errors))
    browser.close()

print('Directory public browser test passed: clean URL templates, API hydration, placeholders, tags/moods, map precision, verified state, no-date trip saves, inquiry context, and existing page routes.')
