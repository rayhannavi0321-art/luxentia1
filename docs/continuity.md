# Luxentia continuity note

**Checked:** 17 November 2026. This note is a concise project handoff, not a complete record. It contains no credentials, production resource identifiers, customer data, backups, private recovery markers, internal release packets, or private contact/coverage details.

## Repository and source baseline

The target repository is private. At the start of this review, local `main` was clean and matched `origin/main` at `2ec540f84c2f37ddb97e044f331351e92eb94a40` (commit message: “Correct filtered search empty-state messaging”). This continuity note is the only intended change in this task; runtime source and deployment state are not being changed.

The repo contains the Cloudflare Worker and feature modules under [`src/`](../src/), static site and browser code under [`public/`](../public/), migrations `0001`–`0019` under [`migrations/`](../migrations/), local/staging/production Wrangler configuration files, build/health/backup-local scripts, and browser/API tests under [`tests/`](../tests/). `package.json` defines tests for smoke/API and browser flows, traveler auth/profile/deletion/reviews, directory, newsletter/email state, analytics, Phases 4–7, security headers/body limits, sitemap, and static assets. The tests were **not run as part of this note**; their presence is not a passing result. The README remains minimal; see [`directory-api-contract.md`](directory-api-contract.md) for the current directory contract.

## Approved product and release decisions

- Keep Luxentia a curated, trustworthy travel marketplace: aim for about 20 excellent places per destination; no paid ranking or fabricated ratings, reviews, testimonials, or statistics; label placeholders clearly; publish reviews only when experience is verified. Keep traveler browsing open and host accounts limited to approved businesses and their own listings/inquiries.
- Preserve the premium editorial look (dark green, photography, elegant typography), build mobile-first, and target WCAG AA and Lighthouse 90+. These are goals, not a claim that a current audit passed. Use the existing client-facing site and canonical URL `https://luxentia.getluxentia.workers.dev/`; do not add a paid custom domain by default.
- Approved platform choices are Cloudflare Workers and D1, R2 for image storage, KV for sessions/cache, and Resend for email. Ask before adding other services or technologies. Current directory docs describe placeholder/reference media only; real image uploads/storage are not implemented there.
- Finish core local Phase 3 before Phase 4. Phase 3 requirements include named, day-organized D1 trips with read-only sharing; traveler profiles, consent, export/deletion; double-opt-in newsletters and unsubscribe; and digest/reminder/inquiry-status email templates. Inquiries and host applications are retained indefinitely; on traveler deletion, keep inquiry history but remove its account link and direct name/email fields.
- Payments are India-first through centralized domestic/international checkout. Before provider setup, confirm provider terms/capabilities, USD/OMR host-payout eligibility, and INR settlement. Do not infer eligibility.
- Every live action—production deployment or database change, DNS, provider settings, or live sending—needs separate explicit approval. A production DB approval must identify the exact SQL hash and recovery marker; do not store recovery-marker values here. Local tests do not authorize release.

## Local versus live — latest confirmed

At review start, GitHub `main` and the local clone were aligned at the source commit above. Read-only Cloudflare deployment metadata showed the latest live Worker deployment at **2026-11-16 16:09:05 UTC**, with 100% of traffic assigned to that deployment. The latest repository commit was committed at **2026-11-16 23:40:07 UTC**, about **7 hours 31 minutes later**. Therefore the current repo source is newer than the latest confirmed live deployment; source-to-live parity is **not established**. This check did not download or compare deployed code or inspect production data/schema. Local configuration contains local-only/inert values and mock/disabled feature settings; do not treat it as evidence of production configuration.

The public copy still says “reply within 24 hours.” There is no verified backup coverage or live alert path, so this promise is **not operationally guaranteed**. Keep this as an operational blocker. Do not alter that public copy or redeploy it as part of continuity work.

## Outstanding gates / next steps

1. Complete and verify the remaining core local Phase 3 requirements with isolated local tests; proceed to Phase 4 only after that gate, unless Rayhan explicitly authorizes local Phase 4 while external Phase 3 gates remain open.
2. Establish and verify backup coverage, a live alert path, and dependable human inquiry coverage before treating the 24-hour response promise as operationally assured. Keep private coverage details outside this repo note.
3. Review local source against the live release and perform the intended local checks before proposing any release. Obtain separate approval for every live action; approval of local work or a generic deploy request is not live-change approval.
4. Keep image uploads, email sending, and payment/payout setup gated on their respective verified implementation/provider requirements and explicit live approvals. Do not claim accessibility or performance targets as achieved without running the corresponding checks.
