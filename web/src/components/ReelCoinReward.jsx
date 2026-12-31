import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { FeedAdReel } from './FeedAdReel.jsx';
import { CoinMark } from './Coin.jsx';
import { cx } from '../lib/format.js';

const DEFAULT_CHARGE_MINUTES = 5;
const RING_R = 23;
const RING_C = 2 * Math.PI * RING_R;

const UNAVAILABLE_COPY = {
  quota_reached: 'Today’s rewarded-ad limit is done — try again tomorrow.',
  no_ads: 'No sponsored ad is available right now. Try again shortly.',
  phase1_off: 'Rewarded ads are currently off.',
  phase2_off: 'Rewarded ads are currently off.',
  reels_ads_off: 'Reels ads are currently off.',
  ad_gap_off: 'Ad gap is currently off.',
  circle_ad_off: 'The reward coin ad is currently off.',
  timer_ads_off: 'Timer ads are currently off.',
  load_failed: 'Ad could not load — check your connection and tap again.',
};

function readStamp(key) {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

function pad(value) {
  return String(value).padStart(2, '0');
}

export function ReelCoinReward() {
  const { user, platform, toast } = useApp();
  const key = user ? `earnify-reelcoin:${user.id}` : '';
  const [lastAt, setLastAt] = useState(() => (key ? readStamp(key) : 0));
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const closeTimer = useRef(0);

  useEffect(() => {
    if (!key) return;
    let stamp = readStamp(key);
    if (!stamp) {
      stamp = Date.now();
      try {
        localStorage.setItem(key, String(stamp));
      } catch {
        /* storage unavailable in private mode */
      }
    }
    setLastAt(stamp);
  }, [key]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  const finish = useCallback(() => {
    const stamp = Date.now();
    if (key) {
      try {
        localStorage.setItem(key, String(stamp));
      } catch {
        /* storage unavailable in private mode */
      }
    }
    setLastAt(stamp);
    setNow(stamp);
  }, [key]);

  const handleReward = useCallback(() => {
    finish();
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpen(false), 2200);
  }, [finish]);

  const handleUnavailable = useCallback((reason) => {
    toast(UNAVAILABLE_COPY[reason] || UNAVAILABLE_COPY.no_ads, 'info');
    setOpen(false);
  }, [toast]);

  if (!user || platform?.circleAdEnabled === false || !(platform?.phase1Enabled && platform?.phase2Enabled)) return null;

  const chargeMinutes = Number(platform?.circleAdCooldownMinutes ?? DEFAULT_CHARGE_MINUTES);
  const chargeMs = (Number.isFinite(chargeMinutes) && chargeMinutes > 0 ? chargeMinutes : DEFAULT_CHARGE_MINUTES) * 60 * 1000;
  const elapsed = Math.max(0, now - lastAt);
  const progress = Math.min(1, elapsed / chargeMs);
  const ready = progress >= 1;
  const secondsLeft = Math.ceil(Math.max(0, chargeMs - elapsed) / 1000);
  const clock = `${Math.floor(secondsLeft / 60)}:${pad(secondsLeft % 60)}`;

  const openAd = () => {
    if (!ready) {
      toast(`Coin charging · ${clock} left`, 'info');
      return;
    }
    setOpen(true);
  };

  return (
    <>
      <button
        type="button"
        className={cx('reel-coin', ready && 'is-ready')}
        onClick={openAd}
        aria-label={ready ? 'Play rewarded ad for EFY' : `Reward coin charging, ${clock} left`}
      >
        <span className="reel-coin-ring-wrap">
          <svg className="reel-coin-ring" viewBox="0 0 52 52" aria-hidden="true">
            <circle className="reel-coin-track" cx="26" cy="26" r={RING_R} />
            <circle
              className="reel-coin-progress"
              cx="26"
              cy="26"
              r={RING_R}
              style={{ strokeDasharray: RING_C, strokeDashoffset: RING_C * (1 - progress) }}
            />
          </svg>
          <span className="reel-coin-face"><CoinMark size={30} /></span>
        </span>
        <span className={cx('reel-coin-caption', ready && 'is-ready')}>
          {ready ? 'Tap · ad' : clock}
        </span>
      </button>

      {open && (
        <div className="reel-coin-overlay" role="dialog" aria-modal="true" aria-label="Rewarded ad">
          <FeedAdReel
            interval={99}
            immersive
            celebrate={false}
            surface="circle"
            onReward={handleReward}
            onUnavailable={handleUnavailable}
          />
          <button type="button" className="reel-coin-close" onClick={() => setOpen(false)} aria-label="Close rewarded ad">
            <X size={17} />
          </button>
        </div>
      )}
    </>
  );
}
