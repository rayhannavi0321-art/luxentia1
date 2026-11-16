CREATE TABLE IF NOT EXISTS saved_plans (
  id TEXT PRIMARY KEY NOT NULL,
  visitor_id TEXT NOT NULL,
  destination TEXT NOT NULL,
  travel_date TEXT,
  style TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_saved_plans_visitor_created ON saved_plans (visitor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS inquiries (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  destination TEXT NOT NULL DEFAULT '',
  timing TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inquiries_created ON inquiries (created_at DESC);
