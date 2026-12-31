import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity, ArrowDownCircle, ArrowUpCircle, BadgeCheck, Ban, Banknote, Building2, Check, Clock, DollarSign, Eye, EyeOff, Film,
  Flame, Gauge, Gem, Gift, GitBranch, KeyRound, LayoutDashboard, LineChart, Lock, Megaphone, MousePointerClick, Pause,
  Pencil, Play, Plus, Radio, RefreshCw, Rocket, Search, ShieldAlert, ShieldCheck, SlidersHorizontal, Smartphone, Sparkles,
  Square, Target, Trash2, TrendingUp, Unlock, Upload, UserPlus, Users, Wallet,
} from 'lucide-react';
import { api, qs, buildWsUrl } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { CoinMark } from '../components/Coin.jsx';
import { AdminLiveControls } from '../components/AdminLiveControls.jsx';
import { AdminDiamondControls } from '../components/AdminDiamondControls.jsx';
import {
  Badge, EmptyState, Modal, NotAllowed, Skeleton, Spinner, Toggle,
} from '../components/ui.jsx';
import { cx, formatDateTime, formatEfy, formatNumber, formatPct, shortId, timeAgo, truncate } from '../lib/format.js';

const FX_DEFAULT_EFY_USD = 0.0001;
const FX_DEFAULT_USD_PKR = 280;

function fxRates(source) {
  const usd = Number(source?.efyUsdRate);
  const pkr = Number(source?.usdPkrRate);
  return {
    efyUsdRate: Number.isFinite(usd) && usd > 0 ? usd : FX_DEFAULT_EFY_USD,
    usdPkrRate: Number.isFinite(pkr) && pkr > 0 ? pkr : FX_DEFAULT_USD_PKR,
  };
}

function fxNumber(value) {
  const abs = Math.abs(value);
  if (!Number.isFinite(value) || abs === 0) return '0.00';
  let max = 2;
  if (abs < 0.01) max = 8;
  else if (abs < 1) max = 4;
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: max });
}

function fiatText(efy, source) {
  const { efyUsdRate, usdPkrRate } = fxRates(source);
  const usd = (Number(efy) || 0) * efyUsdRate;
  return `≈ $${fxNumber(usd)} · Rs ${fxNumber(usd * usdPkrRate)}`;
}

function Fiat({ efy, rates = null, block = false }) {
  const { platform } = useApp();
  return (
    <span
      className="muted"
      style={{
        display: block ? 'block' : 'inline',
        fontSize: block ? '0.86em' : '0.9em',
        fontWeight: 500,
        whiteSpace: 'nowrap',
        marginLeft: block ? 0 : 6,
      }}
    >
      {fiatText(efy, rates || platform)}
    </span>
  );
}

const ALGO_KEYS = [
  'algoLikeWeight', 'algoCommentWeight', 'algoRepostWeight', 'algoShareWeight', 'algoSaveWeight', 'algoViewWeight',
  'algoFreshnessHours', 'algoVelocityWeight', 'algoVelocityCap',
  'algoColdBoost', 'algoColdHours', 'algoColdViews',
  'algoFollowBoost', 'algoTasteBoost', 'algoHashtagBoost', 'algoSeenPenalty', 'algoRandomMin', 'algoRandomMax', 'algoVipBoost',
];

const ALGO_DEFAULTS = {
  algoLikeWeight: 6,
  algoCommentWeight: 30,
  algoRepostWeight: 35,
  algoShareWeight: 40,
  algoSaveWeight: 45,
  algoViewWeight: 25,
  algoFreshnessHours: 48,
  algoVelocityWeight: 0.5,
  algoVelocityCap: 100000,
  algoColdBoost: 150,
  algoColdHours: 48,
  algoColdViews: 300,
  algoFollowBoost: 2,
  algoTasteBoost: 1.4,
  algoHashtagBoost: 1.15,
  algoSeenPenalty: 0.3,
  algoRandomMin: 0.85,
  algoRandomMax: 1.15,
  algoVipBoost: 4,
};

const ALGO_GROUPS = [
  {
    title: 'Engagement weights',
    note: 'jis signal ka weight zyada ho wo post ko tezi se upar uthata hai. Default me Save sab se strong hai.',
    fields: [
      { key: 'algoLikeWeight', label: 'Like weight', min: 0, max: 1000, step: 1 },
      { key: 'algoCommentWeight', label: 'Comment weight', min: 0, max: 1000, step: 1 },
      { key: 'algoRepostWeight', label: 'Repost weight', min: 0, max: 1000, step: 1 },
      { key: 'algoShareWeight', label: 'Share weight', min: 0, max: 1000, step: 1 },
      { key: 'algoSaveWeight', label: 'Save weight', min: 0, max: 1000, step: 1 },
      { key: 'algoViewWeight', label: 'Views weight (log scale)', min: 0, max: 1000, step: 1 },
    ],
  },
  {
    title: 'Freshness & discovery',
    note: 'purani posts kitni jaldi neeche jayen aur naye creators ko shuru me kitna boost mile.',
    fields: [
      { key: 'algoFreshnessHours', label: 'Freshness half-life (hours)', min: 1, max: 720, step: 1 },
      { key: 'algoVelocityWeight', label: 'View velocity weight', min: 0, max: 10, step: 0.05 },
      { key: 'algoVelocityCap', label: 'Velocity view cap', min: 0, max: 1000000000, step: 1000 },
      { key: 'algoColdBoost', label: 'Cold-start boost', min: 0, max: 10000, step: 10 },
      { key: 'algoColdHours', label: 'Cold-start window (hours)', min: 1, max: 720, step: 1 },
      { key: 'algoColdViews', label: 'Cold-start max views', min: 0, max: 1000000000, step: 10 },
      { key: 'algoVipBoost', label: 'VIP creator boost', min: 1, max: 100, step: 0.5 },
    ],
  },
  {
    title: 'Personalisation multipliers',
    note: 'har viewer ke liye: follow/interest/seen history ka asar aur random exploration (feed refresh par variety).',
    fields: [
      { key: 'algoFollowBoost', label: 'Follow boost', min: 0, max: 50, step: 0.05 },
      { key: 'algoTasteBoost', label: 'Taste affinity boost', min: 0, max: 50, step: 0.05 },
      { key: 'algoHashtagBoost', label: 'Hashtag affinity boost', min: 0, max: 50, step: 0.05 },
      { key: 'algoSeenPenalty', label: 'Seen penalty', min: 0, max: 1, step: 0.01 },
      { key: 'algoRandomMin', label: 'Exploration min factor', min: 0, max: 2, step: 0.01 },
      { key: 'algoRandomMax', label: 'Exploration max factor', min: 0, max: 2, step: 0.01 },
    ],
  },
];

const ADSTERRA_BANNER_SIZES = ['300x250', '320x50', '728x90', '160x600', '468x60'];

const BOOST_SCALAR_KEYS = ['boostEnabled', 'boostAdMinutes', 'boostCooldownMinutes', 'boostPerFeed'];

function CoinTabIcon() {
  return <CoinMark size={14} />;
}

const BOOST_DEFAULTS = {
  boostEnabled: true,
  boostAdMinutes: 15,
  boostCooldownMinutes: 60,
  boostPerFeed: 2,
  boostCoinOptions: [
    { minutes: 10, coins: 500 },
    { minutes: 30, coins: 1000 },
    { minutes: 60, coins: 2000 },
  ],
};

const CONTROL_KEYS = [
  'phase1Enabled', 'phase2Enabled', 'continuousAdsEnabled', 'reelsAdsEnabled', 'adGapEnabled', 'circleAdEnabled', 'circleAdCooldownMinutes', 'timerAdsEnabled', 'withdrawalEnabled',
  'walletAccessMode', 'liveAccessMode', 'creatorVerificationMode', 'uploadAccessMode',
  'comingSoonEnabled', 'depositEnabled',
  'networkAdsEnabled', 'adsenseClient', 'adsenseSlotFeed', 'adsenseSlotPost', 'adsenseSlotExplore', 'adsenseSlotProfile', 'adsenseSlotMessages',
  'adsProvider', 'adsterraFeedKey', 'adsterraFeedSize', 'adsterraPostKey', 'adsterraPostSize',
  'adsterraExploreKey', 'adsterraExploreSize', 'adsterraProfileKey', 'adsterraProfileSize', 'adsterraMessagesKey', 'adsterraMessagesSize',
  'adsterraFeedEnabled', 'adsterraPostEnabled', 'adsterraExploreEnabled', 'adsterraProfileEnabled', 'adsterraMessagesEnabled', 'adsterraPushCode',
  'admobRewardedEnabled', 'admobRewardedUnitId', 'admobTestMode',
  'fakeGateEnabled', 'adGraceSeconds', 'admobMinWatchSeconds',
  'adultBlockerEnabled', 'adultDetectionEnabled', 'suspensionMaxDays',
  'platformFeePercent', 'efyUsdRate', 'usdPkrRate', 'adInterval', 'adTimerSeconds', 'dailyPhase2Quota',
  'marketOpenEnabled', 'marketOpenTime', 'marketCloseTime',
  'withdrawalMinEfy', 'creatorMinViews', 'creatorMinLikes', 'creatorMinFollowers', 'creatorMinReferrals',
  'walletUnlockHours', 'walletMinUploads', 'walletMinReferrals', 'walletMinEfy',
  'uploadDailyRequests', 'uploadDailyFiles', 'uploadDailyMb',
  'uploadPhotosPerPost', 'uploadMaxPosts', 'uploadMaxReels', 'uploadDailyLimit',
  'dailyTipLimitEfy',
  'streakTaskLikeEnabled', 'streakTaskCommentEnabled', 'streakTaskFollowEnabled', 'streakAdRequired',
  'streakTaskLikeXp', 'streakTaskCommentXp', 'streakTaskFollowXp', 'streakClaimXp',
  'welcomeBonusEfy', 'referralNewUserBonusEfy', 'dailyBonusLadder', 'creatorEarningsEnabled', 'creatorCpmEfy',
  'agencyEnabled', 'agencyMaxCommissionPercent',
  ...ALGO_KEYS,
  ...BOOST_SCALAR_KEYS,
  'boostCoinOptions',
];

const NUMERIC_KEYS = [
  'suspensionMaxDays',
  'adInterval', 'adTimerSeconds', 'adGraceSeconds', 'admobMinWatchSeconds', 'dailyPhase2Quota', 'circleAdCooldownMinutes', 'withdrawalMinEfy', 'creatorMinViews', 'creatorMinLikes',
  'creatorMinFollowers', 'creatorMinReferrals', 'walletUnlockHours', 'walletMinUploads',
  'walletMinReferrals', 'walletMinEfy',
  'uploadDailyRequests', 'uploadDailyFiles', 'uploadDailyMb',
  'uploadPhotosPerPost', 'uploadMaxPosts', 'uploadMaxReels', 'uploadDailyLimit',
  'dailyTipLimitEfy',
  'streakTaskLikeXp', 'streakTaskCommentXp', 'streakTaskFollowXp', 'streakClaimXp',
  'welcomeBonusEfy', 'referralNewUserBonusEfy', 'creatorCpmEfy',
  'agencyMaxCommissionPercent',
  ...ALGO_KEYS,
  'boostAdMinutes', 'boostCooldownMinutes', 'boostPerFeed',
];

const ALERT_CATEGORY_LABELS = {
  error: 'Server error',
  glitch: 'App glitch',
  live_security: 'Live 18+',
  algorithm: 'Algorithm',
};

function alertDetailText(detail) {
  if (!detail) return '';
  try {
    const data = JSON.parse(detail);
    if (data.message) return String(data.message);
    if (data.postId) return `Live ${shortId(data.postId)} · score ${Number(data.score || 0).toFixed(2)} · ${data.source || 'host'} · @${data.reporter || 'unknown'}`;
    if (data.anomaly) return data.anomaly.message || JSON.stringify(data.anomaly);
    if (data.check) return `${data.check} · ${data.issue || `HTTP ${data.status}`} · ${data.ms}ms`;
    if (data.kind) return `${data.page || '/'} · ${data.message || ''}`;
    return JSON.stringify(data);
  } catch {
    return detail;
  }
}

const PERM_FOR = {
  phase1Enabled: 'settings:phase',
  phase2Enabled: 'settings:phase',
  continuousAdsEnabled: 'settings:continuous',
  reelsAdsEnabled: 'settings:ads',
  adGapEnabled: 'settings:ads',
  circleAdEnabled: 'settings:ads',
  circleAdCooldownMinutes: 'settings:ads',
  timerAdsEnabled: 'settings:ads',
  networkAdsEnabled: 'settings:ads',
  adsenseClient: 'settings:ads',
  adsenseSlotFeed: 'settings:ads',
  adsenseSlotPost: 'settings:ads',
  adsenseSlotExplore: 'settings:ads',
  adsenseSlotProfile: 'settings:ads',
  adsenseSlotMessages: 'settings:ads',
  adsProvider: 'settings:ads',
  adsterraFeedKey: 'settings:ads',
  adsterraFeedSize: 'settings:ads',
  adsterraPostKey: 'settings:ads',
  adsterraPostSize: 'settings:ads',
  adsterraExploreKey: 'settings:ads',
  adsterraExploreSize: 'settings:ads',
  adsterraProfileKey: 'settings:ads',
  adsterraProfileSize: 'settings:ads',
  adsterraMessagesKey: 'settings:ads',
  adsterraMessagesSize: 'settings:ads',
  adsterraFeedEnabled: 'settings:ads',
  adsterraPostEnabled: 'settings:ads',
  adsterraExploreEnabled: 'settings:ads',
  adsterraProfileEnabled: 'settings:ads',
  adsterraMessagesEnabled: 'settings:ads',
  adsterraPushCode: 'settings:ads',
  admobRewardedEnabled: 'settings:ads',
  admobRewardedUnitId: 'settings:ads',
  admobTestMode: 'settings:ads',
  fakeGateEnabled: 'settings:phase',
  adGraceSeconds: 'settings:ads',
  admobMinWatchSeconds: 'settings:ads',
  withdrawalEnabled: 'settings:withdrawal',
  walletAccessMode: 'settings:withdrawal',
  liveAccessMode: 'member:manage',
  creatorVerificationMode: 'member:manage',
  uploadAccessMode: 'settings:phase',
  comingSoonEnabled: 'settings:phase',
  depositEnabled: 'settings:withdrawal',
  adultBlockerEnabled: 'settings:adult',
  adultDetectionEnabled: 'settings:adult',
  suspensionMaxDays: 'member:manage',
  platformFeePercent: 'settings:fees',
  efyUsdRate: 'settings:price',
  usdPkrRate: 'settings:price',
  adInterval: 'settings:ads',
  adTimerSeconds: 'settings:ads',
  dailyPhase2Quota: 'settings:ads',
  marketOpenEnabled: 'settings:market',
  marketOpenTime: 'settings:market',
  marketCloseTime: 'settings:market',
  withdrawalMinEfy: 'settings:withdrawal',
  creatorMinViews: 'member:manage',
  creatorMinLikes: 'member:manage',
  creatorMinFollowers: 'member:manage',
  creatorMinReferrals: 'member:manage',
  walletUnlockHours: 'settings:withdrawal',
  walletMinUploads: 'settings:withdrawal',
  walletMinReferrals: 'settings:withdrawal',
  walletMinEfy: 'settings:withdrawal',
  uploadDailyRequests: 'settings:phase',
  uploadDailyFiles: 'settings:phase',
  uploadDailyMb: 'settings:phase',
  uploadPhotosPerPost: 'settings:phase',
  uploadMaxPosts: 'settings:phase',
  uploadMaxReels: 'settings:phase',
  uploadDailyLimit: 'settings:phase',
  dailyTipLimitEfy: 'settings:phase',
  streakTaskLikeEnabled: 'settings:phase',
  streakTaskCommentEnabled: 'settings:phase',
  streakTaskFollowEnabled: 'settings:phase',
  streakAdRequired: 'settings:ads',
  streakTaskLikeXp: 'settings:phase',
  streakTaskCommentXp: 'settings:phase',
  streakTaskFollowXp: 'settings:phase',
  streakClaimXp: 'settings:phase',
  welcomeBonusEfy: 'settings:phase',
  referralNewUserBonusEfy: 'settings:fees',
  dailyBonusLadder: 'settings:phase',
  creatorEarningsEnabled: 'settings:fees',
  creatorCpmEfy: 'settings:fees',
  agencyEnabled: 'settings:fees',
  agencyMaxCommissionPercent: 'settings:fees',
  ...Object.fromEntries(ALGO_KEYS.map((key) => [key, 'settings:phase'])),
  ...Object.fromEntries([...BOOST_SCALAR_KEYS, 'boostCoinOptions'].map((key) => [key, 'settings:phase'])),
};

const STATUS_TONE = { active: 'emerald', paused: 'amber', stopped: 'red', draft: 'muted' };

const ROLE_MATRIX = {
  SUPER_ADMIN: ['All platform controls', 'Ads & phases', 'Fees & kill-switches', 'Moderation', 'Staff & audit'],
  AD_MANAGER_ADMIN: ['Phase 1 & 2', 'Continuous ads', 'Ad cadence', 'Create/edit ads'],
  MODERATOR_ADMIN: ['Adult blocker', 'Content moderation', '18+ review'],
  FINANCE_ADMIN: ['Withdrawal kill-switch', 'Fee split', 'Withdrawals & deposits', 'Audit log'],
};

const ALL_ROLE_OPTIONS = [
  { value: 'USER', label: 'Member' },
  { value: 'SUPER_ADMIN', label: 'Super Admin' },
  { value: 'AD_MANAGER_ADMIN', label: 'Ad Manager' },
  { value: 'MODERATOR_ADMIN', label: 'Moderator' },
  { value: 'FINANCE_ADMIN', label: 'Finance Admin' },
];

function statusBadge(status) {
  return <span className={`badge badge-${STATUS_TONE[status] || 'muted'}`}>{status}</span>;
}

function roleName(roles, value) {
  return roles?.find((role) => role.value === value)?.label || value.replaceAll('_', ' ');
}

function paymentMethodLabel(meta) {
  if (meta?.serviceName) return meta.serviceName;
  if (meta?.method === 'mobile_wallet') return 'Mobile wallet';
  if (meta?.method === 'bank') return 'Bank transfer';
  return 'Payment service';
}

function serviceKindLabel(kind) {
  if (kind === 'mobile_wallet') return 'Mobile wallet';
  if (kind === 'bank') return 'Bank transfer';
  return 'Other service';
}

function summarize(value) {
  if (!value || typeof value !== 'object') return '—';
  const parts = Object.entries(value)
    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
    .slice(0, 3)
    .map(([k, v]) => `${k}=${String(v)}`);
  return parts.join(' · ') || '—';
}

