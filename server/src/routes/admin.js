import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query, withTx } from '../db.js';
import { clearAuthCache, requireAuth, requireVerified } from '../middleware/auth.js';
import { requireAdmin, requireAdmin2fa, requirePermission, hasPermission, ROLE_LABELS } from '../middleware/rbac.js';
import { upload } from '../middleware/upload.js';
import {
  creditWallet,
  debitWallet,
  formatTx,
  getPlatformSettings,
  parseAdsterraBanner,
  parseDailyBonusLadder,
  platformPublic,
  walletUnlockStatus,
} from '../services/economy.js';
import { getUserLevelStats, loadLevels, summarizeLevel } from '../services/levels.js';
import { alertToView, ALERT_CATEGORIES, ALERT_SEVERITIES } from '../services/alerts.js';
import { getSentinelState, SENTINEL_ROLES } from '../services/sentinel.js';
import { queuePush } from '../services/push.js';
import {
  ApiError,
  dec,
  emailKey,
  generateWalletAddress,
  h,
  isValidUsername,
  money,
  normalizeUsername,
  roundMoney,
  uuid,
} from '../utils.js';

const router = Router();
router.use(requireAuth, requireVerified, requireAdmin);

router.use(requireAdmin2fa);

const parseMoneyText = (raw, { min = '0.01', max = '1000000', label = 'amount' } = {}) => {
  const text = String(raw ?? '').trim();
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(text)) {
    throw new ApiError(400, 'INVALID_AMOUNT', `Enter a valid ${label} (max 8 decimals).`);
  }
  const value = roundMoney(text);
  if (value.lt(min) || value.gt(max)) {
    throw new ApiError(400, 'INVALID_AMOUNT', `${label} must be between ${min} and ${max}.`);
  }
  return value;
};

