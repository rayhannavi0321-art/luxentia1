-- Phase 6 local groundwork only. No payment-provider identifiers, prices, credentials,
-- checkout sessions, charges, or webhooks are stored by this migration.
ALTER TABLE listings ADD COLUMN local_tip TEXT NOT NULL DEFAULT '';
ALTER TABLE listings ADD COLUMN featured_story TEXT NOT NULL DEFAULT '';
ALTER TABLE listings ADD COLUMN featured_video_url TEXT NOT NULL DEFAULT '';

-- A local mock can preview entitlements in a loopback-only Worker. Production billing
-- remains disabled; this table intentionally has no Stripe/provider reference fields.
CREATE TABLE IF NOT EXISTS business_plan_subscriptions (
  partner_id TEXT PRIMARY KEY NOT NULL REFERENCES partner_submissions(id) ON DELETE CASCADE,
  plan_tier TEXT NOT NULL DEFAULT 'free_profile'
    CHECK (plan_tier IN ('free_profile', 'featured_profile', 'concierge_partner')),
  subscription_status TEXT NOT NULL DEFAULT 'free'
    CHECK (subscription_status IN ('free', 'mock_active')),
  billing_mode TEXT NOT NULL DEFAULT 'none'
    CHECK (billing_mode IN ('none', 'local_mock')),
  updated_at TEXT NOT NULL,
  CHECK (
    (plan_tier = 'free_profile' AND subscription_status = 'free' AND billing_mode = 'none')
    OR (plan_tier IN ('featured_profile', 'concierge_partner') AND subscription_status = 'mock_active' AND billing_mode = 'local_mock')
  )
);

-- Only aggregate, consented listing-view counts are kept; no visitor, account, IP,
-- URL, or search information is stored here.
CREATE TABLE IF NOT EXISTS listing_analytics_daily_counts (
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  view_count INTEGER NOT NULL DEFAULT 0 CHECK (view_count >= 0),
  PRIMARY KEY (listing_id, day)
);
CREATE INDEX IF NOT EXISTS idx_listing_analytics_daily_listing_day
  ON listing_analytics_daily_counts (listing_id, day DESC);

-- Journal copy is plain text, rendered as escaped paragraphs. Drafts and explicit
-- placeholders are never public or indexable.
CREATE TABLE IF NOT EXISTS journal_articles (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  article_type TEXT NOT NULL CHECK (article_type IN ('guide', '48-hours', 'local-insider')),
  title TEXT NOT NULL,
  excerpt TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  seo_title TEXT NOT NULL DEFAULT '',
  seo_description TEXT NOT NULL DEFAULT '',
  destination_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  is_placeholder INTEGER NOT NULL DEFAULT 0 CHECK (is_placeholder IN (0, 1)),
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_journal_articles_publication
  ON journal_articles (status, is_placeholder, published_at DESC, slug);
