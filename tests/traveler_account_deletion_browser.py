import json
import os
import shutil
import socket
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'
SYNTHETIC_TOKEN = 'synthetic-browser-access-token'
ACCOUNT = {
    'account': {'email': 'traveler@example.test'},
    'trips': [{
        'id': 'synthetic-trip-1', 'name': 'A Kyoto weekend', 'destination': 'Kyoto',
        'travel_date': '2027-04-12', 'style': 'Culture', 'is_shared': False,
        'places': [],
    }],
    'savedPlaces': [{
        'id': 'synthetic-place-1', 'name': 'A quiet garden', 'place_url': '',
        'latitude': None, 'longitude': None,
    }],
    'inquiries': [{'id': 'synthetic-inquiry-1', 'destination': 'Kyoto', 'timing': 'Spring 2027',
                   'status': 'new', 'created_at': '2026-11-08T12:00:00.000Z'}],
    'reviews': [], 'reviewStatus': 'not_available', 'emailStatus': 'not_configured',
}
MOCK_AUTH_BUNDLE = r'''(() => {
  window.__deletionTestSession = {
    token: 'synthetic-browser-access-token', clearCalls: 0, signOutCalls: 0,
  };
  window.LuxentiaTravelerSession = {
    async getAccessToken() { return window.__deletionTestSession.token; },
    async signOut() {
      window.__deletionTestSession.signOutCalls += 1;
      window.__deletionTestSession.token = '';
      return { error: null };
    },
    async clearLocalSession() {
      window.__deletionTestSession.clearCalls += 1;
      window.__deletionTestSession.token = '';
      window.dispatchEvent(new CustomEvent('luxentia:traveler-session', { detail: { session: null } }));
    },
  };
})();'''


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, _format, *_args):
        pass


def free_port():
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        return listener.getsockname()[1]