async function audit(client, req, action, targetType, targetId, before, after) {
  await client.query(
    `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, before, after, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      req.user.id,
      action,
      targetType,
      targetId ? String(targetId) : null,
      before ? JSON.stringify(before) : null,
      after ? JSON.stringify(after) : null,
      req.ip || null,
    ],
  );
}

const ADSTERRA_BANNER_SIZES = ['300x250', '320x50', '728x90', '160x600', '468x60'];

function extractAdPushUrl(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return '';
  const srcMatch = raw.match(/src\s*=\s*["']([^"']+)["']/i);
  const url = (srcMatch ? srcMatch[1] : raw).trim();
  if (!/^(https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}\/[A-Za-z0-9/_\-.]+(\?[A-Za-z0-9_=&%.-]*)?$/i.test(url)) return null;
  return url.replace(/^http:\/\//i, 'https://');
}

const SETTING_FIELDS = {
  phase1Enabled: { column: 'phase1_enabled', perm: 'settings:phase', kind: 'bool' },
  phase2Enabled: { column: 'phase2_enabled', perm: 'settings:phase', kind: 'bool' },
  continuousAdsEnabled: { column: 'continuous_ads_enabled', perm: 'settings:continuous', kind: 'bool' },
  reelsAdsEnabled: { column: 'reels_ads_enabled', perm: 'settings:ads', kind: 'bool' },
  adGapEnabled: { column: 'ad_gap_enabled', perm: 'settings:ads', kind: 'bool' },
  circleAdEnabled: { column: 'circle_ad_enabled', perm: 'settings:ads', kind: 'bool' },
  circleAdCooldownMinutes: { column: 'circle_ad_cooldown_minutes', perm: 'settings:ads', kind: 'circleMinutes' },
  timerAdsEnabled: { column: 'timer_ads_enabled', perm: 'settings:ads', kind: 'bool' },
  networkAdsEnabled: { column: 'network_ads_enabled', perm: 'settings:ads', kind: 'bool' },
  adsenseClient: { column: 'adsense_client', perm: 'settings:ads', kind: 'adsclient' },
  adsenseSlotFeed: { column: 'adsense_slot_feed', perm: 'settings:ads', kind: 'adslot' },
  adsenseSlotPost: { column: 'adsense_slot_post', perm: 'settings:ads', kind: 'adslot' },
  adsenseSlotExplore: { column: 'adsense_slot_explore', perm: 'settings:ads', kind: 'adslot' },
  adsenseSlotProfile: { column: 'adsense_slot_profile', perm: 'settings:ads', kind: 'adslot' },
  adsenseSlotMessages: { column: 'adsense_slot_messages', perm: 'settings:ads', kind: 'adslot' },
  adsProvider: { column: 'ads_provider', perm: 'settings:ads', kind: 'adprovider' },
  adsterraFeedKey: { column: 'adsterra_banner_feed_key', perm: 'settings:ads', kind: 'adkey' },
  adsterraFeedSize: { column: 'adsterra_banner_feed_size', perm: 'settings:ads', kind: 'adsize' },
  adsterraPostKey: { column: 'adsterra_banner_post_key', perm: 'settings:ads', kind: 'adkey' },
  adsterraPostSize: { column: 'adsterra_banner_post_size', perm: 'settings:ads', kind: 'adsize' },
  adsterraExploreKey: { column: 'adsterra_banner_explore_key', perm: 'settings:ads', kind: 'adkey' },
  adsterraExploreSize: { column: 'adsterra_banner_explore_size', perm: 'settings:ads', kind: 'adsize' },
  adsterraProfileKey: { column: 'adsterra_banner_profile_key', perm: 'settings:ads', kind: 'adkey' },
  adsterraProfileSize: { column: 'adsterra_banner_profile_size', perm: 'settings:ads', kind: 'adsize' },
  adsterraMessagesKey: { column: 'adsterra_banner_messages_key', perm: 'settings:ads', kind: 'adkey' },
  adsterraMessagesSize: { column: 'adsterra_banner_messages_size', perm: 'settings:ads', kind: 'adsize' },
  adsterraFeedEnabled: { column: 'adsterra_banner_feed_enabled', perm: 'settings:ads', kind: 'bool' },
  adsterraPostEnabled: { column: 'adsterra_banner_post_enabled', perm: 'settings:ads', kind: 'bool' },
  adsterraExploreEnabled: { column: 'adsterra_banner_explore_enabled', perm: 'settings:ads', kind: 'bool' },
  adsterraProfileEnabled: { column: 'adsterra_banner_profile_enabled', perm: 'settings:ads', kind: 'bool' },
  adsterraMessagesEnabled: { column: 'adsterra_banner_messages_enabled', perm: 'settings:ads', kind: 'bool' },
  adsterraPushCode: { column: 'adsterra_inpage_push_url', perm: 'settings:ads', kind: 'adpush' },
  admobRewardedEnabled: { column: 'admob_rewarded_enabled', perm: 'settings:ads', kind: 'bool' },
  admobRewardedUnitId: { column: 'admob_rewarded_unit_id', perm: 'settings:ads', kind: 'unitid' },
  admobTestMode: { column: 'admob_test_mode', perm: 'settings:ads', kind: 'bool' },
  fakeGateEnabled: { column: 'fake_gate_enabled', perm: 'settings:phase', kind: 'bool' },
  adGraceSeconds: { column: 'ad_grace_seconds', perm: 'settings:ads', kind: 'grace' },
  admobMinWatchSeconds: { column: 'admob_min_watch_seconds', perm: 'settings:ads', kind: 'watchSeconds' },
  withdrawalEnabled: { column: 'withdrawal_enabled', perm: 'settings:withdrawal', kind: 'bool' },
  walletAccessMode: { column: 'wallet_access_mode', perm: 'settings:withdrawal', kind: 'mode' },
  liveAccessMode: { column: 'live_access_mode', perm: 'member:manage', kind: 'mode' },
  liveCameraEnabled: { column: 'live_camera_enabled', perm: 'settings:phase', kind: 'bool' },
  liveMicEnabled: { column: 'live_mic_enabled', perm: 'settings:phase', kind: 'bool' },
  creatorVerificationMode: { column: 'creator_verification_mode', perm: 'member:manage', kind: 'mode' },
  uploadAccessMode: { column: 'upload_access_mode', perm: 'settings:phase', kind: 'mode' },
  adultBlockerEnabled: { column: 'adult_blocker_enabled', perm: 'settings:adult', kind: 'bool' },
  adultDetectionEnabled: { column: 'adult_detection_enabled', perm: 'settings:adult', kind: 'bool' },
  suspensionMaxDays: { column: 'suspension_max_days', perm: 'member:manage', kind: 'count' },
  platformFeePercent: { column: 'platform_fee_percent', perm: 'settings:fees', kind: 'fee' },
  referralCommissionPercent: { column: 'referral_commission_percent', perm: 'settings:fees', kind: 'commission' },
  efyUsdRate: { column: 'efy_usd_rate', perm: 'settings:price', kind: 'rate' },
  usdPkrRate: { column: 'usd_pkr_rate', perm: 'settings:price', kind: 'fxrate' },
  adInterval: { column: 'ad_interval', perm: 'settings:ads', kind: 'interval' },
  adTimerSeconds: { column: 'ad_timer_seconds', perm: 'settings:ads', kind: 'timer' },
  dailyPhase2Quota: { column: 'daily_phase2_quota', perm: 'settings:ads', kind: 'quota' },
  marketOpenEnabled: { column: 'market_open_enabled', perm: 'settings:market', kind: 'bool' },
  marketOpenTime: { column: 'market_open_time', perm: 'settings:market', kind: 'time' },
  marketCloseTime: { column: 'market_close_time', perm: 'settings:market', kind: 'time' },
  withdrawalMinEfy: { column: 'withdrawal_min_efy', perm: 'settings:withdrawal', kind: 'money' },
  creatorMinViews: { column: 'creator_min_views', perm: 'member:manage', kind: 'count' },
  creatorMinLikes: { column: 'creator_min_likes', perm: 'member:manage', kind: 'count' },
  creatorMinFollowers: { column: 'creator_min_followers', perm: 'member:manage', kind: 'count' },
  creatorMinReferrals: { column: 'creator_min_referrals', perm: 'member:manage', kind: 'count' },
  walletUnlockHours: { column: 'wallet_unlock_hours', perm: 'settings:withdrawal', kind: 'count' },
  walletMinUploads: { column: 'wallet_min_uploads', perm: 'settings:withdrawal', kind: 'count' },
  walletMinReferrals: { column: 'wallet_min_referrals', perm: 'settings:withdrawal', kind: 'count' },
  walletMinEfy: { column: 'wallet_min_efy', perm: 'settings:withdrawal', kind: 'money' },
  uploadDailyRequests: { column: 'upload_daily_requests', perm: 'settings:phase', kind: 'count' },
  uploadDailyFiles: { column: 'upload_daily_files', perm: 'settings:phase', kind: 'count' },
  uploadDailyMb: { column: 'upload_daily_mb', perm: 'settings:phase', kind: 'count' },
  uploadPhotosPerPost: { column: 'upload_photos_per_post', perm: 'settings:phase', kind: 'count' },
  uploadMaxPosts: { column: 'upload_max_posts', perm: 'settings:phase', kind: 'count' },
  uploadMaxReels: { column: 'upload_max_reels', perm: 'settings:phase', kind: 'count' },
  uploadDailyLimit: { column: 'daily_upload_limit', perm: 'settings:phase', kind: 'count' },
  dailyTipLimitEfy: { column: 'daily_tip_limit_efy', perm: 'settings:phase', kind: 'tipLimit' },
  comingSoonEnabled: { column: 'coming_soon_enabled', perm: 'settings:phase', kind: 'bool' },
  depositEnabled: { column: 'deposit_enabled', perm: 'settings:withdrawal', kind: 'bool' },
  diamondEnabled: { column: 'diamond_enabled', perm: 'settings:withdrawal', kind: 'bool' },
  diamondGiftingEnabled: { column: 'diamond_gifting_enabled', perm: 'settings:fees', kind: 'bool' },
  diamondConvertEnabled: { column: 'diamond_convert_enabled', perm: 'settings:fees', kind: 'bool' },
  diamondConvertRate: { column: 'diamond_convert_rate', perm: 'settings:fees', kind: 'diamondRate' },
  diamondConvertFeePercent: { column: 'diamond_convert_fee_percent', perm: 'settings:fees', kind: 'diamondFee' },
  diamondConvertMinEfy: { column: 'diamond_convert_min_efy', perm: 'settings:fees', kind: 'diamondMoney' },
  diamondConvertMaxEfy: { column: 'diamond_convert_max_efy', perm: 'settings:fees', kind: 'diamondMoney' },
  diamondDepositEnabled: { column: 'diamond_deposit_enabled', perm: 'settings:withdrawal', kind: 'bool' },
  diamondWithdrawalEnabled: { column: 'diamond_withdrawal_enabled', perm: 'settings:withdrawal', kind: 'bool' },
  diamondWithdrawalMin: { column: 'diamond_withdrawal_min', perm: 'settings:withdrawal', kind: 'diamondMoney' },
  diamondWithdrawalFeePercent: { column: 'diamond_withdrawal_fee_percent', perm: 'settings:withdrawal', kind: 'diamondFee' },
  diamondPricePkr: { column: 'diamond_price_pkr', perm: 'settings:fees', kind: 'diamondPricePkr' },
  diamondPriceUsd: { column: 'diamond_price_usd', perm: 'settings:fees', kind: 'diamondPriceUsd' },
  streakTaskLikeEnabled: { column: 'streak_task_like', perm: 'settings:phase', kind: 'bool' },
  streakTaskCommentEnabled: { column: 'streak_task_comment', perm: 'settings:phase', kind: 'bool' },
  streakTaskFollowEnabled: { column: 'streak_task_follow', perm: 'settings:phase', kind: 'bool' },
  streakAdRequired: { column: 'streak_ad_required', perm: 'settings:ads', kind: 'bool' },
  streakTaskLikeXp: { column: 'streak_task_like_xp', perm: 'settings:phase', kind: 'count' },
  streakTaskCommentXp: { column: 'streak_task_comment_xp', perm: 'settings:phase', kind: 'count' },
  streakTaskFollowXp: { column: 'streak_task_follow_xp', perm: 'settings:phase', kind: 'count' },
  streakClaimXp: { column: 'streak_claim_xp', perm: 'settings:phase', kind: 'count' },
  welcomeBonusEfy: { column: 'welcome_bonus_efy', perm: 'settings:phase', kind: 'money0' },
  referralNewUserBonusEfy: { column: 'referral_new_user_bonus_efy', perm: 'settings:fees', kind: 'money0' },
  dailyBonusLadder: { column: 'daily_bonus_ladder', perm: 'settings:phase', kind: 'ladder' },
  creatorEarningsEnabled: { column: 'creator_earnings_enabled', perm: 'settings:fees', kind: 'bool' },
  creatorCpmEfy: { column: 'creator_cpm_efy', perm: 'settings:fees', kind: 'money0' },
  agencyEnabled: { column: 'agency_enabled', perm: 'settings:fees', kind: 'bool' },
  agencyMaxCommissionPercent: { column: 'agency_max_commission_percent', perm: 'settings:fees', kind: 'agencyRate' },
};

// Content boost system — durations, prices and spacing (admin editable).
const BOOST_FIELDS = {
  boostEnabled: { column: 'boost_enabled', perm: 'settings:phase', kind: 'bool' },
  boostAdMinutes: { column: 'boost_ad_minutes', perm: 'settings:phase', kind: 'count' },
  boostCooldownMinutes: { column: 'boost_cooldown_minutes', perm: 'settings:phase', kind: 'count' },
  boostPerFeed: { column: 'boost_per_feed', perm: 'settings:phase', kind: 'count' },
  boostCoinOptions: { column: 'boost_coin_options', perm: 'settings:phase', kind: 'options' },
};
Object.assign(SETTING_FIELDS, BOOST_FIELDS);

function parseBoostOptions(value) {
  let parsed = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = null;
    }
  }
  if (!Array.isArray(parsed) || !parsed.length) {
    return [{ minutes: 10, coins: 500 }, { minutes: 30, coins: 1000 }, { minutes: 60, coins: 2000 }];
  }
  return parsed
    .map((item) => ({ minutes: Number(item?.minutes), coins: Number(item?.coins) }))
    .filter((item) => Number.isFinite(item.minutes) && item.minutes > 0 && Number.isFinite(item.coins) && item.coins > 0)
    .sort((a, b) => a.minutes - b.minutes);
}

// Feed algorithm weights — editable from Engine controls (perm settings:phase).
const ALGO_FIELDS = {
  algoLikeWeight: { column: 'algo_like_weight', label: 'Like weight', min: 0, max: 1000, default: 6 },
  algoCommentWeight: { column: 'algo_comment_weight', label: 'Comment weight', min: 0, max: 1000, default: 30 },
  algoRepostWeight: { column: 'algo_repost_weight', label: 'Repost weight', min: 0, max: 1000, default: 35 },
  algoShareWeight: { column: 'algo_share_weight', label: 'Share weight', min: 0, max: 1000, default: 40 },
  algoSaveWeight: { column: 'algo_save_weight', label: 'Save weight', min: 0, max: 1000, default: 45 },
  algoViewWeight: { column: 'algo_view_weight', label: 'View weight', min: 0, max: 1000, default: 25 },
  algoFreshnessHours: { column: 'algo_freshness_hours', label: 'Freshness half-life hours', min: 1, max: 720, default: 48 },
  algoVelocityWeight: { column: 'algo_velocity_weight', label: 'View velocity weight', min: 0, max: 10, default: 0.5 },
  algoVelocityCap: { column: 'algo_velocity_cap', label: 'View velocity cap', min: 0, max: 1000000000, default: 100000 },
  algoColdBoost: { column: 'algo_cold_boost', label: 'Cold-start boost', min: 0, max: 10000, default: 150 },
  algoColdHours: { column: 'algo_cold_hours', label: 'Cold-start window hours', min: 1, max: 720, default: 48 },
  algoColdViews: { column: 'algo_cold_views', label: 'Cold-start max views', min: 0, max: 1000000000, default: 300 },
  algoFollowBoost: { column: 'algo_follow_boost', label: 'Follow boost', min: 0, max: 50, default: 2 },
  algoTasteBoost: { column: 'algo_taste_boost', label: 'Taste affinity boost', min: 0, max: 50, default: 1.4 },
  algoHashtagBoost: { column: 'algo_hashtag_boost', label: 'Hashtag affinity boost (full watches)', min: 0, max: 50, default: 1.15 },
  algoSeenPenalty: { column: 'algo_seen_penalty', label: 'Seen penalty', min: 0, max: 1, default: 0.3 },
  algoRandomMin: { column: 'algo_random_min', label: 'Exploration min factor', min: 0, max: 2, default: 0.85 },
  algoRandomMax: { column: 'algo_random_max', label: 'Exploration max factor', min: 0, max: 2, default: 1.15 },
  algoVipBoost: { column: 'algo_vip_boost', label: 'VIP creator boost', min: 1, max: 100, default: 4 },
};
for (const [key, field] of Object.entries(ALGO_FIELDS)) {
  SETTING_FIELDS[key] = {
    column: field.column,
    perm: 'settings:phase',
    kind: 'decimal',
    min: field.min,
    max: field.max,
    label: field.label,
  };
}

function adminSettings(row) {
  return {
    ...platformPublic(row),
    networkAdsEnabled: Boolean(row.network_ads_enabled),
    adsenseClient: row.adsense_client || '',
    adsenseSlotFeed: row.adsense_slot_feed || '',
    adsenseSlotPost: row.adsense_slot_post || '',
    adsenseSlotExplore: row.adsense_slot_explore || '',
    adsenseSlotProfile: row.adsense_slot_profile || '',
    adsenseSlotMessages: row.adsense_slot_messages || '',
    adsProvider: row.ads_provider === 'adsterra' ? 'adsterra' : 'adsense',
    adsterraFeedKey: row.adsterra_banner_feed_key || '',
    adsterraFeedSize: row.adsterra_banner_feed_size || '300x250',
    adsterraPostKey: row.adsterra_banner_post_key || '',
    adsterraPostSize: row.adsterra_banner_post_size || '300x250',
    adsterraExploreKey: row.adsterra_banner_explore_key || '',
    adsterraExploreSize: row.adsterra_banner_explore_size || '300x250',
    adsterraProfileKey: row.adsterra_banner_profile_key || '',
    adsterraProfileSize: row.adsterra_banner_profile_size || '300x250',
    adsterraMessagesKey: row.adsterra_banner_messages_key || '',
    adsterraMessagesSize: row.adsterra_banner_messages_size || '300x250',
    adsterraFeedEnabled: row.adsterra_banner_feed_enabled !== false,
    adsterraPostEnabled: row.adsterra_banner_post_enabled !== false,
    adsterraExploreEnabled: row.adsterra_banner_explore_enabled !== false,
    adsterraProfileEnabled: row.adsterra_banner_profile_enabled !== false,
    adsterraMessagesEnabled: row.adsterra_banner_messages_enabled !== false,
    adsterraPushCode: row.adsterra_inpage_push_url || '',
    admobRewardedEnabled: row.admob_rewarded_enabled !== false,
    admobRewardedUnitId: row.admob_rewarded_unit_id || '',
    admobTestMode: row.admob_test_mode !== false,
    fakeGateEnabled: row.fake_gate_enabled !== false,
    adGraceSeconds: Number(row.ad_grace_seconds ?? 2),
    admobMinWatchSeconds: Number(row.admob_min_watch_seconds ?? 5),
    diamondEnabled: row.diamond_enabled !== false,
    diamondGiftingEnabled: row.diamond_gifting_enabled !== false,
    diamondConvertEnabled: row.diamond_convert_enabled !== false,
    diamondConvertRate: Number(row.diamond_convert_rate ?? 100),
    diamondConvertFeePercent: Number(row.diamond_convert_fee_percent ?? 2),
    diamondConvertMinEfy: Number(row.diamond_convert_min_efy ?? 100),
    diamondConvertMaxEfy: Number(row.diamond_convert_max_efy ?? 100000),
    diamondDepositEnabled: row.diamond_deposit_enabled !== false,
    diamondWithdrawalEnabled: row.diamond_withdrawal_enabled !== false,
    diamondWithdrawalMin: Number(row.diamond_withdrawal_min ?? 10),
    diamondWithdrawalFeePercent: Number(row.diamond_withdrawal_fee_percent ?? 2),
    diamondPricePkr: Number(row.diamond_price_pkr ?? 2.5),
    diamondPriceUsd: Number(row.diamond_price_usd ?? 0.02),
    withdrawalEnabled: Boolean(row.withdrawal_enabled),
    liveCameraEnabled: Boolean(row.live_camera_enabled ?? true),
    liveMicEnabled: Boolean(row.live_mic_enabled ?? true),
    suspensionMaxDays: Number(row.suspension_max_days ?? 7),
    adTimerSeconds: Number(row.ad_timer_seconds ?? 15),
    boostEnabled: Boolean(row.boost_enabled ?? true),
    boostAdMinutes: Number(row.boost_ad_minutes ?? 15),
    boostCooldownMinutes: Number(row.boost_cooldown_minutes ?? 60),
    boostPerFeed: Number(row.boost_per_feed ?? 2),
    boostCoinOptions: parseBoostOptions(row.boost_coin_options),
    streakTaskLikeEnabled: row.streak_task_like !== false,
    streakTaskCommentEnabled: row.streak_task_comment !== false,
    streakTaskFollowEnabled: row.streak_task_follow !== false,
    streakAdRequired: row.streak_ad_required !== false,
    streakTaskLikeXp: Number(row.streak_task_like_xp ?? 5),
    streakTaskCommentXp: Number(row.streak_task_comment_xp ?? 10),
    streakTaskFollowXp: Number(row.streak_task_follow_xp ?? 5),
    streakClaimXp: Number(row.streak_claim_xp ?? 25),
    ...Object.fromEntries(
      Object.entries(ALGO_FIELDS).map(([key, field]) => [key, Number(row[field.column] ?? field.default)]),
    ),
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

function adminAd(row) {
  return {
    id: row.id,
    advertiser: row.advertiser,
    advertiserId: row.advertiser_id,
    title: row.title,
    description: row.description,
    videoUrl: row.video_url,
    thumbnailUrl: row.thumbnail_url,
    ctaUrl: row.cta_url,
    phase: Number(row.phase),
    placement: row.placement,
    slots: {
      feed: row.slot_feed !== false,
      reels: row.slot_reels !== false,
      watch: row.slot_watch !== false,
      boost: Boolean(row.slot_boost),
    },
    rewardEfy: row.reward_efy,
    platformFeePercent: row.platform_fee_percent,
    dailyQuotaPerUser: Number(row.daily_quota_per_user),
    streakRule: row.streak_rule,
    avgTimerSeconds: Number(row.avg_timer_seconds),
    budgetCap: row.budget_cap,
    spend: row.spend,
    views: Number(row.views),
    clicks: Number(row.clicks),
    ctr: Number(row.ctr || 0),
    status: row.status,
    network: row.network || null,
    createdBy: row.created_by_username || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

router.get(
  '/overview',
  h(async (_req, res) => {
    const [users, posts, ads, revenue, quota, withdrawals, auditRows, adList, seriesRows, opsRows] = [
      await query('SELECT COUNT(*)::int AS c FROM users WHERE sentinel_role IS NULL'),
      await query("SELECT COUNT(*)::int AS c FROM posts WHERE status = 'published'"),
      await query(`SELECT COUNT(*)::int AS active, COALESCE(SUM(views),0)::bigint AS views,
                   COALESCE(SUM(clicks),0)::bigint AS clicks, COALESCE(SUM(spend),0) AS spend
                   FROM ads`),
      await query(`SELECT COALESCE(SUM(amount),0) AS earned, COALESCE(SUM(fee),0) AS fees
                   FROM transactions WHERE type = 'ad_reward' AND created_at >= CURRENT_DATE`),
      await query(`SELECT COALESCE(SUM(completed_count),0)::int AS completed, COALESCE(SUM(earned_total),0) AS rewards
                   FROM daily_ad_quotas WHERE quota_date = CURRENT_DATE`),
      await query(`SELECT COUNT(*)::int AS c, COALESCE(SUM(amount),0) AS total
                   FROM transactions WHERE type = 'withdrawal' AND status = 'pending'`),
      await query(
        `SELECT a.*, u.username AS admin_username, u.display_name AS admin_name
         FROM admin_audit_logs a LEFT JOIN users u ON u.id = a.admin_id
         ORDER BY a.created_at DESC LIMIT 6`,
      ),
      await query(
        `SELECT a.*, u.username AS created_by_username
         FROM ads a LEFT JOIN users u ON u.id = a.created_by
         WHERE a.status = 'active' ORDER BY a.views DESC LIMIT 5`,
      ),
      await query(
        `WITH days AS (
           SELECT generate_series(CURRENT_DATE - INTERVAL '13 days', CURRENT_DATE, INTERVAL '1 day')::date AS d
         )
         SELECT to_char(days.d, 'YYYY-MM-DD') AS day,
           (SELECT COUNT(*)::int FROM users WHERE sentinel_role IS NULL AND created_at >= days.d AND created_at < days.d + 1) AS users,
           (SELECT COUNT(*)::int FROM posts WHERE status = 'published' AND created_at >= days.d AND created_at < days.d + 1) AS posts,
           (SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE type = 'ad_reward' AND created_at >= days.d AND created_at < days.d + 1) AS rewards,
           (SELECT COALESCE(SUM(fee), 0) FROM transactions WHERE type = 'ad_reward' AND created_at >= days.d AND created_at < days.d + 1) AS fees
         FROM days ORDER BY days.d`,
      ),
      await query(
        `SELECT
           (SELECT COUNT(*)::int FROM users WHERE sentinel_role IS NULL AND created_at >= CURRENT_DATE) AS new_users_today,
           (SELECT COUNT(*)::int FROM posts WHERE status = 'published' AND created_at >= CURRENT_DATE) AS posts_today,
           (SELECT COUNT(*)::int FROM posts WHERE type = 'live' AND live_ended_at IS NULL) AS live_now,
           (SELECT COUNT(*)::int FROM creator_applications WHERE status = 'pending') AS pending_creators,
           (SELECT COUNT(*)::int FROM moderation_flags WHERE status = 'open') AS open_flags,
           (SELECT COUNT(*)::int FROM system_alerts WHERE status = 'open') AS open_alerts,
           (SELECT COUNT(*)::int FROM prelaunch_accounts) AS prelaunch`,
      ),
    ];
    const ops = opsRows.rows[0] || {};
    const views = Number(ads.rows[0].views);
    const clicks = Number(ads.rows[0].clicks);
    res.json({
      kpis: {
        users: Number(users.rows[0].c),
        posts: Number(posts.rows[0].c),
        activeAds: Number(ads.rows[0].active),
        adViews: views,
        adClicks: clicks,
        ctr: views ? ((clicks / views) * 100).toFixed(2) : '0.00',
        efyDistributedToday: revenue.rows[0].earned,
        platformRevenueToday: revenue.rows[0].fees,
        adSpend: ads.rows[0].spend,
        adsCompletedToday: Number(quota.rows[0].completed),
        rewardsToday: quota.rows[0].rewards,
        pendingWithdrawals: Number(withdrawals.rows[0].c),
        pendingWithdrawalTotal: withdrawals.rows[0].total,
      },
      recentAudit: auditRows.rows.map((row) => ({
        id: row.id,
        action: row.action,
        targetType: row.target_type,
        targetId: row.target_id,
        admin: row.admin_username ? { username: row.admin_username, displayName: row.admin_name } : null,
        createdAt: row.created_at,
      })),
      series: seriesRows.rows.map((row) => ({
        day: row.day,
        users: Number(row.users),
        posts: Number(row.posts),
        rewards: Number(row.rewards),
        fees: Number(row.fees),
      })),
      assistant: {
        newUsersToday: Number(ops.new_users_today || 0),
        postsToday: Number(ops.posts_today || 0),
        liveNow: Number(ops.live_now || 0),
        pendingCreators: Number(ops.pending_creators || 0),
        openFlags: Number(ops.open_flags || 0),
        openAlerts: Number(ops.open_alerts || 0),
        prelaunch: Number(ops.prelaunch || 0),
      },
      topAds: adList.rows.map((row) => ({
        id: row.id,
        title: row.title,
        advertiser: row.advertiser,
        views: Number(row.views),
        clicks: Number(row.clicks),
        spend: row.spend,
        rewardEfy: row.reward_efy,
      })),
    });
  }),
);

router.get(
  '/settings',
  h(async (_req, res) => {
    const settings = await getPlatformSettings();
    res.json({ settings: adminSettings(settings) });
  }),
);

router.patch(
  '/settings',
  h(async (req, res) => {
    const body = req.body || {};
    const keys = Object.keys(body);
    if (!keys.length) throw new ApiError(400, 'NO_CHANGES', 'No settings supplied.');
    const changes = {};
    for (const key of keys) {
      const field = SETTING_FIELDS[key];
      if (!field) throw new ApiError(400, 'UNKNOWN_SETTING', `Unknown setting: ${key}`);
      if (!hasPermission(req.user, field.perm)) {
        throw new ApiError(403, 'FORBIDDEN', `Your role cannot change ${key}.`);
      }
      let value;
      if (field.kind === 'bool') {
        if (typeof body[key] !== 'boolean') throw new ApiError(400, 'INVALID_SETTING', `${key} must be true or false.`);
        value = body[key];
      } else if (field.kind === 'mode') {
        const mode = String(body[key] ?? '').trim().toLowerCase();
        if (!['auto', 'on', 'stop'].includes(mode)) {
          throw new ApiError(400, 'INVALID_SETTING', `${key} must be auto, on or stop.`);
        }
        value = mode;
      } else if (field.kind === 'fee') {
        value = parseMoneyText(body[key], { min: '0', max: '100', label: 'Platform fee' });
        value = value.toFixed(2);
      } else if (field.kind === 'commission') {
        value = parseMoneyText(body[key], { min: '0', max: '100', label: 'Referral commission' });
        value = value.toFixed(3);
      } else if (field.kind === 'agencyRate') {
        value = parseMoneyText(body[key], { min: '0', max: '50', label: 'Agency max commission' });
        value = value.toFixed(2);
      } else if (field.kind === 'rate') {
        value = parseMoneyText(body[key], { min: '0.00000001', max: '10000', label: 'EFY price' });
        value = value.toFixed(8);
      } else if (field.kind === 'fxrate') {
        value = parseMoneyText(body[key], { min: '1', max: '10000', label: 'USD to PKR rate' });
        value = value.toFixed(4);
      } else if (field.kind === 'interval') {
        const n = Number(body[key]);
        if (!Number.isInteger(n) || n < 1 || n > 50) {
          throw new ApiError(400, 'INVALID_SETTING', 'Ad gap must be 1–50 reels.');
        }
        value = n;
      } else if (field.kind === 'timer') {
        const n = Number(body[key]);
        if (!Number.isInteger(n) || n < 5 || n > 180) {
          throw new ApiError(400, 'INVALID_SETTING', 'Ad timer must be 5–180 seconds.');
        }
        value = n;
      } else if (field.kind === 'grace') {
        const n = Number(body[key]);
        if (!Number.isInteger(n) || n < 0 || n > 30) {
          throw new ApiError(400, 'INVALID_SETTING', 'Ad grace window must be 0–30 seconds.');
        }
        value = n;
      } else if (field.kind === 'watchSeconds') {
        const n = Number(body[key]);
        if (!Number.isInteger(n) || n < 0 || n > 180) {
          throw new ApiError(400, 'INVALID_SETTING', 'AdMob minimum watch must be 0–180 seconds.');
        }
        value = n;
      } else if (field.kind === 'circleMinutes') {
        const n = Number(body[key]);
        if (!Number.isInteger(n) || n < 1 || n > 1440) {
          throw new ApiError(400, 'INVALID_SETTING', 'Circle ad timer must be a whole number of minutes (1–1440).');
        }
        value = n;
      } else if (field.kind === 'quota') {
        const n = Number(body[key]);
        if (!Number.isInteger(n) || n < 0 || n > 500) throw new ApiError(400, 'INVALID_SETTING', 'Quota must be 0–500.');
        value = n;
      } else if (field.kind === 'time') {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(body[key]))) {
          throw new ApiError(400, 'INVALID_SETTING', `${key} must be HH:MM.`);
        }
        value = String(body[key]);
      } else if (field.kind === 'adsclient') {
        const raw = String(body[key] ?? '').trim();
        if (raw && !/^ca-pub-\d{10,20}$/.test(raw)) {
          throw new ApiError(400, 'INVALID_SETTING', 'AdSense client ID ca-pub-1234567890123456 format me hona chahiye.');
        }
        value = raw;
      } else if (field.kind === 'adslot') {
        const raw = String(body[key] ?? '').trim();
        if (raw && !/^\d{5,25}$/.test(raw)) {
          throw new ApiError(400, 'INVALID_SETTING', 'AdSense slot ID sirf digits (5–25) ho sakta hai.');
        }
        value = raw;
      } else if (field.kind === 'adprovider') {
        const raw = String(body[key] ?? '').trim().toLowerCase();
        if (!['adsense', 'adsterra'].includes(raw)) {
          throw new ApiError(400, 'INVALID_SETTING', 'Ad provider adsense ya adsterra ho sakta hai.');
        }
        value = raw;
      } else if (field.kind === 'adkey') {
        const raw = String(body[key] ?? '').trim();
        if (raw) {
          const parsed = parseAdsterraBanner(raw);
          if (!parsed) {
            throw new ApiError(400, 'INVALID_SETTING', `${key} me Adsterra banner key ya pura ad code / script URL paste karein.`);
          }
          value = parsed.src || parsed.key;
        } else {
          value = '';
        }
      } else if (field.kind === 'adsize') {
        const raw = String(body[key] ?? '').trim();
        if (!ADSTERRA_BANNER_SIZES.includes(raw)) {
          throw new ApiError(400, 'INVALID_SETTING', `Banner size in me se ho: ${ADSTERRA_BANNER_SIZES.join(', ')}.`);
        }
        value = raw;
      } else if (field.kind === 'adpush') {
        value = extractAdPushUrl(body[key]);
        if (value === null) {
          throw new ApiError(400, 'INVALID_SETTING', 'Adsterra Social Bar / In-page push ka <script src="…"> tag ya URL paste karein.');
        }
      } else if (field.kind === 'unitid') {
        const raw = String(body[key] ?? '').trim();
        if (raw && !/^ca-app-pub-\d{10,20}\/\d{5,25}$/.test(raw)) {
          throw new ApiError(400, 'INVALID_SETTING', 'AdMob rewarded unit ID ca-app-pub-1234567890123456/1234567890 format me hona chahiye.');
        }
        value = raw;
      } else if (field.kind === 'diamondRate') {
        value = parseMoneyText(body[key], { min: '0.00000001', max: '100000', label: 'Golden EFY per 1 Diamond' });
        value = value.toFixed(8);
      } else if (field.kind === 'diamondFee') {
        value = parseMoneyText(body[key], { min: '0', max: '100', label: 'Diamond fee' });
        value = value.toFixed(2);
      } else if (field.kind === 'diamondMoney') {
        value = parseMoneyText(body[key], { min: '0.00000001', max: '1000000', label: 'Diamond amount' });
        value = value.toFixed(8);
      } else if (field.kind === 'diamondPricePkr') {
        value = parseMoneyText(body[key], { min: '0.01', max: '100000', label: 'Diamond price (PKR per 1 Diamond)' });
        value = value.toFixed(8);
      } else if (field.kind === 'diamondPriceUsd') {
        value = parseMoneyText(body[key], { min: '0.0001', max: '10000', label: 'Diamond price (USD per 1 Diamond)' });
        value = value.toFixed(8);
      } else if (field.kind === 'money') {
        value = parseMoneyText(body[key], { min: '0.01', max: '1000000', label: 'EFY amount' });
        value = value.toFixed(8);
      } else if (field.kind === 'money0') {
        value = parseMoneyText(body[key], { min: '0', max: '1000000', label: 'EFY amount' });
        value = value.toFixed(8);
      } else if (field.kind === 'ladder') {
        let list = body[key];
        if (typeof list === 'string') {
          try {
            list = JSON.parse(list);
          } catch {
            list = null;
          }
        }
        if (!Array.isArray(list) || list.length !== 7) {
          throw new ApiError(400, 'INVALID_SETTING', 'Daily streak ladder must have exactly 7 amounts.');
        }
        const cleaned = list.map((item) => Number(item));
        for (const amount of cleaned) {
          if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) {
            throw new ApiError(400, 'INVALID_SETTING', 'Each streak day amount must be between 0.01 and 100000 EFY.');
          }
        }
        value = JSON.stringify(cleaned.map((amount) => Number(amount.toFixed(8))));
      } else if (field.kind === 'tipLimit') {
        value = parseMoneyText(body[key], { min: '0', max: '1000000', label: 'Daily tip limit' });
        value = value.toFixed(8);
      } else if (field.kind === 'count') {
        const countMax = key === 'uploadPhotosPerPost' ? 15 : key === 'uploadMaxPosts' ? 10 : key === 'uploadMaxReels' ? 10 : key === 'uploadDailyLimit' ? 1000 : 1000000000;
        const countMin = ['uploadPhotosPerPost', 'uploadMaxPosts', 'uploadMaxReels', 'uploadDailyLimit'].includes(key) ? 1 : 0;
        const n = Number(body[key]);
        if (!Number.isInteger(n) || n < countMin || n > countMax) {
          throw new ApiError(400, 'INVALID_SETTING', `${key} must be a whole number between ${countMin} and ${countMax}.`);
        }
        value = n;
      } else if (field.kind === 'decimal') {
        const n = Number(body[key]);
        if (!Number.isFinite(n) || n < field.min || n > field.max) {
          throw new ApiError(
            400,
            'INVALID_SETTING',
            `${field.label || key} must be between ${field.min} and ${field.max}.`,
          );
        }
        value = n;
      } else if (field.kind === 'options') {
        const list = body[key];
        if (!Array.isArray(list) || !list.length || list.length > 8) {
          throw new ApiError(400, 'INVALID_SETTING', 'Boost durations: 1 se 8 options tak chahiye.');
        }
        const cleaned = list.map((item) => ({ minutes: Number(item?.minutes), coins: Number(item?.coins) }));
        const seenMinutes = new Set();
        for (const item of cleaned) {
          if (!Number.isInteger(item.minutes) || item.minutes < 1 || item.minutes > 10080) {
            throw new ApiError(400, 'INVALID_SETTING', 'Boost duration 1–10080 minutes (whole number) hona chahiye.');
          }
          if (!Number.isFinite(item.coins) || item.coins <= 0 || item.coins > 100000) {
            throw new ApiError(400, 'INVALID_SETTING', 'Boost price 1–100000 EFY ke darmiyan hona chahiye.');
          }
          if (seenMinutes.has(item.minutes)) {
            throw new ApiError(400, 'INVALID_SETTING', `Duplicate boost duration: ${item.minutes} minutes.`);
          }
          seenMinutes.add(item.minutes);
        }
        cleaned.sort((a, b) => a.minutes - b.minutes);
        value = JSON.stringify(cleaned);
      }
      changes[field.column] = value;
    }

    const result = await withTx(async (client) => {
      const { rows } = await client.query('SELECT * FROM platform_settings WHERE id = 1 FOR UPDATE');
      const before = rows[0];
      const randMin = Number(changes.algo_random_min ?? before.algo_random_min);
      const randMax = Number(changes.algo_random_max ?? before.algo_random_max);
      if (randMin > randMax) {
        throw new ApiError(400, 'INVALID_SETTING', 'Exploration min factor cannot be greater than the max factor.');
      }
      const assignments = [];
      const params = [];
      const beforeChanged = {};
      const afterChanged = {};
      for (const [column, value] of Object.entries(changes)) {
        const camel = Object.keys(SETTING_FIELDS).find((k) => SETTING_FIELDS[k].column === column);
        params.push(value);
        assignments.push(`${column} = $${params.length}`);
        beforeChanged[camel] = before[column];
        afterChanged[camel] = value;
      }
      params.push(req.user.id);
      const idIdx = params.length;
      const { rows: updated } = await client.query(
        `UPDATE platform_settings SET ${assignments.join(', ')}, updated_by = $${idIdx}, updated_at = now()
         WHERE id = 1 RETURNING *`,
        params,
      );
      await audit(client, req, 'settings.update', 'platform_settings', '1', beforeChanged, afterChanged);
      return updated[0];
    });
    res.json({ settings: adminSettings(result) });
  }),
);

router.get(
  '/agencies',
  requirePermission('member:manage'),
  h(async (_req, res) => {
    const [items, totals] = await Promise.all([
      query(
        `SELECT a.*, u.username AS owner_username, u.display_name AS owner_display_name,
                u.avatar_url AS owner_avatar_url, u.avatar_color AS owner_avatar_color,
                (SELECT COUNT(*)::int FROM agency_members m WHERE m.agency_id = a.id AND m.status = 'active') AS members,
                (SELECT COUNT(*)::int FROM agency_members m WHERE m.agency_id = a.id AND m.status = 'pending') AS pending,
                (SELECT COALESCE(SUM(c.amount), 0) FROM agency_commissions c WHERE c.agency_id = a.id) AS commission_total,
                (SELECT COALESCE(SUM(c.host_efy), 0) FROM agency_commissions c WHERE c.agency_id = a.id) AS host_gross
         FROM agencies a JOIN users u ON u.id = a.owner_id
         ORDER BY commission_total DESC, a.created_at DESC
         LIMIT 200`,
      ),
      query(
        `SELECT
           (SELECT COUNT(*)::int FROM agencies) AS agencies,
           (SELECT COUNT(*)::int FROM agencies WHERE status = 'active') AS active,
           (SELECT COUNT(*)::int FROM agency_members WHERE status = 'active') AS hosts,
           (SELECT COUNT(*)::int FROM agency_members WHERE status = 'pending') AS pending,
           (SELECT COALESCE(SUM(amount), 0) FROM agency_commissions) AS commission_total`,
      ),
    ]);
    const t = totals.rows[0] || {};
    res.json({
      totals: {
        agencies: Number(t.agencies || 0),
        active: Number(t.active || 0),
        hosts: Number(t.hosts || 0),
        pending: Number(t.pending || 0),
        commissionTotal: String(t.commission_total || 0),
      },
      items: items.rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description || '',
        owner: {
          id: row.owner_id,
          username: row.owner_username,
          displayName: row.owner_display_name,
          avatarUrl: row.owner_avatar_url,
          avatarColor: row.owner_avatar_color,
        },
        commissionRate: Number(row.commission_rate || 0),
        joinPolicy: row.join_policy,
        status: row.status,
        members: Number(row.members || 0),
        pending: Number(row.pending || 0),
        commissionTotal: String(row.commission_total || 0),
        hostGross: String(row.host_gross || 0),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    });
  }),
);

router.patch(
  '/agencies/:id',
  requirePermission('member:manage'),
  h(async (req, res) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id)) {
      throw new ApiError(404, 'AGENCY_NOT_FOUND', 'Agency not found.');
    }
    const { action } = z.object({ action: z.enum(['suspend', 'activate', 'remove']) }).parse(req.body || {});
    const result = await withTx(async (client) => {
      const { rows } = await client.query('SELECT * FROM agencies WHERE id = $1 FOR UPDATE', [req.params.id]);
      const agency = rows[0];
      if (!agency) throw new ApiError(404, 'AGENCY_NOT_FOUND', 'Agency not found.');
      if (action === 'remove') {
        await client.query('DELETE FROM agencies WHERE id = $1', [agency.id]);
        await audit(
          client,
          req,
          'agency.remove',
          'agency',
          agency.id,
          { name: agency.name, ownerId: agency.owner_id, status: agency.status },
          null,
        );
        return { removed: true };
      }
      const status = action === 'activate' ? 'active' : 'suspended';
      await client.query('UPDATE agencies SET status = $2, updated_at = now() WHERE id = $1', [agency.id, status]);
      await audit(client, req, `agency.${action}`, 'agency', agency.id, { status: agency.status }, { status });
      return { status };
    });
    res.json({ ok: true, ...result });
  }),
);

const levelView = (row) => ({
  id: Number(row.id),
  levelNumber: Number(row.level_number ?? row.id),
  name: row.name,
  minXp: Number(row.min_xp),
  rewardBoost: Number(row.reward_boost),
  badgeColor: row.badge_color,
  dailyAdLimit: row.daily_ad_limit === null || row.daily_ad_limit === undefined
    ? null
    : Number(row.daily_ad_limit),
  referralBonus: String(row.referral_bonus ?? 10),
  reqUploads: Number(row.req_uploads ?? 0),
  reqReferrals: Number(row.req_referrals ?? 0),
  reqDays: Number(row.req_days ?? 0),
  reqStreak: Number(row.req_streak ?? 0),
  members: row.members === undefined ? undefined : Number(row.members),
});

router.get(
  '/levels',
  requirePermission('member:manage'),
  h(async (_req, res) => {
    const { rows } = await query(
      `SELECT l.*, (SELECT COUNT(*)::int FROM users u WHERE u.level_id = l.id AND u.sentinel_role IS NULL) AS members
       FROM user_levels l ORDER BY COALESCE(l.level_number, l.id) ASC, l.id ASC`,
    );
    res.json({ items: rows.map(levelView) });
  }),
);

const levelRequirement = z.coerce.number().int().min(0).max(1000000);

router.patch(
  '/levels/:id',
  requirePermission('member:manage'),
  h(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw new ApiError(400, 'INVALID_LEVEL', 'Unknown level.');
    const body = z
      .object({
        name: z.string().trim().min(2).max(24).optional(),
        badgeColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Badge color must be a hex color like #B08D57.').optional(),
        reqUploads: levelRequirement.optional(),
        reqReferrals: levelRequirement.optional(),
        reqDays: levelRequirement.optional(),
        reqStreak: levelRequirement.optional(),
        dailyAdLimit: z.union([z.null(), z.coerce.number().int().min(-1).max(500)]).optional(),
        referralBonus: z.union([z.string(), z.number()]).optional(),
      })
      .parse(req.body || {});
    const fields = ['name', 'badgeColor', 'reqUploads', 'reqReferrals', 'reqDays', 'reqStreak', 'dailyAdLimit', 'referralBonus'];
    if (fields.every((key) => body[key] === undefined)) {
      throw new ApiError(400, 'NO_CHANGES', 'Nothing to update.');
    }
    const result = await withTx(async (client) => {
      const { rows } = await client.query('SELECT * FROM user_levels WHERE id = $1 FOR UPDATE', [id]);
      const before = rows[0];
      if (!before) throw new ApiError(404, 'LEVEL_NOT_FOUND', 'Level not found.');
      const assignments = [];
      const params = [id];
      if (body.name !== undefined) {
        params.push(body.name);
        assignments.push(`name = $${params.length}`);
      }
      if (body.badgeColor !== undefined) {
        params.push(body.badgeColor);
        assignments.push(`badge_color = $${params.length}`);
      }
      for (const [key, column] of [
        ['reqUploads', 'req_uploads'],
        ['reqReferrals', 'req_referrals'],
        ['reqDays', 'req_days'],
        ['reqStreak', 'req_streak'],
      ]) {
        if (body[key] !== undefined) {
          params.push(body[key]);
          assignments.push(`${column} = $${params.length}`);
        }
      }
      if (body.dailyAdLimit !== undefined) {
        params.push(body.dailyAdLimit);
        assignments.push(`daily_ad_limit = $${params.length}`);
      }
      if (body.referralBonus !== undefined) {
        const bonus = parseMoneyText(body.referralBonus, { min: '0', max: '1000000', label: 'Referral bonus' });
        params.push(bonus.toFixed(8));
        assignments.push(`referral_bonus = $${params.length}`);
      }
      const { rows: updated } = await client.query(
        `UPDATE user_levels SET ${assignments.join(', ')} WHERE id = $1 RETURNING *`,
        params,
      );
      await audit(client, req, 'level.update', 'user_levels', String(id), {
        name: before.name,
        badgeColor: before.badge_color,
        reqUploads: before.req_uploads,
        reqReferrals: before.req_referrals,
        reqDays: before.req_days,
        reqStreak: before.req_streak,
        dailyAdLimit: before.daily_ad_limit,
        referralBonus: before.referral_bonus,
      }, {
        name: updated[0].name,
        badgeColor: updated[0].badge_color,
        reqUploads: updated[0].req_uploads,
        reqReferrals: updated[0].req_referrals,
        reqDays: updated[0].req_days,
        reqStreak: updated[0].req_streak,
        dailyAdLimit: updated[0].daily_ad_limit,
        referralBonus: updated[0].referral_bonus,
      });
      return updated[0];
    });
    res.json({ level: levelView(result) });
  }),
);

router.get(
  '/referrals',
  requirePermission('settings:fees'),
  h(async (_req, res) => {
    const settings = await getPlatformSettings();
    const [items, totals, recent] = await Promise.all([
      query(
        `SELECT u.id, u.username, u.display_name, u.avatar_url, u.avatar_color,
                l.name AS level_name,
                (SELECT COUNT(*)::int FROM referrals r WHERE r.referrer_id = u.id) AS referrals,
                (SELECT COUNT(*)::int FROM referrals r WHERE r.referrer_id = u.id AND r.status = 'completed') AS completed,
                (SELECT COALESCE(SUM(t.amount),0) FROM transactions t
                  JOIN users ru ON ru.id = t.user_id
                  WHERE t.type = 'ad_reward' AND ru.referred_by = u.id) AS referred_earnings,
                (SELECT COALESCE(SUM(t.amount),0) FROM transactions t
                  WHERE t.user_id = u.id AND t.type = 'referral_commission') AS commission_earned
         FROM users u LEFT JOIN user_levels l ON l.id = u.level_id
         WHERE EXISTS (SELECT 1 FROM referrals r WHERE r.referrer_id = u.id)
            OR EXISTS (SELECT 1 FROM transactions t WHERE t.user_id = u.id AND t.type = 'referral_commission')
         ORDER BY commission_earned DESC, referrals DESC
         LIMIT 100`,
      ),
      query(
        `SELECT
           (SELECT COUNT(*)::int FROM referrals) AS total_referrals,
           (SELECT COUNT(*)::int FROM referrals WHERE status = 'completed') AS completed_referrals,
           (SELECT COALESCE(SUM(amount),0) FROM transactions WHERE type = 'referral_commission') AS total_commission,
           (SELECT COALESCE(SUM(amount),0) FROM transactions WHERE type = 'referral_bonus') AS total_signup_bonus`,
      ),
      query(
        `SELECT t.amount, t.created_at, t.note, t.counterparty_label,
                u.username AS referrer_username, u.display_name AS referrer_name
         FROM transactions t JOIN users u ON u.id = t.user_id
         WHERE t.type = 'referral_commission'
         ORDER BY t.created_at DESC LIMIT 12`,
      ),
    ]);
    res.json({
      commissionPercent: Number(settings.referral_commission_percent ?? 0.5),
      totals: {
        referrals: Number(totals.rows[0].total_referrals),
        completed: Number(totals.rows[0].completed_referrals),
        commission: totals.rows[0].total_commission,
        signupBonus: totals.rows[0].total_signup_bonus,
      },
      items: items.rows.map((row) => ({
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: row.avatar_url,
        avatarColor: row.avatar_color,
        levelName: row.level_name,
        referrals: Number(row.referrals),
        completed: Number(row.completed),
        referredEarnings: String(row.referred_earnings),
        commissionEarned: String(row.commission_earned),
      })),
      recent: recent.rows.map((row) => ({
        amount: row.amount,
        createdAt: row.created_at,
        note: row.note,
        earner: row.counterparty_label,
        referrerUsername: row.referrer_username,
        referrerName: row.referrer_name,
      })),
    });
  }),
);

const adSlotsSchema = z.object({
  feed: z.boolean(),
  reels: z.boolean(),
  watch: z.boolean(),
  boost: z.boolean(),
});

const adSlotsField = z.preprocess((value) => {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}, adSlotsSchema);

// 'placement' is the legacy column; slots drive delivery. Keep both in sync.
function slotsFromPlacement(placement) {
  const value = ['feed', 'watch', 'both'].includes(placement) ? placement : 'watch';
  return {
    feed: value !== 'watch',
    reels: value !== 'feed',
    watch: value !== 'feed',
    boost: value !== 'feed',
  };
}

function placementFromSlots(slots) {
  const feed = Boolean(slots.feed);
  const timer = Boolean(slots.reels || slots.watch || slots.boost);
  if (feed && timer) return 'both';
  if (feed) return 'feed';
  return 'watch';
}

function parseAdSlots(slots) {
  if (!slots) throw new ApiError(400, 'NO_PLACEMENT', 'Choose at least one place to show this ad.');
  if (!slots.feed && !slots.reels && !slots.watch && !slots.boost) {
    throw new ApiError(400, 'NO_PLACEMENT', 'Choose at least one place to show this ad.');
  }
  return slots;
}

const adSchema = z.object({
  advertiser: z.string().trim().min(2).max(80),
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(300).optional().default(''),
  phase: z.coerce.number().int().min(1).max(2),
  placement: z.enum(['feed', 'watch', 'both']).optional(),
  slots: adSlotsField.optional(),
  rewardEfy: z.union([z.string(), z.number()]),
  platformFeePercent: z.union([z.string(), z.number(), z.null()]).optional(),
  dailyQuotaPerUser: z.coerce.number().int().min(1).max(100),
  avgTimerSeconds: z.coerce.number().int().min(5).max(180).optional().default(15),
  budgetCap: z.union([z.string(), z.number()]),
  ctaUrl: z.string().trim().max(500).optional().nullable(),
  status: z.enum(['active', 'paused', 'stopped', 'draft']).optional().default('active'),
  videoUrl: z.string().trim().max(1200).optional(),
});

router.get(
  '/ads',
  requirePermission('ads:manage'),
  h(async (req, res) => {
    const params = [];
    const where = [];
    if (['active', 'paused', 'stopped', 'draft'].includes(req.query.status)) {
      params.push(req.query.status);
      where.push(`a.status = $${params.length}`);
    }
    if (['1', '2'].includes(String(req.query.phase))) {
      params.push(Number(req.query.phase));
      where.push(`a.phase = $${params.length}`);
    }
    const { rows } = await query(
      `SELECT a.*, u.username AS created_by_username,
              CASE WHEN a.views > 0 THEN (a.clicks::numeric / a.views) * 100 ELSE 0 END AS ctr
       FROM ads a LEFT JOIN users u ON u.id = a.created_by
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY a.created_at DESC`,
      params,
    );
    const { rows: totals } = await query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'active')::int AS active,
         COUNT(*) FILTER (WHERE status = 'paused')::int AS paused,
         COUNT(*) FILTER (WHERE status = 'stopped')::int AS stopped,
         COALESCE(SUM(views),0)::bigint AS views,
         COALESCE(SUM(clicks),0)::bigint AS clicks,
         COALESCE(SUM(spend),0) AS spend,
         COALESCE(SUM(budget_cap),0) AS budget
       FROM ads`,
    );
    const t = totals[0];
    res.json({
      items: rows.map(adminAd),
      kpis: {
        active: Number(t.active),
        paused: Number(t.paused),
        stopped: Number(t.stopped),
        views: Number(t.views),
        clicks: Number(t.clicks),
        ctr: Number(t.views) ? ((Number(t.clicks) / Number(t.views)) * 100).toFixed(2) : '0.00',
        spend: t.spend,
        budget: t.budget,
      },
    });
  }),
);

