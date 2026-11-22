# Privacy release gate — 22 November 2026

## Source changes

The existing privacy notice was moved from `public/privacy.html` to `docs/privacy-draft.html`, retaining its draft/review status. Public HTML privacy links now point to the privacy-contact email rather than a missing or unpublished policy; the public sitemap and explicit Worker candidate route no longer include `/privacy`. A release-gate regression test checks that the draft stays outside `public/` and public files do not route to `/privacy`. The notice is not approved legal content, and these source changes do not authorize a release.

## Read-only Worker check

One explicitly authorized read-only Cloudflare API GET to `/accounts/{account_id}/workers/scripts/luxentia/versions/be2f4945-e2d9-4398-bc17-90e816be5938` returned Worker version 8 metadata whose static-routing configuration includes `/privacy`. That version lookup does not establish whether the version is active. No Cloudflare configuration, deployment, DNS, provider, database, or live-sending changes were made. Production remains unchanged and may still serve its previously released behavior; any live Worker change needs separate explicit approval.

## Network isolation

Wrangler 4.158.0 was run inside bubblewrap network isolation (`--unshare-net`); the previously recorded direct outbound probe returned `Network is unreachable`. The sitemap and Phase 4 Worker tests in this branch were also run in that isolated namespace and used only disposable local D1 state plus loopback. An npm-registry lookup from the isolated namespace failed, while an outside-namespace connectivity probe succeeded. No external service was contacted by these test runs.

## Verification and blockers

Passed on the clean branch: `node tests/privacy_draft_release_gate.test.mjs`; `node tests/privacy_rate_limit_disclosure.test.mjs`; `node tests/sitemap_isolated.mjs` (14 canonical URLs); JavaScript syntax checks for the modified tests and `public/cookie-consent.js`; `git diff --check`; and a public-source scan confirming no `/privacy` references in `public/`.

`tests/phase4_public_routes_isolated.mjs` verified `/privacy` and `/privacy.html` return 404, and its earlier route, sitemap, directory, and review checks passed. The overall suite then failed at an unrelated browser search assertion: `#quick-destination` was blank instead of `Ubud, Bali` in `tests/search_flow_browser.py`.

`tests/phase3_email_state.test.mjs` could not start because `docs/phase-3-email-templates.md` is absent from remote `main`; that local-only file was not copied into this privacy-only branch. `tests/static_asset_versions.test.mjs` is also blocked on this remote-main-based checkout by the missing pinned asset `public/_asset-versions/9b409bdc9d8306daf5a7c4f6e62800d810d611f17a2e9f91136f50e0e55bacc8/editorial.css`. Its generated embedded-asset fixture was removed after the check. `tests/newsletter_api_isolated.mjs` previously timed out after 150 seconds on the preserved checkout and was not rerun on this clean branch. These are not full-suite passes.

No production-readiness, legal-compliance, accessibility, or performance claim is made.

## Git handoff

The privacy-only source change is prepared on branch `fix/privacy-release-gate-2026-11-22`, rooted at the verified private repository's remote `main` commit. The preserved dirty checkout was not used for the commit, and no production deployment was performed.
