import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  Activity as ActivityIcon,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  Flame,
  Gift,
  Heart,
  Lock,
  MessageCircle,
  Play,
  Share2,
  Sparkles,
  TrendingUp,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { CoinMark } from '../components/Coin.jsx';
import { FeedAdReel } from '../components/FeedAdReel.jsx';
import { EmptyState, PageHead, Spinner } from '../components/ui.jsx';
import { copyText } from '../lib/clipboard.js';
import { cx, formatEfy, formatNumber, timeAgo } from '../lib/format.js';
import { useBackHandler } from '../lib/backNav.js';

const REWARD_LABELS = {
  daily_bonus: 'Daily streak bonus',
  referral_bonus: 'Referral bonus',
  referral_commission: 'Referral commission',
  welcome_bonus: 'Welcome bonus',
  ad_reward: 'Ad reward',
  creator_earning: 'Creator earnings',
  agency_commission: 'Agency commission',
  first_gift_bonus: 'First gift bonus',
};

const TASK_ICONS = {
  like: Heart,
  comment: MessageCircle,
  follow: UserPlus,
};

const AD_UNAVAILABLE = {
  quota_reached: 'Today’s rewarded-ad limit is done — try again tomorrow.',
  no_ads: 'No rewarded ad is available right now. Try again shortly.',
  phase1_off: 'Rewarded ads are currently turned off.',
  phase2_off: 'Rewarded ads are currently turned off.',
  load_failed: 'Ad could not load — check your connection and try again.',
};

function RewardIcon({ type }) {
  if (type === 'daily_bonus') return <Flame size={14} />;
  if (type === 'referral_bonus' || type === 'referral_commission') return <UserPlus size={14} />;
  if (type === 'ad_reward') return <Sparkles size={14} />;
  return <Gift size={14} />;
}

