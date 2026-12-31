import crypto from 'node:crypto';
import { query } from '../db.js';
import { ApiError, dec, isAdminRole, money, roundMoney } from '../utils.js';

export async function getPlatformSettings(client = null) {
  const runner = client || { query };
  const { rows } = await runner.query('SELECT * FROM platform_settings WHERE id = 1');
  if (!rows[0]) throw new ApiError(500, 'SETTINGS_MISSING', 'Platform settings are not initialised.');
  return rows[0];
}

const ADSTERRA_KEY_RE = /^[a-zA-Z0-9]{8,64}$/;
const ADSTERRA_SRC_RE = /^(https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}\/[A-Za-z0-9/_\-.]+(\?[A-Za-z0-9_=&%.-]*)?$/i;

// Accepts a plain Adsterra banner key or the full ad snippet / script URL. Adult units
// use a different script host (e.g. https://bicea.org/22/<key>), not highperformanceformat.
export function parseAdsterraBanner(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return { key: '', src: '' };
  if (ADSTERRA_KEY_RE.test(raw)) return { key: raw, src: '' };
  const srcMatch = raw.match(/src\s*=\s*["']([^"']+)["']/i);
  const urlRaw = String(srcMatch ? srcMatch[1] : raw).trim();
  if (!ADSTERRA_SRC_RE.test(urlRaw)) return null;
  const src = urlRaw.startsWith('//') ? `https:${urlRaw}` : urlRaw.replace(/^http:\/\//i, 'https://');
  const keyMatch = raw.match(/['"]?key['"]?\s*:\s*['"]([a-zA-Z0-9]{8,64})['"]/i);
  let key = keyMatch ? keyMatch[1] : '';
  if (!key) {
    const segments = src.split('?')[0].replace(/\/+$/, '').split('/').filter(Boolean);
    const last = segments[segments.length - 1] || '';
    const candidate = /^invoke\.js$/i.test(last) ? segments[segments.length - 2] : last;
    if (candidate && ADSTERRA_KEY_RE.test(candidate)) key = candidate;
  }
  return { key, src };
}

function publicNetworkAds(s) {
  const enabled = Boolean(s.network_ads_enabled);
  const provider = s.ads_provider === 'adsterra' ? 'adsterra' : 'adsense';
  if (provider === 'adsterra') {
    const banner = (value, size, slotEnabled = true) => {
      if (!enabled || slotEnabled === false || !value) return null;
      const parsed = parseAdsterraBanner(value);
      if (!parsed || (!parsed.key && !parsed.src)) return null;
      return { key: parsed.key, src: parsed.src, size: String(size || '300x250') };
    };
    return {
      enabled,
      provider,
      client: '',
      slots: {},
      adsterra: {
        banners: {
          feed: banner(s.adsterra_banner_feed_key, s.adsterra_banner_feed_size, s.adsterra_banner_feed_enabled),
          post: banner(s.adsterra_banner_post_key, s.adsterra_banner_post_size, s.adsterra_banner_post_enabled),
          explore: banner(s.adsterra_banner_explore_key, s.adsterra_banner_explore_size, s.adsterra_banner_explore_enabled),
          profile: banner(s.adsterra_banner_profile_key, s.adsterra_banner_profile_size, s.adsterra_banner_profile_enabled),
          messages: banner(s.adsterra_banner_messages_key, s.adsterra_banner_messages_size, s.adsterra_banner_messages_enabled),
        },
        pushUrl: enabled ? String(s.adsterra_inpage_push_url || '') : '',
      },
    };
  }
  return {
    enabled,
    provider,
    client: enabled ? String(s.adsense_client || '') : '',
    slots: {
      feed: String(s.adsense_slot_feed || ''),
      post: String(s.adsense_slot_post || ''),
      explore: String(s.adsense_slot_explore || ''),
      profile: String(s.adsense_slot_profile || ''),
      messages: String(s.adsense_slot_messages || ''),
    },
    adsterra: { banners: {}, pushUrl: '' },
  };
}

export const DEFAULT_DAILY_BONUS_LADDER = [100, 150, 200, 250, 300, 400, 500];

export function parseDailyBonusLadder(raw) {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      value = null;
    }
  }
  if (!Array.isArray(value) || value.length !== 7) return DEFAULT_DAILY_BONUS_LADDER;
  const list = value.map((item) => Number(item));
  if (list.some((item) => !Number.isFinite(item) || item <= 0 || item > 100000)) {
    return DEFAULT_DAILY_BONUS_LADDER;
  }
  return list;
}

export function accessMode(value, fallback = 'auto') {
  return value === 'on' || value === 'stop' ? value : fallback;
}

export function canGoLive(user, settings) {
  if (isAdminRole(user?.role)) return true;
  if (accessMode(settings?.live_access_mode) === 'stop') return false;
  return Boolean(user?.monetization_verified);
}

export function platformPublic(s) {
  return {
    phase1Enabled: Boolean(s.phase1_enabled),
    phase2Enabled: Boolean(s.phase2_enabled),
    continuousAdsEnabled: Boolean(s.continuous_ads_enabled),
    reelsAdsEnabled: Boolean(s.reels_ads_enabled ?? true),
    adGapEnabled: Boolean(s.ad_gap_enabled ?? true),
    circleAdEnabled: Boolean(s.circle_ad_enabled ?? true),
    circleAdCooldownMinutes: Number(s.circle_ad_cooldown_minutes ?? 5),
    timerAdsEnabled: Boolean(s.timer_ads_enabled ?? true),
    networkAds: publicNetworkAds(s),
    admobRewarded: {
      enabled: s.admob_rewarded_enabled !== false,
      unitId: String(s.admob_rewarded_unit_id || ''),
      testMode: s.admob_test_mode !== false,
    },
    withdrawalEnabled: Boolean(s.withdrawal_enabled),
    adultBlockerEnabled: Boolean(s.adult_blocker_enabled),
    adultDetectionEnabled: Boolean(s.adult_detection_enabled ?? true),
    walletAccessMode: accessMode(s.wallet_access_mode),
    liveAccessMode: accessMode(s.live_access_mode),
    liveCameraEnabled: Boolean(s.live_camera_enabled ?? true),
    liveMicEnabled: Boolean(s.live_mic_enabled ?? true),
    creatorVerificationMode: accessMode(s.creator_verification_mode),
    uploadAccessMode: accessMode(s.upload_access_mode),
    platformFeePercent: Number(s.platform_fee_percent),
    efyUsdRate: Number(s.efy_usd_rate ?? 0.0125),
    usdPkrRate: Number(s.usd_pkr_rate ?? 280),
    adInterval: Number(s.ad_interval),
    adTimerSeconds: Number(s.ad_timer_seconds ?? 15),
    dailyPhase2Quota: Number(s.daily_phase2_quota),
    withdrawalMinEfy: Number(s.withdrawal_min_efy ?? 10),
    referralCommissionPercent: Number(s.referral_commission_percent ?? 0.5),
    welcomeBonusEfy: Number(s.welcome_bonus_efy ?? 2500),
    referralNewUserBonusEfy: Number(s.referral_new_user_bonus_efy ?? 1000),
    dailyBonusLadder: parseDailyBonusLadder(s.daily_bonus_ladder),
    creatorEarningsEnabled: Boolean(s.creator_earnings_enabled ?? true),
    creatorCpmEfy: Number(s.creator_cpm_efy ?? 1000),
    creatorMinViews: Number(s.creator_min_views ?? 1000),
    creatorMinLikes: Number(s.creator_min_likes ?? 50),
    creatorMinFollowers: Number(s.creator_min_followers ?? 100),
    creatorMinReferrals: Number(s.creator_min_referrals ?? 5),
    walletUnlockHours: Number(s.wallet_unlock_hours ?? 24),
    walletMinUploads: Number(s.wallet_min_uploads ?? 1),
    walletMinReferrals: Number(s.wallet_min_referrals ?? 1),
    walletMinEfy: Number(s.wallet_min_efy ?? 10),
    marketOpenEnabled: Boolean(s.market_open_enabled),
    marketOpenTime: String(s.market_open_time).slice(0, 5),
    marketCloseTime: String(s.market_close_time).slice(0, 5),
    uploadDailyRequests: Number(s.upload_daily_requests ?? 40),
    uploadDailyFiles: Number(s.upload_daily_files ?? 80),
    uploadDailyMb: Number(s.upload_daily_mb ?? 500),
    uploadPhotosPerPost: Number(s.upload_photos_per_post ?? 15),
    uploadMaxPosts: Number(s.upload_max_posts ?? 2),
    uploadMaxReels: Number(s.upload_max_reels ?? 2),
    dailyUploadLimit: Number(s.daily_upload_limit ?? 2),
    dailyTipLimitEfy: Number(s.daily_tip_limit_efy ?? 100),
    comingSoonEnabled: Boolean(s.coming_soon_enabled ?? true),
    depositEnabled: Boolean(s.deposit_enabled ?? true),
    diamondEnabled: Boolean(s.diamond_enabled ?? true),
    diamondGiftingEnabled: Boolean(s.diamond_gifting_enabled ?? true),
    diamondConvertEnabled: Boolean(s.diamond_convert_enabled ?? true),
    diamondConvertRate: Number(s.diamond_convert_rate ?? 100),
    diamondConvertFeePercent: Number(s.diamond_convert_fee_percent ?? 2),
    diamondConvertMinEfy: Number(s.diamond_convert_min_efy ?? 100),
    diamondConvertMaxEfy: Number(s.diamond_convert_max_efy ?? 100000),
    diamondDepositEnabled: Boolean(s.diamond_deposit_enabled ?? true),
    diamondWithdrawalEnabled: Boolean(s.diamond_withdrawal_enabled ?? true),
    diamondWithdrawalMin: Number(s.diamond_withdrawal_min ?? 10),
    diamondWithdrawalFeePercent: Number(s.diamond_withdrawal_fee_percent ?? 2),
    diamondPricePkr: Number(s.diamond_price_pkr ?? 2.5),
    diamondPriceUsd: Number(s.diamond_price_usd ?? 0.02),
    agencyEnabled: Boolean(s.agency_enabled ?? true),
    agencyMaxCommissionPercent: Number(s.agency_max_commission_percent ?? 20),
    updatedAt: s.updated_at,
  };
}

export async function walletUnlockStatus(userId, settings = null) {
  const s = settings || (await getPlatformSettings());
  const [userRows, postRows, referralRows, walletRows] = await Promise.all([
    query('SELECT created_at, role, wallet_unlock_override FROM users WHERE id = $1', [userId]),
    query("SELECT COUNT(*)::int AS c FROM posts WHERE user_id = $1 AND status = 'published'", [userId]),
    query("SELECT COUNT(*)::int AS c FROM referrals WHERE referrer_id = $1 AND status = 'completed'", [userId]),
    query('SELECT balance FROM wallets WHERE user_id = $1', [userId]),
  ]);
  const createdAt = userRows.rows[0]?.created_at ? new Date(userRows.rows[0].created_at) : new Date();
  const timerHours = Number(s.wallet_unlock_hours ?? 24);
  const unlockAt = new Date(createdAt.getTime() + timerHours * 3600 * 1000);
  const remainingSeconds = Math.max(0, Math.ceil((unlockAt.getTime() - Date.now()) / 1000));
  const uploads = Number(postRows.rows[0]?.c || 0);
  const referrals = Number(referralRows.rows[0]?.c || 0);
  const balance = walletRows.rows[0]?.balance ?? '0';
  const minUploads = Number(s.wallet_min_uploads ?? 1);
  const minReferrals = Number(s.wallet_min_referrals ?? 1);
  const minEfy = Number(s.wallet_min_efy ?? 10);
  const met = {
    timer: remainingSeconds === 0,
    uploads: uploads >= minUploads,
    referrals: referrals >= minReferrals,
    efy: dec(balance).gte(minEfy),
  };
  const staff = isAdminRole(userRows.rows[0]?.role);
  const mode = accessMode(s.wallet_access_mode);
  let bypass;
  if (staff) bypass = true;
  else if (mode === 'on') bypass = true;
  else if (mode === 'stop') bypass = false;
  else bypass = Boolean(userRows.rows[0]?.wallet_unlock_override);
  const allMet = met.timer && met.uploads && met.referrals && met.efy;
  const locked = mode === 'stop' && !staff ? true : !(bypass || allMet);
  return {
    locked,
    mode,
    createdAt: createdAt.toISOString(),
    unlockAt: unlockAt.toISOString(),
    remainingSeconds,
    timerHours,
    requirements: { uploads: minUploads, referrals: minReferrals, efy: minEfy },
    progress: { uploads, referrals, efy: Number(balance) },
    met: bypass ? { timer: true, uploads: true, referrals: true, efy: true } : met,
  };
}

export async function assertWalletUnlocked(userId) {
  const status = await walletUnlockStatus(userId);
  if (!status.locked) return status;
  if (status.mode === 'stop') {
    throw new ApiError(403, 'WALLET_PAUSED', 'Wallet is temporarily paused by the Earnify admin team.');
  }
  const hoursLeft = Math.ceil(status.remainingSeconds / 3600);
  const detail = hoursLeft > 0
    ? `Wallet unlocks in ${hoursLeft} hour${hoursLeft === 1 ? '' : 's'}, and only after the upload, referral and total EFY requirements are met.`
    : 'Wallet is locked until the total uploads, completed referrals and total EFY requirements are met.';
  throw new ApiError(403, 'WALLET_LOCKED', detail);
}

export async function getWalletForUpdate(client, userId) {  const { rows } = await client.query(
    'SELECT user_id, address, balance, balance_diamond FROM wallets WHERE user_id = $1 FOR UPDATE',
    [userId],
  );
  if (!rows[0]) throw new ApiError(404, 'WALLET_MISSING', 'Wallet not found. Complete OTP verification first.');
  return rows[0];
}

export async function getWallet(client, userId) {
  const runner = client || { query };
  const { rows } = await runner.query(
    'SELECT user_id, address, balance, balance_diamond, created_at FROM wallets WHERE user_id = $1',
    [userId],
  );
  return rows[0] || null;
}

function balanceColumn(currency) {
  if (currency !== 'efy' && currency !== 'diamond') {
    throw new ApiError(400, 'INVALID_CURRENCY', 'Currency must be golden EFY or diamond EFY.');
  }
  return currency === 'diamond' ? 'balance_diamond' : 'balance';
}

export async function creditWallet(client, {
  userId,
  amount,
  fee = 0,
  type,
  currency = 'efy',
  status = 'completed',
  counterpartyId = null,
  counterpartyLabel = null,
  referenceType = null,
  referenceId = null,
  note = null,
  meta = {},
}) {
  const value = roundMoney(amount);
  if (value.lte(0)) throw new ApiError(400, 'INVALID_AMOUNT', 'Amount must be greater than zero.');
  const column = balanceColumn(currency);
  const wallet = await getWalletForUpdate(client, userId);
  const balance = dec(wallet[column]).plus(value);
  await client.query(`UPDATE wallets SET ${column} = $2 WHERE user_id = $1`, [userId, balance.toFixed(8)]);
  const { rows } = await client.query(
    `INSERT INTO transactions
      (id, user_id, type, amount, fee, currency, status, counterparty_id, counterparty_label,
       reference_type, reference_id, note, meta)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     RETURNING *`,
    [
      crypto.randomUUID(),
      userId,
      type,
      value.toFixed(8),
      money(fee),
      currency,
      status,
      counterpartyId,
      counterpartyLabel,
      referenceType,
      referenceId,
      note,
      JSON.stringify(meta),
    ],
  );
  return { transaction: rows[0], balance: balance.toFixed(8) };
}

export async function debitWallet(client, {
  userId,
  amount,
  fee = 0,
  type,
  currency = 'efy',
  status = 'completed',
  counterpartyId = null,
  counterpartyLabel = null,
  referenceType = null,
  referenceId = null,
  note = null,
  meta = {},
}) {
  const value = roundMoney(amount);
  if (value.lte(0)) throw new ApiError(400, 'INVALID_AMOUNT', 'Amount must be greater than zero.');
  const column = balanceColumn(currency);
  const wallet = await getWalletForUpdate(client, userId);
  const balance = dec(wallet[column]).minus(value);
  if (balance.lt(0)) {
    throw new ApiError(
      400,
      'INSUFFICIENT_BALANCE',
      currency === 'diamond' ? 'Not enough Diamond EFY in your wallet.' : 'Not enough EFY in your wallet.',
    );
  }
  await client.query(`UPDATE wallets SET ${column} = $2 WHERE user_id = $1`, [userId, balance.toFixed(8)]);
  const { rows } = await client.query(
    `INSERT INTO transactions
      (id, user_id, type, amount, fee, currency, status, counterparty_id, counterparty_label,
       reference_type, reference_id, note, meta)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     RETURNING *`,
    [
      crypto.randomUUID(),
      userId,
      type,
      value.toFixed(8),
      money(fee),
      currency,
      status,
      counterpartyId,
      counterpartyLabel,
      referenceType,
      referenceId,
      note,
      JSON.stringify(meta),
    ],
  );
  return { transaction: rows[0], balance: balance.toFixed(8) };
}

export async function getOrCreateQuota(client, userId) {
  await client.query(
    `INSERT INTO daily_ad_quotas (user_id, quota_date, completed_count, earned_total)
     VALUES ($1, CURRENT_DATE, 0, 0) ON CONFLICT DO NOTHING`,
    [userId],
  );
  const { rows } = await client.query(
    'SELECT * FROM daily_ad_quotas WHERE user_id = $1 AND quota_date = CURRENT_DATE FOR UPDATE',
    [userId],
  );
  return rows[0];
}

export async function getQuota(userId, client = null) {
  const runner = client || { query };
  const { rows } = await runner.query(
    'SELECT * FROM daily_ad_quotas WHERE user_id = $1 AND quota_date = CURRENT_DATE',
    [userId],
  );
  return rows[0] || { completed_count: 0, earned_total: 0 };
}

export function marketIsOpen(settings, date = new Date()) {
  if (!settings.market_open_enabled) return false;
  const toMinutes = (t) => {
    const [hh, mm] = String(t).split(':').map(Number);
    return hh * 60 + (mm || 0);
  };
  const current = date.getHours() * 60 + date.getMinutes();
  const open = toMinutes(settings.market_open_time);
  const close = toMinutes(settings.market_close_time);
  if (open === close) return true;
  if (close > open) return current >= open && current < close;
  return current >= open || current < close;
}

export function formatTx(row) {
  return {
    id: row.id,
    type: row.type,
    amount: row.amount,
    fee: row.fee,
    currency: row.currency || 'efy',
    status: row.status,
    counterpartyId: row.counterparty_id,
    counterpartyLabel: row.counterparty_label,
    referenceType: row.reference_type,
    referenceId: row.reference_id,
    note: row.note,
    meta: row.meta,
    createdAt: row.created_at,
  };
}
