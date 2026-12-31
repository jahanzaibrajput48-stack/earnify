-- ============================================================================
--  Earnify — PostgreSQL schema (works on PostgreSQL 14+ and embedded PGlite)
--  All monetary values use NUMERIC(20, 8) for exact EarnCoin arithmetic.
-- ============================================================================

CREATE TABLE IF NOT EXISTS user_levels (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL UNIQUE,
  min_xp          INTEGER NOT NULL DEFAULT 0,
  reward_boost    NUMERIC(5, 2) NOT NULL DEFAULT 1.00,
  badge_color     TEXT NOT NULL DEFAULT '#FBBF24'
);

CREATE TABLE IF NOT EXISTS users (
  id                    UUID PRIMARY KEY,
  username              TEXT NOT NULL UNIQUE,
  email                 TEXT NOT NULL UNIQUE,
  mobile                TEXT NOT NULL UNIQUE,
  password_hash         TEXT NOT NULL,
  display_name          TEXT NOT NULL,
  bio                   TEXT NOT NULL DEFAULT '',
  avatar_url            TEXT,
  avatar_color          TEXT NOT NULL DEFAULT '#F43F5E',
  account_type          TEXT NOT NULL DEFAULT 'creator' CHECK (account_type IN ('user', 'creator', 'brand')),
  role                  TEXT NOT NULL DEFAULT 'USER'
                        CHECK (role IN ('USER', 'SUPER_ADMIN', 'AD_MANAGER_ADMIN', 'MODERATOR_ADMIN', 'FINANCE_ADMIN')),
  level_id              INTEGER REFERENCES user_levels(id),
  xp                    INTEGER NOT NULL DEFAULT 0,
  streak_days           INTEGER NOT NULL DEFAULT 0,
  is_adult              BOOLEAN NOT NULL DEFAULT FALSE,
  dual_otp_verified     BOOLEAN NOT NULL DEFAULT FALSE,
  mobile_verified_at    TIMESTAMPTZ,
  email_verified_at     TIMESTAMPTZ,
  monetization_verified BOOLEAN NOT NULL DEFAULT FALSE,
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_username_lower ON users(LOWER(username));

CREATE TABLE IF NOT EXISTS otp_verifications (
  id            UUID PRIMARY KEY,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel       TEXT NOT NULL CHECK (channel IN ('mobile', 'email')),
  destination   TEXT NOT NULL,
  code_hash     TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  expires_at    TIMESTAMPTZ NOT NULL,
  consumed_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_otp_user_channel ON otp_verifications(user_id, channel, created_at DESC);

-- Password reset codes (separate from signup/login email verification OTPs).
CREATE TABLE IF NOT EXISTS password_resets (
  id            UUID PRIMARY KEY,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash     TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  expires_at    TIMESTAMPTZ NOT NULL,
  consumed_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS wallets (
  user_id      UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  address      TEXT NOT NULL UNIQUE,
  balance      NUMERIC(20, 8) NOT NULL DEFAULT 0 CHECK (balance >= 0),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transactions (
  id                 UUID PRIMARY KEY,
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type               TEXT NOT NULL CHECK (type IN (
                       'welcome_bonus', 'deposit', 'withdrawal', 'p2p_send', 'p2p_receive',
                       'ad_reward', 'stock_buy', 'stock_sell', 'admin_adjustment')),
  amount             NUMERIC(20, 8) NOT NULL CHECK (amount > 0),
  fee                NUMERIC(20, 8) NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'pending', 'failed')),
  counterparty_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  counterparty_label TEXT,
  reference_type     TEXT,
  reference_id       TEXT,
  note               TEXT,
  meta               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tx_user_created ON transactions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tx_type ON transactions(type);

CREATE TABLE IF NOT EXISTS follows (
  follower_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  following_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, following_id),
  CHECK (follower_id <> following_id)
);
CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id);
CREATE INDEX IF NOT EXISTS idx_follows_follower ON follows(follower_id);

CREATE TABLE IF NOT EXISTS posts (
  id                UUID PRIMARY KEY,
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type              TEXT NOT NULL CHECK (type IN ('reel', 'short', 'long', 'live')),
  caption           TEXT NOT NULL DEFAULT '',
  video_url         TEXT,
  thumbnail_url     TEXT,
  duration_seconds  INTEGER NOT NULL DEFAULT 0,
  is_adult          BOOLEAN NOT NULL DEFAULT FALSE,
  tags              JSONB NOT NULL DEFAULT '[]'::jsonb,
  mentions          JSONB NOT NULL DEFAULT '[]'::jsonb,
  live_viewers      INTEGER NOT NULL DEFAULT 0,
  views             BIGINT NOT NULL DEFAULT 0,
  shares            BIGINT NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'removed')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_type ON posts(type);
CREATE INDEX IF NOT EXISTS idx_posts_feed ON posts(status, type, created_at DESC);
ALTER TABLE posts ADD COLUMN IF NOT EXISTS live_ended_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS post_engagements (
  id          UUID PRIMARY KEY,
  post_id     UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('like', 'save', 'repost')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (post_id, user_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_engagements_post ON post_engagements(post_id, kind);
CREATE INDEX IF NOT EXISTS idx_engagements_user ON post_engagements(user_id, kind);

CREATE TABLE IF NOT EXISTS comments (
  id          UUID PRIMARY KEY,
  post_id     UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id   UUID REFERENCES comments(id) ON DELETE CASCADE,
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at);

CREATE TABLE IF NOT EXISTS hashtags (
  id          SERIAL PRIMARY KEY,
  tag         TEXT NOT NULL UNIQUE,
  post_count  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS post_hashtags (
  post_id     UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  hashtag_id  INTEGER NOT NULL REFERENCES hashtags(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, hashtag_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id              UUID PRIMARY KEY,
  sender_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body            TEXT NOT NULL DEFAULT '',
  shared_post_id  UUID REFERENCES posts(id) ON DELETE SET NULL,
  efy_amount      NUMERIC(20, 8),
  transfer_id     UUID REFERENCES transactions(id) ON DELETE SET NULL,
  read_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, receiver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_receiver ON messages(receiver_id, read_at);

CREATE TABLE IF NOT EXISTS ads (
  id                    UUID PRIMARY KEY,
  advertiser_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  advertiser            TEXT NOT NULL,
  title                 TEXT NOT NULL,
  description           TEXT NOT NULL DEFAULT '',
  video_url             TEXT NOT NULL,
  thumbnail_url         TEXT,
  cta_url               TEXT,
  phase                 SMALLINT NOT NULL DEFAULT 2 CHECK (phase IN (1, 2)),
  placement             TEXT NOT NULL DEFAULT 'watch' CHECK (placement IN ('feed', 'watch', 'both')),
  reward_efy            NUMERIC(20, 8) NOT NULL CHECK (reward_efy >= 0),
  platform_fee_percent  NUMERIC(5, 2) CHECK (platform_fee_percent IS NULL OR (platform_fee_percent >= 0 AND platform_fee_percent <= 100)),
  daily_quota_per_user  INTEGER NOT NULL DEFAULT 3,
  streak_rule           TEXT NOT NULL DEFAULT 'Complete the timer to earn',
  avg_timer_seconds     INTEGER NOT NULL DEFAULT 15,
  budget_cap            NUMERIC(20, 8) NOT NULL DEFAULT 10000,
  spend                 NUMERIC(20, 8) NOT NULL DEFAULT 0,
  views                 BIGINT NOT NULL DEFAULT 0,
  clicks                BIGINT NOT NULL DEFAULT 0,
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'stopped', 'draft')),
  created_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ads_status ON ads(status);
CREATE INDEX IF NOT EXISTS idx_ads_phase ON ads(phase);

CREATE TABLE IF NOT EXISTS ad_engagements (
  id                 UUID PRIMARY KEY,
  ad_id              UUID NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  view_date          DATE NOT NULL DEFAULT CURRENT_DATE,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'expired')),
  reward_efy         NUMERIC(20, 8) NOT NULL,
  fee_efy            NUMERIC(20, 8) NOT NULL DEFAULT 0,
  net_efy            NUMERIC(20, 8) NOT NULL DEFAULT 0,
  watched_seconds    INTEGER NOT NULL DEFAULT 0,
  clicked            BOOLEAN NOT NULL DEFAULT FALSE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ad_engagements_user_date ON ad_engagements(user_id, view_date);
CREATE INDEX IF NOT EXISTS idx_ad_engagements_ad_user_date ON ad_engagements(ad_id, user_id, view_date);

CREATE TABLE IF NOT EXISTS daily_ad_quotas (
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quota_date       DATE NOT NULL DEFAULT CURRENT_DATE,
  completed_count  INTEGER NOT NULL DEFAULT 0,
  earned_total     NUMERIC(20, 8) NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, quota_date)
);

CREATE TABLE IF NOT EXISTS stock_assets (
  id           UUID PRIMARY KEY,
  symbol       TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  sector       TEXT NOT NULL DEFAULT 'Media',
  price        NUMERIC(20, 8) NOT NULL CHECK (price > 0),
  prev_close   NUMERIC(20, 8) NOT NULL,
  is_tradable  BOOLEAN NOT NULL DEFAULT TRUE,
  is_brand     BOOLEAN NOT NULL DEFAULT TRUE,
  color        TEXT NOT NULL DEFAULT '#F43F5E',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stock_price_history (
  id           BIGSERIAL PRIMARY KEY,
  asset_id     UUID NOT NULL REFERENCES stock_assets(id) ON DELETE CASCADE,
  price        NUMERIC(20, 8) NOT NULL,
  recorded_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_price_history_asset ON stock_price_history(asset_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS stock_holdings (
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  asset_id    UUID NOT NULL REFERENCES stock_assets(id) ON DELETE CASCADE,
  quantity    NUMERIC(20, 8) NOT NULL CHECK (quantity > 0),
  avg_cost    NUMERIC(20, 8) NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, asset_id)
);

CREATE TABLE IF NOT EXISTS stock_orders (
  id          UUID PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  asset_id    UUID NOT NULL REFERENCES stock_assets(id) ON DELETE CASCADE,
  side        TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  quantity    NUMERIC(20, 8) NOT NULL CHECK (quantity > 0),
  price       NUMERIC(20, 8) NOT NULL,
  gross       NUMERIC(20, 8) NOT NULL,
  fee         NUMERIC(20, 8) NOT NULL DEFAULT 0,
  total       NUMERIC(20, 8) NOT NULL,
  status      TEXT NOT NULL DEFAULT 'filled' CHECK (status IN ('filled', 'cancelled', 'pending')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON stock_orders(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS platform_settings (
  id                        SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  phase1_enabled            BOOLEAN NOT NULL DEFAULT TRUE,
  phase2_enabled            BOOLEAN NOT NULL DEFAULT TRUE,
  continuous_ads_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
  withdrawal_enabled        BOOLEAN NOT NULL DEFAULT TRUE,
  adult_blocker_enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  platform_fee_percent      NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (platform_fee_percent >= 0 AND platform_fee_percent <= 100),
  ad_interval               INTEGER NOT NULL DEFAULT 1 CHECK (ad_interval BETWEEN 1 AND 50),
  daily_phase2_quota        INTEGER NOT NULL DEFAULT 20 CHECK (daily_phase2_quota >= 0 AND daily_phase2_quota <= 500),
  market_open_enabled       BOOLEAN NOT NULL DEFAULT TRUE,
  market_open_time          TIME NOT NULL DEFAULT '09:30',
  market_close_time         TIME NOT NULL DEFAULT '16:00',
  updated_by                UUID,
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id             UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme               TEXT NOT NULL DEFAULT 'obsidian' CHECK (theme IN ('obsidian', 'amoled', 'light')),
  reduced_motion      BOOLEAN NOT NULL DEFAULT FALSE,
  data_saver          BOOLEAN NOT NULL DEFAULT FALSE,
  ad_pacing           INTEGER NOT NULL DEFAULT 1 CHECK (ad_pacing BETWEEN 1 AND 50),
  allow_adult_content BOOLEAN NOT NULL DEFAULT FALSE,
  is_private          BOOLEAN NOT NULL DEFAULT FALSE,
  who_can_see_following TEXT NOT NULL DEFAULT 'everyone',
  who_can_message     TEXT NOT NULL DEFAULT 'everyone',
  who_can_comment     TEXT NOT NULL DEFAULT 'everyone',
  show_activity       BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS banner_url TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS website TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS daily_ad_limit INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS wallet_unlock_override BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE user_levels ADD COLUMN IF NOT EXISTS daily_ad_limit INTEGER;
ALTER TABLE user_levels ADD COLUMN IF NOT EXISTS referral_bonus NUMERIC(20, 8) NOT NULL DEFAULT 10;
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS who_can_see_following TEXT NOT NULL DEFAULT 'everyone';
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS who_can_see_saved TEXT NOT NULL DEFAULT 'only_me';
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS who_can_message TEXT NOT NULL DEFAULT 'everyone';
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS who_can_comment TEXT NOT NULL DEFAULT 'everyone';
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS show_activity BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS efy_usd_rate NUMERIC(20, 8) NOT NULL DEFAULT 0.0125;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS usd_pkr_rate NUMERIC(20, 4) NOT NULL DEFAULT 280;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS admin_ip_allowlist TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS withdrawal_min_efy NUMERIC(20, 8) NOT NULL DEFAULT 10;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS creator_min_views BIGINT NOT NULL DEFAULT 1000;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS creator_min_likes BIGINT NOT NULL DEFAULT 50;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS creator_min_followers BIGINT NOT NULL DEFAULT 100;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS creator_min_referrals BIGINT NOT NULL DEFAULT 5;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS referral_commission_percent NUMERIC(6, 3) NOT NULL DEFAULT 0.5;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS reels_ads_enabled BOOLEAN NOT NULL DEFAULT TRUE;
-- Third-party ad network (Google AdSense) config. Client ID + slot IDs are public identifiers.
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS network_ads_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsense_client TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsense_slot_feed TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsense_slot_post TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsense_slot_explore TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsense_slot_profile TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsense_slot_messages TEXT NOT NULL DEFAULT '';
-- Adsterra (banner keys per placement + optional in-page push invoke.js URL).
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS ads_provider TEXT NOT NULL DEFAULT 'adsense';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_feed_key TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_feed_size TEXT NOT NULL DEFAULT '300x250';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_post_key TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_post_size TEXT NOT NULL DEFAULT '300x250';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_explore_key TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_explore_size TEXT NOT NULL DEFAULT '300x250';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_feed_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_post_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_explore_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_profile_key TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_profile_size TEXT NOT NULL DEFAULT '300x250';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_profile_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_messages_key TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_messages_size TEXT NOT NULL DEFAULT '300x250';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_banner_messages_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adsterra_inpage_push_url TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS wallet_unlock_hours INTEGER NOT NULL DEFAULT 24;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS wallet_min_uploads INTEGER NOT NULL DEFAULT 1;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS wallet_min_referrals INTEGER NOT NULL DEFAULT 1;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS wallet_min_efy NUMERIC(20, 8) NOT NULL DEFAULT 10;
-- Feed algorithm weights (admin adjustable, 2026-12-13). Defaults mirror the original hardcoded ranking.
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_like_weight DOUBLE PRECISION NOT NULL DEFAULT 6;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_comment_weight DOUBLE PRECISION NOT NULL DEFAULT 30;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_repost_weight DOUBLE PRECISION NOT NULL DEFAULT 35;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_share_weight DOUBLE PRECISION NOT NULL DEFAULT 40;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_save_weight DOUBLE PRECISION NOT NULL DEFAULT 45;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_view_weight DOUBLE PRECISION NOT NULL DEFAULT 25;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_freshness_hours DOUBLE PRECISION NOT NULL DEFAULT 48;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_velocity_weight DOUBLE PRECISION NOT NULL DEFAULT 0.5;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_velocity_cap DOUBLE PRECISION NOT NULL DEFAULT 100000;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_cold_boost DOUBLE PRECISION NOT NULL DEFAULT 150;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_cold_hours DOUBLE PRECISION NOT NULL DEFAULT 48;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_cold_views DOUBLE PRECISION NOT NULL DEFAULT 300;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_follow_boost DOUBLE PRECISION NOT NULL DEFAULT 2;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_taste_boost DOUBLE PRECISION NOT NULL DEFAULT 1.4;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_hashtag_boost DOUBLE PRECISION NOT NULL DEFAULT 1.15;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_seen_penalty DOUBLE PRECISION NOT NULL DEFAULT 0.3;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_random_min DOUBLE PRECISION NOT NULL DEFAULT 0.85;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_random_max DOUBLE PRECISION NOT NULL DEFAULT 1.15;
-- Content boost system (2026-12-13): admin-controlled durations, prices and spacing.
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS boost_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS boost_coin_options JSONB NOT NULL DEFAULT '[{"minutes":10,"coins":10},{"minutes":30,"coins":25},{"minutes":60,"coins":45}]';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS boost_ad_minutes INTEGER NOT NULL DEFAULT 15;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS boost_cooldown_minutes INTEGER NOT NULL DEFAULT 60;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS boost_per_feed INTEGER NOT NULL DEFAULT 2;
-- Daily per-user upload limits (admin editable, UTC day). 0 blocks uploads.
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS upload_daily_requests INTEGER NOT NULL DEFAULT 40;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS upload_daily_files INTEGER NOT NULL DEFAULT 80;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS upload_daily_mb INTEGER NOT NULL DEFAULT 500;
-- Daily EFY tip limit per user (admin editable, UTC day). 0 blocks tipping.
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS daily_tip_limit_efy NUMERIC(20, 8) NOT NULL DEFAULT 100;
-- Launch lock screen + manual deposit requests (2026-12-18).
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS coming_soon_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS deposit_enabled BOOLEAN NOT NULL DEFAULT TRUE;
-- Admin user unlock controls (2026-12-20): auto = normal rules, on = open for all members, stop = locked for members.
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS wallet_access_mode TEXT NOT NULL DEFAULT 'auto' CHECK (wallet_access_mode IN ('auto', 'on', 'stop'));
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS live_access_mode TEXT NOT NULL DEFAULT 'auto' CHECK (live_access_mode IN ('auto', 'on', 'stop'));
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS creator_verification_mode TEXT NOT NULL DEFAULT 'auto' CHECK (creator_verification_mode IN ('auto', 'on', 'stop'));
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS upload_access_mode TEXT NOT NULL DEFAULT 'auto' CHECK (upload_access_mode IN ('auto', 'on', 'stop'));

-- Pre-launch account reservations: saved on the server with an ID and an EFY-style address.
CREATE TABLE IF NOT EXISTS prelaunch_accounts (
  id          UUID PRIMARY KEY,
  username    TEXT NOT NULL,
  contact     TEXT NOT NULL,
  address     TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_prelaunch_accounts_username ON prelaunch_accounts (LOWER(username));
CREATE UNIQUE INDEX IF NOT EXISTS idx_prelaunch_accounts_contact ON prelaunch_accounts (LOWER(contact));

-- Wallet payment services (JazzCash, Easypaisa, bank, or any service an admin adds).
CREATE TABLE IF NOT EXISTS payment_services (
  id              UUID PRIMARY KEY,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'mobile_wallet' CHECK (kind IN ('mobile_wallet', 'bank', 'other')),
  account_title   TEXT NOT NULL DEFAULT '',
  account_number  TEXT NOT NULL DEFAULT '',
  instructions    TEXT NOT NULL DEFAULT '',
  enabled         BOOLEAN NOT NULL DEFAULT TRUE,
  deposit_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  withdraw_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_services_name_lower ON payment_services (LOWER(name));

CREATE TABLE IF NOT EXISTS post_boosts (
  id          UUID PRIMARY KEY,
  post_id     UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  method      TEXT NOT NULL CHECK (method IN ('coins', 'ads')),
  minutes     INTEGER NOT NULL CHECK (minutes > 0),
  coins_spent NUMERIC(20, 8) NOT NULL DEFAULT 0,
  ads_watched INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
  starts_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at     TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_post_boosts_active ON post_boosts(status, ends_at);
CREATE INDEX IF NOT EXISTS idx_post_boosts_user ON post_boosts(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_post_boosts_post ON post_boosts(post_id, status);

CREATE TABLE IF NOT EXISTS boost_ad_sessions (
  id              UUID PRIMARY KEY,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id         UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  ad_id           UUID NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'expired')),
  watched_seconds INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_boost_ad_sessions_user ON boost_ad_sessions(user_id, created_at DESC);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_id UUID;

-- Advanced chat (2026-12-18): edit/delete, reactions, in-chat EFY payment requests.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS request_amount NUMERIC(20, 8);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS request_status TEXT CHECK (request_status IN ('pending', 'paid', 'declined', 'cancelled'));
ALTER TABLE messages ADD COLUMN IF NOT EXISTS request_transfer_id UUID REFERENCES transactions(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS message_reactions (
  message_id  UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji       TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id, emoji)
);
CREATE INDEX IF NOT EXISTS idx_message_reactions_message ON message_reactions(message_id);

-- Posts support reels, photo posts and (verified-only) live drops. Legacy shorts/longs become reels.
ALTER TABLE posts DROP CONSTRAINT IF EXISTS posts_type_check;
ALTER TABLE posts ADD CONSTRAINT posts_type_check CHECK (type IN ('reel', 'short', 'long', 'live', 'post'));
ALTER TABLE posts ADD COLUMN IF NOT EXISTS media_kind TEXT NOT NULL DEFAULT 'video';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS post_images JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS hide_likes BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS hide_comments BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS hide_shares BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS copyright_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE posts SET type = 'reel', live_viewers = 0 WHERE type IN ('short', 'long');

-- Seen tracking: an official drop is removed from a member's feed after one view.
CREATE TABLE IF NOT EXISTS post_views (
  post_id    UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_post_views_user ON post_views(user_id, created_at DESC);

-- Views count unique members (POST /posts/:id/view inserts once per viewer).
-- Reconcile legacy random demo counters so every number shown is real.
UPDATE posts p
SET views = COALESCE((SELECT COUNT(*)::int FROM post_views pv WHERE pv.post_id = p.id), 0),
    live_viewers = 0
WHERE p.live_viewers <> 0
   OR p.views <> COALESCE((SELECT COUNT(*)::int FROM post_views pv WHERE pv.post_id = p.id), 0);

CREATE TABLE IF NOT EXISTS creator_applications (
  id           UUID PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  full_name    TEXT NOT NULL DEFAULT '',
  category     TEXT NOT NULL DEFAULT '',
  social_link  TEXT NOT NULL DEFAULT '',
  audience     TEXT NOT NULL DEFAULT '',
  pitch        TEXT NOT NULL DEFAULT '',
  review_note  TEXT NOT NULL DEFAULT '',
  reviewed_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_creator_apps_status ON creator_applications(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_creator_apps_user ON creator_applications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS message_pins (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  peer_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pinned_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, peer_id)
);

CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked ON user_blocks(blocked_id);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id           BIGSERIAL PRIMARY KEY,
  admin_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  action       TEXT NOT NULL,
  target_type  TEXT NOT NULL,
  target_id    TEXT,
  before       JSONB,
  after        JSONB,
  ip           TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit_logs(created_at DESC);

-- Seed mandatory reference data / settings (safe to re-run).
INSERT INTO user_levels (id, name, min_xp, reward_boost, badge_color) VALUES
  (1, 'Bronze', 0, 1.00, '#B08D57'),
  (2, 'Silver', 500, 1.05, '#CBD5E1'),
  (3, 'Gold', 2500, 1.10, '#FBBF24'),
  (4, 'Platinum', 7500, 1.20, '#A5B4FC'),
  (5, 'Diamond', 20000, 1.35, '#67E8F9')
ON CONFLICT (id) DO NOTHING;

INSERT INTO platform_settings (id, platform_fee_percent) VALUES (1, 0)
ON CONFLICT (id) DO NOTHING;

-- Activity: referrals + daily streak bonuses.
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- Human-friendly numeric account code (searchable ID).
ALTER TABLE users ADD COLUMN IF NOT EXISTS user_code INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_user_code ON users(user_code) WHERE user_code IS NOT NULL;
WITH base AS (SELECT COALESCE(MAX(user_code), 100000) AS m FROM users),
     numbered AS (
       SELECT id, (SELECT m FROM base) + ROW_NUMBER() OVER (ORDER BY created_at, id) AS code
       FROM users WHERE user_code IS NULL
     )
UPDATE users u SET user_code = n.code FROM numbered n WHERE u.id = n.id;

CREATE TABLE IF NOT EXISTS referrals (
  id            UUID PRIMARY KEY,
  referrer_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_id   UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  bonus_efy     NUMERIC(20, 8) NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at  TIMESTAMPTZ,
  CHECK (referrer_id <> referred_id)
);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS daily_bonus_claims (
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  claim_date   DATE NOT NULL,
  streak_day   INTEGER NOT NULL CHECK (streak_day > 0),
  amount       NUMERIC(20, 8) NOT NULL CHECK (amount > 0),
  claimed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, claim_date)
);

-- One rewarded ad can repair a single missed UTC day and keep the streak going.
CREATE TABLE IF NOT EXISTS streak_repairs (
  user_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repair_date          DATE NOT NULL,
  previous_streak_day  INTEGER NOT NULL CHECK (previous_streak_day > 0),
  restored_streak_day  INTEGER NOT NULL CHECK (restored_streak_day > 0),
  ad_engagement_id     UUID REFERENCES ad_engagements(id) ON DELETE SET NULL,
  repaired_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, repair_date)
);

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_status_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_status_check CHECK (status IN (
  'completed', 'pending', 'failed', 'rejected'));

CREATE TABLE IF NOT EXISTS stories (
  id          UUID PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_url   TEXT NOT NULL,
  caption     TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'removed')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL DEFAULT now() + interval '24 hours'
);
CREATE INDEX IF NOT EXISTS idx_stories_active ON stories(expires_at, status);
CREATE INDEX IF NOT EXISTS idx_stories_user ON stories(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS story_views (
  story_id    UUID NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (story_id, user_id)
);

CREATE TABLE IF NOT EXISTS story_likes (
  story_id    UUID NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (story_id, user_id)
);

CREATE TABLE IF NOT EXISTS story_reactions (
  story_id    UUID NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji       TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (story_id, user_id)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'story_reactions'::regclass AND contype = 'p'
  ) THEN
    DELETE FROM story_reactions a USING story_reactions b
      WHERE a.story_id = b.story_id AND a.user_id = b.user_id
        AND (a.created_at, a.ctid) < (b.created_at, b.ctid);
    ALTER TABLE story_reactions ADD PRIMARY KEY (story_id, user_id);
  END IF;
END $$;

-- Moderation kit: admin warnings, timed suspensions and automatic 18+ detector flags.
ALTER TABLE users ADD COLUMN IF NOT EXISTS warnings_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS suspension_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_until TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS suspend_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_warning TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_warning_at TIMESTAMPTZ;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS adult_detection_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS suspension_max_days INTEGER NOT NULL DEFAULT 7;

CREATE TABLE IF NOT EXISTS moderation_flags (
  id          UUID PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL DEFAULT 'nsfw_detected',
  score       NUMERIC(6, 4) NOT NULL DEFAULT 0,
  media_kind  TEXT NOT NULL DEFAULT '',
  file_name   TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_moderation_flags_status ON moderation_flags(status, created_at DESC);

-- Timed suspensions lift themselves once they expire.
UPDATE users SET status = 'active', suspended_until = NULL, suspend_reason = ''
WHERE status = 'suspended' AND suspended_until IS NOT NULL AND suspended_until <= now();

-- Live rooms: filters, presence, gifts and gifted challenges (2026-12-13).
ALTER TABLE posts ADD COLUMN IF NOT EXISTS live_filter TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS live_ended_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_posts_live_active ON posts(created_at DESC)
  WHERE type = 'live' AND live_ended_at IS NULL;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS live_aspect TEXT NOT NULL DEFAULT '9:16';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS live_likes INTEGER NOT NULL DEFAULT 0;

-- Live collab: verified creators invite each other as co-hosts (2026-12-13).
CREATE TABLE IF NOT EXISTS live_invites (
  id            UUID PRIMARY KEY,
  post_id       UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  host_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at  TIMESTAMPTZ,
  UNIQUE (post_id, invitee_id)
);
CREATE INDEX IF NOT EXISTS idx_live_invites_invitee ON live_invites(invitee_id, status);

CREATE TABLE IF NOT EXISTS live_cohosts (
  post_id     UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video_url   TEXT,
  joined_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_type_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_type_check CHECK (type IN (
  'welcome_bonus', 'deposit', 'withdrawal', 'p2p_send', 'p2p_receive',
  'ad_reward', 'stock_buy', 'stock_sell', 'admin_adjustment',
  'referral_bonus', 'referral_commission', 'daily_bonus', 'withdrawal_refund',
  'gift_sent', 'gift_received', 'first_gift_bonus', 'super_chat_sent', 'super_chat_received', 'boost_spend',
  'race_win', 'race_loss', 'creator_earning', 'agency_commission',
  'convert_to_diamond', 'diamond_convert_in', 'diamond_deposit', 'diamond_withdrawal',
  'diamond_withdrawal_refund', 'diamond_gift_sent', 'diamond_gift_received', 'diamond_admin_adjustment'));

CREATE TABLE IF NOT EXISTS live_messages (
  id          UUID PRIMARY KEY,
  post_id     UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'chat' CHECK (kind IN ('chat', 'super')),
  amount_efy  NUMERIC(20, 8) NOT NULL DEFAULT 0 CHECK (amount_efy >= 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_live_messages_post ON live_messages(post_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gifts (
  id          UUID PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  emoji       TEXT NOT NULL,
  price_efy   NUMERIC(20, 8) NOT NULL CHECK (price_efy > 0),
  tier        TEXT NOT NULL DEFAULT 'common' CHECK (tier IN ('common', 'rare', 'epic', 'legendary')),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  active      BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT INTO gifts (id, code, name, emoji, price_efy, tier, sort_order) VALUES
  ('a1000000-0000-4000-8000-000000000001', 'rose', 'Rose', '🌹', 1, 'common', 1),
  ('a1000000-0000-4000-8000-000000000002', 'heart', 'Heart', '💖', 5, 'common', 2),
  ('a1000000-0000-4000-8000-000000000003', 'icecream', 'Ice Cream', '🍦', 10, 'common', 3),
  ('a1000000-0000-4000-8000-000000000004', 'guitar', 'Guitar', '🎸', 20, 'rare', 4),
  ('a1000000-0000-4000-8000-000000000005', 'diamond', 'Diamond', '💎', 50, 'rare', 5),
  ('a1000000-0000-4000-8000-000000000006', 'rocket', 'Rocket', '🚀', 100, 'epic', 6),
  ('a1000000-0000-4000-8000-000000000007', 'crown', 'Crown', '👑', 500, 'legendary', 7)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS live_gifts (
  id          UUID PRIMARY KEY,
  post_id     UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  sender_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gift_id     UUID NOT NULL REFERENCES gifts(id),
  gift_code   TEXT NOT NULL,
  gift_name   TEXT NOT NULL,
  emoji       TEXT NOT NULL,
  quantity    INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  price_efy   NUMERIC(20, 8) NOT NULL,
  host_efy    NUMERIC(20, 8) NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_live_gifts_post ON live_gifts(post_id, created_at DESC);

CREATE TABLE IF NOT EXISTS live_challenges (
  id                UUID PRIMARY KEY,
  post_id           UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  title             TEXT NOT NULL,
  goal_efy          NUMERIC(20, 8) NOT NULL CHECK (goal_efy > 0),
  duration_minutes  INTEGER NOT NULL DEFAULT 5 CHECK (duration_minutes > 0),
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'ended')),
  created_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  started_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at           TIMESTAMPTZ NOT NULL,
  completed_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_live_challenges_post ON live_challenges(post_id, started_at DESC);

CREATE TABLE IF NOT EXISTS live_presence (
  post_id    UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_live_presence_seen ON live_presence(post_id, last_seen);

CREATE TABLE IF NOT EXISTS live_races (
  id                UUID PRIMARY KEY,
  post_id           UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  host_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opponent_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'completed', 'cancelled')),
  duration_seconds  INTEGER NOT NULL DEFAULT 180 CHECK (duration_seconds BETWEEN 20 AND 3600),
  created_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at        TIMESTAMPTZ,
  ends_at           TIMESTAMPTZ,
  settled_at        TIMESTAMPTZ,
  winner_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  loser_id          UUID REFERENCES users(id) ON DELETE SET NULL,
  loser_total_efy   NUMERIC(20, 8) NOT NULL DEFAULT 0,
  winner_total_efy  NUMERIC(20, 8) NOT NULL DEFAULT 0,
  transfer_efy      NUMERIC(20, 8) NOT NULL DEFAULT 0,
  result            TEXT CHECK (result IN ('host', 'opponent', 'tie'))
);
CREATE INDEX IF NOT EXISTS idx_live_races_post ON live_races(post_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_races_status ON live_races(status, ends_at);
ALTER TABLE live_gifts ADD COLUMN IF NOT EXISTS race_id UUID REFERENCES live_races(id) ON DELETE SET NULL;
ALTER TABLE live_gifts ADD COLUMN IF NOT EXISTS race_side TEXT;
CREATE INDEX IF NOT EXISTS idx_live_gifts_race ON live_gifts(race_id, race_side);

-- Sentinel fleet: synthetic monitors with assigned roles (app QA, live 18+ guard, algorithm audit)
ALTER TABLE users ADD COLUMN IF NOT EXISTS sentinel_role TEXT;
CREATE INDEX IF NOT EXISTS idx_users_sentinel_role ON users(sentinel_role) WHERE sentinel_role IS NOT NULL;

CREATE TABLE IF NOT EXISTS system_alerts (
  id             UUID PRIMARY KEY,
  category       TEXT NOT NULL CHECK (category IN ('error', 'glitch', 'live_security', 'algorithm')),
  severity       TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'critical')),
  title          TEXT NOT NULL,
  detail         TEXT NOT NULL DEFAULT '',
  fingerprint    TEXT NOT NULL DEFAULT '',
  source_role    TEXT NOT NULL DEFAULT '',
  reported_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id   TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_system_alerts_created ON system_alerts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_alerts_status ON system_alerts(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_alerts_fingerprint ON system_alerts(fingerprint, created_at DESC);

-- Session security: bump to revoke all existing tokens for a user (logout / password reset)
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;

-- Admin two-factor (email OTP step-up before the control room opens)
CREATE TABLE IF NOT EXISTS admin_otps (
  id          UUID PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash   TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  consumed_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_otps_user ON admin_otps(user_id, created_at DESC);

-- Admin audit log is append-only: updates and deletes are blocked at DB level.
CREATE OR REPLACE FUNCTION prevent_admin_audit_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_logs is append-only';
END;
$$;
DROP TRIGGER IF EXISTS trg_admin_audit_immutable ON admin_audit_logs;
CREATE TRIGGER trg_admin_audit_immutable
  BEFORE UPDATE OR DELETE ON admin_audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_admin_audit_mutation();

-- Hashtag chain: immutable hash-linked ledger of every hashtag use (blockchain-style).
-- Each new post that carries a tag appends one block storing the previous block's hash.
CREATE TABLE IF NOT EXISTS hashtag_chain (
  id          BIGSERIAL PRIMARY KEY,
  hashtag_id  INTEGER NOT NULL REFERENCES hashtags(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  post_id     UUID NOT NULL,
  user_id     UUID,
  tag         TEXT NOT NULL DEFAULT '',
  prev_hash   TEXT NOT NULL,
  hash        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (hashtag_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_hashtag_chain_post ON hashtag_chain(post_id);
CREATE INDEX IF NOT EXISTS idx_hashtag_chain_user ON hashtag_chain(user_id);

-- Complete-watch learning: full views of hashtag posts boost that tag in the viewer's For You feed.
CREATE TABLE IF NOT EXISTS post_completions (
  post_id    UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS hashtag_affinity (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hashtag_id INTEGER NOT NULL REFERENCES hashtags(id) ON DELETE CASCADE,
  score      DOUBLE PRECISION NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, hashtag_id)
);

-- Seed the three starter payment services only on a fresh setup (no admin has touched services yet).
INSERT INTO payment_services (id, name, kind, account_title, account_number, instructions, sort_order)
SELECT gen_random_uuid(), v.name, v.kind, '', '', v.instructions, v.sort_order
FROM (VALUES
  ('JazzCash', 'mobile_wallet', 'Send the amount to the JazzCash number shown here, then submit your sender number and transaction ID.', 1),
  ('Easypaisa', 'mobile_wallet', 'Send the amount to the Easypaisa number shown here, then submit your sender number and transaction ID.', 2),
  ('Bank transfer', 'bank', 'Transfer the amount to the bank account shown here, then submit your sender account and transaction reference.', 3)
) AS v(name, kind, instructions, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM payment_services)
  AND NOT EXISTS (SELECT 1 FROM admin_audit_logs WHERE action LIKE 'payment_service.%');

-- Group chats + voice/video call history (2026-12-18)
CREATE TABLE IF NOT EXISTS chat_groups (
  id          UUID PRIMARY KEY,
  name        TEXT NOT NULL,
  owner_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS chat_group_members (
  group_id      UUID NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role          TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  last_read_at  TIMESTAMPTZ,
  joined_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_group_members_user ON chat_group_members(user_id);
CREATE TABLE IF NOT EXISTS chat_group_messages (
  id          UUID PRIMARY KEY,
  group_id    UUID NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
  sender_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  edited_at   TIMESTAMPTZ,
  deleted_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_chat_group_messages_group_created ON chat_group_messages(group_id, created_at DESC);

CREATE TABLE IF NOT EXISTS calls (
  id                UUID PRIMARY KEY,
  caller_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  callee_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL CHECK (kind IN ('voice', 'video')),
  status            TEXT NOT NULL DEFAULT 'ringing'
                    CHECK (status IN ('ringing', 'accepted', 'ended', 'declined', 'missed', 'cancelled')),
  message_id        UUID,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  answered_at       TIMESTAMPTZ,
  ended_at          TIMESTAMPTZ,
  duration_seconds  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_calls_participants ON calls(caller_id, callee_id, created_at DESC);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS call_id UUID;

-- ============================================================================
-- Admission-style signup OTP, 10-level requirement ladder & daily streak tasks (2026-12-19)
-- ============================================================================

-- Phone/number OTP is off for now: new accounts can be created without a mobile number.
ALTER TABLE users ALTER COLUMN mobile DROP NOT NULL;

-- Gmail OTP is verified BEFORE the account is created (pending registration).
CREATE TABLE IF NOT EXISTS pending_registrations (
  id             UUID PRIMARY KEY,
  email          TEXT NOT NULL,
  username       TEXT NOT NULL,
  display_name   TEXT NOT NULL DEFAULT '',
  code_hash      TEXT NOT NULL,
  attempts       INTEGER NOT NULL DEFAULT 0,
  expires_at     TIMESTAMPTZ NOT NULL,
  verified_at    TIMESTAMPTZ,
  consumed_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pending_registrations_email
  ON pending_registrations (LOWER(email), created_at DESC);

-- Daily streak tasks: like a reel, comment, follow — one credit per UTC day per task.
CREATE TABLE IF NOT EXISTS daily_task_completions (
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_date   DATE NOT NULL DEFAULT CURRENT_DATE,
  task        TEXT NOT NULL CHECK (task IN ('like', 'comment', 'follow')),
  ref_id      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, task_date, task)
);

-- Admin controls for the daily streak tasks (Engine controls).
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS streak_task_like BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS streak_task_comment BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS streak_task_follow BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS streak_ad_required BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS streak_task_like_xp INTEGER NOT NULL DEFAULT 5;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS streak_task_comment_xp INTEGER NOT NULL DEFAULT 10;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS streak_task_follow_xp INTEGER NOT NULL DEFAULT 5;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS streak_claim_xp INTEGER NOT NULL DEFAULT 25;

-- 10-level ladder: every level upgrades only when ALL requirements are met.
ALTER TABLE user_levels ADD COLUMN IF NOT EXISTS level_number INTEGER;
ALTER TABLE user_levels ADD COLUMN IF NOT EXISTS req_uploads INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_levels ADD COLUMN IF NOT EXISTS req_referrals INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_levels ADD COLUMN IF NOT EXISTS req_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_levels ADD COLUMN IF NOT EXISTS req_streak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_levels ADD COLUMN IF NOT EXISTS req_initialized BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE user_levels SET level_number = id WHERE level_number IS NULL;

-- One-time default requirements (never overwrites admin edits: guarded by req_initialized).
UPDATE user_levels SET req_uploads = 1, req_referrals = 0, req_days = 0, req_streak = 0, referral_bonus = 1500, req_initialized = TRUE WHERE id = 1 AND req_initialized = FALSE;
UPDATE user_levels SET req_uploads = 2, req_referrals = 0, req_days = 1, req_streak = 1, referral_bonus = 2000, req_initialized = TRUE WHERE id = 2 AND req_initialized = FALSE;
UPDATE user_levels SET req_uploads = 5, req_referrals = 1, req_days = 3, req_streak = 2, referral_bonus = 2500, req_initialized = TRUE WHERE id = 3 AND req_initialized = FALSE;
UPDATE user_levels SET req_uploads = 10, req_referrals = 2, req_days = 7, req_streak = 3, referral_bonus = 3500, req_initialized = TRUE WHERE id = 4 AND req_initialized = FALSE;
UPDATE user_levels SET req_uploads = 15, req_referrals = 4, req_days = 14, req_streak = 5, referral_bonus = 5000, req_initialized = TRUE WHERE id = 5 AND req_initialized = FALSE;

INSERT INTO user_levels (id, name, min_xp, reward_boost, badge_color, level_number, req_uploads, req_referrals, req_days, req_streak, req_initialized, referral_bonus) VALUES
  (6,  'Emerald',  40000,  1.50, '#10B981', 6,  22,  6, 21,  7, TRUE, 7500),
  (7,  'Sapphire', 70000,  1.65, '#3B82F6', 7,  30,  9, 30, 10, TRUE, 10000),
  (8,  'Ruby',     110000, 1.80, '#EF4444', 8,  40, 12, 45, 14, TRUE, 15000),
  (9,  'Amethyst', 160000, 2.00, '#A855F7', 9,  55, 16, 60, 21, TRUE, 20000),
  (10, 'Legend',   250000, 2.25, '#FFB020', 10, 75, 20, 90, 30, TRUE, 25000)
ON CONFLICT (id) DO NOTHING;

SELECT setval(pg_get_serial_sequence('user_levels', 'id'), GREATEST((SELECT COALESCE(MAX(id), 1) FROM user_levels), 10));

-- Starter "New" level (level_number 0): fresh accounts start here with zero requirements
-- and only the sign-up bonus. Bronze requires the first upload.
INSERT INTO user_levels (name, min_xp, reward_boost, badge_color, daily_ad_limit, referral_bonus, level_number, req_uploads, req_referrals, req_days, req_streak, req_initialized)
VALUES ('New', 0, 1.00, '#9A8D7C', NULL, 1000, 0, 0, 0, 0, 0, TRUE)
ON CONFLICT (name) DO NOTHING;


-- ============================================================================
-- Ads controls: flexible ad/reel gap, global ad timer, local ad slots (2026-12-19)
-- ============================================================================

-- Ad/reel gap: admin can set 1-50 reels between ads (was only 1, 2, 3, 5).
ALTER TABLE platform_settings DROP CONSTRAINT IF EXISTS platform_settings_ad_interval_check;
ALTER TABLE platform_settings ADD CONSTRAINT platform_settings_ad_interval_check CHECK (ad_interval BETWEEN 1 AND 50);
ALTER TABLE user_settings DROP CONSTRAINT IF EXISTS user_settings_ad_pacing_check;
ALTER TABLE user_settings ADD CONSTRAINT user_settings_ad_pacing_check CHECK (ad_pacing BETWEEN 1 AND 50);

-- Global timer (seconds) for every timer/rewarded ad (Watch & Earn, Reels timer ad, Streak reward, Boost ad).
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS ad_timer_seconds INTEGER NOT NULL DEFAULT 15;

-- Local ad placements: where each admin-created ad is allowed to show.
ALTER TABLE ads ADD COLUMN IF NOT EXISTS slot_feed BOOLEAN;
ALTER TABLE ads ADD COLUMN IF NOT EXISTS slot_reels BOOLEAN;
ALTER TABLE ads ADD COLUMN IF NOT EXISTS slot_watch BOOLEAN;
ALTER TABLE ads ADD COLUMN IF NOT EXISTS slot_boost BOOLEAN;
UPDATE ads SET
  slot_feed  = COALESCE(slot_feed,  placement IN ('feed', 'both')),
  slot_reels = COALESCE(slot_reels, placement IN ('watch', 'both')),
  slot_watch = COALESCE(slot_watch, placement IN ('watch', 'both')),
  slot_boost = COALESCE(slot_boost, placement IN ('watch', 'both'))
WHERE slot_feed IS NULL OR slot_reels IS NULL OR slot_watch IS NULL OR slot_boost IS NULL;
ALTER TABLE ads ALTER COLUMN slot_feed  SET DEFAULT TRUE;
ALTER TABLE ads ALTER COLUMN slot_reels SET DEFAULT TRUE;
ALTER TABLE ads ALTER COLUMN slot_watch SET DEFAULT TRUE;
ALTER TABLE ads ALTER COLUMN slot_boost SET DEFAULT FALSE;
ALTER TABLE ads ALTER COLUMN slot_feed  SET NOT NULL;
ALTER TABLE ads ALTER COLUMN slot_reels SET NOT NULL;
ALTER TABLE ads ALTER COLUMN slot_watch SET NOT NULL;
ALTER TABLE ads ALTER COLUMN slot_boost SET NOT NULL;

-- Ads on/off toggles + upload rules (2026-12-19)
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS timer_ads_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS upload_photos_per_post INTEGER NOT NULL DEFAULT 15;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS upload_max_posts INTEGER NOT NULL DEFAULT 2;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS upload_max_reels INTEGER NOT NULL DEFAULT 2;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS daily_upload_limit INTEGER NOT NULL DEFAULT 2;

-- Email unsubscribe list for marketing-email compliance (2026-12-20)
CREATE TABLE IF NOT EXISTS email_unsubscribes (
  email      TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Coin economy + creator view earnings (2026-12-20)
-- Scale: 10,000 EFY = $1 (efy_usd_rate 0.0001). Signup/referral/streak rewards are admin editable.
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS welcome_bonus_efy NUMERIC(20,8) NOT NULL DEFAULT 2500;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS referral_new_user_bonus_efy NUMERIC(20,8) NOT NULL DEFAULT 1000;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS daily_bonus_ladder JSONB NOT NULL DEFAULT '[100,150,200,250,300,400,500]'::jsonb;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS creator_earnings_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS creator_cpm_efy NUMERIC(20,8) NOT NULL DEFAULT 1000;

-- Separate ad toggles: ad gap switch + circle coin timer ad (2026-12-20)
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS ad_gap_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS circle_ad_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS circle_ad_cooldown_minutes INTEGER NOT NULL DEFAULT 5;

-- FCM device tokens for Android app push notifications (2026-12-20)
CREATE TABLE IF NOT EXISTS push_tokens (
  id           UUID PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token        TEXT NOT NULL UNIQUE,
  platform     TEXT NOT NULL DEFAULT 'android',
  app_version  TEXT,
  device_name  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens(user_id);


-- Live lens filters API (2026-12-20)
CREATE TABLE IF NOT EXISTS live_lenses (
  id          UUID PRIMARY KEY,
  key         TEXT NOT NULL UNIQUE,
  label       TEXT NOT NULL,
  emoji       TEXT NOT NULL DEFAULT '🎨',
  description TEXT NOT NULL DEFAULT '',
  css_filter  TEXT NOT NULL DEFAULT 'none',
  overlays    JSONB NOT NULL DEFAULT '{}'::jsonb,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_live_lenses_active ON live_lenses(active, sort_order);
INSERT INTO live_lenses (id, key, label, emoji, description, css_filter, overlays, sort_order) VALUES
  ('11111111-1111-4111-8111-111111111101', 'warm', 'Warm', '☀️', 'Soft golden warmth', 'sepia(0.35) saturate(1.25) hue-rotate(-12deg) brightness(1.05)', '{"vignette":0.12}', 10),
  ('11111111-1111-4111-8111-111111111102', 'cool', 'Cool', '❄️', 'Fresh blue tone', 'saturate(1.1) hue-rotate(14deg) brightness(1.03)', '{}', 20),
  ('11111111-1111-4111-8111-111111111103', 'vivid', 'Vivid', '🌈', 'Punchy colors', 'saturate(1.6) contrast(1.1)', '{}', 30),
  ('11111111-1111-4111-8111-111111111104', 'mono', 'Mono', '🎞️', 'Classic black & white', 'grayscale(1) contrast(1.08)', '{"grain":0.18}', 40),
  ('11111111-1111-4111-8111-111111111105', 'dream', 'Dream', '☁️', 'Soft glowing look', 'saturate(1.3) brightness(1.1) contrast(0.9)', '{"vignette":0.1,"glow":{"color":"#ffd8ef","alpha":0.22}}', 50),
  ('11111111-1111-4111-8111-111111111106', 'vintage', 'Vintage', '📷', 'Retro film grade', 'sepia(0.55) contrast(1.06) brightness(0.96)', '{"vignette":0.35,"grain":0.22}', 60),
  ('11111111-1111-4111-8111-111111111107', 'golden', 'Golden Hour', '🌅', 'Sunset glow with sparkles', 'sepia(0.22) saturate(1.3) contrast(1.05) brightness(1.06) hue-rotate(-8deg)', '{"vignette":0.3,"gradient":{"colors":["#ffb347","#ff7e5f"],"angle":160,"alpha":0.4,"mode":"screen"},"stickers":[{"emoji":"✨","x":0.14,"y":0.14,"size":0.085},{"emoji":"✨","x":0.86,"y":0.2,"size":0.06}]}', 70),
  ('11111111-1111-4111-8111-111111111108', 'neon', 'Neon Night', '⚡', 'Cyber glow in cyan & pink', 'saturate(1.5) contrast(1.14) hue-rotate(10deg) brightness(1.02)', '{"vignette":0.45,"gradient":{"colors":["#22d3ee","#e879f9"],"angle":135,"alpha":0.36,"mode":"screen"},"frame":{"color":"#67e8f9","alpha":0.85,"width":0.012,"inset":0.022,"radius":0.055},"stickers":[{"emoji":"⚡","x":0.84,"y":0.12,"size":0.07}]}', 80),
  ('11111111-1111-4111-8111-111111111109', 'film', 'Film 35mm', '🎬', 'Grainy cinema contrast', 'contrast(1.14) saturate(1.08) sepia(0.12) brightness(0.97)', '{"vignette":0.45,"grain":0.32,"scanlines":0.08}', 90),
  ('11111111-1111-4111-8111-111111111110', 'soft', 'Soft Glow', '🫧', 'Airy bright portrait light', 'brightness(1.09) contrast(0.94) saturate(1.15)', '{"vignette":0.1,"glow":{"color":"#fff1f5","alpha":0.32},"stickers":[{"emoji":"✨","x":0.12,"y":0.1,"size":0.06}]}', 100),
  ('11111111-1111-4111-8111-111111111111', 'bloom', 'Rose Bloom', '🌸', 'Pink petals and rosy tint', 'saturate(1.3) brightness(1.08) hue-rotate(-10deg) contrast(0.98)', '{"vignette":0.2,"gradient":{"colors":["#ff9ecb","#ffd1e8"],"angle":150,"alpha":0.32,"mode":"screen"},"stickers":[{"emoji":"🌸","x":0.13,"y":0.13,"size":0.075},{"emoji":"🌸","x":0.87,"y":0.86,"size":0.06}]}', 110),
  ('11111111-1111-4111-8111-111111111112', 'vhs', 'VHS', '📼', 'Retro tape scanlines', 'saturate(1.55) contrast(1.05) hue-rotate(-6deg)', '{"vignette":0.3,"grain":0.3,"scanlines":0.22,"gradient":{"colors":["#7dd3fc","#f0abfc"],"angle":90,"alpha":0.14,"mode":"screen"}}', 120),
  ('11111111-1111-4111-8111-111111111113', 'cinematic', 'Cinematic', '🎥', 'Teal & orange movie grade', 'contrast(1.18) saturate(0.94) brightness(0.96) hue-rotate(8deg)', '{"vignette":0.5,"gradient":{"colors":["#f59e0b","#0ea5e9"],"angle":120,"alpha":0.2,"mode":"soft-light"},"grain":0.12}', 130)
ON CONFLICT (key) DO NOTHING;

-- Manual level unlock via rewarded ad + per-level progress reset (2026-12-22)
ALTER TABLE users ADD COLUMN IF NOT EXISTS level_baseline_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS level_unlocks (
  id            UUID PRIMARY KEY,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  engagement_id UUID REFERENCES ad_engagements(id) ON DELETE SET NULL,
  from_level_id INTEGER,
  to_level_id   INTEGER NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_level_unlocks_user ON level_unlocks(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_level_unlocks_engagement ON level_unlocks(engagement_id) WHERE engagement_id IS NOT NULL;


-- Signup age (18+) + terms acceptance (2026-12-22)
ALTER TABLE users ADD COLUMN IF NOT EXISTS age INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;


-- Live Agency program (2026-12-22): hosts join agencies, owners earn a commission from host live income.
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS agency_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS agency_max_commission_percent NUMERIC(5, 2) NOT NULL DEFAULT 20;

CREATE TABLE IF NOT EXISTS agencies (
  id               UUID PRIMARY KEY,
  owner_id         UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  commission_rate  NUMERIC(5, 2) NOT NULL DEFAULT 10 CHECK (commission_rate >= 0 AND commission_rate <= 50),
  join_policy      TEXT NOT NULL DEFAULT 'approval' CHECK (join_policy IN ('open', 'approval')),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_agencies_status ON agencies(status, created_at DESC);

CREATE TABLE IF NOT EXISTS agency_members (
  id          UUID PRIMARY KEY,
  agency_id   UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'invited', 'active')),
  invited_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  joined_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_agency_members_agency ON agency_members(agency_id, status);

CREATE TABLE IF NOT EXISTS agency_commissions (
  id            UUID PRIMARY KEY,
  agency_id     UUID REFERENCES agencies(id) ON DELETE SET NULL,
  owner_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_type   TEXT NOT NULL CHECK (source_type IN ('live_gift', 'super_chat')),
  source_id     TEXT,
  post_id       UUID REFERENCES posts(id) ON DELETE SET NULL,
  host_efy      NUMERIC(20, 8) NOT NULL,
  rate_percent  NUMERIC(5, 2) NOT NULL,
  amount        NUMERIC(20, 8) NOT NULL CHECK (amount > 0),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_agency_commissions_agency ON agency_commissions(agency_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agency_commissions_owner ON agency_commissions(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agency_commissions_host ON agency_commissions(host_id, created_at DESC);

ALTER TABLE live_gifts ADD COLUMN IF NOT EXISTS agency_commission NUMERIC(20, 8) NOT NULL DEFAULT 0;

-- AdMob rewarded video (Android app). Network ads live in `ads` with network='admob'
-- so the existing engagement / reward / quota / referral engine applies unchanged.
ALTER TABLE ads ADD COLUMN IF NOT EXISTS network TEXT;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS admob_rewarded_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS admob_rewarded_unit_id TEXT NOT NULL DEFAULT 'ca-app-pub-1865265343259925/4413917831';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS admob_test_mode BOOLEAN NOT NULL DEFAULT TRUE;

INSERT INTO ads
  (id, advertiser, title, description, video_url, phase, placement,
   slot_feed, slot_reels, slot_watch, slot_boost, reward_efy,
   daily_quota_per_user, avg_timer_seconds, budget_cap, status, network)
VALUES
  ('7a3f9b2c-1d4e-4a6b-9c8d-0e1f2a3b4c5d', 'AdMob', 'AdMob Rewarded (APK)',
   'Google AdMob rewarded video played inside the Earnify Android app.',
   '', 2, 'watch', FALSE, TRUE, TRUE, FALSE, 100,
   1000, 15, 100000000000, 'active', 'admob')
ON CONFLICT (id) DO NOTHING;

-- Fake-gate anti-abuse settings, Gmail alias canonicalization and display-ad view/click dedupe.
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS fake_gate_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS ad_grace_seconds INTEGER NOT NULL DEFAULT 2;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS admob_min_watch_seconds INTEGER NOT NULL DEFAULT 5;

ALTER TABLE users ADD COLUMN IF NOT EXISTS email_key TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_ip TEXT;
ALTER TABLE pending_registrations ADD COLUMN IF NOT EXISTS email_key TEXT;
ALTER TABLE pending_registrations ADD COLUMN IF NOT EXISTS signup_ip TEXT;

UPDATE users
SET email_key = CASE
  WHEN lower(email) LIKE '%@gmail.com' OR lower(email) LIKE '%@googlemail.com'
    THEN replace(split_part(split_part(lower(email), '@', 1), '+', 1), '.', '') || '@gmail.com'
  ELSE lower(email)
END
WHERE email_key IS NULL AND email IS NOT NULL;

UPDATE pending_registrations
SET email_key = CASE
  WHEN lower(email) LIKE '%@gmail.com' OR lower(email) LIKE '%@googlemail.com'
    THEN replace(split_part(split_part(lower(email), '@', 1), '+', 1), '.', '') || '@gmail.com'
  ELSE lower(email)
END
WHERE email_key IS NULL AND email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_email_key ON users(email_key);

CREATE TABLE IF NOT EXISTS ad_display_views (
  ad_id      UUID NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  view_date  DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (ad_id, user_id, view_date)
);

CREATE TABLE IF NOT EXISTS ad_display_clicks (
  ad_id      UUID NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  click_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (ad_id, user_id, click_date)
);

CREATE INDEX IF NOT EXISTS idx_ad_engagements_completed_at ON ad_engagements(user_id, completed_at DESC) WHERE status = 'completed';

ALTER TABLE stories ADD COLUMN IF NOT EXISTS media_kind TEXT NOT NULL DEFAULT 'image';

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_vip BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS algo_vip_boost DOUBLE PRECISION NOT NULL DEFAULT 4;

ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS live_camera_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS live_mic_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE gifts ADD COLUMN IF NOT EXISTS animation TEXT NOT NULL DEFAULT 'sparkle';
ALTER TABLE live_lenses ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS live_wallpapers (
  id UUID PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '🖼️',
  image_url TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_live_wallpapers_active ON live_wallpapers(active, sort_order);
INSERT INTO live_wallpapers (id, key, label, emoji, sort_order) VALUES
  ('11111111-1111-4111-8111-111111111101', 'midnight', 'Midnight', '🌌', 10),
  ('11111111-1111-4111-8111-111111111102', 'sunset', 'Sunset', '🌅', 20),
  ('11111111-1111-4111-8111-111111111103', 'ocean', 'Ocean', '🌊', 30),
  ('11111111-1111-4111-8111-111111111104', 'aurora', 'Aurora', '🌠', 40),
  ('11111111-1111-4111-8111-111111111105', 'rose', 'Rose', '🌹', 50),
  ('11111111-1111-4111-8111-111111111106', 'forest', 'Forest', '🌲', 60),
  ('11111111-1111-4111-8111-111111111107', 'gold', 'Gold', '✨', 70),
  ('11111111-1111-4111-8111-111111111108', 'neon', 'Neon', '💜', 80)
ON CONFLICT (key) DO NOTHING;

-- Diamond EFY second currency: golden EFY converts one-way to diamonds; diamonds support
-- recharge packages, manual deposits/withdrawals and creator gifting.
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS balance_diamond NUMERIC(20, 8) NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'efy';
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_type_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_type_check CHECK (type IN (
  'welcome_bonus', 'deposit', 'withdrawal', 'p2p_send', 'p2p_receive',
  'ad_reward', 'stock_buy', 'stock_sell', 'admin_adjustment',
  'referral_bonus', 'referral_commission', 'daily_bonus', 'withdrawal_refund',
  'gift_sent', 'gift_received', 'first_gift_bonus', 'super_chat_sent', 'super_chat_received', 'boost_spend',
  'race_win', 'race_loss', 'creator_earning', 'agency_commission',
  'convert_to_diamond', 'diamond_convert_in', 'diamond_deposit', 'diamond_withdrawal',
  'diamond_withdrawal_refund', 'diamond_gift_sent', 'diamond_gift_received', 'diamond_admin_adjustment'));

ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_gifting_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_convert_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_convert_rate NUMERIC(20, 8) NOT NULL DEFAULT 100;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_convert_fee_percent NUMERIC(5, 2) NOT NULL DEFAULT 2;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_convert_min_efy NUMERIC(20, 8) NOT NULL DEFAULT 100;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_convert_max_efy NUMERIC(20, 8) NOT NULL DEFAULT 100000;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_deposit_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_withdrawal_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_withdrawal_min NUMERIC(20, 8) NOT NULL DEFAULT 10;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_withdrawal_fee_percent NUMERIC(5, 2) NOT NULL DEFAULT 2;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_price_pkr NUMERIC(20, 8) NOT NULL DEFAULT 2.5;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS diamond_price_usd NUMERIC(20, 8) NOT NULL DEFAULT 0.02;

CREATE TABLE IF NOT EXISTS diamond_packages (
  id             UUID PRIMARY KEY,
  name           TEXT NOT NULL,
  diamonds       NUMERIC(20, 8) NOT NULL CHECK (diamonds > 0),
  bonus_diamonds NUMERIC(20, 8) NOT NULL DEFAULT 0 CHECK (bonus_diamonds >= 0),
  price_pkr      NUMERIC(20, 2) NOT NULL CHECK (price_pkr > 0),
  price_usd      NUMERIC(20, 2) NOT NULL CHECK (price_usd > 0),
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_diamond_packages_active ON diamond_packages(active, sort_order);

INSERT INTO diamond_packages (id, name, diamonds, bonus_diamonds, price_pkr, price_usd, sort_order) VALUES
  ('d2000000-0000-4000-8000-000000000001', 'Starter', 100, 0, 250, 1.99, 10),
  ('d2000000-0000-4000-8000-000000000002', 'Popular', 500, 25, 1000, 5.99, 20),
  ('d2000000-0000-4000-8000-000000000003', 'Pro', 1200, 100, 2200, 12.99, 30),
  ('d2000000-0000-4000-8000-000000000004', 'Elite', 3000, 400, 5000, 29.99, 40)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE gifts ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'efy';
ALTER TABLE live_gifts ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'efy';
