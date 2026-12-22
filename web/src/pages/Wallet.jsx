import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownCircle, ArrowDownLeft, ArrowUpCircle, BadgeCheck, Check, ChevronRight,
  Copy, Gift, Info, LineChart, Lock, Mail, RefreshCw, Rocket, Send, ShieldCheck, Smartphone, Sparkles, Wallet,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { CoinMark } from '../components/Coin.jsx';
import { PageHead, EmptyState, Modal, Spinner } from '../components/ui.jsx';
import { copyText } from '../lib/clipboard.js';
import {
  cx, formatDateTime, formatEfy, shortId, signedAmount, timeAgo,
} from '../lib/format.js';

const TX_LABELS = {
  ad_reward: 'Ad reward',
  p2p_send: 'P2P sent',
  p2p_receive: 'P2P received',
  deposit: 'Deposit',
  withdrawal: 'Withdrawal',
  withdrawal_refund: 'Withdrawal refunded',
  stock_buy: 'Stock buy',
  stock_sell: 'Stock sell',
  welcome_bonus: 'Welcome bonus',
  referral_bonus: 'Referral bonus',
  referral_commission: 'Referral commission',
  daily_bonus: 'Daily streak bonus',
  boost_spend: 'Content boost',
  creator_earning: 'Creator earnings',
};

const CREDIT_TYPES = ['ad_reward', 'creator_earning', 'p2p_receive', 'deposit', 'withdrawal_refund', 'stock_sell', 'welcome_bonus', 'referral_bonus', 'referral_commission', 'daily_bonus'];

const FILTERS = [
  { key: '', label: 'All' },
  { key: 'ad_reward', label: 'Ad rewards' },
  { key: 'creator_earning', label: 'Creator earnings' },
  { key: 'daily_bonus', label: 'Streak bonuses' },
  { key: 'referral_bonus', label: 'Referral bonuses' },
  { key: 'referral_commission', label: 'Referral commissions' },
  { key: 'boost_spend', label: 'Content boosts' },
  { key: 'p2p_send', label: 'P2P sent' },
  { key: 'p2p_receive', label: 'P2P received' },
  { key: 'deposit', label: 'Deposits' },
  { key: 'withdrawal', label: 'Withdrawals' },
];

function TxIcon({ type }) {
  if (type === 'ad_reward') return <Sparkles size={14} />;
  if (type === 'p2p_send') return <Send size={14} />;
  if (type === 'p2p_receive') return <ArrowDownLeft size={14} />;
  if (type === 'deposit') return <ArrowDownCircle size={14} />;
  if (type === 'withdrawal') return <ArrowUpCircle size={14} />;
  if (type === 'welcome_bonus' || type === 'daily_bonus' || type === 'referral_bonus' || type === 'referral_commission') return <Gift size={14} />;
  if (type === 'boost_spend') return <Rocket size={14} />;
  return <LineChart size={14} />;
}

function statusTone(status) {
  if (status === 'pending') return 'badge-amber';
  if (status === 'failed') return 'badge-red';
  return 'badge-emerald';
}

