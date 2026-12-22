import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, BadgeCheck, Bell, BookOpen, Check, FileText, Info, KeyRound, LogOut, Mail, Megaphone, Palette, PlayCircle,
  Scale, ShieldCheck, Smartphone, Sparkles, Trash2, Zap,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { openNativeNotificationSettings } from '../lib/nativeApp.js';
import { Modal, PageHead, Spinner, SwitchRow } from '../components/ui.jsx';
import { cx } from '../lib/format.js';
import {
  isNetworkAdsReady, loadNetworkAdScripts, setAdConsent, useAdConsent, useNetworkAdsConfig,
} from '../lib/networkAds.js';

const THEMES = [
  { key: 'light', label: 'Light', desc: 'Warm paper, soft contrast' },
  { key: 'amoled', label: 'AMOLED', desc: 'True black, battery saver' },
];

const SECTIONS = [
  { key: 'appearance', label: 'Appearance', icon: Palette },
  { key: 'playback', label: 'Playback & ads', icon: PlayCircle },
  { key: 'safety', label: 'Content safety', icon: ShieldCheck },
  { key: 'security', label: 'Verification', icon: KeyRound },
  { key: 'session', label: 'Account & session', icon: LogOut },
  { key: 'privacy', label: 'Privacy & data', icon: FileText },
];

function ThemePreview({ theme }) {
  return (
    <span className={`theme-preview ${theme}`}>
      <span className="tp-side">
        <span className="tp-dot" />
        <span className="tp-bar" style={{ width: '80%' }} />
        <span className="tp-bar" style={{ width: '64%' }} />
        <span className="tp-bar" style={{ width: '72%' }} />
      </span>
      <span className="tp-main">
        <span className="tp-bar" style={{ width: '52%' }} />
        <span className="tp-card" />
        <span className="tp-bar" style={{ width: '86%' }} />
      </span>
    </span>
  );
}

