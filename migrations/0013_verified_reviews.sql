-- Local Phase 4 only: verified-stay reviews and host-profile details.
-- Additive; no existing records are treated as bookings or reviews.
ALTER TABLE inquiries ADD COLUMN host_response_at TEXT;
ALTER TABLE listings ADD COLUMN host_person_name TEXT NOT NULL DEFAULT '';
ALTER TABLE listings ADD COLUMN host_photo_url TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS review_invites (
  id TEXT PRIMARY KEY NOT NULL,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  partner_id TEXT NOT NULL REFERENCES partner_submissions(id) ON DELETE CASCADE,
  inquiry_id TEXT REFERENCES inquiries(id) ON DELETE SET NULL,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  proof_method TEXT NOT NULL CHECK (proof_method IN ('booking_reference', 'host_stay_proof')),
  proof_reference_hash TEXT NOT NULL CHECK (length(proof_reference_hash) = 64),
  invited_by TEXT NOT NULL CHECK (invited_by IN ('host', 'luxentia')),
  stay_confirmed_at TEXT NOT NULL,
  stay_confirmed_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  redeemed_at TEXT,
  redemption_id TEXT UNIQUE,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_review_invites_listing_expiry
  ON review_invites (listing_id, expires_at, redeemed_at);
CREATE INDEX IF NOT EXISTS idx_review_invites_partner_inquiry
  ON review_invites (partner_id, inquiry_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY NOT NULL,
  invite_id TEXT NOT NULL UNIQUE REFERENCES review_invites(id) ON DELETE RESTRICT,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  partner_id TEXT NOT NULL REFERENCES partner_submissions(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  service_rating INTEGER NOT NULL CHECK (service_rating BETWEEN 1 AND 5),
  setting_rating INTEGER NOT NULL CHECK (setting_rating BETWEEN 1 AND 5),
  value_rating INTEGER NOT NULL CHECK (value_rating BETWEEN 1 AND 5),
  atmosphere_rating INTEGER NOT NULL CHECK (atmosphere_rating BETWEEN 1 AND 5),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 20 AND 4000),
  body_fingerprint TEXT NOT NULL CHECK (length(body_fingerprint) = 64),
  travel_month TEXT NOT NULL CHECK (length(travel_month) = 7),
  trip_type TEXT NOT NULL CHECK (trip_type IN ('solo', 'couple', 'family', 'friends', 'business', 'other')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  flagged INTEGER NOT NULL DEFAULT 0 CHECK (flagged IN (0, 1)),
  flag_reasons TEXT NOT NULL DEFAULT '[]',
  reviewer_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  moderated_at TEXT,
  verified_at TEXT,
  verified_by TEXT,
  verification_method TEXT,
  account_age_days INTEGER CHECK (account_age_days IS NULL OR account_age_days >= 0),
  CHECK ((status = 'approved' AND verified_at IS NOT NULL AND verified_by IS NOT NULL AND verification_method IS NOT NULL)
    OR status != 'approved')
);
CREATE INDEX IF NOT EXISTS idx_reviews_listing_public
  ON reviews (listing_id, status, verified_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reviews_moderation_queue
  ON reviews (status, flagged DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_reviews_body_fingerprint
  ON reviews (body_fingerprint, created_at DESC);

-- Photo metadata only. Real storage remains disabled until an approved storage binding exists.
CREATE TABLE IF NOT EXISTS review_photos (
  id TEXT PRIMARY KEY NOT NULL,
  review_id TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  alt_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_review_photos_review ON review_photos (review_id, created_at);

CREATE TABLE IF NOT EXISTS review_replies (
  id TEXT PRIMARY KEY NOT NULL,
  review_id TEXT NOT NULL UNIQUE REFERENCES reviews(id) ON DELETE CASCADE,
  partner_id TEXT NOT NULL REFERENCES partner_submissions(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 5 AND 1500),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_review_replies_partner_created
  ON review_replies (partner_id, created_at DESC);

-- Review-specific pseudonymous IP counters; raw network addresses are never stored here.
CREATE TABLE IF NOT EXISTS review_ip_activity (
  ip_hash TEXT PRIMARY KEY NOT NULL CHECK (length(ip_hash) = 64),
  review_count INTEGER NOT NULL DEFAULT 0 CHECK (review_count >= 0),
  window_started_at TEXT NOT NULL
);
