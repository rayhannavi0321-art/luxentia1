# Luxentia Directory API Contract

Backend contract for the Phase 1 directory. Public pages should call only the `/api/directory/*` endpoints below; existing `/api/destinations`, `/api/listings`, `/api/partners`, partner forms, and review endpoints retain their response shapes. The two legacy public profile/listing adapters now also require a linked normalized listing to be `published`, so approved draft applications remain private.

Schema is in **`migrations/0009_directory.sql`**. It adds `destinations`, `businesses`, `listings`, `media`, `tags`, `moods`, `listing_tags`, and `listing_moods`, with 3 destination rows and 18 sample listings. It deliberately does not depend on migration 0007's `business_country` column, which is not present in the inspected production schema.

The Worker now serves the existing detail templates at clean URLs without changing the browser path: `GET /destinations/:slug` → `destination-detail.html`; `GET /stays/:slug` and `GET /experiences/:slug` → `listing-detail.html`. Collection paths `/destinations`, `/stays`, and `/experiences` remain their existing static pages.

## Public endpoints

- `GET /api/directory/destinations?q=<text>` → `{ destinations: Destination[] }`
- `GET /api/directory/destinations/:slug` → `{ destination: Destination, listings: ListingCard[] }`
- `GET /api/directory/listings?type=stay|experience|dining|tour&destination=<slug>` → `{ listings: ListingCard[] }`. Both query parameters are optional.
- `GET /api/directory/listings/:slug` → `{ listing: ListingDetail }`

`Destination` contains `id`, `slug`, `name`, `region`, `country`, `description`, `latitude`, `longitude`, `isPlaceholder`, and `listingCount`.

`ListingCard` contains `id`, `slug`, `title`, `type`, `summary`, `description`, `destination: {id, slug, name, region, country, latitude, longitude} | null`, `locationName`, `business: {id, name, website, description} | null`, `media: Media[]`, `tags: Tag[]`, `moods: Mood[]`, `isPlaceholder`, `placeholderNotice`, `isVerified`, `verifiedAt`, and `status` (public responses contain published listings only). `ListingDetail` adds `hostStory`, `latitude`, `longitude`, and `mapPrecision` (`listing` or `destination`). Null listing coordinates mean the map may show only the destination centroid, never a purported property pin.

`Media` contains `id`, `url`, `altText`, `attribution`, `licenseUrl`, `isPlaceholder`, and `sortOrder`. Placeholder records use an explicitly labelled local illustration and must remain marked `isPlaceholder: true`; real uploads are not supported in this phase. Non-placeholder media must have a source/credit and license URL.

Example listing-detail response (with IDs and text populated from the selected row):

```json
{
  "listing": {
    "id": "sample-listing-amalfi-01",
    "slug": "amalfi-sample-cliffside-stay",
    "title": "(Sample listing) Cliffside rooms",
    "type": "stay",
    "summary": "Fictional sample stay — not a real property or offer.",
    "description": "Fictional placeholder description. This is not a real property, service, experience, host, or offer.",
    "destination": { "id": "destination-amalfi-coast", "slug": "amalfi-coast", "name": "Amalfi Coast", "region": "Campania", "country": "Italy", "latitude": 40.6281, "longitude": 14.4847 },
    "locationName": "General destination only — no real property pin (sample listing).",
    "business": { "id": "sample-business-amalfi-01", "name": "Placeholder host — not real", "website": "", "description": "Fictional sample business. This is not a real host or business." },
    "media": [{ "id": "placeholder-media-sample-listing-amalfi-01", "url": "/directory-placeholder.svg", "altText": "Clearly labelled illustration placeholder; not a photograph of this listing.", "attribution": "", "licenseUrl": "", "isPlaceholder": true, "sortOrder": 0 }],
    "tags": [{ "id": "tag-coast", "slug": "coast", "label": "Coast" }],
    "moods": [{ "id": "mood-unhurried", "slug": "unhurried", "label": "Unhurried" }],
    "isPlaceholder": true,
    "placeholderNotice": "Fictional placeholder only — not a real listing, place, offer, host, image, rating, review, or verified business.",
    "isVerified": false,
    "verifiedAt": null,
    "status": "published",
    "hostStory": "Fictional placeholder host story. No real host is associated with this sample.",
    "mapPrecision": "destination",
    "latitude": 40.6281,
    "longitude": 14.4847
  }
}
```

The placeholder destination records are Amalfi Coast (`amalfi-coast`), Maldives (`maldives`), and Ubud (`ubud`). The 18 sample listings are conspicuously marked as fictional/not real, have no ratings or reviews, and are never verified. The API never returns draft listings publicly.

## Admin endpoints

The noindex admin shell is available at `/admin` and `/admin-directory`; `/admin` is the canonical link and redirects to the directory tools. Public-page work should not expose admin links in site navigation.

All admin endpoints use the existing `Authorization: Bearer <review key>` guard, constant-time SHA-256 comparison, and existing IP throttling. The key remains in page memory only. This is one shared admin/reviewer key, not individual admin accounts.

