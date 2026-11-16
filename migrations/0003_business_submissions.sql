CREATE TABLE IF NOT EXISTS partner_submissions (
  id TEXT PRIMARY KEY NOT NULL,
  request_type TEXT NOT NULL CHECK (request_type IN ('new_business', 'claim_profile')),
  business_name TEXT NOT NULL,
  business_category TEXT NOT NULL,
  business_specialty TEXT NOT NULL DEFAULT '',
  destination TEXT NOT NULL,
  website TEXT NOT NULL DEFAULT '',
  claim_profile_url TEXT NOT NULL DEFAULT '',
  claimed_profile_id TEXT NOT NULL DEFAULT '',
  contact_name TEXT NOT NULL,
  contact_role TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL,
  contact_phone TEXT NOT NULL DEFAULT '',
  business_description TEXT NOT NULL,
  listing_title TEXT NOT NULL DEFAULT '',
  listing_category TEXT NOT NULL DEFAULT '',
  listing_subcategory TEXT NOT NULL DEFAULT '',
  listing_destination TEXT NOT NULL DEFAULT '',
  listing_detail TEXT NOT NULL DEFAULT '',
  listing_description TEXT NOT NULL DEFAULT '',
  consent_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'approved', 'rejected')),
  reviewer_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_partner_submissions_status_created ON partner_submissions (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_submissions_business_name ON partner_submissions (business_name);
CREATE INDEX IF NOT EXISTS idx_partner_submissions_claimed_profile ON partner_submissions (claimed_profile_id, status);
