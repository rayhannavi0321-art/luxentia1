-- Additive host-account foundation. Existing partner submissions and legacy
-- records are preserved; no pending business is auto-approved or given access.
CREATE TABLE IF NOT EXISTS host_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  partner_id TEXT NOT NULL UNIQUE REFERENCES partner_submissions(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_host_accounts_partner ON host_accounts (partner_id);

CREATE TABLE IF NOT EXISTS host_invites (
  id TEXT PRIMARY KEY NOT NULL,
  partner_id TEXT NOT NULL REFERENCES partner_submissions(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  redeemed_at TEXT,
  redeemed_by TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_host_invites_partner_expiry ON host_invites (partner_id, expires_at);

CREATE TABLE IF NOT EXISTS host_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES host_accounts(id) ON DELETE CASCADE,
  partner_id TEXT NOT NULL REFERENCES partner_submissions(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_host_sessions_account_expiry ON host_sessions (account_id, expires_at);

-- Stores SHA-256 pseudonymous keys for account/IP abuse limits; stale windows
-- are pruned after 24 hours. No plain IP address is written here.
CREATE TABLE IF NOT EXISTS host_login_limits (
  email_hash TEXT PRIMARY KEY NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  window_started_at TEXT NOT NULL,
  locked_until TEXT
);

ALTER TABLE inquiries ADD COLUMN partner_id TEXT REFERENCES partner_submissions(id) ON DELETE SET NULL;
ALTER TABLE inquiries ADD COLUMN host_updated_at TEXT;
CREATE INDEX IF NOT EXISTS idx_inquiries_partner_created ON inquiries (partner_id, created_at DESC);
ALTER TABLE partner_submissions ADD COLUMN host_updated_at TEXT;
