-- Phase 5: concierge workflow, reviewed host edits, and anonymous event totals.
-- Additive only. Existing inquiry status values remain for older code paths;
-- pipeline_status is the canonical Phase 5 state exposed by the Worker.
ALTER TABLE inquiries ADD COLUMN pipeline_status TEXT NOT NULL DEFAULT 'new'
  CHECK (pipeline_status IN ('new', 'in_progress', 'replied', 'closed'));
ALTER TABLE inquiries ADD COLUMN assigned_owner TEXT NOT NULL DEFAULT '';
ALTER TABLE inquiries ADD COLUMN internal_notes TEXT NOT NULL DEFAULT '';
ALTER TABLE inquiries ADD COLUMN reply_subject TEXT NOT NULL DEFAULT '';
ALTER TABLE inquiries ADD COLUMN reply_body TEXT NOT NULL DEFAULT '';
ALTER TABLE inquiries ADD COLUMN reply_sent_at TEXT;
ALTER TABLE inquiries ADD COLUMN confirmation_email_status TEXT NOT NULL DEFAULT 'not_attempted'
  CHECK (confirmation_email_status IN ('not_attempted', 'sent', 'not_configured', 'failed'));
ALTER TABLE inquiries ADD COLUMN confirmation_email_sent_at TEXT;
UPDATE inquiries SET pipeline_status = CASE
  WHEN status = 'closed' THEN 'closed'
  WHEN status = 'contacted' THEN 'in_progress'
  ELSE 'new'
END;
CREATE INDEX IF NOT EXISTS idx_inquiries_pipeline_created ON inquiries (pipeline_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inquiries_assigned_owner ON inquiries (assigned_owner, created_at DESC);

CREATE TABLE IF NOT EXISTS partner_profile_changes (
  id TEXT PRIMARY KEY NOT NULL,
  partner_id TEXT NOT NULL REFERENCES partner_submissions(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES host_accounts(id) ON DELETE CASCADE,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'approved', 'rejected')),
  reviewer_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_partner_profile_changes_status_created
  ON partner_profile_changes (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_partner_profile_changes_one_pending
  ON partner_profile_changes (partner_id) WHERE status = 'pending_review';
ALTER TABLE media ADD COLUMN submitted_by_host INTEGER NOT NULL DEFAULT 0
  CHECK (submitted_by_host IN (0, 1));
CREATE INDEX IF NOT EXISTS idx_media_host_submitted ON media (listing_id, submitted_by_host, sort_order);

-- Aggregated, first-party counts only: no raw IP, visitor ID, account ID,
-- search term, email, or full URL is stored in this table.
CREATE TABLE IF NOT EXISTS analytics_daily_counts (
  day TEXT NOT NULL,
  event_name TEXT NOT NULL CHECK (event_name IN ('search', 'save', 'inquiry', 'signup')),
  surface TEXT NOT NULL CHECK (surface IN ('home', 'search', 'directory', 'listing', 'contact', 'auth', 'other')),
  event_count INTEGER NOT NULL DEFAULT 0 CHECK (event_count >= 0),
  PRIMARY KEY (day, event_name, surface)
);
CREATE INDEX IF NOT EXISTS idx_analytics_daily_event_day ON analytics_daily_counts (event_name, day DESC);
