import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, BadgeCheck, CheckCircle2, ChevronRight, Flame, Heart, Info,
  Play, ShieldCheck, Sparkles, Timer, Volume2, VolumeX, Wallet,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { CoinMark, Efy } from '../components/Coin.jsx';
import { RichText } from '../components/RichText.jsx';
import { Loading, PageHead, Spinner } from '../components/ui.jsx';
import { cx, formatEfy, formatNumber, timeAgo } from '../lib/format.js';
import {
  getAdMobPlugin, initializeAdMob, isAdMobRewardedAvailable, withTimeout, reportAdMobFailure,
  AD_LOAD_TIMEOUT_MS, markAdMobCooldown, isAdMobCoolingDown, admobFailureStage, admobErrorNote,
} from '../lib/admob.js';

const REASONS = {
  phase1_off: { tone: 'warning', text: 'Rewarded ads are paused platform-wide (Phase 1 off). Showing normal reels.' },
  phase2_off: { tone: 'warning', text: 'Ad delivery (Phase 2) is currently off. Showing normal reels.' },
  timer_ads_off: { tone: 'warning', text: 'Timer ads are currently turned off by the admin. Normal reels are playing.' },
  reels_ads_off: { tone: 'warning', text: 'Ads between reels are currently off. Normal reels are playing.' },
  quota_reached: { tone: 'gold', text: 'You reached today’s rewarded-ad quota. Enjoy normal reels until midnight.' },
  no_ads: { tone: 'muted', text: 'No campaigns are eligible right now. Here is a normal reel — the engine will keep checking.' },
};

