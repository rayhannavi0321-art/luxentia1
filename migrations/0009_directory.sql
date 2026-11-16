-- Local Phase 1 directory schema. Additive only; existing intake and legacy tables remain intact.
CREATE TABLE IF NOT EXISTS destinations (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  latitude REAL,
  longitude REAL,
  is_placeholder INTEGER NOT NULL DEFAULT 0 CHECK (is_placeholder IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS businesses (
  id TEXT PRIMARY KEY NOT NULL,
  partner_submission_id TEXT UNIQUE REFERENCES partner_submissions(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '' CHECK (category IN ('', 'real_estate', 'tourism_company', 'small_business')),
  specialty TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  contact_name TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  contact_phone TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'placeholder', 'archived')),
  is_placeholder INTEGER NOT NULL DEFAULT 0 CHECK (is_placeholder IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_directory_business_status ON businesses (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY NOT NULL,
  partner_submission_id TEXT UNIQUE REFERENCES partner_submissions(id) ON DELETE SET NULL,
  business_id TEXT REFERENCES businesses(id) ON DELETE SET NULL,
  destination_id TEXT REFERENCES destinations(id) ON DELETE SET NULL,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('stay', 'experience', 'dining', 'tour')),
  summary TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  location_name TEXT NOT NULL DEFAULT '',
  latitude REAL,
  longitude REAL,
  host_story TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  is_placeholder INTEGER NOT NULL DEFAULT 0 CHECK (is_placeholder IN (0, 1)),
  is_verified INTEGER NOT NULL DEFAULT 0 CHECK (is_verified IN (0, 1)),
  verified_at TEXT,
  verification_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (is_placeholder = 0 OR is_verified = 0)
);
CREATE INDEX IF NOT EXISTS idx_directory_listings_status_type ON listings (status, type, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_directory_listings_destination_status ON listings (destination_id, status, type);
CREATE INDEX IF NOT EXISTS idx_directory_listings_business ON listings (business_id);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY NOT NULL,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  alt_text TEXT NOT NULL,
  attribution TEXT NOT NULL DEFAULT '',
  license_url TEXT NOT NULL DEFAULT '',
  is_placeholder INTEGER NOT NULL DEFAULT 0 CHECK (is_placeholder IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  CHECK (is_placeholder = 1 OR (length(trim(attribution)) > 0 AND length(trim(license_url)) > 0))
);
CREATE INDEX IF NOT EXISTS idx_directory_media_listing_order ON media (listing_id, sort_order, id);

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS moods (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS listing_tags (
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (listing_id, tag_id)
);
CREATE TABLE IF NOT EXISTS listing_moods (
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  mood_id TEXT NOT NULL REFERENCES moods(id) ON DELETE CASCADE,
  PRIMARY KEY (listing_id, mood_id)
);

-- Seed destination centroids (for general destination maps only, not property pins).
INSERT OR IGNORE INTO destinations (id, slug, name, region, country, description, latitude, longitude, is_placeholder, created_at, updated_at) VALUES
  ('destination-amalfi-coast', 'amalfi-coast', 'Amalfi Coast', 'Campania', 'Italy', 'Sample destination profile for the Amalfi Coast. Destination coordinates are broad map centroids, not listing or property locations.', 40.6281, 14.4847, 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('destination-maldives', 'maldives', 'Maldives', 'Indian Ocean', 'Maldives', 'Sample destination profile for the Maldives. Destination coordinates are broad map centroids, not listing or property locations.', 3.2028, 73.2207, 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('destination-ubud', 'ubud', 'Ubud', 'Bali', 'Indonesia', 'Sample destination profile for Ubud. Destination coordinates are broad map centroids, not listing or property locations.', -8.5069, 115.2625, 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z');

-- Each seeded business/listing/image is conspicuously fictional. No sample has a real host, precise location, or verification.
INSERT OR IGNORE INTO businesses (id, name, category, specialty, country, description, status, is_placeholder, created_at, updated_at) VALUES
  ('sample-business-amalfi-01', 'Placeholder host — not real', 'real_estate', 'stay', 'Italy', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-amalfi-02', 'Placeholder host — not real', 'real_estate', 'stay', 'Italy', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-amalfi-03', 'Placeholder host — not real', 'tourism_company', 'tour_operator', 'Italy', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-amalfi-04', 'Placeholder host — not real', 'small_business', 'dining', 'Italy', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-amalfi-05', 'Placeholder host — not real', 'small_business', 'cultural_venue', 'Italy', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-amalfi-06', 'Placeholder host — not real', 'tourism_company', 'tour_operator', 'Italy', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-maldives-01', 'Placeholder host — not real', 'real_estate', 'stay', 'Maldives', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-maldives-02', 'Placeholder host — not real', 'real_estate', 'stay', 'Maldives', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-maldives-03', 'Placeholder host — not real', 'tourism_company', 'adventure_operator', 'Maldives', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-maldives-04', 'Placeholder host — not real', 'small_business', 'dining', 'Maldives', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-maldives-05', 'Placeholder host — not real', 'tourism_company', 'tour_operator', 'Maldives', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-maldives-06', 'Placeholder host — not real', 'tourism_company', 'tour_operator', 'Maldives', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-ubud-01', 'Placeholder host — not real', 'real_estate', 'stay', 'Indonesia', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-ubud-02', 'Placeholder host — not real', 'real_estate', 'stay', 'Indonesia', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-ubud-03', 'Placeholder host — not real', 'tourism_company', 'tour_operator', 'Indonesia', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-ubud-04', 'Placeholder host — not real', 'tourism_company', 'tour_operator', 'Indonesia', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-ubud-05', 'Placeholder host — not real', 'small_business', 'dining', 'Indonesia', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-business-ubud-06', 'Placeholder host — not real', 'tourism_company', 'local_guide', 'Indonesia', 'Fictional sample business. This is not a real host or business.', 'placeholder', 1, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z');

INSERT OR IGNORE INTO listings (id, business_id, destination_id, slug, title, type, summary, description, location_name, host_story, status, is_placeholder, is_verified, created_at, updated_at) VALUES
  ('sample-listing-amalfi-01', 'sample-business-amalfi-01', 'destination-amalfi-coast', 'amalfi-sample-cliffside-stay', '(Sample listing) Cliffside rooms', 'stay', 'Fictional sample stay — not a real property or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real property pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-amalfi-02', 'sample-business-amalfi-02', 'destination-amalfi-coast', 'amalfi-sample-lemon-grove-stay', '(Sample listing) Lemon grove hideaway', 'stay', 'Fictional sample stay — not a real property or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real property pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-amalfi-03', 'sample-business-amalfi-03', 'destination-amalfi-coast', 'amalfi-sample-gods-path-walk', '(Sample listing) Path of the Gods walk', 'tour', 'Fictional sample tour — not a real service or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real route pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-amalfi-04', 'sample-business-amalfi-04', 'destination-amalfi-coast', 'amalfi-sample-coastal-table', '(Sample listing) Coastal kitchen table', 'dining', 'Fictional sample dining listing — not a real restaurant or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real venue pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-amalfi-05', 'sample-business-amalfi-05', 'destination-amalfi-coast', 'amalfi-sample-ceramics-studio', '(Sample listing) Ceramics studio visit', 'experience', 'Fictional sample experience — not a real venue or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real studio pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-amalfi-06', 'sample-business-amalfi-06', 'destination-amalfi-coast', 'amalfi-sample-private-boat-day', '(Sample listing) Private boat day', 'tour', 'Fictional sample tour — not a real service or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real boat or route pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-maldives-01', 'sample-business-maldives-01', 'destination-maldives', 'maldives-sample-lagoon-stay', '(Sample listing) Lagoon villa', 'stay', 'Fictional sample stay — not a real property or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real property pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-maldives-02', 'sample-business-maldives-02', 'destination-maldives', 'maldives-sample-reefside-stay', '(Sample listing) Reefside guesthouse', 'stay', 'Fictional sample stay — not a real property or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real property pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-maldives-03', 'sample-business-maldives-03', 'destination-maldives', 'maldives-sample-house-reef-snorkel', '(Sample listing) House-reef snorkel', 'experience', 'Fictional sample experience — not a real activity or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real activity pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-maldives-04', 'sample-business-maldives-04', 'destination-maldives', 'maldives-sample-island-food-table', '(Sample listing) Island food table', 'dining', 'Fictional sample dining listing — not a real restaurant or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real venue pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-maldives-05', 'sample-business-maldives-05', 'destination-maldives', 'maldives-sample-atoll-hopping', '(Sample listing) Atoll hopping', 'tour', 'Fictional sample tour — not a real service or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real route pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-maldives-06', 'sample-business-maldives-06', 'destination-maldives', 'maldives-sample-manta-watch', '(Sample listing) Manta watch', 'experience', 'Fictional sample experience — not a real activity or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real activity pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-ubud-01', 'sample-business-ubud-01', 'destination-ubud', 'ubud-sample-rice-field-stay', '(Sample listing) Rice-field retreat', 'stay', 'Fictional sample stay — not a real property or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real property pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-ubud-02', 'sample-business-ubud-02', 'destination-ubud', 'ubud-sample-jungle-canopy-stay', '(Sample listing) Jungle-canopy villa', 'stay', 'Fictional sample stay — not a real property or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real property pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-ubud-03', 'sample-business-ubud-03', 'destination-ubud', 'ubud-sample-subak-walk', '(Sample listing) Subak landscape walk', 'tour', 'Fictional sample tour — not a real route or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real route pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-ubud-04', 'sample-business-ubud-04', 'destination-ubud', 'ubud-sample-cooking-workshop', '(Sample listing) Balinese cooking workshop', 'experience', 'Fictional sample experience — not a real activity or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real workshop pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-ubud-05', 'sample-business-ubud-05', 'destination-ubud', 'ubud-sample-plant-based-dining', '(Sample listing) Plant-based warung', 'dining', 'Fictional sample dining listing — not a real restaurant or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real venue pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z'),
  ('sample-listing-ubud-06', 'sample-business-ubud-06', 'destination-ubud', 'ubud-sample-temple-craft-walk', '(Sample listing) Temple and craft walk', 'tour', 'Fictional sample tour — not a real route or offer.', 'Fictional placeholder description. This is not a real property, service, experience, host, or offer.', 'General destination only — no real route pin (sample listing).', 'Fictional placeholder host story. No real host is associated with this sample.', 'published', 1, 0, '2026-11-08T00:00:00.000Z', '2026-11-08T00:00:00.000Z');

INSERT OR IGNORE INTO media (id, listing_id, url, alt_text, attribution, license_url, is_placeholder, sort_order, created_at)
SELECT 'placeholder-media-' || id, id, '/directory-placeholder.svg', 'Clearly labelled illustration placeholder; not a photograph of this listing.', '', '', 1, 0, '2026-11-08T00:00:00.000Z'
FROM listings WHERE is_placeholder = 1;

INSERT OR IGNORE INTO tags (id, slug, label, created_at) VALUES
  ('tag-coast', 'coast', 'Coast', '2026-11-08T00:00:00.000Z'),
  ('tag-culture', 'culture', 'Culture', '2026-11-08T00:00:00.000Z'),
  ('tag-culinary', 'culinary', 'Culinary', '2026-11-08T00:00:00.000Z'),
  ('tag-nature', 'nature', 'Nature', '2026-11-08T00:00:00.000Z'),
  ('tag-slow-travel', 'slow-travel', 'Slow travel', '2026-11-08T00:00:00.000Z'),
  ('tag-wellness', 'wellness', 'Wellness', '2026-11-08T00:00:00.000Z');
INSERT OR IGNORE INTO moods (id, slug, label, created_at) VALUES
  ('mood-unhurried', 'unhurried', 'Unhurried', '2026-11-08T00:00:00.000Z'),
  ('mood-restorative', 'restorative', 'Restorative', '2026-11-08T00:00:00.000Z'),
  ('mood-curious', 'curious', 'Curious', '2026-11-08T00:00:00.000Z'),
  ('mood-romantic', 'romantic', 'Romantic', '2026-11-08T00:00:00.000Z'),
  ('mood-adventurous', 'adventurous', 'Adventurous', '2026-11-08T00:00:00.000Z'),
  ('mood-indulgent', 'indulgent', 'Indulgent', '2026-11-08T00:00:00.000Z');

INSERT OR IGNORE INTO listing_tags (listing_id, tag_id) VALUES
  ('sample-listing-amalfi-01', 'tag-coast'), ('sample-listing-amalfi-01', 'tag-slow-travel'),
  ('sample-listing-amalfi-02', 'tag-coast'), ('sample-listing-amalfi-02', 'tag-nature'),
  ('sample-listing-amalfi-03', 'tag-nature'), ('sample-listing-amalfi-03', 'tag-culture'),
  ('sample-listing-amalfi-04', 'tag-culinary'), ('sample-listing-amalfi-04', 'tag-coast'),
  ('sample-listing-amalfi-05', 'tag-culture'), ('sample-listing-amalfi-05', 'tag-slow-travel'),
  ('sample-listing-amalfi-06', 'tag-coast'), ('sample-listing-amalfi-06', 'tag-nature'),
  ('sample-listing-maldives-01', 'tag-coast'), ('sample-listing-maldives-01', 'tag-wellness'),
  ('sample-listing-maldives-02', 'tag-coast'), ('sample-listing-maldives-02', 'tag-slow-travel'),
  ('sample-listing-maldives-03', 'tag-nature'), ('sample-listing-maldives-03', 'tag-coast'),
  ('sample-listing-maldives-04', 'tag-culinary'), ('sample-listing-maldives-04', 'tag-culture'),
  ('sample-listing-maldives-05', 'tag-coast'), ('sample-listing-maldives-05', 'tag-nature'),
  ('sample-listing-maldives-06', 'tag-nature'), ('sample-listing-maldives-06', 'tag-coast'),
  ('sample-listing-ubud-01', 'tag-nature'), ('sample-listing-ubud-01', 'tag-wellness'),
  ('sample-listing-ubud-02', 'tag-nature'), ('sample-listing-ubud-02', 'tag-slow-travel'),
  ('sample-listing-ubud-03', 'tag-nature'), ('sample-listing-ubud-03', 'tag-culture'),
  ('sample-listing-ubud-04', 'tag-culinary'), ('sample-listing-ubud-04', 'tag-culture'),
  ('sample-listing-ubud-05', 'tag-culinary'), ('sample-listing-ubud-05', 'tag-culture'),
  ('sample-listing-ubud-06', 'tag-culture'), ('sample-listing-ubud-06', 'tag-slow-travel');
INSERT OR IGNORE INTO listing_moods (listing_id, mood_id) VALUES
  ('sample-listing-amalfi-01', 'mood-unhurried'), ('sample-listing-amalfi-01', 'mood-romantic'),
  ('sample-listing-amalfi-02', 'mood-restorative'), ('sample-listing-amalfi-02', 'mood-unhurried'),
  ('sample-listing-amalfi-03', 'mood-adventurous'), ('sample-listing-amalfi-03', 'mood-curious'),
  ('sample-listing-amalfi-04', 'mood-indulgent'), ('sample-listing-amalfi-04', 'mood-curious'),
  ('sample-listing-amalfi-05', 'mood-curious'), ('sample-listing-amalfi-05', 'mood-unhurried'),
  ('sample-listing-amalfi-06', 'mood-adventurous'), ('sample-listing-amalfi-06', 'mood-romantic'),
  ('sample-listing-maldives-01', 'mood-restorative'), ('sample-listing-maldives-01', 'mood-indulgent'),
  ('sample-listing-maldives-02', 'mood-unhurried'), ('sample-listing-maldives-02', 'mood-restorative'),
  ('sample-listing-maldives-03', 'mood-adventurous'), ('sample-listing-maldives-03', 'mood-curious'),
  ('sample-listing-maldives-04', 'mood-curious'), ('sample-listing-maldives-04', 'mood-indulgent'),
  ('sample-listing-maldives-05', 'mood-adventurous'), ('sample-listing-maldives-05', 'mood-unhurried'),
  ('sample-listing-maldives-06', 'mood-curious'), ('sample-listing-maldives-06', 'mood-adventurous'),
  ('sample-listing-ubud-01', 'mood-restorative'), ('sample-listing-ubud-01', 'mood-unhurried'),
  ('sample-listing-ubud-02', 'mood-restorative'), ('sample-listing-ubud-02', 'mood-indulgent'),
  ('sample-listing-ubud-03', 'mood-adventurous'), ('sample-listing-ubud-03', 'mood-curious'),
  ('sample-listing-ubud-04', 'mood-curious'), ('sample-listing-ubud-04', 'mood-unhurried'),
  ('sample-listing-ubud-05', 'mood-indulgent'), ('sample-listing-ubud-05', 'mood-curious'),
  ('sample-listing-ubud-06', 'mood-curious'), ('sample-listing-ubud-06', 'mood-unhurried');

-- Preserve already-approved historic directory entries in the normalized model; they remain unverified.
INSERT OR IGNORE INTO businesses (id, partner_submission_id, name, category, specialty, country, website, description, contact_name, contact_email, contact_phone, status, is_placeholder, created_at, updated_at)
SELECT 'business-' || p.id, p.id, p.business_name, p.business_category, p.business_specialty, '', p.website, p.business_description,
  p.contact_name, p.contact_email, p.contact_phone, 'approved', 0, p.created_at, COALESCE(p.reviewed_at, p.created_at)
FROM partner_submissions p WHERE p.request_type = 'new_business' AND p.status = 'approved';
INSERT OR IGNORE INTO listings (id, partner_submission_id, business_id, destination_id, slug, title, type, summary, description, location_name, host_story, status, is_placeholder, is_verified, created_at, updated_at)
SELECT 'listing-' || p.id, p.id, 'business-' || p.id,
  (SELECT d.id FROM destinations d WHERE lower(d.name) = lower(p.listing_destination) OR lower(d.slug) = lower(p.listing_destination) LIMIT 1),
  'partner-' || replace(p.id, '-', ''), p.listing_title,
  CASE WHEN p.listing_subcategory IN ('stay', 'home', 'villa') THEN 'stay'
       WHEN p.listing_subcategory = 'dining' THEN 'dining'
       WHEN p.listing_subcategory IN ('guided_tour', 'transport') THEN 'tour' ELSE 'experience' END,
  substr(CASE WHEN p.listing_description != '' THEN p.listing_description ELSE p.business_description END, 1, 220),
  CASE WHEN p.listing_description != '' THEN p.listing_description ELSE p.business_description END,
  p.listing_destination, '', 'published', 0, 0, p.created_at, COALESCE(p.reviewed_at, p.created_at)
FROM partner_submissions p WHERE p.request_type = 'new_business' AND p.status = 'approved' AND p.listing_title != '';
