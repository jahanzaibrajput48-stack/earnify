import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Film } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { AppDock } from '../components/AppDock.jsx';
import { FeedAdReel } from '../components/FeedAdReel.jsx';
import { ReelCoinReward } from '../components/ReelCoinReward.jsx';
import { VideoCard } from '../components/VideoCard.jsx';
import { Spinner } from '../components/ui.jsx';
import { cx } from '../lib/format.js';

export function Reels() {
  const { platform, toast } = useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const focusId = searchParams.get('post');
  const [tab, setTab] = useState('foryou');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const sentinel = useRef(null);
  const swipe = useRef(null);

  const adEvery = Math.max(1, Math.min(50, Number(platform?.adInterval) || 1));

  const load = useCallback(async (nextPage, { append = false } = {}) => {
    if (append) setMore(true);
    else setLoading(true);
    try {
      const data = await api.get(`/feed?tab=${tab}&kind=reels&page=${nextPage}&limit=4`);
      let next = data.items || [];
      if (!append && focusId) {
        let focus = next.find((post) => post.id === focusId);
        if (!focus) {
          try {
            const detail = await api.get(`/posts/${focusId}`);
            focus = detail.post || null;
          } catch {
            focus = null;
          }
        }
        if (focus) next = [focus, ...next.filter((post) => post.id !== focus.id)];
      }
      setItems((current) => {
        if (!append) return next;
        const seenIds = new Set(current.map((post) => post.id));
        return [...current, ...next.filter((post) => !seenIds.has(post.id))];
      });
      setHasMore(Boolean(data.hasMore));
      setPage(nextPage);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setLoading(false);
      setMore(false);
    }
  }, [toast, focusId, tab]);

  useEffect(() => {
    load(1);
  }, [load]);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting && !more && !loading) load(page + 1, { append: true });
    }, { rootMargin: '700px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, more, loading, page, load]);

  const updatePost = (next) => {
    setItems((current) => current.map((post) => (post.id === next.id ? next : post)));
  };

  const startSwipe = (event) => {
    if (event.target.closest('a, button, input')) return;
    swipe.current = { x: event.clientX, y: event.clientY };
  };

  const endSwipe = (post) => (event) => {
    const origin = swipe.current;
    swipe.current = null;
    if (!origin) return;
    const dx = event.clientX - origin.x;
    const dy = event.clientY - origin.y;
    if (dx < -70 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      navigate(`/u/${post.author.username}`);
    }
  };

  return (
    <div className="reels-page">
      <div className="reels-feed">
        {loading ? (
          <section className="reels-slide">
            <div className="reels-loading"><Spinner /> Loading reels…</div>
          </section>
        ) : items.length === 0 ? (
          <section className="reels-slide">
            <div className="reels-empty">
              <Film size={28} />
              <h3>{tab === 'following' ? 'Quiet in here' : 'No reels yet'}</h3>
              <p>{tab === 'following' ? 'Reels from creators you follow will land here.' : 'Publish a reel with the + button and it will show up here.'}</p>
              {tab === 'following' && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTab('foryou')}>Browse For You</button>
              )}
            </div>
          </section>
        ) : (
          items.map((post, index) => (
            <Fragment key={post.id}>
              <section
                className="reels-slide"
                onPointerDown={startSwipe}
                onPointerUp={endSwipe(post)}
                onPointerCancel={() => { swipe.current = null; }}
              >
                <VideoCard post={post} onUpdate={updatePost} immersive />
              </section>
              {(index + 1) % adEvery === 0 && platform?.reelsAdsEnabled === true && platform?.adGapEnabled !== false && (
                <FeedAdReel interval={adEvery} immersive />
              )}
            </Fragment>
          ))
        )}

        <div ref={sentinel} className="reels-sentinel">
          {more && <Spinner />}
          {!hasMore && items.length > 0 && <span>You are all caught up</span>}
        </div>
      </div>

      <nav className="reels-tabs" aria-label="Reel feed">
        <button
          type="button"
          className={cx('reels-tab', tab === 'foryou' && 'active')}
          onClick={() => setTab('foryou')}
        >
          For You
        </button>
        <button
          type="button"
          className={cx('reels-tab', tab === 'following' && 'active')}
          onClick={() => setTab('following')}
        >
          Following
        </button>
        <Link to="/live" className="reels-tab reels-tab-live">
          <span className="reels-live-dot" aria-hidden="true" /> Live
        </Link>
      </nav>

      <ReelCoinReward />
      <AppDock immersive />
    </div>
  );
}
