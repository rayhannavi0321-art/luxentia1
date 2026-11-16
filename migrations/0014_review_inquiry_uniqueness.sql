-- Local Phase 4 hardening: one active invitation and at most one review per inquiry.
-- Existing review rows are retained; duplicate legacy invitations are revoked
-- after the best existing review/invitation is selected per inquiry.
ALTER TABLE reviews ADD COLUMN source_inquiry_id TEXT REFERENCES inquiries(id) ON DELETE SET NULL;

WITH ranked_reviews AS (
  SELECT r.id, i.inquiry_id,
    ROW_NUMBER() OVER (
      PARTITION BY i.inquiry_id
      ORDER BY CASE WHEN r.status = 'approved' AND r.verified_at IS NOT NULL THEN 0 ELSE 1 END,
        r.created_at ASC, r.id ASC
    ) AS position
  FROM reviews r
  JOIN review_invites i ON i.id = r.invite_id
  WHERE i.inquiry_id IS NOT NULL
)
UPDATE reviews
SET source_inquiry_id = (
  SELECT inquiry_id FROM ranked_reviews WHERE ranked_reviews.id = reviews.id AND position = 1
)
WHERE id IN (SELECT id FROM ranked_reviews WHERE position = 1);

WITH ranked_invites AS (
  SELECT i.id,
    ROW_NUMBER() OVER (
      PARTITION BY i.inquiry_id
      ORDER BY CASE WHEN EXISTS (
        SELECT 1 FROM reviews r WHERE r.invite_id = i.id AND r.source_inquiry_id IS NOT NULL
      ) THEN 0 ELSE 1 END,
      CASE WHEN i.redeemed_at IS NOT NULL THEN 0 ELSE 1 END,
      i.created_at ASC, i.id ASC
    ) AS position
  FROM review_invites i
  WHERE i.inquiry_id IS NOT NULL
)
UPDATE review_invites
SET revoked_at = COALESCE(revoked_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
WHERE id IN (SELECT id FROM ranked_invites WHERE position > 1);

CREATE UNIQUE INDEX IF NOT EXISTS idx_review_invites_one_per_inquiry
  ON review_invites (inquiry_id) WHERE inquiry_id IS NOT NULL AND revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_one_per_inquiry
  ON reviews (source_inquiry_id) WHERE source_inquiry_id IS NOT NULL;