export function Activity() {
  const { toast, refreshMe } = useApp();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState(false);
  const [repairOpen, setRepairOpen] = useState(false);
  const [claimAdOpen, setClaimAdOpen] = useState(false);
  const [levelAdOpen, setLevelAdOpen] = useState(false);
  useBackHandler(() => {
    if (levelAdOpen) { setLevelAdOpen(false); return; }
    if (claimAdOpen) { setClaimAdOpen(false); return; }
    if (repairOpen) setRepairOpen(false);
  }, repairOpen || claimAdOpen || levelAdOpen);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      setData(await api.get('/activity'));
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRepairReward = () => {
    load({ silent: true });
    refreshMe({ silent: true });
    window.setTimeout(() => setRepairOpen(false), 1800);
  };

  const handleRepairUnavailable = (reason) => {
    toast(AD_UNAVAILABLE[reason] || AD_UNAVAILABLE.load_failed, 'info');
    setRepairOpen(false);
  };

  const claim = async () => {
    if (claiming) return;
    setClaiming(true);
    try {
      const result = await api.post('/activity/daily-bonus');
      setData(result.activity);
      const xpNote = result.claim.xp ? ` · +${result.claim.xp} XP` : '';
      toast(`Day ${result.claim.streakDay} bonus claimed · +${formatEfy(result.claim.amount)} EFY${xpNote}`, 'success');
      if (result.claim.levelUp) {
        toast(`Level up! You are now ${result.claim.levelUp.name}.`, 'success');
      }
      refreshMe({ silent: true });
    } catch (error) {
      toast(error.message, 'error');
      if (error.code === 'BONUS_CLAIMED' || error.code === 'STREAK_TASKS_INCOMPLETE' || error.code === 'STREAK_AD_REQUIRED') load({ silent: true });
    } finally {
      setClaiming(false);
    }
  };

  const referralUrl = data
    ? `${window.location.origin}/auth?ref=${encodeURIComponent(data.referral.code)}`
    : '';

  const copy = async (text, label) => {
    const ok = await copyText(text);
    toast(ok ? `${label} copied` : 'Could not copy — select and copy manually.', ok ? 'success' : 'error');
  };

  const share = async () => {
    if (!referralUrl) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Join Earnify',
          text: 'Watch reels, earn EFY, and share moments with me.',
          url: referralUrl,
        });
        return;
      } catch {
        return;
      }
    }
    copy(referralUrl, 'Referral link');
  };

  if (loading) {
    return <div className="page"><div className="col center" style={{ padding: 120 }}><Spinner /></div></div>;
  }

  if (!data) {
    return (
      <div className="page">
        <EmptyState icon={ActivityIcon} title="Activity unavailable" action={<button type="button" className="btn btn-ghost btn-sm" onClick={load}>Try again</button>}>
          We could not load your rewards right now.
        </EmptyState>
      </div>
    );
  }

  const { streak, referral, earnings, recent } = data;
  const dailyTasks = data.dailyTasks || {
    tasks: [],
    doneCount: 0,
    requiredCount: 0,
    allDone: true,
    adRequired: true,
    claimXp: 0,
  };
  const level = data.level || null;
  const tasksDone = dailyTasks.allDone;
  const claimLocked = !tasksDone && !streak.claimedToday;

  const needsClaimAd = dailyTasks.adRequired && !streak.repairedToday;

  const startClaim = () => {
    if (claiming || streak.claimedToday || !tasksDone) return;
    if (needsClaimAd) {
      setClaimAdOpen(true);
      return;
    }
    claim();
  };

  const handleClaimAdReward = async () => {
    await claim();
    setClaimAdOpen(false);
  };

  const handleClaimAdUnavailable = (reason) => {
    toast(AD_UNAVAILABLE[reason] || AD_UNAVAILABLE.load_failed, 'info');
    setClaimAdOpen(false);
  };

  const handleLevelAdReward = async () => {
    try {
      const result = await api.post('/activity/level-up');
      if (result.activity) setData(result.activity);
      const up = result.unlock?.level;
      toast(up ? `Level up! You are now Lv ${up.levelNumber} ${up.name}.` : 'Level up!', 'success');
      refreshMe({ silent: true });
    } catch (error) {
      toast(error.message, 'error');
      load({ silent: true });
    } finally {
      setLevelAdOpen(false);
    }
  };

  const handleLevelAdUnavailable = (reason) => {
    toast(AD_UNAVAILABLE[reason] || AD_UNAVAILABLE.load_failed, 'info');
    setLevelAdOpen(false);
  };

  return (
    <div className="page activity-page">
      <PageHead
        eyebrow={<span className="eyebrow"><ActivityIcon size={12} /> Activity &amp; rewards</span>}
        title="Streaks, referrals &amp; bonuses"
        sub="Finish three quick tasks every day to unlock your streak reward, climb levels from New to Legend with real progress, and track every bonus in one place."
      />

      <section className="activity-hero">
        <div className="activity-hero-glow" aria-hidden />
        <div className="activity-hero-main">
          <span className="activity-kicker"><Flame size={13} /> Daily streak</span>
          <h2>
            {streak.broken && !streak.repairedToday && !streak.claimedToday
              ? 'Streak broken'
              : `${streak.days} day streak`}
          </h2>
          <p>
            {streak.claimedToday
              ? 'Today is secured. Your next bonus lands tomorrow — do not break the chain.'
              : streak.canRepair
                ? `You missed yesterday. Watch 1 rewarded ad to repair the streak and continue at Day ${streak.repairRestoreDay}, or claim now to restart at Day 1.`
                : streak.repairedToday
                  ? `Streak repaired — claim ${formatEfy(streak.nextAmount)} EFY to continue at Day ${streak.nextStreak}.`
                  : tasksDone
                    ? needsClaimAd
                      ? `All tasks done! Watch 1 short ad, then claim ${formatEfy(streak.nextAmount)} EFY.`
                      : `All tasks done! Claim ${formatEfy(streak.nextAmount)} EFY now.`
                    : `Complete today’s ${dailyTasks.requiredCount} tasks below to unlock your ${formatEfy(streak.nextAmount)} EFY streak reward.`}
          </p>

          {streak.canRepair && (
            <div className="activity-repair">
              <span className="activity-repair-icon"><Flame size={16} /></span>
              <div className="activity-repair-copy">
                <strong>Missed yesterday — repair with 1 ad</strong>
                <span>Watch one rewarded ad to keep your streak and continue at Day {streak.repairRestoreDay}. No ad means today&apos;s claim starts over at Day 1.</span>
              </div>
              <button type="button" className="btn btn-gold btn-sm" onClick={() => setRepairOpen(true)}>
                <Play size={13} /> Watch 1 ad to repair
              </button>
            </div>
          )}
          {streak.repairedToday && !streak.claimedToday && (
            <div className="activity-repair is-repaired">
              <span className="activity-repair-icon"><CheckCircle2 size={16} /></span>
              <div className="activity-repair-copy">
                <strong>Streak repaired with 1 ad</strong>
                <span>Claim today&apos;s bonus to continue at Day {streak.nextStreak}.</span>
              </div>
            </div>
          )}

          <div className="activity-ladder" aria-label="7 day bonus ladder">
            {streak.ladder.map((day) => (
              <div
                key={day.day}
                className={cx('ladder-step', day.reached && 'reached', day.today && 'today', day.claimed && 'claimed')}
              >
                <span>{day.day}</span>
                <strong>{formatEfy(day.amount)}</strong>
                <small>{day.claimed ? <Check size={11} /> : 'EFY'}</small>
              </div>
            ))}
          </div>

          <div className="activity-claim-row">
            <button
              type="button"
              className={cx(
                'btn',
                claimLocked ? 'btn-locked' : streak.claimedToday || streak.canRepair ? 'btn-ghost' : 'btn-gold',
              )}
              disabled={streak.claimedToday || claiming || claimLocked}
              onClick={startClaim}
            >
              {claiming ? (
                <><Spinner /> Claiming…</>
              ) : streak.claimedToday ? (
                <><CheckCircle2 size={15} /> Claimed today</>
              ) : claimLocked ? (
                <><Lock size={15} /> Complete today’s tasks to unlock</>
              ) : streak.canRepair ? (
                <><Gift size={15} /> Start over · Claim {formatEfy(streak.nextAmount)} EFY</>
              ) : (
                <><Gift size={15} /> {needsClaimAd ? 'Watch ad & claim' : 'Claim'} {formatEfy(streak.nextAmount)} EFY</>
              )}
            </button>
            <span className="activity-claim-note">
              {streak.claimedToday
                ? 'Returns at 00:00 UTC'
                : claimLocked
                  ? `${dailyTasks.doneCount}/${dailyTasks.requiredCount} tasks done — finish all to turn the button gold`
                  : streak.canRepair
                    ? 'Without the repair ad your streak restarts at Day 1'
                    : needsClaimAd && streak.nextStreak <= 7
                      ? `Day ${streak.nextStreak} of the 7-day ladder · 1 short ad unlocks the claim`
                      : streak.nextStreak > 7
                        ? `Max tier reached · ${formatEfy(streak.ladder[streak.ladder.length - 1]?.amount || 0)} EFY per day`
                        : `Day ${streak.nextStreak} of the 7-day ladder`}
            </span>
          </div>
        </div>

        <aside className="activity-hero-balance">
          <CoinMark size={54} />
          <span>Current streak</span>
          <strong>{streak.days}</strong>
          <small>days in a row</small>
          <Link to="/reels" className="activity-balance-link">Keep earning <ArrowRight size={12} /></Link>
        </aside>
      </section>

      <div className="activity-daily-grid">
        <section className="card activity-tasks">
          <div className="card-head">
            <div>
              <h3>Today’s streak tasks</h3>
              <p className="sub">
                Do all {dailyTasks.requiredCount || 0} tasks today to unlock the streak button.
                {dailyTasks.adRequired ? ' Then watch 1 short ad to claim your reward and grow your level.' : ' Claim is instant while ads are off.'}
              </p>
            </div>
            <span className={cx('badge', tasksDone ? 'badge-emerald' : 'badge-amber')}>
              {dailyTasks.doneCount}/{dailyTasks.requiredCount} done
            </span>
          </div>
          {dailyTasks.tasks.length === 0 ? (
            <EmptyState icon={Sparkles} title="No tasks required today">
              Daily tasks are turned off by the admin — your streak claim is open right away.
            </EmptyState>
          ) : (
            <div className="task-list">
              {dailyTasks.tasks.map((task) => {
                const Icon = TASK_ICONS[task.key] || Sparkles;
                return (
                  <div key={task.key} className={cx('task-row', task.done && 'done')}>
                    <span className="task-check">{task.done ? <Check size={14} /> : <Icon size={14} />}</span>
                    <div className="task-main">
                      <strong>{task.label}</strong>
                      <span>{task.hint}{task.xp > 0 ? ` · +${task.xp} XP once` : ''}</span>
                    </div>
                    {task.done ? (
                      <span className="task-state">Done</span>
                    ) : (
                      <Link to={task.path} className="btn btn-ghost btn-sm">
                        Do it <ArrowRight size={13} />
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <p className="task-foot">
            {tasksDone
              ? (streak.claimedToday
                ? 'All set for today — come back tomorrow at 00:00 UTC.'
                : (needsClaimAd
                  ? 'All tasks complete. Hit the gold streak button and watch your reward ad to claim.'
                  : 'All tasks complete. Hit the gold streak button to claim.'))
              : `Tasks reset every day at 00:00 UTC. ${dailyTasks.doneCount}/${dailyTasks.requiredCount} complete so far.`}
          </p>
        </section>

        {level && (
          <section className="card activity-level">
            <div className="card-head">
              <div>
                <h3>Level progress</h3>
                <p className="sub">Levels grow from uploads, referrals, account age and a continuous streak — all controlled by admin.</p>
              </div>
              <span className="level-chip" style={{ borderColor: level.badgeColor || undefined }}>
                <b>Lv {level.levelNumber}</b> {level.name}
              </span>
            </div>
            {level.maxed ? (
              <div className="level-maxed">
                <Crown size={17} />
                <div>
                  <strong>Highest level reached — {level.name}</strong>
                  <span>You cleared every requirement across all {level.totalLevels} levels. Legend status unlocked.</span>
                </div>
              </div>
            ) : (
              <>
                <div className="level-next-row">
                  <span>Next: <strong>Lv {level.nextLevelNumber} {level.nextName}</strong></span>
                  <strong>{level.progress}%</strong>
                </div>
                <div className="level-bar" aria-hidden="true"><span style={{ width: `${level.progress}%` }} /></div>
                {level.canLevelUp && (
                  <div className="level-unlock-row">
                    <span><Sparkles size={13} /> Requirements complete! Watch 1 short ad to unlock Lv {level.nextLevelNumber} {level.nextName}.</span>
                    <button type="button" className="btn btn-gold btn-sm" onClick={() => setLevelAdOpen(true)}>
                      <Play size={13} /> Level Unlock
                    </button>
                  </div>
                )}
                <ul className="level-req-list">
                  {level.nextRequirements.map((req) => (
                    <li key={req.key} className={cx('level-req', req.met && 'met')}>
                      <span className="level-req-check">{req.met && <Check size={11} />}</span>
                      <span className="level-req-label">{req.label}</span>
                      <span className="level-req-value">{formatNumber(req.current)} / {formatNumber(req.required)}</span>
                      <span className="level-req-bar" aria-hidden="true"><i style={{ width: `${req.pct}%` }} /></span>
                    </li>
                  ))}
                </ul>
                <div className="level-all">
                  <span>All levels:</span>
                  {level.ladder?.map((lvl) => (
                    <span
                      key={lvl.levelNumber}
                      className={cx('level-dot', lvl.levelNumber <= level.levelNumber && 'reached', lvl.levelNumber === level.levelNumber && 'now')}
                      title={`Lv ${lvl.levelNumber} ${lvl.name}`}
                    >
                      {lvl.levelNumber}
                    </span>
                  ))}
                </div>
              </>
            )}
          </section>
        )}
      </div>

      <div className="activity-stats">
        <div className="stat-card">
          <div className="stat-top">
            <span className="stat-label">Streak bonuses</span>
            <span className="stat-icon gold"><Flame size={14} /></span>
          </div>
          <div className="stat-value">{formatEfy(earnings.daily)}</div>
          <div className="stat-sub">EFY from daily claims</div>
        </div>
        <div className="stat-card">
          <div className="stat-top">
            <span className="stat-label">Referral earnings</span>
            <span className="stat-icon rose"><Users size={14} /></span>
          </div>
          <div className="stat-value">{formatEfy(earnings.referral)}</div>
          <div className="stat-sub">{referral.stats.completed} verified invite{referral.stats.completed === 1 ? '' : 's'}</div>
        </div>
        <div className="stat-card">
          <div className="stat-top">
            <span className="stat-label">Total activity rewards</span>
            <span className="stat-icon emerald"><TrendingUp size={14} /></span>
          </div>
          <div className="stat-value">{formatEfy(earnings.total)}</div>
          <div className="stat-sub">Streak + referral credits</div>
        </div>
      </div>

      <div className="activity-grid">
        <section className="card activity-referral">
          <div className="card-head">
            <div>
              <h3>Invite creators, earn EFY</h3>
              <p className="sub">
                You get {formatEfy(referral.bonusReferrer)} EFY and your friend gets {formatEfy(referral.bonusNewUser)} EFY after Gmail OTP verification.
              </p>
            </div>
            <span className="badge badge-gold">{referral.stats.total} invited</span>
          </div>

          <div className="referral-code-box">
            <div>
              <span>Your referral code</span>
              <strong>{referral.code}</strong>
            </div>
            <button type="button" className="icon-btn" onClick={() => copy(referral.code, 'Referral code')} aria-label="Copy referral code" title="Copy code">
              <Copy size={15} />
            </button>
          </div>

          <div className="share-link-row">
            <input className="input" readOnly value={referralUrl} aria-label="Referral link" onFocus={(event) => event.target.select()} />
            <button type="button" className="btn btn-outline btn-sm" onClick={() => copy(referralUrl, 'Referral link')}>
              <Copy size={13} /> Copy
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={share}>
              <Share2 size={13} /> Share
            </button>
          </div>

          <div className="referral-mini-stats">
            <div><strong>{referral.stats.completed}</strong><span>Verified</span></div>
            <div><strong>{referral.stats.pending}</strong><span>Pending OTP</span></div>
            <div><strong>{formatEfy(referral.stats.earned)}</strong><span>EFY earned</span></div>
          </div>

          <div className="activity-list">
            {referral.items.length === 0 ? (
              <EmptyState icon={UserPlus} title="No invites yet">
                Share your link with a creator. Your first verified referral pays {formatEfy(referral.bonusReferrer)} EFY.
              </EmptyState>
            ) : (
              referral.items.map((item) => (
                <div key={`${item.user.username}-${item.createdAt}`} className="activity-list-row">
                  <Avatar src={item.user.avatarUrl} name={item.user.displayName} color={item.user.avatarColor} size="sm" />
                  <div className="activity-list-main">
                    <strong>{item.user.displayName}</strong>
                    <span>@{item.user.username} · {timeAgo(item.createdAt)}</span>
                  </div>
                  <div className="activity-list-side">
                    {item.status === 'completed' ? (
                      <span className="badge badge-emerald">+{formatEfy(item.bonusEfy)} EFY</span>
                    ) : (
                      <span className="badge badge-amber">Pending OTP</span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <div>
              <h3>Recent rewards</h3>
              <p className="sub">Your latest streak, referral and watch credits.</p>
            </div>
          </div>
          <div className="activity-list">
            {recent.length === 0 ? (
              <EmptyState icon={Gift} title="No rewards yet">
                Claim your first daily streak bonus or watch a rewarded reel to start earning.
              </EmptyState>
            ) : (
              recent.map((tx) => (
                <div key={tx.id} className="activity-list-row">
                  <span className={cx('tx-type-icon', tx.type === 'daily_bonus' || tx.type === 'referral_bonus' ? 'gold' : 'in')}>
                    <RewardIcon type={tx.type} />
                  </span>
                  <div className="activity-list-main">
                    <strong>{REWARD_LABELS[tx.type] || tx.type}</strong>
                    <span>{tx.note || 'Earnify credit'} · {timeAgo(tx.createdAt)}</span>
                  </div>
                  <div className="activity-list-side">
                    <span className="activity-amount">+{formatEfy(tx.amount)} <small>EFY</small></span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      <section className="activity-tips">
        <div>
          <span><Flame size={16} /></span>
          <strong>Tasks first, then the ad</strong>
          <p>Like a reel, comment and follow a creator each day. All three done unlocks the gold streak button — watch one short ad to claim EFY, XP and grow your streak.</p>
        </div>
        <div>
          <span><UserPlus size={16} /></span>
          <strong>Referrals pay both sides</strong>
          <p>Referrals complete only after your friend verifies their Gmail OTP — this keeps rewards fraud-resistant.</p>
        </div>
        <div>
          <span><Sparkles size={16} /></span>
          <strong>Levels, real requirements</strong>
          <p>Uploads, completed referrals, account age in days and a continuous daily streak decide your level — from New to Legend.</p>
        </div>
      </section>

      {repairOpen && createPortal(
        <div className="reel-coin-overlay" role="dialog" aria-modal="true" aria-label="Streak repair ad">
          <FeedAdReel
            interval={99}
            immersive
            celebrate={false}
            surface="watch"
            onReward={handleRepairReward}
            onUnavailable={handleRepairUnavailable}
          />
          <button type="button" className="reel-coin-close" onClick={() => setRepairOpen(false)} aria-label="Close repair ad">
            <X size={17} />
          </button>
        </div>,
        document.body,
      )}

      {claimAdOpen && createPortal(
        <div className="reel-coin-overlay" role="dialog" aria-modal="true" aria-label="Streak reward ad">
          <FeedAdReel
            interval={99}
            immersive
            celebrate={false}
            surface="watch"
            onReward={handleClaimAdReward}
            onUnavailable={handleClaimAdUnavailable}
          />
          <button type="button" className="reel-coin-close" onClick={() => setClaimAdOpen(false)} aria-label="Close reward ad">
            <X size={17} />
          </button>
        </div>,
        document.body,
      )}

      {levelAdOpen && createPortal(
        <div className="reel-coin-overlay" role="dialog" aria-modal="true" aria-label="Level unlock ad">
          <FeedAdReel
            interval={99}
            immersive
            celebrate={false}
            surface="watch"
            onReward={handleLevelAdReward}
            onUnavailable={handleLevelAdUnavailable}
          />
          <button type="button" className="reel-coin-close" onClick={() => setLevelAdOpen(false)} aria-label="Close level unlock ad">
            <X size={17} />
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