router.post(
  '/ads',
  requirePermission('ads:manage'),
  upload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'thumbnail', maxCount: 1 },
  ]),
  h(async (req, res) => {
    const body = adSchema.parse(req.body || {});
    const videoFile = req.files?.video?.[0];
    const thumbFile = req.files?.thumbnail?.[0];
    const videoUrl = videoFile ? `/uploads/${videoFile.filename}` : body.videoUrl || '';
    if (!videoUrl) throw new ApiError(400, 'VIDEO_REQUIRED', 'Upload an ad video or provide a video URL.');
    if (!/^(https?:\/\/|\/uploads\/)/.test(videoUrl)) {
      throw new ApiError(400, 'INVALID_VIDEO_URL', 'Video must be an https URL or uploaded file.');
    }
    if (body.ctaUrl && !/^https?:\/\//.test(body.ctaUrl)) {
      throw new ApiError(400, 'INVALID_CTA', 'CTA must be an https URL.');
    }
    const reward = parseMoneyText(body.rewardEfy, { min: '0.01', max: '1000', label: 'Reward' });
    const budget = parseMoneyText(body.budgetCap, { min: String(reward), max: '10000000', label: 'Budget' });
    let feePercent = null;
    if (body.platformFeePercent !== undefined && body.platformFeePercent !== null && body.platformFeePercent !== '') {
      feePercent = parseMoneyText(body.platformFeePercent, { min: '0', max: '100', label: 'Fee percent' }).toFixed(2);
    }
    const adId = uuid();
    const slots = parseAdSlots(body.slots || slotsFromPlacement(body.placement));
    const placement = placementFromSlots(slots);
    await withTx(async (client) => {
      await client.query(
        `INSERT INTO ads
          (id, advertiser_id, advertiser, title, description, video_url, thumbnail_url, cta_url,
           phase, placement, slot_feed, slot_reels, slot_watch, slot_boost, reward_efy, platform_fee_percent,
           daily_quota_per_user, avg_timer_seconds, budget_cap, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
        [
          adId, null, body.advertiser, body.title, body.description || '', videoUrl,
          thumbFile ? `/uploads/${thumbFile.filename}` : null, body.ctaUrl || null, body.phase,
          placement, slots.feed, slots.reels, slots.watch, slots.boost, money(reward), feePercent,
          body.dailyQuotaPerUser, body.avgTimerSeconds, money(budget), body.status, req.user.id,
        ],
      );
      await audit(client, req, 'ad.create', 'ad', adId, null, {
        title: body.title,
        advertiser: body.advertiser,
        phase: body.phase,
        reward: money(reward),
      });
    });
    const { rows } = await query(
      `SELECT a.*, u.username AS created_by_username,
              CASE WHEN a.views > 0 THEN (a.clicks::numeric / a.views) * 100 ELSE 0 END AS ctr
       FROM ads a LEFT JOIN users u ON u.id = a.created_by WHERE a.id = $1`,
      [adId],
    );
    res.status(201).json({ ad: adminAd(rows[0]) });
  }),
);

router.patch(
  '/ads/:id',
  requirePermission('ads:manage'),
  h(async (req, res) => {
    const body = z
      .object({
        title: z.string().trim().min(3).max(120).optional(),
        advertiser: z.string().trim().min(2).max(80).optional(),
        description: z.string().trim().max(300).optional(),
        phase: z.coerce.number().int().min(1).max(2).optional(),
        placement: z.enum(['feed', 'watch', 'both']).optional(),
        slots: adSlotsField.optional(),
        rewardEfy: z.union([z.string(), z.number()]).optional(),
        platformFeePercent: z.union([z.string(), z.number(), z.null()]).optional(),
        dailyQuotaPerUser: z.coerce.number().int().min(1).max(100).optional(),
        avgTimerSeconds: z.coerce.number().int().min(5).max(180).optional(),
        budgetCap: z.union([z.string(), z.number()]).optional(),
        ctaUrl: z.string().trim().max(500).nullable().optional(),
        status: z.enum(['active', 'paused', 'stopped', 'draft']).optional(),
        videoUrl: z.string().trim().max(1200).optional(),
      })
      .parse(req.body);

    const result = await withTx(async (client) => {
      const { rows } = await client.query('SELECT * FROM ads WHERE id = $1 FOR UPDATE', [req.params.id]);
      const ad = rows[0];
      if (!ad) throw new ApiError(404, 'AD_NOT_FOUND', 'Ad not found.');
      const sets = [];
      const params = [];
      const after = {};
      const setField = (column, value, camel) => {
        params.push(value);
        sets.push(`${column} = $${params.length}`);
        after[camel] = value;
      };
      if (body.title !== undefined) setField('title', body.title, 'title');
      if (body.advertiser !== undefined) setField('advertiser', body.advertiser, 'advertiser');
      if (body.description !== undefined) setField('description', body.description, 'description');
      if (body.phase !== undefined) setField('phase', body.phase, 'phase');
      if (body.slots !== undefined) {
        const slots = parseAdSlots(body.slots);
        setField('slot_feed', slots.feed, 'slots');
        setField('slot_reels', slots.reels, 'slots');
        setField('slot_watch', slots.watch, 'slots');
        setField('slot_boost', slots.boost, 'slots');
        setField('placement', placementFromSlots(slots), 'placement');
      } else if (body.placement !== undefined) {
        const slots = slotsFromPlacement(body.placement);
        setField('placement', body.placement, 'placement');
        setField('slot_feed', slots.feed, 'slots');
        setField('slot_reels', slots.reels, 'slots');
        setField('slot_watch', slots.watch, 'slots');
        setField('slot_boost', slots.boost, 'slots');
      }
      if (body.rewardEfy !== undefined) {
        setField('reward_efy', money(parseMoneyText(body.rewardEfy, { min: '0.01', max: '1000', label: 'Reward' })), 'rewardEfy');
      }
      if (body.platformFeePercent !== undefined) {
        setField(
          'platform_fee_percent',
          body.platformFeePercent === null || body.platformFeePercent === ''
            ? null
            : parseMoneyText(body.platformFeePercent, { min: '0', max: '100', label: 'Fee percent' }).toFixed(2),
          'platformFeePercent',
        );
      }
      if (body.dailyQuotaPerUser !== undefined) setField('daily_quota_per_user', body.dailyQuotaPerUser, 'dailyQuotaPerUser');
      if (body.avgTimerSeconds !== undefined) setField('avg_timer_seconds', body.avgTimerSeconds, 'avgTimerSeconds');
      if (body.budgetCap !== undefined) {
        setField('budget_cap', money(parseMoneyText(body.budgetCap, { min: '0.01', max: '10000000', label: 'Budget' })), 'budgetCap');
      }
      if (body.ctaUrl !== undefined) setField('cta_url', body.ctaUrl || null, 'ctaUrl');
      if (body.status !== undefined) setField('status', body.status, 'status');
      if (body.videoUrl !== undefined) {
        if (!/^(https?:\/\/|\/uploads\/)/.test(body.videoUrl)) {
          throw new ApiError(400, 'INVALID_VIDEO_URL', 'Video must be an https URL or uploaded file.');
        }
        setField('video_url', body.videoUrl, 'videoUrl');
      }
      if (!sets.length) throw new ApiError(400, 'NO_CHANGES', 'Nothing to update.');
      params.push(req.params.id);
      const { rows: updated } = await client.query(
        `UPDATE ads SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length} RETURNING *`,
        params,
      );
      await audit(client, req, 'ad.update', 'ad', req.params.id, {
        status: ad.status,
        title: ad.title,
        rewardEfy: ad.reward_efy,
      }, after);
      return updated[0];
    });
    const { rows } = await query(
      `SELECT a.*, u.username AS created_by_username,
              CASE WHEN a.views > 0 THEN (a.clicks::numeric / a.views) * 100 ELSE 0 END AS ctr
       FROM ads a LEFT JOIN users u ON u.id = a.created_by WHERE a.id = $1`,
      [req.params.id],
    );
    res.json({ ad: adminAd(rows[0]) });
  }),
);

router.get(
  '/posts',
  requirePermission('content:moderate'),
  h(async (req, res) => {
    const filter = String(req.query.filter || 'all');
    const where = filter === 'removed' ? "WHERE p.status = 'removed'" : '';
    const { rows } = await query(
      `SELECT p.id, p.type, p.caption, p.is_adult, p.status, p.views, p.created_at,
              u.username, u.display_name, u.avatar_color
       FROM posts p JOIN users u ON u.id = p.user_id
       ${where}
       ORDER BY p.created_at DESC LIMIT 40`,
    );
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        type: r.type,
        caption: r.caption,
        isAdult: r.is_adult,
        status: r.status,
        views: Number(r.views),
        createdAt: r.created_at,
        author: { username: r.username, displayName: r.display_name, avatarColor: r.avatar_color },
      })),
    });
  }),
);

router.patch(
  '/posts/:id',
  requirePermission('content:moderate'),
  h(async (req, res) => {
    const body = z
      .object({
        status: z.enum(['published', 'removed']),
      })
      .strict()
      .parse(req.body);
    await withTx(async (client) => {
      const { rows } = await client.query('SELECT * FROM posts WHERE id = $1 FOR UPDATE', [req.params.id]);
      const post = rows[0];
      if (!post) throw new ApiError(404, 'POST_NOT_FOUND', 'Post not found.');
      await client.query('UPDATE posts SET status = $1 WHERE id = $2', [body.status, req.params.id]);
      await client.query(
        `UPDATE hashtags h SET post_count =
          (SELECT COUNT(*)::int FROM post_hashtags ph JOIN posts p2 ON p2.id = ph.post_id
           WHERE ph.hashtag_id = h.id AND p2.status = 'published')
         WHERE h.id IN (SELECT hashtag_id FROM post_hashtags WHERE post_id = $1)`,
        [req.params.id],
      );
      await audit(client, req, 'content.moderate', 'post', req.params.id, {
        isAdult: post.is_adult, status: post.status,
      }, body);
    });
    res.json({ ok: true });
  }),
);

router.get(
  '/creator-applications',
  requirePermission('member:manage'),
  h(async (req, res) => {
    const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
    const settings = await getPlatformSettings();
    const { rows } = await query(
      `SELECT ca.*, u.username, u.display_name, u.avatar_url, u.avatar_color,
              u.account_type, u.monetization_verified,
              (SELECT COALESCE(SUM(p.views), 0)::bigint FROM posts p
                WHERE p.user_id = ca.user_id AND p.status = 'published') AS total_views,
              (SELECT COUNT(*)::int FROM post_engagements e JOIN posts p ON p.id = e.post_id
                WHERE p.user_id = ca.user_id AND p.status = 'published' AND e.kind = 'like') AS total_likes,
              (SELECT COUNT(*)::int FROM follows f WHERE f.following_id = ca.user_id) AS total_followers,
              (SELECT COUNT(*)::int FROM referrals r
                WHERE r.referrer_id = ca.user_id AND r.status = 'completed') AS total_referrals
       FROM creator_applications ca JOIN users u ON u.id = ca.user_id
       WHERE ca.status = $1
       ORDER BY ca.created_at DESC LIMIT 100`,
      [status],
    );
    res.json({
      items: rows.map((row) => ({
        id: row.id,
        status: row.status,
        fullName: row.full_name,
        category: row.category,
        socialLink: row.social_link,
        audience: row.audience,
        pitch: row.pitch,
        note: row.review_note,
        reviewedAt: row.reviewed_at,
        createdAt: row.created_at,
        totalViews: Number(row.total_views || 0),
        totalLikes: Number(row.total_likes || 0),
        totalFollowers: Number(row.total_followers || 0),
        totalReferrals: Number(row.total_referrals || 0),
        user: {
          id: row.user_id,
          username: row.username,
          displayName: row.display_name,
          avatarUrl: row.avatar_url,
          avatarColor: row.avatar_color,
          accountType: row.account_type,
          monetizationVerified: row.monetization_verified,
        },
      })),
      status,
      requirements: {
        minViews: Number(settings.creator_min_views ?? 1000),
        minLikes: Number(settings.creator_min_likes ?? 50),
        minFollowers: Number(settings.creator_min_followers ?? 100),
        minReferrals: Number(settings.creator_min_referrals ?? 5),
      },
    });
  }),
);

router.patch(
  '/creator-applications/:id',
  requirePermission('member:manage'),
  h(async (req, res) => {
    const body = z
      .object({
        action: z.enum(['approve', 'reject']),
        note: z.string().trim().max(300).default(''),
      })
      .parse(req.body);
    const outcome = await withTx(async (client) => {
      const { rows } = await client.query(
        'SELECT * FROM creator_applications WHERE id = $1 FOR UPDATE',
        [req.params.id],
      );
      const application = rows[0];
      if (!application) throw new ApiError(404, 'APPLICATION_NOT_FOUND', 'Creator application not found.');
      if (application.status !== 'pending') {
        throw new ApiError(409, 'ALREADY_REVIEWED', 'This application was already reviewed.');
      }
      const status = body.action === 'approve' ? 'approved' : 'rejected';
      await client.query(
        `UPDATE creator_applications SET status = $2, review_note = $3,
           reviewed_by = $4, reviewed_at = now() WHERE id = $1`,
        [application.id, status, body.note, req.user.id],
      );
      if (status === 'approved') {
        await client.query(
          `UPDATE users SET monetization_verified = TRUE,
             account_type = CASE WHEN account_type = 'user' THEN 'creator' ELSE account_type END
           WHERE id = $1`,
          [application.user_id],
        );
        clearAuthCache(application.user_id);
      }
      await audit(client, req, `creator.${status}`, 'user', application.user_id,
        { status: application.status }, { status, note: body.note });
      return { id: application.id, status };
    });
    res.json({ application: outcome });
  }),
);

function mapPayment(row) {
  const currency = row.type.startsWith('diamond_') || row.currency === 'diamond' ? 'diamond' : 'efy';
  return {
    id: row.id,
    type: row.type,
    currency,
    amount: row.amount,
    status: row.status,
    note: row.note,
    meta: row.meta,
    createdAt: row.created_at,
    user: {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      avatarColor: row.avatar_color,
      balance: row.balance,
      diamondBalance: row.balance_diamond,
    },
  };
}

const PAYMENT_TYPES = ['deposit', 'withdrawal', 'diamond_deposit', 'diamond_withdrawal'];

router.get(
  '/payments',
  requirePermission('settings:withdrawal'),
  h(async (req, res) => {
    const status = ['pending', 'completed', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
    const type = ['deposit', 'withdrawal', 'diamond'].includes(req.query.type) ? req.query.type : null;
    const params = [status];
    let where = "t.type IN ('deposit','withdrawal','diamond_deposit','diamond_withdrawal') AND t.status = $1";
    if (type === 'deposit') {
      where += " AND t.type IN ('deposit','diamond_deposit')";
    } else if (type === 'withdrawal') {
      where += " AND t.type IN ('withdrawal','diamond_withdrawal')";
    } else if (type === 'diamond') {
      where += " AND t.type IN ('diamond_deposit','diamond_withdrawal')";
    }
    const { rows } = await query(
      `SELECT t.*, u.username, u.display_name, u.avatar_url, u.avatar_color, w.balance, w.balance_diamond
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN wallets w ON w.user_id = t.user_id
       WHERE ${where}
       ORDER BY t.created_at DESC LIMIT 100`,
      params,
    );
    const { rows: sums } = await query(
      `SELECT
         COUNT(*) FILTER (WHERE type = 'deposit' AND status = 'pending')::int AS dep_count,
         COALESCE(SUM(amount) FILTER (WHERE type = 'deposit' AND status = 'pending'), 0) AS dep_total,
         COUNT(*) FILTER (WHERE type = 'withdrawal' AND status = 'pending')::int AS wd_count,
         COALESCE(SUM(amount) FILTER (WHERE type = 'withdrawal' AND status = 'pending'), 0) AS wd_total,
         COUNT(*) FILTER (WHERE type = 'diamond_deposit' AND status = 'pending')::int AS ddep_count,
         COALESCE(SUM(amount) FILTER (WHERE type = 'diamond_deposit' AND status = 'pending'), 0) AS ddep_total,
         COUNT(*) FILTER (WHERE type = 'diamond_withdrawal' AND status = 'pending')::int AS dwd_count,
         COALESCE(SUM(amount) FILTER (WHERE type = 'diamond_withdrawal' AND status = 'pending'), 0) AS dwd_total,
         COUNT(*) FILTER (WHERE status = 'completed' AND created_at >= CURRENT_DATE)::int AS approved_today
       FROM transactions WHERE type IN ('deposit','withdrawal','diamond_deposit','diamond_withdrawal')`,
    );
    res.json({
      items: rows.map(mapPayment),
      status,
      summary: {
        pendingDeposits: { count: Number(sums[0].dep_count), total: sums[0].dep_total },
        pendingWithdrawals: { count: Number(sums[0].wd_count), total: sums[0].wd_total },
        pendingDiamondDeposits: { count: Number(sums[0].ddep_count), total: sums[0].ddep_total },
        pendingDiamondWithdrawals: { count: Number(sums[0].dwd_count), total: sums[0].dwd_total },
        approvedToday: Number(sums[0].approved_today),
      },
    });
  }),
);

router.patch(
  '/payments/:id',
  requirePermission('settings:withdrawal'),
  h(async (req, res) => {
    const body = z
      .object({
        action: z.enum(['approve', 'reject']),
        note: z.string().trim().max(300).default(''),
      })
      .parse(req.body);
    const outcome = await withTx(async (client) => {
      const { rows } = await client.query(
        'SELECT * FROM transactions WHERE id = $1 FOR UPDATE',
        [req.params.id],
      );
      const payment = rows[0];
      if (!payment || !PAYMENT_TYPES.includes(payment.type)) {
        throw new ApiError(404, 'PAYMENT_NOT_FOUND', 'Payment request not found.');
      }
      if (payment.status !== 'pending') {
        throw new ApiError(409, 'ALREADY_REVIEWED', 'This payment was already reviewed.');
      }
      const isDiamond = payment.type === 'diamond_deposit' || payment.type === 'diamond_withdrawal' || payment.currency === 'diamond';
      const isDeposit = payment.type === 'deposit' || payment.type === 'diamond_deposit';
      let status = 'completed';
      if (body.action === 'approve') {
        if (isDeposit) {
          const column = isDiamond ? 'balance_diamond' : 'balance';
          const { rows: wallets } = await client.query(
            `UPDATE wallets SET ${column} = ${column} + $2 WHERE user_id = $1 RETURNING ${column}`,
            [payment.user_id, payment.amount],
          );
          if (!wallets[0]) throw new ApiError(400, 'WALLET_MISSING', 'This member has no wallet to credit.');
        }
      } else {
        status = 'rejected';
        if (!isDeposit) {
          await creditWallet(client, {
            userId: payment.user_id,
            amount: payment.amount,
            type: isDiamond ? 'diamond_withdrawal_refund' : 'withdrawal_refund',
            currency: isDiamond ? 'diamond' : 'efy',
            referenceType: isDiamond ? 'diamond_withdrawal' : 'withdrawal',
            referenceId: payment.id,
            note: `Refund for rejected ${isDiamond ? 'Diamond ' : ''}withdrawal #${payment.id.slice(0, 8)}`,
            meta: { refundOf: payment.id, reviewNote: body.note },
          });
        }
      }
      const reviewNote = body.note ? ` · ${body.action} note: ${body.note}` : '';
      const { rows: updated } = await client.query(
        `UPDATE transactions SET status = $2, note = COALESCE(note, '') || $3 WHERE id = $1 RETURNING *`,
        [payment.id, status, reviewNote],
      );
      await audit(client, req, `payment.${body.action}`, 'transaction', payment.id,
        { status: payment.status, type: payment.type, amount: payment.amount },
        { status, note: body.note });
      return updated[0];
    });
    const isDiamondOut = outcome.type === 'diamond_deposit' || outcome.type === 'diamond_withdrawal';
    const amountText = `${money(dec(outcome.amount))} ${isDiamondOut ? 'Diamond EFY' : 'EFY'}`;
    const isDepositOut = outcome.type === 'deposit' || outcome.type === 'diamond_deposit';
    let pushTitle;
    let pushBody;
    if (isDepositOut) {
      if (outcome.status === 'completed') {
        pushTitle = isDiamondOut ? 'Diamond recharge approved' : 'Deposit approved';
        pushBody = `${amountText} was added to your wallet.`;
      } else {
        pushTitle = isDiamondOut ? 'Diamond recharge rejected' : 'Deposit reject';
        pushBody = `${amountText} recharge was not approved.`;
      }
    } else if (outcome.status === 'completed') {
      pushTitle = isDiamondOut ? 'Diamond withdrawal approved' : 'Withdrawal approved';
      pushBody = `${amountText} has been sent to you.`;
    } else {
      pushTitle = isDiamondOut ? 'Diamond withdrawal rejected' : 'Withdrawal rejected';
      pushBody = `${amountText} was refunded to your wallet.`;
    }
    queuePush(outcome.user_id, { type: 'wallet', title: pushTitle, body: pushBody, url: '/wallet' });
    res.json({ payment: { id: outcome.id, type: outcome.type, status: outcome.status } });
  }),
);

