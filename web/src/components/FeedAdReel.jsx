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

const AD_ACCENT = {
  '--accent': 'var(--rose)',
  '--accent-2': 'var(--rose-bright)',
  '--accent-soft': 'var(--rose-soft)',
  '--accent-line': 'var(--rose-line)',
  '--accent-glow': 'var(--rose-glow)',
};

export function FeedAdReel({ interval = 1, immersive = false, celebrate = true, surface = 'reels', onReward, onUnavailable }) {
  const { user, dataSaver, toast, refreshMe } = useApp();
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
    if (!inView || requested.current) return;
    requested.current = true;
    setState('loading');
    api
      .get(`/watch/next?afterReels=${Math.max(1, interval)}&mode=cadence&surface=${encodeURIComponent(surface)}`)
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
        setState('ready');
      })
      .catch(() => {
        setState('unavailable');
        handlers.current.onUnavailable?.('load_failed');
      });
  }, [inView, interval, surface, user?.id]);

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

  useEffect(() => {
    if (state !== 'ready' || reward || paused || !inView || !videoMounted) return undefined;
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
    if (state === 'ready' && inView && videoMounted && !reward && remaining === 0) claimAd();
  }, [state, inView, videoMounted, reward, remaining, claimAd]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    if (state === 'ready' && inView && !paused) video.play().catch(() => setPaused(true));
    else video.pause();
  }, [state, inView, paused, muted, videoMounted]);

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
