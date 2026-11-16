-- Local Phase 3 schema. Traveler identity is supplied by Supabase Auth; app and trip data stays in D1.
-- This migration is additive and must not be applied to production without separate review and authorization.
ALTER TABLE inquiries ADD COLUMN traveler_user_id TEXT;
CREATE INDEX IF NOT EXISTS idx_inquiries_traveler_user_created
  ON inquiries (traveler_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS traveler_trips (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  source_plan_id TEXT,
  name TEXT NOT NULL,
  destination TEXT NOT NULL,
  travel_date TEXT,
  style TEXT NOT NULL DEFAULT '',
  public_share_token_hash TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_traveler_trips_source_plan
  ON traveler_trips (user_id, source_plan_id) WHERE source_plan_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_traveler_trips_user_updated
  ON traveler_trips (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS traveler_trip_places (
  id TEXT PRIMARY KEY NOT NULL,
  trip_id TEXT NOT NULL REFERENCES traveler_trips(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  place_url TEXT NOT NULL DEFAULT '',
  day_number INTEGER NOT NULL DEFAULT 1 CHECK (day_number BETWEEN 1 AND 60),
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  latitude REAL,
  longitude REAL,
  created_at TEXT NOT NULL,
  CHECK ((latitude IS NULL AND longitude IS NULL) OR
    (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180))
);
CREATE INDEX IF NOT EXISTS idx_traveler_trip_places_trip_day
  ON traveler_trip_places (trip_id, day_number, sort_order, created_at);

CREATE TABLE IF NOT EXISTS traveler_saved_places (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  place_url TEXT NOT NULL DEFAULT '',
  latitude REAL,
  longitude REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((latitude IS NULL AND longitude IS NULL) OR
    (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180))
);
CREATE INDEX IF NOT EXISTS idx_traveler_saved_places_user_created
  ON traveler_saved_places (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS traveler_plan_migration_proofs (
  token_hash TEXT PRIMARY KEY NOT NULL,
  visitor_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_traveler_plan_migration_proofs_expiry
  ON traveler_plan_migration_proofs (expires_at, used_at);