function mapPaymentService(row) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    accountTitle: row.account_title || '',
    accountNumber: row.account_number || '',
    instructions: row.instructions || '',
    enabled: Boolean(row.enabled),
    depositEnabled: Boolean(row.deposit_enabled),
    withdrawEnabled: Boolean(row.withdraw_enabled),
    ready: Boolean(String(row.account_title || '').trim() && String(row.account_number || '').trim()),
    sortOrder: Number(row.sort_order || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const paymentServiceFields = {
  name: z.string().trim().min(2).max(40),
  kind: z.enum(['mobile_wallet', 'bank', 'other']),
  accountTitle: z.string().trim().max(80),
  accountNumber: z.string().trim().max(80),
  instructions: z.string().trim().max(300),
  enabled: z.boolean(),
  depositEnabled: z.boolean(),
  withdrawEnabled: z.boolean(),
};

const paymentServiceCreateSchema = z.object({
  name: paymentServiceFields.name,
  kind: paymentServiceFields.kind.default('mobile_wallet'),
  accountTitle: paymentServiceFields.accountTitle.default(''),
  accountNumber: paymentServiceFields.accountNumber.default(''),
  instructions: paymentServiceFields.instructions.default(''),
  enabled: paymentServiceFields.enabled.default(true),
  depositEnabled: paymentServiceFields.depositEnabled.default(true),
  withdrawEnabled: paymentServiceFields.withdrawEnabled.default(true),
});

const paymentServicePatchSchema = z.object(paymentServiceFields).partial();

async function assertServiceNameFree(name, excludeId = null) {
  const params = [name];
  let sql = 'SELECT id FROM payment_services WHERE LOWER(name) = LOWER($1)';
  if (excludeId) {
    params.push(excludeId);
    sql += ' AND id <> $2';
  }
  const { rows } = await query(`${sql} LIMIT 1`, params);
  if (rows[0]) throw new ApiError(409, 'SERVICE_NAME_TAKEN', 'A payment service with this name already exists.');
}

router.get(
  '/payment-services',
  requirePermission('settings:withdrawal'),
  h(async (_req, res) => {
    const { rows } = await query('SELECT * FROM payment_services ORDER BY sort_order, created_at');
    res.json({ items: rows.map(mapPaymentService) });
  }),
);

router.post(
  '/payment-services',
  requirePermission('settings:withdrawal'),
  h(async (req, res) => {
    const body = paymentServiceCreateSchema.parse(req.body || {});
    await assertServiceNameFree(body.name);
    const created = await withTx(async (client) => {
      const { rows: orderRows } = await client.query(
        'SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM payment_services',
      );
      const id = uuid();
      const { rows } = await client.query(
        `INSERT INTO payment_services
          (id, name, kind, account_title, account_number, instructions, enabled, deposit_enabled, withdraw_enabled, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING *`,
        [
          id,
          body.name,
          body.kind,
          body.accountTitle,
          body.accountNumber,
          body.instructions,
          body.enabled,
          body.depositEnabled,
          body.withdrawEnabled,
          Number(orderRows[0].next),
        ],
      );
      await audit(client, req, 'payment_service.create', 'payment_service', id, null, {
        name: body.name,
        kind: body.kind,
        enabled: body.enabled,
      });
      return rows[0];
    });
    res.status(201).json({ service: mapPaymentService(created) });
  }),
);

router.patch(
  '/payment-services/:id',
  requirePermission('settings:withdrawal'),
  h(async (req, res) => {
    const body = paymentServicePatchSchema.parse(req.body || {});
    const entries = Object.entries(body).filter(([, value]) => value !== undefined);
    if (!entries.length) throw new ApiError(400, 'NO_CHANGES', 'No changes supplied.');
    const columns = {
      name: 'name',
      kind: 'kind',
      accountTitle: 'account_title',
      accountNumber: 'account_number',
      instructions: 'instructions',
      enabled: 'enabled',
      depositEnabled: 'deposit_enabled',
      withdrawEnabled: 'withdraw_enabled',
    };
    const updated = await withTx(async (client) => {
      const { rows: currentRows } = await client.query(
        'SELECT * FROM payment_services WHERE id::text = $1 FOR UPDATE',
        [req.params.id],
      );
      const current = currentRows[0];
      if (!current) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'Payment service not found.');
      if (body.name !== undefined && body.name.toLowerCase() !== String(current.name).toLowerCase()) {
        const { rows: clash } = await client.query(
          'SELECT id FROM payment_services WHERE LOWER(name) = LOWER($1) AND id <> $2 LIMIT 1',
          [body.name, current.id],
        );
        if (clash[0]) throw new ApiError(409, 'SERVICE_NAME_TAKEN', 'A payment service with this name already exists.');
      }
      const assignments = [];
      const params = [];
      for (const [key, value] of entries) {
        params.push(value);
        assignments.push(`${columns[key]} = $${params.length}`);
      }
      params.push(current.id);
      const { rows } = await client.query(
        `UPDATE payment_services SET ${assignments.join(', ')}, updated_at = now()
         WHERE id = $${params.length} RETURNING *`,
        params,
      );
      await audit(client, req, 'payment_service.update', 'payment_service', current.id,
        { name: current.name, enabled: current.enabled, depositEnabled: current.deposit_enabled, withdrawEnabled: current.withdraw_enabled },
        body);
      return rows[0];
    });
    res.json({ service: mapPaymentService(updated) });
  }),
);

