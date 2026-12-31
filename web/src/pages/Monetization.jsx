import { useEffect, useState } from 'react';
import {
  BadgeCheck, Check, Coins, ShieldCheck, Sparkles, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { CoinMark } from '../components/Coin.jsx';
import { PageHead, Modal, Spinner } from '../components/ui.jsx';
import { cx, formatNumber } from '../lib/format.js';

const CREATOR_CATEGORIES = [
  'Entertainment', 'Comedy', 'Education', 'Gaming', 'Lifestyle',
  'Music', 'Fitness', 'Tech', 'News', 'Food', 'Travel', 'Other',
];

export function Monetization() {
  const { user, me, toast, refreshMe } = useApp();
  const [creatorApp, setCreatorApp] = useState(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [appBusy, setAppBusy] = useState(false);
  const [appForm, setAppForm] = useState({ fullName: '', category: 'Entertainment', socialLink: '', audience: '', pitch: '' });

  const loadCreatorApplication = async () => {
    try {
      setCreatorApp(await api.get('/users/me/creator-application'));
    } catch {
      setCreatorApp(null);
    }
  };

  useEffect(() => {
    if (!user?.id) return;
    loadCreatorApplication();
    setAppForm((current) => ({
      ...current,
      fullName: current.fullName || user.displayName || '',
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const submitCreatorApplication = async (event) => {
    event.preventDefault();
    if (appBusy) return;
    if (appForm.fullName.trim().length < 2) {
      toast('Enter the full name you want verified.', 'error');
      return;
    }
    if (appForm.pitch.trim().length < 20) {
      toast('Describe your content in at least 20 characters.', 'error');
      return;
    }
    setAppBusy(true);
    try {
      const data = await api.post('/users/me/creator-application', {
        fullName: appForm.fullName.trim(),
        category: appForm.category,
        socialLink: appForm.socialLink.trim(),
        audience: appForm.audience.trim(),
        pitch: appForm.pitch.trim(),
      });
      toast(
        data?.monetizationVerified || data?.application?.status === 'approved'
          ? 'Creator verification approved! Live unlocked.'
          : 'Verification request submitted. Our team reviews it shortly.',
      );
      setApplyOpen(false);
      await loadCreatorApplication();
      refreshMe();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAppBusy(false);
    }
  };

  const dualVerified = Boolean(me?.dualOtp?.fullyVerified ?? user?.dualOtpVerified);
  const req = creatorApp?.requirements || { minViews: 1000, minLikes: 50, minFollowers: 100, minReferrals: 5 };
  const totals = creatorApp?.totals || {
    views: user?.stats?.views || 0, likes: user?.stats?.likes || 0, followers: user?.stats?.followers || 0, referrals: 0,
  };
  const viewsPct = Math.min(100, Math.round((totals.views / Math.max(1, req.minViews)) * 100));
  const likesPct = Math.min(100, Math.round((totals.likes / Math.max(1, req.minLikes)) * 100));
  const followersPct = Math.min(100, Math.round((totals.followers / Math.max(1, req.minFollowers)) * 100));
  const referralsPct = Math.min(100, Math.round((totals.referrals / Math.max(1, req.minReferrals)) * 100));
  const requirementPct = Math.min(viewsPct, likesPct, followersPct, referralsPct);
  const eligible = Boolean(creatorApp?.eligible);
  const creatorStatus = creatorApp?.application?.status || null;
  const monetizationVerified = Boolean(creatorApp?.monetizationVerified ?? user?.monetizationVerified);
  const verificationMode = creatorApp?.verificationMode || 'auto';
  const verificationPaused = verificationMode === 'stop';
  const verificationInstant = verificationMode === 'on';

  return (
    <div className="page page-narrow">
      <PageHead
        eyebrow={<span className="eyebrow"><Sparkles size={12} /> Creator earnings</span>}
        title="Monetization"
        sub="Get verified to earn EFY from rewarded ads on your reels, unlock Live, and receive referral commission."
      />

      <div className="monetization-card" style={{ maxWidth: 640 }}>
        <div className="monetization-head">
          <span className="icon"><CoinMark size={18} /></span>
          <div>
            <strong>Monetization</strong>
            <span>
              {monetizationVerified
                ? 'Verified creator — ads and Live are unlocked'
                : verificationPaused
                  ? 'Creator verification is paused by the admin'
                  : verificationInstant
                    ? 'Verification is open — apply and get verified instantly'
                    : creatorStatus === 'pending'
                      ? 'Verification under review — you can keep posting'
                      : 'Creator verification is required to earn ad revenue and go Live'}
            </span>
          </div>
          {monetizationVerified && <BadgeCheck size={16} className="verified-tick" />}
        </div>
        <div className="monetization-progress">
          <div className="row"><span>Verification requirements</span><strong>{requirementPct}%</strong></div>
          <div className="quota-pip" style={{ height: 7 }}><span style={{ width: `${requirementPct}%` }} /></div>
        </div>
        <div className="monetization-progress" style={{ marginTop: 8 }}>
          <div className="row"><span>Total account views</span><strong>{formatNumber(totals.views)} / {formatNumber(req.minViews)}</strong></div>
          <div className="quota-pip" style={{ height: 6 }}><span style={{ width: `${viewsPct}%` }} /></div>
        </div>
        <div className="monetization-progress" style={{ marginTop: 8 }}>
          <div className="row"><span>Total likes</span><strong>{formatNumber(totals.likes)} / {formatNumber(req.minLikes)}</strong></div>
          <div className="quota-pip" style={{ height: 6 }}><span style={{ width: `${likesPct}%` }} /></div>
        </div>
        <div className="monetization-progress" style={{ marginTop: 8 }}>
          <div className="row"><span>Followers</span><strong>{formatNumber(totals.followers)} / {formatNumber(req.minFollowers)}</strong></div>
          <div className="quota-pip" style={{ height: 6 }}><span style={{ width: `${followersPct}%` }} /></div>
        </div>
        <div className="monetization-progress" style={{ marginTop: 8 }}>
          <div className="row"><span>Completed referrals</span><strong>{formatNumber(totals.referrals)} / {formatNumber(req.minReferrals)}</strong></div>
          <div className="quota-pip" style={{ height: 6 }}><span style={{ width: `${referralsPct}%` }} /></div>
        </div>
        <div className="checklist">
          <div className={cx('checklist-item', viewsPct >= 100 && 'done')}>
            <span className={cx('check', viewsPct < 100 && 'pending')}>{viewsPct >= 100 ? <Check size={10} /> : <X size={9} />}</span>
            {viewsPct >= 100 ? 'View requirement met' : `${formatNumber(Math.max(0, req.minViews - totals.views))} more views needed`}
          </div>
          <div className={cx('checklist-item', likesPct >= 100 && 'done')}>
            <span className={cx('check', likesPct < 100 && 'pending')}>{likesPct >= 100 ? <Check size={10} /> : <X size={9} />}</span>
            {likesPct >= 100 ? 'Like requirement met' : `${formatNumber(Math.max(0, req.minLikes - totals.likes))} more likes needed`}
          </div>
          <div className={cx('checklist-item', followersPct >= 100 && 'done')}>
            <span className={cx('check', followersPct < 100 && 'pending')}>{followersPct >= 100 ? <Check size={10} /> : <X size={9} />}</span>
            {followersPct >= 100 ? 'Follower requirement met' : `${formatNumber(Math.max(0, req.minFollowers - totals.followers))} more followers needed`}
          </div>
          <div className={cx('checklist-item', referralsPct >= 100 && 'done')}>
            <span className={cx('check', referralsPct < 100 && 'pending')}>{referralsPct >= 100 ? <Check size={10} /> : <X size={9} />}</span>
            {referralsPct >= 100 ? 'Referral requirement met' : `${formatNumber(Math.max(0, req.minReferrals - totals.referrals))} more referrals needed`}
          </div>
          <div className={cx('checklist-item', dualVerified && 'done')}>
            <span className={cx('check', !dualVerified && 'pending')}>{dualVerified ? <Check size={10} /> : <X size={9} />}</span>
            Dual Mobile + Gmail OTP
          </div>
        </div>
        {monetizationVerified ? (
          <span className="badge badge-emerald no-dot" style={{ marginTop: 12 }}><BadgeCheck size={11} /> Verified · monetization active</span>
        ) : creatorStatus === 'pending' ? (
          <span className="badge badge-gold no-dot" style={{ marginTop: 12 }}><ShieldCheck size={11} /> Request under review</span>
        ) : (
          <>
            {creatorStatus === 'rejected' && creatorApp?.application?.note && (
              <p className="fs-9 muted" style={{ marginTop: 10 }}>
                Last review: {creatorApp.application.note}
              </p>
            )}
            {verificationPaused && (
              <p className="fs-9 muted" style={{ marginTop: 10 }}>
                Creator verification is temporarily paused by the admin. Try again in a little while.
              </p>
            )}
            {verificationInstant && (
              <p className="fs-9 muted" style={{ marginTop: 10 }}>
                The admin has opened verification — requirements are waived and you become verified as soon as you apply.
              </p>
            )}
            {creatorApp && !eligible && !verificationPaused && (
              <p className="fs-9 muted" style={{ marginTop: 10 }}>
                Reach all four totals above to unlock the verification request.
              </p>
            )}
            <button
              type="button"
              className="btn btn-gold btn-sm btn-block"
              style={{ marginTop: 12 }}
              onClick={() => setApplyOpen(true)}
              disabled={verificationPaused || (Boolean(creatorApp) && !eligible)}
            >
              <ShieldCheck size={13} /> {verificationInstant ? 'Get verified instantly' : creatorStatus === 'rejected' ? 'Re-apply for verification' : 'Apply for creator verification'}
            </button>
          </>
        )}
      </div>

      <div className="card card-pad" style={{ maxWidth: 640, marginTop: 16 }}>
        <strong className="fs-12" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Coins size={14} /> How creators earn on Earnify
        </strong>
        <p className="fs-10 muted" style={{ marginTop: 6, lineHeight: 1.7 }}>
          Verified creators earn EFY when viewers watch rewarded ads on their reels and Live sessions.
          A 0.5% referral commission goes to the member who invited you on every ad reward. Balances sit in your
          wallet and can be sent P2P, used for boosts and gifts, or withdrawn once payout minimums are met.
        </p>
      </div>

      <Modal
        open={applyOpen}
        onClose={appBusy ? () => {} : () => setApplyOpen(false)}
        title="Creator verification"
        subtitle="Verified creators get the badge and can earn EFY from rewarded ads on their reels."
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setApplyOpen(false)} disabled={appBusy}>Cancel</button>
            <button type="submit" form="creator-apply" className="btn btn-gold" disabled={appBusy}>
              {appBusy ? <><Spinner /> Submitting…</> : <><ShieldCheck size={14} /> Submit request</>}
            </button>
          </>
        )}
      >
        <form id="creator-apply" className="form-stack" onSubmit={submitCreatorApplication}>
          <div className="form-grid">
            <div className="field">
              <label>Full name</label>
              <input className="input" value={appForm.fullName} onChange={(e) => setAppForm((current) => ({ ...current, fullName: e.target.value }))} maxLength={80} placeholder="Your legal or creator name" />
            </div>
            <div className="field">
              <label>Content category</label>
              <select className="select" value={appForm.category} onChange={(e) => setAppForm((current) => ({ ...current, category: e.target.value }))}>
                {CREATOR_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </div>
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label>Main channel link <span className="hint">optional, https</span></label>
              <input className="input" value={appForm.socialLink} onChange={(e) => setAppForm((current) => ({ ...current, socialLink: e.target.value }))} maxLength={220} placeholder="https://youtube.com/@yourchannel" />
            </div>
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label>Audience <span className="hint">optional</span></label>
              <input className="input" value={appForm.audience} onChange={(e) => setAppForm((current) => ({ ...current, audience: e.target.value }))} maxLength={120} placeholder="e.g. 12k followers, 18–24 comedy fans" />
            </div>
          </div>
          <div className="field">
            <label>Why should we verify you? <span className="hint">{appForm.pitch.trim().length}/800</span></label>
            <textarea
              className="input"
              rows={4}
              maxLength={800}
              value={appForm.pitch}
              onChange={(e) => setAppForm((current) => ({ ...current, pitch: e.target.value }))}
              placeholder="Describe your content, posting schedule and the audience you bring to Earnify."
              style={{ resize: 'vertical' }}
            />
          </div>
          <p className="field-note">
            Verification is reviewed by the Earnify team. Approved creators get the badge instantly; rejected requests can be fixed and resubmitted.
          </p>
        </form>
      </Modal>
    </div>
  );
}
