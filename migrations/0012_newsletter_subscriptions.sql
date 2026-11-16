-- Local Phase 3 newsletter state. No provider or email sender is configured by this migration.
-- Raw confirmation/unsubscribe tokens are never stored; only SHA-256 hashes are persisted.
CREATE TABLE IF NOT EXISTS newsletter_subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'unsubscribed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  confirmed_at TEXT,
  unsubscribed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_newsletter_subscriptions_status
  ON newsletter_subscriptions (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS newsletter_tokens (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK (length(token_hash) = 64),
  subscription_id TEXT NOT NULL REFERENCES newsletter_subscriptions(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('confirmation', 'unsubscribe')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_newsletter_tokens_subscription_purpose
  ON newsletter_tokens (subscription_id, purpose, consumed_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_newsletter_tokens_expiry
  ON newsletter_tokens (expires_at, consumed_at);