function formatCountdown(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function progressPct(current, target) {
  if (!target) return 100;
  return Math.min(100, Math.round((current / target) * 100));
}

export function WalletPage() {
  const { user, me, toast, refreshMe } = useApp();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [transactions, setTransactions] = useState([]);
  const [txFilter, setTxFilter] = useState('');
  const [txPage, setTxPage] = useState(1);
  const [txHasMore, setTxHasMore] = useState(false);
  const [txLoading, setTxLoading] = useState(true);
  const [txMore, setTxMore] = useState(false);
  const [contacts, setContacts] = useState([]);
  const [action, setAction] = useState(null);
  const [amount, setAmount] = useState('');
  const [recipient, setRecipient] = useState('');
  const [recipientMode, setRecipientMode] = useState('username');
  const [note, setNote] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [senderAccount, setSenderAccount] = useState('');
  const [reference, setReference] = useState('');
  const [payoutAccount, setPayoutAccount] = useState('');
  const [accountTitle, setAccountTitle] = useState('');
  const [quote, setQuote] = useState(null);
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unlockRemaining, setUnlockRemaining] = useState(0);
  const unlockReload = useRef(false);

  const loadWallet = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const next = await api.get('/wallet');
      setData(next);
      return next;
    } catch (error) {
      if (!silent) toast(error.message, 'error');
      return null;
    } finally {
      if (!silent) setLoading(false);
    }
  }, [toast]);

  const loadTx = useCallback(async (page = 1, type = txFilter, { append = false } = {}) => {
    if (append) setTxMore(true);
    else setTxLoading(true);
    try {
      const query = `/wallet/transactions?page=${page}${type ? `&type=${type}` : ''}`;
      const next = await api.get(query);
      setTransactions((current) => (append ? [...current, ...(next.items || [])] : next.items || []));
      setTxPage(page);
      setTxHasMore(Boolean(next.hasMore));
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setTxLoading(false);
      setTxMore(false);
    }
  }, [toast, txFilter]);

  useEffect(() => {
    loadWallet();
    api.get('/messages/conversations')
      .then((result) => setContacts((result.items || []).slice(0, 4)))
      .catch(() => {});
  }, [loadWallet]);

  useEffect(() => {
    setUnlockRemaining(Number(data?.unlock?.remainingSeconds || 0));
    unlockReload.current = false;
  }, [data?.unlock?.remainingSeconds]);

  useEffect(() => {
    if (unlockRemaining <= 0 || data?.unlock?.mode === 'stop') return undefined;
    const timer = window.setInterval(() => {
      setUnlockRemaining((value) => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [unlockRemaining, data?.unlock?.mode]);

  useEffect(() => {
    if (!data?.unlock?.locked || data.unlock.mode === 'stop') return;
    if (unlockRemaining > 0 || Number(data.unlock.remainingSeconds) <= 0) return;
    if (unlockReload.current) return;
    unlockReload.current = true;
    loadWallet({ silent: true });
  }, [unlockRemaining, data, loadWallet]);

  useEffect(() => {
    loadTx(1, txFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txFilter]);

  useEffect(() => {
    if (action !== 'send' || recipient.trim().length < 3) {
      setQuote(null);
      setQuoting(false);
      return undefined;
    }
    setQuoting(true);
    const timer = window.setTimeout(() => {
      api.post('/wallet/p2p-quote', { recipient: recipient.trim() })
        .then((result) => setQuote(result.recipient))
        .catch(() => setQuote(null))
        .finally(() => setQuoting(false));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [action, recipient]);

  const copyAddress = async () => {
    const ok = await copyText(data?.wallet?.address || '');
    if (ok) {
      setCopied(true);
      toast('Wallet address copied');
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      toast('Clipboard unavailable in this browser.', 'error');
    }
  };

  const creatorActionsLocked = data ? data.settings?.canWithdraw === false : false;

  const openAction = (next, prefill = '') => {
    if ((next === 'withdraw' || next === 'send') && creatorActionsLocked) {
      toast('Send aur Withdraw sirf verified (monetized) creators ke liye hain. Deposit abhi available hai.', 'info');
      return;
    }
    setAction(next);
    setAmount('');
    setNote('');
    setRecipient('');
    setRecipientMode('username');
    setQuote(null);
    setSenderAccount('');
    setReference('');
    setPayoutAccount('');
    setAccountTitle('');
    setServiceId('');
    const list = data?.services || [];
    if (next === 'deposit') {
      const first = list.find((item) => item.depositEnabled && item.ready) || list.find((item) => item.depositEnabled);
      setServiceId(first?.id || '');
    } else if (next === 'withdraw') {
      const first = list.find((item) => item.withdrawEnabled);
      setServiceId(first?.id || '');
    }
    if (next === 'send' && prefill) {
      setRecipient(prefill);
      setRecipientMode('username');
    }
  };

  const closeAction = () => {
    if (busy) return;
    setAction(null);
    setQuote(null);
  };

  const copyServiceDetail = async (label, value) => {
    const ok = await copyText(value);
    if (ok) toast(`${label} copied`);
    else toast('Clipboard unavailable in this browser.', 'error');
  };

  const submitAction = async (event) => {
    event.preventDefault();
    if (busy || !action) return;
    if ((action === 'send' || action === 'withdraw') && creatorActionsLocked) {
      toast('Send aur Withdraw sirf verified (monetized) creators ke liye hain. Deposit abhi available hai.', 'info');
      setAction(null);
      return;
    }
    if (!(Number(amount) > 0)) {
      toast('Enter a valid EFY amount.', 'error');
      return;
    }
    const serviceList = data?.services || [];
    const service = serviceList.find((item) => item.id === serviceId) || null;
    if ((action === 'deposit' || action === 'withdraw') && !service) {
      toast('Payment service select karein.', 'error');
      return;
    }
    if (action === 'deposit' && !service.ready) {
      toast(`${service.name} ki account details admin ne abhi add nahi ki.`, 'error');
      return;
    }
    if (action === 'withdraw') {
      if (Number(amount) < withdrawalMin) {
        toast(`Minimum withdrawal is ${formatEfy(withdrawalMin)} EFY.`, 'error');
        return;
      }
      if (payoutAccount.trim().length < 4) {
        toast(`Apna ${service.name} account number / IBAN likhein.`, 'error');
        return;
      }
      if (accountTitle.trim().length < 2) {
        toast('Account title likhein (registered name).', 'error');
        return;
      }
    }
    if (action === 'send' && recipient.trim().length < 3) {
      toast('Enter a recipient address, username, or user ID.', 'error');
      return;
    }
    setBusy(true);
    try {
      if (action === 'deposit') {
        const result = await api.post('/wallet/deposit', {
          amount,
          serviceId: service.id,
          senderAccount: senderAccount.trim() || undefined,
          reference: reference.trim() || undefined,
        });
        toast(result?.message || 'Deposit request submitted — awaiting admin approval.');
      } else if (action === 'send') {
        const result = await api.post('/wallet/send', { recipient: recipient.trim(), amount, note: note.trim() || undefined });
        toast(`Sent ${formatEfy(amount)} EFY to @${result.recipient.username}`);
      } else {
        const result = await api.post('/wallet/withdraw', {
          amount,
          serviceId: service.id,
          payoutAccount: payoutAccount.trim(),
          accountTitle: accountTitle.trim(),
        });
        toast(result?.message || 'Withdrawal queued for finance review.');
      }
      setAction(null);
      await loadWallet({ silent: true });
      await loadTx(1, txFilter);
      refreshMe();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const dualOtp = useMemo(() => {
    const source = me?.dualOtp || {};
    const walletVerified = Boolean(data?.settings?.dualOtpVerified);
    return {
      mobileVerified: Boolean(source.mobileVerified ?? walletVerified),
      emailVerified: Boolean(source.emailVerified ?? walletVerified),
      fullyVerified: Boolean(source.fullyVerified ?? walletVerified),
      mobile: source.mobile || user?.mobile || '',
      email: source.email || user?.email || '',
    };
  }, [me, data, user]);

  const disabledWithdraw = data ? (!data.settings.withdrawalEnabled || creatorActionsLocked) : true;
  const depositPaused = data ? data.settings.depositEnabled === false : true;
  const disabledDeposit = depositPaused;
  const withdrawalMin = Number(data?.settings?.withdrawalMinEfy ?? 10);
  const services = data?.services || [];
  const depositServices = services.filter((item) => item.depositEnabled);
  const withdrawServices = services.filter((item) => item.withdrawEnabled);
  const activeServices = action === 'deposit' ? depositServices : action === 'withdraw' ? withdrawServices : [];
  const selectedService = activeServices.find((item) => item.id === serviceId) || null;
  const readyDepositNames = depositServices.filter((item) => item.ready).map((item) => item.name);
  const withdrawDetailsMissing = action === 'withdraw'
    && (!selectedService || payoutAccount.trim().length < 4 || accountTitle.trim().length < 2);
  const depositBlocked = action === 'deposit'
    && (disabledDeposit || !selectedService || !selectedService.ready);
  const belowMin = action === 'withdraw' && Number(amount) > 0 && Number(amount) < withdrawalMin;
  const actionMeta = {
    deposit: { title: 'Add EFY to your wallet', subtitle: 'Deposit requests are reviewed by the admin before funds are credited.', cta: 'Request deposit', icon: ArrowDownCircle },
    send: { title: 'Send EFY', subtitle: 'Transfer to any Earnify address, username, or user ID.', cta: 'Send EFY', icon: Send },
    withdraw: { title: 'Withdraw EFY', subtitle: `Withdrawals are reviewed by finance. Minimum ${formatEfy(withdrawalMin)} EFY.`, cta: 'Queue withdrawal', icon: ArrowUpCircle },
  }[action] || {};

  if (loading) {
    return (
      <div className="page">
        <PageHead title="Wallet & Ledger" sub="Opening your EarnCoin wallet…" />
        <div className="col center" style={{ padding: 80 }}><Spinner /></div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="page">
        <PageHead title="Wallet & Ledger" />
        <div className="card"><EmptyState icon={Wallet} title="Wallet unavailable">Verify your Gmail OTP to open your wallet.</EmptyState></div>
      </div>
    );
  }

  if (data.unlock?.locked && data.unlock?.mode === 'stop') {
    return (
      <div className="page">
        <PageHead
          eyebrow={<span className="eyebrow"><Lock size={12} /> Wallet paused</span>}
          title="Wallet temporarily paused"
          sub="Admin ne wallet ko temporarily lock kiya hai."
        />
        <div className="wallet-lock card">
          <div className="wallet-lock-head">
            <span className="wallet-lock-icon"><Lock size={20} /></span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>Wallet paused by admin</strong>
              <span>Deposits, P2P transfers aur withdrawals tab tak band hain jab tak admin wallet dobara open na kare.</span>
            </div>
          </div>
          <div className="row between" style={{ gap: 8 }}>
            <p className="fs-9 muted" style={{ margin: 0, lineHeight: 1.55 }}>
              Ye pause sab members par lagu hai. Thodi der baad refresh karein.
            </p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => loadWallet()}>
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (data.unlock?.locked) {
    const unlock = data.unlock;
    const reqs = unlock.requirements;
    const progress = unlock.progress;
    const timerTotal = Math.max(1, Number(unlock.timerHours) * 3600);
    const timerPct = Number(unlock.timerHours) > 0
      ? progressPct(timerTotal - unlockRemaining, timerTotal)
      : 100;
    const rows = [
      {
        key: 'timer',
        label: 'Unlock timer',
        detail: unlockRemaining > 0 ? `${formatCountdown(unlockRemaining)} left` : 'Timer complete',
        pct: timerPct,
        met: unlockRemaining === 0,
      },
      {
        key: 'uploads',
        label: 'Total uploads',
        detail: `${progress.uploads} / ${reqs.uploads}`,
        pct: progressPct(progress.uploads, reqs.uploads),
        met: unlock.met.uploads,
      },
      {
        key: 'referrals',
        label: 'Completed referrals',
        detail: `${progress.referrals} / ${reqs.referrals}`,
        pct: progressPct(progress.referrals, reqs.referrals),
        met: unlock.met.referrals,
      },
      {
        key: 'efy',
        label: 'Total EFY required (withdrawal minimum)',
        detail: `${formatEfy(progress.efy)} / ${formatEfy(reqs.efy)} EFY`,
        pct: progressPct(progress.efy, reqs.efy),
        met: unlock.met.efy,
      },
    ];
    const doneCount = rows.filter((row) => row.met).length;

    return (
      <div className="page">
        <PageHead
          eyebrow={<span className="eyebrow"><Lock size={12} /> Wallet locked</span>}
          title="Your wallet is locked"
          sub="The countdown started the moment your account was created. Transfers and withdrawals open only after every requirement is met."
        />

        <div className="wallet-lock card">
          <div className="wallet-lock-head">
            <span className="wallet-lock-icon"><Lock size={20} /></span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>Wallet locked</strong>
              <span>
                Timer started when @{user?.username} was created on{' '}
                {new Date(unlock.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}.
              </span>
            </div>
          </div>

          <div className="wallet-lock-count">
            <span>Unlocks in · {doneCount}/{rows.length} requirements done</span>
            <strong>{formatCountdown(unlockRemaining)}</strong>
            <div className="quota-pip" style={{ height: 7 }}>
              <span style={{ width: `${timerPct}%` }} />
            </div>
          </div>

          <div className="wallet-lock-reqs">
            {rows.map((row) => (
              <div key={row.key} className={cx('wallet-lock-row', row.met && 'done')}>
                <span className="wallet-lock-check">{row.met ? <Check size={11} /> : <Lock size={10} />}</span>
                <div className="meta">
                  <div className="row between" style={{ gap: 8 }}>
                    <strong>{row.label}</strong>
                    <span>{row.detail}</span>
                  </div>
                  <div className="quota-pip" style={{ height: 5 }}>
                    <span style={{ width: `${row.pct}%` }} />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="row between" style={{ gap: 8 }}>
            <p className="fs-9 muted" style={{ margin: 0, lineHeight: 1.55 }}>
              Requirements are set by the Earnify admin. This page unlocks automatically once everything is met.
            </p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => loadWallet()}>
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <PageHead
        eyebrow={<span className="eyebrow"><Wallet size={12} /> EarnCoin wallet</span>}
        title="Wallet &amp; Ledger"
        sub="Your unique EFY address, P2P transfers, withdrawals, and every ledger entry in one place."
        actions={
          <>
            <span className={cx('badge', dualOtp.fullyVerified ? 'badge-emerald' : 'badge-amber')}>
              {dualOtp.fullyVerified ? 'OTP verified' : 'OTP incomplete'}
            </span>
            <Link to="/settings" className="btn btn-ghost btn-sm">Security settings</Link>
          </>
        }
      />

      <div className="wallet-hero">
        <div className="balance-card">
          <div>
            <div className="balance-top">
              <div>
                <div className="balance-label"><CoinMark size={14} /> Available EarnCoin</div>
                <div className="balance-amount">{formatEfy(data.wallet.balance)} <small>EFY</small></div>
                <div className="balance-sub">
                  {data.summary.pendingWithdrawals && Number(data.summary.pendingWithdrawals) > 0
                    ? `${formatEfy(data.summary.pendingWithdrawals)} EFY pending withdrawal review`
                    : data.summary.pendingDeposits && Number(data.summary.pendingDeposits) > 0
                      ? `${formatEfy(data.summary.pendingDeposits)} EFY deposit awaiting approval`
                      : `Wallet created ${new Date(data.wallet.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`}
                </div>
              </div>
              <CoinMark size={52} />
            </div>
            <div className="wallet-address">
              <span className="addr-label">EFY address</span>
              <code>{data.wallet.address}</code>
              <button type="button" onClick={copyAddress} aria-label="Copy wallet address">
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
          </div>
          <div className="balance-actions">
            <button type="button" className="btn btn-gold" onClick={() => openAction('deposit')} disabled={disabledDeposit}>
              <ArrowDownCircle size={14} /> Deposit
            </button>
            <button type="button" className="btn btn-primary" onClick={() => openAction('send')} disabled={creatorActionsLocked}>
              <Send size={14} /> Send
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => openAction('withdraw')} disabled={disabledWithdraw}>
              <ArrowUpCircle size={14} /> Withdraw
            </button>
          </div>
        </div>

        <div className="card wallet-summary-card">
          <div className="row between">
            <h3>Money movement</h3>
            <span className="badge badge-gold no-dot">All time</span>
          </div>
          <div className="summary-row">
            <span className="summary-icon gold"><Sparkles size={14} /></span>
            <div className="meta"><span>Rewarded ads earned</span><strong>{formatEfy(data.summary.adsEarned)} EFY</strong></div>
          </div>
          <div className="summary-row">
            <span className="summary-icon gold"><BadgeCheck size={14} /></span>
            <div className="meta"><span>Creator earnings</span><strong>{formatEfy(data.summary.creatorEarned || 0)} EFY</strong></div>
          </div>
          <div className="summary-row">
            <span className="summary-icon emerald"><ArrowDownLeft size={14} /></span>
            <div className="meta"><span>P2P received</span><strong>{formatEfy(data.summary.p2pIn)} EFY</strong></div>
          </div>
          <div className="summary-row">
            <span className="summary-icon rose"><Send size={14} /></span>
            <div className="meta"><span>P2P sent</span><strong>{formatEfy(data.summary.p2pOut)} EFY</strong></div>
          </div>
          <div className="summary-divider" />
          <div className="summary-row">
            <span className="summary-icon"><ArrowUpCircle size={14} /></span>
            <div className="meta"><span>Withdrawn</span><strong>{formatEfy(data.summary.withdrawn)} EFY</strong></div>
          </div>
          {Number(data.summary.pendingDeposits || 0) > 0 && (
            <div className="summary-row" style={{ borderTop: 0, paddingTop: 0 }}>
              <span className="summary-icon gold"><ArrowDownCircle size={14} /></span>
              <div className="meta"><span>Deposits awaiting approval</span><strong>{formatEfy(data.summary.pendingDeposits)} EFY</strong></div>
            </div>
          )}
          <div className="summary-row" style={{ borderTop: 0, paddingTop: 0 }}>
            <span className="summary-icon"><Lock size={13} /></span>
            <div className="meta"><span>Fees paid · {data.settings.platformFeePercent.toFixed(2)}% split</span><strong>{formatEfy(data.summary.feesPaid)} EFY</strong></div>
          </div>
        </div>
      </div>

      <div className="wallet-actions-grid" style={{ marginTop: 14 }}>
        <button
          type="button"
          className="wallet-action-tile gold"
          onClick={() => {
            if (disabledDeposit) {
              toast('Deposits are paused by the finance team.', 'warning');
              return;
            }
            if (depositServices.length === 0) {
              toast('No deposit service is enabled right now.', 'warning');
              return;
            }
            openAction('deposit');
          }}
        >
          <span className="tile-icon"><ArrowDownCircle size={16} /></span>
          <strong>Deposit EFY</strong>
          <span>
            {disabledDeposit
              ? 'Paused by platform'
              : readyDepositNames.length > 0
                ? readyDepositNames.slice(0, 3).join(' · ')
                : depositServices.length > 0
                  ? 'Details pending'
                  : 'No service enabled'}
          </span>
        </button>
        <button type="button" className={cx('wallet-action-tile', creatorActionsLocked && 'is-locked')} onClick={() => openAction('send')}>
          <span className="tile-icon">{creatorActionsLocked ? <Lock size={16} /> : <Send size={16} />}</span>
          <strong>Send EFY</strong>
          <span>{creatorActionsLocked ? 'Verified creators only' : 'Address, username, or ID'}</span>
        </button>
        <button type="button" className={cx('wallet-action-tile rose', creatorActionsLocked && 'is-locked')} onClick={() => openAction('withdraw')}>
          <span className="tile-icon">{creatorActionsLocked ? <Lock size={16} /> : <ArrowUpCircle size={16} />}</span>
          <strong>Withdraw</strong>
          <span>{creatorActionsLocked ? 'Verified creators only' : disabledWithdraw ? 'Kill-switch active' : `Min ${formatEfy(withdrawalMin)} EFY`}</span>
        </button>
      </div>

      {creatorActionsLocked && (
        <div className="admin-banner" style={{ marginTop: 14 }}>
          <BadgeCheck size={15} />
          <div>
            <strong>Sirf deposit option available hai</strong>
            <span>Send aur Withdraw sirf verified (monetized) creators ke liye on hote hain. Deposit abhi bhi open hai — creator verification approve hone par Send aur Withdraw unlock ho jayenge.</span>
          </div>
        </div>
      )}

      {disabledWithdraw && !creatorActionsLocked && (
        <div className="admin-banner" style={{ marginTop: 14 }}>
          <Lock size={15} />
          <div>
            <strong>Withdrawals are paused by the finance team</strong>
            <span>The platform kill-switch is active. Deposits and P2P remain available; queued payouts resume when finance re-enables withdrawals.</span>
          </div>
        </div>
      )}

      <div className="wallet-main-grid" style={{ marginTop: 16 }}>
        <div className="card">
          <div className="card-head" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3>Transaction ledger</h3>
              <p className="sub">{transactions.length} entries · immutable Tx IDs</p>
            </div>
            <div className="tx-filters">
              {FILTERS.map((filter) => (
                <button
                  key={filter.key || 'all'}
                  type="button"
                  className={cx('chip', txFilter === filter.key && 'active')}
                  onClick={() => setTxFilter(filter.key)}
                >
                  {filter.label}
                </button>
              ))}
            </div>
          </div>

          {txLoading ? (
            <div className="col center" style={{ padding: 50 }}><Spinner /></div>
          ) : transactions.length === 0 ? (
            <EmptyState icon={Wallet} title="No ledger entries yet">
              {txFilter ? 'No transactions match that filter.' : 'Watch a rewarded ad or receive EFY to start your ledger.'}
            </EmptyState>
          ) : (
            <>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th>Type</th><th>Transaction ID</th><th>Amount</th><th>Fee</th><th>Status</th><th>Time</th></tr>
                  </thead>
                  <tbody>
                    {transactions.map((tx) => {
                      const credit = CREDIT_TYPES.includes(tx.type);
                      return (
                        <tr key={tx.id}>
                          <td>
                            <div className="tx-type">
                              <span className={cx('tx-type-icon', tx.type === 'ad_reward' || tx.type === 'welcome_bonus' ? 'gold' : credit ? 'in' : 'out')}>
                                <TxIcon type={tx.type} />
                              </span>
                              <div>
                                <span className="table-title">{TX_LABELS[tx.type] || tx.type}</span>
                                <div className="table-sub">{tx.counterpartyLabel ? `${tx.counterpartyLabel} · ` : ''}{tx.note || 'Earnify ledger entry'}</div>
                              </div>
                            </div>
                          </td>
                          <td className="tx-id">{shortId(tx.id)}</td>
                          <td>
                            <div className={cx('tx-amount', credit ? 'in' : 'out')}>
                              {signedAmount(tx.type, tx.amount)}
                              <small>EFY</small>
                            </div>
                          </td>
                          <td className="mono fs-10">{formatEfy(tx.fee)}</td>
                          <td><span className={cx('badge', statusTone(tx.status))}>{tx.status}</span></td>
                          <td className="tx-date">{timeAgo(tx.createdAt)}<div className="table-sub">{formatDateTime(tx.createdAt)}</div></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {txHasMore && (
                <div className="row center" style={{ padding: 14 }}>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={txMore} onClick={() => loadTx(txPage + 1, txFilter, { append: true })}>
                    {txMore ? <><Spinner /> Loading</> : <>Load more entries <ChevronRight size={13} /></>}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <aside className="wallet-aside">
          <div className="card dual-otp-card">
            <div className="dual-otp-head">
              <span className="icon"><ShieldCheck size={16} /></span>
              <div>
                <strong>Dual OTP verification</strong>
                <span>Gmail required for withdraw · mobile optional for now</span>
              </div>
            </div>
            <div className="channel-row">
              <span className="ch-icon"><Smartphone size={12} /></span>
              <div className="ch-meta"><strong>Mobile number</strong><span>{dualOtp.mobile || 'Not linked'}</span></div>
              {dualOtp.mobileVerified
                ? <span className="channel-ok"><BadgeCheck size={12} /> Verified</span>
                : <span className="badge badge-amber no-dot">Optional</span>}
            </div>
            <div className="channel-row">
              <span className="ch-icon"><Mail size={12} /></span>
              <div className="ch-meta"><strong>Gmail address</strong><span>{dualOtp.email || 'Not linked'}</span></div>
              {dualOtp.emailVerified
                ? <span className="channel-ok"><BadgeCheck size={12} /> Verified</span>
                : <span className="badge badge-amber no-dot">Pending</span>}
            </div>
            <Link to="/settings" className="btn btn-ghost btn-sm btn-block" style={{ marginTop: 10 }}>Manage security</Link>
          </div>

          <div className="card wallet-quick">
            <div className="row between">
              <strong className="fs-12">Quick send</strong>
              <Link to="/messages" className="fs-10 muted">Messages</Link>
            </div>
            {contacts.length === 0 ? (
              <p className="fs-10 muted" style={{ marginTop: 8, lineHeight: 1.6 }}>No recent conversations yet. Find creators in Messages to start a P2P chat.</p>
            ) : (
              contacts.map((contact) => (
                <div key={contact.user.id} className="quick-contact">
                  <Avatar src={contact.user.avatarUrl} name={contact.user.displayName} color={contact.user.avatarColor} size="sm" />
                  <div className="meta">
                    <strong>{contact.user.displayName}</strong>
                    <span>@{contact.user.username}</span>
                  </div>
                  <button type="button" onClick={() => openAction('send', `@${contact.user.username}`)}>Send EFY</button>
                </div>
              ))
            )}
          </div>

          <div className="card card-pad">
            <h4 className="fs-12 row gap-6"><Info size={13} /> Ledger guarantees</h4>
            <ul className="watch-info-list" style={{ marginTop: 8 }}>
              <li><Check size={12} /><span>Balances are stored as exact NUMERIC(20,8) and every movement is double-entry recorded.</span></li>
              <li><Check size={12} /><span>P2P sends lock both wallets with row-level locking inside one transaction.</span></li>
              <li><Check size={12} /><span>Withdrawals respect the admin kill-switch at request time, not just in the UI.</span></li>
            </ul>
          </div>
        </aside>
      </div>

      <Modal
        open={Boolean(action)}
        onClose={closeAction}
        title={actionMeta.title}
        subtitle={actionMeta.subtitle}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={closeAction} disabled={busy}>Cancel</button>
            <button
              type="submit"
              form="wallet-action-form"
              className={cx('btn', action === 'deposit' ? 'btn-gold' : action === 'withdraw' ? 'btn-danger' : 'btn-primary')}
              disabled={busy || (action === 'withdraw' && (disabledWithdraw || withdrawDetailsMissing)) || depositBlocked || belowMin}
            >
              {busy ? <><Spinner /> Processing…</> : actionMeta.cta}
            </button>
          </>
        }
      >
        <form id="wallet-action-form" className="col gap-12" onSubmit={submitAction}>
          {action === 'deposit' && disabledDeposit && (
            <div className="admin-banner"><Lock size={14} /><div><strong>Deposits are paused by the finance team</strong><span>New deposit requests are blocked until finance re-enables them.</span></div></div>
          )}
          {action === 'withdraw' && disabledWithdraw && (
            <div className="admin-banner"><Lock size={14} /><div><strong>Withdrawals are paused</strong><span>The finance kill-switch blocks new payout requests at the API.</span></div></div>
          )}

          {action === 'send' && (
            <>
              <div className="send-recipient-tabs">
                {[['username', 'Username'], ['address', 'EFY address'], ['userid', 'User ID']].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={recipientMode === key ? 'active' : ''}
                    onClick={() => setRecipientMode(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="field">
                <label className="field-label" htmlFor="wallet-recipient">
                  {recipientMode === 'username' ? 'Username or @handle' : recipientMode === 'address' ? 'EFY wallet address' : 'Earnify user ID'}
                </label>
                <input
                  id="wallet-recipient"
                  className="input"
                  value={recipient}
                  onChange={(event) => setRecipient(event.target.value)}
                  placeholder={recipientMode === 'username' ? '@novalee' : recipientMode === 'address' ? 'efy…' : 'UUID'}
                  autoComplete="off"
                />
                {quoting && <span className="fs-9 muted"><Spinner /> Resolving wallet…</span>}
                {quote && !quoting && (
                  <div className="quote-box">
                    <div className="quote-row"><span>Recipient</span><strong>@{quote.username}</strong></div>
                    <div className="quote-row"><span>Address</span><strong style={{ maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis' }}>{quote.address}</strong></div>
                    <div className="quote-row total"><span>Transfer fee</span><strong>0.00 EFY</strong></div>
                  </div>
                )}
              </div>
            </>
          )}

          {(action === 'withdraw' || action === 'deposit') && (
            <div className="field">
              <span className="field-label">{action === 'deposit' ? 'Send payment to' : 'Receive payout via'}</span>
              {activeServices.length === 0 ? (
                <div className="admin-banner" style={{ marginTop: 0 }}>
                  <Info size={14} />
                  <div>
                    <strong>No payment service available</strong>
                    <span>Admin ne abhi {action === 'deposit' ? 'deposit' : 'withdrawal'} ke liye koi service enable nahi ki.</span>
                  </div>
                </div>
              ) : (
                <div className="pay-service-grid">
                  {activeServices.map((service) => {
                    const Icon = service.kind === 'mobile_wallet' ? Smartphone : Wallet;
                    const pending = action === 'deposit' && !service.ready;
                    return (
                      <button
                        key={service.id}
                        type="button"
                        className={cx('pay-service-option', serviceId === service.id && 'active')}
                        onClick={() => setServiceId(service.id)}
                      >
                        <span className="pay-service-icon"><Icon size={15} /></span>
                        <span className="pay-service-copy">
                          <strong>{service.name}</strong>
                          <small>
                            {pending
                              ? 'Account details pending'
                              : action === 'deposit'
                                ? 'Manual transfer + approval'
                                : 'Payout after review'}
                          </small>
                        </span>
                        {serviceId === service.id && <Check size={14} />}
                      </button>
                    );
                  })}
                </div>
              )}
              {action === 'deposit' && selectedService && (
                selectedService.ready ? (
                  <div className="pay-details-box" style={{ marginTop: 8 }}>
                    <div className="pay-details-head">
                      <span>Payment details · {selectedService.name}</span>
                      <span className="pay-service-tag">Manual verification</span>
                    </div>
                    <div className="pay-detail-row">
                      <span>Account title</span>
                      <strong>{selectedService.accountTitle}</strong>
                      <button
                        type="button"
                        className="copy-btn"
                        onClick={() => copyServiceDetail('Account title', selectedService.accountTitle)}
                        aria-label="Copy account title"
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                    <div className="pay-detail-row">
                      <span>Account number</span>
                      <strong>{selectedService.accountNumber}</strong>
                      <button
                        type="button"
                        className="copy-btn"
                        onClick={() => copyServiceDetail('Account number', selectedService.accountNumber)}
                        aria-label="Copy account number"
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                    {selectedService.instructions && (
                      <p className="fs-9 muted" style={{ lineHeight: 1.6, margin: 0 }}>{selectedService.instructions}</p>
                    )}
                  </div>
                ) : (
                  <div className="admin-banner">
                    <Info size={14} />
                    <div>
                      <strong>Account details pending</strong>
                      <span>{selectedService.name} admin ne abhi setup nahi ki. Doosri service choose karein.</span>
                    </div>
                  </div>
                )
              )}
            </div>
          )}

          <div className="amount-field" style={{ marginTop: 0 }}>
            <label htmlFor="wallet-amount">
              <span>Amount</span>
              <span className="fs-9 muted">
                {action === 'withdraw'
                  ? `Available ${formatEfy(data.wallet.balance)} EFY · Min ${formatEfy(withdrawalMin)} EFY`
                  : `Available ${formatEfy(data.wallet.balance)} EFY`}
              </span>
            </label>
            <div className="amount-input-wrap">
              <input
                id="wallet-amount"
                inputMode="decimal"
                placeholder={action === 'withdraw' ? String(withdrawalMin) : '0.00'}
                value={amount}
                onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ''))}
                autoComplete="off"
              />
              <span className="unit">EFY</span>
              <button type="button" className="fs-9 gold-text" onClick={() => setAmount(String(data.wallet.balance))}>Max</button>
            </div>
          </div>

          {belowMin && (
            <div className="admin-banner">
              <Lock size={14} />
              <div>
                <strong>Below the withdrawal minimum</strong>
                <span>Withdrawals stay locked until you reach {formatEfy(withdrawalMin)} EFY.</span>
              </div>
            </div>
          )}

          {action === 'deposit' && (
            <>
              <div className="field">
                <label className="field-label" htmlFor="wallet-sender">Sender account / mobile (optional)</label>
                <input
                  id="wallet-sender"
                  className="input"
                  value={senderAccount}
                  maxLength={80}
                  onChange={(event) => setSenderAccount(event.target.value)}
                  placeholder="0300xxxxxxx ya apna account number"
                  autoComplete="off"
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="wallet-reference">Transaction ID / reference (optional)</label>
                <input
                  id="wallet-reference"
                  className="input"
                  value={reference}
                  maxLength={120}
                  onChange={(event) => setReference(event.target.value)}
                  placeholder="TID / bank reference"
                  autoComplete="off"
                />
              </div>
              <p className="fs-9 muted" style={{ lineHeight: 1.6, margin: 0 }}>
                Pehle apni payment app se amount transfer karein, phir ye request submit karein. Admin verify karke EFY credit karega.
              </p>
            </>
          )}

          {action === 'withdraw' && selectedService && (
            <>
              <div className="field">
                <label className="field-label" htmlFor="wallet-payout">Your {selectedService.name} account / IBAN</label>
                <input
                  id="wallet-payout"
                  className="input"
                  value={payoutAccount}
                  maxLength={100}
                  onChange={(event) => setPayoutAccount(event.target.value)}
                  placeholder={selectedService.kind === 'bank' ? 'IBAN / account number' : '0300xxxxxxx'}
                  autoComplete="off"
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="wallet-title">Account title</label>
                <input
                  id="wallet-title"
                  className="input"
                  value={accountTitle}
                  maxLength={80}
                  onChange={(event) => setAccountTitle(event.target.value)}
                  placeholder="Registered name"
                  autoComplete="off"
                />
              </div>
            </>
          )}

          {action === 'send' && (
            <div className="field">
              <label className="field-label" htmlFor="wallet-note">Note (optional)</label>
              <input
                id="wallet-note"
                className="input"
                value={note}
                maxLength={140}
                onChange={(event) => setNote(event.target.value)}
                placeholder="What is this for?"
              />
            </div>
          )}

          <p className="fs-9 muted" style={{ lineHeight: 1.65 }}>
            Amounts use 8-decimal EFY precision. The server validates limits, balances, and platform controls again — the UI is never the source of truth.
          </p>
        </form>
      </Modal>
    </div>
  );
}
