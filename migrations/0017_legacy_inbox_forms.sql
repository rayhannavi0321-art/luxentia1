-- Preserve the existing traveller trip-request and legacy business application forms.
-- These tables are queried by the private concierge inbox and were referenced by
-- the Worker before a corresponding migration existed.
CREATE TABLE IF NOT EXISTS listing_applications (
  id TEXT PRIMARY KEY NOT NULL,
  category TEXT NOT NULL,
  company_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  contact_phone TEXT,
  service_area TEXT,
  website TEXT,
  description TEXT,
  consent INTEGER NOT NULL DEFAULT 0 CHECK (consent IN (0, 1)),
  application_status TEXT NOT NULL DEFAULT 'new',
  submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_listing_applications_submitted
  ON listing_applications (submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_listing_applications_status
  ON listing_applications (application_status, submitted_at DESC);

CREATE TABLE IF NOT EXISTS trip_requests (
  id TEXT PRIMARY KEY NOT NULL,
  destination TEXT NOT NULL,
  idea_id TEXT NOT NULL,
  idea_title TEXT NOT NULL,
  travel_type TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  travelers INTEGER NOT NULL,
  contact_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  contact_phone TEXT,
  age INTEGER,
  gender TEXT,
  home_city TEXT,
  message TEXT,
  consent INTEGER NOT NULL DEFAULT 0 CHECK (consent IN (0, 1)),
  request_status TEXT NOT NULL DEFAULT 'new',
  submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_trip_requests_submitted
  ON trip_requests (submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_trip_requests_status
  ON trip_requests (request_status, submitted_at DESC);
