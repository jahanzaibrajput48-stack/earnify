import { useNavigate } from 'react-router-dom';
import {
  BadgeCheck,
  Bookmark,
  Check,
  Heart,
  MessageCircle,
  Pause,
  Play,
  Plus,
  Send,
  Sparkles,
} from 'lucide-react';
import { Avatar } from './Avatar.jsx';
import { RichText } from './RichText.jsx';
import { CommentsDrawer } from './CommentsDrawer.jsx';
import { ShareSheet } from './ShareSheet.jsx';
import { useApp } from '../context/AppContext.jsx';
import { usePostActions } from '../hooks/usePostActions.js';
import { api } from '../lib/api.js';
import { cx, formatNumber, gradientFor, timeAgo } from '../lib/format.js';
import { useEffect, useRef, useState } from 'react';

let activeInlineVideo = null;

export function HomeCard({ post, onUpdate }) {
  const { user } = useApp();
  const navigate = useNavigate();
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [inlinePlaying, setInlinePlaying] = useState(false);
  const inlineVideo = useRef(null);
  const inlineMediaRef = useRef(null);
  const tapTimer = useRef(null);
  const cardRef = useRef(null);
  const completeLogged = useRef(false);
  const viewLogged = useRef(false);
  const prevTimeRef = useRef(0);
  const { busy, toggle, toggleFollow, registerShare, setCommentCount } = usePostActions(post, onUpdate);

  const markComplete = () => {
    if (completeLogged.current) return;
    completeLogged.current = true;
    api.post(`/posts/${post.id}/complete`).catch(() => {});
  };

  const photos = post.type === 'post'
    ? (Array.isArray(post.images) && post.images.length ? post.images : post.videoUrl ? [post.videoUrl] : [])
    : [];
  const isImage = post.type === 'post' && (post.mediaKind || 'image') === 'image' && photos.length > 0;
  const isVideo = !isImage && Boolean(post.videoUrl);
  const isOwn = user?.id === post.author.id;
  const isOfficial = Boolean(post.author.role && post.author.role !== 'USER');
  const typeLabel = post.type === 'live' ? 'Live' : post.type === 'reel' ? 'Reel' : isImage ? 'Photo' : 'Text';

  const open = () => {
    if (post.type === 'live') navigate(`/live/${post.id}`);
    else if (post.type === 'reel') navigate(`/reels?post=${post.id}`);
    else navigate(`/p/${post.id}`);
  };

  const isLive = post.type === 'live';
  const isPlayer = post.type === 'reel';

  const toggleInlinePlay = () => {
    const element = inlineVideo.current;
    if (!element) return;
    if (element.paused) {
      const attempt = element.play();
      if (attempt && attempt.catch) attempt.catch(() => {});
    } else {
      element.pause();
    }
  };

  // Single tap: pause/play (icons show while paused). Double tap: open the reels player.
  const handleInlineTap = (event) => {
    event.stopPropagation();
    if (tapTimer.current) {
      window.clearTimeout(tapTimer.current);
      tapTimer.current = null;
      navigate(`/reels?post=${post.id}`);
      return;
    }
    tapTimer.current = window.setTimeout(() => {
      tapTimer.current = null;
      toggleInlinePlay();
    }, 260);
  };

  useEffect(() => () => {
    if (tapTimer.current) window.clearTimeout(tapTimer.current);
    const element = inlineVideo.current;
    if (element && activeInlineVideo === element) activeInlineVideo = null;
  }, []);

  useEffect(() => {
    completeLogged.current = false;
    viewLogged.current = false;
    prevTimeRef.current = 0;
  }, [post.id]);

  // A Home card counts one real view once it has been mostly visible for a moment.
  useEffect(() => {
    const node = cardRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;
    let timer = null;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          if (!timer && !viewLogged.current) {
            timer = window.setTimeout(() => {
              timer = null;
              if (viewLogged.current) return;
              viewLogged.current = true;
              api.post(`/posts/${post.id}/view`).catch(() => {});
            }, 1500);
          }
        } else if (timer) {
          window.clearTimeout(timer);
          timer = null;
        }
      }
    }, { threshold: [0.6] });
    observer.observe(node);
    return () => {
      observer.disconnect();
      if (timer) window.clearTimeout(timer);
    };
  }, [post.id]);

  // Photo posts count as fully watched after 3 seconds on screen.
  useEffect(() => {
    const node = cardRef.current;
    if (!isImage || !node || typeof IntersectionObserver === 'undefined') return undefined;
    let timer = null;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          if (!timer) timer = window.setTimeout(markComplete, 3000);
        } else if (timer) {
          window.clearTimeout(timer);
          timer = null;
        }
      }
    }, { threshold: [0.6] });
    observer.observe(node);
    return () => {
      observer.disconnect();
      if (timer) window.clearTimeout(timer);
    };
  }, [isImage, post.id]);

  // Pause inline reels when scrolled away or when the tab/app is hidden.
  useEffect(() => {
    const node = inlineMediaRef.current;
    if (!isVideo || !isPlayer || !node) return undefined;
    const pauseVideo = () => {
      const element = inlineVideo.current;
      if (element && !element.paused) element.pause();
    };
    let observer = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        const entry = entries[0];
        if (entry && entry.intersectionRatio < 0.25) pauseVideo();
      }, { threshold: [0, 0.25, 0.6] });
      observer.observe(node);
    }
    const onVisibility = () => {
      if (document.hidden) pauseVideo();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (observer) observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isVideo, isPlayer, post.id]);

  const handleInlineTime = (event) => {
    const video = event.currentTarget;
    if (!(video.duration && Number.isFinite(video.duration) && video.duration > 0)) return;
    const time = video.currentTime;
    const reachedEnd = time >= video.duration - 0.35;
    const wrapped = prevTimeRef.current - time > 1 && prevTimeRef.current >= video.duration * 0.8;
    if (reachedEnd || wrapped) markComplete();
    prevTimeRef.current = time;
  };

  const openCard = (event) => {
    if (event.defaultPrevented) return;
    if (event.target.closest('a, button, input, textarea, select, [contenteditable="true"]')) return;
    const selection = window.getSelection();
    if (selection && selection.toString().trim()) return;
    open();
  };

  return (
    <article
      ref={cardRef}
      className={cx('home-card', isPlayer && 'home-card-reel')}
      onClick={isPlayer ? openCard : undefined}
    >
      <header className="hc-head">
        <button
          type="button"
          className={cx('hc-author', post.author.livePostId && 'is-live')}
          onClick={() => navigate(post.author.livePostId ? `/live/${post.author.livePostId}` : `/u/${post.author.username}`)}
        >
          {post.author.livePostId ? (
            <span className="dp-live-ring">
              <Avatar src={post.author.avatarUrl} name={post.author.displayName} color={post.author.avatarColor} size="sm" />
            </span>
          ) : (
            <Avatar src={post.author.avatarUrl} name={post.author.displayName} color={post.author.avatarColor} size="sm" />
          )}
          <span className="meta">
            <span className="name">
              {post.author.displayName}
              {post.author.monetizationVerified && <BadgeCheck size={12} className="verified-tick" />}
              {isOfficial && <span className="badge badge-gold no-dot">OFFICIAL</span>}
              {post.author.livePostId && <span className="badge badge-rose no-dot">LIVE</span>}
            </span>
            <span className="sub">@{post.author.username} · {timeAgo(post.createdAt)} · {typeLabel}</span>
          </span>
        </button>
        {!isOwn && (
          <button
            type="button"
            className={cx('hc-follow', post.viewer.following && 'following')}
            onClick={toggleFollow}
            disabled={busy === 'follow'}
          >
            {post.viewer.following ? <><Check size={11} /> Following</> : <><Plus size={11} /> Follow</>}
          </button>
        )}
      </header>

      {isImage && photos.length > 1 && (
        <div
          className="hc-media is-photo hc-gallery"
          onClick={open}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => event.key === 'Enter' && open()}
          aria-label={`Open post with ${photos.length} photos`}
        >
          <div className="hc-gallery-track">
            {photos.map((src, index) => (
              <img key={`${src}-${index}`} src={src} alt={`Photo ${index + 1}`} loading="lazy" />
            ))}
          </div>
          <span className="hc-gallery-count">{photos.length} photos</span>
        </div>
      )}

      {isImage && photos.length === 1 && (
        <button type="button" className="hc-media is-photo" onClick={open} aria-label="Open photo post">
          <img src={photos[0]} alt={post.caption || 'Photo post'} loading="lazy" />
        </button>
      )}

      {isVideo && isPlayer && (
        <div
          ref={inlineMediaRef}
          className={cx('hc-media is-video hc-inline', inlinePlaying && 'is-playing')}
          onClick={handleInlineTap}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => event.key === 'Enter' && toggleInlinePlay()}
          aria-label={inlinePlaying ? 'Pause reel' : 'Play reel'}
        >
          <video
            ref={inlineVideo}
            className="hc-inline-video"
            src={post.videoUrl}
            poster={post.thumbnailUrl || undefined}
            playsInline
            loop
            preload="metadata"
            onPlay={(event) => {
              const element = event.currentTarget;
              if (activeInlineVideo && activeInlineVideo !== element) {
                try { activeInlineVideo.pause(); } catch { /* ignore */ }
              }
              activeInlineVideo = element;
              setInlinePlaying(true);
            }}
            onPause={(event) => {
              if (activeInlineVideo === event.currentTarget) activeInlineVideo = null;
              setInlinePlaying(false);
            }}
            onTimeUpdate={handleInlineTime}
          />
          <span className="hc-play-badge" aria-hidden="true">
            {inlinePlaying ? <Pause size={20} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
          </span>
          <span className="hc-watch-chip">
            {post.type === 'reel' ? 'Watch reel' : 'Watch live'}
            {post.views ? <em>{formatNumber(post.views)} views</em> : null}
          </span>
          {post.isAdult && <span className="hc-adult">18+</span>}
        </div>
      )}

      {isVideo && !isPlayer && (
        <button type="button" className="hc-media is-video" onClick={open} aria-label="Watch video">
          <span
            className="hc-poster"
            style={{
              backgroundImage: post.thumbnailUrl ? `url(${post.thumbnailUrl})` : undefined,
              background: post.thumbnailUrl ? undefined : gradientFor(post.id),
            }}
          />
          <span className="hc-play-badge"><Play size={22} fill="currentColor" /></span>
          {isLive ? (
            <span className="hc-watch-chip">
              <em className="hc-live-pill"><span /> LIVE</em>
              Tap to join
            </span>
          ) : (
            <span className="hc-watch-chip">
              Watch video
              {post.views ? <em>{formatNumber(post.views)} views</em> : null}
            </span>
          )}
          {post.isAdult && <span className="hc-adult">18+</span>}
        </button>
      )}

      {!isImage && !isVideo && (
        <button type="button" className="hc-text" onClick={open}>
          <Sparkles size={14} />
          <span>{post.caption || 'Shared a thought'}</span>
        </button>
      )}

      <div className="hc-actions">
        <button
          type="button"
          className={cx('hc-action', post.viewer.liked && 'active')}
          onClick={() => toggle('like')}
          disabled={busy === 'like'}
          aria-label="Like post"
        >
          <Heart size={18} fill={post.viewer.liked ? 'currentColor' : 'none'} />
          {!post.hideLikes && <span>{formatNumber(post.stats.likes)}</span>}
        </button>
        <button type="button" className="hc-action" onClick={() => setCommentsOpen(true)} aria-label="Open comments">
          <MessageCircle size={18} />
          {!post.hideComments && <span>{formatNumber(post.stats.comments)}</span>}
        </button>
        <button type="button" className="hc-action" onClick={() => setShareOpen(true)} aria-label="Share post">
          <Send size={18} />
          {!post.hideShares && <span>{formatNumber(post.shares)}</span>}
        </button>
        <button
          type="button"
          className={cx('hc-action hc-save', post.viewer.saved && 'active')}
          onClick={() => toggle('save')}
          disabled={busy === 'save'}
          aria-label="Save post"
        >
          <Bookmark size={18} fill={post.viewer.saved ? 'currentColor' : 'none'} />
        </button>
      </div>

      {(isImage || isVideo) && post.caption && (
        <div className="hc-caption">
          <RichText
            text={post.caption}
            onHashtag={(tag) => navigate(`/tag/${encodeURIComponent(tag)}`)}
            onMention={(name) => navigate(`/u/${name}`)}
          />
        </div>
      )}

      <CommentsDrawer
        post={post}
        open={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        onCountChange={setCommentCount}
      />
      <ShareSheet
        post={post}
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        onShared={registerShare}
      />
    </article>
  );
}