router.delete(
  '/payment-services/:id',
  requirePermission('settings:withdrawal'),
  h(async (req, res) => {
    const removed = await withTx(async (client) => {
      const { rows } = await client.query(
        'SELECT * FROM payment_services WHERE id::text = $1 FOR UPDATE',
        [req.params.id],
      );
      if (!rows[0]) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'Payment service not found.');
      await client.query('DELETE FROM payment_services WHERE id = $1', [rows[0].id]);
      await audit(client, req, 'payment_service.delete', 'payment_service', rows[0].id, {
        name: rows[0].name,
        kind: rows[0].kind,
      }, null);
      return rows[0];
    });
    res.json({ ok: true, id: removed.id });
  }),
);

router.get(
  '/prelaunch',
  requirePermission('member:manage'),
  h(async (_req, res) => {
    const [{ rows }, count] = await Promise.all([
      query(
        `SELECT id, username, contact, address, created_at
         FROM prelaunch_accounts ORDER BY created_at DESC LIMIT 300`,
      ),
      query('SELECT COUNT(*)::int AS c FROM prelaunch_accounts'),
    ]);
    res.json({
      total: Number(count.rows[0].c),
      items: rows.map((row) => ({
        id: row.id,
        username: row.username,
        contact: row.contact,
        address: row.address,
        createdAt: row.created_at,
      })),
    });
  }),
);