function mmss(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function WatchEarn() {
  const { toast, refreshMe, dataSaver, platform } = useApp();
  const admobConfig = platform?.admobRewarded || null;
  const admobReady = isAdMobRewardedAvailable(admobConfig);
  const [boot, setBoot] = useState(true);
  const [state, setState] = useState(null);
  const [content, setContent] = useState(null);
  const [contentLoading, setContentLoading] = useState(false);
  const [pacing, setPacing] = useState(1);
  const [mode, setMode] = useState('cadence');
  const [reelsWatched, setReelsWatched] = useState(0);
  const [viewer, setViewer] = useState({ streakDays: 0, balance: '0' });
  const [muted, setMuted] = useState(true);
  const [videoReady, setVideoReady] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [claiming, setClaiming] = useState(false);
  const [reward, setReward] = useState(null);
  const [claimError, setClaimError] = useState(null);
  const [netBusy, setNetBusy] = useState(false);
  const [netNote, setNetNote] = useState('');
  const netBusyRef = useRef(false);
  const netRewardRef = useRef(false);
  const netDisposeRef = useRef(null);
  const deadlineRef = useRef(0);
  const claimedRef = useRef('');
  const claimingRef = useRef(false);
  const lastAfterRef = useRef(0);

  const applyState = useCallback((payload) => {
    setState(payload);
    setViewer(payload.viewer);
    setPacing(payload.prefs?.adPacing || 1);
  }, []);

  const fetchNext = useCallback(async (afterReels, requestedMode, { keep = false, local = false } = {}) => {
    lastAfterRef.current = afterReels;
    setContentLoading(true);
    try {
      const useAdmob = admobReady && !local && !isAdMobCoolingDown();
      const data = await api.get(`/watch/next?afterReels=${afterReels}&mode=${requestedMode}${useAdmob ? '&network=admob' : ''}`);
      if (data.kind === 'ad') {
        setContent({ ...data, key: data.ad.engagementId });
        setReward(null);
        setClaimError(null);
        setNetNote('');
      } else {
        setContent({ ...data, key: data.reel.id });
        if (!keep) setReward(null);
      }
      setState((current) => (current ? { ...current, quota: data.quota, settings: data.settings, hasAds: data.kind === 'ad' ? true : current.hasAds } : current));
      setReelsWatched(afterReels);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setContentLoading(false);
    }
  }, [toast, admobReady]);

  useEffect(() => () => {
    try { netDisposeRef.current?.(); } catch { /* listener already released */ }
    netDisposeRef.current = null;
  }, []);

  useEffect(() => {
    if (!admobReady) return;
    initializeAdMob().catch(() => {});
  }, [admobReady]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await api.get('/watch/state');
        if (cancelled) return;
        applyState(data);
        await fetchNext(0, 'cadence');
      } catch (error) {
        if (!cancelled) toast(error.message, 'error');
      } finally {
        if (!cancelled) setBoot(false);
      }
    })();
    return () => { cancelled = true; };
  }, [applyState, fetchNext, toast]);

  const ad = content?.kind === 'ad' ? content.ad : null;
  const reel = content?.kind === 'reel' ? content.reel : null;

  useEffect(() => {
    setVideoReady(!dataSaver);
  }, [content?.key, dataSaver]);

  useEffect(() => {
    if (!ad) return;
    deadlineRef.current = Date.now() + Number(ad.timerSeconds) * 1000;
    setRemaining(Number(ad.timerSeconds));
  }, [ad?.engagementId, ad?.timerSeconds]);

  const claimAd = useCallback(async () => {
    if (!ad || claimingRef.current || claimedRef.current === ad.engagementId) return;
    claimingRef.current = true;
    setClaiming(true);
    try {
      const data = await api.post(`/ads/${ad.id}/complete`, {
        engagementId: ad.engagementId,
        watchedSeconds: Number(ad.timerSeconds),
      });
      claimedRef.current = ad.engagementId;
      setReward(data);
      setViewer((current) => ({ ...current, balance: data.balance }));
      setState((current) => (current
        ? {
          ...current,
          quota: {
            ...current.quota,
            used: data.quota.used,
            remaining: Math.max(0, data.quota.limit - data.quota.used),
            earnedToday: data.quota.earnedToday,
            percent: data.quota.limit > 0 ? Math.min(100, Math.round((data.quota.used / data.quota.limit) * 100)) : 100,
          },
        }
        : current));
      refreshMe();
    } catch (error) {
      claimedRef.current = ad.engagementId;
      setClaimError(error.message);
      toast(error.message, 'error');
    } finally {
      claimingRef.current = false;
      setClaiming(false);
    }
  }, [ad, refreshMe, toast]);

  const startNetworkAd = useCallback(async () => {
    if (!ad || ad.network !== 'admob' || netBusyRef.current || reward || claimedRef.current === ad.engagementId) return;
    const plugin = getAdMobPlugin();
    const config = admobConfig;
    if (!plugin || !config?.unitId) {
      setNetNote('AdMob is not available in this app build.');
      return;
    }
    netBusyRef.current = true;
    netRewardRef.current = false;
    setNetBusy(true);
    setNetNote('');
    setClaimError(null);
    const handles = [];
    const cancels = [];
    let disposed = false;
    let shown = false;
    let showGuard = 0;
    const clearShowGuard = () => {
      if (showGuard) {
        window.clearTimeout(showGuard);
        showGuard = 0;
      }
    };
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      clearShowGuard();
      cancels.forEach((fn) => { try { fn(); } catch { /* noop */ } });
      handles.forEach((fn) => { try { fn(); } catch { /* noop */ } });
      handles.length = 0;
      if (netDisposeRef.current === dispose) netDisposeRef.current = null;
    };
    netDisposeRef.current = dispose;
    const listen = (event, handler) => {
      let cancelled = false;
      Promise.resolve(plugin.addListener(event, handler)).then((handle) => {
        if (cancelled || disposed) {
          try { handle?.remove?.(); } catch { /* noop */ }
          return;
        }
        handles.push(() => handle?.remove?.());
      }).catch(() => {});
      cancels.push(() => { cancelled = true; });
    };
    const finish = () => {
      dispose();
      netBusyRef.current = false;
      setNetBusy(false);
    };
    const fallbackToLocal = (message) => {
      markAdMobCooldown();
      setNetNote(message);
      toast(message, 'info');
      const after = Math.max(1, lastAfterRef.current || 0, pacing);
      fetchNext(after, mode, { local: true });
    };
    const fail = (error) => {
      if (disposed) return;
      netRewardRef.current = false;
      finish();
      const code = String(error?.message || '');
      reportAdMobFailure(admobFailureStage(error), code || 'unknown');
      fallbackToLocal(admobErrorNote(error));
    };
    listen('onRewardedVideoAdShowed', () => {
      shown = true;
      clearShowGuard();
    });
    listen('onRewardedVideoAdReward', () => {
      netRewardRef.current = true;
    });
    listen('onRewardedVideoAdDismissed', () => {
      const earned = netRewardRef.current;
      netRewardRef.current = false;
      finish();
      if (earned) claimAd();
      else setNetNote('Ad closed early — watch the full video to earn.');
    });
    listen('onRewardedVideoAdFailedToShow', () => {
      if (disposed) return;
      reportAdMobFailure('failed-to-show event', '');
      netRewardRef.current = false;
      finish();
      fallbackToLocal('Ad could not be shown — loading a local ad instead.');
    });
    try {
      await initializeAdMob();
      await withTimeout(
        plugin.prepareRewardVideoAd({
          adId: config.unitId,
          isTesting: Boolean(config.testMode),
          immersiveMode: true,
        }),
        AD_LOAD_TIMEOUT_MS,
        'AD_LOAD_TIMEOUT',
      );
      showGuard = window.setTimeout(() => {
        if (shown || netRewardRef.current || disposed) return;
        reportAdMobFailure('show timeout', '12s');
        netRewardRef.current = false;
        finish();
        fallbackToLocal('Ad could not open — loading a local ad instead.');
      }, 12000);
      await plugin.showRewardVideoAd();
      netRewardRef.current = true;
    } catch (error) {
      fail(error);
    }
  }, [ad, admobConfig, claimAd, reward, toast, fetchNext, pacing, mode]);

  useEffect(() => {
    if (!ad || reward) return undefined;
    if (ad.network === 'admob') return undefined;
    const tick = () => {
      const next = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
      setRemaining(next);
      if (next <= 0) claimAd();
    };
    const timer = window.setInterval(tick, 250);
    tick();
    return () => window.clearInterval(timer);
  }, [ad, reward, claimAd]);

  const nextReel = () => {
    setReward(null);
    setClaimError(null);
    fetchNext(Math.min(pacing, reelsWatched + 1), mode);
  };

  const continueAfterAd = () => {
    setReward(null);
    setClaimError(null);
    fetchNext(0, mode);
  };

  const toggleContinuous = () => {
    const next = mode === 'continuous' ? 'cadence' : 'continuous';
    setMode(next);
    setReward(null);
    setClaimError(null);
    fetchNext(0, next);
  };

  const reason = content?.reason ? REASONS[content.reason] : null;
  const adPercent = ad ? Math.min(100, Math.round(((Number(ad.timerSeconds) - remaining) / Math.max(1, Number(ad.timerSeconds))) * 100)) : 0;
  const phaseLive = Boolean(state?.settings?.phase1Enabled && state?.settings?.phase2Enabled);
  const continuousAvailable = Boolean(state?.settings?.continuousAdsEnabled);
  const quota = state?.quota;

  const pips = useMemo(() => {
    if (!quota) return [];
    return Array.from({ length: Math.max(1, Math.min(quota.limit, 24)) }, (_, index) => index < quota.used);
  }, [quota]);

  if (boot) return <Loading label="Warming up the EarnCoin engine…" />;

  return (
    <div className="page">
      <PageHead
        eyebrow={<span className="eyebrow"><Sparkles size={12} /> EarnCoin engine</span>}
        title="Watch &amp; Earn"
        sub={`Every ${pacing} reel${pacing > 1 ? 's' : ''} unlocks one rewarded ad. Rewards are split transparently and land in your wallet instantly.`}
        actions={
          <>
            <span className={cx('badge', phaseLive ? 'badge-success' : 'badge-warning')}>
              <span className="badge-dot" /> {phaseLive ? 'Rewards live' : 'Rewards paused'}
            </span>
            <span className="badge badge-gold"><span className="badge-dot" /> {quota ? `${quota.used}/${quota.limit}` : '—'} today</span>
          </>
        }
      />

      <div className="watch-layout">
        <div className="watch-player-card">
          <div className="watch-player-head">
            <div className="label">
              <span className="dot" />
              {mode === 'continuous' ? 'Continuous reward stream' : 'Cadence flow'}
              {contentLoading && <Spinner />}
            </div>
            <div className="right">
              <span className="badge badge-muted no-dot"><Timer size={11} /> {mode === 'continuous' ? 'Back-to-back' : `1 ad / ${pacing} reels`}</span>
              {reel && (
                <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => setMuted((value) => !value)} aria-label={muted ? 'Unmute video' : 'Mute video'}>
                  {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                </button>
              )}
            </div>
          </div>

          {reason && (
            <div className={`watch-notice tone-${reason.tone}`}>
              <Info size={13} />
              <span>{reason.text}</span>
            </div>
          )}

          <div className="watch-stage-wrap">
            {!content && contentLoading && (
              <div className="watch-stage" style={{ display: 'grid', placeItems: 'center' }}><Spinner /></div>
            )}

            {reel && (
              <div className="watch-stage">
                {videoReady ? (
                  <video
                    key={reel.id}
                    className="vc-media"
                    src={reel.videoUrl}
                    poster={reel.thumbnailUrl || undefined}
                    autoPlay
                    muted={muted}
                    loop
                    playsInline
                  />
                ) : (
                  <div className="vc-media" style={{ backgroundImage: reel.thumbnailUrl ? `url(${reel.thumbnailUrl})` : undefined, backgroundSize: 'cover', backgroundPosition: 'center' }} />
                )}
                {!videoReady && (
                  <button type="button" className="stage-load" onClick={() => setVideoReady(true)}>
                    <span><Play size={18} /></span>
                    Tap to load video
                  </button>
                )}
                <div className="overlay-badge">
                  {reel.live && <span className="live-chip"><span className="live-dot" /> LIVE · {formatNumber(reel.liveViewers)}</span>}
                  {reel.isAdult && <span className="chip chip-red">18+</span>}
                  <span className="chip">{reel.type.toUpperCase()}</span>
                </div>
                <div className="overlay-top-right">
                  <span className="chip glass"><Heart size={11} /> {formatNumber(reel.stats?.likes)}</span>
                </div>

                <div className="watch-reel-info">
                  <div className="name-line">
                    <Avatar src={reel.author.avatarUrl} name={reel.author.displayName} color={reel.author.avatarColor} size="xs" />
                    <Link to={`/u/${reel.author.username}`}>{reel.author.displayName}</Link>
                    {reel.author.monetizationVerified && <BadgeCheck size={12} className="verified-tick" />}
                    <span className="fs-10" style={{ color: 'rgba(255,255,255,0.55)' }}>· {timeAgo(reel.createdAt)}</span>
                  </div>
                  {reel.caption && (
                    <p className="caption">
                      <RichText text={reel.caption} />
                    </p>
                  )}
                  {reel.hashtags?.length > 0 && (
                    <div className="tags">
                      {reel.hashtags.slice(0, 4).map((tag) => (
                        <Link key={tag} to={`/explore?q=${encodeURIComponent(tag)}`} className="chip">#{tag}</Link>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {ad && (
              <div className="watch-stage ad-stage">
                <div className="ad-visual" style={{ background: 'radial-gradient(120% 90% at 20% 10%, #3b1020 0%, #0b1018 60%, #04060a 100%)' }}>
                  {ad.network !== 'admob' && ad.videoUrl && videoReady ? (
                    <video
                      key={ad.engagementId}
                      src={ad.videoUrl}
                      poster={ad.thumbnailUrl || undefined}
                      autoPlay
                      muted
                      loop
                      playsInline
                    />
                  ) : ad.network !== 'admob' && ad.thumbnailUrl ? (
                    <img src={ad.thumbnailUrl} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: 0.6 }} />
                  ) : null}

                  <div className="ad-brand-pill">
                    <span className="brand-square" style={{ '--ad-color': '#e11d48' }}>{ad.advertiser.slice(0, 1)}</span>
                    {ad.advertiser}
                  </div>
                  <span className="ad-timer-chip"><Timer size={12} className="ring-icon" /> {reward ? 'Rewarded' : ad.network === 'admob' ? 'AdMob' : mmss(remaining)}</span>

                  <div className="ad-copy">
                    <div className="headline">{ad.title}</div>
                    {ad.description && <p className="body">{ad.description}</p>}
                    <div className="cta-row">
                      {ad.network === 'admob' && !reward ? (
                        <button type="button" className="btn btn-gold btn-sm" onClick={startNetworkAd} disabled={netBusy || claiming}>
                          {netBusy || claiming ? <><Spinner /> {claiming ? 'Crediting…' : 'Loading ad…'}</> : <><Play size={13} /> Watch video</>}
                        </button>
                      ) : (
                        <a
                          href={ad.ctaUrl || '#'}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="ad-cta"
                          onClick={() => api.post(`/ads/${ad.id}/click`, { engagementId: ad.engagementId }).catch(() => {})}
                        >
                          {ad.placement === 'watch' ? 'Learn more' : 'Visit sponsor'} <ArrowRight size={13} />
                        </a>
                      )}
                      <span className="reward-hint">
                        <CoinMark size={13} /> +{formatEfy(ad.netReward)} EFY after watch
                      </span>
                    </div>
                    {(netNote || claimError) && ad.network === 'admob' && <p className="ad-error">{netNote || claimError}</p>}
                  </div>

                  {reward && (
                    <div className="ad-reward-pop">
                      <span className="big-coin"><CoinMark size={64} /></span>
                      <span className="earned">+{formatEfy(reward.earned)} <small>EFY</small></span>
                      <p>Reward credited to your Earnify wallet.</p>
                      <div className="breakdown">
                        <span>Gross <strong>{formatEfy(reward.gross)}</strong></span>
                        <span>Fee <strong>{formatEfy(reward.fee)}</strong></span>
                        <span>Net <strong>{formatEfy(reward.earned)}</strong></span>
                      </div>
                      <button type="button" className="btn btn-gold btn-sm mt-12" onClick={continueAfterAd}>
                        Continue watching <ChevronRight size={14} />
                      </button>
                    </div>
                  )}
                </div>
                {ad.network !== 'admob' && (
                  <div className="ad-progress-track">
                    <span style={{ width: `${reward ? 100 : adPercent}%` }} />
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="watch-player-foot">
            <span className="hint">
              {ad
                ? reward
                  ? 'Reward secured. Continue when you are ready.'
                  : claiming
                    ? 'Crediting your wallet…'
                    : ad.network === 'admob'
                      ? netNote || 'Tap Watch video — reward credits after the full AdMob video.'
                      : claimError
                        ? claimError
                        : 'Keep this tab open — the reward releases automatically when the timer ends.'
                : `Reel ${Math.min(reelsWatched + 1, pacing)} of ${pacing}. The next slot is ${reelsWatched + 1 >= pacing ? 'a rewarded ad' : 'a reel'}.`}
            </span>
            {ad && reward && (
              <button type="button" className="btn btn-primary btn-sm" onClick={continueAfterAd}>
                Next {mode === 'continuous' ? 'ad' : 'reel'} <ChevronRight size={14} />
              </button>
            )}
            {ad && !reward && claimError && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={continueAfterAd}>
                Continue without reward <ArrowRight size={13} />
              </button>
            )}
            {reel && (
              <button type="button" className="btn btn-primary btn-sm" onClick={nextReel} disabled={contentLoading}>
                {contentLoading ? <><Spinner /> Loading</> : <>Next reel <ChevronRight size={14} /></>}
              </button>
            )}
          </div>
        </div>

        <aside className="watch-side">
          <div className="earn-balance-card">
            <div className="earn-balance-top">
              <div>
                <div className="earn-balance-label">EarnCoin balance</div>
                <div className="earn-balance-value">
                  {formatEfy(viewer.balance)} <small>EFY</small>
                </div>
                <div className="earn-balance-sub">Earned today: {quota ? formatEfy(quota.earnedToday) : '0'} EFY</div>
              </div>
              <CoinMark size={46} />
            </div>
            <div className="earn-balance-actions">
              <Link to="/wallet" className="btn btn-gold btn-sm"><Wallet size={13} /> Wallet</Link>
            </div>
            <div className="quota-block">
              <div className="quota-row">
                <span>Daily rewarded drops</span>
                <strong>{quota ? `${quota.used} / ${quota.limit}` : '—'}</strong>
              </div>
              <div className="quota-fractions">
                {pips.map((done, index) => (
                  <span key={index} className="quota-pip"><span style={{ width: done ? '100%' : '0%' }} /></span>
                ))}
              </div>
              <div className="quota-note">
                {quota?.remaining > 0
                  ? `${quota.remaining} rewarded ad${quota.remaining === 1 ? '' : 's'} left today. Quota resets at midnight server time.`
                  : 'Quota reached — normal reels continue with no interruptions.'}
              </div>
            </div>
          </div>

          <div className="watch-mode-card card card-pad">
            <div className="row between">
              <div>
                <h3 className="fs-13">Ad gap</h3>
                <p className="fs-10 muted mt-4">Set by the admin panel — one rewarded ad after every {pacing} reel{pacing > 1 ? 's' : ''}.</p>
              </div>
              <span className="badge badge-gold no-dot">{pacing} reel{pacing > 1 ? 's' : ''}</span>
            </div>

            <div className="watch-progress">
              {Array.from({ length: Math.min(pacing, 12) }).map((_, index) => (
                <span
                  key={index}
                  className={cx('wp-slot', index < reelsWatched && 'done', reel && index === reelsWatched && 'next')}
                >
                  {index < reelsWatched ? '✓' : index + 1}
                </span>
              ))}
              <ArrowRight size={10} className="wp-arrow" />
              <span className={cx('wp-slot', ad ? 'ad' : 'next')}>
                {ad ? 'AD' : '★'}
              </span>
            </div>
            <div className="watch-progress-caption">
              {mode === 'continuous'
                ? 'Continuous mode: each completed ad rolls straight into the next.'
                : `Watching ${reelsWatched} of ${pacing} reel${pacing > 1 ? 's' : ''} — the ad slot unlocks next.`}
            </div>

            <div className="switch-row" style={{ marginTop: 12, padding: 0, border: 0 }}>
              <div className="switch-copy">
                <strong>{mode === 'continuous' ? 'Continuous ads enabled' : 'Continuous ads'}</strong>
                <span>
                  {continuousAvailable
                    ? 'Admin-approved back-to-back rewards. Pacing is paused.'
                    : 'Disabled by the platform. Cadence flow applies.'}
                </span>
                {!continuousAvailable && <span className="locked">Admin-controlled</span>}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={mode === 'continuous'}
                aria-label="Continuous rewarded ads"
                className={cx('switch gold', mode === 'continuous' && 'on')}
                onClick={toggleContinuous}
                disabled={!continuousAvailable}
              />
            </div>

            <div className="watch-streak">
              <span className="icon"><Flame size={16} /></span>
              <div className="copy">
                <strong>{viewer.streakDays}-day watch streak</strong>
                <span>Watch at least one rewarded ad daily to keep it alive.</span>
              </div>
            </div>
          </div>

          <div className="card card-pad watch-info-card">
            <h4><ShieldCheck size={13} /> How the reward engine works</h4>
            <ul className="watch-info-list">
              <li><CheckCircle2 size={12} /><span>Phase 1 (campaigns) and Phase 2 (delivery) must both be on for any ad to play.</span></li>
              <li><CheckCircle2 size={12} /><span>Your fee share is locked when the ad is served, so the net amount never changes mid-watch.</span></li>
              <li><CheckCircle2 size={12} /><span>Quota, per-campaign limits, and budget caps are enforced server-side on every claim.</span></li>
              <li><CheckCircle2 size={12} /><span>When the quota or phases are off, you drop back into normal reels with no penalty.</span></li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
