import base64
import json
import os
import re
import shutil
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import expect, sync_playwright

BASE_URL = os.environ.get('BASE_URL', 'http://127.0.0.1:8791').rstrip('/')
assert urlsplit(BASE_URL).hostname in ('127.0.0.1', 'localhost'), 'Browser tests are restricted to a local Worker; do not use production or a hosted preview.'

LISTINGS = [
    {
        'id': 'sample-maldives-stay', 'slug': 'maldives-sample-lagoon-stay', 'title': '(Sample listing) Lagoon villa', 'type': 'stay',
        'summary': 'Fictional sample stay — not a real property or offer.', 'description': 'Fictional placeholder description.',
        'isPlaceholder': True, 'isVerified': False,
        'placeholderNotice': 'Fictional placeholder only — not a real listing, offer, host, image, rating, review, or verified business.',
        'destination': {'slug': 'maldives', 'name': 'Maldives', 'region': 'Indian Ocean', 'country': 'Maldives', 'latitude': 3.2028, 'longitude': 73.2207},
        'moods': [{'slug': 'unhurried', 'label': 'Unhurried'}], 'tags': [{'slug': 'coast', 'label': 'Coast'}],
        'media': [{'url': '/directory-placeholder.svg', 'isPlaceholder': True}],
    },
    {
        'id': 'sample-amalfi-stay', 'slug': 'amalfi-sample-cliffside-stay', 'title': '(Sample listing) Cliffside rooms', 'type': 'stay',
        'summary': 'Fictional sample stay — not a real property or offer.', 'description': 'Fictional placeholder description.',
        'isPlaceholder': True, 'isVerified': False,
        'destination': {'slug': 'amalfi-coast', 'name': 'Amalfi Coast', 'region': 'Campania', 'country': 'Italy', 'latitude': 40.6281, 'longitude': 14.4847},
        'moods': [{'slug': 'romantic', 'label': 'Romantic'}], 'tags': [{'slug': 'coast', 'label': 'Coast'}],
        'media': [{'url': '/directory-placeholder.svg', 'isPlaceholder': True}],
    },
    {
        'id': 'sample-ubud-dining', 'slug': 'ubud-sample-plant-based-dining', 'title': '(Sample listing) Plant-based warung', 'type': 'dining',
        'summary': 'Fictional sample dining listing — not a real restaurant or offer.', 'description': 'Fictional placeholder description.',
        'isPlaceholder': True, 'isVerified': False,
        'destination': {'slug': 'ubud', 'name': 'Ubud', 'region': 'Bali', 'country': 'Indonesia', 'latitude': -8.5069, 'longitude': 115.2625},
        'moods': [{'slug': 'indulgent', 'label': 'Indulgent'}], 'tags': [{'slug': 'culinary', 'label': 'Culinary'}],
        'media': [{'url': '/directory-placeholder.svg', 'isPlaceholder': True}],
    },
    {
        'id': 'local-real-kyoto-stay', 'slug': 'local-real-kyoto-stay', 'title': 'Local test Kyoto stay', 'type': 'stay',
        'summary': 'Synthetic browser-test listing only.', 'description': 'This record exists only in the isolated browser test.',
        'isPlaceholder': False, 'isVerified': False,
        'destination': {'slug': 'kyoto', 'name': 'Kyoto', 'region': 'Kyoto Prefecture', 'country': 'Japan'},
        'moods': [{'slug': 'quiet', 'label': 'Quiet'}], 'tags': [{'slug': 'culture', 'label': 'Culture'}],
        'media': [{'url': '/missing-photo-test-fixture.jpg'}],
    },
]
DESTINATIONS = [
    {'slug': 'amalfi-coast', 'name': 'Amalfi Coast', 'region': 'Campania', 'country': 'Italy'},
    {'slug': 'maldives', 'name': 'Maldives', 'region': 'Indian Ocean', 'country': 'Maldives'},
    {'slug': 'ubud', 'name': 'Ubud', 'region': 'Bali', 'country': 'Indonesia'},
]
TINY_PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jv3sAAAAASUVORK5CYII=')


