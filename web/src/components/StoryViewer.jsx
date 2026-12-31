import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BarChart3, Heart, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from './Avatar.jsx';
import { Spinner } from './ui.jsx';
import { cx, formatNumber, timeAgo } from '../lib/format.js';
import { useBackHandler } from '../lib/backNav.js';

const EMOJIS = ['❤️', '😂', '😮', '😢', '🔥', '👏'];
const STORY_MS = 5000;

export function StoryViewer({ groups, startIndex = 0, onClose, onChanged }) {
  const { toast } = useApp();
  const [data, setData] = useState(groups);
  const [groupIndex, setGroupIndex] = useState(startIndex);
  const [itemIndex, setItemIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [sent, setSent] = useState(null);
  const [bursts, setBursts] = useState([]);
  const [analytics, setAnalytics] = useState({ open: false, loading: false, data: null, error: '' });
  const elapsed = useRef(0);
  const pressRef = useRef(null);
  const shellRef = useRef(null);
  const videoRef = useRef(null);
  const burstSeq = useRef(0);
  const stateRef = useRef({ data, groupIndex, itemIndex });
  stateRef.current = { data, groupIndex, itemIndex };

  const group = data[groupIndex];
  const item = group?.items[itemIndex];
  const isVideo = Boolean(item) && (item.mediaKind === 'video' || /\.(mp4|webm|mov|m4v|3gp)(\?|$)/i.test(item.mediaUrl || ''));

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);

  useEffect(() => {
    elapsed.current = 0;
    setProgress(0);
    setSent(null);
    setAnalytics({ open: false, loading: false, data: null, error: '' });
  }, [groupIndex, itemIndex]);

  useEffect(() => {
    if (!item) return;
    api.post(`/stories/${item.id}/view`).catch(() => {});
    setData((current) => current.map((g, gIdx) => (
      gIdx !== groupIndex
        ? g
        : { ...g, seenAll: g.items.every((it, iIdx) => iIdx === itemIndex || it.seen), items: g.items.map((it, iIdx) => (iIdx === itemIndex && !it.seen ? { ...it, seen: true } : it)) }
    )));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupIndex, itemIndex, item?.id]);

  const close = useCallback(() => {
    onChanged?.(stateRef.current.data);
    onClose?.();
  }, [onChanged, onClose]);

  const goNext = useCallback(() => {
    const { data: current, groupIndex: g, itemIndex: i } = stateRef.current;
    const active = current[g];
    if (!active) return close();
    if (i + 1 < active.items.length) {
      setItemIndex(i + 1);
      return;
    }
    if (g + 1 < current.length) {
      setGroupIndex(g + 1);
      setItemIndex(0);
      return;
    }
    close();
  }, [close]);

  const goPrev = useCallback(() => {
    const { data: current, groupIndex: g, itemIndex: i } = stateRef.current;
    if (i > 0) {
      setItemIndex(i - 1);
      return;
    }
    if (g > 0) {
      setGroupIndex(g - 1);
      setItemIndex(Math.max(0, current[g - 1].items.length - 1));
    }
  }, []);

  useEffect(() => {
    if (paused || analytics.open || !item || isVideo) return undefined;
    const timer = setInterval(() => {
      elapsed.current += 100;
      setProgress(Math.min(100, (elapsed.current / STORY_MS) * 100));
      if (elapsed.current >= STORY_MS) {
        clearInterval(timer);
        goNext();
      }
    }, 100);
    return () => clearInterval(timer);
  }, [paused, analytics.open, groupIndex, itemIndex, item?.id, isVideo, goNext]);

  useEffect(() => {
    if (!isVideo) return;
    const video = videoRef.current;
    if (!video) return;
    if (paused || analytics.open) {
      video.pause();
      return;
    }
    const attempt = video.play();
    if (attempt?.catch) {
      attempt.catch(() => {
        if (!video.muted) {
          video.muted = true;
          video.play().catch(() => {});
        }
      });
    }
  }, [isVideo, paused, analytics.open, groupIndex, itemIndex, item?.id]);

  useBackHandler(() => {
    if (analytics.open) {
      setAnalytics({ open: false, loading: false, data: null, error: '' });
      setPaused(false);
    } else {
      close();
    }
  });

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') {
        if (analytics.open) setAnalytics({ open: false, loading: false, data: null, error: '' });
        else close();
      }
      if (!analytics.open && event.key === 'ArrowRight') goNext();
      if (!analytics.open && event.key === 'ArrowLeft') goPrev();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [close, goNext, goPrev, analytics.open]);

  const spawnBurst = (emoji, originEl, kind = 'wave') => {
    if (!originEl || !shellRef.current) return;
    const rect = originEl.getBoundingClientRect();
    const shellRect = shellRef.current.getBoundingClientRect();
    const baseX = rect.left - shellRect.left + rect.width / 2;
    const baseY = rect.top - shellRect.top + rect.height / 2;
    const count = kind === 'like' ? 5 : 6;
    const tokens = Array.from({ length: count }).map((_, index) => ({
      id: `b${burstSeq.current += 1}`,
      kind,
      emoji,
      x: baseX + (Math.random() * 26 - 13),
      y: baseY - Math.random() * 6,
      dx: (index % 2 === 0 ? 1 : -1) * (16 + Math.random() * 26),
      delay: index * 80,
      size: (kind === 'like' ? 18 : 20) + Math.random() * 10,
      duration: kind === 'like' ? 1500 : 1300,
    }));
    setBursts((current) => [...current, ...tokens]);
    setTimeout(() => {
      setBursts((current) => current.filter((burst) => !tokens.some((token) => token.id === burst.id)));
    }, 2600);
  };

  if (!group || !item) return null;

  const hoursLeft = Math.max(1, Math.round((new Date(item.expiresAt).getTime() - Date.now()) / 3600000));

  const onPointerDown = (event) => {
    pressRef.current = { x: event.clientX, at: Date.now() };
    setPaused(true);
  };

  const onPointerUp = (event) => {
    const press = pressRef.current;
    pressRef.current = null;
    setPaused(false);
    if (!press) return;
    if (Date.now() - press.at > 260) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    if (x < rect.width * 0.35) goPrev();
    else if (x > rect.width * 0.65) goNext();
  };

  const toggleLike = async (originEl) => {
    const wasLiked = item.liked;
    if (!wasLiked) spawnBurst('❤️', originEl, 'like');
    try {
      const result = await api.post(`/stories/${item.id}/like`);
      setData((current) => current.map((g, gIdx) => (
        gIdx !== groupIndex
          ? g
          : { ...g, items: g.items.map((it, iIdx) => (iIdx === itemIndex ? { ...it, liked: result.liked, likeCount: result.likeCount } : it)) }
      )));
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const react = async (emoji, originEl) => {
    setSent(emoji);
    spawnBurst(emoji, originEl, 'wave');
    try {
      await api.post(`/stories/${item.id}/react`, { emoji });
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const openAnalytics = async () => {
    setPaused(true);
    setAnalytics({ open: true, loading: true, data: null, error: '' });
    try {
      const result = await api.get(`/stories/${item.id}/reactors`);
      setAnalytics({ open: true, loading: false, data: result, error: '' });
    } catch (error) {
      setAnalytics({ open: true, loading: false, data: null, error: error.message });
    }
  };

  const closeAnalytics = () => {
    setAnalytics({ open: false, loading: false, data: null, error: '' });
    setPaused(false);
  };

  const totalReactions = item.reactions.reduce((sum, entry) => sum + Number(entry.count || 0), 0);
  const analyticsRows = analytics.data
    ? [
      ...analytics.data.reactions.map((entry) => ({ key: `r-${entry.user.id}-${entry.at}`, user: entry.user, mark: entry.emoji, at: entry.at })),
      ...analytics.data.likes.map((entry) => ({ key: `l-${entry.user.id}`, user: entry.user, mark: '❤️', at: entry.at, like: true })),
    ].sort((a, b) => new Date(b.at) - new Date(a.at))
    : [];

  return createPortal(
    <div className="story-viewer" role="dialog" aria-modal="true" aria-label={`${group.user.displayName} story`}>
      <div className="sv-shell" ref={shellRef}>
        <div className="sv-top">
          <div className="sv-progress">
            {group.items.map((story, index) => (
              <span key={story.id}>
                <i style={{ width: `${index < itemIndex ? 100 : index === itemIndex ? progress : 0}%` }} />
              </span>
            ))}
          </div>
          <header className="sv-head">
            <Avatar src={group.user.avatarUrl} name={group.user.displayName} color={group.user.avatarColor} size="sm" />
            <div className="sv-id">
              <strong>{group.isSelf ? 'Your story' : group.user.displayName}</strong>
              <span>{timeAgo(item.createdAt)} · {group.isSelf ? '24h story' : `@${group.user.username}`}</span>
            </div>
            <button type="button" className="sv-close" onClick={close} aria-label="Close story"><X size={18} /></button>
          </header>
        </div>

        <div
          className="sv-stage"
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => { pressRef.current = null; setPaused(false); }}
          onContextMenu={(event) => event.preventDefault()}
        >
          {isVideo ? (
            <video
              key={item.id}
              ref={videoRef}
              src={item.mediaUrl}
              playsInline
              preload="auto"
              draggable={false}
              onTimeUpdate={(event) => {
                const video = event.currentTarget;
                if (!video.duration || !Number.isFinite(video.duration)) return;
                setProgress(Math.min(100, (video.currentTime / video.duration) * 100));
              }}
              onEnded={goNext}
            />
          ) : (
            <img src={item.mediaUrl} alt={item.caption || 'Story'} draggable={false} />
          )}
          {item.caption && <span className="sv-caption">{item.caption}</span>}
        </div>

        {bursts.length > 0 && (
          <div className="sv-bursts" aria-hidden="true">
            {bursts.map((burst) => (
              <span
                key={burst.id}
                className={cx('sv-burst', burst.kind === 'like' && 'is-like')}
                style={{
                  left: burst.x,
                  top: burst.y,
                  fontSize: burst.size,
                  animationDelay: `${burst.delay}ms`,
                  animationDuration: `${burst.duration}ms`,
                  '--dx': `${burst.dx}px`,
                }}
              >
                {burst.emoji}
              </span>
            ))}
          </div>
        )}

        <footer className="sv-foot">
          {group.isSelf ? (
            <>
              <div className="sv-self-metrics">
                <button type="button" className="sv-metric" onClick={openAnalytics}>
                  <strong>{formatNumber(item.viewCount)}</strong><span>Views</span>
                </button>
                <button type="button" className="sv-metric" onClick={openAnalytics}>
                  <strong>{formatNumber(item.likeCount)}</strong><span>Likes</span>
                </button>
                <button type="button" className="sv-metric" onClick={openAnalytics}>
                  <strong>{formatNumber(totalReactions)}</strong><span>Reactions</span>
                </button>
              </div>
              <div className="sv-meta sv-meta-center">
                <BarChart3 size={12} />
                <span>Tap a metric to see who reacted · story ends in {hoursLeft}h</span>
              </div>
            </>
          ) : (
            <>
              <div className="sv-reactions">
                {EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className={cx('sv-emoji', sent === emoji && 'active')}
                    onClick={(event) => react(emoji, event.currentTarget)}
                    aria-label={`React ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              <div className="sv-meta">
                <span>{formatNumber(item.viewCount)} views · {hoursLeft}h left</span>
                <button type="button" className={cx('sv-like', item.liked && 'active')} onClick={(event) => toggleLike(event.currentTarget)}>
                  <Heart size={13} fill={item.liked ? 'currentColor' : 'none'} /> {formatNumber(item.likeCount)}
                </button>
              </div>
            </>
          )}
        </footer>

        {analytics.open && (
          <>
            <div className="sv-analytics-backdrop" onClick={closeAnalytics} />
            <div className="sv-analytics" role="dialog" aria-label="Story activity">
              <div className="sv-analytics-head">
                <strong>Story activity</strong>
                <button type="button" className="sv-close" onClick={closeAnalytics} aria-label="Close activity"><X size={16} /></button>
              </div>
              {analytics.loading ? (
                <div className="row center" style={{ padding: '20px 0 26px' }}><Spinner /></div>
              ) : analytics.error ? (
                <p className="sv-empty">{analytics.error}</p>
              ) : (
                <>
                  <div className="sv-analytics-totals">
                    <div><strong>{formatNumber(analytics.data.views)}</strong><span>Views</span></div>
                    <div><strong>{formatNumber(analytics.data.likes.length)}</strong><span>Likes</span></div>
                    <div><strong>{formatNumber(analytics.data.reactions.length)}</strong><span>Reactions</span></div>
                  </div>
                  {analytics.data.reactions.length > 0 && (
                    <div className="sv-analytics-chips">
                      {Object.entries(analytics.data.reactions.reduce((acc, entry) => {
                        acc[entry.emoji] = (acc[entry.emoji] || 0) + 1;
                        return acc;
                      }, {})).map(([emoji, count]) => (
                        <span key={emoji} className="sv-analytics-chip">{emoji} {count}</span>
                      ))}
                    </div>
                  )}
                  <div className="sv-analytics-list">
                    {analyticsRows.length === 0 && <p className="sv-empty">No reactions yet. Your followers can react with emojis or a like.</p>}
                    {analyticsRows.map((row) => (
                      <div key={row.key} className="sv-person">
                        <Avatar src={row.user.avatarUrl} name={row.user.displayName} color={row.user.avatarColor} size="sm" />
                        <div className="meta">
                          <strong>{row.user.displayName}</strong>
                          <span>@{row.user.username} · {timeAgo(row.at)}</span>
                        </div>
                        <span className="mark">{row.mark}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