router.get(
  '/members',
  requirePermission('member:manage'),
  h(async (req, res) => {
    const search = String(req.query.search || '').trim().slice(0, 60).toLowerCase();
    const params = [];
    let where = 'u.sentinel_role IS NULL';
    if (search) {
      params.push(`%${search}%`);
      where = `u.sentinel_role IS NULL AND (LOWER(u.username) LIKE $1 OR LOWER(u.display_name) LIKE $1 OR LOWER(u.email) LIKE $1
                OR u.mobile LIKE $1 OR u.id::text LIKE $1 OR u.user_code::text LIKE $1)`;
    }
    params.push(Math.min(100, Math.max(1, Number(req.query.limit) || 60)));
    const { rows } = await query(
      `SELECT u.id, u.user_code, u.username, u.display_name, u.email, u.mobile, u.role, u.account_type,
              u.status, u.monetization_verified, u.is_vip, u.daily_ad_limit, u.created_at,
              u.warnings_count, u.suspension_count, u.suspended_until, u.suspend_reason,
              u.last_warning, u.last_warning_at,
              u.level_id, l.name AS level_name,
              w.balance,
              (SELECT COUNT(*)::int FROM follows f WHERE f.following_id = u.id) AS followers
       FROM users u
       LEFT JOIN wallets w ON w.user_id = u.id
       LEFT JOIN user_levels l ON l.id = u.level_id
       WHERE ${where}
       ORDER BY u.created_at DESC LIMIT $${params.length}`,
      params,
    );
    res.json({
      items: rows.map((row) => ({
        id: row.id,
        code: row.user_code == null ? null : Number(row.user_code),
        username: row.username,
        displayName: row.display_name,
        email: row.email,
        mobile: row.mobile,
        role: row.role,
        roleLabel: ROLE_LABELS[row.role] || 'Member',
        accountType: row.account_type,
        status: row.status,
        monetizationVerified: row.monetization_verified,
        isVip: Boolean(row.is_vip),
        levelId: row.level_id === null || row.level_id === undefined ? null : Number(row.level_id),
        levelName: row.level_name || null,
        dailyAdLimit: row.daily_ad_limit === null || row.daily_ad_limit === undefined
          ? null
          : Number(row.daily_ad_limit),
        createdAt: row.created_at,
        balance: row.balance ?? '0',
        followers: Number(row.followers || 0),
        warnings: Number(row.warnings_count || 0),
        suspensions: Number(row.suspension_count || 0),
        suspendedUntil: row.suspended_until || null,
        suspendReason: row.suspend_reason || '',
        lastWarning: row.last_warning || '',
        lastWarningAt: row.last_warning_at || null,
      })),
      total: rows.length,
      roles: [
        { value: 'USER', label: 'Member' },
        ...Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label })),
      ],
    });
  }),
);

router.get(
  '/members/:id',
  requirePermission('member:manage'),
  h(async (req, res) => {
    const { rows } = await query(
      `SELECT u.id, u.user_code, u.username, u.display_name, u.email, u.signup_ip, u.mobile, u.role, u.account_type,
              u.status, u.monetization_verified, u.is_vip, u.daily_ad_limit, u.created_at,
              u.avatar_url, u.avatar_color, u.bio, u.website, u.xp, u.streak_days,
              u.wallet_unlock_override, u.dual_otp_verified, u.email_verified_at, u.mobile_verified_at,
              u.warnings_count, u.suspension_count, u.suspended_until, u.suspend_reason,
              u.last_warning, u.last_warning_at, u.referred_by,
              u.level_id, l.name AS level_name, l.level_number,
              w.address AS wallet_address, w.balance
       FROM users u
       LEFT JOIN wallets w ON w.user_id = u.id
       LEFT JOIN user_levels l ON l.id = u.level_id
       WHERE u.id::text = $1 AND u.sentinel_role IS NULL LIMIT 1`,
      [req.params.id],
    );
    const row = rows[0];
    if (!row) throw new ApiError(404, 'USER_NOT_FOUND', 'Member not found.');
    const settings = await getPlatformSettings();
    const [
      stats, levelStats, levels, unlock, walletSummary, withdrawals, txs, appRows, unsubRows,
    ] = await Promise.all([
      query(
        `SELECT
           (SELECT COUNT(*)::int FROM follows f WHERE f.following_id = u.id) AS followers,
           (SELECT COUNT(*)::int FROM follows f WHERE f.follower_id = u.id) AS following,
           (SELECT COUNT(*)::int FROM posts p WHERE p.user_id = u.id AND p.status = 'published') AS uploads,
           (SELECT COUNT(*)::int FROM posts p WHERE p.user_id = u.id AND p.type = 'reel' AND p.status = 'published') AS reels,
           (SELECT COUNT(*)::int FROM posts p WHERE p.user_id = u.id AND p.type = 'post' AND p.status = 'published') AS photos,
           (SELECT COALESCE(SUM(p.views), 0)::bigint FROM posts p WHERE p.user_id = u.id AND p.status = 'published') AS views,
           (SELECT COUNT(*)::int FROM post_engagements pe JOIN posts p ON p.id = pe.post_id
             WHERE p.user_id = u.id AND pe.kind = 'like') AS likes
         FROM users u WHERE u.id = $1`,
        [row.id],
      ),
      getUserLevelStats(null, row.id),
      loadLevels(),
      walletUnlockStatus(row.id, settings),
      query(
        `SELECT
           COALESCE(SUM(CASE WHEN type = 'ad_reward' THEN amount END), 0) AS ads_earned,
           COALESCE(SUM(CASE WHEN type IN ('referral_bonus', 'referral_commission') THEN amount END), 0) AS referral_earned,
           COALESCE(SUM(CASE WHEN type = 'p2p_receive' THEN amount END), 0) AS p2p_in,
           COALESCE(SUM(CASE WHEN type = 'p2p_send' THEN amount END), 0) AS p2p_out,
           COALESCE(SUM(CASE WHEN type = 'deposit' AND status = 'completed' THEN amount END), 0) AS deposited,
           COALESCE(SUM(CASE WHEN type = 'withdrawal' AND status = 'completed' THEN amount END), 0) AS withdrawn,
           COALESCE(SUM(CASE WHEN status = 'pending' AND type = 'withdrawal' THEN amount END), 0) AS pending_withdrawals,
           COALESCE(SUM(CASE WHEN status = 'pending' AND type = 'deposit' THEN amount END), 0) AS pending_deposits,
           COALESCE(SUM(fee), 0) AS fees_paid
         FROM transactions WHERE user_id = $1`,
        [row.id],
      ),
      query(
        `SELECT * FROM transactions WHERE user_id = $1 AND type = 'withdrawal'
         ORDER BY created_at DESC LIMIT 20`,
        [row.id],
      ),
      query(
        `SELECT * FROM transactions WHERE user_id = $1
         ORDER BY created_at DESC LIMIT 12`,
        [row.id],
      ),
      query(
        `SELECT * FROM creator_applications WHERE user_id = $1
         ORDER BY created_at DESC LIMIT 1`,
        [row.id],
      ),
      query('SELECT 1 FROM email_unsubscribes WHERE email = LOWER($1) LIMIT 1', [row.email]),
    ]);
    const s = stats.rows[0] || {};
    const xp = Number(row.xp || 0);
    const baseStats = { ...levelStats, xp };
    const wallet = walletSummary.rows[0] || {};
    const application = appRows.rows[0] || null;
    res.json({
      member: {
        id: row.id,
        code: row.user_code == null ? null : Number(row.user_code),
        username: row.username,
        displayName: row.display_name,
        email: row.email,
        signupIp: row.signup_ip || null,
        mobile: row.mobile,
        role: row.role,
        roleLabel: ROLE_LABELS[row.role] || 'Member',
        accountType: row.account_type,
        status: row.status,
        monetizationVerified: row.monetization_verified,
        isVip: Boolean(row.is_vip),
        walletUnlockOverride: row.wallet_unlock_override,
        dailyAdLimit: row.daily_ad_limit === null || row.daily_ad_limit === undefined
          ? null
          : Number(row.daily_ad_limit),
        createdAt: row.created_at,
        avatarUrl: row.avatar_url || null,
        avatarColor: row.avatar_color || '#F43F5E',
        bio: row.bio || '',
        website: row.website || '',
        xp,
        streakDays: Number(row.streak_days || 0),
        dualOtpVerified: Boolean(row.dual_otp_verified),
        emailVerified: Boolean(row.email_verified_at),
        mobileVerified: Boolean(row.mobile_verified_at),
        levelId: row.level_id === null || row.level_id === undefined ? null : Number(row.level_id),
        levelName: row.level_name || null,
        levelNumber: row.level_number === null || row.level_number === undefined ? null : Number(row.level_number),
        walletAddress: row.wallet_address || null,
        balance: row.balance ?? '0',
        emailUnsubscribed: Boolean(unsubRows.rows[0]),
        referredById: row.referred_by || null,
        ...safetyView(row),
      },
      level: summarizeLevel(levels, baseStats),
      stats: {
        followers: Number(s.followers || 0),
        following: Number(s.following || 0),
        uploads: Number(s.uploads || 0),
        reels: Number(s.reels || 0),
        photos: Number(s.photos || 0),
        views: Number(s.views || 0),
        likes: Number(s.likes || 0),
        referrals: Number(levelStats.referrals || 0),
        days: Number(levelStats.days || 0),
        streak: Number(levelStats.streak || 0),
      },
      wallet: {
        balance: row.balance ?? '0',
        adsEarned: wallet.ads_earned ?? '0',
        referralEarned: wallet.referral_earned ?? '0',
        p2pIn: wallet.p2p_in ?? '0',
        p2pOut: wallet.p2p_out ?? '0',
        deposited: wallet.deposited ?? '0',
        withdrawn: wallet.withdrawn ?? '0',
        pendingWithdrawals: wallet.pending_withdrawals ?? '0',
        pendingDeposits: wallet.pending_deposits ?? '0',
        feesPaid: wallet.fees_paid ?? '0',
      },
      unlock,
      withdrawals: withdrawals.rows.map(formatTx),
      transactions: txs.rows.map(formatTx),
      creatorApplication: application
        ? {
            id: application.id,
            status: application.status,
            fullName: application.full_name,
            category: application.category,
            socialLink: application.social_link,
            audience: application.audience,
            pitch: application.pitch,
            reviewNote: application.review_note,
            reviewedAt: application.reviewed_at,
            createdAt: application.created_at,
          }
        : null,
    });
  }),
);

const memberCreateSchema = z.object({
  displayName: z.string().trim().min(2).max(60),
  username: z.string().trim().min(3).max(24),
  email: z.string().trim().email().max(160),
  mobile: z.string().trim().min(7).max(20),
  password: z.string().min(8).max(72),
  role: z.enum(['USER', 'SUPER_ADMIN', 'AD_MANAGER_ADMIN', 'MODERATOR_ADMIN', 'FINANCE_ADMIN']).optional(),
  accountType: z.enum(['user', 'creator', 'brand']).optional(),
});

router.post(
  '/members',
  requirePermission('member:manage'),
  h(async (req, res) => {
    const body = memberCreateSchema.parse(req.body);
    const username = normalizeUsername(body.username);
    if (!isValidUsername(username)) {
      throw new ApiError(400, 'INVALID_USERNAME', 'Use 3–24 lowercase letters, numbers or underscores.');
    }
    const email = body.email.toLowerCase();
    const emailKeyValue = emailKey(email);
    const mobile = body.mobile.replace(/[\s-]/g, '');
    const { rows: existing } = await query(
      `SELECT username, email, mobile FROM users
       WHERE username = $1 OR LOWER(email) = $2 OR mobile = $3 OR email_key = $4 LIMIT 1`,
      [username, email, mobile, emailKeyValue],
    );
    if (existing[0]) {
      const field = existing[0].username === username
        ? 'username'
        : existing[0].email === email || emailKey(existing[0].email) === emailKeyValue ? 'email' : 'mobile';
      throw new ApiError(409, 'ACCOUNT_EXISTS', `This ${field} is already registered.`);
    }
    const passwordHash = await bcrypt.hash(body.password, 10);
    const id = uuid();
    const { rows: levelRows } = await query(
      'SELECT id FROM user_levels ORDER BY COALESCE(level_number, id) ASC, id ASC LIMIT 1',
    );
    const { rows: codeRows } = await query('SELECT COALESCE(MAX(user_code), 100000) + 1 AS next FROM users');
    const userCode = Number(codeRows[0].next);
    const role = body.role || 'USER';
    await withTx(async (client) => {
      await client.query(
        `INSERT INTO users
          (id, username, email, email_key, mobile, password_hash, display_name, avatar_color, account_type, role,
           level_id, xp, status, dual_otp_verified, mobile_verified_at, email_verified_at, user_code)
         VALUES ($1,$2,$3,$11,$4,$5,$6,'#F43F5E',$7,$8,$9,0,'active',TRUE, now(), now(),$10)`,
        [id, username, email, mobile, passwordHash, body.displayName, body.accountType || 'creator', role, levelRows[0]?.id || 1, userCode, emailKeyValue],
      );
      await client.query('INSERT INTO user_settings (user_id) VALUES ($1)', [id]);
      await client.query(
        'INSERT INTO wallets (user_id, address, balance) VALUES ($1,$2,0)',
        [id, generateWalletAddress()],
      );
      await audit(client, req, 'member.create', 'user', id, null, {
        username, email, role, accountType: body.accountType || 'creator',
      });
    });
    res.status(201).json({
      member: {
        id,
        code: userCode,
        username,
        displayName: body.displayName,
        email,
        mobile,
        role,
        roleLabel: ROLE_LABELS[role] || 'Member',
        status: 'active',
        dailyAdLimit: null,
        createdAt: new Date().toISOString(),
        balance: '0',
        followers: 0,
      },
    });
  }),
);