def main():
    tile_requests = []
    plan_posts = []
    route_status = {}

    with sync_playwright() as p:
        launch_options = {'headless': True}
        chromium_path = os.environ.get('CHROMIUM_PATH') or shutil.which('chromium') or shutil.which('google-chrome')
        if chromium_path:
            launch_options['executable_path'] = chromium_path
        browser = p.chromium.launch(**launch_options)
        context = browser.new_context(viewport={'width': 1365, 'height': 1000})

        def api_route(route):
            request = route.request
            path = urlsplit(request.url).path
            if path == '/api/directory/listings':
                route.fulfill(status=200, content_type='application/json', body=json.dumps({'listings': LISTINGS}))
            elif path == '/api/destinations':
                route.fulfill(status=200, content_type='application/json', body=json.dumps({'destinations': DESTINATIONS}))
            elif path == '/api/plans' and request.method == 'POST':
                plan_posts.append(request.post_data_json)
                route.fulfill(status=201, content_type='application/json', body=json.dumps({'ok': True, 'id': 'local-plan'}))
            elif path == '/api/plans':
                route.fulfill(status=200, content_type='application/json', body=json.dumps({'plans': []}))
            elif path == '/api/partners':
                route.fulfill(status=200, content_type='application/json', body=json.dumps({'profiles': []}))
            elif path == '/api/auth/config':
                route.fulfill(status=200, content_type='application/json', body=json.dumps({'enabled': False}))
            else:
                route.fulfill(status=200, content_type='application/json', body='{}')

        context.route('**/api/**', api_route)

        def tile_route(route):
            tile_requests.append({'url': route.request.url, 'referer': route.request.headers.get('referer', '')})
            route.fulfill(status=200, content_type='image/png', body=TINY_PNG, headers={'Cache-Control': 'public, max-age=604800'})

        context.route('https://tile.openstreetmap.org/**', tile_route)
        page = context.new_page()
        page.on('response', lambda response: route_status.update({urlsplit(response.url).path: response.status}) if urlsplit(response.url).path == '/search' or urlsplit(response.url).path.endswith('/search-results.js') else None)

        home_response = page.goto(f'{BASE_URL}/', wait_until='domcontentloaded')
        assert home_response and home_response.status == 200, 'homepage did not load'
        assert page.locator('#quick-planner').count() == 1
        ubud_guide = page.get_by_role('link', name='Explore the Ubud, Bali destination guide')
        expect(ubud_guide).to_have_attribute('href', '/destinations/ubud')
        page.get_by_role('button', name='Plan a journey to Ubud, Bali').click()
        expect(page.locator('#quick-destination')).to_have_value('Ubud, Bali')
        page.locator('#quick-destination').fill('Maldives')
        page.locator('#quick-date').fill('2026-12-20')
        page.locator('#quick-style').select_option('quiet')
        page.locator('#planner-search').click()
        page.wait_for_url(re.compile(r'/search\?'))
        page.locator('#results-status').wait_for(state='visible')
        expect(page.locator('#results-status')).to_contain_text('1 result')
        query = parse_qs(urlsplit(page.url).query)
        assert query.get('destination') == ['Maldives'], query
        assert query.get('date') == ['2026-12-20'], query
        assert query.get('mood') == ['quiet'], query
        assert query.get('sort') == ['editorial'], query
        expect(page.locator('#results-status')).to_contain_text('Destination & type order')
        expect(page.locator('#results-status')).not_to_contain_text('Editorial curation')
        assert page.locator('meta[name="robots"]').get_attribute('content') == 'noindex, follow'
        assert page.locator('.search-card').count() == 1
        expect(page.locator('.search-card .search-save-button')).to_have_count(0)
        status_nodes = page.locator('.sample-status')
        status_text = status_nodes.first.inner_text() if status_nodes.count() else page.locator('#search-results').inner_text()
        assert 'fictional placeholder' in status_text.casefold(), f'Unexpected sample status: {status_text!r}'
        assert page.locator('#date-note').is_visible()
        assert route_status.get('/search') == 200
        assert not plan_posts, f'Search must not save a trip: {plan_posts}'

        page.locator('#filter-type').select_option('experience')
        expect(page).to_have_url(re.compile(r'type=experience'))
        expect(page.locator('#results-status')).to_contain_text('No results')
        page.locator('#filter-type').select_option('stay')
        expect(page.locator('.search-card')).to_have_count(1)
        page.get_by_role('button', name='Map').click()
        page.locator('#map-stage').wait_for(state='visible')
        tile_image = page.locator('.map-tile').first
        tile_image.wait_for(state='attached')
        expect(tile_image).to_have_js_property('complete', True)
        expect(tile_image).to_have_js_property('naturalWidth', 1)
        expect(page.locator('.map-pin')).to_have_count(1)
        assert tile_requests, 'map view did not request its visible OSM tiles'
        assert all(request['url'].startswith('https://tile.openstreetmap.org/') for request in tile_requests)
        assert all('/search?' not in request['referer'] and '?' not in request['referer'] for request in tile_requests), tile_requests
        expected_origin = f'{urlsplit(BASE_URL).scheme}://{urlsplit(BASE_URL).netloc}/'
        assert all(request['referer'] == expected_origin for request in tile_requests), tile_requests
        assert page.locator('.map-attribution').inner_text().find('OpenStreetMap contributors') >= 0

        page.goto(f'{BASE_URL}/', wait_until='domcontentloaded')
        page.locator('#quick-destination').fill('Amalfi Coast')
        page.locator('#quick-date').fill('2026-12-20')
        page.locator('#quick-style').select_option('romantic')
        page.locator('button[value="save"]').click()
        expect(page.locator('#trip-dialog')).to_have_attribute('open', '')
        assert len(plan_posts) == 1, plan_posts
        assert plan_posts[0]['destination'] == 'Amalfi Coast', plan_posts
        assert plan_posts[0]['date'] == '2026-12-20', plan_posts
        assert plan_posts[0]['style'] == 'romantic', plan_posts
        assert page.url.rstrip('/') == BASE_URL, 'Save action should stay on the homepage'

        page.goto(f'{BASE_URL}/search?destination=Kyoto', wait_until='domcontentloaded')
        page.locator('#results-status').wait_for()
        expect(page.locator('#results-status')).to_contain_text('1 result')
        expect(page.locator('.search-card')).to_have_count(1)
        expect(page.locator('.search-card img')).to_have_attribute('src', '/directory-placeholder.svg', timeout=10000)
        expect(page.locator('.search-card figcaption')).to_contain_text('not a listing photo')
        save_idea = page.get_by_role('button', name='Save trip idea')
        expect(save_idea).to_be_visible()
        save_idea.click()
        expect(page.locator('.search-save-status')).to_contain_text('No availability, booking or payment was checked.')
        assert len(plan_posts) == 2, plan_posts
        assert plan_posts[1]['destination'] == 'Kyoto' and plan_posts[1]['style'] == 'Listing: Local test Kyoto stay', plan_posts[1]
        assert plan_posts[1]['visitorId'] and plan_posts[1]['notebookSecret'], 'search save did not use the existing browser notebook credential'

        page.set_viewport_size({'width': 390, 'height': 844})
        mobile_response = page.goto(f'{BASE_URL}/search', wait_until='domcontentloaded')
        assert mobile_response and mobile_response.status == 200, 'search page did not load at a mobile viewport'
        page.locator('#search-results .search-card').first.wait_for(timeout=10000)
        assert not page.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth'), 'search page overflows horizontally at 390px'
        page.locator('#filter-sort').select_option('title')
        expect(page.locator('#results-status')).to_contain_text('Name A–Z')
        assert not page.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth'), 'search filters overflow horizontally at 390px'
        page.get_by_role('button', name='Map').click()
        page.locator('#map-stage').wait_for(state='visible')
        assert not page.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth'), 'mobile map view overflows horizontally at 390px'
        page.goto(f'{BASE_URL}/search?destination=Kyoto', wait_until='domcontentloaded')
        page.locator('#search-results .search-card').first.wait_for(timeout=10000)
        mobile_save = page.get_by_role('button', name='Save trip idea')
        expect(mobile_save).to_be_visible()
        mobile_save.click()
        expect(page.locator('.search-save-status')).to_contain_text('No availability, booking or payment was checked.')
        assert len(plan_posts) == 3 and plan_posts[2]['destination'] == 'Kyoto', plan_posts

        print('search browser flow passed: shareable filters, noindex, OSM privacy, separate home trip save, direct real-listing save, placeholder save denial, and mobile filter/sort/map/save at 390px.')
        browser.close()


if __name__ == '__main__':
    main()