export function Settings() {
  const { user, me, settings, loading, updatePrefs, logout, forgetSavedAccount, toast, pushStatus, enablePush, sendTestPush } = useApp();
  const networkAds = useNetworkAdsConfig();
  const adConsent = useAdConsent();
  const navigate = useNavigate();
  const [meta, setMeta] = useState(null);
  const [savedAt, setSavedAt] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [searchParams] = useSearchParams();
  const sectionParam = searchParams.get('section');
  const sections = pushStatus?.native
    ? [...SECTIONS, { key: 'notifications', label: 'Notifications', icon: Bell }]
    : SECTIONS;
  const [activeSection, setActiveSection] = useState(
    () => (sections.some((section) => section.key === sectionParam) ? sectionParam : 'appearance'),
  );

  useEffect(() => {
    api.get('/settings').then(setMeta).catch(() => {});
  }, []);

  const markSaved = () => setSavedAt(Date.now());

  const change = async (patch) => {
    try {
      await updatePrefs(patch);
      markSaved();
    } catch {
      /* context rolls back and toasts */
    }
  };

  const selectSection = (key) => {
    setActiveSection(key);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const platform = meta?.platform;
  const dualOtp = meta?.dualOtp || me?.dualOtp || {};
  const fullyVerified = Boolean(dualOtp.fullyVerified ?? user?.dualOtpVerified);

  const signOut = async () => {
    setLoggingOut(true);
    await logout();
    navigate('/auth', { replace: true });
  };

  const openDelete = () => {
    setDeletePassword('');
    setDeleteConfirm('');
    setDeleteError('');
    setDeleteOpen(true);
  };

  const closeDelete = () => {
    if (deleting) return;
    setDeleteOpen(false);
  };

  const submitDelete = async () => {
    if (deleteConfirm.trim() !== 'DELETE' || !deletePassword) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api.delete('/users/me', { password: deletePassword, confirmation: 'DELETE' });
      forgetSavedAccount(user.username);
      setDeleteOpen(false);
      setLoggingOut(true);
      await logout();
      toast('Account deleted permanently. Your data has been removed.', 'success');
      navigate('/auth', { replace: true });
    } catch (error) {
      setDeleteError(error.message || 'Could not delete the account.');
    } finally {
      setDeleting(false);
    }
  };

  if (loading || !user) {
    return <div className="page"><div className="col center" style={{ padding: 120 }}><Spinner /></div></div>;
  }

  return (
    <div className="page">
      <PageHead
        eyebrow={<span className="eyebrow"><Sparkles size={12} /> Preferences</span>}
        title="Settings &amp; Appearance"
        sub="Tune how Earnify looks, how much data video uses, how rewarded ads pace, and what content you can see."
        actions={
          savedAt > 0 && <span className="badge badge-emerald"><Check size={10} /> Saved</span>
        }
      />

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {sections.map((section) => {
            const Icon = section.icon;
            return (
              <button key={section.key} type="button" className={cx(section.key === activeSection && 'active')} onClick={() => selectSection(section.key)}>
                <Icon size={15} /> {section.label}
              </button>
            );
          })}
        </nav>

        <div className="settings-main">
          {activeSection === 'appearance' && (
          <section className="card settings-section">
            <div className="card-head">
              <div>
                <h3><Palette size={14} /> Appearance</h3>
                <p className="sub">Theme choice is saved to your account and applied instantly.</p>
              </div>
            </div>
            <div className="settings-form">
              <div className="theme-options">
                {THEMES.map((theme) => (
                  <button
                    key={theme.key}
                    type="button"
                    className={cx('theme-option', settings.theme === theme.key && 'active')}
                    onClick={() => change({ theme: theme.key })}
                  >
                    <ThemePreview theme={theme.key} />
                    <span className="label">
                      {theme.label}
                      <span className="check"><Check size={13} /></span>
                    </span>
                    <span className="desc">{theme.desc}</span>
                  </button>
                ))}
              </div>
              <SwitchRow
                title="Reduce motion"
                description="Turns off parallax, floats, and longer transitions while keeping essential feedback."
                checked={Boolean(settings.reducedMotion)}
                onChange={(value) => change({ reducedMotion: value })}
              />
              <SwitchRow
                title="Data saver"
                description="Videos load on tap instead of autoplaying. Great for metered connections."
                checked={Boolean(settings.dataSaver)}
                onChange={(value) => change({ dataSaver: value })}
              />
            </div>
          </section>
          )}

          {activeSection === 'playback' && (
          <section className="card settings-section">
            <div className="card-head">
              <div>
                <h3><PlayCircle size={14} /> Playback &amp; rewarded ads</h3>
                <p className="sub">Pacing controls how many reels play between rewarded drops.</p>
              </div>
              <span className={cx('badge', platform?.phase1Enabled && platform?.phase2Enabled ? 'badge-emerald' : 'badge-amber')}>
                {platform ? platform.phase1Enabled && platform.phase2Enabled ? 'Engine live' : 'Engine paused' : 'Loading'}
              </span>
            </div>
            <div className="settings-form">
              <div>
                <span className="field-label">Ad gap</span>
                <p className="settings-note" style={{ marginTop: 8 }}>
                  Admin panel controls the ad gap: one rewarded ad after every <strong>{platform?.adInterval ?? '—'}</strong> reel{(platform?.adInterval ?? 1) === 1 ? '' : 's'}.
                </p>
              </div>
              <div className="switch-row" style={{ padding: 0 }}>
                <div className="switch-copy">
                  <strong><Zap size={12} /> Continuous ads</strong>
                  <span>
                    {platform
                      ? platform.continuousAdsEnabled
                        ? 'Enabled by the platform. Start continuous mode from Reels.'
                        : 'Admin disabled continuous ads. Cadence pacing applies.'
                      : 'Checking platform controls…'}
                  </span>
                  {platform && !platform.continuousAdsEnabled && <span className="locked">Platform-controlled</span>}
                </div>
                <span className={cx('badge', platform?.continuousAdsEnabled ? 'badge-gold' : 'badge-muted')}>
                  {platform?.continuousAdsEnabled ? 'Available' : 'Off'}
                </span>
              </div>
              <div className="quote-box" style={{ margin: 0 }}>
                <div className="quote-row"><span>Daily rewarded quota</span><strong>{platform?.dailyPhase2Quota ?? '—'} ads</strong></div>
                <div className="quote-row"><span>Ad gap (reels between ads)</span><strong>{platform?.adInterval ?? '—'} reel{platform?.adInterval === 1 ? '' : 's'}</strong></div>
                <div className="quote-row"><span>Reward fee split</span><strong>{platform ? platform.platformFeePercent.toFixed(2) : '—'}%</strong></div>
                <div className="quote-row total"><span>Quota resets</span><strong>Midnight server time</strong></div>
              </div>
              <p className="settings-note">
                When phases are off or your quota is reached, Watch &amp; Earn falls back to normal reels automatically. You keep watching — no dead ends.
              </p>
            </div>
          </section>
          )}

          {activeSection === 'safety' && (
          <section className="card settings-section">
            <div className="card-head">
              <div>
                <h3><ShieldCheck size={14} /> Content safety</h3>
                <p className="sub">Sensitive content stays behind an explicit opt-in and platform gate.</p>
              </div>
            </div>
            <div className="settings-body">
              <SwitchRow
                title="Show 18+ content"
                description="Only applies if the platform adult blocker is switched off by a moderator."
                checked={Boolean(settings.allowAdultContent)}
                onChange={(value) => change({ allowAdultContent: value })}
                disabled={Boolean(platform?.adultBlockerEnabled)}
                lockedNote={platform?.adultBlockerEnabled ? 'Adult blocker is ON platform-wide. This preference is saved but has no effect until moderators disable the blocker.' : undefined}
              />
              <div className="row gap-8 fs-10 muted" style={{ padding: '12px 0 4px', lineHeight: 1.6 }}>
                <Info size={13} style={{ flex: 'none', marginTop: 2 }} />
                <span>
                  Earnify displays safety labels on flagged videos and never serves 18+ content to signed-out or restricted accounts. Reports are reviewed by moderators with full audit trails.
                </span>
              </div>
            </div>
          </section>
          )}

          {activeSection === 'security' && (
          <section className="card settings-section">
            <div className="card-head">
              <div>
                <h3><KeyRound size={14} /> OTP verification</h3>
                <p className="sub">Gmail verification unlocks wallets and withdrawals. Mobile SMS verification is currently off.</p>
              </div>
              <span className={cx('badge', fullyVerified ? 'badge-emerald' : 'badge-amber')}>
                {fullyVerified ? 'Fully verified' : 'Verification incomplete'}
              </span>
            </div>
            <div className="settings-body">
              <div className="channel-row">
                <span className="ch-icon"><Smartphone size={12} /></span>
                <div className="ch-meta">
                  <strong>Mobile number</strong>
                  <span>{dualOtp.mobile || user.mobile || 'Not linked'}</span>
                </div>
                {dualOtp.mobileVerified
                  ? <span className="channel-ok"><BadgeCheck size={12} /> Verified</span>
                  : <span className="badge badge-amber no-dot">Optional</span>}
              </div>
              <div className="channel-row">
                <span className="ch-icon"><Mail size={12} /></span>
                <div className="ch-meta">
                  <strong>Gmail address</strong>
                  <span>{dualOtp.email || user.email}</span>
                </div>
                {dualOtp.emailVerified
                  ? <span className="channel-ok"><BadgeCheck size={12} /> Verified</span>
                  : <span className="badge badge-amber no-dot">Pending</span>}
              </div>
              <div className="quote-box">
                <div className="quote-row"><span>Withdrawal status</span><strong>{platform ? platform.withdrawalEnabled ? 'Enabled' : 'Paused by finance' : '—'}</strong></div>
                <div className="quote-row"><span>Deposits</span><strong>{platform || meta ? (platform?.depositEnabled ?? meta?.sandboxDeposits) ? 'Enabled' : 'Paused by finance' : '—'}</strong></div>
                <div className="quote-row total"><span>OTP codes</span><strong>Hashed + expiring</strong></div>
              </div>
              <div className="row gap-8 fs-10 muted" style={{ lineHeight: 1.65 }}>
                <ShieldCheck size={13} style={{ flex: 'none', marginTop: 2 }} />
                <span>OTP verification is enforced server-side. Passwords are stored with bcrypt and sessions use HttpOnly cookies — no tokens are kept in localStorage.</span>
              </div>
            </div>
          </section>
          )}

          {activeSection === 'notifications' && pushStatus?.native && (
          <section className="card settings-section">
            <div className="card-head">
              <div>
                <h3><Bell size={14} /> Notifications</h3>
                <p className="sub">Messages, gifts aur live alerts phone par pane ke liye notifications ON rakhein.</p>
              </div>
              <span className={cx('badge', pushStatus.permission === 'granted' && pushStatus.registered ? 'badge-emerald' : 'badge-amber')}>
                {pushStatus.permission === 'granted'
                  ? (pushStatus.registered ? 'Registered' : 'Permission ON')
                  : pushStatus.permission === 'denied' ? 'Blocked' : 'Not enabled'}
              </span>
            </div>
            <div className="settings-form">
              <div className="quote-box" style={{ margin: 0 }}>
                <div className="quote-row"><span>Phone permission</span><strong>{pushStatus.permission === 'granted' ? 'Allowed' : pushStatus.permission === 'denied' ? 'Blocked in settings' : pushStatus.permission === 'prompt' ? 'Not asked yet' : 'Checking…'}</strong></div>
                <div className="quote-row"><span>This device on server</span><strong>{pushStatus.registered ? `Yes · ${pushStatus.tokens} device${pushStatus.tokens === 1 ? '' : 's'}` : 'No'}</strong></div>
                <div className="quote-row"><span>Push service</span><strong>{pushStatus.configured ? 'Ready' : 'Not configured'}</strong></div>
                <div className="quote-row total"><span>Device token</span><strong>{pushStatus.token ? 'Received' : 'Waiting…'}</strong></div>
              </div>
              {pushStatus.error && <p className="settings-note" style={{ color: 'var(--danger, #b42318)' }}>Last error: {pushStatus.error}</p>}
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-primary" disabled={pushStatus.busy} onClick={() => enablePush()}>
                  {pushStatus.permission === 'granted' ? 'Re-register this device' : 'Enable notifications'}
                </button>
                <button type="button" className="btn" disabled={pushStatus.busy || !pushStatus.registered} onClick={() => sendTestPush()}>
                  {pushStatus.busy ? 'Working…' : 'Send test notification'}
                </button>
                {pushStatus.permission === 'denied' && (
                  <button type="button" className="btn" disabled={pushStatus.busy} onClick={() => openNativeNotificationSettings()}>
                    Open phone settings
                  </button>
                )}
              </div>
              <p className="settings-note">
                Agar permission Blocked hai to phone ki Settings → Apps → Earnify → Notifications me allow karein, phir app par wapas aayein. Test notification phone ke notification shade me aayegi.
              </p>
            </div>
          </section>
          )}

          {activeSection === 'session' && (
          <section className="card settings-section">
            <div className="card-head">
              <div>
                <h3><LogOut size={14} /> Account &amp; session</h3>
                <p className="sub">Signed in as @{user.username}</p>
              </div>
            </div>
            <div className="settings-form">
              <div className="row between">
                <div>
                  <strong className="fs-12">{user.displayName}</strong>
                  <p className="fs-10 muted">{user.email} · {user.accountType === 'creator' ? 'Creator' : 'Member'} · {user.roleLabel || user.role}</p>
                </div>
                <AvatarBadge user={user} />
              </div>
              <div className="row wrap gap-7">
                <Link to={`/u/${user.username}`} className="btn btn-ghost btn-sm">Public profile</Link>
                <button type="button" className="btn btn-danger btn-sm" onClick={signOut} disabled={loggingOut}>
                  {loggingOut ? <><Spinner /> Signing out…</> : <><LogOut size={13} /> Sign out</>}
                </button>
              </div>
              <p className="settings-note">Signing out revokes the HttpOnly session cookie on this device only.</p>
            </div>
          </section>
          )}

          {activeSection === 'privacy' && (
          <>
          {isNetworkAdsReady(networkAds) && (
          <section className="card settings-section">
            <div className="card-head">
              <div>
                <h3><Megaphone size={14} /> Ad preferences</h3>
                <p className="sub">Third-party ads by default on rehte hain; yahan se band ya on kar sakte hain.</p>
              </div>
            </div>
            <div className="settings-body">
              <div className="ad-pref-row">
                <div>
                  <strong>{adConsent === 'granted' ? 'Ads allowed' : 'Third-party ads off'}</strong>
                  <span>
                    {adConsent === 'granted'
                      ? 'Third-party ads dikh rahe hain. Band karna ho to Turn off dabayein.'
                      : 'Allow karne par feed, post aur Explore me ads dikhenge.'}
                  </span>
                </div>
                <div className="row gap-7">
                  {adConsent !== 'granted' && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => { setAdConsent('granted'); loadNetworkAdScripts(networkAds); }}
                    >
                      Allow ads
                    </button>
                  )}
                  {adConsent !== 'denied' && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdConsent('denied')}>
                      Turn off
                    </button>
                  )}
                </div>
              </div>
              <p className="settings-note">Details: <Link to="/cookies">Cookie &amp; Advertising Policy</Link>.</p>
            </div>
          </section>
          )}
          <section className="card settings-section">
            <div className="card-head">
              <div>
                <h3><FileText size={14} /> Legal documents</h3>
                <p className="sub">The rules that apply when you use Earnify, and what we do with your data.</p>
              </div>
            </div>
            <div className="settings-body">
              <div className="settings-legal-links">
                <Link to="/privacy" className="settings-legal-link">
                  <ShieldCheck size={15} />
                  <span><strong>Privacy Policy</strong><em>What we collect, how it is used and your choices.</em></span>
                </Link>
                <Link to="/terms" className="settings-legal-link">
                  <Scale size={15} />
                  <span><strong>Terms of Service</strong><em>Account rules, EFY rewards, content licence and liability.</em></span>
                </Link>
                <Link to="/guidelines" className="settings-legal-link">
                  <BookOpen size={15} />
                  <span><strong>Community Guidelines</strong><em>What is allowed, what gets removed and how to report.</em></span>
                </Link>
                <Link to="/cookies" className="settings-legal-link">
                  <Megaphone size={15} />
                  <span><strong>Cookie &amp; Advertising Policy</strong><em>Cookies, local storage, Google ads and your ad choice.</em></span>
                </Link>
                <Link to="/contact" className="settings-legal-link">
                  <Mail size={15} />
                  <span><strong>Contact &amp; About</strong><em>Support, reports, privacy requests and about Earnify.</em></span>
                </Link>
              </div>
              <p className="settings-note">Questions about privacy or a takedown request? Email jahanzaibrajput48@gmail.com.</p>
            </div>
          </section>

          <section className="card settings-section settings-danger">
            <div className="card-head">
              <div>
                <h3><Trash2 size={14} /> Delete account</h3>
                <p className="sub">Permanently remove your Earnify account and personal data.</p>
              </div>
            </div>
            <div className="settings-body">
              <div className="settings-danger-box">
                <AlertTriangle size={15} />
                <div>
                  <strong>This cannot be undone.</strong>
                  <p>Deleting your account removes your profile, posts, reels, stories, messages, follows, wallet balance, EFY transaction history and preferences. Your active sessions are signed out on every device.</p>
                </div>
              </div>
              <div className="row wrap gap-7">
                <button type="button" className="btn btn-danger btn-sm" onClick={openDelete}>
                  <Trash2 size={13} /> Delete my account
                </button>
              </div>
              <p className="settings-note">The official platform admin account cannot be deleted from here.</p>
            </div>
          </section>
          </>
          )}

          <Modal
            open={deleteOpen}
            onClose={closeDelete}
            title="Delete your account?"
            subtitle={`@${user.username} — this permanently removes your data and cannot be undone.`}
            size="sm"
            footer={(
              <>
                <button type="button" className="btn btn-ghost btn-sm" onClick={closeDelete} disabled={deleting}>Cancel</button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={submitDelete}
                  disabled={deleting || !deletePassword || deleteConfirm.trim() !== 'DELETE'}
                >
                  {deleting ? <><Spinner /> Deleting…</> : <><Trash2 size={13} /> Delete forever</>}
                </button>
              </>
            )}
          >
            <div className="form-stack">
              <div className="notice notice-danger">
                Your posts, wallet, messages and history will be erased immediately. There is no recovery after this step.
              </div>
              <div className="field">
                <label className="field-label" htmlFor="delete-password">Confirm your password</label>
                <input
                  id="delete-password"
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  value={deletePassword}
                  onChange={(event) => setDeletePassword(event.target.value)}
                  placeholder="Your current password"
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="delete-confirm">Type DELETE to confirm</label>
                <input
                  id="delete-confirm"
                  className="input mono"
                  value={deleteConfirm}
                  onChange={(event) => setDeleteConfirm(event.target.value)}
                  placeholder="DELETE"
                  autoComplete="off"
                />
              </div>
              {deleteError && <div className="field-error">{deleteError}</div>}
            </div>
          </Modal>
        </div>
      </div>
    </div>
  );
}

function AvatarBadge({ user }) {
  return (
    <span className="badge badge-gold no-dot" style={{ height: 24 }}>
      <Sparkles size={11} /> Lv. {user.level?.name || 'Rising'}
    </span>
  );
}
