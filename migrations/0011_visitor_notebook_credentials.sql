-- Local Phase 3: new guest notebooks bind writes and account migration to a separate browser-held secret.
-- Legacy notebooks without a row retain weaker visitor-ID bearer access for compatibility; review this risk before any release.
-- Do not apply to production without separate review and authorization.
CREATE TABLE IF NOT EXISTS traveler_notebook_credentials (
  visitor_id TEXT PRIMARY KEY NOT NULL,
  credential_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