- `GET /api/admin/directory/listings?status=draft|published|archived|all` → `{ listings: AdminListing[] }`
- `POST /api/admin/directory/listings` → `201 {ok:true, listing:AdminListing}`
- `PATCH /api/admin/directory/listings/:id` → `200 {ok:true, listing:AdminListing}`; edit a listing and its business, media, tags, and moods
- `GET /api/admin/directory/partner-submissions?status=pending_review|approved|rejected` → `{submissions:PartnerSubmission[], status}`; each row contains `id`, `request_type`, `business_name`, `business_category`, `business_specialty`, `business_country`, `destination`, `website`, `contact_name`, `contact_role`, `contact_email`, `contact_phone`, `business_description`, `listing_title`, `listing_subcategory`, `listing_destination`, `listing_detail`, `listing_description`, `status`, `created_at`, `reviewed_at`, and `reviewer_note`
- Existing `POST /api/admin/partner-submissions/:id/review` remains the approve/reject action. Approving a new-business submission now creates a **draft** directory listing (and a linked business), not a public listing; publishing is a separate explicit admin action. Claims update the associated business/listing without silently changing its publication state.

`AdminListing` adds `partnerSubmissionId`, `destinationId`, `businessId`, `businessDetails` (`id`, `name`, `category`, `specialty`, `country`, `website`, `description`), and private `verificationNote` to the public listing fields above. Its nested `business` is public-safe and never contains partner contact details.

Create/update JSON uses camelCase:

```json
{
  "title": "Listing title",
  "slug": "listing-title",
  "type": "stay",
  "summary": "Short summary",
  "description": "At least 40 characters are required to publish.",
  "destinationId": "destination-amalfi-coast",
  "locationName": "Optional public location label",
  "latitude": null,
  "longitude": null,
  "hostStory": "Optional host-provided story; leave blank until supplied.",
  "status": "draft",
  "businessId": "optional-existing-business-id",
  "business": { "name": "Business name", "category": "real_estate", "specialty": "stay", "country": "Italy", "website": "https://example.com/", "description": "Business description" },
  "media": [{ "url": "https://example.com/image.jpg", "altText": "Image description", "attribution": "Photographer or source", "licenseUrl": "https://example.com/license", "isPlaceholder": false }],
  "tags": ["coast", { "slug": "slow-travel", "label": "Slow travel" }],
  "moods": ["unhurried"],
  "isPlaceholder": false,
  "isVerified": false,
  "verificationNote": "Private reviewer note when verifying"
}
```

`businessId` is optional; pass a `business` object to create/update the linked business. Latitude/longitude must both be valid or both blank/null. Publishing requires a valid destination, a description of at least 40 characters, and a linked business. Verification is independent of partner approval; marking verified requires a separate explicit action and a reviewer note of at least 15 characters, and is never allowed for placeholders. `PATCH` may include only the fields being changed, but the admin interface sends a complete form payload.

Approving a new-business application returns `{ok, id, status:"approved", reviewedAt, listingId, listingSlug, listingStatus:"draft"}`. The protected review UI and directory admin both use `POST /api/admin/partner-submissions/:id/review` with `{decision:"approve"|"reject", reviewerNote}`. Claims update the existing business/listing and preserve publication state.

## Storage limitation

There is no R2 binding in the Worker and this phase must not create/configure one. The `media` table stores image references and attribution only; it does not upload or persist image binaries. Use the provided clearly labelled local placeholder image until a separately approved image-storage path is available.

## Front-end integration notes

`public/destination-detail.html` and `public/listing-detail.html` now load `/catalog.js`; the templates include the expected `#save-destination-status`, `#listing-tags`, and `#save-status` elements. The catalog client sends a blank `date` when saving a listing/destination to the trip notebook, so `POST /api/plans` accepts an empty date as `travel_date: null` while still rejecting malformed non-empty dates. The public renderer currently displays only same-origin gallery images; externally hosted media falls back to the labelled local illustration. Real image uploads and image-binary storage remain blocked until a separately approved storage binding is available.

## Isolated local tests

The write-capable test scripts refuse to run unless `DIRECTORY_TEST_D1_ISOLATED=yes` is set. Start Wrangler against a dedicated persistence directory (never the shared local D1), for example:

```sh
npm exec -- wrangler d1 migrations apply DB --local --persist-to /tmp/luxentia-directory-phase1-d1 --config wrangler.local.jsonc
npm exec -- wrangler dev --local --config wrangler.local.jsonc --persist-to /tmp/luxentia-directory-phase1-d1 --ip 127.0.0.1 --port 8789
```

In another terminal, provide the local `LUXENTIA_REVIEW_TOKEN` and run `npm run test:directory-api`, `npm run test:directory-browser`, and `npm run test:directory-public` with `BASE_URL=http://127.0.0.1:8789` and `DIRECTORY_TEST_D1_ISOLATED=yes`. These tests create synthetic rows or trip-save records and must only target that dedicated local D1.
