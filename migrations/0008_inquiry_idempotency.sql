-- Local-only reliability migration: make retries with the same form key resolve
-- to one durable inquiry. Existing records keep a NULL key and remain unchanged.
ALTER TABLE inquiries ADD COLUMN intake_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_inquiries_intake_key ON inquiries (intake_key);
