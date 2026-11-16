import os
import time
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from pathlib import Path

base = os.environ.get('BASE_URL', 'http://127.0.0.1:8788').rstrip('/')
if urlparse(base).hostname not in {'127.0.0.1', 'localhost'}:
    raise SystemExit('Admin browser test is restricted to a local Worker.')
if os.environ.get('DIRECTORY_TEST_D1_ISOLATED') != 'yes':
    raise SystemExit('Refusing write tests without DIRECTORY_TEST_D1_ISOLATED=yes; start the Worker with its own --persist-to directory first.')
key = os.environ.get('LUXENTIA_REVIEW_TOKEN', '')
if len(key) < 32:
    raise SystemExit('Set the local review key in LUXENTIA_REVIEW_TOKEN.')

with sync_playwright() as playwright:
    system_chromium = os.environ.get('CHROMIUM_EXECUTABLE', '/usr/bin/chromium')
    launch_options = {'headless': True}
    if Path(system_chromium).exists():
        launch_options.update(executable_path=system_chromium, args=['--no-sandbox'])
    browser = playwright.chromium.launch(**launch_options)
    page = browser.new_page()
    page.goto(f'{base}/admin', wait_until='networkidle')
    page.locator('#admin-key').fill(key)
    page.locator('#login-button').click()
    page.locator('#admin-panel').wait_for(state='visible', timeout=10000)
    page.locator('#new-listing').click()

    title = f'Browser test placeholder listing {int(time.time())}'
    page.locator('#title').fill(title)
    slug = page.locator('#slug').input_value()
    page.locator('#description').fill('Synthetic browser-only listing used to verify the admin create and publish workflow safely.')
    page.locator('#destination').select_option(label='Ubud · Indonesia')
    page.locator('#business-name').fill('Browser test host — not real')
    page.locator('#business-category').select_option('tourism_company')
    page.locator('#business-specialty').fill('tour_operator')
    page.locator('#business-country').fill('Indonesia')
    page.locator('#business-description').fill('Synthetic browser test business; not a real host or service.')
    page.locator('#tags').fill('test, culture')
    page.locator('#moods').fill('curious, unhurried')
    page.locator('#media-json').fill('[{"url":"/directory-placeholder.svg","altText":"Placeholder illustration only, not a real listing image.","isPlaceholder":true}]')
    page.locator('#is-placeholder').check()
    page.locator('#listing-form button[type="submit"]').click()
    page.get_by_text('Draft saved:', exact=False).wait_for(timeout=10000)

    card = page.locator('#listing-list .item').filter(has_text=title)
    card.click()
    page.locator('#status').select_option('published')
    page.locator('#listing-form button[type="submit"]').click()
    page.get_by_text('Listing published:', exact=False).wait_for(timeout=10000)

    public_result = page.evaluate("""async slug => {
      const response = await fetch(`/api/directory/listings/${encodeURIComponent(slug)}`);
      return { status: response.status, data: await response.json() };
    }""", slug)
    if public_result['status'] != 200 or not public_result['data']['listing']['isPlaceholder']:
        raise AssertionError('The browser-created listing did not publish with its placeholder label intact.')
    card.click()
    if page.locator('#title').input_value() != title or not page.locator('#business-name').input_value():
        raise AssertionError('The admin editor did not load the listing and linked business before lock testing.')
    page.locator('#lock-button').click()
    page.locator('#login-panel').wait_for(state='visible')
    if page.locator('#admin-key').input_value():
        raise AssertionError('The shared reviewer key was not cleared when locking the page.')
    if not page.locator('#admin-panel').is_hidden():
        raise AssertionError('The admin content remained visible after locking the page.')
    for selector in ['#title', '#business-name', '#business-description', '#media-json', '#verification-note']:
        if page.locator(selector).input_value():
            raise AssertionError(f'Private editor data remained in {selector} after locking the page.')
    browser.close()

print('Directory admin browser test passed: key unlock, draft creation, explicit publish, placeholder labeling, and lock/key clearing.')
