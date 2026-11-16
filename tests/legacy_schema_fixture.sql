-- Local test fixture only; this file is not in the D1 migrations directory.
-- It mirrors the legacy production tables and uses synthetic placeholder data.
CREATE TABLE IF NOT EXISTS trip_requests (
  id TEXT PRIMARY KEY,
  destination TEXT NOT NULL,
  idea_id TEXT NOT NULL,
  idea_title TEXT NOT NULL,
  travel_type TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  travelers INTEGER NOT NULL CHECK (travelers BETWEEN 1 AND 12),
  contact_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  contact_phone TEXT,
  message TEXT,
  consent INTEGER NOT NULL CHECK (consent = 1),
  request_status TEXT NOT NULL DEFAULT 'new',
  submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  age INTEGER,
  gender TEXT,
  home_city TEXT
);
CREATE INDEX IF NOT EXISTS idx_trip_requests_email ON trip_requests (contact_email);
CREATE INDEX IF NOT EXISTS idx_trip_requests_submitted_at ON trip_requests (submitted_at);

CREATE TABLE IF NOT EXISTS listing_applications (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('tourism', 'real-estate')),
  company_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  contact_phone TEXT,
  website TEXT,
  description TEXT,
  consent INTEGER NOT NULL CHECK (consent = 1),
  application_status TEXT NOT NULL DEFAULT 'new',
  submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  service_area TEXT
);
CREATE INDEX IF NOT EXISTS idx_listing_applications_category ON listing_applications (category);
CREATE INDEX IF NOT EXISTS idx_listing_applications_submitted_at ON listing_applications (submitted_at);

INSERT OR IGNORE INTO listing_applications
  (id, category, company_name, contact_name, contact_email, contact_phone, website, description, consent, application_status, submitted_at, service_area)
VALUES
  ('legacy-business-fixture-0001', 'tourism', 'Synthetic Legacy Business', 'Test Reviewer', 'legacy.fixture@example.com', NULL, 'https://example.com/', 'Synthetic legacy row used only to verify that the new review screen is read-only.', 1, 'in_review', '2026-01-02T03:04:05.000Z', 'Test Region');
