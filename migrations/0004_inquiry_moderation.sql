ALTER TABLE inquiries ADD COLUMN status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'closed'));
ALTER TABLE inquiries ADD COLUMN reviewer_note TEXT NOT NULL DEFAULT '';
ALTER TABLE inquiries ADD COLUMN reviewed_at TEXT;
CREATE INDEX IF NOT EXISTS idx_inquiries_status_created ON inquiries (status, created_at DESC);
