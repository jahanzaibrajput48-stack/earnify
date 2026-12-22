import { Link } from 'react-router-dom';
import {
  BarChart3, BadgeCheck, ChevronRight, Coins, LockKeyhole, MessageCircle,
  ShieldCheck, Sparkles, UserRound,
} from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { PageHead, Spinner, SwitchRow, Toggle } from '../components/ui.jsx';
import { cx } from '../lib/format.js';

const VISIBILITY = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'followers', label: 'Followers' },
  { value: 'only_me', label: 'Only me' },
];

const DMS = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'followers', label: 'People I follow' },
  { value: 'nobody', label: 'No one' },
];

const COMMENTS = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'followers', label: 'Followers' },
  { value: 'nobody', label: 'No one' },
];

export function Accounts() {
  const { user, me, settings, loading, updatePrefs } = useApp();

  if (loading || !user) {
    return <div className="page"><div className="col center" style={{ padding: 120 }}><Spinner /></div></div>;
  }

  const change = (patch) => updatePrefs(patch).catch(() => {});
  const dualOtp = me?.dualOtp || {};
  const fullyVerified = Boolean(dualOtp.fullyVerified ?? user.dualOtpVerified);

  return (
    <div className="page">
      <PageHead
        eyebrow={<span className="eyebrow"><Sparkles size={12} /> Account hub</span>}
        title="Accounts"
        sub="Your analytics, monetization status, verification and who can see or contact you — all in one place."
      />

      <div className="accounts-grid">
        <Link to="/analytics" className="accounts-card">
          <span className="accounts-icon tone-blue"><BarChart3 size={17} /></span>
          <div className="accounts-meta">
            <strong>Analytics</strong>
            <span>Views, reach, engagement and follower growth.</span>
          </div>
          <ChevronRight size={16} className="accounts-arrow" />
        </Link>

        <Link to="/settings?section=security" className="accounts-card">
          <span className={cx('accounts-icon', fullyVerified ? 'tone-emerald' : 'tone-gold')}>
            {fullyVerified ? <BadgeCheck size={17} /> : <ShieldCheck size={17} />}
          </span>
          <div className="accounts-meta">
            <strong>Verification</strong>
            <span>{fullyVerified ? 'Mobile + Gmail verified. Monetization ready.' : 'Verify mobile and Gmail to unlock the wallet.'}</span>
          </div>
          <span className={cx('badge', fullyVerified ? 'badge-emerald' : 'badge-gold', 'no-dot')}>
            {fullyVerified ? 'Verified' : 'Pending'}
          </span>
        </Link>

        <Link to="/monetization" className="accounts-card">
          <span className="accounts-icon tone-emerald"><Coins size={17} /></span>
          <div className="accounts-meta">
            <strong>Monetization</strong>
            <span>Verification requirements, creator earnings and Live access.</span>
          </div>
          <ChevronRight size={16} className="accounts-arrow" />
        </Link>

        <Link to={`/u/${user.username}`} className="accounts-card">
          <span className="accounts-icon tone-violet"><UserRound size={17} /></span>
          <div className="accounts-meta">
            <strong>Public profile</strong>
            <span>@{user.username} · edit name, bio and avatar.</span>
          </div>
          <ChevronRight size={16} className="accounts-arrow" />
        </Link>
      </div>

      <section className="card settings-section">
        <div className="card-head">
          <div>
            <h3><LockKeyhole size={14} /> Account privacy</h3>
            <p className="sub">Choose what other members can see and how they reach you.</p>
          </div>
        </div>
        <div className="settings-body">
          <div className="switch-row" style={{ padding: 0 }}>
            <div className="switch-copy">
              <strong><LockKeyhole size={12} /> Private account</strong>
              <span>Only approved followers can see your posts.</span>
            </div>
            <Toggle checked={Boolean(settings.isPrivate)} onChange={(value) => change({ isPrivate: value })} label="Private account" />
          </div>
          <label className="account-select-row">
            <span>Who can see your following</span>
            <select className="select" value={settings.whoCanSeeFollowing || 'everyone'} onChange={(event) => change({ whoCanSeeFollowing: event.target.value })}>
              {VISIBILITY.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="account-select-row">
            <span>Who can see your saved</span>
            <select className="select" value={settings.whoCanSeeSaved || 'only_me'} onChange={(event) => change({ whoCanSeeSaved: event.target.value })}>
              {VISIBILITY.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="account-select-row">
            <span>Who can message you</span>
            <select className="select" value={settings.whoCanMessage || 'everyone'} onChange={(event) => change({ whoCanMessage: event.target.value })}>
              {DMS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="account-select-row">
            <span>Who can comment</span>
            <select className="select" value={settings.whoCanComment || 'everyone'} onChange={(event) => change({ whoCanComment: event.target.value })}>
              {COMMENTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <SwitchRow
            title="Activity status"
            description="Show when you are active in messages."
            checked={Boolean(settings.showActivity)}
            onChange={(value) => change({ showActivity: value })}
          />
          <div className="row gap-8 fs-10 muted" style={{ lineHeight: 1.6 }}>
            <MessageCircle size={13} style={{ flex: 'none', marginTop: 2 }} />
            <span>Changes save instantly and apply across the app on every device.</span>
          </div>
        </div>
      </section>
    </div>
  );
}