router.patch(
  '/members/:id',
  requirePermission('member:manage'),
  h(async (req, res) => {
    const body = z
      .object({
        displayName: z.string().trim().min(2).max(60).optional(),
        username: z.string().trim().min(3).max(24).optional(),
        email: z.string().trim().email().max(160).optional(),
        mobile: z.string().trim().min(7).max(20).optional(),
        password: z.string().min(8).max(72).optional(),
        role: z.enum(['USER', 'SUPER_ADMIN', 'AD_MANAGER_ADMIN', 'MODERATOR_ADMIN', 'FINANCE_ADMIN']).optional(),
        status: z.enum(['active', 'suspended']).optional(),
        dailyAdLimit: z
          .union([z.literal(null), z.coerce.number().int().min(-1).max(500)])
          .optional(),
        monetizationVerified: z.boolean().optional(),
        vip: z.boolean().optional(),
        walletUnlockOverride: z.boolean().optional(),
        marketingOptOut: z.boolean().optional(),
      })
      .parse(req.body);
    if (req.params.id === req.user.id && (body.status === 'suspended' || (body.role && body.role !== 'SUPER_ADMIN'))) {
      throw new ApiError(400, 'SELF_LOCKOUT', 'You cannot suspend or demote your own super admin account.');
    }
    const passwordHash = body.password ? await bcrypt.hash(body.password, 10) : null;
    const result = await withTx(async (client) => {
      const { rows } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
      const target = rows[0];
      if (!target) throw new ApiError(404, 'USER_NOT_FOUND', 'Member not found.');
      if (target.role === 'SUPER_ADMIN' && ((body.role && body.role !== 'SUPER_ADMIN') || body.status === 'suspended')) {
        const { rows: supers } = await client.query(
          "SELECT COUNT(*)::int AS c FROM users WHERE role = 'SUPER_ADMIN' AND status = 'active'",
        );
        if (Number(supers[0].c) <= 1) throw new ApiError(400, 'LAST_SUPER_ADMIN', 'At least one active super admin is required.');
      }
      const nextUsername = body.username ? normalizeUsername(body.username) : target.username;
      if (body.username && !isValidUsername(nextUsername)) {
        throw new ApiError(400, 'INVALID_USERNAME', 'Use 3–24 lowercase letters, numbers or underscores.');
      }
      const nextEmail = body.email ? body.email.toLowerCase() : target.email;
      const nextEmailKey = emailKey(nextEmail);
      const nextMobile = body.mobile ? body.mobile.replace(/[\s-]/g, '') : target.mobile;
      const { rows: clash } = await client.query(
        `SELECT username, email, mobile FROM users
         WHERE id <> $1 AND (username = $2 OR LOWER(email) = $3 OR mobile = $4 OR email_key = $5) LIMIT 1`,
        [target.id, nextUsername, nextEmail, nextMobile, nextEmailKey],
      );
      if (clash[0]) {
        const field = clash[0].username === nextUsername
          ? 'username'
          : clash[0].email === nextEmail || emailKey(clash[0].email) === nextEmailKey ? 'email' : 'mobile';
        throw new ApiError(409, 'ACCOUNT_EXISTS', `This ${field} is already registered.`);
      }
      const assignment = [];
      const params = [];
      const set = (column, value) => {
        params.push(value);
        assignment.push(`${column} = $${params.length}`);
      };
      if (body.displayName !== undefined) set('display_name', body.displayName);
      if (body.username !== undefined) set('username', nextUsername);
      if (body.email !== undefined) {
        set('email', nextEmail);
        set('email_key', nextEmailKey);
      }
      if (body.mobile !== undefined) set('mobile', nextMobile);
      if (body.role !== undefined) set('role', body.role);
      if (body.status !== undefined) set('status', body.status);
      if (body.status === 'active') {
        assignment.push('suspended_until = NULL', "suspend_reason = ''");
      } else if (body.status === 'suspended') {
        assignment.push('suspended_until = NULL');
      }
      if (body.dailyAdLimit !== undefined) set('daily_ad_limit', body.dailyAdLimit);
      if (body.monetizationVerified !== undefined) {
        set('monetization_verified', body.monetizationVerified);
        if (body.monetizationVerified) {
          assignment.push("account_type = CASE WHEN account_type = 'user' THEN 'creator' ELSE account_type END");
        }
      }
      if (body.vip !== undefined) set('is_vip', body.vip);
      if (body.walletUnlockOverride !== undefined) set('wallet_unlock_override', body.walletUnlockOverride);
      if (body.marketingOptOut !== undefined) {
        if (body.marketingOptOut) {
          await client.query(
            'INSERT INTO email_unsubscribes (email) VALUES (LOWER($1)) ON CONFLICT (email) DO NOTHING',
            [nextEmail],
          );
        } else {
          await client.query('DELETE FROM email_unsubscribes WHERE email = LOWER($1)', [nextEmail]);
        }
      }
      if (passwordHash) {
        set('password_hash', passwordHash);
        assignment.push('token_version = token_version + 1');
      }
      if (!assignment.length && body.marketingOptOut === undefined) {
        throw new ApiError(400, 'NO_CHANGES', 'Nothing to update.');
      }
      let row = {
        ...target,
        username: nextUsername,
        email: nextEmail,
        mobile: nextMobile,
        display_name: body.displayName ?? target.display_name,
        role: body.role ?? target.role,
        status: body.status ?? target.status,
        daily_ad_limit: body.dailyAdLimit !== undefined ? body.dailyAdLimit : target.daily_ad_limit,
        monetization_verified: body.monetizationVerified !== undefined ? body.monetizationVerified : target.monetization_verified,
        is_vip: body.vip !== undefined ? body.vip : target.is_vip,
        wallet_unlock_override: body.walletUnlockOverride !== undefined ? body.walletUnlockOverride : target.wallet_unlock_override,
      };
      if (assignment.length) {
        params.push(target.id);
        const { rows: updated } = await client.query(
          `UPDATE users SET ${assignment.join(', ')} WHERE id = $${params.length}
           RETURNING id, username, display_name, email, mobile, role, status, daily_ad_limit,
                     monetization_verified, is_vip, wallet_unlock_override, created_at,
                     warnings_count, suspension_count, suspended_until, suspend_reason, last_warning, last_warning_at`,
          params,
        );
        row = updated[0];
      }
      await audit(
        client,
        req,
        body.password ? 'member.credentials_update' : 'member.update',
        'user',
        target.id,
        {
          displayName: target.display_name, username: target.username, email: target.email,
          role: target.role, status: target.status, dailyAdLimit: target.daily_ad_limit,
          monetizationVerified: target.monetization_verified,
          vip: Boolean(target.is_vip),
          walletUnlockOverride: target.wallet_unlock_override,
        },
        {
          displayName: row.display_name, username: row.username, email: row.email,
          role: row.role, status: row.status, dailyAdLimit: row.daily_ad_limit,
          monetizationVerified: row.monetization_verified,
          vip: Boolean(row.is_vip),
          walletUnlockOverride: row.wallet_unlock_override,
          marketingOptOut: body.marketingOptOut,
          passwordReset: Boolean(passwordHash),
        },
      );
      return row;
    });
    clearAuthCache(result.id);
    res.json({
      member: {
        id: result.id,
        username: result.username,
        displayName: result.display_name,
        email: result.email,
        mobile: result.mobile,
        role: result.role,
        roleLabel: ROLE_LABELS[result.role] || 'Member',
        status: result.status,
        dailyAdLimit: result.daily_ad_limit === null || result.daily_ad_limit === undefined ? null : Number(result.daily_ad_limit),
        monetizationVerified: Boolean(result.monetization_verified),
        isVip: Boolean(result.is_vip),
        walletUnlockOverride: Boolean(result.wallet_unlock_override),
        createdAt: result.created_at,
        ...safetyView(result),
      },
    });
  }),
);

router.post(
  '/members/:id/withdraw',
  requirePermission('settings:withdrawal'),
  h(async (req, res) => {
    const body = z
      .object({
        amount: z.union([z.string(), z.number()]),
        note: z.string().trim().max(200).default(''),
      })
      .parse(req.body);
    const amount = parseMoneyText(body.amount, { min: '0.01', max: '1000000', label: 'withdrawal amount' });
    const outcome = await withTx(async (client) => {
      const { rows } = await client.query(
        'SELECT id, username FROM users WHERE id::text = $1 AND sentinel_role IS NULL FOR UPDATE',
        [req.params.id],
      );
      const target = rows[0];
      if (!target) throw new ApiError(404, 'USER_NOT_FOUND', 'Member not found.');
      const out = await debitWallet(client, {
        userId: target.id,
        amount,
        type: 'withdrawal',
        status: 'completed',
        note: `Manual withdrawal processed by admin${body.note ? ` — ${body.note}` : ''}`,
        referenceType: 'withdrawal',
        meta: {
          method: 'manual',
          adminNote: body.note,
          processedBy: req.user.id,
          processedByUsername: req.user.username,
          processedAt: new Date().toISOString(),
        },
      });
      await audit(
        client,
        req,
        'member.manual_withdraw',
        'user',
        target.id,
        { balanceBefore: money(dec(out.balance).plus(amount)) },
        { amount: amount.toFixed(8), note: body.note, balanceAfter: out.balance, transactionId: out.transaction.id },
      );
      return { balance: out.balance, transaction: formatTx(out.transaction), username: target.username };
    });
    res.status(201).json({
      ok: true,
      balance: outcome.balance,
      transaction: outcome.transaction,
      message: `Manual withdrawal of ${amount.toFixed(2)} EFY processed for @${outcome.username}.`,
    });
  }),
);

function safetyView(row) {
  return {
    warnings: Number(row.warnings_count || 0),
    suspensions: Number(row.suspension_count || 0),
    suspendedUntil: row.suspended_until || null,
    suspendReason: row.suspend_reason || '',
    lastWarning: row.last_warning || '',
    lastWarningAt: row.last_warning_at || null,
  };
}

async function assertNotLastSuperAdmin(client, target, action) {
  if (target.role !== 'SUPER_ADMIN') return;
  const { rows } = await client.query(
    "SELECT COUNT(*)::int AS c FROM users WHERE role = 'SUPER_ADMIN' AND status = 'active'",
  );
  if (Number(rows[0].c) <= 1) {
    throw new ApiError(400, 'LAST_SUPER_ADMIN', `At least one active super admin is required; cannot ${action}.`);
  }
}

router.post(
  '/members/:id/warn',
  requirePermission('member:manage'),
  h(async (req, res) => {
    const body = z
      .object({ message: z.string().trim().min(3).max(300) })
      .parse(req.body);
    const row = await withTx(async (client) => {
      const { rows: found } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
      const target = found[0];
      if (!target) throw new ApiError(404, 'USER_NOT_FOUND', 'Member not found.');
      const { rows: updated } = await client.query(
        `UPDATE users SET warnings_count = warnings_count + 1, last_warning = $2, last_warning_at = now()
         WHERE id = $1 RETURNING *`,
        [target.id, body.message],
      );
      await audit(
        client,
        req,
        'member.warn',
        'user',
        target.id,
        { warnings: target.warnings_count },
        { warnings: updated[0].warnings_count, message: body.message },
      );
      return updated[0];
    });
    res.json({
      member: {
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        status: row.status,
        ...safetyView(row),
      },
      message: `Warning sent to @${row.username}.`,
    });
  }),
);

router.post(
  '/members/:id/suspend',
  requirePermission('member:manage'),
  h(async (req, res) => {
    const body = z
      .object({
        days: z.coerce.number().int().min(1).max(365).optional(),
        reason: z.string().trim().max(200).optional(),
      })
      .parse(req.body);
    const settings = await getPlatformSettings();
    const maxDays = Math.max(1, Math.min(365, Number(settings.suspension_max_days ?? 7)));
    const days = Math.min(body.days ?? maxDays, maxDays);
    const row = await withTx(async (client) => {
      const { rows: found } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
      const target = found[0];
      if (!target) throw new ApiError(404, 'USER_NOT_FOUND', 'Member not found.');
      if (target.id === req.user.id) {
        throw new ApiError(400, 'SELF_LOCKOUT', 'You cannot suspend your own account.');
      }
      await assertNotLastSuperAdmin(client, target, 'suspend it');
      const { rows: updated } = await client.query(
        `UPDATE users SET status = 'suspended',
                          suspended_until = now() + ($2::int * interval '1 day'),
                          suspend_reason = $3,
                          suspension_count = suspension_count + 1
         WHERE id = $1 RETURNING *`,
        [target.id, days, body.reason || ''],
      );
      await audit(
        client,
        req,
        'member.suspend',
        'user',
        target.id,
        { status: target.status, suspendedUntil: target.suspended_until },
        { status: 'suspended', days, reason: body.reason || '', suspendedUntil: updated[0].suspended_until },
      );
      return updated[0];
    });
    res.json({
      member: {
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        status: row.status,
        ...safetyView(row),
      },
      message: `@${row.username} is suspended for ${days} day${days === 1 ? '' : 's'}.`,
    });
  }),
);

router.post(
  '/members/:id/restore',
  requirePermission('member:manage'),
  h(async (req, res) => {
    const row = await withTx(async (client) => {
      const { rows: found } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
      const target = found[0];
      if (!target) throw new ApiError(404, 'USER_NOT_FOUND', 'Member not found.');
      const { rows: updated } = await client.query(
        `UPDATE users SET status = 'active', suspended_until = NULL, suspend_reason = ''
         WHERE id = $1 RETURNING *`,
        [target.id],
      );
      await audit(
        client,
        req,
        'member.restore',
        'user',
        target.id,
        { status: target.status, suspendedUntil: target.suspended_until },
        { status: 'active', suspendedUntil: null },
      );
      return updated[0];
    });
    res.json({
      member: {
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        status: row.status,
        ...safetyView(row),
      },
    });
  }),
);

router.delete(
  '/members/:id',
  requirePermission('member:manage'),
  h(async (req, res) => {
    await withTx(async (client) => {
      const { rows: found } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
      const target = found[0];
      if (!target) throw new ApiError(404, 'USER_NOT_FOUND', 'Member not found.');
      if (target.id === req.user.id) {
        throw new ApiError(400, 'SELF_LOCKOUT', 'You cannot delete your own account.');
      }
      await assertNotLastSuperAdmin(client, target, 'delete it');
      await audit(
        client,
        req,
        'member.delete',
        'user',
        target.id,
        { username: target.username, displayName: target.display_name, email: target.email, status: target.status, warnings: target.warnings_count },
        { deleted: true },
      );
      await client.query('DELETE FROM users WHERE id = $1', [target.id]);
    });
    res.json({ ok: true });
  }),
);

router.get(
  '/adult-flags',
  requirePermission('content:moderate'),
  h(async (_req, res) => {
    const [{ rows }, settings] = await Promise.all([
      query(
        `SELECT f.id, f.user_id, f.kind, f.score, f.media_kind, f.file_name, f.status, f.created_at,
                u.username, u.display_name, u.avatar_color, u.status AS user_status, u.warnings_count
         FROM moderation_flags f
         JOIN users u ON u.id = f.user_id
         ORDER BY f.created_at DESC LIMIT 100`,
      ),
      getPlatformSettings(),
    ]);
    res.json({
      items: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        score: Number(row.score),
        mediaKind: row.media_kind,
        fileName: row.file_name,
        status: row.status,
        createdAt: row.created_at,
        member: {
          id: row.user_id,
          username: row.username,
          displayName: row.display_name,
          avatarColor: row.avatar_color,
          status: row.user_status,
          warnings: Number(row.warnings_count || 0),
        },
      })),
      suspensionMaxDays: Math.max(1, Math.min(365, Number(settings.suspension_max_days ?? 7))),
      detectionEnabled: Boolean(settings.adult_detection_enabled ?? true),
    });
  }),
);

router.get(
  '/staff',
  requirePermission('staff:manage'),
  h(async (_req, res) => {
    const { rows } = await query(
      `SELECT id, username, display_name, email, role, created_at
       FROM users WHERE role <> 'USER' ORDER BY
         CASE role WHEN 'SUPER_ADMIN' THEN 0 WHEN 'AD_MANAGER_ADMIN' THEN 1
                   WHEN 'MODERATOR_ADMIN' THEN 2 ELSE 3 END, created_at ASC`,
    );
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        email: r.email,
        role: r.role,
        roleLabel: ROLE_LABELS[r.role] || r.role,
        createdAt: r.created_at,
      })),
      roles: Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label })),
    });
  }),
);

router.patch(
  '/staff/:id',
  requirePermission('staff:manage'),
  h(async (req, res) => {
    const body = z
      .object({ role: z.enum(['USER', 'SUPER_ADMIN', 'AD_MANAGER_ADMIN', 'MODERATOR_ADMIN', 'FINANCE_ADMIN']) })
      .parse(req.body);
    if (req.params.id === req.user.id && body.role !== 'SUPER_ADMIN') {
      throw new ApiError(400, 'SELF_DEMOTION', 'You cannot remove your own super admin access.');
    }
    const result = await withTx(async (client) => {
      const { rows } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
      const target = rows[0];
      if (!target) throw new ApiError(404, 'USER_NOT_FOUND', 'Staff member not found.');
      if (target.role === 'SUPER_ADMIN' && body.role !== 'SUPER_ADMIN') {
        const { rows: supers } = await client.query(
          "SELECT COUNT(*)::int AS c FROM users WHERE role = 'SUPER_ADMIN' AND status = 'active'",
        );
        if (Number(supers[0].c) <= 1) throw new ApiError(400, 'LAST_SUPER_ADMIN', 'At least one super admin is required.');
      }
      const { rows: updated } = await client.query(
        'UPDATE users SET role = $2 WHERE id = $1 RETURNING id, username, role',
        [req.params.id, body.role],
      );
      await audit(client, req, 'staff.role_update', 'user', req.params.id, { role: target.role }, { role: body.role });
      return updated[0];
    });
    res.json({
      staff: { id: result.id, username: result.username, role: result.role, roleLabel: ROLE_LABELS[result.role] || result.role },
    });
  }),
);

