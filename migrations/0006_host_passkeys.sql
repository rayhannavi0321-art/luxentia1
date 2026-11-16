-- Passkey-only host authentication. Migration 0005 has never been deployed;
-- its unused password columns are removed here before any host account exists.
ALTER TABLE host_accounts ADD COLUMN webauthn_user_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_host_accounts_webauthn_user_id ON host_accounts (webauthn_user_id);
ALTER TABLE host_accounts DROP COLUMN password_salt;
ALTER TABLE host_accounts DROP COLUMN password_hash;

CREATE TABLE IF NOT EXISTS host_credentials (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES host_accounts(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0 CHECK (counter >= 0),
  transports TEXT NOT NULL DEFAULT '[]',
  device_type TEXT NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
  backed_up INTEGER NOT NULL DEFAULT 0 CHECK (backed_up IN (0, 1)),
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_host_credentials_account ON host_credentials (account_id, created_at);

-- Challenges are one-use and expire after five minutes. Some are pending initial
-- account creation, so account_id is intentionally not a foreign key.
CREATE TABLE IF NOT EXISTS host_passkey_challenges (
  id TEXT PRIMARY KEY NOT NULL,
  ceremony TEXT NOT NULL CHECK (ceremony IN ('register-invite', 'register-add', 'authenticate')),
  challenge TEXT NOT NULL,
  partner_id TEXT REFERENCES partner_submissions(id) ON DELETE CASCADE,
  account_id TEXT,
  invite_id TEXT REFERENCES host_invites(id) ON DELETE CASCADE,
  user_handle TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_host_passkey_challenges_expiry ON host_passkey_challenges (expires_at);
CREATE INDEX IF NOT EXISTS idx_host_passkey_challenges_account ON host_passkey_challenges (account_id, ceremony, expires_at);
