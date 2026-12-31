import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  Gift,
  PartyPopper,
  Play,
  ShieldCheck,
  Sparkles,
  Timer,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { CoinMark } from './Coin.jsx';
import { Spinner } from './ui.jsx';
import { formatEfy, formatNumber, gradientFor, cx } from '../lib/format.js';
import { setReelPause } from '../lib/reelPause.js';
import {
  getAdMobPlugin, initializeAdMob, isAdMobRewardedAvailable, withTimeout, reportAdMobFailure,
  AD_LOAD_TIMEOUT_MS, markAdMobCooldown, isAdMobCoolingDown, admobFailureStage, admobErrorNote,
} from '../lib/admob.js';

const AD_ACCENT = {
  '--accent': 'var(--rose)',
  '--accent-2': 'var(--rose-bright)',
  '--accent-soft': 'var(--rose-soft)',
  '--accent-line': 'var(--rose-line)',
  '--accent-glow': 'var(--rose-glow)',
};

export function FeedAdReel({ interval = 1, immersive = false, celebrate = true, surface = 'reels', onReward, onUnavailable }) {
  const { user, platform, dataSaver, toast, refreshMe } = useApp();
  const admobConfig = platform?.admobRewarded || null;
  const admobNative = Boolean(getAdMobPlugin());
  const admobReady = isAdMobRewardedAvailable(admobConfig);
  const handlers = useRef({});
  handlers.current = { celebrate, onReward, onUnavailable };
  const stageRef = useRef(null);
  const videoRef = useRef(null);
  const requested = useRef(false);
  const claimingRef = useRef(false);
  const claimedRef = useRef('');
  const [inView, setInView] = useState(false);
  const [state, setState] = useState('idle');
  const [ad, setAd] = useState(null);
  const [quota, setQuota] = useState(null);
  const [remaining, setRemaining] = useState(0);
  const [reward, setReward] = useState(null);
  const [claimError, setClaimError] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [muted, setMuted] = useState(true);
  const [paused, setPaused] = useState(false);
  const [manualPlay, setManualPlay] = useState(false);
  const [netBusy, setNetBusy] = useState(false);
  const [netNote, setNetNote] = useState('');
  const [retryTick, setRetryTick] = useState(0);
  const netBusyRef = useRef(false);
  const netRewardRef = useRef(false);
  const netDisposeRef = useRef(null);
  const autoStartedRef = useRef('');
  const pauseKey = useRef(null);
  if (!pauseKey.current) pauseKey.current = Symbol('feed-ad');

  const videoMounted = !dataSaver || manualPlay;
  const total = Number(ad?.timerSeconds) || 0;
  const copied = useMemo(() => (ad ? `${ad.advertiser} · ${ad.title}` : 'Sponsored'), [ad]);
  const adActive = inView && state !== 'unavailable';

  useEffect(() => {
    setReelPause(pauseKey.current, adActive);
  }, [adActive]);

  useEffect(() => () => setReelPause(pauseKey.current, false), []);

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver(
      (entries) => setInView(Boolean(entries[0]?.isIntersecting && entries[0].intersectionRatio > 0.35)),
      { threshold: [0.35, 0.6] },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [state]);

  useEffect(() => {
    if (!inView || requested.current) return undefined;
    let waitTimer = 0;
    const request = () => {
      if (requested.current) return;
      requested.current = true;
      setState('loading');
      const useAdmob = admobReady && !isAdMobCoolingDown();
      api
        .get(`/watch/next?afterReels=${Math.max(1, interval)}&mode=cadence&surface=${encodeURIComponent(surface)}${useAdmob ? '&network=admob' : ''}`)
        .then((data) => {
        if (data.kind !== 'ad' || !data.ad) {
          if (data.reason === 'quota_reached' && handlers.current.celebrate) {
            const day = new Date().toISOString().slice(0, 10);
            const key = `earnify-celebration:${user?.id || 'guest'}:${day}`;
            let seen = false;
            try {
              seen = Boolean(localStorage.getItem(key));
            } catch {
              seen = false;
            }
            if (!seen) {
              try {
                localStorage.setItem(key, '1');
              } catch {
                /* storage can be unavailable in private mode */
              }
              setQuota(data.quota);
              setState('celebrate');
              return;
            }
          }
          setState('unavailable');
          handlers.current.onUnavailable?.(data.reason || 'no_ads', data);
          return;
        }
          setAd(data.ad);
          setQuota(data.quota);
          setRemaining(Number(data.ad.timerSeconds) || 0);
          setNetNote('');
          setClaimError('');
          setState('ready');
        })
        .catch(() => {
          setState('unavailable');
          handlers.current.onUnavailable?.('load_failed');
        });
    };
    if (admobNative && platform === null) {
      waitTimer = window.setTimeout(request, 2000);
      return () => window.clearTimeout(waitTimer);
    }
    request();
    return undefined;
  }, [inView, interval, surface, user?.id, admobReady, admobNative, platform, retryTick]);

  useEffect(() => () => {
    try { netDisposeRef.current?.(); } catch { /* listener already released */ }
    netDisposeRef.current = null;
  }, []);

  useEffect(() => {
    if (!admobNative || !admobReady) return;
    initializeAdMob().catch(() => {});
  }, [admobNative, admobReady]);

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
      setQuota((current) => (current
        ? {
          ...current,
          used: data.quota.used,
          unlimited: Boolean(data.quota.unlimited),
          limit: data.quota.limit,
          remaining: data.quota.unlimited ? null : Math.max(0, data.quota.limit - data.quota.used),
          earnedToday: data.quota.earnedToday,
          percent: data.quota.unlimited ? 0
            : data.quota.limit > 0 ? Math.min(100, Math.round((data.quota.used / data.quota.limit) * 100)) : 100,
        }
        : current));
      refreshMe?.();
      toast(`Reward credited · +${formatEfy(data.earned)} EFY`, 'success');
      if (data.streakRepair?.repaired) {
        toast(`Missed streak repaired · Day ${data.streakRepair.restoredDay} ready to claim`, 'success');
      }
      handlers.current.onReward?.(data);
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
    setClaimError('');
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
      cancels.forEach((fn) => {
        try { fn(); } catch { /* noop */ }
      });
      handles.forEach((fn) => {
        try { fn(); } catch { /* noop */ }
      });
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
      requested.current = false;
      autoStartedRef.current = '';
      setAd(null);
      setState('loading');
      setRetryTick((tick) => tick + 1);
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
  }, [ad, admobConfig, claimAd, reward, toast]);

  useEffect(() => {
    if (state !== 'ready' || ad?.network !== 'admob' || surface === 'reels' || reward) return;
    if (autoStartedRef.current === ad.engagementId) return;
    autoStartedRef.current = ad.engagementId;
    startNetworkAd();
  }, [state, ad, surface, reward, startNetworkAd]);

  useEffect(() => {
    if (state !== 'ready' || reward || paused || !inView || !videoMounted) return undefined;
    if (ad?.network === 'admob') return undefined;
    if (remaining <= 0) return undefined;
    const startRemaining = remaining;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const next = Math.max(0, startRemaining - Math.floor((Date.now() - startedAt) / 1000));
      setRemaining((value) => (next < value ? next : value));
    }, 250);
    return () => window.clearInterval(timer);
  }, [state, reward, paused, inView, videoMounted]);

  useEffect(() => {
    if (state === 'ready' && inView && videoMounted && !reward && remaining === 0 && ad?.network !== 'admob') claimAd();
  }, [state, inView, videoMounted, reward, remaining, claimAd, ad?.network]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    if (state === 'ready' && inView && !paused && ad?.network !== 'admob') video.play().catch(() => setPaused(true));
    else video.pause();
  }, [state, inView, paused, muted, videoMounted, ad?.network]);

  const visit = async () => {
    if (!ad) return;
    try {
      const data = await api.post(`/ads/${ad.id}/click`, { engagementId: ad.engagementId });
      if (!data.ctaUrl) return;
      const url = new URL(data.ctaUrl);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        window.open(url.href, '_blank', 'noopener,noreferrer');
      }
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const togglePlay = () => {
    if (dataSaver && !manualPlay) {
      setManualPlay(true);
      setPaused(false);
      return;
    }
    setPaused((value) => !value);
  };

  const nextSlide = () => {
    const card = stageRef.current?.closest('article');
    if (card?.nextElementSibling) card.nextElementSibling.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (state === 'unavailable') return null;

  if (state === 'celebrate') {
    return (
      <article className={cx('video-card', 'reel-card', 'feed-ad-card', 'celebration-card', immersive && 'reel-immersive')} style={AD_ACCENT}>
        <div className="vc-stage-wrap" ref={stageRef}>
          <div className={cx('vc-stage', 'celebration-stage', celebrating && 'is-celebrating')}>
            <span className="celebration-glow" />
            {Array.from({ length: 16 }).map((_, index) => (
              <span key={index} className="confetti" style={{ '--i': index, left: `${(index + 1) * 5}%` }} />
            ))}
            <div className="celebration-inner">
              <span className="celebration-coin"><CoinMark size={74} /></span>
              <span className="celebration-kicker"><PartyPopper size={13} /> Daily reward complete</span>
              <h3>You cleared today&apos;s ad limit</h3>
              <p>Rewarded ads are paused until tomorrow. Only normal reels from here.</p>
              <div className="celebration-earned">
                <strong>{formatEfy(quota?.earnedToday || 0)} EFY</strong>
                <span>earned from {quota?.used || 0}/{quota?.limit || 0} rewarded reels</span>
              </div>
              <div className="celebration-actions">
                <button type="button" className="btn btn-gold btn-sm" onClick={() => setCelebrating((value) => !value)}>
                  <Sparkles size={14} /> {celebrating ? 'Again' : 'Celebrate'}
                </button>
                <button type="button" className="btn btn-ghost btn-sm celebration-next" onClick={nextSlide}>
                  Keep watching <ArrowRight size={14} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </article>
    );
  }

  if (state === 'idle' || state === 'loading') {
    return (
      <div ref={stageRef} className="feed-ad-loading" aria-label="Loading sponsored reel">
        <span className="feed-ad-loading-badge"><CoinMark size={18} /> Sponsored break</span>
        <Spinner />
      </div>
    );
  }

  if (ad?.network === 'admob') {
    return (
      <article className={cx('video-card', 'reel-card', 'feed-ad-card', 'network-ad-card', immersive && 'reel-immersive')} style={AD_ACCENT}>
        <div className="vc-stage-wrap" ref={stageRef}>
          <div className="vc-stage" aria-label="Rewarded video ad" style={{ background: gradientFor(ad.id) }}>
            {immersive && (
              <span className="ad-fit-backdrop" aria-hidden="true" style={{ backgroundImage: gradientFor(ad.id) }} />
            )}
            <span className="vc-shade-top" />
            <span className="vc-shade-bottom" />

            <header className="ad-top">
              <span className="ad-sponsored-chip">AdMob</span>
              <span className="ad-advertiser">{ad.advertiser} · Rewarded video</span>
              <span className={cx('ad-reel-timer', reward && 'is-done')} aria-live="polite">
                {reward ? (
                  <><CheckCircle2 size={12} /> Paid</>
                ) : (
                  <><Play size={12} /> Video</>
                )}
              </span>
            </header>

            <div className="ad-info">
              <div className="ad-reward-line">
                <span className="ad-coin"><CoinMark size={20} /></span>
                <strong>{reward ? `+${formatEfy(reward.earned)} EFY` : `${formatEfy(ad.netReward)} EFY`}</strong>
                <span className="ad-reward-caption">
                  {reward ? 'Credited to your wallet' : 'Watch the full AdMob video to earn'}
                </span>
              </div>
              <h3>{ad.title}</h3>
              {ad.description && <p>{ad.description}</p>}

              {reward ? (
                <div className="ad-claimed">
                  <CheckCircle2 size={16} />
                  <span>Reward credited to your wallet</span>
                </div>
              ) : (
                <div className="ad-actions">
                  <button
                    type="button"
                    className="btn btn-gold btn-sm ad-claim-btn"
                    onClick={(event) => { event.stopPropagation(); startNetworkAd(); }}
                    disabled={netBusy || claiming}
                  >
                    {netBusy ? (
                      <><Spinner /> Loading ad…</>
                    ) : claiming ? (
                      <><Spinner /> Crediting…</>
                    ) : (
                      <><Play size={14} /> Watch video · +{formatEfy(ad.netReward)} EFY</>
                    )}
                  </button>
                </div>
              )}

              {(netNote || claimError) && <p className="ad-error">{netNote || claimError}</p>}
              {netBusy && (
                <div className="ad-progress">
                  <span style={{ width: '100%', opacity: 0.75 }} />
                </div>
              )}
            </div>

            <div className="ad-side-badge">
              <span className="ad-side-coin"><CoinMark size={18} /></span>
              <span>{reward ? 'Paid' : 'AdMob'}</span>
            </div>
          </div>
        </div>

        {!immersive && (
          <footer className="vc-footnote">
            <span><ShieldCheck size={11} /> AdMob rewarded video · {ad.advertiser}</span>
            <span className="vc-footnote-tag">
              {quota ? (quota.unlimited ? `Daily ads ${quota.used}/∞` : `Daily ads ${quota.used}/${quota.limit}`) : 'Rewarded ad'}
            </span>
          </footer>
        )}
      </article>
    );
  }

  return (
    <article className={cx('video-card', 'reel-card', 'feed-ad-card', immersive && 'reel-immersive')} style={AD_ACCENT}>
      <div className={cx('vc-stage-wrap', paused && 'paused')} ref={stageRef}>
        <div
          className="vc-stage"
          onClick={togglePlay}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => event.key === 'Enter' && togglePlay()}
          aria-label="Rewarded sponsored reel"
        >
          {immersive && (
            <span
              className="ad-fit-backdrop"
              aria-hidden="true"
              style={{ backgroundImage: ad.thumbnailUrl ? `url(${ad.thumbnailUrl})` : gradientFor(ad.id) }}
            />
          )}
          {videoMounted ? (
            <video
              ref={videoRef}
              className="vc-media"
              src={ad.videoUrl}
              poster={ad.thumbnailUrl || undefined}
              muted={muted}
              loop
              playsInline
              preload={dataSaver ? 'none' : 'metadata'}
              autoPlay={!dataSaver}
            />
          ) : (
            <div className="vc-poster">
              <span
                className="vc-poster-inner"
                style={{
                  backgroundImage: ad.thumbnailUrl ? `url(${ad.thumbnailUrl})` : undefined,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                  background: ad.thumbnailUrl ? undefined : gradientFor(ad.id),
                }}
              />
              <span className="vc-poster-label">
                <span className="big-icon"><Play size={24} fill="currentColor" /></span>
                <strong>Tap to load sponsored reel</strong>
                <span>Data Saver is on · timer starts when it plays</span>
              </span>
            </div>
          )}

          <span className="vc-shade-top" />
          <span className="vc-shade-bottom" />

          <header className="ad-top">
            <span className="ad-sponsored-chip">Sponsored</span>
            <span className="ad-advertiser">{copied}</span>
            <span className={cx('ad-reel-timer', reward && 'is-done')} aria-live="polite">
              {reward ? (
                <><CheckCircle2 size={12} /> Paid</>
              ) : remaining > 0 ? (
                <><Timer size={12} /> {remaining}s</>
              ) : (
                <><Gift size={12} /> Ready</>
              )}
            </span>
          </header>

          <div className="vc-top-actions">
            <button
              type="button"
              className="vc-glass-btn"
              onClick={(event) => { event.stopPropagation(); setMuted((value) => !value); }}
              aria-label={muted ? 'Unmute sponsored reel' : 'Mute sponsored reel'}
            >
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
          </div>

          <div className="vc-center-play">
            <span className="ring"><Play size={26} fill="currentColor" /></span>
          </div>

          <div className="ad-info">
            <div className="ad-reward-line">
              <span className="ad-coin"><CoinMark size={20} /></span>
              <strong>{reward ? `+${formatEfy(reward.earned)} EFY` : `${formatEfy(ad.netReward)} EFY`}</strong>
              <span className="ad-reward-caption">
                {reward ? 'Credited to your wallet' : remaining > 0 ? `${remaining}s left · watch to earn` : 'Ready to claim'}
              </span>
            </div>
            <h3>{ad.title}</h3>
            {ad.description && <p>{ad.description}</p>}

            {reward ? (
              <div className="ad-claimed">
                <CheckCircle2 size={16} />
                <span>Reward credited to your wallet</span>
              </div>
            ) : (
              <div className="ad-actions">
                <button
                  type="button"
                  className="btn btn-gold btn-sm ad-claim-btn"
                  onClick={(event) => { event.stopPropagation(); claimAd(); }}
                  disabled={claiming || remaining > 0}
                >
                  {claiming ? (
                    <><Spinner /> Crediting…</>
                  ) : remaining > 0 ? (
                    <><Clock3 size={14} /> {remaining}s · {formatEfy(ad.netReward)} EFY</>
                  ) : (
                    <><Gift size={14} /> Claim {formatEfy(ad.netReward)} EFY</>
                  )}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm ad-visit-btn"
                  onClick={(event) => { event.stopPropagation(); visit(); }}
                >
                  Visit <ArrowUpRight size={13} />
                </button>
              </div>
            )}

            {claimError && <p className="ad-error">{claimError}</p>}
            {!reward && (
              <div className="ad-progress">
                <span style={{ width: `${total ? ((total - remaining) / total) * 100 : 0}%` }} />
              </div>
            )}
          </div>

          <div className="ad-side-badge">
            <span className="ad-side-coin"><CoinMark size={18} /></span>
            <span>{reward ? 'Paid' : formatNumber(ad.views)} views</span>
          </div>
        </div>
      </div>

      {!immersive && (
        <footer className="vc-footnote">
          <span><ShieldCheck size={11} /> Sponsored · {ad.advertiser}</span>
          <span className="vc-footnote-tag">
            {quota ? (quota.unlimited ? `Daily ads ${quota.used}/∞` : `Daily ads ${quota.used}/${quota.limit}`) : 'Rewarded ad'}
          </span>
        </footer>
      )}
    </article>
  );
}