function AdminTwoFactorGate({ status, onVerified }) {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState(status?.error || '');

  const verify = async (event) => {
    event.preventDefault();
    if (!password) {
      setError('Enter the admin password.');
      return;
    }
    setVerifying(true);
    setError('');
    try {
      await api.post('/auth/admin-unlock', { password });
      onVerified();
    } catch (err) {
      setError(err.message || 'Verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="page admin-shell">
      <div className="admin-gate">
        <div className="admin-gate-card">
          <span className="admin-gate-icon"><Lock size={22} /></span>
          <span className="eyebrow"><ShieldCheck size={12} /> Admin security check</span>
          <h1>Enter admin password</h1>
          <p className="sub">
            The control room is password protected. Enter the admin password to unlock it on this device.
          </p>
          <form onSubmit={verify} className="form-stack">
            <div className="field">
              <label className="field-label" htmlFor="admin-password">Admin password</label>
              <div className="input-affix">
                <span className="affix-icon"><KeyRound size={14} /></span>
                <input
                  id="admin-password"
                  className="input"
                  type={show ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  onKeyUp={(event) => setCaps(Boolean(event.getModifierState && event.getModifierState('CapsLock')))}
                  onKeyDown={(event) => setCaps(Boolean(event.getModifierState && event.getModifierState('CapsLock')))}
                  placeholder="Admin password"
                />
                <button type="button" className="affix" onClick={() => setShow((current) => !current)} aria-label={show ? 'Hide password' : 'Show password'}>
                  {show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {caps && <div className="caps-hint">Caps Lock is ON — passwords are case-sensitive.</div>}
            </div>
            {error && <div className="field-error">{error}</div>}
            <button type="submit" className="btn btn-primary btn-block" disabled={verifying || !password}>
              {verifying ? <><Spinner /> Verifying…</> : <><ShieldCheck size={14} /> Unlock control room</>}
            </button>
          </form>
          <p className="settings-note">
            This unlock lasts 8 hours on this device. “Lock panel” or signing out revokes it immediately.
            Five wrong attempts lock the admin unlock for 15 minutes — the lock is stored in the audit log and survives server restarts.
          </p>
        </div>
      </div>
    </div>
  );
}

export function Admin() {  const { user, can, isAdmin, toast, platform } = useApp();
  const [active, setActive] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [adminGate, setAdminGate] = useState(null);
  const [overview, setOverview] = useState(null);
  const [settings, setSettings] = useState(null);
  const [draft, setDraft] = useState(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [fakeGate, setFakeGate] = useState(null);
  const [fakeGateBusy, setFakeGateBusy] = useState(false);

  const [adsData, setAdsData] = useState(null);
  const [adStatus, setAdStatus] = useState('all');
  const [adPhase, setAdPhase] = useState('all');
  const [adBusy, setAdBusy] = useState('');
  const [adEditor, setAdEditor] = useState(null);
  const [adPreview, setAdPreview] = useState(null);
  const [adControls, setAdControls] = useState({ adTimerSeconds: '15', adInterval: '1', reelsAdsEnabled: true, adGapEnabled: true, circleAdEnabled: true, circleAdCooldownMinutes: '5', timerAdsEnabled: true });
  const [adControlsBusy, setAdControlsBusy] = useState(false);
  const [coinAds, setCoinAds] = useState([]);
  const [coinRewardDraft, setCoinRewardDraft] = useState({});
  const [coinAdBusy, setCoinAdBusy] = useState('');

  const [moderation, setModeration] = useState(null);
  const [modFilter, setModFilter] = useState('all');
  const [adultFlags, setAdultFlags] = useState(null);
  const [safetyAction, setSafetyAction] = useState(null);
  const [safetyDraft, setSafetyDraft] = useState({ message: '', days: '', reason: '' });
  const [safetyBusy, setSafetyBusy] = useState(false);

  const [staff, setStaff] = useState(null);
  const [roles, setRoles] = useState(null);
  const [audit, setAudit] = useState(null);
  const [auditLoading, setAuditLoading] = useState(false);

  const [alerts, setAlerts] = useState(null);
  const [alertFilter, setAlertFilter] = useState('open');
  const [alertBusy, setAlertBusy] = useState('');
  const [alertSummary, setAlertSummary] = useState(null);
  const [monitorState, setMonitorState] = useState(null);

  const [members, setMembers] = useState(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberEditor, setMemberEditor] = useState(null);
  const [memberDetailId, setMemberDetailId] = useState(null);
  const [levels, setLevels] = useState(null);
  const [levelBusy, setLevelBusy] = useState('');

  const [referrals, setReferrals] = useState(null);
  const [commissionDraft, setCommissionDraft] = useState('');
  const [commissionBusy, setCommissionBusy] = useState(false);

  const [agencies, setAgencies] = useState(null);
  const [agencyBusy, setAgencyBusy] = useState('');

  const [creators, setCreators] = useState(null);
  const [creatorFilter, setCreatorFilter] = useState('pending');
  const [creatorReview, setCreatorReview] = useState(null);
  const [reviewNote, setReviewNote] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);

  const [payments, setPayments] = useState(null);
  const [paymentStatus, setPaymentStatus] = useState('pending');
  const [paymentType, setPaymentType] = useState('all');
  const [paymentReview, setPaymentReview] = useState(null);
  const [paymentNote, setPaymentNote] = useState('');
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [services, setServices] = useState([]);
  const [serviceEditor, setServiceEditor] = useState(null);
  const [serviceBusy, setServiceBusy] = useState(false);
  const [prelaunch, setPrelaunch] = useState(null);
  const [prelaunchLoading, setPrelaunchLoading] = useState(false);

  const fxSaved = fxRates(settings || platform);
  const fxDraft = fxRates({
    efyUsdRate: Number(draft?.efyUsdRate) > 0 ? draft.efyUsdRate : fxSaved.efyUsdRate,
    usdPkrRate: Number(draft?.usdPkrRate) > 0 ? draft.usdPkrRate : fxSaved.usdPkrRate,
  });

  const tabs = useMemo(() => [    { key: 'overview', label: 'Overview', icon: LayoutDashboard, show: true },
    {
      key: 'controls',
      label: 'Engine controls',
      icon: SlidersHorizontal,
      show: ['settings:phase', 'settings:continuous', 'settings:withdrawal', 'settings:fees', 'settings:market', 'settings:adult', 'settings:ads'].some(can),
    },
    { key: 'live', label: 'Live controls', icon: Radio, show: can('settings:phase') },
    { key: 'ads', label: 'Ad manager', icon: Megaphone, show: can('ads:manage') },
    {
      key: 'coins',
      label: 'Coin controls',
      icon: CoinTabIcon,
      show: ['settings:price', 'settings:fees', 'settings:phase', 'settings:ads', 'settings:withdrawal'].some(can),
    },
    { key: 'diamond', label: 'Diamond EFY', icon: Gem, show: can('settings:withdrawal') || can('settings:fees') },
    { key: 'transactions', label: 'Transactions', icon: Banknote, show: can('settings:withdrawal') },
    { key: 'services', label: 'Services', icon: Wallet, show: can('settings:withdrawal') },
    { key: 'prelaunch', label: 'Pre-launch', icon: Rocket, show: can('member:manage') },
    { key: 'moderation', label: 'Moderation', icon: ShieldAlert, show: can('content:moderate') },
    { key: 'monitors', label: 'Monitors', icon: Activity, show: can('content:moderate') },
    { key: 'members', label: 'Members', icon: UserPlus, show: can('member:manage') },
    { key: 'referrals', label: 'Referrals', icon: GitBranch, show: can('settings:fees') },
    { key: 'agencies', label: 'Agencies', icon: Building2, show: can('member:manage') || can('settings:fees') },
    { key: 'boosts', label: 'Boosts', icon: Rocket, show: can('settings:phase') },
    { key: 'creators', label: 'Creator requests', icon: BadgeCheck, show: can('member:manage') },
    { key: 'team', label: 'Staff & audit', icon: Users, show: can('staff:manage') || can('audit:read') },
  ].filter((tab) => tab.show), [can]);

  useEffect(() => {
    if (active !== 'overview' && !tabs.some((tab) => tab.key === active)) setActive('overview');
  }, [tabs, active]);

  const loadOverview = async () => {
    try {
      setOverview(await api.get('/admin/overview'));
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const draftFromSettings = (source) => Object.fromEntries(CONTROL_KEYS.map((key) => [
    key,
    key === 'boostCoinOptions' && Array.isArray(source?.[key])
      ? source[key].map((item) => ({ minutes: item.minutes, coins: item.coins }))
      : key === 'dailyBonusLadder' && Array.isArray(source?.[key])
        ? source[key].map((amount) => String(amount))
        : source?.[key],
  ]));

  const syncAdControls = (source) => {
    setAdControls({
      adTimerSeconds: String(source?.adTimerSeconds ?? 15),
      adInterval: String(source?.adInterval ?? 1),
      reelsAdsEnabled: source?.reelsAdsEnabled !== false,
      adGapEnabled: source?.adGapEnabled !== false,
      circleAdEnabled: source?.circleAdEnabled !== false,
      circleAdCooldownMinutes: String(source?.circleAdCooldownMinutes ?? 5),
      timerAdsEnabled: source?.timerAdsEnabled !== false,
    });
  };

  const loadSettings = async () => {
    try {
      const data = await api.get('/admin/settings');
      setSettings(data.settings);
      setDraft(draftFromSettings(data.settings));
      syncAdControls(data.settings);
      setCommissionDraft(String(data.settings?.referralCommissionPercent ?? ''));
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const loadFakeGate = async () => {
    if (!can('member:manage')) return;
    setFakeGateBusy(true);
    try {
      setFakeGate(await api.get('/admin/fake-gate'));
    } catch {
      /* report is optional */
    } finally {
      setFakeGateBusy(false);
    }
  };

  const loadCoinAds = async () => {
    if (!can('ads:manage')) {
      setCoinAds([]);
      return;
    }
    try {
      const data = await api.get('/admin/ads?status=active');
      const items = data.items || [];
      setCoinAds(items);
      setCoinRewardDraft(Object.fromEntries(items.map((ad) => [ad.id, String(ad.rewardEfy ?? '')])));
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const saveCoinReward = async (ad) => {
    setCoinAdBusy(ad.id);
    try {
      const data = await api.patch(`/admin/ads/${ad.id}`, { rewardEfy: coinRewardDraft[ad.id] });
      setCoinAds((current) => current.map((item) => (item.id === ad.id ? data.ad : item)));
      setCoinRewardDraft((current) => ({ ...current, [ad.id]: String(data.ad.rewardEfy ?? '') }));
      toast(`“${ad.title}” reward updated to ${formatEfy(data.ad.rewardEfy)} EFY.`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setCoinAdBusy('');
    }
  };

  const loadAds = async () => {
    try {
      const data = await api.get(`/admin/ads${qs({
        status: adStatus === 'all' ? '' : adStatus,
        phase: adPhase === 'all' ? '' : adPhase,
      })}`);
      setAdsData(data);
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const loadModeration = async () => {
    try {
      const data = await api.get(`/admin/posts?filter=${modFilter}`);
      setModeration(data.items);
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const loadAdultFlags = async () => {
    try {
      const data = await api.get('/admin/adult-flags');
      setAdultFlags(data);
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const loadAlerts = async (status = alertFilter) => {
    try {
      const data = await api.get(`/admin/alerts${qs({ status: status === 'all' ? '' : status })}`);
      setAlerts(data.items);
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const loadAlertSummary = async () => {
    try {
      setAlertSummary(await api.get('/admin/alerts/summary'));
    } catch { /* silent badge refresh */ }
  };

  const loadMonitors = async () => {
    try {
      const [mon, summary] = await Promise.all([api.get('/admin/monitors'), api.get('/admin/alerts/summary')]);
      setMonitorState(mon);
      setAlertSummary(summary);
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const setAlertStatus = async (alert, status) => {
    setAlertBusy(alert.id);
    try {
      const data = await api.patch(`/admin/alerts/${alert.id}`, { status });
      setAlerts((current) => current?.map((item) => (item.id === alert.id ? data.alert : item)) || current);
      loadAlertSummary();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAlertBusy('');
    }
  };

  const loadAudit = async (page = 1, append = false) => {
    setAuditLoading(true);
    try {
      const data = await api.get(`/admin/audit?page=${page}`);
      setAudit((current) => (append && current ? { ...data, items: [...current.items, ...data.items] } : data));
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAuditLoading(false);
    }
  };

  const loadTeam = async () => {
    try {
      const data = await api.get('/admin/staff');
      setStaff(data.items);
      setRoles(data.roles);
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const loadMembers = async (searchTerm = memberSearch) => {
    try {
      const data = await api.get(`/admin/members${qs({ search: searchTerm, limit: 80 })}`);
      setMembers(data);
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const loadLevels = async () => {
    try {
      const data = await api.get('/admin/levels');
      setLevels(data.items);
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const loadReferrals = async () => {
    try {
      const data = await api.get('/admin/referrals');
      setReferrals(data);
      setCommissionDraft(String(data.commissionPercent));
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const loadAgencies = async () => {
    try {
      setAgencies(await api.get('/admin/agencies'));
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const agencyAction = async (agency, action) => {
    if (action === 'remove' && !window.confirm(`Delete "${agency.name}"? Agency ke members aur pending requests hata diye jayenge.`)) return;
    if (action === 'suspend' && !window.confirm(`Suspend "${agency.name}"? Commission aur naye joins tab tak band rahenge.`)) return;
    setAgencyBusy(String(agency.id));
    try {
      await api.patch(`/admin/agencies/${agency.id}`, { action });
      await loadAgencies();
      toast(action === 'remove' ? 'Agency deleted.' : action === 'suspend' ? 'Agency suspended.' : 'Agency activated.', 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAgencyBusy('');
    }
  };

  const saveLevel = async (level) => {
    setLevelBusy(String(level.id));
    try {
      const rawLimit = level.dailyAdLimit;
      const toCount = (value) => (value === '' || value === null || value === undefined ? 0 : Number(value));
      const data = await api.patch(`/admin/levels/${level.id}`, {
        name: String(level.name || '').trim(),
        badgeColor: String(level.badgeColor || '').trim(),
        reqUploads: toCount(level.reqUploads),
        reqReferrals: toCount(level.reqReferrals),
        reqDays: toCount(level.reqDays),
        reqStreak: toCount(level.reqStreak),
        referralBonus: String(level.referralBonus ?? '0'),
        dailyAdLimit: rawLimit === '' || rawLimit === null || rawLimit === undefined ? null : Number(rawLimit),
      });
      setLevels((current) => current?.map((item) => (item.id === data.level.id ? { ...item, ...data.level } : item)));
      toast(`${data.level.name} level updated.`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setLevelBusy('');
    }
  };

  const editLevel = (id, key, value) => {
    setLevels((current) => current?.map((item) => (item.id === id ? { ...item, [key]: value } : item)));
  };

  const saveCommission = async () => {
    setCommissionBusy(true);
    try {
      const data = await api.patch('/admin/settings', { referralCommissionPercent: commissionDraft });
      setCommissionDraft(String(data.settings.referralCommissionPercent));
      await loadReferrals();
      toast('Referral commission updated.', 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setCommissionBusy(false);
    }
  };

  const loadCreators = async (status = creatorFilter) => {
    try {
      setCreators(await api.get(`/admin/creator-applications${qs({ status })}`));
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const loadPayments = async (status = paymentStatus, type = paymentType) => {
    try {
      setPayments(await api.get(`/admin/payments${qs({
        status,
        type: type === 'all' ? '' : type,
      })}`));
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const loadPaymentServices = async () => {
    try {
      const data = await api.get('/admin/payment-services');
      setServices(data.items || []);
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const openServiceEditor = (service) => {
    setServiceEditor(service ? {
      mode: 'edit',
      id: service.id,
      name: service.name,
      kind: service.kind,
      accountTitle: service.accountTitle || '',
      accountNumber: service.accountNumber || '',
      instructions: service.instructions || '',
      enabled: service.enabled !== false,
      depositEnabled: service.depositEnabled !== false,
      withdrawEnabled: service.withdrawEnabled !== false,
    } : {
      mode: 'create',
      name: '',
      kind: 'mobile_wallet',
      accountTitle: '',
      accountNumber: '',
      instructions: '',
      enabled: true,
      depositEnabled: true,
      withdrawEnabled: true,
    });
  };

  const patchServiceEditor = (key, value) => setServiceEditor((current) => (current ? { ...current, [key]: value } : current));

  const savePaymentService = async () => {
    if (!serviceEditor || serviceBusy) return;
    const name = serviceEditor.name.trim();
    if (name.length < 2) {
      toast('Service name kam se kam 2 characters ka ho.', 'error');
      return;
    }
    setServiceBusy(true);
    try {
      const payload = {
        name,
        kind: serviceEditor.kind,
        accountTitle: serviceEditor.accountTitle.trim(),
        accountNumber: serviceEditor.accountNumber.trim(),
        instructions: serviceEditor.instructions.trim(),
        enabled: Boolean(serviceEditor.enabled),
        depositEnabled: Boolean(serviceEditor.depositEnabled),
        withdrawEnabled: Boolean(serviceEditor.withdrawEnabled),
      };
      if (serviceEditor.mode === 'edit') {
        await api.patch(`/admin/payment-services/${serviceEditor.id}`, payload);
        toast(`${name} updated.`, 'success');
      } else {
        await api.post('/admin/payment-services', payload);
        toast(`${name} added.`, 'success');
      }
      setServiceEditor(null);
      await loadPaymentServices();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setServiceBusy(false);
    }
  };

  const removePaymentService = async (service) => {
    if (serviceBusy) return;
    if (!window.confirm(`${service.name} delete karein? Purani requests ledger me safe rahengi.`)) return;
    setServiceBusy(true);
    try {
      await api.delete(`/admin/payment-services/${service.id}`);
      toast(`${service.name} removed.`, 'warning');
      await loadPaymentServices();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setServiceBusy(false);
    }
  };

  const patchServiceFlag = async (service, field, value) => {
    if (serviceBusy) return;
    setServiceBusy(true);
    try {
      const data = await api.patch(`/admin/payment-services/${service.id}`, { [field]: value });
      setServices((current) => current.map((item) => (item.id === service.id ? data.service : item)));
      const labels = { enabled: 'App me service', depositEnabled: 'Deposits', withdrawEnabled: 'Withdrawals' };
      toast(`${service.name}: ${labels[field] || field} ${value ? 'ON' : 'OFF'}.`, value ? 'success' : 'warning');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setServiceBusy(false);
    }
  };

  const loadPrelaunch = async () => {
    setPrelaunchLoading(true);
    try {
      setPrelaunch(await api.get('/admin/prelaunch'));
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setPrelaunchLoading(false);
    }
  };

  const submitPaymentReview = async () => {
    if (!paymentReview) return;
    const isDiamondPayment = paymentReview.payment.currency === 'diamond' || String(paymentReview.payment.type).startsWith('diamond_');
    const isDepositPayment = paymentReview.payment.type === 'deposit' || paymentReview.payment.type === 'diamond_deposit';
    setPaymentBusy(true);
    try {
      await api.patch(`/admin/payments/${paymentReview.payment.id}`, {
        action: paymentReview.action,
        note: paymentNote.trim(),
      });
      toast(
        paymentReview.action === 'approve'
          ? `${isDepositPayment ? `${isDiamondPayment ? 'Diamond recharge' : 'Deposit'} approved and credited.` : `${isDiamondPayment ? 'Diamond withdrawal' : 'Withdrawal'} approved.`}`
          : `${isDepositPayment ? `${isDiamondPayment ? 'Diamond recharge' : 'Deposit'} request rejected.` : `${isDiamondPayment ? 'Diamond withdrawal' : 'Withdrawal'} rejected — funds refunded to the member.`}`,
        paymentReview.action === 'approve' ? 'success' : 'warning',
      );
      setPaymentReview(null);
      setPaymentNote('');
      loadPayments();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setPaymentBusy(false);
    }
  };

  const submitCreatorReview = async () => {
    if (!creatorReview) return;
    setReviewBusy(true);
    try {
      await api.patch(`/admin/creator-applications/${creatorReview.application.id}`, {
        action: creatorReview.action,
        note: reviewNote.trim(),
      });
      toast(
        creatorReview.action === 'approve'
          ? `@${creatorReview.application.user.username} is now a verified creator.`
          : `@${creatorReview.application.user.username}'s request was rejected.`,
        creatorReview.action === 'approve' ? 'success' : 'warning',
      );
      setCreatorReview(null);
      setReviewNote('');
      loadCreators();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setReviewBusy(false);
    }
  };

  useEffect(() => {
    if (!isAdmin) return undefined;
    let alive = true;
    setAdminGate(null);
    api.get('/auth/admin-unlock/status')
      .then((data) => {
        if (alive) setAdminGate(data);
      })
      .catch((error) => {
        if (alive) setAdminGate({ verified: false, destination: '', error: error.message });
      });
    return () => { alive = false; };
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin || !adminGate?.verified) return undefined;
    let alive = true;
    setLoading(true);
    (async () => {
      if (active === 'overview') await Promise.all([loadOverview(), loadSettings()]);
      if (active === 'controls') await Promise.all([loadSettings(), loadFakeGate()]);
      if (active === 'live') await loadSettings();
      if (active === 'ads') await Promise.all([loadAds(), loadSettings()]);
      if (active === 'coins') await Promise.all([loadSettings(), loadCoinAds()]);
      if (active === 'diamond') await loadSettings();
      if (active === 'transactions') await loadPayments();
      if (active === 'services') await loadPaymentServices();
      if (active === 'prelaunch') await loadPrelaunch();
      if (active === 'moderation') await Promise.all([loadModeration(), loadAdultFlags()]);
      if (active === 'monitors') await Promise.all([loadMonitors(), loadAlerts(alertFilter)]);
      if (active === 'members') {
        const jobs = [loadMembers(''), loadSettings()];
        if (can('member:manage')) jobs.push(loadLevels());
        await Promise.all(jobs);
      }
      if (active === 'boosts') await loadSettings();
      if (active === 'referrals') await loadReferrals();
      if (active === 'agencies') await loadAgencies();
      if (active === 'creators') await loadCreators(creatorFilter);
      if (active === 'team') {
        const jobs = [];
        if (can('staff:manage')) jobs.push(loadTeam());
        if (can('audit:read')) jobs.push(loadAudit(1, false));
        await Promise.all(jobs);
      }
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, adStatus, adPhase, modFilter, isAdmin, adminGate?.verified]);

  useEffect(() => {
    if (active !== 'members' || !can('member:manage')) return undefined;
    const timer = window.setTimeout(() => loadMembers(memberSearch.trim()), 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberSearch]);

  useEffect(() => {
    if (active !== 'creators' || !can('member:manage')) return undefined;
    loadCreators(creatorFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creatorFilter]);

  useEffect(() => {
    if (active !== 'transactions' || !can('settings:withdrawal')) return undefined;
    loadPayments(paymentStatus, paymentType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentStatus, paymentType]);

  useEffect(() => {
    if (active !== 'monitors' || !can('content:moderate')) return undefined;
    loadAlerts(alertFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alertFilter]);

  // Realtime alert stream: the server pushes every new sentinel/client alert
  // over /ws/admin so 18+ live security reports land on the dashboard instantly.
  useEffect(() => {
    if (!isAdmin || !adminGate?.verified || !can('content:moderate')) return undefined;
    loadAlertSummary();
    let ws = null;
    let closed = false;
    let reconnectTimer = null;
    const connect = async () => {
      if (closed) return;
      try {
        const url = await buildWsUrl('/ws/admin');
        if (closed) return;
        ws = new WebSocket(url);
      } catch {
        if (!closed) reconnectTimer = window.setTimeout(connect, 3000);
        return;
      }
      ws.onmessage = (event) => {
        let msg = null;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (msg?.type !== 'alert' || !msg.alert) return;
        const alert = msg.alert;
        setAlertSummary((current) => ({
          ...(current || { open: 0, total: 0, byCategory: {} }),
          open: (current?.open || 0) + 1,
          total: (current?.total || 0) + 1,
          latest: alert.createdAt,
        }));
        setAlerts((current) => {
          if (!current) return current;
          if (alertFilter !== 'all' && alertFilter !== alert.status) return current;
          if (current.some((item) => item.id === alert.id)) return current;
          return [alert, ...current].slice(0, 200);
        });
        const label = ALERT_CATEGORY_LABELS[alert.category] || 'Alert';
        toast(`${alert.category === 'live_security' ? 'LIVE 18+ ALERT' : label}: ${alert.title}`, alert.severity === 'critical' ? 'error' : 'warning');
      };
      ws.onclose = () => {
        if (closed) return;
        reconnectTimer = window.setTimeout(connect, 3000);
      };
      ws.onerror = () => {
        try { ws.close(); } catch { /* ignore */ }
      };
    };
    connect();
    const poll = window.setInterval(() => {
      if (active === 'monitors') loadAlerts(alertFilter);
      loadAlertSummary();
    }, 20000);
    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      window.clearInterval(poll);
      try { ws?.close(); } catch { /* ignore */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, active, alertFilter, adminGate?.verified]);

  if (!isAdmin) {
    return <NotAllowed title="Official account only">The admin panel is reserved for the official Earnify account. Sign in with the official id to manage the platform.</NotAllowed>;
  }

  if (!adminGate) {
    return <div className="page"><div className="col center" style={{ padding: 120 }}><Spinner /></div></div>;
  }

  if (!adminGate.verified) {
    return (
      <AdminTwoFactorGate
        status={adminGate}
        onVerified={() => setAdminGate((current) => ({ ...(current || {}), verified: true }))}
      />
    );
  }

  const normalizeDraftValue = (value) => {
    if (Array.isArray(value)) {
      return value.map((item) => {
        if (item && typeof item === 'object') {
          return JSON.stringify(Object.keys(item).sort().map((key) => [key, String(item[key] ?? '')]));
        }
        return String(item ?? '');
      });
    }
    if (value && typeof value === 'object') {
      return JSON.stringify(Object.keys(value).sort().map((key) => [key, String(value[key] ?? '')]));
    }
    return String(value ?? '');
  };

  const sameDraftValue = (a, b) => JSON.stringify(normalizeDraftValue(a)) === JSON.stringify(normalizeDraftValue(b));

  const dirtyKeys = settings && draft
    ? CONTROL_KEYS.filter((key) => !sameDraftValue(draft[key], settings[key]) && can(PERM_FOR[key]))
    : [];

  const setField = (key, value) => setDraft((current) => ({ ...current, [key]: value }));

  const saveAdControls = async () => {
    setAdControlsBusy(true);
    try {
      const data = await api.patch('/admin/settings', {
        adTimerSeconds: Number(adControls.adTimerSeconds),
        adInterval: Number(adControls.adInterval),
        reelsAdsEnabled: Boolean(adControls.reelsAdsEnabled),
        adGapEnabled: Boolean(adControls.adGapEnabled),
        circleAdEnabled: Boolean(adControls.circleAdEnabled),
        circleAdCooldownMinutes: Number(adControls.circleAdCooldownMinutes),
        timerAdsEnabled: Boolean(adControls.timerAdsEnabled),
      });
      setSettings(data.settings);
      setDraft(draftFromSettings(data.settings));
      syncAdControls(data.settings);
      toast('Ad timer, gap aur on/off updated.', 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAdControlsBusy(false);
    }
  };

  const saveSettings = async () => {
    if (!dirtyKeys.length) return;
    const patch = {};
    dirtyKeys.forEach((key) => {
      const value = draft[key];
      if (key === 'boostCoinOptions') {
        patch[key] = (value || []).map((item) => ({ minutes: Number(item.minutes), coins: Number(item.coins) }));
      } else if (key === 'dailyBonusLadder') {
        patch[key] = (value || []).map((amount) => Number(amount));
      } else if (typeof value === 'boolean') patch[key] = value;
      else if (NUMERIC_KEYS.includes(key)) patch[key] = Number(value);
      else patch[key] = String(value);
    });
    setSavingSettings(true);
    try {
      const data = await api.patch('/admin/settings', patch);
      setSettings(data.settings);
      setDraft(draftFromSettings(data.settings));
      syncAdControls(data.settings);
      toast('Platform controls updated. Audit entry written.', 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const updateBoostOption = (index, field, value) => {
    setDraft((current) => ({
      ...current,
      boostCoinOptions: (current.boostCoinOptions || []).map((item, i) => (
        i === index ? { ...item, [field]: value } : item
      )),
    }));
  };

  const addBoostOption = () => {
    setDraft((current) => {
      const list = current.boostCoinOptions || [];
      if (list.length >= 8) return current;
      const last = list[list.length - 1];
      const minutes = last ? Number(last.minutes) + 10 : 10;
      const coins = last ? Math.max(1, Math.round(Number(last.coins) * 1.5)) : 10;
      return {
        ...current,
        boostCoinOptions: [
          ...list,
          { minutes: Number.isFinite(minutes) ? minutes : 10, coins: Number.isFinite(coins) ? coins : 10 },
        ],
      };
    });
  };

  const removeBoostOption = (index) => {
    setDraft((current) => ({
      ...current,
      boostCoinOptions: (current.boostCoinOptions || []).filter((_, i) => i !== index),
    }));
  };

  const resetBoostDefaults = () => {
    setDraft((current) => ({
      ...current,
      boostCoinOptions: BOOST_DEFAULTS.boostCoinOptions.map((item) => ({ ...item })),
    }));
  };

  const patchAd = async (ad, patch) => {
    setAdBusy(ad.id);
    try {
      const data = await api.patch(`/admin/ads/${ad.id}`, patch);
      setAdsData((current) => current
        ? { ...current, items: current.items.map((item) => (item.id === ad.id ? data.ad : item)) }
        : current);
      toast(`“${ad.title}” updated.`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAdBusy('');
    }
  };

  const moderate = async (post, patch, message) => {
    try {
      await api.patch(`/admin/posts/${post.id}`, patch);
      setModeration((current) => current?.map((item) => (item.id === post.id ? { ...item, ...patch } : item)));
      toast(message, 'success');
      loadModeration();
      loadAdultFlags();
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const changeRole = async (member, role) => {
    if (role === member.role) return;
    try {
      await api.patch(`/admin/staff/${member.id}`, { role });
      setStaff((current) => (role === 'USER'
        ? current?.filter((item) => item.id !== member.id)
        : current?.map((item) => (item.id === member.id ? { ...item, role, roleLabel: roleName(roles, role) } : item))));
      toast(
        role === 'USER'
          ? `@${member.username} staff access removed.`
          : `@${member.username} is now ${roleName([...(roles || []), { value: 'USER', label: 'Member' }], role)}.`,
        role === 'USER' ? 'warning' : 'success',
      );
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const safetyLimitDays = Math.max(1, Math.min(365, Number(settings?.suspensionMaxDays ?? adultFlags?.suspensionMaxDays ?? 7) || 7));

  const openSafety = (mode, member) => {
    setSafetyAction({ mode, member });
    setSafetyDraft({ message: '', days: String(safetyLimitDays), reason: '' });
  };

  const closeSafety = () => {
    if (!safetyBusy) setSafetyAction(null);
  };

  const mergeMember = (updated) => {
    if (!updated) return;
    setMembers((current) => (current
      ? { ...current, items: current.items.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)) }
      : current));
    setAdultFlags((current) => (current
      ? {
        ...current,
        items: current.items.map((item) => (item.member?.id === updated.id
          ? { ...item, member: { ...item.member, ...updated } }
          : item)),
      }
      : current));
  };

  const submitSafety = async () => {
    if (!safetyAction) return;
    const { mode, member } = safetyAction;
    setSafetyBusy(true);
    try {
      if (mode === 'warn') {
        if (safetyDraft.message.trim().length < 3) {
          toast('Write a short warning message first.', 'error');
          return;
        }
        const data = await api.post(`/admin/members/${member.id}/warn`, { message: safetyDraft.message.trim() });
        mergeMember(data.member);
        toast(`Warning sent to @${member.username}.`, 'success');
      } else if (mode === 'suspend') {
        const days = Math.max(1, Math.min(safetyLimitDays, Number(safetyDraft.days) || safetyLimitDays));
        const data = await api.post(`/admin/members/${member.id}/suspend`, {
          days,
          reason: safetyDraft.reason.trim(),
        });
        mergeMember(data.member);
        toast(data.message, 'warning');
      } else if (mode === 'restore') {
        const data = await api.post(`/admin/members/${member.id}/restore`, {});
        mergeMember(data.member);
        toast(`@${member.username} access restored.`, 'success');
      } else if (mode === 'delete') {
        await api.delete(`/admin/members/${member.id}`);
        setMembers((current) => (current
          ? { ...current, items: current.items.filter((item) => item.id !== member.id) }
          : current));
        setAdultFlags((current) => (current
          ? { ...current, items: current.items.filter((item) => item.member?.id !== member.id) }
          : current));
        toast(`@${member.username} account deleted.`, 'warning');
      }
      loadAdultFlags();
      setSafetyAction(null);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setSafetyBusy(false);
    }
  };

  const engineLive = settings?.phase1Enabled && settings?.phase2Enabled;
  const boostOptions = Array.isArray(draft?.boostCoinOptions) ? draft.boostCoinOptions : [];

  return (
    <div className="page admin-shell">
      <div className="admin-banner">
        <div className="left">
          <span className="shield"><ShieldCheck size={21} /></span>
          <div>
            <h1>Master Admin <span className="badge badge-gold">{user.roleLabel || user.role}</span></h1>
            <p className="sub">Two-phase ad engine, EFY economy, moderation and RBAC — every action is audited.</p>
          </div>
        </div>
        <div className="right">
          <span className={`badge ${engineLive ? 'badge-emerald' : 'badge-amber'}`}>
            {engineLive ? 'Engine live' : 'Engine paused'}
          </span>
          <span className="badge badge-muted no-dot"><Clock size={10} /> {formatDateTime(new Date())}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
            if (active === 'overview') { loadOverview(); loadSettings(); }
            if (active === 'controls') loadSettings();
            if (active === 'live') loadSettings();
            if (active === 'ads') loadAds();
            if (active === 'coins') { loadSettings(); loadCoinAds(); }
            if (active === 'transactions') loadPayments();
            if (active === 'services') loadPaymentServices();
            if (active === 'prelaunch') loadPrelaunch();
            if (active === 'moderation') { loadModeration(); loadAdultFlags(); }
            if (active === 'monitors') { loadMonitors(); loadAlerts(); }
            if (active === 'members') { loadMembers(''); if (can('member:manage')) loadLevels(); }
            if (active === 'referrals') loadReferrals();
            if (active === 'agencies') loadAgencies();
            if (active === 'boosts') loadSettings();
            if (active === 'team') { if (can('staff:manage')) loadTeam(); if (can('audit:read')) loadAudit(1); }
          }}>
            <RefreshCw size={13} /> Refresh
          </button>
          <button type="button" className="btn btn-ghost btn-sm admin-lock-btn" onClick={async () => {
            try {
              await api.post('/auth/admin-lock', {});
              setAdminGate((current) => ({ ...(current || {}), verified: false }));
              toast('Admin panel locked.', 'success');
            } catch (err) {
              toast(err.message || 'Could not lock the panel.', 'error');
            }
          }}>
            <Lock size={13} /> Lock panel
          </button>
        </div>
      </div>

      <div className="admin-tabs" role="tablist">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active === tab.key}
              className={cx('admin-tab', active === tab.key && 'active')}
              onClick={() => setActive(tab.key)}
            >
              <Icon /> {tab.label}
              {tab.key === 'monitors' && alertSummary?.open ? (
                <span className="mon-tab-count">{alertSummary.open > 99 ? '99+' : alertSummary.open}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      {loading && !(
        (active === 'overview' && overview) ||
        (active === 'controls' && settings) ||
        (active === 'live' && settings) ||
        (active === 'ads' && adsData) ||
        (active === 'coins' && settings) ||
        (active === 'diamond' && settings) ||
        (active === 'transactions' && payments) ||
        (active === 'moderation' && moderation) ||
        (active === 'monitors' && monitorState) ||
        (active === 'members' && members) ||
        (active === 'referrals' && referrals) ||
        (active === 'agencies' && agencies) ||
        (active === 'team' && (staff || audit))
      ) ? (
        <div className="admin-pane">
          <div className="admin-kpis">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} style={{ height: 92, borderRadius: 13 }} />)}
          </div>
          <Skeleton style={{ height: 240, borderRadius: 14 }} />
        </div>
      ) : null}

      {active === 'overview' && (
        <OverviewPane
          overview={overview}
          settings={settings}
          loading={loading}
          can={can}
          onTab={setActive}
          rates={fxSaved}
        />
      )}

      {active === 'live' && (
        <AdminLiveControls
          settings={settings}
          can={can}
          onSettingsUpdated={(next) => {
            setSettings(next);
            setDraft((current) => (current ? {
              ...current,
              liveCameraEnabled: next?.liveCameraEnabled !== false,
              liveMicEnabled: next?.liveMicEnabled !== false,
              agencyEnabled: next?.agencyEnabled !== false,
              diamondGiftingEnabled: next?.diamondGiftingEnabled !== false,
            } : current));
          }}
        />
      )}

      {active === 'diamond' && (
        <AdminDiamondControls allowed={can('settings:withdrawal') || can('settings:fees')} />
      )}

      {active === 'controls' && (
        settings && draft ? (
          <div className="admin-pane">
            <div className="phase-grid">
              {[
                { key: 'phase1Enabled', num: '1', title: 'Overt rewarded ads', text: 'Explicit Watch & Earn drops with a visible timer and reward receipt.' },
                { key: 'phase2Enabled', num: '2', title: 'Cadence & continuous', text: 'Rewards inserted every N reels. Continuous mode requires its own approval.' },
              ].map((phase) => {
                const on = Boolean(draft[phase.key]);
                const allowed = can('settings:phase');
                return (
                  <div key={phase.key} className={cx('phase-card', on && 'on')}>
                    <div className="top">
                      <span className="num">{phase.num}</span>
                      <Toggle
                        checked={on}
                        disabled={!allowed}
                        onChange={(value) => setField(phase.key, value)}
                        label={phase.title}
                        gold
                      />
                    </div>
                    <h4>{phase.title}</h4>
                    <p>{phase.text}</p>
                    <div className="status-line">
                      <span className={`badge ${on ? 'badge-emerald' : 'badge-muted'}`}>{on ? 'Enabled' : 'Disabled'}</span>
                      <span>Phase {phase.num} · server-enforced</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="admin-card" style={{ marginBottom: 16 }}>
              <div className="admin-card-head">
                <div>
                  <h3><Unlock size={14} /> User unlock controls</h3>
                  <p className="sub">Har user lock ke liye 3 options: Auto (normal rules), On (wallet/upload open), Stop (locked). Live streaming sirf verified (monetized) creators kar sakte hain; baqi sab members Live dekh aur gift bhej sakte hain. Admin/staff exempt hain.</p>
                </div>
              </div>
              <div className="admin-card-body">
                <div className="access-mode-list">
                  {[
                    {
                      key: 'walletAccessMode',
                      perm: 'settings:withdrawal',
                      icon: Wallet,
                      title: 'Wallet page',
                      text: 'Auto: timer + uploads + referrals + EFY requirements. On: wallet sab members ke liye open. Stop: wallet sab members ke liye locked.',
                    },
                    {
                      key: 'liveAccessMode',
                      perm: 'member:manage',
                      icon: Radio,
                      title: 'Live access',
                      text: 'Auto: sirf verified (monetized) creators Live stream kar sakte hain. On: bhi sirf verified (monetized) creators — monetization bypass nahi hoti. Stop: Live sab ke liye paused (dekhna/gift bhi band).',
                    },
                    {
                      key: 'creatorVerificationMode',
                      perm: 'member:manage',
                      icon: BadgeCheck,
                      title: 'Creator verification',
                      text: 'Auto: thresholds + admin review. On: koi bhi member apply kare aur foran verified ho jaye. Stop: nayi verification applications band.',
                    },
                    {
                      key: 'uploadAccessMode',
                      perm: 'settings:phase',
                      icon: Upload,
                      title: 'Uploads (reels & photos)',
                      text: 'Auto: daily upload limit + upload limits lagu. On: unlimited uploads, daily caps bypass. Stop: reels/photos upload band (Live alag control hai).',
                    },
                  ].map(({ key, perm, icon: Icon, title, text }) => {
                    const value = draft[key] || 'auto';
                    return (
                      <div key={key} className="access-mode-row">
                        <div className="access-mode-copy">
                          <strong><Icon size={13} /> {title}</strong>
                          <span>{text}</span>
                        </div>
                        <div className="access-mode-options" role="group" aria-label={`${title} access mode`}>
                          {[['auto', 'Auto'], ['on', 'On'], ['stop', 'Stop']].map(([mode, label]) => (
                            <button
                              key={mode}
                              type="button"
                              data-mode={mode}
                              className={cx(value === mode && 'active')}
                              disabled={!can(perm)}
                              onClick={() => setField(key, mode)}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="field-note" style={{ marginTop: 12 }}>
                  Ye controls server par turant lagu hote hain (next request se). Save controls dabane par audit log me entry hoti hai.
                </p>
              </div>
            </div>

            <div className="admin-grid">
              <div className="admin-card">
                <div className="admin-card-head">
                  <div>
                    <h3><ShieldAlert size={14} /> Risk controls</h3>
                    <p className="sub">Safety switches take effect on the next request.</p>
                  </div>
                  {!can('settings:withdrawal') && !can('settings:continuous') && !can('settings:adult') && <Badge tone="muted">View only</Badge>}
                </div>
                <div className="admin-card-body">
                  <div className="risk-list">
                    <div className="risk-row">
                      <span className="icon warn"><Play size={14} /></span>
                      <div className="copy">
                        <strong>Continuous rewarded ads</strong>
                        <span>Lets viewers chain rewarded ads beyond the cadence. Disable to force reel interleaving.</span>
                      </div>
                      <Toggle checked={Boolean(draft.continuousAdsEnabled)} disabled={!can('settings:continuous')} onChange={(v) => setField('continuousAdsEnabled', v)} label="Continuous ads" />
                    </div>
                    <div className="risk-row">
                      <span className="icon warn"><Lock size={14} /></span>
                      <div className="copy">
                        <strong>Coming Soon lock screen</strong>
                        <span>When on, app sirf locked Coming Soon page dikhata hai (admin panel exempt). Off karte hi app normal open ho jayegi.</span>
                      </div>
                      <Toggle checked={draft.comingSoonEnabled !== false} disabled={!can('settings:phase')} gold onChange={(v) => setField('comingSoonEnabled', v)} label="Coming Soon lock" />
                    </div>
                    <div className="risk-row">
                      <span className="icon"><ArrowDownCircle size={14} /></span>
                      <div className="copy">
                        <strong>Deposit requests</strong>
                        <span>Off karte hi member wallet deposits API-level par block ho jate hain.</span>
                      </div>
                      <Toggle checked={draft.depositEnabled !== false} disabled={!can('settings:withdrawal')} gold onChange={(v) => setField('depositEnabled', v)} label="Deposits enabled" />
                    </div>
                    <div className="risk-row">
                      <span className="icon danger"><Wallet size={14} /></span>
                      <div className="copy">
                        <strong>Withdrawal kill-switch</strong>
                        <span>When off, every withdrawal request is rejected at the API — even for fully verified users.</span>
                      </div>
                      <Toggle checked={Boolean(draft.withdrawalEnabled)} disabled={!can('settings:withdrawal')} gold onChange={(v) => setField('withdrawalEnabled', v)} label="Withdrawals enabled" />
                    </div>
                    <div className="risk-row">
                      <span className="icon warn"><Eye size={14} /></span>
                      <div className="copy">
                        <strong>18+ content blocker</strong>
                        <span>Hides adult-flagged posts and ads across feeds regardless of individual preferences.</span>
                      </div>
                      <Toggle checked={Boolean(draft.adultBlockerEnabled)} disabled={!can('settings:adult')} onChange={(v) => setField('adultBlockerEnabled', v)} label="Adult blocker" />
                    </div>
                    <div className="risk-row">
                      <span className="icon warn"><ShieldAlert size={14} /></span>
                      <div className="copy">
                        <strong>18+ auto-detection</strong>
                        <span>Scans each photo or reel frame at upload. Flagged content is blocked and the uploader lands in Moderation flags.</span>
                      </div>
                      <Toggle checked={draft.adultDetectionEnabled !== false} disabled={!can('settings:adult')} onChange={(v) => setField('adultDetectionEnabled', v)} label="Auto-detect 18+" />
                    </div>
                  </div>
                  <div className="form-grid" style={{ marginTop: 14 }}>
                    <div className="field">
                      <label>Suspension limit <span className="hint">max days</span></label>
                      <input
                        type="number"
                        min="1"
                        max="365"
                        className="input mono"
                        value={draft.suspensionMaxDays ?? 7}
                        disabled={!can('member:manage')}
                        onChange={(e) => setField('suspensionMaxDays', e.target.value)}
                      />
                      <p className="field-note">Longest suspension an admin can apply from Members or Moderation.</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="admin-card">
                <div className="admin-card-head">
                  <div>
                    <h3><Megaphone size={14} /> Ad network (AdSense / Adsterra)</h3>
                    <p className="sub">Third-party display ads — real ad revenue. Provider choose karein aur us ke ad codes paste karein.</p>
                  </div>
                </div>
                <div className="admin-card-body">
                  <div className="field">
                    <Toggle
                      checked={Boolean(draft.networkAdsEnabled)}
                      disabled={!can('settings:ads')}
                      onChange={(value) => setField('networkAdsEnabled', value)}
                      label="Third-party ads ON"
                    />
                    <p className="field-note">
                      On: users ki consent ke baad feed, post page, Explore, Profile aur Messages me ads dikhte hain.
                      Off: koi third-party script load nahi hota. House sponsored posts alag se chalte rehte hain.
                    </p>
                  </div>
                  <div className="field" style={{ marginTop: 12 }}>
                    <label>Ad provider</label>
                    <select
                      className="input"
                      value={draft.adsProvider === 'adsterra' ? 'adsterra' : 'adsense'}
                      disabled={!can('settings:ads')}
                      onChange={(e) => setField('adsProvider', e.target.value)}
                    >
                      <option value="adsense">Google AdSense</option>
                      <option value="adsterra">Adsterra (banner + Social Bar)</option>
                    </select>
                    <p className="field-note">Provider switch karne par doosre provider ki settings save rehti hain.</p>
                  </div>
                  {draft.adsProvider === 'adsterra' ? (
                    <>
                      <div className="form-grid" style={{ marginTop: 12 }}>
                        {[
                          ['Feed banner', 'adsterraFeedKey', 'adsterraFeedSize', 'adsterraFeedEnabled'],
                          ['Post page banner', 'adsterraPostKey', 'adsterraPostSize', 'adsterraPostEnabled'],
                          ['Explore banner', 'adsterraExploreKey', 'adsterraExploreSize', 'adsterraExploreEnabled'],
                          ['Profile page banner', 'adsterraProfileKey', 'adsterraProfileSize', 'adsterraProfileEnabled'],
                          ['Messages page banner', 'adsterraMessagesKey', 'adsterraMessagesSize', 'adsterraMessagesEnabled'],
                        ].map(([label, keyField, sizeField, enabledField]) => (
                          <div className="field" key={keyField}>
                            <div className="ad-pref-row">
                              <label>{label} code {draft[enabledField] === false ? <span className="hint">OFF</span> : null}</label>
                              <Toggle
                                checked={draft[enabledField] !== false}
                                disabled={!can('settings:ads')}
                                gold
                                onChange={(value) => setField(enabledField, value)}
                                label={`${label} ON/OFF`}
                              />
                            </div>
                            <textarea
                              className="input mono"
                              rows={2}
                              value={draft[keyField] || ''}
                              disabled={!can('settings:ads') || draft[enabledField] === false}
                              onChange={(e) => setField(keyField, e.target.value)}
                              placeholder={'Key (e.g. 8f2a…) ya pura ad code / script URL'}
                            />
                            <select
                              className="input"
                              style={{ marginTop: 6 }}
                              value={draft[sizeField] || '300x250'}
                              disabled={!can('settings:ads') || draft[enabledField] === false}
                              onChange={(e) => setField(sizeField, e.target.value)}
                              aria-label={`${label} size`}
                            >
                              {ADSTERRA_BANNER_SIZES.map((size) => (
                                <option key={size} value={size}>{size.replace('x', ' × ')}</option>
                              ))}
                            </select>
                            <p className="field-note">
                              {draft[enabledField] === false
                                ? 'OFF — ye unit app me load nahi hoga; code delete kiye baghair dobara ON kar sakte hain.'
                                : 'ON — ye unit app me is size par dikhta hai.'}
                            </p>
                          </div>
                        ))}
                      </div>
                      <div className="field" style={{ marginTop: 12 }}>
                        <label>Social Bar / In-page push snippet <span className="hint">optional</span></label>
                        <textarea
                          className="input mono"
                          rows={3}
                          value={draft.adsterraPushCode || ''}
                          disabled={!can('settings:ads')}
                          onChange={(e) => setField('adsterraPushCode', e.target.value)}
                          placeholder={'<script data-cfasync="false" src="https://example.org/14/…"></script>'}
                        />
                        <p className="field-note">
                          Adsterra dashboard se Social Bar (ya In-Page Push) ka pura script tag ya sirf src URL paste karein.
                          Script poore app me load hoti hai (Reels / Watch pages bhi). Khali chhoren to ye band rahega.
                        </p>
                      </div>
                      <p className="field-note">
                        Status: {draft.networkAdsEnabled && [draft.adsterraFeedKey, draft.adsterraPostKey, draft.adsterraExploreKey, draft.adsterraProfileKey, draft.adsterraMessagesKey, draft.adsterraPushCode].some((v) => String(v || '').trim()) ? 'configured' : 'off'}.
                        {' '}Banner field me sirf key (atOptions key) ya Adsterra ka pura banner code / script URL paste karein — normal aur adult units dono chalte hain
                        {' '}(adult units ka script bicea.org/22/… hota hai). Height/width ke liye neeche wali size select karein.
                        {' '}Popunder / Direct Link is app me OFF hain; Social Bar aur In-Page Push supported hain.
                      </p>
                      <p className="field-note">
                        Payout note: Adsterra account me Binance/crypto payout ke liye apne assigned manager se confirm karein.
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="field" style={{ marginTop: 12 }}>
                        <label>AdSense client ID <span className="hint">ca-pub-…</span></label>
                        <input
                          className="input mono"
                          value={draft.adsenseClient || ''}
                          disabled={!can('settings:ads')}
                          onChange={(e) => setField('adsenseClient', e.target.value)}
                          placeholder="ca-pub-1234567890123456"
                        />
                        <p className="field-note">ads.txt me isi se publisher line (&quot;google.com, pub-…, DIRECT, f08c47fec0942fa0&quot;) automatically ban jati hai.</p>
                      </div>
                      <div className="form-grid" style={{ marginTop: 12 }}>
                        <div className="field">
                          <label>Feed ad slot ID</label>
                          <input
                            className="input mono"
                            value={draft.adsenseSlotFeed || ''}
                            disabled={!can('settings:ads')}
                            onChange={(e) => setField('adsenseSlotFeed', e.target.value)}
                            placeholder="1234567890"
                          />
                        </div>
                        <div className="field">
                          <label>Post page ad slot ID</label>
                          <input
                            className="input mono"
                            value={draft.adsenseSlotPost || ''}
                            disabled={!can('settings:ads')}
                            onChange={(e) => setField('adsenseSlotPost', e.target.value)}
                            placeholder="1234567890"
                          />
                        </div>
                        <div className="field">
                          <label>Explore ad slot ID</label>
                          <input
                            className="input mono"
                            value={draft.adsenseSlotExplore || ''}
                            disabled={!can('settings:ads')}
                            onChange={(e) => setField('adsenseSlotExplore', e.target.value)}
                            placeholder="1234567890"
                          />
                        </div>
                        <div className="field">
                          <label>Profile page ad slot ID</label>
                          <input
                            className="input mono"
                            value={draft.adsenseSlotProfile || ''}
                            disabled={!can('settings:ads')}
                            onChange={(e) => setField('adsenseSlotProfile', e.target.value)}
                            placeholder="1234567890"
                          />
                        </div>
                        <div className="field">
                          <label>Messages page ad slot ID</label>
                          <input
                            className="input mono"
                            value={draft.adsenseSlotMessages || ''}
                            disabled={!can('settings:ads')}
                            onChange={(e) => setField('adsenseSlotMessages', e.target.value)}
                            placeholder="1234567890"
                          />
                        </div>
                      </div>
                      <p className="field-note">
                        User pehle consent bar me &quot;Allow ads&quot; dabata hai tab hi script load hoti hai. Status: {draft.networkAdsEnabled && draft.adsenseClient ? 'configured' : 'off'} · ads.txt: {draft.adsenseClient ? 'live line ready' : 'placeholder'}.
                      </p>
                      <p className="field-note">
                        Payout note: Google AdSense se paise lene ke liye AdSense account me payment profile (bank account) add karna zaroori hai — bina bank/payment profile ke ads chalne par bhi payout nahi milta.
                      </p>
                    </>
                  )}
                </div>
              </div>

              <div className="admin-card">
                <div className="admin-card-head">
                  <div>
                    <h3><Smartphone size={14} /> AdMob rewarded video (Android app)</h3>
                    <p className="sub">Google AdMob rewarded video in the APK. Sirf Android app me chalta hai — web par local campaigns chalte hain.</p>
                  </div>
                </div>
                <div className="admin-card-body">
                  <div className="field">
                    <Toggle
                      checked={Boolean(draft.admobRewardedEnabled)}
                      disabled={!can('settings:ads')}
                      onChange={(value) => setField('admobRewardedEnabled', value)}
                      label="AdMob rewarded ads ON"
                    />
                    <p className="field-note">
                      On: APK me reels/circle ad slot par AdMob rewarded video open hota hai; poora video dekhne par hi reward credit hota hai.
                      Off: APK me bhi local ad campaigns chalte hain (agar available hon).
                    </p>
                  </div>
                  <div className="field" style={{ marginTop: 12 }}>
                    <label>AdMob rewarded ad unit ID</label>
                    <input
                      className="input mono"
                      value={draft.admobRewardedUnitId || ''}
                      disabled={!can('settings:ads')}
                      onChange={(e) => setField('admobRewardedUnitId', e.target.value)}
                      placeholder="ca-app-pub-1865265343259925/4413917831"
                    />
                    <p className="field-note">AdMob console → Apps → Earnify → Ad units → Rewarded video se unit ID copy karein.</p>
                  </div>
                  <div className="field" style={{ marginTop: 12 }}>
                    <Toggle
                      checked={Boolean(draft.admobTestMode)}
                      disabled={!can('settings:ads')}
                      onChange={(value) => setField('admobTestMode', value)}
                      label="Test mode (Google test ads)"
                    />
                    <p className="field-note">
                      On: har user ko Google ka sample test ad milta hai (koi earning nahi, safe testing). Real AdMob ads aur earning ke liye Test mode OFF karein.
                    </p>
                    <p className="field-note">
                      Agar Test mode OFF par error &quot;Publisher data not found&quot; aaye to AdMob console → Apps → Earnify → Ad units me rewarded unit ID verify karein, account setup / Policy center warnings clear karein (naya unit active hone me 1 ghanta tak lag sakta hai). App automatically local campaign ad par fallback kar deti hai.
                    </p>
                  </div>

                  <div className="ad-kpi-bar" style={{ marginTop: 12 }}>
                    <span className="item">Status <strong>{draft.admobRewardedEnabled && draft.admobRewardedUnitId ? (draft.admobTestMode ? 'Test ads' : 'Live ads') : 'Off'}</strong></span>
                    <span className="item">Reward <strong className="gold-text">Coin controls → campaign me set karein</strong></span>
                  </div>
                </div>
              </div>

              <div className="admin-card">
                <div className="admin-card-head">
                  <div>
                    <h3><Gauge size={14} /> Ad cadence (reels gap & timer)</h3>
                    <p className="sub">Reels ke beech ads, gap aur timer. Coin price, fees, rewards, circle ad timer aur bonuses ab <strong>Coin controls</strong> tab me hain.</p>
                  </div>
                </div>
                <div className="admin-card-body">
                  <div className="risk-row">
                    <span className="icon"><Film size={14} /></span>
                    <div className="copy">
                      <strong>Reels ke beech ads (har N reels ke baad)</strong>
                      <span>On: reels feed me gap ads chalte hain (Ad gap ON ho tab). Off: reels feed ad-free; timer ads aur circle ad apne toggle se chaltay rehte hain.</span>
                    </div>
                    <Toggle
                      checked={draft.reelsAdsEnabled !== false}
                      disabled={!can('settings:ads')}
                      gold
                      onChange={(value) => setField('reelsAdsEnabled', value)}
                      label="Reels ke beech ads"
                    />
                  </div>
                  <div className="risk-row" style={{ marginTop: 8 }}>
                    <span className="icon"><Gauge size={14} /></span>
                    <div className="copy">
                      <strong>Reels ad gap (har N reels ke baad cadence)</strong>
                      <span>On: Reels ads ke saath gap cadence chalti hai. Off: reels ke beech ad nahi aayega — number (1–50) save rehta hai. Circle ad alag toggle hai.</span>
                    </div>
                    <Toggle
                      checked={draft.adGapEnabled !== false}
                      disabled={!can('settings:ads')}
                      gold
                      onChange={(value) => setField('adGapEnabled', value)}
                      label="Reels ad gap"
                    />
                  </div>
                  <div className="risk-row" style={{ marginTop: 8 }}>
                    <span className="icon"><Clock size={14} /></span>
                    <div className="copy">
                      <strong>Timer ads (Watch &amp; Earn · Streak reward · Boost)</strong>
                      <span>Off: explicit timer ads band. Display/feed ads aur circle ad alag se chaltay rehte hain.</span>
                    </div>
                    <Toggle
                      checked={draft.timerAdsEnabled !== false}
                      disabled={!can('settings:ads')}
                      gold
                      onChange={(value) => setField('timerAdsEnabled', value)}
                      label="Timer ads"
                    />
                  </div>
                  <div className="form-grid" style={{ marginTop: 15 }}>
                    <div className="field">
                      <label>Ad ↔ Reel gap <span className="hint">reels between ads · 1–50</span></label>
                      <input
                        type="number"
                        min="1"
                        max="50"
                        className="input mono"
                        value={draft.adInterval ?? ''}
                        disabled={!can('settings:ads')}
                        onChange={(e) => setField('adInterval', e.target.value)}
                      />
                      <div className="segmented gold" style={{ marginTop: 7 }}>
                        {[1, 2, 3, 5, 10].map((value) => (
                          <button
                            key={value}
                            type="button"
                            className={Number(draft.adInterval) === value ? 'active' : ''}
                            disabled={!can('settings:ads')}
                            onClick={() => setField('adInterval', value)}
                          >
                            {value}
                          </button>
                        ))}
                      </div>
                      <p className="field-note">Har kitne reels ke baad ad aaye (1–50). Sirf tab chalta hai jab Reels ads aur Reels ad gap dono ON hon.</p>
                    </div>
                    <div className="field">
                      <label>Ad timer <span className="hint">minutes + seconds · 5–180s</span></label>
                      <TimerFields
                        value={draft.adTimerSeconds}
                        disabled={!can('settings:ads')}
                        onChange={(value) => setField('adTimerSeconds', value)}
                      />
                      <div className="segmented gold" style={{ marginTop: 7 }}>
                        {[15, 30, 60, 90, 120].map((value) => (
                          <button
                            key={value}
                            type="button"
                            className={Number(draft.adTimerSeconds) === value ? 'active' : ''}
                            disabled={!can('settings:ads')}
                            onClick={() => setField('adTimerSeconds', value)}
                          >
                            {timerLabel(value)}
                          </button>
                        ))}
                      </div>
                      <p className="field-note">Har timer/rewarded ad ka watch countdown: Reels gap ad, Circle ad, Watch &amp; Earn, Streak reward ad aur Boost ad. Circle coin ka recharge timer <strong>Coin controls</strong> tab se set hota hai.</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="admin-card">
                <div className="admin-card-head">
                  <div>
                    <h3><BadgeCheck size={14} /> Creator verification thresholds</h3>
                    <p className="sub">Raise these as app reach grows. Applications below the totals are auto-rejected.</p>
                  </div>
                </div>
                <div className="admin-card-body">
                  <div className="form-grid">
                    <div className="field">
                      <label>Minimum total views</label>
                      <div className="input-affix">
                        <span className="affix-icon"><Eye size={14} /></span>
                        <input
                          type="number"
                          min="0"
                          max="1000000000"
                          className="input mono"
                          value={draft.creatorMinViews ?? ''}
                          disabled={!can('member:manage')}
                          onChange={(e) => setField('creatorMinViews', e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label>Minimum total likes</label>
                      <div className="input-affix">
                        <span className="affix-icon"><Target size={14} /></span>
                        <input
                          type="number"
                          min="0"
                          max="1000000000"
                          className="input mono"
                          value={draft.creatorMinLikes ?? ''}
                          disabled={!can('member:manage')}
                          onChange={(e) => setField('creatorMinLikes', e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label>Minimum followers</label>
                      <div className="input-affix">
                        <span className="affix-icon"><Users size={14} /></span>
                        <input
                          type="number"
                          min="0"
                          max="1000000000"
                          className="input mono"
                          value={draft.creatorMinFollowers ?? ''}
                          disabled={!can('member:manage')}
                          onChange={(e) => setField('creatorMinFollowers', e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label>Minimum completed referrals</label>
                      <div className="input-affix">
                        <span className="affix-icon"><GitBranch size={14} /></span>
                        <input
                          type="number"
                          min="0"
                          max="1000000000"
                          className="input mono"
                          value={draft.creatorMinReferrals ?? ''}
                          disabled={!can('member:manage')}
                          onChange={(e) => setField('creatorMinReferrals', e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                  <p className="field-note">
                    Totals include every published reel, photo post and live on the creator's account, their current followers, and referrals marked completed after the invited member verifies the Gmail OTP. Creator Studio shows each account's live totals against these thresholds.
                  </p>
                </div>
              </div>

              <div className="admin-card">
                <div className="admin-card-head">
                  <div>
                    <h3><Building2 size={14} /> Live Agency program</h3>
                    <p className="sub">Hosts agencies join karte hain; agency owner un ki live gift &amp; Super Chat income ka ek chhota hissa commission ke taur par kamata hai. Commission seedha owner ke EFY wallet me aata hai.</p>
                  </div>
                  <Toggle
                    checked={draft.agencyEnabled !== false}
                    disabled={!can('settings:fees')}
                    onChange={(value) => setField('agencyEnabled', value)}
                    label="Live Agency"
                    gold
                  />
                </div>
                <div className="admin-card-body">
                  <div className="form-grid">
                    <div className="field">
                      <label>Max agency commission <span className="hint">% of host's live share · 0–50</span></label>
                      <div className="input-affix">
                        <span className="affix-icon"><Gauge size={14} /></span>
                        <input
                          type="number"
                          min="0"
                          max="50"
                          step="0.5"
                          className="input mono"
                          value={draft.agencyMaxCommissionPercent ?? ''}
                          disabled={!can('settings:fees')}
                          onChange={(e) => setField('agencyMaxCommissionPercent', e.target.value)}
                        />
                      </div>
                      <p className="field-note">
                        Agency owner apna rate 0 se is cap tak set kar sakta hai; cap se upar wala rate effective nahi hota. Default 20%.
                      </p>
                    </div>
                  </div>
                  <p className="field-note" style={{ marginTop: 12 }}>
                    Commission sirf host ki net live income (platform fee ke baad) se katta hai — live gifts aur Super Chat dono par. Toggle off karne par naye joins, invites aur commission ruk jate hain.
                  </p>
                </div>
              </div>

              <div className="admin-card">
                <div className="admin-card-head">
                  <div>
                    <h3><Lock size={14} /> Wallet unlock gate</h3>
                    <p className="sub">Wallets stay locked until the timer and all three requirements are met. The timer starts the moment the account is created.</p>
                  </div>
                </div>
                <div className="admin-card-body">
                  <div className="form-grid">
                    <div className="field">
                      <label>Unlock timer <span className="hint">hours</span></label>
                      <div className="input-affix">
                        <span className="affix-icon"><Clock size={14} /></span>
                        <input
                          type="number"
                          min="0"
                          max="8760"
                          className="input mono"
                          value={draft.walletUnlockHours ?? ''}
                          disabled={!can('settings:withdrawal')}
                          onChange={(e) => setField('walletUnlockHours', e.target.value)}
                        />
                      </div>
                      <p className="field-note">0 = unlock by requirements only. The live countdown starts at account creation.</p>
                    </div>
                    <div className="field">
                      <label>Total uploads required</label>
                      <div className="input-affix">
                        <span className="affix-icon"><Upload size={14} /></span>
                        <input
                          type="number"
                          min="0"
                          max="1000000000"
                          className="input mono"
                          value={draft.walletMinUploads ?? ''}
                          disabled={!can('settings:withdrawal')}
                          onChange={(e) => setField('walletMinUploads', e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label>Completed referrals required</label>
                      <div className="input-affix">
                        <span className="affix-icon"><GitBranch size={14} /></span>
                        <input
                          type="number"
                          min="0"
                          max="1000000000"
                          className="input mono"
                          value={draft.walletMinReferrals ?? ''}
                          disabled={!can('settings:withdrawal')}
                          onChange={(e) => setField('walletMinReferrals', e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label>Total EFY required <span className="hint">withdrawal minimum</span></label>
                      <div className="input-affix">
                        <span className="affix-icon"><CoinMark size={14} /></span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="1000000"
                          className="input mono"
                          value={draft.walletMinEfy ?? ''}
                          disabled={!can('settings:withdrawal')}
                          onChange={(e) => setField('walletMinEfy', e.target.value)}
                        />
                      </div>
                      <p className="field-note">Current: {formatEfy(draft.walletMinEfy ?? 0)} EFY <Fiat efy={draft.walletMinEfy ?? 0} rates={fxDraft} />.</p>
                    </div>
                  </div>
                  <p className="field-note">
                    The wallet page shows the countdown and each requirement with live progress. Transfers, withdrawals, deposits and stock trades are blocked at the API until every condition is met.
                  </p>
                </div>
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><Upload size={14} /> Upload limits</h3>
                  <p className="sub">Ek sath kitne posts/reels aur kitni photos per post — aur har UTC din kitni uploads, files, total MB allowed hain. 0 ka matlab daily uploads band.</p>
                </div>
              </div>
              <div className="admin-card-body">
                <div className="form-grid">
                  <div className="field">
                    <label>Upload requests per day <span className="hint">per user</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><Upload size={14} /></span>
                      <input
                        type="number"
                        min="0"
                        max="1000000"
                        className="input mono"
                        value={draft.uploadDailyRequests ?? ''}
                        disabled={!can('settings:phase')}
                        onChange={(e) => setField('uploadDailyRequests', e.target.value)}
                      />
                    </div>
                    <p className="field-note">Ek upload request = ek post ya photo submission. Default 40.</p>
                  </div>
                  <div className="field">
                    <label>Files per day <span className="hint">per user</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><Film size={14} /></span>
                      <input
                        type="number"
                        min="0"
                        max="1000000"
                        className="input mono"
                        value={draft.uploadDailyFiles ?? ''}
                        disabled={!can('settings:phase')}
                        onChange={(e) => setField('uploadDailyFiles', e.target.value)}
                      />
                    </div>
                    <p className="field-note">Photos aur videos dono count hote hain. Default 80.</p>
                  </div>
                  <div className="field">
                    <label>Total size per day <span className="hint">MB per user</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><Gauge size={14} /></span>
                      <input
                        type="number"
                        min="0"
                        max="1000000"
                        className="input mono"
                        value={draft.uploadDailyMb ?? ''}
                        disabled={!can('settings:phase')}
                        onChange={(e) => setField('uploadDailyMb', e.target.value)}
                      />
                    </div>
                    <p className="field-note">Daily total upload size. Default 500 MB. UTC midnight par reset hota hai.</p>
                  </div>
                  <div className="field">
                    <label>Photos per post <span className="hint">1–15 · per post</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><Eye size={14} /></span>
                      <input
                        type="number"
                        min="1"
                        max="15"
                        className="input mono"
                        value={draft.uploadPhotosPerPost ?? ''}
                        disabled={!can('settings:phase')}
                        onChange={(e) => setField('uploadPhotosPerPost', e.target.value)}
                      />
                    </div>
                    <p className="field-note">Ek photo post me max photos. Default 15.</p>
                  </div>
                  <div className="field">
                    <label>Posts per upload <span className="hint">1–10 at once</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><Upload size={14} /></span>
                      <input
                        type="number"
                        min="1"
                        max="10"
                        className="input mono"
                        value={draft.uploadMaxPosts ?? ''}
                        disabled={!can('settings:phase')}
                        onChange={(e) => setField('uploadMaxPosts', e.target.value)}
                      />
                    </div>
                    <p className="field-note">Ek sath kitne photo posts upload ho sakte hain. 1 = sirf ek post, 2 = do posts ek sath. Default 2.</p>
                  </div>
                  <div className="field">
                    <label>Reels per upload <span className="hint">1–10 at once</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><Film size={14} /></span>
                      <input
                        type="number"
                        min="1"
                        max="10"
                        className="input mono"
                        value={draft.uploadMaxReels ?? ''}
                        disabled={!can('settings:phase')}
                        onChange={(e) => setField('uploadMaxReels', e.target.value)}
                      />
                    </div>
                    <p className="field-note">Ek sath kitne reels upload ho sakte hain. 1 = ek waqt me ek reel, 2 = do reels ek sath. Default 2.</p>
                  </div>
                  <div className="field">
                    <label>Daily upload limit <span className="hint">1–1000 per day</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><Upload size={14} /></span>
                      <input
                        type="number"
                        min="1"
                        max="1000"
                        className="input mono"
                        value={draft.uploadDailyLimit ?? ''}
                        disabled={!can('settings:phase')}
                        onChange={(e) => setField('uploadDailyLimit', e.target.value)}
                      />
                    </div>
                    <p className="field-note">Ek user ek UTC din me max kitne reels + photo posts upload kar sakta hai. Limit poore hone par Reel aur Post disable ho jate hain, Live khula rehta hai. Default 2.</p>
                  </div>
                </div>
                <p className="field-note">
                  Limits save karte hi turant apply hoti hain — server restart ki zaroorat nahi. Limit cross hone par upload 429 “Daily upload limit reached” ke saath reject hota hai aur adhoori file disk se delete ho jati hai.
                </p>
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><SlidersHorizontal size={14} /> Feed algorithm (For You)</h3>
                  <p className="sub">Home aur Reels feed ki ranking. Save ke baad agli refresh par apply hota hai — server restart ki zaroorat nahi.</p>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={!can('settings:phase')}
                  onClick={() => setDraft((current) => ({ ...current, ...ALGO_DEFAULTS }))}
                >
                  <RefreshCw size={12} /> Reset to defaults
                </button>
              </div>
              <div className="admin-card-body">
                {ALGO_GROUPS.map((group) => (
                  <div key={group.title} style={{ marginBottom: 14 }}>
                    <p className="field-note" style={{ marginTop: 0 }}><strong>{group.title}</strong> — {group.note}</p>
                    <div className="form-grid">
                      {group.fields.map((f) => (
                        <div className="field" key={f.key}>
                          <label>{f.label}</label>
                          <input
                            type="number"
                            className="input mono"
                            min={f.min}
                            max={f.max}
                            step={f.step}
                            value={draft[f.key] ?? ''}
                            disabled={!can('settings:phase')}
                            onChange={(e) => setField(f.key, e.target.value)}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                <p className="field-note">
                  Score = (likes×W + comments×W + reposts×W + saves×W + shares×W + ln(1+views)×W) × freshness decay + view velocity + cold-start boost,
                  phir × follow / taste / hashtag / seen / exploration factors. Admin audit log me har save record hoti hai.
                </p>
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><ShieldAlert size={14} /> Fake gate (anti-fraud protection)</h3>
                  <p className="sub">Server-side anti-cheat: fast ad claims, self-like/comment task farming, display view/click inflation, Gmail alias duplicate accounts aur fake referral bonuses block karta hai.</p>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={loadFakeGate}
                  disabled={fakeGateBusy || !can('member:manage')}
                >
                  {fakeGateBusy ? <><Spinner /> Loading…</> : <><RefreshCw size={12} /> Refresh report</>}
                </button>
              </div>
              <div className="admin-card-body">
                <div className="field">
                  <Toggle
                    checked={draft.fakeGateEnabled !== false}
                    disabled={!can('settings:phase')}
                    gold
                    onChange={(value) => setField('fakeGateEnabled', value)}
                    label="Fake gate ON"
                  />
                  <p className="field-note">
                    On: ad reward ke liye server par asli elapsed time check hota hai (client timer fake karne se reward nahi milta), apni post like/comment se streak task complete nahi hota, display ad views/clicks per user per day sirf ek baar ginte hain, Gmail dots/+alias duplicate signup block hote hain, aur same email/mobile se self-referral bonus nahi milta. Off sirf debugging ke liye.
                  </p>
                </div>
                <div className="form-grid" style={{ marginTop: 12 }}>
                  <div className="field">
                    <label>Ad claim grace window (seconds)</label>
                    <input
                      type="number"
                      className="input mono"
                      min={0}
                      max={30}
                      step={1}
                      value={draft.adGraceSeconds ?? 2}
                      disabled={!can('settings:ads')}
                      onChange={(e) => setField('adGraceSeconds', e.target.value)}
                    />
                    <p className="field-note">Client timer aur server elapsed time ka allowed farq (0–30s). Isse tez claim (fake) reject hota hai.</p>
                  </div>
                  <div className="field">
                    <label>AdMob minimum watch (seconds)</label>
                    <input
                      type="number"
                      className="input mono"
                      min={0}
                      max={180}
                      step={1}
                      value={draft.admobMinWatchSeconds ?? 5}
                      disabled={!can('settings:ads')}
                      onChange={(e) => setField('admobMinWatchSeconds', e.target.value)}
                    />
                    <p className="field-note">AdMob rewarded video ke liye server minimum elapsed time (0–180s).</p>
                  </div>
                </div>
                <div className="ad-kpi-bar" style={{ marginTop: 12 }}>
                  <span className="item">Status <strong>{settings.fakeGateEnabled !== false ? 'ON' : 'OFF'}</strong></span>
                  <span className="item">Grace <strong>{Number(settings.adGraceSeconds ?? 2)}s</strong></span>
                  <span className="item">AdMob min <strong>{Number(settings.admobMinWatchSeconds ?? 5)}s</strong></span>
                  {fakeGate && (
                    <>
                      <span className="item">Shared-IP clusters <strong>{fakeGate.sharedIps?.length || 0}</strong></span>
                      <span className="item">Suspicious referrals <strong>{fakeGate.suspiciousReferrals?.length || 0}</strong></span>
                      <span className="item">Fast claims <strong>{fakeGate.fastClaims?.length || 0}</strong></span>
                    </>
                  )}
                </div>
                {fakeGate && (
                  <div style={{ marginTop: 14, display: 'grid', gap: 12 }}>
                    <div>
                      <p className="field-note" style={{ marginTop: 0 }}><strong>Shared signup IPs</strong> — ek hi IP par multiple accounts (same ghar/CGNAT ho sakta hai; referral ke saath suspicious).</p>
                      {fakeGate.sharedIps?.length ? (
                        <div className="table-wrap" style={{ border: 0 }}>
                          <table className="data-table compact">
                            <thead><tr><th>IP</th><th>Accounts</th><th>Usernames</th></tr></thead>
                            <tbody>
                              {fakeGate.sharedIps.map((row) => (
                                <tr key={row.ip}>
                                  <td className="mono">{row.ip}</td>
                                  <td>{row.accounts}</td>
                                  <td>{(row.usernames || []).map((name) => `@${name}`).join(', ')}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="field-note">Koi shared-IP cluster nahi mila (naye signups se data aana shuru hoga).</p>
                      )}
                    </div>
                    <div>
                      <p className="field-note" style={{ marginTop: 0 }}><strong>Suspicious referrals</strong> — referrer aur referred ka signup IP ya mobile same.</p>
                      {fakeGate.suspiciousReferrals?.length ? (
                        <div className="table-wrap" style={{ border: 0 }}>
                          <table className="data-table compact">
                            <thead><tr><th>Referrer</th><th>Referred</th><th>Match</th><th>Status</th><th>When</th></tr></thead>
                            <tbody>
                              {fakeGate.suspiciousReferrals.map((row) => (
                                <tr key={row.id}>
                                  <td>@{row.referrerUsername}</td>
                                  <td>@{row.referredUsername}</td>
                                  <td>{[row.sameIp ? 'IP' : null, row.sameMobile ? 'Mobile' : null].filter(Boolean).join(' + ')}</td>
                                  <td>{row.status}</td>
                                  <td>{timeAgo(row.createdAt)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="field-note">Koi suspicious referral nahi mila.</p>
                      )}
                    </div>
                    <div>
                      <p className="field-note" style={{ marginTop: 0 }}><strong>Fast ad claims</strong> — 3 second se kam time me complete hui ad engagements (purane ya bypass attempts).</p>
                      {fakeGate.fastClaims?.length ? (
                        <div className="table-wrap" style={{ border: 0 }}>
                          <table className="data-table compact">
                            <thead><tr><th>User</th><th>Ad</th><th>Seconds</th><th>When</th></tr></thead>
                            <tbody>
                              {fakeGate.fastClaims.map((row) => (
                                <tr key={row.id}>
                                  <td>@{row.username}</td>
                                  <td>{row.adTitle}</td>
                                  <td>{row.seconds}s</td>
                                  <td>{timeAgo(row.completedAt)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="field-note">Koi fast claim nahi mila.</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-card-body" style={{ padding: 13 }}>
                <div className="kpi-inline">
                  <div className="item"><span>Phase 1</span><strong>{draft.phase1Enabled ? 'ON' : 'OFF'}</strong></div>
                  <span className="sep" />
                  <div className="item"><span>Phase 2</span><strong>{draft.phase2Enabled ? 'ON' : 'OFF'}</strong></div>
                  <span className="sep" />
                  <div className="item"><span>Continuous</span><strong>{draft.continuousAdsEnabled ? 'ON' : 'OFF'}</strong></div>
                  <span className="sep" />
                  <div className="item"><span>Reels ads</span><strong>{draft.reelsAdsEnabled !== false ? 'ON' : 'OFF'}</strong></div>
                  <span className="sep" />
                  <div className="item"><span>Ad gap</span><strong>{draft.adGapEnabled !== false ? 'ON' : 'OFF'}</strong></div>
                  <span className="sep" />
                  <div className="item"><span>Circle ad</span><strong>{draft.circleAdEnabled !== false ? 'ON' : 'OFF'}</strong></div>
                  <span className="sep" />
                  <div className="item"><span>Withdrawals</span><strong>{draft.withdrawalEnabled ? 'ON' : 'OFF'}</strong></div>
                  <span className="sep" />
                  <div className="item"><span>Fee</span><strong>{Number(draft.platformFeePercent || 0).toFixed(2)}%</strong></div>
                  <span className="sep" />
                  <div className="item"><span>1 EFY</span><strong>${fxDraft.efyUsdRate.toFixed(4)} · Rs {fxNumber(fxDraft.efyUsdRate * fxDraft.usdPkrRate)}</strong></div>
                  <span className="sep" />
                  <div className="item"><span>1 USD</span><strong>Rs {fxNumber(fxDraft.usdPkrRate)}</strong></div>
                  <span className="sep" />
                  <div className="item"><span>Quota</span><strong>{draft.dailyPhase2Quota}/day</strong></div>
                  <span className="sep" />
                  <div className="item"><span>Min withdraw</span><strong>{formatEfy(draft.withdrawalMinEfy ?? 0)} <Fiat efy={draft.withdrawalMinEfy ?? 0} rates={fxDraft} /></strong></div>
                  {settings.updatedAt && (
                    <>
                      <span className="sep" />
                      <div className="item"><span>Last change</span><strong>{timeAgo(settings.updatedAt)}</strong></div>
                    </>
                  )}
                </div>
              </div>
            </div>

            {dirtyKeys.length > 0 && (
              <div className="admin-save-bar">
                <span className="msg"><ShieldAlert size={14} /> <strong>{dirtyKeys.length}</strong> unsaved control{dirtyKeys.length > 1 ? 's' : ''}. Every save writes to the audit log.</span>
                <div className="actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft(draftFromSettings(settings))} disabled={savingSettings}>
                    Discard
                  </button>
                  <button type="button" className="btn btn-gold btn-sm" onClick={saveSettings} disabled={savingSettings}>
                    {savingSettings ? <><Spinner /> Saving…</> : <><Check size={13} /> Save controls</>}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : <ControlsSkeleton />
      )}

      {active === 'coins' && (
        settings ? (
          <div className="admin-pane">
            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><CoinMark size={14} /> Coin price &amp; fees</h3>
                  <p className="sub">EFY ki value, platform fee aur withdrawal minimum — poori app me yehi rates aur limits lagti hain.</p>
                </div>
              </div>
              <div className="admin-card-body">
                <div className="form-grid">
                  <div className="field">
                    <label>EarnCoin price <span className="hint">USD per 1 EFY</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><CoinMark size={14} /></span>
                      <input
                        type="number"
                        step="0.00000001"
                        min="0.00000001"
                        max="10000"
                        className="input mono"
                        value={draft.efyUsdRate ?? ''}
                        disabled={!can('settings:price')}
                        onChange={(e) => setField('efyUsdRate', e.target.value)}
                      />
                    </div>
                    <p className="field-note">
                      {Number(draft.efyUsdRate) > 0
                        ? `1 EFY ${fiatText(1, fxDraft)} · $1 ≈ ${(1 / Number(draft.efyUsdRate)).toFixed(2)} EFY · 10,000 EFY ${fiatText(10000, fxDraft)}. Shown across the app instantly.`
                        : 'Set the platform-wide EFY/USD rate. Must be greater than zero.'}
                    </p>
                    <p className="field-note">Recommended starting rate: 0.0001 (10,000 EFY = $1).</p>
                  </div>
                  <div className="field">
                    <label>USD → PKR rate <span className="hint">PKR per 1 USD</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><Banknote size={14} /></span>
                      <input
                        type="number"
                        step="0.01"
                        min="1"
                        max="10000"
                        className="input mono"
                        value={draft.usdPkrRate ?? ''}
                        disabled={!can('settings:price')}
                        onChange={(e) => setField('usdPkrRate', e.target.value)}
                      />
                    </div>
                    <p className="field-note">
                      {Number(draft.usdPkrRate) > 0
                        ? `$1 ≈ Rs ${fxNumber(Number(draft.usdPkrRate))} · 1 EFY ${fiatText(1, fxDraft)} · 10,000 EFY ${fiatText(10000, fxDraft)}. Every PKR conversion in this panel uses this rate.`
                        : 'Set how many PKR equal 1 USD. Default is 280.'}
                    </p>
                  </div>
                  <div className="field">
                    <label>Platform fee split <span className="hint">% of each ad reward</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><DollarSign size={14} /></span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="100"
                        className="input"
                        value={draft.platformFeePercent ?? ''}
                        disabled={!can('settings:fees')}
                        onChange={(e) => setField('platformFeePercent', e.target.value)}
                      />
                    </div>
                    <p className="field-note">Default is 0%. Gross reward = user net + platform fee. Both legs are ledgered.</p>
                  </div>
                  <div className="field">
                    <label>Withdrawal minimum <span className="hint">EFY</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><ArrowUpCircle size={14} /></span>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        max="1000000"
                        className="input mono"
                        value={draft.withdrawalMinEfy ?? ''}
                        disabled={!can('settings:withdrawal')}
                        onChange={(e) => setField('withdrawalMinEfy', e.target.value)}
                      />
                    </div>
                    <p className="field-note">
                      Withdrawals stay locked below this amount — enforced at the API, and shown as the lock on every wallet.
                      {' '}Current: {formatEfy(draft.withdrawalMinEfy ?? 0)} EFY <Fiat efy={draft.withdrawalMinEfy ?? 0} rates={fxDraft} />.
                    </p>
                  </div>
                </div>
                <p className="field-note">
                  Preview: 1 EFY = ${fxNumber(fxDraft.efyUsdRate)} ≈ Rs {fxNumber(fxDraft.efyUsdRate * fxDraft.usdPkrRate)} · 10,000 EFY = ${fxNumber(10000 * fxDraft.efyUsdRate)} ≈ Rs {fxNumber(10000 * fxDraft.efyUsdRate * fxDraft.usdPkrRate)}. Save karte hi poori app me apply hota hai.
                </p>
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><Clock size={14} /> Circle ad (coin recharge timer) &amp; rewarded payouts</h3>
                  <p className="sub">Reels page ka coin button: recharge hone par ek rewarded ad dekh kar EFY milte hain. Timer, on/off aur per-view reward yahan se control karein.</p>
                </div>
                <Toggle
                  checked={draft.circleAdEnabled !== false}
                  disabled={!can('settings:ads')}
                  gold
                  onChange={(value) => setField('circleAdEnabled', value)}
                  label="Circle ad"
                />
              </div>
              <div className="admin-card-body">
                <div className="form-grid">
                  <div className="field">
                    <label>Circle ad recharge timer <span className="hint">minutes · 1–1440</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><Clock size={14} /></span>
                      <input
                        type="number"
                        min="1"
                        max="1440"
                        step="1"
                        className="input mono"
                        value={draft.circleAdCooldownMinutes ?? ''}
                        disabled={!can('settings:ads')}
                        onChange={(e) => setField('circleAdCooldownMinutes', e.target.value)}
                      />
                    </div>
                    <div className="segmented gold" style={{ marginTop: 7 }}>
                      {[1, 3, 5, 10, 15, 30].map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={Number(draft.circleAdCooldownMinutes) === value ? 'active' : ''}
                          disabled={!can('settings:ads')}
                          onClick={() => setField('circleAdCooldownMinutes', value)}
                        >
                          {value}m
                        </button>
                      ))}
                    </div>
                    <p className="field-note">
                      Coin button par ad ready hone me itne minutes lagte hain (default 5). Reels page par live countdown yehi value dikhata hai.
                      {' '}Current: {Number(draft.circleAdCooldownMinutes) > 0 ? `${Math.round(Number(draft.circleAdCooldownMinutes) * 100) / 100} min` : '—'}.
                    </p>
                  </div>
                  <div className="field">
                    <label>Daily rewarded quota <span className="hint">ads per user per day · 0–500</span></label>
                    <input
                      type="number"
                      min="0"
                      max="500"
                      className="input mono"
                      value={draft.dailyPhase2Quota ?? ''}
                      disabled={!can('settings:ads')}
                      onChange={(e) => setField('dailyPhase2Quota', e.target.value)}
                    />
                    <p className="field-note">Rewarded drops per user per day (Watch &amp; Earn, circle ad, streak, boost sab milakar). 0 rewards pause kar deta hai while keeping normal reels.</p>
                  </div>
                </div>
                <div className="field" style={{ marginTop: 15 }}>
                  <div className="row gap-8 wrap" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                    <label style={{ margin: 0 }}>Rewarded ad payout <span className="hint">EFY per completed view · active campaigns</span></label>
                    {can('ads:manage') && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setActive('ads')}>
                        <Megaphone size={12} /> Open Ad manager
                      </button>
                    )}
                  </div>
                  {!can('ads:manage') ? (
                    <p className="field-note">Campaign reward badalne ke liye ads:manage permission chahiye.</p>
                  ) : coinAds.length === 0 ? (
                    <p className="field-note">Abhi koi active ad campaign nahi. Ad manager me campaign active karein, phir us ka reward yahan se badlein.</p>
                  ) : (
                    <div className="admin-boost-options" style={{ marginTop: 8 }}>
                      {coinAds.map((ad) => {
                        const dirty = String(coinRewardDraft[ad.id] ?? '') !== String(ad.rewardEfy ?? '');
                        return (
                          <div className="admin-boost-option" key={`coin-ad-${ad.id}`}>
                            <div className="field" style={{ minWidth: 0 }}>
                              <label>{ad.title} <span className="hint">{ad.advertiser} · Phase {ad.phase}</span></label>
                              <span className="fs-10 muted">{formatNumber(ad.views)} views · spend {formatEfy(ad.spend ?? 0)} EFY</span>
                            </div>
                            <div className="field">
                              <label>Reward <span className="hint">EFY / view</span></label>
                              <input
                                type="number"
                                min="0.01"
                                max="1000"
                                step="0.01"
                                className="input mono"
                                value={coinRewardDraft[ad.id] ?? ''}
                                onChange={(e) => setCoinRewardDraft((current) => ({ ...current, [ad.id]: e.target.value }))}
                              />
                              <span className="fs-9 muted" style={{ display: 'block', marginTop: 3 }}>{fiatText(coinRewardDraft[ad.id] || 0, fxDraft)}</span>
                            </div>
                            <button
                              type="button"
                              className="btn btn-gold btn-sm"
                              disabled={coinAdBusy === ad.id || !dirty}
                              onClick={() => saveCoinReward(ad)}
                            >
                              {coinAdBusy === ad.id ? <Spinner /> : <><Check size={13} /> Save</>}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <p className="field-note">Har rewarded ad dekhne par user ko itne EFY milte hain (campaign-wise — Ads manager me bhi editable). Ad watch countdown (timer) Ad manager → Timer ads me hai.</p>
                </div>
              </div>
            </div>

              <div className="admin-card">
                <div className="admin-card-head">
                  <div>
                    <h3><Gift size={14} /> Signup, referral &amp; creator rewards</h3>
                    <p className="sub">10,000 EFY = $1 ({fiatText(10000, fxDraft)}). Naye account ko sirf signup bonus milta hai; baqi rewards admin yahan se control karta hai.</p>
                  </div>
                  <Toggle
                    checked={draft.creatorEarningsEnabled !== false}
                    disabled={!can('settings:fees')}
                    onChange={(value) => setField('creatorEarningsEnabled', value)}
                    label="Creator earnings"
                    gold
                  />
                </div>
                <div className="admin-card-body">
                  <div className="form-grid">
                    <div className="field">
                      <label>Signup bonus <span className="hint">EFY · new verified account</span></label>
                      <div className="input-affix">
                        <span className="affix-icon"><CoinMark size={14} /></span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          max="1000000"
                          className="input mono"
                          value={draft.welcomeBonusEfy ?? ''}
                          disabled={!can('settings:phase')}
                          onChange={(e) => setField('welcomeBonusEfy', e.target.value)}
                        />
                      </div>
                      <p className="field-note">
                        Default 2,500 EFY = $0.25. Sirf Gmail OTP verify hone par wallet me milta hai.
                        {' '}Current: {formatEfy(draft.welcomeBonusEfy ?? 0)} EFY <Fiat efy={draft.welcomeBonusEfy ?? 0} rates={fxDraft} />.
                      </p>
                    </div>
                    <div className="field">
                      <label>New-user referral bonus <span className="hint">EFY · invited friend</span></label>
                      <div className="input-affix">
                        <span className="affix-icon"><CoinMark size={14} /></span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          max="1000000"
                          className="input mono"
                          value={draft.referralNewUserBonusEfy ?? ''}
                          disabled={!can('settings:fees')}
                          onChange={(e) => setField('referralNewUserBonusEfy', e.target.value)}
                        />
                      </div>
                      <p className="field-note">
                        Default 1,000 EFY = $0.10. Referrer ka bonus uske level se milta hai (Members → level editor).
                        {' '}Current: {formatEfy(draft.referralNewUserBonusEfy ?? 0)} EFY <Fiat efy={draft.referralNewUserBonusEfy ?? 0} rates={fxDraft} />.
                      </p>
                    </div>
                    <div className="field">
                      <label>Creator CPM <span className="hint">EFY per 1,000 unique views</span></label>
                      <div className="input-affix">
                        <span className="affix-icon"><Eye size={14} /></span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          max="1000000"
                          className="input mono"
                          value={draft.creatorCpmEfy ?? ''}
                          disabled={!can('settings:fees')}
                          onChange={(e) => setField('creatorCpmEfy', e.target.value)}
                        />
                      </div>
                      <p className="field-note">
                        Default 1,000 EFY = $0.10 per 1,000 views (1 EFY per unique view). Sirf verified creators, self-view aur live views count nahi hote.
                        {' '}Current: {formatEfy(draft.creatorCpmEfy ?? 0)} EFY per 1,000 views <Fiat efy={draft.creatorCpmEfy ?? 0} rates={fxDraft} />.
                      </p>
                    </div>
                  </div>
                  <div className="field" style={{ marginTop: 15 }}>
                    <label>Daily streak ladder <span className="hint">EFY · Day 1 → Day 7 (max repeats)</span></label>
                    <div className="form-grid" style={{ gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 8 }}>
                      {(draft.dailyBonusLadder || []).map((amount, index) => (
                        <div className="field" key={`ladder-day-${index}`}>
                          <label style={{ fontSize: 11 }}>Day {index + 1}</label>
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            max="100000"
                            className="input mono"
                            value={amount ?? ''}
                            disabled={!can('settings:phase')}
                            onChange={(e) => setDraft((current) => ({
                              ...current,
                              dailyBonusLadder: (current.dailyBonusLadder || []).map((value, i) => (
                                i === index ? e.target.value : value
                              )),
                            }))}
                          />
                          <span className="fs-9 muted" style={{ display: 'block', marginTop: 3 }}>{fiatText(amount || 0, fxDraft)}</span>
                        </div>
                      ))}
                    </div>
                    <p className="field-note">
                      Default [100, 150, 200, 250, 300, 400, 500] EFY = $0.01 → $0.05 per day. Saat tareekhein zaroori hain; Day 7 ke baad wahi max amount repeat hota hai.
                      {' '}Day 7 draft: {formatEfy(draft.dailyBonusLadder?.[6] ?? 0)} EFY <Fiat efy={draft.dailyBonusLadder?.[6] ?? 0} rates={fxDraft} />.
                    </p>
                  </div>
                  <p className="field-note">
                    Creator earnings model: YouTube mid-roll ki tarah video ke beech ad server abhi nahi hai, is liye verified unique views par CPM credit hota hai. Har nayi unique view par creator ke wallet me transaction aata hai; khud ki view, ad reel aur live view exclude hain.
                  </p>
                </div>
              </div>

            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><Flame size={14} /> Daily streak tasks (Activity &amp; bonus)</h3>
                  <p className="sub">Streak claim se pehle har roz ye tasks poore karna zaroori hai. Jo task OFF hoga wo requirement se hat jayega. Ad gate ON ho to tasks ke baad 1 rewarded ad dekhna hoga tabhi claim aur level barhega.</p>
                </div>
              </div>
              <div className="admin-card-body">
                <div className="form-grid">
                  <div className="field">
                    <label>Task 1 — Like a reel</label>
                    <Toggle
                      checked={draft.streakTaskLikeEnabled !== false}
                      disabled={!can('settings:phase')}
                      onChange={(v) => setField('streakTaskLikeEnabled', v)}
                      label="Require like task"
                    />
                    <div className="input-affix" style={{ marginTop: 8 }}>
                      <span className="affix-icon"><Sparkles size={14} /></span>
                      <input
                        type="number"
                        min="0"
                        max="1000000"
                        step="1"
                        className="input mono"
                        value={draft.streakTaskLikeXp ?? ''}
                        disabled={!can('settings:phase')}
                        onChange={(e) => setField('streakTaskLikeXp', e.target.value)}
                      />
                    </div>
                    <p className="field-note">XP on the first like of the day. Default 5.</p>
                  </div>
                  <div className="field">
                    <label>Task 2 — Comment on a reel</label>
                    <Toggle
                      checked={draft.streakTaskCommentEnabled !== false}
                      disabled={!can('settings:phase')}
                      onChange={(v) => setField('streakTaskCommentEnabled', v)}
                      label="Require comment task"
                    />
                    <div className="input-affix" style={{ marginTop: 8 }}>
                      <span className="affix-icon"><Sparkles size={14} /></span>
                      <input
                        type="number"
                        min="0"
                        max="1000000"
                        step="1"
                        className="input mono"
                        value={draft.streakTaskCommentXp ?? ''}
                        disabled={!can('settings:phase')}
                        onChange={(e) => setField('streakTaskCommentXp', e.target.value)}
                      />
                    </div>
                    <p className="field-note">XP on the first comment of the day. Default 10.</p>
                  </div>
                  <div className="field">
                    <label>Task 3 — Follow a creator</label>
                    <Toggle
                      checked={draft.streakTaskFollowEnabled !== false}
                      disabled={!can('settings:phase')}
                      onChange={(v) => setField('streakTaskFollowEnabled', v)}
                      label="Require follow task"
                    />
                    <div className="input-affix" style={{ marginTop: 8 }}>
                      <span className="affix-icon"><Sparkles size={14} /></span>
                      <input
                        type="number"
                        min="0"
                        max="1000000"
                        step="1"
                        className="input mono"
                        value={draft.streakTaskFollowXp ?? ''}
                        disabled={!can('settings:phase')}
                        onChange={(e) => setField('streakTaskFollowXp', e.target.value)}
                      />
                    </div>
                    <p className="field-note">XP on the first new follow of the day. Default 5.</p>
                  </div>
                  <div className="field">
                    <label>Streak reward ad gate</label>
                    <Toggle
                      checked={draft.streakAdRequired !== false}
                      disabled={!can('settings:ads')}
                      gold
                      onChange={(v) => setField('streakAdRequired', v)}
                      label="Require 1 rewarded ad before claim"
                    />
                    <p className="field-note">ON: tasks complete hone ke baad bhi streak button ad complete hone par claim hota hai. OFF: tasks complete hote hi button gold ho jata hai.</p>
                  </div>
                  <div className="field">
                    <label>Streak claim XP <span className="hint">per successful claim</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><Sparkles size={14} /></span>
                      <input
                        type="number"
                        min="0"
                        max="1000000"
                        step="1"
                        className="input mono"
                        value={draft.streakClaimXp ?? ''}
                        disabled={!can('settings:phase')}
                        onChange={(e) => setField('streakClaimXp', e.target.value)}
                      />
                    </div>
                    <p className="field-note">XP added when the daily streak claim succeeds. Default 25.</p>
                  </div>
                </div>
                <p className="field-note">
                  Tasks reset har UTC midnight (00:00) par. Server-side enforced: bina tasks poore kiye claim 403 “STREAK_TASKS_INCOMPLETE” deta hai, aur ad gate ON ho to ad complete hone se pehle bhi claim nahi hota.
                </p>
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><CoinMark size={14} /> Daily chat tip limit</h3>
                  <p className="sub">Ek user ek UTC din me har chat me milakar max kitni EFY tip bhej sakta hai. 0 ka matlab tipping band.</p>
                </div>
              </div>
              <div className="admin-card-body">
                <div className="form-grid">
                  <div className="field">
                    <label>Daily tip limit <span className="hint">EFY per user</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><CoinMark size={14} /></span>
                      <input
                        type="number"
                        min="0"
                        max="1000000"
                        step="1"
                        className="input mono"
                        value={draft.dailyTipLimitEfy ?? ''}
                        disabled={!can('settings:phase')}
                        onChange={(e) => setField('dailyTipLimitEfy', e.target.value)}
                      />
                    </div>
                    <p className="field-note">Chat tips aur paid EFY requests dono count hote hain. Default 100 EFY. UTC midnight par reset hota hai. Current: {formatEfy(draft.dailyTipLimitEfy ?? 0)} EFY <Fiat efy={draft.dailyTipLimitEfy ?? 0} rates={fxDraft} />.</p>
                  </div>
                </div>
                <p className="field-note">
                  Limit cross hone par tip ya request payment server se reject hota hai (403 “Daily tip limit reached”). Save karte hi apply hota hai — server restart ki zaroorat nahi.
                </p>
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><GitBranch size={14} /> Referral coins</h3>
                  <p className="sub">Invited friend ka bonus, referrer commission aur per-level bonuses — referral ke sab coin settings ek jagah.</p>
                </div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setActive('members')}>
                  <Users size={12} /> Level editor
                </button>
              </div>
              <div className="admin-card-body">
                <div className="form-grid">
                  <div className="field">
                    <label>New-user referral bonus <span className="hint">EFY · invited friend</span></label>
                    <div className="input-affix">
                      <span className="affix-icon"><CoinMark size={14} /></span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        max="1000000"
                        className="input mono"
                        value={draft.referralNewUserBonusEfy ?? ''}
                        disabled={!can('settings:fees')}
                        onChange={(e) => setField('referralNewUserBonusEfy', e.target.value)}
                      />
                    </div>
                    <p className="field-note">
                      Default 1,000 EFY = $0.10. Referrer ka bonus uske level se milta hai (Members → level editor).
                      {' '}Current: {formatEfy(draft.referralNewUserBonusEfy ?? 0)} EFY <Fiat efy={draft.referralNewUserBonusEfy ?? 0} rates={fxDraft} />.
                    </p>
                  </div>
                  <div className="field">
                    <label>Commission per ad reward <span className="hint">% · referrer takes from earner</span></label>
                    <div className="row gap-8 wrap">
                      <div className="input-affix grow">
                        <span className="affix-icon"><Target size={14} /></span>
                        <input
                          className="input mono"
                          type="number"
                          step="0.001"
                          min="0"
                          max="100"
                          value={commissionDraft}
                          disabled={!can('settings:fees')}
                          onChange={(e) => setCommissionDraft(e.target.value)}
                        />
                      </div>
                      {can('settings:fees') && (
                        <button type="button" className="btn btn-gold btn-sm" disabled={commissionBusy} onClick={saveCommission}>
                          {commissionBusy ? <Spinner /> : <><Check size={12} /> Save</>}
                        </button>
                      )}
                    </div>
                    <p className="field-note">
                      Example at {commissionDraft || 0}%: a 10.45 EFY ({fiatText(10.45, fxSaved)}) reward gives the earner{' '}
                      <strong>{(10.45 - (10.45 * Number(commissionDraft || 0)) / 100).toFixed(2)} EFY <Fiat efy={10.45 - (10.45 * Number(commissionDraft || 0)) / 100} rates={fxSaved} /></strong> and the referrer{' '}
                      <strong>{(10.45 * Number(commissionDraft || 0) / 100).toFixed(2)} EFY <Fiat efy={10.45 * Number(commissionDraft || 0) / 100} rates={fxSaved} /></strong>.
                    </p>
                  </div>
                </div>
                <p className="field-note">Per-level referral bonuses Members → level editor me hain; referral ledger aur totals Referrals tab me.</p>
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><CoinMark size={14} /> Coin boost options</h3>
                  <p className="sub">Reel boost ke coin prices — user ko inhi time/price options me se select karna hoga. Boost durations aur gap Boosts tab me hain.</p>
                </div>
                <div className="row gap-8">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={!can('settings:phase')}
                    onClick={resetBoostDefaults}
                  >
                    <RefreshCw size={12} /> Reset
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={!can('settings:phase') || boostOptions.length >= 8}
                    onClick={addBoostOption}
                  >
                    <Plus size={12} /> Add option
                  </button>
                </div>
              </div>
              <div className="admin-card-body">
                <div className="admin-boost-options">
                  {boostOptions.map((option, index) => (
                    <div className="admin-boost-option" key={`boost-option-${index}`}>
                      <div className="field">
                        <label>Minutes</label>
                        <input
                          type="number"
                          min="1"
                          max="10080"
                          className="input mono"
                          value={option.minutes ?? ''}
                          disabled={!can('settings:phase')}
                          onChange={(e) => updateBoostOption(index, 'minutes', e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label>Coins <span className="hint">EFY</span></label>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          className="input mono"
                          value={option.coins ?? ''}
                          disabled={!can('settings:phase')}
                          onChange={(e) => updateBoostOption(index, 'coins', e.target.value)}
                        />
                        <span className="fs-9 muted" style={{ display: 'block', marginTop: 3 }}>{fiatText(option.coins || 0, fxDraft)}</span>
                      </div>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Remove option"
                        disabled={!can('settings:phase') || boostOptions.length <= 1}
                        onClick={() => removeBoostOption(index)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
                <p className="field-note">
                  1–8 options, har duration unique (1–10080 min). Example: 10 coins = 10 min, 25 coins = 30 min, 45 coins = 60 min.
                  Server save par validate karta hai; duplicate ya ghalat value par error dikhta hai.
                </p>
              </div>
            </div>

            {dirtyKeys.length > 0 && (
              <div className="admin-save-bar">
                <span className="msg"><ShieldAlert size={14} /> <strong>{dirtyKeys.length}</strong> unsaved coin control{dirtyKeys.length > 1 ? 's' : ''}. Every save writes to the audit log.</span>
                <div className="actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft(draftFromSettings(settings))} disabled={savingSettings}>
                    Discard
                  </button>
                  <button type="button" className="btn btn-gold btn-sm" onClick={saveSettings} disabled={savingSettings}>
                    {savingSettings ? <><Spinner /> Saving…</> : <><Check size={13} /> Save coin controls</>}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : <ControlsSkeleton />
      )}


      {active === 'boosts' && (
        settings ? (
          <div className="admin-pane">
              <div className="admin-card">
                <div className="admin-card-head">
                  <div>
                    <h3><Rocket size={14} /> Content boosts</h3>
                    <p className="sub">Creators apni published reel ko coin ya ek ad dekh kar boost karte hain. Yahan se durations, prices aur gap control karein.</p>
                  </div>
                  <Toggle
                    checked={draft.boostEnabled !== false}
                    disabled={!can('settings:phase')}
                    onChange={(value) => setField('boostEnabled', value)}
                    label="Boost system"
                    gold
                  />
                </div>
                <div className="admin-card-body">
                  <div className="form-grid">
                    <div className="field">
                      <label>1 ad boost duration <span className="hint">minutes</span></label>
                      <div className="input-affix">
                        <span className="affix-icon"><Clock size={14} /></span>
                        <input
                          type="number"
                          min="1"
                          max="10080"
                          className="input mono"
                          value={draft.boostAdMinutes ?? ''}
                          disabled={!can('settings:phase')}
                          onChange={(e) => setField('boostAdMinutes', e.target.value)}
                        />
                      </div>
                      <p className="field-note">Ek ad dekhne par kitne minute ka boost milta hai. Ad se hamesha coin se zyada minutes milne chahiye.</p>
                    </div>
                    <div className="field">
                      <label>Gap after boost ends <span className="hint">minutes</span></label>
                      <div className="input-affix">
                        <span className="affix-icon"><Clock size={14} /></span>
                        <input
                          type="number"
                          min="0"
                          max="10080"
                          className="input mono"
                          value={draft.boostCooldownMinutes ?? ''}
                          disabled={!can('settings:phase')}
                          onChange={(e) => setField('boostCooldownMinutes', e.target.value)}
                        />
                      </div>
                      <p className="field-note">Ek waqt me sirf ek boost chalta hai. Khatam hone ke baad agla boost itni der baad enable hota hai.</p>
                    </div>
                    <div className="field">
                      <label>Boosted posts per feed <span className="hint">1–5</span></label>
                      <div className="input-affix">
                        <span className="affix-icon"><Film size={14} /></span>
                        <input
                          type="number"
                          min="1"
                          max="5"
                          className="input mono"
                          value={draft.boostPerFeed ?? ''}
                          disabled={!can('settings:phase')}
                          onChange={(e) => setField('boostPerFeed', e.target.value)}
                        />
                      </div>
                      <p className="field-note">For You feed me ek page par zyada se zyada kitni boosted reels inject hon. Aam taur par 2 theek rehta hai.</p>
                    </div>
                  </div>
                </div>
              </div>

            <p className="field-note">
              Coin boost prices (minutes → EFY options) ab <strong>Coin controls</strong> tab me hain.
              {' '}<button type="button" className="btn btn-ghost btn-sm" onClick={() => setActive('coins')}><CoinMark size={12} /> Open Coin controls</button>
            </p>

            {dirtyKeys.length > 0 && (
              <div className="admin-save-bar">
                <span className="msg"><ShieldAlert size={14} /> <strong>{dirtyKeys.length}</strong> unsaved control{dirtyKeys.length > 1 ? 's' : ''}. Every save writes to the audit log.</span>
                <div className="actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft(draftFromSettings(settings))} disabled={savingSettings}>
                    Discard
                  </button>
                  <button type="button" className="btn btn-gold btn-sm" onClick={saveSettings} disabled={savingSettings}>
                    {savingSettings ? <><Spinner /> Saving…</> : <><Check size={13} /> Save boosts</>}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : <ControlsSkeleton />
      )}

      {active === 'ads' && (
        <div className="admin-pane">
          <div className="admin-card" style={{ marginBottom: 16 }}>
            <div className="admin-card-head">
              <div>
                <h3><Clock size={14} /> Timer ads, gap &amp; circle ad</h3>
                <p className="sub">Global countdown for every timer ad, reels gap, and the circle coin recharge ad.</p>
              </div>
            </div>
            <div className="admin-card-body">
              <div className="risk-row">
                <span className="icon"><Film size={14} /></span>
                <div className="copy">
                  <strong>Reels ke beech ads</strong>
                  <span>On: har N reels ke baad ad aata hai (Ad gap ON ho tab). Off: reels feed ad-free — timer ads aur circle ad apne toggle se chaltay rahenge.</span>
                </div>
                <Toggle
                  checked={Boolean(adControls.reelsAdsEnabled)}
                  disabled={!can('settings:ads')}
                  gold
                  onChange={(value) => setAdControls((c) => ({ ...c, reelsAdsEnabled: value }))}
                  label="Reels ke beech ads"
                />
              </div>
              <div className="risk-row" style={{ marginTop: 8 }}>
                <span className="icon"><Gauge size={14} /></span>
                <div className="copy">
                  <strong>Reels ad gap</strong>
                  <span>On: Reels ads ke saath gap cadence chalti hai. Off: reels ke beech ad nahi aayega — number save rehta hai.</span>
                </div>
                <Toggle
                  checked={Boolean(adControls.adGapEnabled)}
                  disabled={!can('settings:ads')}
                  gold
                  onChange={(value) => setAdControls((c) => ({ ...c, adGapEnabled: value }))}
                  label="Reels ad gap"
                />
              </div>
              <div className="risk-row" style={{ marginTop: 8 }}>
                <span className="icon"><CoinMark size={14} /></span>
                <div className="copy">
                  <strong>Circle ad (coin recharge timer)</strong>
                  <span>On: Reels page ke coin button par recharge timer aur rewarded ad. Timer aur reward Coin controls tab me hain. Off: circle coin/ad hide. Reels gap ads se alag.</span>
                </div>
                <Toggle
                  checked={Boolean(adControls.circleAdEnabled)}
                  disabled={!can('settings:ads')}
                  gold
                  onChange={(value) => setAdControls((c) => ({ ...c, circleAdEnabled: value }))}
                  label="Circle ad"
                />
              </div>
              <div className="risk-row" style={{ marginTop: 8 }}>
                <span className="icon"><Clock size={14} /></span>
                <div className="copy">
                  <strong>Timer ads (Watch &amp; Earn · Streak · Boost)</strong>
                  <span>Off: explicit timer ads band ho jate hain. Feed/display ads aur circle ad alag se chaltay rehte hain.</span>
                </div>
                <Toggle
                  checked={Boolean(adControls.timerAdsEnabled)}
                  disabled={!can('settings:ads')}
                  gold
                  onChange={(value) => setAdControls((c) => ({ ...c, timerAdsEnabled: value }))}
                  label="Timer ads"
                />
              </div>
              <div className="row wrap gap-10" style={{ alignItems: 'flex-end', marginTop: 14 }}>
                <div className="field" style={{ margin: 0, minWidth: 190 }}>
                  <label>Ad timer <span className="hint">minutes + seconds · 5–180s</span></label>
                  <TimerFields
                    value={adControls.adTimerSeconds}
                    disabled={!can('settings:ads')}
                    onChange={(value) => setAdControls((c) => ({ ...c, adTimerSeconds: String(value) }))}
                  />
                </div>
                <div className="field" style={{ margin: 0, minWidth: 160 }}>
                  <label>Ad ↔ Reel gap <span className="hint">reels · 1–50</span></label>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    className="input mono"
                    value={adControls.adInterval}
                    disabled={!can('settings:ads')}
                    onChange={(e) => setAdControls((c) => ({ ...c, adInterval: e.target.value }))}
                  />
                </div>
                <div className="field" style={{ margin: 0, minWidth: 160 }}>
                  <label>Circle ad timer <span className="hint">minutes · 1–1440</span></label>
                  <input
                    type="number"
                    min="1"
                    max="1440"
                    step="1"
                    className="input mono"
                    value={adControls.circleAdCooldownMinutes}
                    disabled={!can('settings:ads')}
                    onChange={(e) => setAdControls((c) => ({ ...c, circleAdCooldownMinutes: e.target.value }))}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-gold btn-sm"
                  disabled={adControlsBusy || !can('settings:ads')}
                  onClick={saveAdControls}
                >
                  {adControlsBusy ? <><Spinner /> Saving…</> : <><Check size={13} /> Save</>}
                </button>
                <div className="segmented gold" style={{ marginLeft: 'auto' }}>
                  {[30, 60, 90, 120].map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={Number(adControls.adTimerSeconds) === value ? 'active' : ''}
                      disabled={!can('settings:ads')}
                      onClick={() => setAdControls((c) => ({ ...c, adTimerSeconds: String(value) }))}
                    >
                      {timerLabel(value)}
                    </button>
                  ))}
                </div>
              </div>
              <p className="field-note" style={{ marginTop: 8 }}>
                Watch timer {timerLabel(adControls.adTimerSeconds)} — Reels gap ads, Circle ad, Watch &amp; Earn, Streak reward ad aur Boost ad sab par. Reels gap sirf tab chalega jab Reels ads + Reels ad gap dono ON hon; Circle coin ka recharge timer ({Number(adControls.circleAdCooldownMinutes) || 5} min) is se alag hai — detail Coin controls tab me.
              </p>
            </div>
          </div>

          <div className="admin-grid">
            <div className="admin-card">
              <div className="ad-kpi-bar">
                <span className="item">Active <strong>{adsData?.kpis.active ?? '—'}</strong></span>
                <span className="item">Paused <strong>{adsData?.kpis.paused ?? '—'}</strong></span>
                <span className="item">Stopped <strong>{adsData?.kpis.stopped ?? '—'}</strong></span>
                <span className="item">Views <strong>{formatNumber(adsData?.kpis.views ?? 0)}</strong></span>
                <span className="item">Clicks <strong>{formatNumber(adsData?.kpis.clicks ?? 0)}</strong></span>
                <span className="item">CTR <strong>{adsData?.kpis.ctr ?? '0.00'}%</strong></span>
                <span className="item">Spend <strong className="gold-text">{formatEfy(adsData?.kpis.spend ?? 0)} <Fiat efy={adsData?.kpis.spend ?? 0} rates={fxSaved} /></strong></span>
              </div>
              <div className="admin-card-head" style={{ borderTop: 0 }}>
                <div>
                  <h3><Megaphone size={14} /> Campaigns</h3>
                  <p className="sub">Create, pause, edit or stop rewarded campaigns. Changes are audited instantly.</p>
                </div>
                <button type="button" className="btn btn-gold btn-sm" onClick={() => setAdEditor({ mode: 'create' })}>
                  <Plus size={13} /> New ad
                </button>
              </div>
              <div className="admin-card-body" style={{ padding: '12px 16px' }}>
                <div className="row between wrap gap-10">
                  <div className="segmented">
                    {['all', 'active', 'paused', 'stopped', 'draft'].map((value) => (
                      <button key={value} type="button" className={adStatus === value ? 'active' : ''} onClick={() => setAdStatus(value)}>
                        {value === 'all' ? 'All' : value[0].toUpperCase() + value.slice(1)}
                      </button>
                    ))}
                  </div>
                  <div className="segmented gold">
                    {['all', '1', '2'].map((value) => (
                      <button key={value} type="button" className={adPhase === value ? 'active' : ''} onClick={() => setAdPhase(value)}>
                        {value === 'all' ? 'Both phases' : `Phase ${value}`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="table-wrap" style={{ border: 0, borderTop: '1px solid var(--line)' }}>
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>Campaign</th>
                      <th>Phase</th>
                      <th>Reward</th>
                      <th>Views</th>
                      <th>CTR</th>
                      <th>Spend</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {adsData?.items.map((ad) => (
                      <tr key={ad.id}>
                        <td>
                          <div className="ad-title-cell">
                            <span className="ad-thumb">
                              {ad.thumbnailUrl ? <img src={ad.thumbnailUrl} alt="" /> : <span style={{ display: 'grid', placeItems: 'center', height: '100%', color: 'rgba(255,255,255,.6)' }}><Film size={14} /></span>}
                            </span>
                            <span className="meta">
                              <strong>{ad.title}</strong>
                              <span>{ad.advertiser} · {ad.network === 'admob' ? 'AdMob network' : slotLabel(ad)}</span>
                            </span>
                          </div>
                        </td>
                        <td><Badge tone={ad.phase === 1 ? 'rose' : 'gold'}>P{ad.phase}</Badge></td>
                        <td className="mono gold-text">{formatEfy(ad.rewardEfy)}<Fiat efy={ad.rewardEfy} rates={fxSaved} block /></td>
                        <td className="mono">{formatNumber(ad.views)}</td>
                        <td className="mono">{Number(ad.ctr).toFixed(2)}%</td>
                        <td className="mono">
                          {formatEfy(ad.spend)} <span className="muted">/ {formatEfy(ad.budgetCap)}</span>
                          <Fiat efy={ad.spend} rates={fxSaved} block />
                          <Fiat efy={ad.budgetCap} rates={fxSaved} block />
                        </td>
                        <td>{statusBadge(ad.status)}</td>
                        <td>
                          <div className="row gap-4">
                            <button type="button" className="icon-btn" title="Preview" onClick={() => setAdPreview(ad)}>
                              <Eye size={13} />
                            </button>
                            {ad.status !== 'active' && (
                              <button type="button" className="icon-btn" title="Resume" disabled={adBusy === ad.id} onClick={() => patchAd(ad, { status: 'active' })}>
                                <Play size={13} />
                              </button>
                            )}
                            {ad.status === 'active' && (
                              <button type="button" className="icon-btn" title="Pause" disabled={adBusy === ad.id} onClick={() => patchAd(ad, { status: 'paused' })}>
                                <Pause size={13} />
                              </button>
                            )}
                            {ad.network !== 'admob' && (
                              <button type="button" className="icon-btn" title="Edit" onClick={() => setAdEditor({ mode: 'edit', ad })}>
                                <Pencil size={13} />
                              </button>
                            )}
                            {ad.status !== 'stopped' && (
                              <button type="button" className="icon-btn danger" title="Stop" disabled={adBusy === ad.id} onClick={() => patchAd(ad, { status: 'stopped' })}>
                                <Square size={12} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {!adsData?.items.length && (
                      <tr>
                        <td colSpan={8}>
                          <EmptyState icon={Megaphone} title="No campaigns in this filter" action={<button type="button" className="btn btn-gold btn-sm" onClick={() => setAdEditor({ mode: 'create' })}><Plus size={13} /> Create the first ad</button>}>
                            Upload a video, set the reward and launch Phase 1 or 2.
                          </EmptyState>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><Target size={14} /> Delivery health</h3>
                  <p className="sub">Share of budget deployed</p>
                </div>
              </div>
              <div className="admin-card-body">
                <div className="admin-bars">
                  {(adsData?.items || []).slice(0, 6).map((ad) => {
                    const pct = Number(ad.budgetCap) > 0 ? Math.min(100, (Number(ad.spend) / Number(ad.budgetCap)) * 100) : 0;
                    return (
                      <div className="admin-bar-row" key={ad.id}>
                        <span className="name">{ad.title}</span>
                        <span className="track"><span style={{ width: `${pct}%` }} /></span>
                        <span className="val">{pct.toFixed(0)}%</span>
                      </div>
                    );
                  })}
                  {!adsData?.items.length && <p className="fs-10 muted">No delivery data yet.</p>}
                </div>
                <div className="quote-box" style={{ marginTop: 14 }}>
                  <div className="quote-row"><span>Active budget</span><strong>{formatEfy(adsData?.kpis.budget ?? 0)} EFY<Fiat efy={adsData?.kpis.budget ?? 0} rates={fxSaved} block /></strong></div>
                  <div className="quote-row"><span>Deployed</span><strong>{formatEfy(adsData?.kpis.spend ?? 0)} EFY<Fiat efy={adsData?.kpis.spend ?? 0} rates={fxSaved} block /></strong></div>
                  <div className="quote-row total"><span>Avg. CTR</span><strong>{adsData?.kpis.ctr ?? '0.00'}%</strong></div>
                </div>
                <p className="field-note" style={{ marginTop: 10 }}>
                  Rewards pay out atomically on verified completion. Stopping a campaign leaves its ledger history untouched.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {active === 'moderation' && (
        <div className="admin-pane">
          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><ShieldAlert size={14} /> Content moderation</h3>
                <p className="sub">Review recent uploads, remove or restore posts. 18+ marking is automatic — no manual approval.</p>
              </div>
              <div className="segmented">
                {[['all', 'Recent'], ['removed', 'Removed']].map(([value, label]) => (
                  <button key={value} type="button" className={modFilter === value ? 'active' : ''} onClick={() => setModFilter(value)}>{label}</button>
                ))}
              </div>
            </div>
            <div className="table-wrap" style={{ border: 0 }}>
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>Creator</th>
                    <th>Post</th>
                    <th>Type</th>
                    <th>Views</th>
                    <th>Flags</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {moderation?.map((post) => (
                    <tr key={post.id}>
                      <td>
                        <span className="row gap-7">
                          <Avatar user={post.author} name={post.author.displayName} color={post.author.avatarColor} size="xs" />
                          <span>
                            <strong className="fs-11">{post.author.displayName}</strong>
                            <span className="fs-9 muted" style={{ display: 'block' }}>@{post.author.username}</span>
                          </span>
                        </span>
                      </td>
                      <td>
                        <Link to={`/p/${post.id}`} className="fs-11">{truncate(post.caption || 'Untitled post', 70)}</Link>
                        <span className="fs-9 muted" style={{ display: 'block' }}>{formatDateTime(post.createdAt)}</span>
                      </td>
                      <td><span className="badge badge-muted no-dot">{post.type}</span></td>
                      <td className="mono">{formatNumber(post.views)}</td>
                      <td>{post.isAdult ? <Badge tone="amber">18+</Badge> : <span className="fs-10 muted-2">—</span>}</td>
                      <td><Badge tone={post.status === 'published' ? 'emerald' : 'red'}>{post.status}</Badge></td>
                      <td>
                        <div className="row gap-5 wrap">
                          <button
                            type="button"
                            className={cx('btn btn-sm', post.status === 'published' ? 'btn-danger' : 'btn-ghost')}
                            onClick={() => moderate(post, { status: post.status === 'published' ? 'removed' : 'published' }, post.status === 'published' ? 'Post removed from public feeds.' : 'Post restored.')}
                          >
                            {post.status === 'published' ? <><Ban size={12} /> Remove</> : <><RefreshCw size={12} /> Restore</>}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!moderation?.length && (
                    <tr><td colSpan={7}><EmptyState icon={ShieldCheck} title="Nothing to review">No posts match this moderation filter.</EmptyState></td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><ShieldAlert size={14} /> 18+ detector flags</h3>
                <p className="sub">Uploads blocked by the automatic adult detector, with the uploader behind each attempt.</p>
              </div>
              <div className="row gap-6">
                <Badge tone={adultFlags?.detectionEnabled ? 'emerald' : 'muted'}>
                  Detector {adultFlags?.detectionEnabled ? 'on' : 'off'}
                </Badge>
                <button type="button" className="btn btn-ghost btn-sm" onClick={loadAdultFlags}>
                  <RefreshCw size={12} /> Refresh
                </button>
              </div>
            </div>
            <div className="table-wrap" style={{ border: 0 }}>
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>Uploader</th>
                    <th>Detected on</th>
                    <th>Score</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {adultFlags?.items?.map((flag) => (
                    <tr key={flag.id}>
                      <td>
                        <span className="row gap-7">
                          <Avatar name={flag.member.displayName} color={flag.member.avatarColor} size="xs" />
                          <span>
                            <strong className="fs-11">{flag.member.displayName}</strong>
                            <span className="fs-9 muted" style={{ display: 'block' }}>
                              @{flag.member.username}
                              {flag.member.warnings > 0 ? ` · ${flag.member.warnings} warning${flag.member.warnings === 1 ? '' : 's'}` : ''}
                              {flag.member.status !== 'active' ? ' · suspended' : ''}
                            </span>
                          </span>
                        </span>
                      </td>
                      <td className="fs-10">
                        {flag.mediaKind || 'media'} {flag.fileName ? `· ${truncate(flag.fileName, 34)}` : ''}
                        <span className="fs-9 muted" style={{ display: 'block' }}>{formatDateTime(flag.createdAt)}</span>
                      </td>
                      <td className="mono">{Math.round(flag.score * 100)}%</td>
                      <td>
                        <Badge tone={flag.status === 'open' ? 'amber' : 'muted'}>{flag.status}</Badge>
                      </td>
                      <td>
                        <div className="row gap-4 wrap">
                          <button type="button" className="btn btn-subtle btn-sm" onClick={() => openSafety('warn', flag.member)}>
                            <ShieldAlert size={12} /> Warn
                          </button>
                          {flag.member.status === 'active' ? (
                            <button type="button" className="btn btn-danger btn-sm" onClick={() => openSafety('suspend', flag.member)}>
                              <Lock size={12} /> Suspend
                            </button>
                          ) : (
                            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openSafety('restore', flag.member)}>
                              <Unlock size={12} /> Restore
                            </button>
                          )}
                          <button type="button" className="icon-btn danger" title="Delete account" onClick={() => openSafety('delete', flag.member)}>
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!adultFlags?.items?.length && (
                    <tr>
                      <td colSpan={5}>
                        <EmptyState icon={ShieldCheck} title="No 18+ attempts">
                          When the detector blocks an upload, the uploader and score appear here with warning, suspension and delete actions.
                        </EmptyState>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <div className="admin-card">
            <div className="admin-card-body">
              <p className="fs-10 muted" style={{ lineHeight: 1.7 }}>
                Removed posts disappear from feeds, profiles and saves; their engagement records stay intact for audit. Hashtag counts are recalculated on every moderation action. All changes are written to <span className="mono">admin_audit_logs</span> with before/after snapshots.
              </p>
            </div>
          </div>
        </div>
      )}

      {active === 'members' && (
        <div className="admin-pane">
          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><TrendingUp size={14} /> Levels — requirements, referral bonus &amp; ad limits</h3>
                <p className="sub">A member is promoted to the next level only when ALL four requirements are met: published uploads, completed referrals, account age (days) and continuous daily streak. Edit any value and Save — it applies to every member right away. Daily ad limit: blank = platform quota, -1 = unlimited.</p>
              </div>
            </div>
            <div className="table-wrap" style={{ border: 0 }}>
              <table className="data-table compact level-table">
                <thead>
                  <tr>
                    <th>Level</th>
                    <th title="Published uploads required">Uploads ≥</th>
                    <th title="Completed referrals required">Referrals ≥</th>
                    <th title="Account age in days required">Days ≥</th>
                    <th title="Continuous daily streak required">Streak ≥</th>
                    <th>Members</th>
                    <th>Referral bonus (EFY)</th>
                    <th>Daily ad limit</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {levels?.map((level) => (
                    <tr key={level.id}>
                      <td>
                        <div className="level-admin-name">
                          <input
                            type="color"
                            className="level-color"
                            title="Badge color"
                            aria-label={`${level.name} badge color`}
                            value={/^#[0-9a-fA-F]{6}$/.test(level.badgeColor || '') ? level.badgeColor : '#b08d57'}
                            onChange={(e) => editLevel(level.id, 'badgeColor', e.target.value)}
                          />
                          <span className="badge badge-muted no-dot">Lv {level.levelNumber ?? level.id}</span>
                          <input
                            className="input mono"
                            style={{ width: 104, height: 30, padding: '0 8px' }}
                            maxLength={24}
                            value={level.name}
                            aria-label={`Level ${level.levelNumber || level.id} name`}
                            onChange={(e) => editLevel(level.id, 'name', e.target.value)}
                          />
                        </div>
                      </td>
                      {['reqUploads', 'reqReferrals', 'reqDays', 'reqStreak'].map((key) => (
                        <td key={key}>
                          <input
                            className="input mono"
                            style={{ width: 68, height: 30, padding: '0 8px' }}
                            type="number"
                            min="0"
                            step="1"
                            value={level[key] ?? 0}
                            aria-label={`${level.name} ${key}`}
                            onChange={(e) => editLevel(level.id, key, e.target.value)}
                          />
                        </td>
                      ))}
                      <td className="mono fs-10">{formatNumber(level.members ?? 0)}</td>
                      <td>
                        <input
                          className="input mono"
                          style={{ width: 100, height: 30, padding: '0 8px' }}
                          type="number"
                          min="0"
                          step="0.01"
                          value={level.referralBonus}
                          onChange={(e) => editLevel(level.id, 'referralBonus', e.target.value)}
                        />
                        <span className="fs-9 muted" style={{ display: 'block', marginTop: 3 }}>{fiatText(level.referralBonus || 0, fxSaved)}</span>
                      </td>
                      <td>
                        <input
                          className="input mono"
                          style={{ width: 100, height: 30, padding: '0 8px' }}
                          type="number"
                          min="-1"
                          max="500"
                          step="1"
                          placeholder="Default"
                          value={level.dailyAdLimit ?? ''}
                          onChange={(e) => editLevel(level.id, 'dailyAdLimit', e.target.value)}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-gold btn-sm"
                          disabled={levelBusy === String(level.id)}
                          onClick={() => saveLevel(level)}
                        >
                          {levelBusy === String(level.id) ? <Spinner /> : <><Check size={12} /> Save</>}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!levels?.length && (
                    <tr>
                      <td colSpan={9}><span className="fs-10 muted">Levels load with the member list.</span></td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="admin-card-body" style={{ borderTop: '1px solid var(--line)' }}>
              <p className="field-note">New is the starting level (Lv 0, zero requirements, only the sign-up bonus). Default ladder: New (start) → Bronze 1 upload → Silver 2 uploads / 1 day / 1-day streak → Gold 5 / 1 referral / 3 days / 2 → Platinum 10 / 2 / 7 / 3 → Diamond 15 / 4 / 14 / 5 → Emerald 22 / 6 / 21 / 7 → Sapphire 30 / 9 / 30 / 10 → Ruby 40 / 12 / 45 / 14 → Amethyst 55 / 16 / 60 / 21 → Legend 75 uploads / 20 referrals / 90 days / 30-day streak. Streak counts only while unbroken (a daily claim or repair keeps it alive). Referral bonus is paid to the referrer at this level.</p>
            </div>
          </div>

          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><UserPlus size={14} /> Members</h3>
                <p className="sub">Create accounts with custom credentials, stop access or reset passwords. Every change is audited.</p>
              </div>
              <div className="row gap-8 wrap">
                <div className="input-affix" style={{ minWidth: 220 }}>
                  <span className="affix-icon"><Search size={14} /></span>
                  <input
                    className="input"
                    placeholder="Search name, @username, email, ID"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    style={{ paddingLeft: 34 }}
                  />
                </div>
                <button type="button" className="btn btn-gold btn-sm" onClick={() => setMemberEditor({ mode: 'create' })}>
                  <UserPlus size={13} /> Add member
                </button>
              </div>
            </div>
            <div className="table-wrap" style={{ border: 0 }}>
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Level</th>
                    <th>Role</th>
                    <th>Balance</th>
                    <th>Followers</th>
                    <th>Ad limit</th>
                    <th>Joined</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {members?.items.map((member) => (
                    <tr key={member.id}>
                      <td>
                        <span
                          className="row gap-7"
                          role="button"
                          tabIndex={0}
                          title="Open user detail"
                          style={{ cursor: 'pointer' }}
                          onClick={() => setMemberDetailId(member.id)}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setMemberDetailId(member.id); }}
                        >
                          <Avatar name={member.displayName} color="#F43F5E" size="xs" />
                          <span>
                            <strong className="fs-11">{member.displayName}{member.isVip && <span className="badge badge-gold no-dot" style={{ marginLeft: 4 }}>VIP</span>}</strong>
                            <span className="fs-9 muted" style={{ display: 'block' }}>@{member.username}{member.code ? ` · #${member.code}` : ''} · {member.email}</span>
                          </span>
                        </span>
                      </td>
                      <td><span className="fs-10 muted">{member.levelName || '—'}</span></td>
                      <td>
                        <span className={cx('badge', member.role === 'SUPER_ADMIN' ? 'badge-gold' : member.role === 'USER' ? 'badge-muted' : 'badge-rose')}>
                          {member.roleLabel}
                        </span>
                      </td>
                      <td className="mono">{formatEfy(member.balance)}<Fiat efy={member.balance} rates={fxSaved} block /></td>
                      <td className="mono">{formatNumber(member.followers)}</td>
                      <td className="mono fs-10">
                        {member.dailyAdLimit === -1 ? '∞' : member.dailyAdLimit == null ? 'Default' : member.dailyAdLimit}
                      </td>
                      <td className="muted fs-10">{formatDateTime(member.createdAt)}</td>
                      <td>
                        <span className={`badge ${member.status === 'active' ? 'badge-emerald' : 'badge-red'}`}>
                          {member.status === 'active' ? 'Active' : 'Access stopped'}
                        </span>
                        {member.warnings > 0 && (
                          <span className="badge badge-amber no-dot" style={{ marginLeft: 4 }} title={member.lastWarning || ''}>
                            {member.warnings} {member.warnings === 1 ? 'warning' : 'warnings'}
                          </span>
                        )}
                        {member.status !== 'active' && member.suspendedUntil && (
                          <span className="fs-9 muted" style={{ display: 'block', marginTop: 2 }}>
                            Until {formatDateTime(member.suspendedUntil)}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="row gap-4">
                          <button type="button" className="btn btn-subtle btn-sm" disabled={member.id === user.id} onClick={() => openSafety('warn', member)}>
                            <ShieldAlert size={12} /> Warn
                          </button>
                          {member.status === 'active' ? (
                            <button type="button" className="btn btn-danger btn-sm" disabled={member.id === user.id} onClick={() => openSafety('suspend', member)}>
                              <Lock size={12} /> Suspend
                            </button>
                          ) : (
                            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openSafety('restore', member)}>
                              <Unlock size={12} /> Restore
                            </button>
                          )}
                          <button type="button" className="icon-btn" title="Open user detail" onClick={() => setMemberDetailId(member.id)}>
                            <Eye size={13} />
                          </button>
                          <button type="button" className="icon-btn" title="Manage member" onClick={() => setMemberEditor({ mode: 'edit', member })}>
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn danger"
                            title="Delete account"
                            disabled={member.id === user.id}
                            onClick={() => openSafety('delete', member)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!members?.items.length && (
                    <tr>
                      <td colSpan={9}>
                        <EmptyState icon={UserPlus} title="No members match" action={<button type="button" className="btn btn-gold btn-sm" onClick={() => setMemberEditor({ mode: 'create' })}><UserPlus size={13} /> Add member</button>}>
                          Search a different name or create a brand-new account with credentials you choose.
                        </EmptyState>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="admin-card-body" style={{ borderTop: '1px solid var(--line)' }}>
              <p className="field-note">
                New members are created fully verified with a wallet, so they can sign in immediately. Passwords are hashed with bcrypt and never stored in the audit log. Suspending a member blocks every API request for that account.
              </p>
            </div>
          </div>
        </div>
      )}

      {active === 'creators' && (
        <div className="admin-pane">
          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><BadgeCheck size={14} /> Creator verification</h3>
                <p className="sub">
                  Required for monetization and Live. Minimums: {formatNumber(creators?.requirements?.minViews ?? 1000)} views · {formatNumber(creators?.requirements?.minLikes ?? 50)} likes · {formatNumber(creators?.requirements?.minFollowers ?? 100)} followers · {formatNumber(creators?.requirements?.minReferrals ?? 5)} referrals.
                </p>
              </div>
              <div className="row gap-6 wrap">
                <div className="send-recipient-tabs" style={{ marginBottom: 0 }}>
                  {['pending', 'approved', 'rejected'].map((status) => (
                    <button key={status} type="button" className={creatorFilter === status ? 'active' : ''} onClick={() => setCreatorFilter(status)}>
                      {status[0].toUpperCase() + status.slice(1)}
                    </button>
                  ))}
                </div>
                <button type="button" className="icon-btn" title="Refresh requests" onClick={() => loadCreators()}>
                  <RefreshCw size={14} />
                </button>
              </div>
            </div>
            <div className="table-wrap" style={{ border: 0 }}>
              <table className="data-table compact">
                <thead>
                  <tr><th>Creator</th><th>Details</th><th>Account reach</th><th>Applied</th><th>Status</th><th /></tr>
                </thead>
                <tbody>
                  {creators?.items.map((application) => {
                    const minViews = Number(creators?.requirements?.minViews ?? 0);
                    const minLikes = Number(creators?.requirements?.minLikes ?? 0);
                    const minFollowers = Number(creators?.requirements?.minFollowers ?? 0);
                    const minReferrals = Number(creators?.requirements?.minReferrals ?? 0);
                    const belowMin = application.totalViews < minViews
                      || application.totalLikes < minLikes
                      || application.totalFollowers < minFollowers
                      || application.totalReferrals < minReferrals;
                    return (
                    <tr key={application.id}>
                      <td>
                        <span className="row gap-7">
                          <Avatar src={application.user.avatarUrl} name={application.user.displayName} color={application.user.avatarColor} size="xs" />
                          <span>
                            <strong className="fs-11">{application.user.displayName}</strong>
                            <span className="fs-9 muted" style={{ display: 'block' }}>@{application.user.username}</span>
                          </span>
                        </span>
                      </td>
                      <td>
                        <span className="fs-10">{application.category} · {application.fullName}</span>
                        {application.audience && <span className="fs-9 muted" style={{ display: 'block' }}>{application.audience}</span>}
                        {application.socialLink && (
                          <a className="fs-9 rose-text" href={application.socialLink} target="_blank" rel="noreferrer">
                            {application.socialLink.replace(/^https?:\/\//, '').slice(0, 34)}
                          </a>
                        )}
                      </td>
                      <td>
                        <span className="fs-10 mono">{formatNumber(application.totalViews)} views</span>
                        <span className="fs-10 mono" style={{ display: 'block' }}>{formatNumber(application.totalLikes)} likes</span>
                        <span className="fs-10 mono" style={{ display: 'block' }}>{formatNumber(application.totalFollowers)} followers</span>
                        <span className="fs-10 mono" style={{ display: 'block' }}>{formatNumber(application.totalReferrals)} referrals</span>
                        <span className={cx('badge', belowMin ? 'badge-red' : 'badge-emerald', 'no-dot')} style={{ marginTop: 4 }}>
                          {belowMin ? 'Below minimum' : 'Meets minimum'}
                        </span>
                      </td>
                      <td className="muted fs-10">{formatDateTime(application.createdAt)}</td>
                      <td>
                        <span className={`badge ${application.status === 'approved' ? 'badge-emerald' : application.status === 'rejected' ? 'badge-red' : 'badge-gold'}`}>
                          {application.status}
                        </span>
                      </td>
                      <td>
                        {application.status === 'pending' ? (
                          <div className="row gap-4">
                            <button type="button" className="btn btn-sm btn-gold" onClick={() => { setCreatorReview({ application, action: 'approve' }); setReviewNote(''); }}>
                              <Check size={12} /> Approve
                            </button>
                            <button type="button" className="btn btn-sm btn-danger" onClick={() => { setCreatorReview({ application, action: 'reject' }); setReviewNote(''); }}>
                              <Ban size={12} /> Reject
                            </button>
                          </div>
                        ) : (
                          <span className="fs-9 muted">{application.note || '—'}</span>
                        )}
                      </td>
                    </tr>
                    );
                  })}
                  {!creators?.items.length && (
                    <tr>
                      <td colSpan={6}>
                        <EmptyState icon={BadgeCheck} title="No requests here">
                          Creator verification requests appear once creators apply from Creator Studio.
                        </EmptyState>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {active === 'referrals' && (
        <div className="admin-pane">
          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><GitBranch size={14} /> Referral commission engine</h3>
                <p className="sub">Every ad reward is split: the direct referrer takes a commission, the earner keeps the rest. Members with no referrer pay the Super Admin account as the first-level referrer.</p>
              </div>
            </div>
            <div className="admin-card-body">
              <div className="field" style={{ maxWidth: 280 }}>
                <label>Commission per ad reward <span className="hint">% deducted from earner</span></label>
                <div className="row gap-8 wrap">
                  <div className="input-affix grow">
                    <span className="affix-icon"><Target size={14} /></span>
                    <input
                      className="input mono"
                      type="number"
                      step="0.001"
                      min="0"
                      max="100"
                      value={commissionDraft}
                      disabled={!can('settings:fees')}
                      onChange={(e) => setCommissionDraft(e.target.value)}
                    />
                  </div>
                  {can('settings:fees') && (
                    <button type="button" className="btn btn-gold btn-sm" disabled={commissionBusy} onClick={saveCommission}>
                      {commissionBusy ? <Spinner /> : <><Check size={12} /> Save</>}
                    </button>
                  )}
                </div>
                <p className="field-note">
                  Example at {commissionDraft || 0}%: a 10.45 EFY ({fiatText(10.45, fxSaved)}) reward gives the earner{' '}
                  <strong>{(10.45 - (10.45 * Number(commissionDraft || 0)) / 100).toFixed(2)} EFY <Fiat efy={10.45 - (10.45 * Number(commissionDraft || 0)) / 100} rates={fxSaved} /></strong> and the referrer{' '}
                  <strong>{(10.45 * Number(commissionDraft || 0) / 100).toFixed(2)} EFY <Fiat efy={10.45 * Number(commissionDraft || 0) / 100} rates={fxSaved} /></strong>.
                </p>
              </div>
            </div>
          </div>

          <div className="admin-kpis">
            {[
              { label: 'Referrals', value: formatNumber(referrals?.totals.referrals ?? 0), icon: UserPlus, foot: `${formatNumber(referrals?.totals.completed ?? 0)} completed` },
              { label: 'Commission paid', value: `${formatEfy(referrals?.totals.commission ?? 0)} EFY`, icon: GitBranch, foot: `Lifetime to referrers · ${fiatText(referrals?.totals.commission ?? 0, fxSaved)}` },
              { label: 'Signup bonuses', value: `${formatEfy(referrals?.totals.signupBonus ?? 0)} EFY`, icon: Gift, foot: `Level-based referral bonuses · ${fiatText(referrals?.totals.signupBonus ?? 0, fxSaved)}` },
              { label: 'Rate', value: `${referrals?.commissionPercent ?? 0}%`, icon: Target, foot: 'Per ad reward' },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div className="admin-kpi" key={card.label}>
                  <div className="top">
                    <span className="label">{card.label}</span>
                    <span className="icon"><Icon size={13} /></span>
                  </div>
                  <div className="value">{card.value}</div>
                  <div className="foot">{card.foot}</div>
                </div>
              );
            })}
          </div>

          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><Users size={14} /> Per-user referral ledger</h3>
                <p className="sub">How much each referrer pulls in from their invitees' earnings, and the average per active referral.</p>
              </div>
            </div>
            <div className="table-wrap" style={{ border: 0 }}>
              <table className="data-table compact">
                <thead>
                  <tr><th>Referrer</th><th>Level</th><th>Referrals</th><th>Referred earnings</th><th>Commission earned</th><th>Avg / referral</th></tr>
                </thead>
                <tbody>
                  {referrals?.items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <span className="row gap-7">
                          <Avatar src={row.avatarUrl} name={row.displayName} color={row.avatarColor || '#8a6a4f'} size="xs" />
                          <span>
                            <strong className="fs-11">{row.displayName}</strong>
                            <span className="fs-9 muted" style={{ display: 'block' }}>@{row.username}</span>
                          </span>
                        </span>
                      </td>
                      <td className="fs-10">{row.levelName || '—'}</td>
                      <td className="mono">{row.referrals}</td>
                      <td className="mono">{formatEfy(row.referredEarnings)} EFY<Fiat efy={row.referredEarnings} rates={fxSaved} block /></td>
                      <td className="mono gold-text">{formatEfy(row.commissionEarned)} EFY<Fiat efy={row.commissionEarned} rates={fxSaved} block /></td>
                      <td className="mono muted">
                        {row.completed ? (
                          <>
                            {formatEfy(Number(row.commissionEarned) / row.completed)} EFY
                            <Fiat efy={Number(row.commissionEarned) / row.completed} rates={fxSaved} block />
                          </>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                  {!referrals?.items.length && (
                    <tr>
                      <td colSpan={6}>
                        <EmptyState icon={GitBranch} title="No referrals yet">
                          When members invite friends, their per-user referral ledgers appear here.
                        </EmptyState>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><CoinMark size={14} /> Recent commissions</h3>
                <p className="sub">Latest EFY moved from earners to their referrers.</p>
              </div>
            </div>
            <div className="admin-card-body">
              {referrals?.recent?.length ? referrals.recent.map((item, index) => (
                <div key={`${item.createdAt}-${index}`} className="row between" style={{ padding: '8px 0', borderTop: index ? '1px solid var(--line)' : 0 }}>
                  <span className="fs-11">
                    <strong>@{item.referrerUsername}</strong>{' '}
                    <span className="muted">← {item.earner || 'member'}</span>
                    <span className="fs-9 muted" style={{ display: 'block' }}>{timeAgo(item.createdAt)}</span>
                  </span>
                  <span className="mono fs-11 gold-text">+{formatEfy(item.amount)} EFY <Fiat efy={item.amount} rates={fxSaved} /></span>
                </div>
              )) : <p className="fs-10 muted">No commissions yet. They appear the moment a referred member claims an ad reward.</p>}
            </div>
          </div>
        </div>
      )}

      {active === 'agencies' && (
        <div className="admin-pane">
          <div className="admin-kpis">
            {[
              { label: 'Agencies', value: formatNumber(agencies?.totals.agencies ?? 0), icon: Building2, foot: `${formatNumber(agencies?.totals.active ?? 0)} active` },
              { label: 'Agency hosts', value: formatNumber(agencies?.totals.hosts ?? 0), icon: Users, foot: 'Active members' },
              { label: 'Pending requests', value: formatNumber(agencies?.totals.pending ?? 0), icon: Clock, foot: 'Waiting for owners' },
              { label: 'Commission paid', value: `${formatEfy(agencies?.totals.commissionTotal ?? 0)} EFY`, icon: Gift, foot: `Lifetime to agency owners · ${fiatText(agencies?.totals.commissionTotal ?? 0, fxSaved)}` },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div className="admin-kpi" key={card.label}>
                  <div className="top">
                    <span className="label">{card.label}</span>
                    <span className="icon"><Icon size={13} /></span>
                  </div>
                  <div className="value">{card.value}</div>
                  <div className="foot">{card.foot}</div>
                </div>
              );
            })}
          </div>

          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><Building2 size={14} /> Live agencies</h3>
                <p className="sub">Suspend an agency to stop new joins/invites and pause its commission. Delete removes the agency and its members; commission already paid stays in wallets.</p>
              </div>
            </div>
            <div className="table-wrap" style={{ border: 0 }}>
              <table className="data-table compact">
                <thead>
                  <tr><th>Agency</th><th>Owner</th><th>Rate</th><th>Join</th><th>Hosts</th><th>Commission</th><th>Status</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {agencies?.items.map((agency) => (
                    <tr key={agency.id}>
                      <td>
                        <strong className="fs-11">{agency.name}</strong>
                        <span className="fs-9 muted" style={{ display: 'block' }}>{agency.description ? truncate(agency.description, 60) : 'No description'}</span>
                      </td>
                      <td className="fs-10">
                        <span className="row gap-7">
                          <Avatar src={agency.owner.avatarUrl} name={agency.owner.displayName} color={agency.owner.avatarColor || '#8a6a4f'} size="xs" />
                          <span>
                            <strong className="fs-11">{agency.owner.displayName}</strong>
                            <span className="fs-9 muted" style={{ display: 'block' }}>@{agency.owner.username}</span>
                          </span>
                        </span>
                      </td>
                      <td className="mono">{agency.commissionRate}%</td>
                      <td className="fs-10">{agency.joinPolicy === 'open' ? 'Open' : 'Approval'}</td>
                      <td className="mono">
                        {formatNumber(agency.members)}
                        {agency.pending ? <span className="fs-9 muted" style={{ display: 'block' }}>{agency.pending} pending</span> : null}
                      </td>
                      <td className="mono gold-text">{formatEfy(agency.commissionTotal)} EFY<Fiat efy={agency.commissionTotal} rates={fxSaved} block /></td>
                      <td>
                        <Badge tone={agency.status === 'active' ? 'emerald' : 'amber'}>{agency.status === 'active' ? 'Active' : 'Suspended'}</Badge>
                      </td>
                      <td>
                        <div className="row gap-6 wrap">
                          {agency.status === 'active' ? (
                            <button type="button" className="btn btn-ghost btn-sm" disabled={agencyBusy === String(agency.id)} onClick={() => agencyAction(agency, 'suspend')}>
                              <Pause size={12} /> Suspend
                            </button>
                          ) : (
                            <button type="button" className="btn btn-ghost btn-sm" disabled={agencyBusy === String(agency.id)} onClick={() => agencyAction(agency, 'activate')}>
                              <Play size={12} /> Activate
                            </button>
                          )}
                          <button type="button" className="btn btn-ghost btn-sm" disabled={agencyBusy === String(agency.id)} onClick={() => agencyAction(agency, 'remove')}>
                            <Trash2 size={12} /> Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!agencies?.items.length && (
                    <tr>
                      <td colSpan={8}>
                        <EmptyState icon={Building2} title="No agencies yet">
                          When members create a Live Agency, it appears here with its hosts, commission rate and status.
                        </EmptyState>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {active === 'transactions' && (
        <div className="admin-pane">
          <div className="admin-kpis">
            <div className="admin-kpi">
              <div className="top"><span className="label">Pending deposits</span><span className="icon"><ArrowDownCircle size={13} /></span></div>
              <div className="value">{payments ? formatNumber(payments.summary.pendingDeposits.count) : '—'}</div>
              <div className="foot">{payments ? `${formatEfy(payments.summary.pendingDeposits.total)} EFY awaiting credit · ${fiatText(payments.summary.pendingDeposits.total, fxSaved)}` : 'Loading…'}{payments?.summary.pendingDiamondDeposits?.count ? ` · ${formatEfy(payments.summary.pendingDiamondDeposits.total)} Diamond pending` : ''}</div>
            </div>
            <div className="admin-kpi">
              <div className="top"><span className="label">Pending withdrawals</span><span className="icon"><ArrowUpCircle size={13} /></span></div>
              <div className="value">{payments ? formatNumber(payments.summary.pendingWithdrawals.count) : '—'}</div>
              <div className="foot">{payments ? `${formatEfy(payments.summary.pendingWithdrawals.total)} EFY queued for payout · ${fiatText(payments.summary.pendingWithdrawals.total, fxSaved)}` : 'Loading…'}{payments?.summary.pendingDiamondWithdrawals?.count ? ` · ${formatEfy(payments.summary.pendingDiamondWithdrawals.total)} Diamond pending` : ''}</div>
            </div>
            <div className="admin-kpi">
              <div className="top"><span className="label">Approved today</span><span className="icon"><Check size={13} /></span></div>
              <div className="value">{payments ? formatNumber(payments.summary.approvedToday) : '—'}</div>
              <div className="foot">Deposits + withdrawals completed</div>
            </div>
          </div>

          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><Banknote size={14} /> Deposits &amp; withdrawals</h3>
                <p className="sub">Approve to credit deposits instantly. Rejecting a withdrawal refunds the member automatically.</p>
              </div>
              <div className="row gap-6 wrap">
                <div className="send-recipient-tabs" style={{ marginBottom: 0 }}>
                  {['pending', 'completed', 'rejected'].map((status) => (
                    <button key={status} type="button" className={paymentStatus === status ? 'active' : ''} onClick={() => setPaymentStatus(status)}>
                      {status[0].toUpperCase() + status.slice(1)}
                    </button>
                  ))}
                </div>
                <div className="send-recipient-tabs" style={{ marginBottom: 0 }}>
                  {[['all', 'All'], ['deposit', 'Deposits'], ['withdrawal', 'Withdrawals'], ['diamond', 'Diamond']].map(([key, label]) => (
                    <button key={key} type="button" className={paymentType === key ? 'active' : ''} onClick={() => setPaymentType(key)}>
                      {label}
                    </button>
                  ))}
                </div>
                <button type="button" className="icon-btn" title="Refresh payments" onClick={() => loadPayments()}>
                  <RefreshCw size={14} />
                </button>
              </div>
            </div>
            <div className="table-wrap" style={{ border: 0 }}>
              <table className="data-table compact">
                <thead>
                  <tr><th>Member</th><th>Type</th><th>Amount</th><th>Requested</th><th>Status</th><th /></tr>
                </thead>
                <tbody>
                  {payments?.items.map((payment) => {
                    const isDeposit = payment.type === 'deposit' || payment.type === 'diamond_deposit';
                    const isDiamond = payment.currency === 'diamond' || String(payment.type).startsWith('diamond_');
                    const typeLabel = payment.type === 'diamond_deposit'
                      ? 'Diamond recharge'
                      : payment.type === 'diamond_withdrawal'
                        ? 'Diamond withdrawal'
                        : isDeposit ? 'Deposit' : 'Withdrawal';
                    const unit = isDiamond ? 'Diamond EFY' : 'EFY';
                    return (
                      <tr key={payment.id}>
                        <td>
                          <span className="row gap-7">
                            <Avatar src={payment.user.avatarUrl} name={payment.user.displayName} color={payment.user.avatarColor} size="xs" />
                            <span>
                              <strong className="fs-11">{payment.user.displayName}</strong>
                              <span className="fs-9 muted" style={{ display: 'block' }}>@{payment.user.username} · bal {formatEfy(payment.user.balance)} EFY{isDiamond ? ` · ${formatEfy(payment.user.diamondBalance || 0)} Diamond` : ''} ({fiatText(payment.user.balance, fxSaved)})</span>
                            </span>
                          </span>
                        </td>
                        <td>
                          <span className={cx('badge', isDeposit ? 'badge-blue' : 'badge-gold')}>
                            {isDeposit ? <ArrowDownCircle size={10} /> : <ArrowUpCircle size={10} />}
                            {typeLabel}
                          </span>
                          <span className="fs-9 muted" style={{ display: 'block', marginTop: 3 }}>
                            {isDiamond && payment.meta?.packageName ? `${payment.meta.packageName} · ` : ''}
                            {paymentMethodLabel(payment.meta)} · {shortId(payment.id)}
                          </span>
                          {isDiamond && payment.meta?.price != null ? (
                            <span className="fs-9 muted" style={{ display: 'block' }}>
                              Package price: {payment.meta.priceCurrency === 'usd' ? '$' : 'Rs '}{formatNumber(payment.meta.price)}
                            </span>
                          ) : isDeposit
                            ? (payment.meta?.senderAccount || payment.meta?.reference) && (
                              <span className="fs-9 muted" style={{ display: 'block' }}>
                                {[payment.meta?.senderAccount, payment.meta?.reference].filter(Boolean).join(' · ')}
                              </span>
                            )
                            : (payment.meta?.payoutAccount || payment.meta?.accountTitle) && (
                              <span className="fs-9 muted" style={{ display: 'block' }}>
                                {[payment.meta?.accountTitle, payment.meta?.payoutAccount].filter(Boolean).join(' · ')}
                              </span>
                            )}
                        </td>
                        <td className="mono">{formatEfy(payment.amount)} {unit}{!isDiamond && <Fiat efy={payment.amount} rates={fxSaved} block />}</td>
                        <td className="muted fs-10">{formatDateTime(payment.createdAt)}</td>
                        <td>
                          <span className={`badge ${payment.status === 'completed' ? 'badge-emerald' : payment.status === 'rejected' ? 'badge-red' : 'badge-amber'}`}>
                            {payment.status}
                          </span>
                        </td>
                        <td>
                          {payment.status === 'pending' ? (
                            <div className="row gap-4">
                              <button type="button" className="btn btn-sm btn-gold" onClick={() => { setPaymentReview({ payment, action: 'approve' }); setPaymentNote(''); }}>
                                <Check size={12} /> Approve
                              </button>
                              <button type="button" className="btn btn-sm btn-danger" onClick={() => { setPaymentReview({ payment, action: 'reject' }); setPaymentNote(''); }}>
                                <Ban size={12} /> Reject
                              </button>
                            </div>
                          ) : (
                            <span className="fs-9 muted">{truncate(payment.note || '—', 40)}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!payments?.items.length && (
                    <tr>
                      <td colSpan={6}>
                        <EmptyState icon={Banknote} title="No payment requests here">
                          Deposit and withdrawal requests appear here for approval once members submit them.
                        </EmptyState>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <Modal
            open={Boolean(paymentReview)}
            onClose={paymentBusy ? () => {} : () => setPaymentReview(null)}
            title={paymentReview?.action === 'approve' ? 'Approve payment request' : 'Reject payment request'}
            subtitle={
              paymentReview
                ? (paymentReview.payment.type === 'deposit' || paymentReview.payment.type === 'diamond_deposit')
                  ? paymentReview.action === 'approve'
                    ? `Approving credits the member ${String(paymentReview.payment.type).startsWith('diamond_') ? 'Diamond ' : ''}wallet immediately.`
                    : `The ${String(paymentReview.payment.type).startsWith('diamond_') ? 'Diamond recharge' : 'deposit'} request closes without crediting the wallet.`
                  : paymentReview.action === 'approve'
                    ? 'Approving marks the payout as completed.'
                    : `Rejecting refunds the full amount to the member ${String(paymentReview.payment.type).startsWith('diamond_') ? 'Diamond ' : ''}wallet.`
                : ''
            }
            footer={
              <>
                <button type="button" className="btn btn-ghost" onClick={() => setPaymentReview(null)} disabled={paymentBusy}>Cancel</button>
                <button
                  type="button"
                  className={cx('btn', paymentReview?.action === 'approve' ? 'btn-gold' : 'btn-danger')}
                  disabled={paymentBusy}
                  onClick={submitPaymentReview}
                >
                  {paymentBusy ? <><Spinner /> Processing…</> : paymentReview?.action === 'approve' ? <><Check size={13} /> Approve payment</> : <><Ban size={13} /> Reject payment</>}
                </button>
              </>
            }
          >
            {paymentReview && (
              <div className="col gap-12">
                <div className="quote-box">
                  <div className="quote-row"><span>Member</span><strong>@{paymentReview.payment.user.username}</strong></div>
                  <div className="quote-row"><span>Type</span><strong>{paymentReview.payment.type === 'diamond_deposit' ? 'Diamond recharge' : paymentReview.payment.type === 'diamond_withdrawal' ? 'Diamond withdrawal' : (paymentReview.payment.type === 'deposit' ? 'Deposit' : 'Withdrawal')}</strong></div>
                  <div className="quote-row"><span>Service</span><strong>{paymentMethodLabel(paymentReview.payment.meta)}</strong></div>
                  {paymentReview.payment.meta?.serviceAccountNumber && (
                    <div className="quote-row">
                      <span>Paid to</span>
                      <strong>
                        {paymentReview.payment.meta?.serviceAccountTitle ? `${paymentReview.payment.meta.serviceAccountTitle} · ` : ''}
                        {paymentReview.payment.meta.serviceAccountNumber}
                      </strong>
                    </div>
                  )}
                  {paymentReview.payment.meta?.packageName && (
                    <div className="quote-row">
                      <span>Diamond package</span>
                      <strong>
                        {paymentReview.payment.meta.packageName} · {formatEfy(paymentReview.payment.meta.totalDiamonds || paymentReview.payment.amount)} Diamond EFY
                        {paymentReview.payment.meta.price != null ? ` · ${paymentReview.payment.meta.priceCurrency === 'usd' ? '$' : 'Rs '}${formatNumber(paymentReview.payment.meta.price)}` : ''}
                      </strong>
                    </div>
                  )}
                  {(paymentReview.payment.type === 'deposit' || paymentReview.payment.type === 'diamond_deposit') ? (
                    <>
                      {paymentReview.payment.meta?.senderAccount && (
                        <div className="quote-row"><span>Sender account</span><strong>{paymentReview.payment.meta.senderAccount}</strong></div>
                      )}
                      {paymentReview.payment.meta?.reference && (
                        <div className="quote-row"><span>Transaction ID</span><strong>{paymentReview.payment.meta.reference}</strong></div>
                      )}
                    </>
                  ) : (
                    <>
                      {paymentReview.payment.meta?.accountTitle && (
                        <div className="quote-row"><span>Account title</span><strong>{paymentReview.payment.meta.accountTitle}</strong></div>
                      )}
                      {paymentReview.payment.meta?.payoutAccount && (
                        <div className="quote-row"><span>Payout account</span><strong>{paymentReview.payment.meta.payoutAccount}</strong></div>
                      )}
                      {paymentReview.payment.type === 'diamond_withdrawal' && paymentReview.payment.meta?.payoutPkr != null && (
                        <>
                          <div className="quote-row">
                            <span>Diamond price</span>
                            <strong>Rs {Number(paymentReview.payment.meta.pricePkr || 0).toFixed(2)} · ${Number(paymentReview.payment.meta.priceUsd || 0).toFixed(2)} / Diamond</strong>
                          </div>
                          <div className="quote-row">
                            <span>Estimated payout</span>
                            <strong>Rs {Number(paymentReview.payment.meta.payoutPkr || 0).toFixed(2)} · ${Number(paymentReview.payment.meta.payoutUsd || 0).toFixed(2)}</strong>
                          </div>
                        </>
                      )}
                    </>
                  )}
                  {String(paymentReview.payment.type).startsWith('diamond_') ? (
                    <>
                      <div className="quote-row"><span>Diamond balance</span><strong>{formatEfy(paymentReview.payment.user.diamondBalance || 0)} Diamond EFY</strong></div>
                      <div className="quote-row"><span>Gold EFY balance</span><strong>{formatEfy(paymentReview.payment.user.balance)} EFY</strong></div>
                    </>
                  ) : (
                    <div className="quote-row"><span>Wallet balance</span><strong>{formatEfy(paymentReview.payment.user.balance)} EFY<Fiat efy={paymentReview.payment.user.balance} rates={fxSaved} block /></strong></div>
                  )}
                  <div className="quote-row total"><span>Amount</span><strong>{formatEfy(paymentReview.payment.amount)} {String(paymentReview.payment.type).startsWith('diamond_') ? 'Diamond EFY' : 'EFY'}{!String(paymentReview.payment.type).startsWith('diamond_') && <Fiat efy={paymentReview.payment.amount} rates={fxSaved} block />}</strong></div>
                </div>
                <div className="field">
                  <label>Review note <span className="hint">optional · stored on the ledger</span></label>
                  <input
                    className="input"
                    value={paymentNote}
                    maxLength={300}
                    onChange={(event) => setPaymentNote(event.target.value)}
                    placeholder="Reference, payout batch, or reason"
                  />
                </div>
                <p className="fs-9 muted" style={{ lineHeight: 1.6 }}>
                  Every decision is written to the audit log. Approved deposits are credited instantly; rejected withdrawals create a refund ledger entry (EFY or Diamond EFY, matching the request currency).
                </p>
              </div>
            )}
          </Modal>

        </div>
      )}

      {active === 'services' && (
        <div className="admin-pane">
          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><Wallet size={14} /> App services &amp; accounts</h3>
                <p className="sub">JazzCash, Easypaisa, bank ya koi bhi service add karein. Service down ho to yahin se OFF kar dein — app me wo service foran band ho jayegi aur us par withdrawal/deposit requests block rehengi (paisa phase ga nahi).</p>
              </div>
              <div className="row gap-6 wrap">
                <span className="badge badge-muted no-dot">{services.length} service{services.length === 1 ? '' : 's'}</span>
                <button type="button" className="btn btn-gold btn-sm" onClick={() => openServiceEditor(null)}>
                  <Plus size={13} /> Add service
                </button>
              </div>
            </div>
            <div className="admin-service-list">
              {services.length === 0 ? (
                <EmptyState
                  icon={Wallet}
                  title="No payment services yet"
                  action={<button type="button" className="btn btn-gold btn-sm" onClick={() => openServiceEditor(null)}><Plus size={13} /> Add service</button>}
                >
                  Members ke deposit/withdraw ke liye kam se kam ek service add karein.
                </EmptyState>
              ) : services.map((service) => {
                const appOn = service.enabled && (service.depositEnabled || service.withdrawEnabled);
                return (
                  <div key={service.id} className={cx('admin-service-item', !appOn && 'is-off')}>
                    <div className="admin-service-main">
                      <div className="admin-service-title">
                        <strong>{service.name}</strong>
                        <span className="badge badge-muted no-dot">{serviceKindLabel(service.kind)}</span>
                        {service.ready
                          ? <span className="badge badge-emerald no-dot">Ready</span>
                          : <span className="badge badge-amber no-dot">Details pending</span>}
                        {!appOn && <span className="badge badge-red no-dot">App me OFF</span>}
                      </div>
                      <div className="admin-service-meta">
                        {service.ready
                          ? <><span className="mono">{service.accountNumber}</span> · {service.accountTitle}</>
                          : 'Account title aur account number add karein take members deposit kar saken.'}
                        {service.instructions ? <div>{service.instructions}</div> : null}
                      </div>
                      <div className="admin-service-toggles">
                        <div className="admin-service-toggle">
                          <span>
                            <strong>App me dikhe</strong>
                            <em>OFF = app ki wallet list se service hide; koi nayi request nahi banegi.</em>
                          </span>
                          <Toggle checked={service.enabled} disabled={serviceBusy} onChange={(v) => patchServiceFlag(service, 'enabled', v)} label={`${service.name} visible in app`} gold />
                        </div>
                        <div className="admin-service-toggle">
                          <span>
                            <strong>Deposits</strong>
                            <em>OFF = members is service par deposit request nahi bhej sakenge.</em>
                          </span>
                          <Toggle checked={service.depositEnabled} disabled={serviceBusy} onChange={(v) => patchServiceFlag(service, 'depositEnabled', v)} label={`${service.name} deposits`} gold />
                        </div>
                        <div className="admin-service-toggle">
                          <span>
                            <strong>Withdrawals</strong>
                            <em>OFF = is service par withdrawal request block (service down ho to ye OFF karein).</em>
                          </span>
                          <Toggle checked={service.withdrawEnabled} disabled={serviceBusy} onChange={(v) => patchServiceFlag(service, 'withdrawEnabled', v)} label={`${service.name} withdrawals`} gold />
                        </div>
                      </div>
                    </div>
                    <div className="admin-service-actions">
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => openServiceEditor(service)}>
                        <Pencil size={12} /> Edit accounts
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" disabled={serviceBusy} onClick={() => removePaymentService(service)}>
                        <Trash2 size={12} /> Delete
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <Modal
            open={Boolean(serviceEditor)}
            onClose={serviceBusy ? () => {} : () => setServiceEditor(null)}
            title={serviceEditor?.mode === 'edit' ? 'Edit payment service' : 'Add payment service'}
            subtitle="Members ko yahi account details dikhengi. Sahi detail ke baghair deposit request block rehti hai."
            footer={
              <>
                <button type="button" className="btn btn-ghost" onClick={() => setServiceEditor(null)} disabled={serviceBusy}>Cancel</button>
                <button type="button" className="btn btn-gold" onClick={savePaymentService} disabled={serviceBusy}>
                  {serviceBusy ? <><Spinner /> Saving…</> : <><Check size={13} /> Save service</>}
                </button>
              </>
            }
          >
            {serviceEditor && (
              <div className="col gap-12">
                <div className="field">
                  <label className="field-label" htmlFor="svc-name">Service name</label>
                  <input
                    id="svc-name"
                    className="input"
                    value={serviceEditor.name}
                    maxLength={40}
                    onChange={(event) => patchServiceEditor('name', event.target.value)}
                    placeholder="e.g. JazzCash"
                    autoComplete="off"
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="svc-kind">Type</label>
                  <select
                    id="svc-kind"
                    className="input"
                    value={serviceEditor.kind}
                    onChange={(event) => patchServiceEditor('kind', event.target.value)}
                  >
                    <option value="mobile_wallet">Mobile wallet</option>
                    <option value="bank">Bank transfer</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="svc-title">Account title</label>
                  <input
                    id="svc-title"
                    className="input"
                    value={serviceEditor.accountTitle}
                    maxLength={80}
                    onChange={(event) => patchServiceEditor('accountTitle', event.target.value)}
                    placeholder="e.g. Earnify Payments"
                    autoComplete="off"
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="svc-number">Account number / IBAN</label>
                  <input
                    id="svc-number"
                    className="input"
                    value={serviceEditor.accountNumber}
                    maxLength={34}
                    onChange={(event) => patchServiceEditor('accountNumber', event.target.value)}
                    placeholder="0300xxxxxxx ya PK00XXXX..."
                    autoComplete="off"
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="svc-instructions">Instructions for members <span className="hint">optional</span></label>
                  <textarea
                    id="svc-instructions"
                    className="input"
                    rows={3}
                    value={serviceEditor.instructions}
                    maxLength={300}
                    onChange={(event) => patchServiceEditor('instructions', event.target.value)}
                    placeholder="Transfer ke baad TID submit karein…"
                  />
                </div>
                <div className="col gap-8">
                  <div className="row between">
                    <div>
                      <strong className="fs-11">Visible to members</strong>
                      <span className="fs-9 muted" style={{ display: 'block' }}>Off = wallet me list nahi hogi.</span>
                    </div>
                    <Toggle checked={serviceEditor.enabled} onChange={(v) => patchServiceEditor('enabled', v)} label="Service visible" gold />
                  </div>
                  <div className="row between">
                    <div>
                      <strong className="fs-11">Accepts deposits</strong>
                      <span className="fs-9 muted" style={{ display: 'block' }}>Members is service par deposit request bhej sakenge.</span>
                    </div>
                    <Toggle checked={serviceEditor.depositEnabled} onChange={(v) => patchServiceEditor('depositEnabled', v)} label="Accepts deposits" gold />
                  </div>
                  <div className="row between">
                    <div>
                      <strong className="fs-11">Accepts withdrawals</strong>
                      <span className="fs-9 muted" style={{ display: 'block' }}>Members is service par payout request kar sakenge.</span>
                    </div>
                    <Toggle checked={serviceEditor.withdrawEnabled} onChange={(v) => patchServiceEditor('withdrawEnabled', v)} label="Accepts withdrawals" gold />
                  </div>
                </div>
              </div>
            )}
          </Modal>
        </div>
      )}

      {active === 'prelaunch' && (
        <div className="admin-pane">
          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><Rocket size={14} /> Pre-launch reserved accounts</h3>
                <p className="sub">Coming Soon screen se reserve kiye gaye accounts — server par ID aur EFY address ke sath save hote hain.</p>
              </div>
              <div className="row gap-6 wrap">
                {prelaunch && <Badge tone="gold">{formatNumber(prelaunch.total)} reserved</Badge>}
                <button type="button" className="icon-btn" title="Refresh pre-launch accounts" onClick={() => loadPrelaunch()}>
                  <RefreshCw size={14} />
                </button>
              </div>
            </div>
            {prelaunchLoading && !prelaunch ? (
              <div className="col center" style={{ padding: 40 }}><Spinner /></div>
            ) : !prelaunch?.items?.length ? (
              <EmptyState icon={Rocket} title="No reserved accounts yet">
                Coming Soon page par account reserve hote hi yahan show honge.
              </EmptyState>
            ) : (
              <div className="table-wrap" style={{ border: 0 }}>
                <table className="data-table compact">
                  <thead>
                    <tr><th>Username</th><th>Contact</th><th>Account ID</th><th>EFY address</th><th>Saved</th></tr>
                  </thead>
                  <tbody>
                    {prelaunch.items.map((item) => (
                      <tr key={item.id}>
                        <td><strong className="fs-11">@{item.username}</strong></td>
                        <td className="fs-10">{item.contact}</td>
                        <td className="mono fs-9">{item.id}</td>
                        <td className="mono fs-9">{item.address}</td>
                        <td className="muted fs-10">{formatDateTime(item.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {active === 'team' && (
        <div className="admin-pane">
          <div className="admin-grid">
            {can('staff:manage') && (
              <div className="admin-card">
                <div className="admin-card-head">
                  <div>
                    <h3><Users size={14} /> Staff roles</h3>
                    <p className="sub">RBAC is enforced on every admin route, not just hidden in the UI.</p>
                  </div>
                  <div className="row gap-6">
                    <Badge tone="gold">{staff?.length ?? 0} staff</Badge>
                    <button
                      type="button"
                      className="btn btn-gold btn-sm"
                      onClick={() => setMemberEditor({ mode: 'create', role: 'AD_MANAGER_ADMIN' })}
                    >
                      <UserPlus size={13} /> Add staff
                    </button>
                  </div>
                </div>
                <div className="table-wrap" style={{ border: 0 }}>
                  <table className="data-table compact">
                    <thead>
                      <tr><th>Member</th><th>Role</th><th>Since</th><th /></tr>
                    </thead>
                    <tbody>
                      {staff?.map((member) => (
                        <tr key={member.id}>
                          <td>
                            <span className="row gap-7">
                              <Avatar name={member.displayName} color="#F43F5E" size="xs" />
                              <span>
                                <strong className="fs-11">{member.displayName}</strong>
                                <span className="fs-9 muted" style={{ display: 'block' }}>@{member.username}</span>
                              </span>
                            </span>
                          </td>
                          <td>
                            <select
                              className="select staff-role-select"
                              value={member.role}
                              onChange={(e) => changeRole(member, e.target.value)}
                            >
                              {[...(roles || []), { value: 'USER', label: 'Member (revoke)' }].map((role) => (
                                <option key={role.value} value={role.value}>{role.label}</option>
                              ))}
                            </select>
                          </td>
                          <td className="muted fs-10">{formatDateTime(member.createdAt)}</td>
                          <td>
                            <button
                              type="button"
                              className="icon-btn"
                              title="Remove staff access"
                              disabled={member.id === user.id}
                              onClick={() => changeRole(member, 'USER')}
                            >
                              <Ban size={13} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="admin-card-body" style={{ borderTop: '1px solid var(--line)' }}>
                  <div className="admin-bars">
                    {Object.entries(ROLE_MATRIX).map(([role, perms]) => (
                      <div key={role} style={{ padding: '3px 0' }}>
                        <span className="role-chip"><span className="dot" style={{ background: role === 'SUPER_ADMIN' ? 'var(--gold)' : 'var(--rose)' }} />{roleName([...(roles || []), { value: 'USER', label: 'Member' }], role)}</span>
                        <div className="row wrap gap-4" style={{ marginTop: 5 }}>
                          {perms.map((perm) => <span key={perm} className="badge badge-muted no-dot" style={{ height: 18, textTransform: 'none', letterSpacing: 0, fontWeight: 600 }}>{perm}</span>)}
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="field-note" style={{ marginTop: 10 }}>Super admins implicitly hold every permission. The last active super admin cannot be demoted.</p>
                </div>
              </div>
            )}

            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><Activity size={14} /> Audit log</h3>
                  <p className="sub">Append-only trail of every staff action.</p>
                </div>
                {can('audit:read') && (
                  <button type="button" className="icon-btn" title="Refresh audit" onClick={() => loadAudit(1)}><RefreshCw size={14} /></button>
                )}
              </div>
              <div className="admin-card-body">
                {can('audit:read') ? (
                  <>
                    <div className="audit-list">
                      {audit?.items.map((row) => {
                        const entry = row.after || row.before;
                        return (
                          <div className="audit-row" key={row.id}>
                            <span className="icon"><ShieldCheck size={12} /></span>
                            <div className="copy">
                              <strong>{row.action.replaceAll('.', ' · ')}</strong>
                              <span>
                                {row.admin ? `@${row.admin.username}` : 'system'} · {row.targetType || 'target'}
                                {row.targetId ? ` #${shortId(row.targetId)}` : ''} · {summarize(entry)}
                              </span>
                            </div>
                            <span className="time">{timeAgo(row.createdAt)}</span>
                          </div>
                        );
                      })}
                    </div>
                    {!audit?.items.length && <EmptyState icon={Activity} title="No audit entries yet">Actions you take will appear here.</EmptyState>}
                    {audit?.hasMore && (
                      <button type="button" className="btn btn-ghost btn-sm btn-block" style={{ marginTop: 12 }} disabled={auditLoading} onClick={() => loadAudit((audit?.page || 1) + 1, true)}>
                        {auditLoading ? <Spinner /> : null} Load more
                      </button>
                    )}
                    {audit && <p className="field-note" style={{ marginTop: 9 }}>{audit.items.length} of {audit.total} entries</p>}
                  </>
                ) : (
                  <EmptyState icon={ShieldAlert} title="Audit access restricted">Your role can manage staff but cannot read the audit log.</EmptyState>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {active === 'monitors' && (
        <div className="admin-pane">
          <div className="admin-kpis">
            <div className="admin-kpi">
              <div className="top"><span className="label">Open alerts</span><span className="icon"><ShieldAlert size={13} /></span></div>
              <div className="value">{alertSummary ? formatNumber(alertSummary.open) : '—'}</div>
              <div className="foot">{alertSummary ? `${formatNumber(alertSummary.total)} total · latest ${alertSummary.latest ? timeAgo(alertSummary.latest) : '—'}` : 'Loading…'}</div>
            </div>
            <div className="admin-kpi">
              <div className="top"><span className="label">Sentinel fleet</span><span className="icon"><Users size={13} /></span></div>
              <div className="value">{monitorState ? formatNumber(monitorState.totalAccounts) : '—'}</div>
              <div className="foot">3 dedicated monitoring roles</div>
            </div>
            <div className="admin-kpi">
              <div className="top"><span className="label">QA probe</span><span className="icon"><Activity size={13} /></span></div>
              <div className="value">{monitorState?.lastQa ? (monitorState.lastQa.ok ? 'Healthy' : 'Issues') : '—'}</div>
              <div className="foot">{monitorState?.lastQa?.at ? `Last run ${timeAgo(monitorState.lastQa.at)} · every 60s` : 'First probe pending…'}</div>
            </div>
            <div className="admin-kpi">
              <div className="top"><span className="label">Algorithm audit</span><span className="icon"><Gauge size={13} /></span></div>
              <div className="value">{monitorState?.lastAlgo ? (monitorState.lastAlgo.ok ? 'Clean' : `${monitorState.lastAlgo.anomalies?.length || 1} issue`) : '—'}</div>
              <div className="foot">{monitorState?.lastAlgo?.at ? `Last run ${timeAgo(monitorState.lastAlgo.at)} · every 5 min` : 'First audit pending…'}</div>
            </div>
          </div>

          <div className="admin-grid">
            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><Users size={14} /> Sentinel fleet</h3>
                  <p className="sub">Har account ka apna role — app errors, live 18+ security aur algorithm audit.</p>
                </div>
                <span className="badge badge-emerald no-dot">{formatNumber(monitorState?.totalAccounts || 0)} accounts</span>
              </div>
              <div className="admin-card-body">
                {(monitorState?.fleet || []).map((item) => (
                  <div className="audit-row" key={item.role}>
                    <span className="icon"><ShieldCheck size={12} /></span>
                    <div className="copy">
                      <strong>{item.label} · {formatNumber(item.accounts)} accounts</strong>
                      <span>{item.duty}</span>
                    </div>
                    <span className={cx('badge no-dot', item.active ? 'badge-emerald' : 'badge-amber')}>{item.active ? 'Active' : 'No accounts'}</span>
                  </div>
                ))}
                {!monitorState && <p className="fs-10 muted">Loading fleet…</p>}
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h3><Gauge size={14} /> Live monitors</h3>
                  <p className="sub">QA probe har 60 second, feed algorithm audit har 5 minute.</p>
                </div>
              </div>
              <div className="admin-card-body">
                <div className="mon-block">
                  <div className="mon-block-head">
                    <strong>App QA probe</strong>
                    {monitorState?.lastQa && (
                      <span className={cx('badge no-dot', monitorState.lastQa.ok ? 'badge-emerald' : 'badge-red')}>
                        {monitorState.lastQa.ok ? 'All checks pass' : 'Failure detected'}
                      </span>
                    )}
                  </div>
                  {monitorState?.lastQa?.agent && <p className="fs-9 muted">Run by @{monitorState.lastQa.agent.username}</p>}
                  <div className="mon-checks">
                    {(monitorState?.lastQa?.checks || []).map((check) => (
                      <span key={check.name} className={cx('mon-check', check.ok ? 'ok' : 'bad')} title={check.issue || 'ok'}>
                        {check.name} · {check.ok ? `${check.ms}ms` : check.issue || `HTTP ${check.status}`}
                      </span>
                    ))}
                    {!monitorState?.lastQa && <span className="fs-9 muted">Pehla probe pending hai.</span>}
                  </div>
                </div>
                <div className="mon-block">
                  <div className="mon-block-head">
                    <strong>Algorithm audit</strong>
                    {monitorState?.lastAlgo && (
                      <span className={cx('badge no-dot', monitorState.lastAlgo.ok ? 'badge-emerald' : 'badge-amber')}>
                        {monitorState.lastAlgo.ok ? 'Feed clean' : `${monitorState.lastAlgo.anomalies?.length || 1} issue(s)`}
                      </span>
                    )}
                  </div>
                  {monitorState?.lastAlgo?.agent && <p className="fs-9 muted">Run by @{monitorState.lastAlgo.agent.username}</p>}
                  {monitorState?.lastAlgo?.foryou && (
                    <p className="fs-9 muted" style={{ marginTop: 4 }}>
                      For You: {monitorState.lastAlgo.foryou.count} items · {monitorState.lastAlgo.foryou.uniqueAuthors} authors · dup {monitorState.lastAlgo.foryou.duplicateCount} · max run {monitorState.lastAlgo.foryou.maxAuthorRun} · ads {monitorState.lastAlgo.foryou.adCount}
                      {' '}· {monitorState.lastAlgo.latencyMs}ms
                    </p>
                  )}
                  {(monitorState?.lastAlgo?.anomalies || []).map((text, index) => (
                    <p key={index} className="fs-9 mon-anomaly">{text}</p>
                  ))}
                  {!monitorState?.lastAlgo && <p className="fs-9 muted" style={{ marginTop: 4 }}>Pehla audit pending hai.</p>}
                </div>
              </div>
            </div>
          </div>

          <div className="admin-card">
            <div className="admin-card-head">
              <div>
                <h3><ShieldAlert size={14} /> Alert feed</h3>
                <p className="sub">Live 18+ reports turant yahan aate hain; server errors, app glitches aur algorithm issues bhi.</p>
              </div>
              <div className="row gap-6 alert-tools">
                <div className="send-recipient-tabs" style={{ marginBottom: 0 }}>
                  {[['open', 'Open'], ['acknowledged', 'Ack'], ['resolved', 'Resolved'], ['all', 'All']].map(([key, label]) => (
                    <button key={key} type="button" className={alertFilter === key ? 'active' : ''} onClick={() => setAlertFilter(key)}>
                      {label}
                    </button>
                  ))}
                </div>
                <button type="button" className="icon-btn" title="Refresh alerts" onClick={() => loadAlerts(alertFilter)}>
                  <RefreshCw size={14} />
                </button>
              </div>
            </div>
            <div className="admin-card-body">
              <div className="alert-list">
                {(alerts || []).map((alert) => {
                  const CatIcon = alert.category === 'live_security' ? ShieldAlert
                    : alert.category === 'algorithm' ? GitBranch
                      : alert.category === 'error' ? Ban : Activity;
                  return (
                    <div className={cx('alert-row', `sev-${alert.severity}`)} key={alert.id}>
                      <span className="icon"><CatIcon size={13} /></span>
                      <div className="copy">
                        <div className="alert-head">
                          <strong>{alert.title}</strong>
                          <span className={cx('badge no-dot', alert.category === 'live_security' || alert.category === 'error' ? 'badge-red' : alert.category === 'algorithm' ? 'badge-violet' : 'badge-amber')}>
                            {ALERT_CATEGORY_LABELS[alert.category] || alert.category}
                          </span>
                          <span className={cx('badge no-dot', alert.severity === 'critical' ? 'badge-red' : alert.severity === 'warning' ? 'badge-amber' : 'badge-muted')}>
                            {alert.severity}
                          </span>
                          <span className={cx('badge no-dot', alert.status === 'open' ? 'badge-amber' : alert.status === 'resolved' ? 'badge-emerald' : 'badge-muted')}>
                            {alert.status}
                          </span>
                        </div>
                        {alert.detail && alertDetailText(alert.detail) && !alert.title.includes(alertDetailText(alert.detail)) && (
                          <span>{truncate(alertDetailText(alert.detail), 200)}</span>
                        )}
                        <span className="alert-meta">
                          {timeAgo(alert.createdAt)}
                          {alert.reporter ? ` · @${alert.reporter.username}` : ''}
                          {alert.sourceRole ? ` · role ${alert.sourceRole}` : ''}
                          {alert.referenceType === 'live' && alert.referenceId ? ` · live ${shortId(alert.referenceId)}` : ''}
                        </span>
                      </div>
                      <div className="alert-actions">
                        {alert.status === 'open' && (
                          <button type="button" className="btn btn-ghost btn-sm" disabled={alertBusy === alert.id} onClick={() => setAlertStatus(alert, 'acknowledged')}>
                            Ack
                          </button>
                        )}
                        {alert.status !== 'resolved' ? (
                          <button type="button" className="btn btn-ghost btn-sm" disabled={alertBusy === alert.id} onClick={() => setAlertStatus(alert, 'resolved')}>
                            <Check size={12} /> Resolve
                          </button>
                        ) : (
                          <button type="button" className="btn btn-ghost btn-sm" disabled={alertBusy === alert.id} onClick={() => setAlertStatus(alert, 'open')}>
                            Reopen
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {alerts && !alerts.length && (
                <EmptyState icon={ShieldCheck} title="No alerts here">Is filter me koi alert nahi — sab kuch theek chal raha hai.</EmptyState>
              )}
              {!alerts && <p className="fs-10 muted">Loading alerts…</p>}
            </div>
          </div>
        </div>
      )}

      <AdEditor
        open={Boolean(adEditor)}
        mode={adEditor?.mode}
        ad={adEditor?.ad}
        timerSeconds={Number(settings?.adTimerSeconds) || 15}
        onClose={() => setAdEditor(null)}
        onSaved={() => { setAdEditor(null); loadAds(); }}
        toast={toast}
        rates={fxSaved}
      />

      <AdPreviewModal
        ad={adPreview}
        timerSeconds={Number(settings?.adTimerSeconds) || 15}
        onClose={() => setAdPreview(null)}
        rates={fxSaved}
      />

      <Modal
        open={Boolean(safetyAction)}
        onClose={closeSafety}
        title={!safetyAction ? 'Member action' : safetyAction.mode === 'warn'
          ? `Warn @${safetyAction.member.username}`
          : safetyAction.mode === 'suspend'
            ? `Suspend @${safetyAction.member.username}`
            : safetyAction.mode === 'restore'
              ? `Restore @${safetyAction.member.username}`
              : `Delete @${safetyAction.member.username}?`}
        subtitle={!safetyAction ? ''
          : safetyAction.mode === 'warn'
            ? 'The warning shows as a banner in their app and is counted on their member record.'
            : safetyAction.mode === 'suspend'
              ? `Access is blocked until the suspension ends. Limit is ${safetyLimitDays} day${safetyLimitDays === 1 ? '' : 's'}.`
              : safetyAction.mode === 'restore'
                ? 'Their account becomes active again immediately.'
                : 'This permanently deletes the account with its posts, wallet, messages and flags. This cannot be undone.'}
        footer={safetyAction && (
          <>
            <button type="button" className="btn btn-ghost" onClick={closeSafety} disabled={safetyBusy}>Cancel</button>
            <button
              type="button"
              className={safetyAction.mode === 'suspend' || safetyAction.mode === 'delete' ? 'btn btn-danger' : 'btn btn-primary'}
              onClick={submitSafety}
              disabled={safetyBusy || (safetyAction.mode === 'warn' && safetyDraft.message.trim().length < 3)}
            >
              {safetyBusy ? <><Spinner /> Working…</> : safetyAction.mode === 'warn'
                ? <><ShieldAlert size={14} /> Send warning</>
                : safetyAction.mode === 'suspend'
                  ? <><Lock size={14} /> Suspend account</>
                  : safetyAction.mode === 'restore'
                    ? <><Unlock size={14} /> Restore access</>
                    : <><Trash2 size={14} /> Delete account</>}
            </button>
          </>
        )}
      >
        {safetyAction?.mode === 'warn' && (
          <div className="form-stack">
            <div className="field">
              <label>Warning message</label>
              <textarea
                className="input"
                rows={3}
                maxLength={300}
                value={safetyDraft.message}
                onChange={(e) => setSafetyDraft((current) => ({ ...current, message: e.target.value }))}
                placeholder="Explain the issue and what must change to avoid suspension."
                style={{ resize: 'vertical' }}
              />
            </div>
            <div className="row gap-6 wrap">
              {[
                'Adult content is not allowed on Earnify.',
                'Uploads must follow the community guidelines.',
                'Repeated violations will suspend your account.',
              ].map((snippet) => (
                <button
                  key={snippet}
                  type="button"
                  className="chip"
                  onClick={() => setSafetyDraft((current) => ({ ...current, message: snippet }))}
                >
                  {snippet}
                </button>
              ))}
            </div>
            {safetyAction.member.warnings > 0 && (
              <p className="fs-9 muted">This member already has {safetyAction.member.warnings} warning{safetyAction.member.warnings === 1 ? '' : 's'}.</p>
            )}
          </div>
        )}
        {safetyAction?.mode === 'suspend' && (
          <div className="form-stack">
            <div className="field">
              <label>Suspension length <span className="hint">days · max {safetyLimitDays}</span></label>
              <input
                type="number"
                min="1"
                max={safetyLimitDays}
                className="input mono"
                value={safetyDraft.days}
                onChange={(e) => setSafetyDraft((current) => ({ ...current, days: e.target.value }))}
              />
            </div>
            <div className="field">
              <label>Reason <span className="hint">optional, shown at sign-in</span></label>
              <input
                className="input"
                maxLength={200}
                value={safetyDraft.reason}
                onChange={(e) => setSafetyDraft((current) => ({ ...current, reason: e.target.value }))}
                placeholder="e.g. Repeated 18+ upload attempts"
              />
            </div>
            {safetyAction.member.suspensions > 0 && (
              <p className="fs-9 muted">Suspension history: {safetyAction.member.suspensions} previous suspension{safetyAction.member.suspensions === 1 ? '' : 's'}.</p>
            )}
          </div>
        )}
        {safetyAction?.mode === 'restore' && (
          <p className="fs-11 muted" style={{ lineHeight: 1.7 }}>
            @{safetyAction.member.username} will be able to sign in and use the app again. Any remaining suspension timer is cleared.
          </p>
        )}
        {safetyAction?.mode === 'delete' && (
          <div className="notice notice-danger">
            <Trash2 size={14} />
            <span>
              Deleting <strong>@{safetyAction.member.username}</strong> removes the account, its posts, wallet balance, messages and moderation flags. At least one active super admin always stays protected.
            </span>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(creatorReview)}
        onClose={reviewBusy ? () => {} : () => setCreatorReview(null)}
        title={creatorReview
          ? `${creatorReview.action === 'approve' ? 'Approve' : 'Reject'} @${creatorReview.application.user.username}`
          : 'Review request'}
        subtitle={creatorReview
          ? creatorReview.action === 'approve'
            ? 'This unlocks the verified tick and monetization on every reel they publish.'
            : 'The creator can fix the issues and apply again.'
          : ''}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setCreatorReview(null)} disabled={reviewBusy}>Cancel</button>
            <button
              type="button"
              className={creatorReview?.action === 'approve' ? 'btn btn-gold' : 'btn btn-danger'}
              onClick={submitCreatorReview}
              disabled={reviewBusy}
            >
              {reviewBusy ? <><Spinner /> Saving…</> : creatorReview?.action === 'approve' ? <><Check size={14} /> Approve creator</> : <><Ban size={14} /> Reject request</>}
            </button>
          </>
        }
      >
        {creatorReview && (
          <div className="form-stack">
            <div className="admin-card-body" style={{ background: 'var(--bg-soft)', borderRadius: 12, lineHeight: 1.7 }}>
              <p className="fs-10"><strong>{creatorReview.application.fullName}</strong> · {creatorReview.application.category}</p>
              <p className="fs-10 muted">{creatorReview.application.pitch}</p>
              {creatorReview.application.audience && <p className="fs-9 muted">Audience: {creatorReview.application.audience}</p>}
              {creatorReview.application.socialLink && (
                <a className="fs-9 rose-text" href={creatorReview.application.socialLink} target="_blank" rel="noreferrer">
                  {creatorReview.application.socialLink}
                </a>
              )}
            </div>
            <div className="field">
              <label>Review note <span className="hint">optional, shown to the creator</span></label>
              <textarea
                className="input"
                rows={3}
                maxLength={300}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder={creatorReview.action === 'approve' ? 'Welcome to the verified creator program.' : 'Explain what is missing so they can reapply.'}
                style={{ resize: 'vertical' }}
              />
            </div>
          </div>
        )}
      </Modal>

      <MemberEditor
        open={Boolean(memberEditor)}
        mode={memberEditor?.mode}
        member={memberEditor?.member}
        roles={members?.roles?.length ? members.roles : ALL_ROLE_OPTIONS}
        presetRole={memberEditor?.role}
        onClose={() => setMemberEditor(null)}
        onSaved={() => {
          setMemberEditor(null);
          setMemberSearch('');
          loadMembers('');
          if (can('staff:manage')) loadTeam();
        }}
        toast={toast}
      />

      <MemberDetailModal
        open={Boolean(memberDetailId)}
        memberId={memberDetailId}
        onClose={() => setMemberDetailId(null)}
        onChanged={() => loadMembers(memberSearch.trim())}
        onEditMember={(member) => {
          setMemberDetailId(null);
          setMemberEditor({ mode: 'edit', member });
        }}
        onSafety={(mode, member) => {
          setMemberDetailId(null);
          openSafety(mode, member);
        }}
        toast={toast}
        canManage={can('member:manage')}
        canWithdraw={can('settings:withdrawal')}
        currentUserId={user.id}
        rates={fxSaved}
      />
    </div>
  );
}

function OverviewPane({ overview, settings, loading, can, onTab, rates = null }) {
  if (!overview) {
    return (
      <div className="admin-pane">
        <div className="admin-kpis">{[0, 1, 2, 3].map((i) => <Skeleton key={i} style={{ height: 92, borderRadius: 13 }} />)}</div>
        <Skeleton style={{ height: 260, borderRadius: 14 }} />
      </div>
    );
  }
  const fx = rates || settings;
  const k = overview.kpis;
  const cards = [
    { label: 'Members', value: formatNumber(k.users), icon: Users, foot: `${formatNumber(k.posts)} published posts` },
    { label: 'Active ads', value: formatNumber(k.activeAds), icon: Megaphone, foot: `${formatNumber(k.adViews)} views · ${k.ctr}% CTR` },
    { label: 'Rewards today', value: `${formatEfy(k.efyDistributedToday)} EFY`, icon: CoinMark, foot: `${formatNumber(k.adsCompletedToday)} ad completions · ${fiatText(k.efyDistributedToday, fx)}` },
    { label: 'Platform revenue', value: `${formatEfy(k.platformRevenueToday)} EFY`, icon: Banknote, foot: `Fees collected today · ${fiatText(k.platformRevenueToday, fx)}` },
    { label: 'Ad spend', value: `${formatEfy(k.adSpend)} EFY`, icon: Target, foot: `${formatNumber(k.adClicks)} tracked clicks · ${fiatText(k.adSpend, fx)}` },
    { label: 'Withdrawals', value: formatNumber(k.pendingWithdrawals), icon: Wallet, foot: `${formatEfy(k.pendingWithdrawalTotal)} EFY pending · ${fiatText(k.pendingWithdrawalTotal, fx)}` },
    { label: 'Ad views', value: formatNumber(k.adViews), icon: Eye, foot: `${formatNumber(k.adClicks)} clicks all-time` },
    { label: 'Total rewards', value: `${formatEfy(k.rewardsToday)} EFY`, icon: Activity, foot: `Credited from quota ledger · ${fiatText(k.rewardsToday, fx)}` },
  ];
  return (
    <div className="admin-pane">
      <div className="admin-kpis">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div className="admin-kpi" key={card.label}>
              <div className="top">
                <span className="label">{card.label}</span>
                <span className="icon"><Icon size={13} /></span>
              </div>
              <div className="value">{card.value}</div>
              <div className="foot">{card.foot}</div>
            </div>
          );
        })}
      </div>

      <div className="admin-grid">
        <div className="admin-card">
          <div className="admin-card-head">
            <div>
              <h3><LineChart size={14} /> Top performing ads</h3>
              <p className="sub">Ranked by views, live from the delivery ledger.</p>
            </div>
            {can('ads:manage') && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onTab('ads')}>Ad manager</button>}
          </div>
          <div className="table-wrap" style={{ border: 0 }}>
            <table className="data-table compact">
              <thead><tr><th>Campaign</th><th>Views</th><th>Clicks</th><th>Spend</th></tr></thead>
              <tbody>
                {overview.topAds.map((ad) => (
                  <tr key={ad.id}>
                    <td><strong className="fs-11">{ad.title}</strong><span className="fs-9 muted" style={{ display: 'block' }}>{ad.advertiser}</span></td>
                    <td className="mono">{formatNumber(ad.views)}</td>
                    <td className="mono">{formatNumber(ad.clicks)}</td>
                    <td className="mono gold-text">{formatEfy(ad.spend)} / {formatEfy(ad.rewardEfy)}<Fiat efy={ad.spend} rates={fx} block /><Fiat efy={ad.rewardEfy} rates={fx} block /></td>
                  </tr>
                ))}
                {!overview.topAds.length && <tr><td colSpan={4}><EmptyState icon={Megaphone} title="No active ads">Create a campaign to populate delivery metrics.</EmptyState></td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="admin-card">
          <div className="admin-card-head">
            <div>
              <h3><Gauge size={14} /> Engine at a glance</h3>
              <p className="sub">Live platform switches.</p>
            </div>
          </div>
          <div className="admin-card-body">
            <div className="admin-bars">
              <div className="admin-bar-row"><span className="name">Phase 1</span><span className="track"><span style={{ width: settings?.phase1Enabled ? '100%' : '0%' }} /></span><span className="val">{settings?.phase1Enabled ? 'ON' : 'OFF'}</span></div>
              <div className="admin-bar-row"><span className="name">Phase 2</span><span className="track"><span style={{ width: settings?.phase2Enabled ? '100%' : '0%' }} /></span><span className="val">{settings?.phase2Enabled ? 'ON' : 'OFF'}</span></div>
              <div className="admin-bar-row"><span className="name">Continuous</span><span className="track"><span style={{ width: settings?.continuousAdsEnabled ? '100%' : '0%' }} /></span><span className="val">{settings?.continuousAdsEnabled ? 'ON' : 'OFF'}</span></div>
              <div className="admin-bar-row"><span className="name">Withdrawals</span><span className="track"><span style={{ width: settings?.withdrawalEnabled ? '100%' : '0%' }} /></span><span className="val">{settings?.withdrawalEnabled ? 'ON' : 'OFF'}</span></div>
            </div>
            <div className="quote-box" style={{ marginTop: 14 }}>
              <div className="quote-row"><span>Reward fee split</span><strong>{settings ? Number(settings.platformFeePercent).toFixed(2) : '—'}%</strong></div>
              <div className="quote-row"><span>Ad cadence / quota</span><strong>{settings ? `${settings.adInterval} reel${settings.adInterval === 1 ? '' : 's'} · ${settings.dailyPhase2Quota}/day` : '—'}</strong></div>
              <div className="quote-row"><span>Adult blocker</span><strong>{settings?.adultBlockerEnabled ? 'ON' : 'OFF'}</strong></div>
            </div>
            {can('settings:phase') && <button type="button" className="btn btn-ghost btn-sm btn-block" style={{ marginTop: 12 }} onClick={() => onTab('controls')}><SlidersHorizontal size={13} /> Adjust controls</button>}
          </div>
        </div>
      </div>

      <div className="admin-grid">
        <div className="admin-card">
          <div className="admin-card-head">
            <div>
              <h3><Activity size={14} /> Recent staff activity</h3>
              <p className="sub">Latest six audit entries.</p>
            </div>
            {(can('staff:manage') || can('audit:read')) && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onTab('team')}>Full audit</button>}
          </div>
          <div className="admin-card-body">
            <div className="audit-list">
              {overview.recentAudit.map((row) => (
                <div className="audit-row" key={row.id}>
                  <span className="icon"><ShieldCheck size={12} /></span>
                  <div className="copy">
                    <strong>{row.action.replaceAll('.', ' · ')}</strong>
                    <span>{row.admin ? `@${row.admin.username}` : 'system'} · {row.targetType || 'target'}{row.targetId ? ` #${shortId(row.targetId)}` : ''}</span>
                  </div>
                  <span className="time">{timeAgo(row.createdAt)}</span>
                </div>
              ))}
              {!overview.recentAudit.length && <p className="fs-10 muted">No staff activity recorded yet.</p>}
            </div>
          </div>
        </div>

        <div className="admin-card">
          <div className="admin-card-head"><div><h3><MousePointerClick size={14} /> Operational notes</h3><p className="sub">Guardrails built into the server.</p></div></div>
          <div className="admin-card-body">
            <div className="risk-list">
              <div className="risk-row">
                <span className="icon"><BadgeCheck size={13} /></span>
                <div className="copy"><strong>Atomic EFY ledger</strong><span>Balances use NUMERIC(20,8) and row locks — no floating point.</span></div>
              </div>
              <div className="risk-row">
                <span className="icon"><ShieldCheck size={13} /></span>
                <div className="copy"><strong>OTP gate required</strong><span>Gmail OTP gates wallet and withdrawals; mobile stays optional until SMS billing is enabled.</span></div>
              </div>
              <div className="risk-row">
                <span className="icon"><Activity size={13} /></span>
                <div className="copy"><strong>Audit everything</strong><span>Settings, ads, moderation and roles all log before/after.</span></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ControlsSkeleton() {
  return (
    <div className="admin-pane">
      <div className="phase-grid">
        <Skeleton style={{ height: 150, borderRadius: 13 }} />
        <Skeleton style={{ height: 150, borderRadius: 13 }} />
      </div>
      <Skeleton style={{ height: 300, borderRadius: 14 }} />
    </div>
  );
}

function timerLabel(value) {
  const total = Math.max(0, Number(value) || 0);
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return secs ? `${mins}m ${secs}s` : `${mins}m`;
}

function TimerFields({ value, onChange, disabled }) {
  const total = Math.max(0, Number(value) || 0);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  const update = (m, sc) => {
    const mm = Math.max(0, Math.min(3, Number(m) || 0));
    const ss = Math.max(0, Math.min(59, Number(sc) || 0));
    onChange(Math.max(0, Math.min(180, mm * 60 + ss)));
  };
  return (
    <div className="row gap-8" style={{ alignItems: 'flex-end' }}>
      <div style={{ flex: 1 }}>
        <span className="hint" style={{ display: 'block', marginBottom: 3 }}>Minutes</span>
        <input
          type="number"
          min="0"
          max="3"
          className="input mono"
          value={mins}
          disabled={disabled}
          onChange={(e) => update(e.target.value, secs)}
          aria-label="Timer minutes"
        />
      </div>
      <div style={{ flex: 1 }}>
        <span className="hint" style={{ display: 'block', marginBottom: 3 }}>Seconds</span>
        <input
          type="number"
          min="0"
          max="59"
          className="input mono"
          value={secs}
          disabled={disabled}
          onChange={(e) => update(mins, e.target.value)}
          aria-label="Timer seconds"
        />
      </div>
    </div>
  );
}

const AD_SLOT_OPTIONS = [
  { key: 'feed', label: 'Home & Profile feed', hint: 'Display card between posts' },
  { key: 'reels', label: 'Reels timer ads', hint: 'Cadence timer ad slides in Reels' },
  { key: 'watch', label: 'Watch & Earn + Streak reward', hint: 'Explicit timer ad and streak claim ad' },
  { key: 'boost', label: 'Boost ad', hint: 'Boost a post by watching this ad' },
];

function slotsFromPlacementClient(placement) {
  const value = ['feed', 'watch', 'both'].includes(placement) ? placement : 'watch';
  return { feed: value !== 'watch', reels: value !== 'feed', watch: value !== 'feed', boost: value !== 'feed' };
}

function slotLabel(ad) {
  const slots = ad?.slots || slotsFromPlacementClient(ad?.placement);
  const parts = [];
  if (slots.feed) parts.push('feed');
  if (slots.reels) parts.push('reels');
  if (slots.watch) parts.push('watch');
  if (slots.boost) parts.push('boost');
  return parts.join(' + ') || 'watch';
}

function AdPreviewModal({ ad, timerSeconds = 15, onClose, rates = null }) {
  if (!ad) return null;
  const slots = ad.slots || slotsFromPlacementClient(ad.placement);
  const timer = Number(timerSeconds) || 15;
  const reward = Number(ad.rewardEfy || 0).toFixed(2);
  return (
    <Modal
      open={Boolean(ad)}
      onClose={onClose}
      title={`Preview — ${ad.title}`}
      subtitle={`${ad.advertiser} · ${ad.network === 'admob' ? 'AdMob network ad' : 'local ad'} · ${ad.status}`}
      size="lg"
      footer={<button type="button" className="btn btn-ghost" onClick={onClose}>Close preview</button>}
    >
      <div className="ad-preview-grid">
        <div className="ad-preview-phone">
          {ad.network === 'admob' ? (
            <div className="col center gap-8" style={{ padding: 24, textAlign: 'center', minHeight: 240 }}>
              <Smartphone size={30} />
              <strong>AdMob rewarded video</strong>
              <p className="field-note">Ye video Google AdMob serve karta hai — sirf Earnify Android app ke andar dikhta hai.</p>
            </div>
          ) : (
            <video key={ad.videoUrl} src={ad.videoUrl} poster={ad.thumbnailUrl || undefined} controls autoPlay muted loop playsInline />
          )}
          <span className="ad-preview-timer"><Clock size={11} /> {timer}s</span>
          <div className="ad-preview-copy">
            <span>{ad.network === 'admob' ? 'AdMob' : 'Sponsored'} · {ad.advertiser}</span>
            <strong>{ad.title}</strong>
          </div>
        </div>
        <div className="ad-preview-side">
          <div className="ad-preview-block">
            <h4>Where it shows</h4>
            <div className="ad-preview-chips">
              {AD_SLOT_OPTIONS.filter((opt) => slots[opt.key]).map((opt) => (
                <span key={opt.key} className="badge badge-gold no-dot">{opt.label}</span>
              ))}
            </div>
          </div>
          <div className="ad-preview-block ad-preview-meta">
            <div><span>Timer</span><strong>{timer}s (global)</strong></div>
            <div><span>Reward</span><strong>{reward} EFY<Fiat efy={ad.rewardEfy} rates={rates} block /></strong></div>
            <div><span>Daily / user</span><strong>{ad.dailyQuotaPerUser}</strong></div>
            <div><span>Phase</span><strong>P{ad.phase}</strong></div>
          </div>
          {slots.feed && (
            <div className="ad-preview-block">
              <h4>Feed card preview</h4>
              <div className="ad-preview-feed">
                <div
                  className="da-visual"
                  style={{
                    backgroundImage: `url(${ad.thumbnailUrl || `https://picsum.photos/seed/ad-${ad.id}/1200/500`})`,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                  }}
                />
                <div className="da-body">
                  <strong>{ad.title}</strong>
                  {ad.description && <p>{ad.description}</p>}
                </div>
              </div>
            </div>
          )}
          <div className="ad-preview-block">
            <h4>Creative</h4>
            <a className="btn btn-ghost btn-sm" href={ad.videoUrl} target="_blank" rel="noreferrer">Open video file</a>
            {ad.ctaUrl && <a className="btn btn-ghost btn-sm" style={{ marginLeft: 8 }} href={ad.ctaUrl} target="_blank" rel="noreferrer">CTA link</a>}
          </div>
          <p className="field-note">Ye preview app ka local ad video aur feed card dikhata hai. Real timer aur reward app me user ke liye lagu hote hain.</p>
        </div>
      </div>
    </Modal>
  );
}

function AdEditor({ open, mode, ad, timerSeconds = 15, onClose, onSaved, toast, rates = null }) {
  const editing = mode === 'edit';
  const [form, setForm] = useState({});
  const [source, setSource] = useState('file');
  const [videoFile, setVideoFile] = useState(null);
  const [thumbFile, setThumbFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setSaving(false);
    setVideoFile(null);
    setThumbFile(null);
    setSource(ad?.videoUrl ? 'url' : 'file');
    setForm(ad ? {
      advertiser: ad.advertiser,
      title: ad.title,
      description: ad.description || '',
      phase: String(ad.phase),
      slots: ad.slots || slotsFromPlacementClient(ad.placement),
      rewardEfy: String(ad.rewardEfy),
      platformFeePercent: ad.platformFeePercent == null ? '' : String(ad.platformFeePercent),
      dailyQuotaPerUser: String(ad.dailyQuotaPerUser),
      budgetCap: String(ad.budgetCap),
      ctaUrl: ad.ctaUrl || '',
      status: ad.status,
      videoUrl: ad.videoUrl || '',
    } : {
      advertiser: '',
      title: '',
      description: '',
      phase: '2',
      slots: { feed: true, reels: true, watch: true, boost: false },
      rewardEfy: '0.05',
      platformFeePercent: '',
      dailyQuotaPerUser: '20',
      budgetCap: '100',
      ctaUrl: '',
      status: 'active',
      videoUrl: '',
    });
  }, [open, ad]);

  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (!form.advertiser || !form.title) {
      setError('Advertiser and title are required.');
      return;
    }
    if (!editing) {
      if (source === 'file' && !videoFile) {
        setError('Upload an ad video (MP4/WebM) to launch this campaign.');
        return;
      }
      if (source === 'url' && !/^https?:\/\//.test(form.videoUrl || '')) {
        setError('Video URL must start with http:// or https://.');
        return;
      }
    }
    if (form.ctaUrl && !/^https?:\/\//.test(form.ctaUrl)) {
      setError('CTA must be a full https URL (or leave it empty).');
      return;
    }
    if (!form.slots || !Object.values(form.slots).some(Boolean)) {
      setError('Choose at least one place to show this ad.');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const payload = {
          advertiser: form.advertiser,
          title: form.title,
          description: form.description,
          phase: Number(form.phase),
          slots: form.slots,
          rewardEfy: form.rewardEfy,
          platformFeePercent: form.platformFeePercent === '' ? null : form.platformFeePercent,
          dailyQuotaPerUser: Number(form.dailyQuotaPerUser),
          budgetCap: form.budgetCap,
          ctaUrl: form.ctaUrl || null,
          status: form.status,
        };
        if (form.videoUrl && form.videoUrl !== ad.videoUrl) payload.videoUrl = form.videoUrl;
        await api.patch(`/admin/ads/${ad.id}`, payload);
        toast('Campaign updated.', 'success');
      } else {
        const data = new FormData();
        data.append('advertiser', form.advertiser);
        data.append('title', form.title);
        data.append('description', form.description || '');
        data.append('phase', form.phase);
        data.append('slots', JSON.stringify(form.slots));
        data.append('rewardEfy', form.rewardEfy);
        if (form.platformFeePercent !== '') data.append('platformFeePercent', form.platformFeePercent);
        data.append('dailyQuotaPerUser', form.dailyQuotaPerUser);
        data.append('budgetCap', form.budgetCap);
        if (form.ctaUrl) data.append('ctaUrl', form.ctaUrl);
        data.append('status', form.status);
        if (source === 'file') data.append('video', videoFile);
        else data.append('videoUrl', form.videoUrl);
        if (thumbFile) data.append('thumbnail', thumbFile);
        await api.upload('/admin/ads', data);
        toast('Campaign created and uploaded.', 'success');
      }
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={editing ? 'Edit campaign' : 'Create rewarded campaign'}
      subtitle={editing ? ad?.title : 'Ads are served through the two-phase engine and paid atomically.'}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" form="ad-editor" className="btn btn-gold" disabled={saving}>
            {saving ? <><Spinner /> Saving…</> : <><Check size={14} /> {editing ? 'Save changes' : 'Launch campaign'}</>}
          </button>
        </>
      }
    >
      <form id="ad-editor" className="form-stack" onSubmit={submit}>
        {error && <div className="auth-error"><ShieldAlert size={14} /> {error}</div>}
        <div className="form-grid">
          <div className="field"><label>Advertiser</label><input className="input" value={form.advertiser || ''} onChange={(e) => set('advertiser', e.target.value)} placeholder="Nova Labs" maxLength={80} /></div>
          <div className="field"><label>Campaign title</label><input className="input" value={form.title || ''} onChange={(e) => set('title', e.target.value)} placeholder="Nova app install" maxLength={120} /></div>
        </div>
        <div className="field"><label>Description <span className="hint">optional</span></label><textarea className="textarea" rows={2} value={form.description || ''} onChange={(e) => set('description', e.target.value)} maxLength={300} placeholder="Short internal description for this campaign." /></div>
        <div className="form-grid">
          <div className="field">
            <label>Phase</label>
            <select className="select" value={form.phase || '1'} onChange={(e) => set('phase', e.target.value)}>
              <option value="1">Phase 1 — explicit Watch & Earn</option>
              <option value="2">Phase 2 — cadence / continuous</option>
            </select>
          </div>
          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <label>Where to show this ad <span className="hint">choose one or more</span></label>
            <div className="ad-slot-options">
              {AD_SLOT_OPTIONS.map((opt) => (
                <label key={opt.key} className={cx('ad-slot-option', form.slots?.[opt.key] && 'on')}>
                  <input
                    type="checkbox"
                    checked={Boolean(form.slots?.[opt.key])}
                    onChange={(e) => set('slots', { ...(form.slots || {}), [opt.key]: e.target.checked })}
                  />
                  <span>
                    <strong>{opt.label}</strong>
                    <small>{opt.hint}</small>
                  </span>
                </label>
              ))}
            </div>
          </div>
          <div className="field">
            <label>Reward (EFY)</label>
            <input className="input mono" inputMode="decimal" value={form.rewardEfy || ''} onChange={(e) => set('rewardEfy', e.target.value)} />
            <span className="fs-9 muted" style={{ display: 'block', marginTop: 4 }}>{fiatText(form.rewardEfy || 0, rates)}</span>
          </div>
          <div className="field"><label>Platform fee override %</label><input className="input mono" inputMode="decimal" placeholder="Use platform default" value={form.platformFeePercent ?? ''} onChange={(e) => set('platformFeePercent', e.target.value)} /></div>
          <div className="field"><label>Daily quota per user</label><input className="input mono" type="number" min="1" max="100" value={form.dailyQuotaPerUser || ''} onChange={(e) => set('dailyQuotaPerUser', e.target.value)} /></div>
          <div className="field">
            <label>Ad timer</label>
            <div className="input mono" style={{ display: 'flex', alignItems: 'center', opacity: 0.85 }}>{timerSeconds}s · global</div>
          </div>
          <div className="field">
            <label>Budget cap (EFY)</label>
            <input className="input mono" inputMode="decimal" value={form.budgetCap || ''} onChange={(e) => set('budgetCap', e.target.value)} />
            <span className="fs-9 muted" style={{ display: 'block', marginTop: 4 }}>{fiatText(form.budgetCap || 0, rates)}</span>
          </div>
          <div className="field">
            <label>Status</label>
            <select className="select" value={form.status || 'active'} onChange={(e) => set('status', e.target.value)}>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
              <option value="draft">Draft</option>
              <option value="stopped">Stopped</option>
            </select>
          </div>
        </div>
        <div className="field"><label>CTA URL <span className="hint">optional</span></label><input className="input" value={form.ctaUrl || ''} onChange={(e) => set('ctaUrl', e.target.value)} placeholder="https://advertiser.example/offer" /></div>

        {!editing && (
          <div className="field">
            <label>Ad video</label>
            <div className="segmented" style={{ alignSelf: 'flex-start' }}>
              <button type="button" className={source === 'file' ? 'active' : ''} onClick={() => setSource('file')}><Upload size={12} /> Upload</button>
              <button type="button" className={source === 'url' ? 'active' : ''} onClick={() => setSource('url')}>URL</button>
            </div>
            {source === 'file' ? (
              <label className="upload-zone" style={{ padding: 20 }}>
                <Upload size={18} />
                <span className="fs-11"><strong>{videoFile ? videoFile.name : 'Choose an MP4 or WebM'}</strong></span>
                <span className="fs-9 muted">{videoFile ? `${(videoFile.size / 1024 / 1024).toFixed(1)} MB selected` : 'Vertical 9:16 recommended · max 60 MB'}</span>
                <input type="file" accept="video/mp4,video/webm,video/quicktime" hidden onChange={(e) => setVideoFile(e.target.files?.[0] || null)} />
              </label>
            ) : (
              <input className="input" value={form.videoUrl || ''} onChange={(e) => set('videoUrl', e.target.value)} placeholder="https://cdn.example.com/ad.mp4" />
            )}
            <div className="row between" style={{ marginTop: 8 }}>
              <span className="field-note">Optional thumbnail improves the campaign table preview.</span>
              <label className="btn btn-ghost btn-sm" style={{ cursor: 'pointer' }}>
                <Upload size={12} /> {thumbFile ? thumbFile.name : 'Thumbnail'}
                <input type="file" accept="image/*" hidden onChange={(e) => setThumbFile(e.target.files?.[0] || null)} />
              </label>
            </div>
          </div>
        )}

        {editing && (
          <div className="field">
            <label>Video URL</label>
            <input className="input" value={form.videoUrl || ''} onChange={(e) => set('videoUrl', e.target.value)} placeholder="/uploads/ad.mp4" />
            <p className="field-note">Changing this replaces the served creative. Thumbnails can only be set at creation.</p>
          </div>
        )}
      </form>
    </Modal>
  );
}

function MemberEditor({ open, mode, member, roles, presetRole, onClose, onSaved, toast }) {
  const editing = mode === 'edit';
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setSaving(false);
    setForm(member ? {
      displayName: member.displayName || '',
      username: member.username || '',
      email: member.email || '',
      mobile: member.mobile || '',
      password: '',
      role: member.role || 'USER',
      status: member.status || 'active',
      adLimitMode: member.dailyAdLimit === -1 ? 'unlimited' : member.dailyAdLimit != null ? 'custom' : 'default',
      adLimitValue: member.dailyAdLimit != null && member.dailyAdLimit !== -1 ? String(member.dailyAdLimit) : '30',
    } : {
      displayName: '',
      username: '',
      email: '',
      mobile: '',
      password: '',
      role: presetRole || 'USER',
      status: 'active',
      adLimitMode: 'default',
      adLimitValue: '30',
    });
  }, [open, member, presetRole]);

  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (!form.displayName?.trim() || !form.username?.trim() || !form.email?.trim() || !form.mobile?.trim()) {
      setError('Name, username, email and mobile are required.');
      return;
    }
    if (!editing && (form.password || '').length < 8) {
      setError('Set a password of at least 8 characters for the new member.');
      return;
    }
    if (form.password && form.password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (editing && form.adLimitMode === 'custom') {
      const limit = Number(form.adLimitValue);
      if (!Number.isInteger(limit) || limit < 0 || limit > 500) {
        setError('Custom ad limit must be a whole number between 0 and 500.');
        return;
      }
    }
    const payload = {
      displayName: form.displayName.trim(),
      username: form.username.trim().toLowerCase(),
      email: form.email.trim(),
      mobile: form.mobile.trim(),
      role: form.role,
    };
    if (form.password) payload.password = form.password;
    if (editing) {
      payload.status = form.status;
      payload.dailyAdLimit = form.adLimitMode === 'default'
        ? null
        : form.adLimitMode === 'unlimited' ? -1 : Number(form.adLimitValue);
    }

    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/admin/members/${member.id}`, payload);
        toast(`@${payload.username} updated.`, 'success');
      } else {
        await api.post('/admin/members', payload);
        toast(`@${payload.username} created — share the password securely.`, 'success');
      }
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={editing ? `Manage @${member?.username}` : 'Add a member'}
      subtitle={editing ? 'Change credentials, role or access. Passwords are hashed immediately.' : 'You choose the name, handle and password — the account is ready to sign in.'}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" form="member-editor" className="btn btn-gold" disabled={saving}>
            {saving ? <><Spinner /> Saving…</> : <><Check size={14} /> {editing ? 'Save member' : 'Create member'}</>}
          </button>
        </>
      }
    >
      <form id="member-editor" className="form-stack" onSubmit={submit}>
        {error && <div className="auth-error"><ShieldAlert size={14} /> {error}</div>}
        <div className="form-grid">
          <div className="field">
            <label>Display name</label>
            <input className="input" value={form.displayName || ''} onChange={(e) => set('displayName', e.target.value)} maxLength={60} placeholder="Ayesha Khan" />
          </div>
          <div className="field">
            <label>Username</label>
            <input className="input mono" value={form.username || ''} onChange={(e) => set('username', e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))} maxLength={24} placeholder="ayesha_k" />
          </div>
          <div className="field">
            <label>Email</label>
            <input className="input" type="email" value={form.email || ''} onChange={(e) => set('email', e.target.value)} maxLength={160} placeholder="ayesha@example.com" />
          </div>
          <div className="field">
            <label>Mobile</label>
            <input className="input mono" value={form.mobile || ''} onChange={(e) => set('mobile', e.target.value)} maxLength={20} placeholder="+923001234567" />
          </div>
          <div className="field">
            <label>{editing ? 'New password' : 'Password'} <span className="hint">{editing ? 'leave blank to keep' : 'min 8 chars'}</span></label>
            <div className="input-affix">
              <span className="affix-icon"><KeyRound size={14} /></span>
              <input
                className="input mono"
                type="text"
                autoComplete="new-password"
                value={form.password || ''}
                onChange={(e) => set('password', e.target.value)}
                maxLength={72}
                placeholder={editing ? 'Unchanged' : 'Set a strong password'}
              />
            </div>
          </div>
          <div className="field">
            <label>Role</label>
            <select className="select" value={form.role || 'USER'} onChange={(e) => set('role', e.target.value)}>
              {(roles.length ? roles : [{ value: 'USER', label: 'Member' }]).map((role) => (
                <option key={role.value} value={role.value}>{role.label}</option>
              ))}
            </select>
          </div>
          {editing && (
            <div className="field">
              <label>Account access</label>
              <select className="select" value={form.status || 'active'} onChange={(e) => set('status', e.target.value)}>
                <option value="active">Active</option>
                <option value="suspended">Access stopped</option>
              </select>
            </div>
          )}
          {editing && (
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label>Daily rewarded-ad limit <span className="hint">this member only</span></label>
              <div className="send-recipient-tabs" style={{ marginBottom: 0 }}>
                <button type="button" className={form.adLimitMode === 'default' ? 'active' : ''} onClick={() => set('adLimitMode', 'default')}>Platform default</button>
                <button type="button" className={form.adLimitMode === 'unlimited' ? 'active' : ''} onClick={() => set('adLimitMode', 'unlimited')}>Unlimited</button>
                <button type="button" className={form.adLimitMode === 'custom' ? 'active' : ''} onClick={() => set('adLimitMode', 'custom')}>Custom</button>
              </div>
              {form.adLimitMode === 'custom' && (
                <input
                  className="input mono"
                  type="number"
                  min="0"
                  max="500"
                  value={form.adLimitValue || ''}
                  onChange={(e) => set('adLimitValue', e.target.value)}
                  placeholder="30"
                  style={{ marginTop: 8 }}
                />
              )}
              <span className="hint" style={{ marginTop: 6 }}>
                {form.adLimitMode === 'unlimited'
                  ? 'This member can watch rewarded ads without any daily cap.'
                  : form.adLimitMode === 'custom'
                    ? 'Overrides the platform daily quota for this member only.'
                    : 'Follows the platform-wide daily quota set in Engine controls.'}
              </span>
            </div>
          )}
        </div>
        <p className="field-note">
          {editing
            ? 'Changing the username or email is audited with before/after values, excluding passwords.'
            : 'The member is created verified, with a wallet address and default privacy settings.'}
        </p>
      </form>
    </Modal>
  );
}

function MemberDetailModal({
  open, memberId, onClose, onChanged, onEditMember, onSafety, toast, canManage, canWithdraw, currentUserId, rates = null,
}) {
  const { platform } = useApp();
  const fx = rates || platform;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [payout, setPayout] = useState({ amount: '', note: '' });

  const load = async ({ silent = false } = {}) => {
    if (!memberId) return;
    if (!silent) setLoading(true);
    setError('');
    try {
      const detail = await api.get(`/admin/members/${memberId}`);
      setData(detail);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !memberId) return;
    setData(null);
    setPayout({ amount: '', note: '' });
    setError('');
    setBusy('');
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, memberId]);

  const refresh = async () => {
    await load({ silent: true });
    onChanged?.();
  };

  const toggleControl = async (key, value, label) => {
    if (!data || busy) return;
    setBusy(key);
    try {
      await api.patch(`/admin/members/${data.member.id}`, { [key]: value });
      toast(`${label} ${value ? 'ON' : 'OFF'} — @${data.member.username}.`, 'success');
      await refresh();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const submitPayout = async (event) => {
    event.preventDefault();
    if (!data || busy) return;
    const amount = String(payout.amount || '').trim();
    if (!amount) {
      toast('Withdrawal amount likhein.', 'error');
      return;
    }
    setBusy('payout');
    try {
      const result = await api.post(`/admin/members/${data.member.id}/withdraw`, {
        amount,
        note: payout.note.trim(),
      });
      toast(result.message || 'Manual withdrawal processed.', 'success');
      setPayout({ amount: '', note: '' });
      await refresh();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const reviewWithdrawal = async (tx, action) => {
    if (busy) return;
    setBusy(`pay-${tx.id}`);
    try {
      await api.patch(`/admin/payments/${tx.id}`, { action, note: '' });
      toast(action === 'approve' ? 'Withdrawal approved.' : 'Withdrawal rejected — amount refunded to member.', 'success');
      await refresh();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  };

  const m = data?.member;
  const level = data?.level;
  const stats = data?.stats;
  const wallet = data?.wallet;
  const unlock = data?.unlock;
  const pendingWithdrawals = (data?.withdrawals || []).filter((tx) => tx.status === 'pending');
  const unlockItems = unlock ? [
    {
      key: 'timer',
      label: `Timer (${unlock.timerHours}h)`,
      met: Boolean(unlock.met?.timer),
      detail: unlock.met?.timer ? 'Complete' : `${Math.ceil(Number(unlock.remainingSeconds || 0) / 3600)}h left`,
    },
    {
      key: 'uploads',
      label: 'Uploads',
      met: Boolean(unlock.met?.uploads),
      detail: `${unlock.progress?.uploads ?? 0} / ${unlock.requirements?.uploads ?? 0}`,
    },
    {
      key: 'referrals',
      label: 'Referrals',
      met: Boolean(unlock.met?.referrals),
      detail: `${unlock.progress?.referrals ?? 0} / ${unlock.requirements?.referrals ?? 0}`,
    },
    {
      key: 'efy',
      label: 'Total EFY',
      met: Boolean(unlock.met?.efy),
      detail: `${formatEfy(unlock.progress?.efy ?? 0)} / ${formatEfy(unlock.requirements?.efy ?? 0)} · ${fiatText(unlock.requirements?.efy ?? 0, fx)}`,
    },
  ] : [];

  const txMethod = (tx) => {
    const meta = tx.meta || {};
    if (meta.method === 'manual') return 'Manual payout';
    if (meta.serviceName) return meta.serviceName;
    if (meta.method === 'bank') return 'Bank transfer';
    if (meta.method === 'mobile_wallet') return 'Mobile wallet';
    return tx.type === 'withdrawal' ? 'Withdrawal' : tx.type;
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={m ? `@${m.username}` : 'User detail'}
      subtitle={m ? `#${m.code ?? '—'} · ${m.email} · ${m.mobile}${m.signupIp ? ` · IP ${m.signupIp}` : ''}` : 'Complete per-user record — coins, level, controls and withdrawals.'}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={() => load()} disabled={loading || Boolean(busy)}>
            <RefreshCw size={13} /> Refresh
          </button>
          <button type="button" className="btn btn-gold" onClick={onClose}>Close</button>
        </>
      }
    >
      {loading && !data && (
        <div className="member360-load"><Spinner /> Loading user detail…</div>
      )}
      {error && !data && (
        <div className="auth-error"><ShieldAlert size={14} /> {error}</div>
      )}
      {data && m && (
        <div className="member360">
          <div className="member360-badges">
            <span className={`badge ${m.status === 'active' ? 'badge-emerald' : 'badge-red'}`}>
              {m.status === 'active' ? 'Active' : 'Access stopped'}
            </span>
            <span className="badge badge-muted no-dot">{m.roleLabel}</span>
            <span className="badge badge-gold no-dot">{m.levelName || 'No level'} · Lv {m.levelNumber ?? '—'}</span>
            {m.monetizationVerified && <span className="badge badge-emerald no-dot"><BadgeCheck size={10} /> Verified</span>}
            {m.isVip && <span className="badge badge-gold no-dot"><Sparkles size={10} /> VIP creator</span>}
            {m.walletUnlockOverride && <span className="badge badge-gold no-dot">Wallet override</span>}
            {m.emailUnsubscribed && <span className="badge badge-amber no-dot">Unsubscribed emails</span>}
            {m.warnings > 0 && <span className="badge badge-amber no-dot">{m.warnings} warning{m.warnings === 1 ? '' : 's'}</span>}
          </div>

          <div className="member360-grid">
            <div className="member360-tile">
              <span className="member360-label">Coins / EFY balance</span>
              <strong className="member360-value gold">{formatEfy(wallet.balance)}<Fiat efy={wallet.balance} rates={fx} block /></strong>
              <span className="member360-sub">Wallet {m.walletAddress || '—'}</span>
            </div>
            <div className="member360-tile">
              <span className="member360-label">Level</span>
              <strong className="member360-value">{m.levelName || '—'}</strong>
              <span className="member360-sub">
                {formatNumber(m.xp)} XP
                {level && !level.maxed && level.nextName ? ` · next: ${level.nextName}` : level?.maxed ? ' · max level' : ''}
              </span>
            </div>
            <div className="member360-tile">
              <span className="member360-label">Wallet page</span>
              <strong className={`member360-value ${unlock?.locked ? 'red' : 'emerald'}`}>
                {unlock?.locked ? 'Locked' : 'Unlocked'}
              </strong>
              <span className="member360-sub">Mode: {unlock?.mode || 'auto'}</span>
            </div>
            <div className="member360-tile">
              <span className="member360-label">Followers / Following</span>
              <strong className="member360-value">{formatNumber(stats.followers)} / {formatNumber(stats.following)}</strong>
              <span className="member360-sub">{formatNumber(stats.referrals)} completed referrals</span>
            </div>
            <div className="member360-tile">
              <span className="member360-label">Uploads</span>
              <strong className="member360-value">{formatNumber(stats.uploads)}</strong>
              <span className="member360-sub">{formatNumber(stats.reels)} reels · {formatNumber(stats.photos)} photos</span>
            </div>
            <div className="member360-tile">
              <span className="member360-label">Views / Likes</span>
              <strong className="member360-value">{formatNumber(stats.views)} / {formatNumber(stats.likes)}</strong>
              <span className="member360-sub">Streak: {stats.streak ?? 0} days</span>
            </div>
          </div>

          <div className="member360-card">
            <div className="member360-card-head">
              <h4><Wallet size={13} /> Coins &amp; wallet</h4>
              <span className="member360-sub">Joined {formatDateTime(m.createdAt)}</span>
            </div>
            <div className="member360-kv">
              <div><span>Ad rewards earned</span><strong>{formatEfy(wallet.adsEarned)} <Fiat efy={wallet.adsEarned} rates={fx} /></strong></div>
              <div><span>Referral earnings</span><strong>{formatEfy(wallet.referralEarned)} <Fiat efy={wallet.referralEarned} rates={fx} /></strong></div>
              <div><span>Deposited</span><strong>{formatEfy(wallet.deposited)} <Fiat efy={wallet.deposited} rates={fx} /></strong></div>
              <div><span>Withdrawn</span><strong>{formatEfy(wallet.withdrawn)} <Fiat efy={wallet.withdrawn} rates={fx} /></strong></div>
              <div><span>Pending withdrawals</span><strong>{formatEfy(wallet.pendingWithdrawals)} <Fiat efy={wallet.pendingWithdrawals} rates={fx} /></strong></div>
              <div><span>Pending deposits</span><strong>{formatEfy(wallet.pendingDeposits)} <Fiat efy={wallet.pendingDeposits} rates={fx} /></strong></div>
            </div>
            <div className="member360-unlock">
              <div className="member360-unlock-head">
                <strong>Wallet unlock checklist</strong>
                <span className="member360-sub">{unlock?.locked ? 'Locked — normal rules still pending' : 'Unlocked'}</span>
              </div>
              <div className="member360-unlock-grid">
                {unlockItems.map((item) => (
                  <span key={item.key} className={cx('member360-chip', item.met ? 'is-ok' : 'is-pending')}>
                    {item.met ? <Check size={11} /> : <Clock size={11} />}
                    {item.label}: {item.detail}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {canManage && (
            <div className="member360-card">
              <div className="member360-card-head">
                <h4><SlidersHorizontal size={13} /> Per-user controls</h4>
                <span className="member360-sub">Sirf is member par lagu — audited</span>
              </div>
              <div className="member360-controls">
                <div className="member360-control-row">
                  <div>
                    <strong>VIP creator</strong>
                    <span>VIP ka content active users ki For You feed me jaldi upar aata hai. Baqi ranking normal algorithm se chalti hai.</span>
                  </div>
                  <Toggle
                    checked={Boolean(m.isVip)}
                    disabled={Boolean(busy)}
                    gold
                    onChange={(value) => toggleControl('vip', value, 'VIP creator')}
                    label="VIP creator"
                  />
                </div>
                <div className="member360-control-row">
                  <div>
                    <strong>Verified tick</strong>
                    <span>Creator verification ke bina bhi verified badge + Live eligible (Auto live mode).</span>
                  </div>
                  <Toggle
                    checked={Boolean(m.monetizationVerified)}
                    disabled={Boolean(busy)}
                    gold
                    onChange={(value) => toggleControl('monetizationVerified', value, 'Verified tick')}
                    label="Verified tick"
                  />
                </div>
                <div className="member360-control-row">
                  <div>
                    <strong>Wallet unlock override</strong>
                    <span>Normal wallet requirements bypass — Auto mode me wallet foran unlock.</span>
                  </div>
                  <Toggle
                    checked={Boolean(m.walletUnlockOverride)}
                    disabled={Boolean(busy)}
                    gold
                    onChange={(value) => toggleControl('walletUnlockOverride', value, 'Wallet unlock override')}
                    label="Wallet unlock override"
                  />
                </div>
                <div className="member360-control-row">
                  <div>
                    <strong>Marketing emails</strong>
                    <span>Unsubscribe list me hai to OFF — transactional OTP emails phir bhi jayenge.</span>
                  </div>
                  <Toggle
                    checked={!m.emailUnsubscribed}
                    disabled={Boolean(busy)}
                    gold
                    onChange={(value) => toggleControl('marketingOptOut', !value, 'Marketing emails')}
                    label="Marketing emails"
                  />
                </div>
                {m.walletUnlockOverride && m.monetizationVerified && !m.emailUnsubscribed && (
                  <p className="field-note">Verified tick, wallet override aur marketing emails ON hain.</p>
                )}
              </div>
              <div className="member360-actions">
                <button type="button" className="btn btn-gold btn-sm" onClick={() => onEditMember(m)}>
                  <Pencil size={12} /> Edit profile / role / password
                </button>
                <button
                  type="button"
                  className="btn btn-subtle btn-sm"
                  disabled={m.id === currentUserId}
                  onClick={() => onSafety('warn', m)}
                >
                  <ShieldAlert size={12} /> Warn
                </button>
                {m.status === 'active' ? (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={m.id === currentUserId}
                    onClick={() => onSafety('suspend', m)}
                  >
                    <Lock size={12} /> Suspend
                  </button>
                ) : (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSafety('restore', m)}>
                    <Unlock size={12} /> Restore
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="member360-card">
            <div className="member360-card-head">
              <h4><Banknote size={13} /> Withdrawals</h4>
              <span className="member360-sub">
                Balance: <strong>{formatEfy(wallet.balance)} EFY <Fiat efy={wallet.balance} rates={fx} /></strong> · pending {pendingWithdrawals.length}
              </span>
            </div>
            {canWithdraw ? (
              <form className="member360-payout" onSubmit={submitPayout}>
                <div className="field">
                  <label>Manual withdrawal <span className="hint">EFY — member ke balance se deduct hoga</span></label>
                  <input
                    className="input mono"
                    inputMode="decimal"
                    value={payout.amount}
                    onChange={(e) => setPayout((cur) => ({ ...cur, amount: e.target.value }))}
                    placeholder={`Max ${formatEfy(wallet.balance)}`}
                    maxLength={16}
                  />
                  <span className="fs-9 muted" style={{ display: 'block', marginTop: 4 }}>
                    {formatEfy(payout.amount || 0)} EFY {fiatText(payout.amount || 0, fx)}
                  </span>
                </div>
                <div className="field">
                  <label>Note <span className="hint">optional</span></label>
                  <input
                    className="input"
                    value={payout.note}
                    onChange={(e) => setPayout((cur) => ({ ...cur, note: e.target.value }))}
                    placeholder="e.g. JazzCash payout 0300…"
                    maxLength={200}
                  />
                </div>
                <button type="submit" className="btn btn-gold" disabled={busy === 'payout' || !Number(wallet.balance)}>
                  {busy === 'payout' ? <><Spinner /> Processing…</> : <><ArrowUpCircle size={14} /> Pay &amp; deduct</>}
                </button>
              </form>
            ) : (
              <p className="field-note">Withdraw / approve karne ke liye finance permission (`settings:withdrawal`) chahiye.</p>
            )}

            <div className="member360-list">
              {(data.withdrawals || []).length === 0 && (
                <p className="field-note">Is member ki koi withdrawal request ya payout history nahi hai.</p>
              )}
              {(data.withdrawals || []).map((tx) => (
                <div key={tx.id} className="member360-row">
                  <div className="member360-row-main">
                    <strong>{formatEfy(tx.amount)} <Fiat efy={tx.amount} rates={fx} /> <span className="member360-sub">· {txMethod(tx)}</span></strong>
                    <span className="member360-sub">
                      {(tx.meta?.payoutAccount ? `${tx.meta.accountTitle || ''} ${tx.meta.payoutAccount} · ` : '')}
                      {tx.note || ''}
                    </span>
                    <span className="member360-sub">{formatDateTime(tx.createdAt)}</span>
                  </div>
                  <div className="member360-row-side">
                    <span className={`badge ${tx.status === 'pending' ? 'badge-amber' : tx.status === 'completed' ? 'badge-emerald' : 'badge-red'} no-dot`}>
                      {tx.status}
                    </span>
                    {tx.status === 'pending' && canWithdraw && (
                      <div className="row gap-4">
                        <button
                          type="button"
                          className="btn btn-gold btn-sm"
                          disabled={Boolean(busy)}
                          onClick={() => reviewWithdrawal(tx, 'approve')}
                        >
                          <Check size={11} /> Approve
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={Boolean(busy)}
                          onClick={() => reviewWithdrawal(tx, 'reject')}
                        >
                          <Ban size={11} /> Reject
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="member360-card">
            <div className="member360-card-head">
              <h4><Activity size={13} /> Recent transactions</h4>
              <span className="member360-sub">Last {data.transactions?.length || 0}</span>
            </div>
            <div className="member360-list">
              {(data.transactions || []).length === 0 && <p className="field-note">Koi transaction nahi.</p>}
              {(data.transactions || []).map((tx) => (
                <div key={tx.id} className="member360-tx">
                  <span className="mono fs-10">{shortId(tx.id)}</span>
                  <span className="fs-10">{tx.type.replace(/_/g, ' ')}</span>
                  <strong className="mono fs-10">{formatEfy(tx.amount)}<Fiat efy={tx.amount} rates={fx} block /></strong>
                  <span className={`badge ${tx.status === 'pending' ? 'badge-amber' : tx.status === 'completed' ? 'badge-emerald' : 'badge-red'} no-dot`}>
                    {tx.status}
                  </span>
                  <span className="fs-9 muted">{timeAgo(tx.createdAt)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