router.get(
  '/audit',
  requirePermission('audit:read'),
  h(async (req, res) => {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = 20;
    const { rows: countRows } = await query('SELECT COUNT(*)::int AS c FROM admin_audit_logs');
    const { rows } = await query(
      `SELECT a.*, u.username AS admin_username, u.display_name AS admin_name
       FROM admin_audit_logs a LEFT JOIN users u ON u.id = a.admin_id
       ORDER BY a.created_at DESC LIMIT $1 OFFSET $2`,
      [limit, (page - 1) * limit],
    );
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        before: r.before,
        after: r.after,
        ip: r.ip,
        createdAt: r.created_at,
        admin: r.admin_username ? { username: r.admin_username, displayName: r.admin_name } : null,
      })),
      page,
      total: Number(countRows[0].c),
      hasMore: page * limit < Number(countRows[0].c),
    });
  }),
);

/* ---------- Sentinel monitors & system alerts ---------- */

router.get(
  '/alerts',
  requirePermission('content:moderate'),
  h(async (req, res) => {
    const status = ['open', 'acknowledged', 'resolved'].includes(String(req.query.status)) ? String(req.query.status) : '';
    const category = ALERT_CATEGORIES.includes(String(req.query.category)) ? String(req.query.category) : '';
    const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
    const filters = [];
    const params = [];
    if (status) { params.push(status); filters.push(`a.status = $${params.length}`); }
    if (category) { params.push(category); filters.push(`a.category = $${params.length}`); }
    params.push(limit);
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const { rows } = await query(
      `SELECT a.*, u.username AS reporter_username, u.display_name AS reporter_display_name
       FROM system_alerts a LEFT JOIN users u ON u.id = a.reported_by
       ${where} ORDER BY a.created_at DESC LIMIT $${params.length}`,
      params,
    );
    res.json({ items: rows.map(alertToView) });
  }),
);

router.get(
  '/alerts/summary',
  requirePermission('content:moderate'),
  h(async (_req, res) => {
    const { rows } = await query(
      `SELECT category, status, COUNT(*)::int AS c, MAX(created_at) AS latest
       FROM system_alerts GROUP BY category, status`,
    );
    const byCategory = {};
    for (const cat of ALERT_CATEGORIES) byCategory[cat] = { open: 0, acknowledged: 0, resolved: 0, total: 0 };
    let open = 0;
    let total = 0;
    let latest = null;
    for (const row of rows) {
      const bucket = byCategory[row.category] || (byCategory[row.category] = { open: 0, acknowledged: 0, resolved: 0, total: 0 });
      bucket[row.status] = Number(row.c);
      bucket.total += Number(row.c);
      total += Number(row.c);
      if (row.status === 'open') open += Number(row.c);
      if (row.latest && (!latest || new Date(row.latest) > new Date(latest))) latest = row.latest;
    }
    res.json({ open, total, latest, byCategory });
  }),
);

router.patch(
  '/alerts/:id',
  requirePermission('content:moderate'),
  h(async (req, res) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id)) {
      throw new ApiError(404, 'ALERT_NOT_FOUND', 'Alert not found.');
    }
    const { status } = z.object({ status: z.enum(['open', 'acknowledged', 'resolved']) }).parse(req.body || {});
    const { rows } = await query(
      `UPDATE system_alerts SET status = $2, updated_at = now() WHERE id = $1 RETURNING *`,
      [req.params.id, status],
    );
    if (!rows[0]) throw new ApiError(404, 'ALERT_NOT_FOUND', 'Alert not found.');
    const { rows: reporterRows } = rows[0].reported_by
      ? await query('SELECT username, display_name FROM users WHERE id = $1', [rows[0].reported_by])
      : { rows: [] };
    res.json({
      alert: alertToView({
        ...rows[0],
        reporter_username: reporterRows[0]?.username,
        reporter_display_name: reporterRows[0]?.display_name,
      }),
    });
  }),
);

router.get(
  '/fake-gate',
  requirePermission('member:manage'),
  h(async (_req, res) => {
    const settings = await getPlatformSettings();
    const [sharedIps, suspiciousReferrals, fastClaims] = await Promise.all([
      query(
        `SELECT signup_ip AS ip, COUNT(*)::int AS accounts,
                json_agg(username ORDER BY created_at DESC) AS usernames
         FROM users
         WHERE sentinel_role IS NULL AND signup_ip IS NOT NULL AND signup_ip <> ''
         GROUP BY signup_ip HAVING COUNT(*) > 1
         ORDER BY COUNT(*) DESC LIMIT 20`,
      ),
      query(
        `SELECT r.id, r.status, r.created_at,
                ref.username AS referrer_username, ref.signup_ip AS referrer_ip,
                rec.username AS referred_username, rec.signup_ip AS referred_ip,
                ref.mobile AS referrer_mobile, rec.mobile AS referred_mobile
         FROM referrals r
         JOIN users ref ON ref.id = r.referrer_id
         JOIN users rec ON rec.id = r.referred_id
         WHERE ref.sentinel_role IS NULL AND rec.sentinel_role IS NULL
           AND ((ref.signup_ip IS NOT NULL AND rec.signup_ip IS NOT NULL AND ref.signup_ip = rec.signup_ip)
                OR (ref.mobile IS NOT NULL AND rec.mobile IS NOT NULL AND ref.mobile = rec.mobile))
         ORDER BY r.created_at DESC LIMIT 20`,
      ),
      query(
        `SELECT e.id, e.ad_id, u.username, a.title, e.created_at, e.completed_at,
                ROUND(EXTRACT(EPOCH FROM (e.completed_at - e.created_at))::numeric, 1) AS seconds
         FROM ad_engagements e
         JOIN users u ON u.id = e.user_id
         JOIN ads a ON a.id = e.ad_id
         WHERE e.status = 'completed' AND e.completed_at IS NOT NULL
           AND u.sentinel_role IS NULL
           AND EXTRACT(EPOCH FROM (e.completed_at - e.created_at)) < 3
         ORDER BY e.completed_at DESC LIMIT 20`,
      ),
    ]);
    res.json({
      settings: {
        enabled: settings.fake_gate_enabled !== false,
        graceSeconds: Number(settings.ad_grace_seconds ?? 2),
        admobMinWatchSeconds: Number(settings.admob_min_watch_seconds ?? 5),
      },
      sharedIps: sharedIps.rows.map((row) => ({
        ip: row.ip,
        accounts: Number(row.accounts),
        usernames: Array.isArray(row.usernames) ? row.usernames : [],
      })),
      suspiciousReferrals: suspiciousReferrals.rows.map((row) => ({
        id: row.id,
        status: row.status,
        createdAt: row.created_at,
        referrerUsername: row.referrer_username,
        referredUsername: row.referred_username,
        sameIp: Boolean(row.referrer_ip && row.referred_ip && row.referrer_ip === row.referred_ip),
        sameMobile: Boolean(row.referrer_mobile && row.referred_mobile && row.referrer_mobile === row.referred_mobile),
      })),
      fastClaims: fastClaims.rows.map((row) => ({
        id: row.id,
        username: row.username,
        adTitle: row.title,
        seconds: Number(row.seconds),
        completedAt: row.completed_at,
      })),
    });
  }),
);

router.get(
  '/monitors',
  requirePermission('content:moderate'),
  h(async (_req, res) => {
    const { rows } = await query(
      `SELECT sentinel_role, COUNT(*)::int AS c FROM users
       WHERE sentinel_role IS NOT NULL GROUP BY sentinel_role`,
    );
    const counts = {};
    for (const row of rows) counts[row.sentinel_role] = Number(row.c);
    const fleet = Object.entries(SENTINEL_ROLES).map(([role, meta]) => ({
      role,
      label: meta.label,
      duty: meta.duty,
      assigned: meta.count,
      accounts: counts[role] || 0,
      active: (counts[role] || 0) > 0,
    }));
    res.json({
      fleet,
      totalAccounts: fleet.reduce((sum, f) => sum + f.accounts, 0),
      ...getSentinelState(),
      categories: ALERT_CATEGORIES,
      severities: ALERT_SEVERITIES,
    });
  }),
);

function mapDiamondPackage(row) {
  return {
    id: row.id,
    name: row.name,
    diamonds: Number(row.diamonds),
    bonusDiamonds: Number(row.bonus_diamonds || 0),
    totalDiamonds: Number(row.diamonds) + Number(row.bonus_diamonds || 0),
    pricePkr: Number(row.price_pkr),
    priceUsd: Number(row.price_usd),
    active: row.active !== false,
    sortOrder: Number(row.sort_order || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const diamondPackageSchema = z.object({
  name: z.string().trim().min(2).max(40).optional(),
  diamonds: z.union([z.number(), z.string()]).optional(),
  bonusDiamonds: z.union([z.number(), z.string()]).optional(),
  pricePkr: z.union([z.number(), z.string()]).optional(),
  priceUsd: z.union([z.number(), z.string()]).optional(),
  active: z.boolean().optional(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
});

function packageNumber(value, label, min, max, decimals = 8) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new ApiError(400, 'INVALID_PACKAGE', `${label} must be between ${min} and ${max}.`);
  }
  return n.toFixed(decimals);
}

router.get(
  '/diamond-packages',
  requirePermission('settings:withdrawal'),
  h(async (_req, res) => {
    const { rows } = await query('SELECT * FROM diamond_packages ORDER BY sort_order, created_at');
    const { rows: stats } = await query(
      `SELECT
         COALESCE((SELECT SUM(balance_diamond) FROM wallets), 0) AS total_balance,
         COALESCE((SELECT SUM(amount) FROM transactions WHERE type = 'diamond_deposit' AND status = 'completed'), 0) AS total_recharged,
         COALESCE((SELECT SUM(amount) FROM transactions WHERE type = 'diamond_withdrawal' AND status = 'completed'), 0) AS total_withdrawn,
         COALESCE((SELECT SUM(amount) FROM transactions WHERE type = 'diamond_convert_in'), 0) AS total_converted,
         COALESCE((SELECT SUM(amount) FROM transactions WHERE type = 'diamond_gift_sent'), 0) AS total_gifted,
         COALESCE((SELECT COUNT(*) FROM transactions WHERE type = 'diamond_deposit' AND status = 'pending'), 0)::int AS pending_deposits,
         COALESCE((SELECT SUM(amount) FROM transactions WHERE type = 'diamond_deposit' AND status = 'pending'), 0) AS pending_deposit_amount,
         COALESCE((SELECT COUNT(*) FROM transactions WHERE type = 'diamond_withdrawal' AND status = 'pending'), 0)::int AS pending_withdrawals,
         COALESCE((SELECT SUM(amount) FROM transactions WHERE type = 'diamond_withdrawal' AND status = 'pending'), 0) AS pending_withdrawal_amount`,
    );
    res.json({
      packages: rows.map(mapDiamondPackage),
      overview: {
        totalBalance: Number(stats[0].total_balance),
        totalRecharged: Number(stats[0].total_recharged),
        totalWithdrawn: Number(stats[0].total_withdrawn),
        totalConverted: Number(stats[0].total_converted),
        totalGifted: Number(stats[0].total_gifted),
        pendingDeposits: { count: Number(stats[0].pending_deposits), total: Number(stats[0].pending_deposit_amount) },
        pendingWithdrawals: { count: Number(stats[0].pending_withdrawals), total: Number(stats[0].pending_withdrawal_amount) },
        liabilities: Number(stats[0].total_balance),
      },
    });
  }),
);

router.post(
  '/diamond-packages',
  requirePermission('settings:withdrawal'),
  h(async (req, res) => {
    const body = diamondPackageSchema.parse(req.body || {});
    if (!body.name) throw new ApiError(400, 'INVALID_PACKAGE', 'Package name is required.');
    if (body.diamonds === undefined) throw new ApiError(400, 'INVALID_PACKAGE', 'Diamond amount is required.');
    if (body.pricePkr === undefined || body.priceUsd === undefined) {
      throw new ApiError(400, 'INVALID_PACKAGE', 'PKR and USD prices are required.');
    }
    const values = [
      body.name,
      packageNumber(body.diamonds, 'Diamonds', 1, 10000000, 8),
      packageNumber(body.bonusDiamonds ?? 0, 'Bonus diamonds', 0, 10000000, 8),
      packageNumber(body.pricePkr, 'PKR price', 1, 100000000, 2),
      packageNumber(body.priceUsd, 'USD price', 0.01, 1000000, 2),
      body.active !== false,
      body.sortOrder ?? 100,
    ];
    const created = await withTx(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO diamond_packages
          (id, name, diamonds, bonus_diamonds, price_pkr, price_usd, active, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [uuid(), ...values],
      );
      await audit(client, req, 'diamond.package.create', 'diamond_package', rows[0].id, null, mapDiamondPackage(rows[0]));
      return rows[0];
    });
    res.status(201).json({ package: mapDiamondPackage(created) });
  }),
);

router.patch(
  '/diamond-packages/:id',
  requirePermission('settings:withdrawal'),
  h(async (req, res) => {
    const body = diamondPackageSchema.parse(req.body || {});
    const updated = await withTx(async (client) => {
      const { rows } = await client.query(
        'SELECT * FROM diamond_packages WHERE id::text = $1 FOR UPDATE',
        [String(req.params.id)],
      );
      const current = rows[0];
      if (!current) throw new ApiError(404, 'PACKAGE_NOT_FOUND', 'Package not found.');
      const next = {
        name: body.name ?? current.name,
        diamonds: body.diamonds !== undefined ? packageNumber(body.diamonds, 'Diamonds', 1, 10000000, 8) : current.diamonds,
        bonus_diamonds: body.bonusDiamonds !== undefined
          ? packageNumber(body.bonusDiamonds, 'Bonus diamonds', 0, 10000000, 8)
          : current.bonus_diamonds,
        price_pkr: body.pricePkr !== undefined ? packageNumber(body.pricePkr, 'PKR price', 1, 100000000, 2) : current.price_pkr,
        price_usd: body.priceUsd !== undefined ? packageNumber(body.priceUsd, 'USD price', 0.01, 1000000, 2) : current.price_usd,
        active: body.active ?? current.active,
        sort_order: body.sortOrder ?? current.sort_order,
      };
      const { rows: saved } = await client.query(
        `UPDATE diamond_packages
         SET name=$2, diamonds=$3, bonus_diamonds=$4, price_pkr=$5, price_usd=$6, active=$7, sort_order=$8, updated_at=now()
         WHERE id=$1 RETURNING *`,
        [current.id, next.name, next.diamonds, next.bonus_diamonds, next.price_pkr, next.price_usd, next.active, next.sort_order],
      );
      await audit(client, req, 'diamond.package.update', 'diamond_package', current.id,
        mapDiamondPackage(current), mapDiamondPackage(saved[0]));
      return saved[0];
    });
    res.json({ package: mapDiamondPackage(updated) });
  }),
);

router.delete(
  '/diamond-packages/:id',
  requirePermission('settings:withdrawal'),
  h(async (req, res) => {
    const result = await withTx(async (client) => {
      const { rows } = await client.query(
        'SELECT * FROM diamond_packages WHERE id::text = $1 FOR UPDATE',
        [String(req.params.id)],
      );
      const current = rows[0];
      if (!current) throw new ApiError(404, 'PACKAGE_NOT_FOUND', 'Package not found.');
      const used = await client.query(
        "SELECT 1 FROM transactions WHERE meta->>'packageId' = $1 LIMIT 1",
        [current.id],
      );
      if (used.rows[0]) {
        const { rows: saved } = await client.query(
          'UPDATE diamond_packages SET active = FALSE, updated_at = now() WHERE id = $1 RETURNING *',
          [current.id],
        );
        await audit(client, req, 'diamond.package.deactivate', 'diamond_package', current.id,
          mapDiamondPackage(current), mapDiamondPackage(saved[0]));
        return { deactivated: true, package: mapDiamondPackage(saved[0]) };
      }
      await client.query('DELETE FROM diamond_packages WHERE id = $1', [current.id]);
      await audit(client, req, 'diamond.package.delete', 'diamond_package', current.id,
        mapDiamondPackage(current), null);
      return { deactivated: false };
    });
    res.json({ ok: true, ...result });
  }),
);

export default router;
