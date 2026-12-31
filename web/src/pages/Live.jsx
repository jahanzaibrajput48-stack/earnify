import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BadgeCheck, Building2, Eye, Radio } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { AppDock } from '../components/AppDock.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { Spinner } from '../components/ui.jsx';
import { cx } from '../lib/format.js';

function LiveSlide({ item, onOpen }) {
  const videoRef = useRef(null);

  useEffect(() => {
    const node = videoRef.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries[0]?.isIntersecting;
      if (visible) node.play().catch(() => {});
      else node.pause();
    }, { threshold: 0.6 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      className="live-slide"
      role="button"
      tabIndex={0}
      aria-label={`Open ${item.author.displayName}'s live`}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      {item.videoUrl ? (
        <video
          ref={videoRef}
          className="live-slide-video"
          src={item.videoUrl}
          poster={item.thumbnailUrl || undefined}
          muted
          loop
          playsInline
          autoPlay
          preload="metadata"
        />
      ) : item.thumbnailUrl ? (
        <img className="live-slide-video live-slide-poster" src={item.thumbnailUrl} alt="" />
      ) : (
        <div className="live-slide-video live-slide-fallback">
          <Radio size={34} />
        </div>
      )}
      <div className="live-slide-shade" />

      <div className="live-slide-top">
        <span className="live-slide-badge"><span className="live-slide-dot" /> LIVE</span>
        <span className="live-slide-viewers"><Eye size={13} /> {item.viewers}</span>
      </div>

      <div className="live-slide-meta">
        <Avatar src={item.author.avatarUrl} name={item.author.displayName} color={item.author.avatarColor} size="sm" />
        <div className="live-slide-author">
          <strong>
            {item.author.displayName}
            {item.author.monetizationVerified && <BadgeCheck size={13} className="verified-tick" />}
          </strong>
          <span>@{item.author.username}</span>
          {item.caption && <p>{item.caption}</p>}
        </div>
        <span className="live-slide-cta">Join</span>
      </div>
    </section>
  );
}

export function Live() {
  const { toast, platform } = useApp();
  const navigate = useNavigate();
  const [tab, setTab] = useState('foryou');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await api.get(`/live/active?tab=${tab}`);
      setItems(data.items || []);
    } catch (error) {
      if (!silent) toast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [tab, toast]);

  useEffect(() => {
    load();
    const timer = window.setInterval(() => {
      if (!document.hidden) load(true);
    }, 20000);
    return () => window.clearInterval(timer);
  }, [load]);

  return (
    <div className="reels-page live-hub">
      {platform?.agencyEnabled !== false && (
        <Link to="/agency" className="live-agency-btn" aria-label="Open Live Agency">
          <Building2 size={14} />
          <span>Agency</span>
        </Link>
      )}

      <div className="reels-feed">
        {loading ? (
          <section className="reels-slide">
            <div className="reels-loading"><Spinner /> Loading live…</div>
          </section>
        ) : items.length === 0 ? (
          <section className="reels-slide">
            <div className="reels-empty">
              <Radio size={28} />
              <h3>{tab === 'following' ? 'No lives from your circle' : 'Nobody is live right now'}</h3>
              <p>
                {tab === 'following'
                  ? 'When creators you follow go live, their room will open here.'
                  : 'Be the first one live — start a room with the + button.'}
              </p>
              {tab === 'following' ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTab('foryou')}>Browse For You</button>
              ) : (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/go-live')}>Go live</button>
              )}
            </div>
          </section>
        ) : (
          items.map((item) => (
            <LiveSlide key={item.id} item={item} onOpen={() => navigate(`/live/${item.id}`)} />
          ))
        )}
      </div>

      <nav className="reels-tabs" aria-label="Live feed">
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
      </nav>

      <AppDock immersive />
    </div>
  );
}
