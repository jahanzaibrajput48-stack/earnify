import { useCallback, useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Play, Rocket, Timer } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { CoinMark } from '../components/Coin.jsx';
import { EmptyState, Loading, Modal, PageHead } from '../components/ui.jsx';
import { cx, formatEfy, formatNumber, gradientFor, timeAgo } from '../lib/format.js';

function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

function PostThumb({ post, large = false }) {
  return (
    <span className={cx('boost-thumb', large && 'is-large')}>
      {post.thumbnailUrl
        ? <img src={post.thumbnailUrl} alt="" loading="lazy" />
        : post.type === 'post' && post.videoUrl
          ? <img src={post.videoUrl} alt="" loading="lazy" />
          : (
            <span className="boost-thumb-fallback" style={{ background: gradientFor(post.id) }}>
              {post.type === 'post' ? <ImageIcon size={16} /> : <Play size={16} fill="currentColor" />}
            </span>
          )}
    </span>
  );
}

export function Boost() {
  const { toast, refreshMe } = useApp();
  const [state, setState] = useState(null);
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState('');
  const [method, setMethod] = useState('coins');
  const [minutes, setMinutes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [ad, setAd] = useState(null);
  const [adRemaining, setAdRemaining] = useState(0);
  const [adClaiming, setAdClaiming] = useState(false);
  const adDeadlineRef = useRef(0);
  const adClaimedRef = useRef('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [boostState, myPosts] = await Promise.all([
        api.get('/boosts/state'),
        api.get('/boosts/posts'),
      ]);
      setState(boostState);
      setPosts(myPosts.items || []);
      setMinutes((current) => current ?? boostState.coinOptions?.[0]?.minutes ?? null);
      setSelected((current) => current || myPosts.items?.[0]?.id || '');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const active = state?.active && new Date(state.active.endsAt).getTime() > now ? state.active : null;
  const cooldownUntil = state?.nextEligibleAt ? new Date(state.nextEligibleAt).getTime() : 0;
  const cooldownLeft = !active && cooldownUntil > now ? cooldownUntil - now : 0;
  const option = state?.coinOptions?.find((item) => item.minutes === minutes) || state?.coinOptions?.[0];
  const selectedPost = posts.find((post) => post.id === selected) || null;
  const canStart = Boolean(state?.enabled && selectedPost && !active && cooldownLeft <= 0 && !busy);

  const startCoinBoost = async () => {
    if (!canStart || !option) return;
    setBusy(true);
    try {
      const data = await api.post('/boosts/coin', { postId: selected, minutes: option.minutes });
      setState(data.state);
      refreshMe();
      toast(`Boost live — agle ${option.minutes} minutes tak feed me upar.`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const openAd = async () => {
    if (!canStart) return;
    setBusy(true);
    try {
      const data = await api.post('/boosts/ad/session', { postId: selected });
      adClaimedRef.current = '';
      adDeadlineRef.current = Date.now() + data.ad.timerSeconds * 1000;
      setAd(data);
      setAdRemaining(data.ad.timerSeconds);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const claimAd = useCallback(async () => {
    if (!ad || adClaiming || adClaimedRef.current === ad.sessionId) return;
    adClaimedRef.current = ad.sessionId;
    setAdClaiming(true);
    try {
      const data = await api.post('/boosts/ad/complete', {
        sessionId: ad.sessionId,
        watchedSeconds: ad.ad.timerSeconds,
      });
      setAd(null);
      setState(data.state);
      refreshMe();
      toast(`Ad complete — ${data.minutes} min ka boost live hai.`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAdClaiming(false);
    }
  }, [ad, adClaiming, refreshMe, toast]);

  useEffect(() => {
    if (!ad) return undefined;
    const tick = () => {
      const left = Math.max(0, Math.ceil((adDeadlineRef.current - Date.now()) / 1000));
      setAdRemaining(left);
      if (left <= 0) claimAd();
    };
    const timer = window.setInterval(tick, 250);
    tick();
    return () => window.clearInterval(timer);
  }, [ad, claimAd]);

  if (loading && !state) return <Loading label="Loading boost engine…" />;

  const activeTotal = active ? active.minutes * 60000 : 0;
  const activeLeft = active ? new Date(active.endsAt).getTime() - now : 0;
  const activePercent = activeTotal ? Math.min(100, Math.round(((activeTotal - activeLeft) / activeTotal) * 100)) : 0;
  const adPercent = ad ? Math.min(100, Math.round(((ad.ad.timerSeconds - adRemaining) / Math.max(1, ad.ad.timerSeconds)) * 100)) : 0;

  return (
    <div className="page boost-page">
      <PageHead
        eyebrow={<span className="eyebrow"><Rocket size={12} /> Creator boost</span>}
        title="Boost"
        sub="Apni purani reels ya posts ko feed me upar le kar aayen — EFY coins se ya ek rewarded ad dekh kar. Boost ke doran aap ka purana content ki jagah boosted video dikhti hai."
      />

      {!state?.enabled && (
        <div className="card boost-notice">
          <Rocket size={16} />
          <div>
            <strong>Boosts are paused</strong>
            <p className="fs-11 muted">Platform admin ne boost system filhal band rakha hai. Thori dair baad check karein.</p>
          </div>
        </div>
      )}

      {active && (
        <div className="card boost-active">
          <div className="boost-active-top">
            <PostThumb post={active.post} large />
            <div className="meta">
              <span className="badge badge-gold no-dot"><Rocket size={11} /> Boost live</span>
              <strong>{active.post?.caption || 'Boosted upload'}</strong>
              <span className="fs-10 muted">
                {active.method === 'coins' ? `Paid ${formatEfy(active.coinsSpent)} EFY` : 'Won via rewarded ad'} · started {timeAgo(active.startsAt)}
              </span>
            </div>
            <div className="boost-active-count">
              <span className="fs-9 muted">Ends in</span>
              <strong>{clock(activeLeft)}</strong>
            </div>
          </div>
          <div className="boost-progress"><span style={{ width: `${activePercent}%` }} /></div>
          <p className="fs-10 muted">Aap ki ye upload ab viewers ke For You feed me us author ke purane content ki jagah show ho rahi hai.</p>
        </div>
      )}

      {!active && cooldownLeft > 0 && (
        <div className="card boost-notice">
          <Timer size={16} />
          <div>
            <strong>Next boost in {clock(cooldownLeft)}</strong>
            <p className="fs-11 muted">Boosts ke darmiyan gap zaroori hai — ek sath multiple boosts nahi chal sakti.</p>
          </div>
        </div>
      )}

      {!active && cooldownLeft <= 0 && state?.enabled && (
        <>
          <div className="card boost-card">
            <div className="card-head">
              <div>
                <h3>1. Apna content chunein</h3>
                <p className="sub">Sirf aap ki published reels aur posts boost ho sakti hain</p>
              </div>
              <span className="badge badge-muted no-dot">{posts.length} eligible</span>
            </div>
            <div className="card-body">
              {posts.length === 0 ? (
                <EmptyState icon={Rocket} title="Koi upload nahi mili">
                  Pehle koi reel ya photo post publish karein, phir usse boost karein.
                </EmptyState>
              ) : (
                <div className="boost-posts">
                  {posts.map((post) => (
                    <button
                      key={post.id}
                      type="button"
                      className={cx('boost-post', selected === post.id && 'is-selected')}
                      onClick={() => setSelected(post.id)}
                    >
                      <PostThumb post={post} />
                      <span className="lift">
                        <span className="fs-9 strong">{post.type === 'post' ? 'Post' : 'Reel'}</span>
                        <span className="fs-9 muted"><Play size={9} /> {formatNumber(post.views)}</span>
                      </span>
                      {selected === post.id && <span className="boost-check">✓</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="card boost-card">
            <div className="card-head">
              <div>
                <h3>2. Boost ka tareeqa chunein</h3>
                <p className="sub">Coins se time khareedein, ya ad dekh kar zyada time payen</p>
              </div>
            </div>
            <div className="card-body col gap-12">
              <div className="boost-methods" role="tablist" aria-label="Boost method">
                <button
                  type="button"
                  role="tab"
                  aria-selected={method === 'coins'}
                  className={cx('boost-method', method === 'coins' && 'active')}
                  onClick={() => setMethod('coins')}
                >
                  <CoinMark size={14} /> Coins
                  <span className="fs-9 muted">Direct time</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={method === 'ads'}
                  className={cx('boost-method', method === 'ads' && 'active')}
                  onClick={() => setMethod('ads')}
                >
                  <Play size={14} /> Watch ad
                  <span className="fs-9 muted">More time</span>
                </button>
              </div>

              {method === 'coins' ? (
                <div className="col gap-12">
                  <div className="boost-options">
                    {(state.coinOptions || []).map((item) => (
                      <button
                        key={item.minutes}
                        type="button"
                        className={cx('boost-option', option?.minutes === item.minutes && 'active')}
                        onClick={() => setMinutes(item.minutes)}
                      >
                        <strong>{item.minutes} min</strong>
                        <span><CoinMark size={11} /> {formatEfy(item.coins)} EFY</span>
                      </button>
                    ))}
                  </div>
                  <div className="boost-summary">
                    <div className="row between wrap gap-8">
                      <span className="fs-11">Selected: <strong>{option?.minutes || 0} minutes</strong> boost</span>
                      <span className="fs-11">Wallet: <strong>{formatEfy(state.balance)} EFY</strong></span>
                    </div>
                    <button type="button" className="btn btn-primary btn-sm" onClick={startCoinBoost} disabled={!canStart || !option}>
                      {busy ? 'Starting…' : <><Rocket size={13} /> Boost {option?.minutes || 0} min — {formatEfy(option?.coins || 0)} EFY</>}
                    </button>
                  </div>
                  <p className="fs-9 muted">Time zyada chunein to coins bhi zyada lagte hain — options admin ke set kiye hue rates se aate hain.</p>
                </div>
              ) : (
                <div className="col gap-12">
                  <div className="boost-ad-box">
                    <Play size={18} />
                    <div>
                      <strong>1 ad = {state.adMinutes} minutes boost</strong>
                      <p className="fs-10 muted">Ad ka poora timer mukammal hone ke baad hi boost activate hota hai. Ads se coins se zyada time milta hai.</p>
                    </div>
                  </div>
                  <button type="button" className="btn btn-primary btn-sm" onClick={openAd} disabled={!canStart}>
                    {busy ? 'Loading ad…' : <><Play size={13} /> Watch ad — {state.adMinutes} min boost</>}
                  </button>
                </div>
              )}
            </div>
          </div>

          {state.history?.length > 0 && (
            <div className="card boost-card">
              <div className="card-head">
                <div>
                  <h3>Boost history</h3>
                  <p className="sub">Your last boosts and how long each ran</p>
                </div>
              </div>
              <div className="card-body col gap-8">
                {state.history.map((item) => (
                  <div key={item.id} className="boost-history-row">
                    <PostThumb post={item.post || { id: item.id, type: 'reel' }} />
                    <span className="meta">
                      <strong>{item.post?.caption || 'Upload'}</strong>
                      <span className="fs-9 muted">
                        {item.method === 'coins' ? `Coins · ${formatEfy(item.coinsSpent)} EFY` : 'Rewarded ad'} · {item.minutes} min · {timeAgo(item.createdAt)}
                      </span>
                    </span>
                    <span className={cx('badge', item.status === 'active' ? 'badge-gold' : 'badge-muted', 'no-dot')}>
                      {item.status === 'active' ? 'Live' : 'Ended'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <Modal
        open={Boolean(ad)}
        onClose={() => { if (!adClaiming) setAd(null); }}
        title="Watch to boost"
        subtitle={ad ? `${ad.ad.advertiser} · ${ad.boostMinutes} minutes ka boost milega` : ''}
        size="lg"
        closeOnBackdrop={false}
      >
        {ad && (
          <div className="boost-ad-modal">
            <div className="boost-ad-stage">
              {ad.ad.videoUrl
                ? <video src={ad.ad.videoUrl} poster={ad.ad.thumbnailUrl || undefined} autoPlay muted loop playsInline />
                : <div className="boost-ad-poster" style={ad.ad.thumbnailUrl ? { backgroundImage: `url(${ad.ad.thumbnailUrl})` } : undefined}>{ad.ad.title}</div>}
              <div className="boost-ad-timer">
                <Timer size={13} /> {adRemaining > 0 ? `${adRemaining}s left` : 'Claiming…'}
              </div>
            </div>
            <div className="boost-progress"><span style={{ width: `${adPercent}%` }} /></div>
            <div className="row between wrap gap-8">
              <span className="fs-10 muted">Ad poora dekhne ke baad boost khud activate ho jayega.</span>
              <button type="button" className="btn btn-primary btn-sm" onClick={claimAd} disabled={adClaiming || adRemaining > 0}>
                {adClaiming ? 'Activating…' : adRemaining > 0 ? `${adRemaining}s…` : <><Rocket size={13} /> Activate boost</>}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
