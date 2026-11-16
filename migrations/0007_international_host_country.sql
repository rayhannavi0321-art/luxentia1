-- Local-only groundwork for international host applications.
-- Business country is reviewer-only; it is not selected by public profile APIs.
ALTER TABLE partner_submissions ADD COLUMN business_country TEXT NOT NULL DEFAULT '';