def serve_local_public_files():
    handler = partial(QuietHandler, directory=str(PUBLIC))
    server = ThreadingHTTPServer(('127.0.0.1', free_port()), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, thread, f'http://127.0.0.1:{server.server_port}'


def browser_options():
    chromium = os.environ.get('CHROMIUM_PATH')
    if not chromium:
        chromium = next((candidate for candidate in ('/usr/bin/chromium', '/usr/bin/chromium-browser')
                         if Path(candidate).exists()), None)
    options = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage']}
    if chromium:
        options['executable_path'] = chromium
    return options


def make_page(browser, base, outcome):
    context = browser.new_context(viewport={'width': 390, 'height': 844})
    context.route('**/traveler-auth.bundle.js',
                  lambda route: route.fulfill(status=200, content_type='application/javascript', body=MOCK_AUTH_BUNDLE))
    records = {'requests': [], 'outside_origin': [], 'page_errors': []}
    origin = f'{urlparse(base).scheme}://{urlparse(base).netloc}'

    def handle_api(route):
        request = route.request
        parsed = urlparse(request.url)
        if parsed.hostname not in ('127.0.0.1', 'localhost'):
            records['outside_origin'].append(request.url)
        if parsed.path != '/api/account':
            records['requests'].append({'method': request.method, 'path': parsed.path})
            route.fulfill(status=404, content_type='application/json', body='{"error":"Unexpected mocked API route."}')
            return
        if request.method == 'GET':
            records['requests'].append({'method': 'GET', 'path': parsed.path})
            route.fulfill(status=200, content_type='application/json', body=json.dumps(ACCOUNT))
            return
        body = json.loads(request.post_data or '{}')
        records['requests'].append({
            'method': request.method,
            'path': parsed.path,
            'url': request.url,
            'origin': request.headers.get('origin'),
            'authorization': request.headers.get('authorization'),
            'content_type': request.headers.get('content-type'),
            'body': body,
        })
        if outcome == 'success':
            route.fulfill(status=200, content_type='application/json', body='{"ok":true}')
        elif outcome == 'provider_failure':
            route.fulfill(status=503, content_type='application/json', body=json.dumps({
                'error': 'The identity provider could not delete your account. Your Luxentia account data was not changed.'
            }))
        elif outcome == 'partial_failure':
            route.fulfill(status=503, content_type='application/json', body=json.dumps({
                'code': 'PROVIDER_DELETED_LOCAL_CLEANUP_FAILED',
                'providerDeleted': True,
                'error': 'Your identity account was deleted, but Luxentia could not finish clearing its local data. Please contact support.',
            }))
        else:
            raise AssertionError(f'Unknown browser test outcome: {outcome}')

    context.route('**/api/**', handle_api)
    page = context.new_page()
    page.on('pageerror', lambda error: records['page_errors'].append(str(error)))
    page.goto(base + '/my-trips.html', wait_until='networkidle')
    page.wait_for_function("document.querySelector('#account-data') && !document.querySelector('#account-data').hidden")
    assert page.locator('#account-email').inner_text() == 'traveler@example.test'
    assert page.get_by_role('heading', name='A Kyoto weekend').is_visible()
    assert page.get_by_role('heading', name='A quiet garden').is_visible()
    return context, page, records, origin


def open_delete_dialog(page):
    page.get_by_role('button', name='Delete account', exact=True).click()
    dialog = page.locator('#account-delete-dialog')
    assert dialog.evaluate('(element) => element.open'), 'The deletion confirmation dialog did not open.'
    description = page.locator('#account-delete-description').inner_text().lower()
    assert 'permanent' in description and 'cannot be undone' in description, 'The dialog must clearly say deletion is permanent.'
    assert 'saved places' in description and 'trips' in description and 'itinerary places' in description, 'The dialog must list account data that will be deleted.'
    assert 'inquiry rows will remain' in description and 'unlinked from your account' in description, 'The dialog must explain that inquiry rows remain but are unlinked.'
    assert 'name and email address' in description and 'cleared' in description, 'The dialog must explain direct identifier removal.'
    assert page.evaluate("document.activeElement.id") == 'account-delete-cancel', 'Dialog focus should start on the safer cancel action.'
    return dialog


def assert_delete_request(records, origin):
    deletes = [request for request in records['requests'] if request['method'] == 'DELETE']
    assert len(deletes) == 1, f'Expected exactly one account-deletion request, got {deletes!r}.'
    request = deletes[0]
    assert request['url'] == origin + '/api/account', 'Deletion must use the same-origin account endpoint.'
    assert request['origin'] == origin, 'The browser must send its same-origin Origin header.'
    assert request['content_type'].startswith('application/json'), 'The explicit confirmation must be sent as JSON.'
    assert request['authorization'] == f'Bearer {SYNTHETIC_TOKEN}', 'Deletion must use the current signed-in session.'
    assert request['body'] == {'confirm': True}, 'The request must carry explicit confirmation.'


def main():
    server, thread, base = serve_local_public_files()
    browser = None
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(**browser_options())

            context, page, records, origin = make_page(browser, base, 'success')
            dialog = open_delete_dialog(page)
            page.get_by_role('button', name='Cancel', exact=True).click()
            assert not dialog.evaluate('(element) => element.open'), 'Cancel should close the confirmation dialog.'
            assert not [request for request in records['requests'] if request['method'] == 'DELETE'], 'Cancel must make no request.'
            assert page.locator('#account-data').is_visible(), 'Cancel must leave account data available.'
            assert page.evaluate('window.__deletionTestSession.clearCalls') == 0, 'Cancel must not clear the browser session.'
            assert not records['page_errors'] and not records['outside_origin'], 'Cancel case must have no browser errors or external requests.'
            context.close()

            context, page, records, origin = make_page(browser, base, 'success')
            open_delete_dialog(page)
            page.get_by_role('button', name='Permanently delete account').click()
            page.wait_for_function("document.querySelector('#account-data').hidden && document.querySelector('#account-gate').textContent.includes('permanently deleted')")
            assert_delete_request(records, origin)
            assert page.evaluate('window.__deletionTestSession.clearCalls') == 1, 'Success must clear the local browser session once.'
            assert page.evaluate('window.__deletionTestSession.signOutCalls') == 0, 'Deletion must not perform a provider logout request.'
            assert page.evaluate('window.__deletionTestSession.token') == '', 'The successful flow must remove the local session token.'
            success_message = page.locator('#account-gate').inner_text().lower()
            assert 'inquiry rows remain' in success_message and 'name and email cleared' in success_message
            assert not records['page_errors'] and not records['outside_origin'], 'Success case must have no browser errors or external requests.'
            context.close()

            context, page, records, origin = make_page(browser, base, 'provider_failure')
            open_delete_dialog(page)
            page.get_by_role('button', name='Permanently delete account').click()
            page.wait_for_function("document.querySelector('#account-status').textContent.includes('identity provider could not delete')")
            assert_delete_request(records, origin)
            assert page.locator('#account-data').is_visible(), 'Provider failure must keep the account page available.'
            assert page.get_by_role('heading', name='A Kyoto weekend').is_visible(), 'Provider failure must preserve account data.'
            assert page.evaluate('window.__deletionTestSession.token') == SYNTHETIC_TOKEN, 'Provider failure must preserve the session.'
            assert page.evaluate('window.__deletionTestSession.clearCalls') == 0, 'Provider failure must not clear the session.'
            assert 'account data was not changed' in page.locator('#account-status').inner_text().lower()
            assert not records['page_errors'] and not records['outside_origin'], 'Provider-failure case must have no browser errors or external requests.'
            context.close()

            context, page, records, origin = make_page(browser, base, 'partial_failure')
            open_delete_dialog(page)
            page.get_by_role('button', name='Permanently delete account').click()
            page.wait_for_function("document.querySelector('#account-data').hidden && document.querySelector('#account-gate').textContent.includes('could not finish clearing')")
            assert_delete_request(records, origin)
            partial_message = page.locator('#account-gate').inner_text().lower()
            assert 'identity-provider account was deleted' in partial_message, 'Partial failure must be distinct from provider failure.'
            assert 'session has been cleared' in partial_message and 'local account data may remain' in partial_message
            assert page.evaluate('window.__deletionTestSession.clearCalls') == 1, 'Partial failure must clear the invalid local session.'
            assert page.evaluate('window.__deletionTestSession.token') == '', 'Partial failure must remove the local session token.'
            assert page.locator('#trip-list').inner_text() == '' and page.locator('#saved-place-list').inner_text() == '', 'The now-invalid page must clear rendered account data.'
            assert not records['page_errors'] and not records['outside_origin'], 'Partial-failure case must have no browser errors or external requests.'
            context.close()

            browser.close()
            browser = None
    finally:
        if browser:
            browser.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)

    print('Traveler account-deletion browser tests passed: cancel makes no request; success uses same-origin DELETE with confirm=true and clears only the local session; provider failure preserves session/data; provider-success/local-cleanup failure displays a distinct message and clears the invalid session.')


if __name__ == '__main__':
    main()
