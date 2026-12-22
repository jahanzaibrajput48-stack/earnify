import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  BadgeCheck,
  Bookmark,
  Check,
  Heart,
  MessageCircle,
  Music2,
  Play,
  Plus,
  Repeat2,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Avatar } from './Avatar.jsx';
import { RichText } from './RichText.jsx';
import { CommentsDrawer } from './CommentsDrawer.jsx';
import { ReelSettingsSheet } from './ReelSettingsSheet.jsx';
import { RepostersModal } from './RepostersModal.jsx';
import { ShareSheet } from './ShareSheet.jsx';
import { useApp } from '../context/AppContext.jsx';
import { usePostActions } from '../hooks/usePostActions.js';
import { api } from '../lib/api.js';
import { downloadWatermarkedReel } from '../lib/downloadReel.js';
import { accentFor, formatNumber, timeAgo, gradientFor, cx } from '../lib/format.js';
import { reelPauseActive, subscribeReelPause } from '../lib/reelPause.js';

const TYPE_LABEL = { reel: 'Reel', post: 'Post', live: 'Live' };
const REEL_SOUND_KEY = 'earnify.reelSound';
const REEL_VOLUME_KEY = 'earnify.reelVolume';

function readReelSoundPref() {
  try {
    const value = window.localStorage.getItem(REEL_SOUND_KEY);
    return value === 'off' || value === 'on' ? value : null;
  } catch {
    return null;
  }
}

function readReelVolumePref() {
  try {
    const raw = window.localStorage.getItem(REEL_VOLUME_KEY);
    const value = Number(raw);
    return raw !== null && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
  } catch {
    return 1;
  }
}

function setReelAudioSession(type) {
  try {
    if (navigator.audioSession) navigator.audioSession.type = type;
  } catch { /* unsupported */ }
}

function scrollReelBy(stage, direction) {
  const feed = stage?.closest?.('.reels-feed');
  if (!feed) return;
  const slides = Array.from(feed.children).filter((el) => el.matches?.('.reels-slide, .reel-immersive'));
  if (!slides.length) return;
  const feedTop = feed.getBoundingClientRect().top;
  let current = 0;
  let best = Infinity;
  slides.forEach((slide, index) => {
    const distance = Math.abs(slide.getBoundingClientRect().top - feedTop);
    if (distance < best) { best = distance; current = index; }
  });
  const target = slides[current + direction];
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function VideoCard({ post, onUpdate, immersive = false }) {
  const { user, dataSaver, toast } = useApp();
  const navigate = useNavigate();
  const stageRef = useRef(null);
  const videoRef = useRef(null);
  const tapTimer = useRef(null);
  const repostHoldTimer = useRef(null);
  const repostLongPressed = useRef(false);
  const stageHoldTimer = useRef(null);
  const stagePressOrigin = useRef(null);
  const longPressFired = useRef(false);
  const viewLogged = useRef(false);
  const [inView, setInView] = useState(false);
  const [muted, setMuted] = useState(() => readReelSoundPref() === 'off');
  const [volume, setVolume] = useState(readReelVolumePref);
  const [paused, setPaused] = useState(false);
  const [adPaused, setAdPaused] = useState(reelPauseActive);
  const [manualPlay, setManualPlay] = useState(false);
  const [progress, setProgress] = useState(0);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [repostersOpen, setRepostersOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [burst, setBurst] = useState(0);
  const [captionOpen, setCaptionOpen] = useState(false);
  const [captionOverflow, setCaptionOverflow] = useState(false);
  const [videoAspect, setVideoAspect] = useState(null);
  const captionRef = useRef(null);
  const { busy, toggle, toggleFollow, registerShare, setCommentCount } = usePostActions(post, onUpdate);
  const completeLogged = useRef(false);
  const prevTimeRef = useRef(0);

  const markComplete = () => {
    if (completeLogged.current) return;
    completeLogged.current = true;
    api.post(`/posts/${post.id}/complete`).catch(() => {});
  };

  useEffect(() => {
    setCaptionOpen(false);
    setCaptionOverflow(false);
    setVideoAspect(null);
    completeLogged.current = false;
    prevTimeRef.current = 0;
  }, [post.id]);

  useEffect(() => {
    const node = captionRef.current;
    if (!node || captionOpen) return;
    setCaptionOverflow(node.scrollHeight > node.clientHeight + 2);
  }, [post.id, post.caption, captionOpen]);

  const isImage = post.type === 'post' && (post.mediaKind || 'image') === 'image';
  const videoMounted = !isImage && (!dataSaver || manualPlay);
  const shouldPlay = Boolean(videoMounted && inView && !paused && !adPaused);
  const accent = useMemo(() => accentFor(`${post.author.username}:${post.id}`), [post.author.username, post.id]);

  useEffect(() => subscribeReelPause(setAdPaused), []);

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setInView(entry.isIntersecting && entry.intersectionRatio > 0.45);
      },
      { threshold: [0.45, 0.7] },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inView || viewLogged.current) return;
    viewLogged.current = true;
    api.post(`/posts/${post.id}/view`).catch(() => {});
  }, [inView, post.id]);

  // Photo posts count as fully watched after 3 seconds on screen.
  useEffect(() => {
    if (!isImage || !inView) return undefined;
    const timer = window.setTimeout(markComplete, 3000);
    return () => window.clearTimeout(timer);
  }, [isImage, inView, post.id]);

  useEffect(() => () => {
    clearTimeout(tapTimer.current);
    clearTimeout(repostHoldTimer.current);
    clearTimeout(stageHoldTimer.current);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    if (shouldPlay) {
      const attempt = video.play();
      if (attempt?.catch) {
        attempt.catch((error) => {
          if (!video.muted && error?.name === 'NotAllowedError') {
            // Unmuted autoplay blocked without a gesture — fall back to muted
            // playback; the choice is not persisted, Next tap on speaker enables it.
            try { video.muted = true; } catch { /* ignore */ }
            setMuted(true);
          } else {
            setPaused(true);
          }
        });
      }
    } else {
      video.pause();
    }
  }, [shouldPlay, muted, videoMounted]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    try { video.volume = volume; } catch { /* ignore */ }
  }, [volume, videoMounted]);

  const changeVolume = (nextValue) => {
    const next = Math.min(1, Math.max(0, Number(nextValue) || 0));
    setVolume(next);
    try { window.localStorage.setItem(REEL_VOLUME_KEY, String(next)); } catch { /* ignore */ }
    if (next > 0 && muted) {
      setMuted(false);
      try { window.localStorage.setItem(REEL_SOUND_KEY, 'on'); } catch { /* ignore */ }
      setReelAudioSession('playback');
      const video = videoRef.current;
      if (video) {
        try { video.muted = false; video.volume = next; } catch { /* ignore */ }
        const attempt = video.play?.();
        if (attempt?.catch) attempt.catch(() => {});
      }
    }
  };

  useEffect(() => {
    if (!inView || !videoMounted || isImage || adPaused) return undefined;
    setReelAudioSession('playback');
    return () => setReelAudioSession('auto');
  }, [inView, videoMounted, isImage, adPaused]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return undefined;
    if (!inView || !videoMounted || isImage) return undefined;
    const ms = navigator.mediaSession;
    const username = post.author?.username || 'earnify';
    try {
      ms.metadata = new MediaMetadata({
        title: (post.caption || 'Reel').slice(0, 80),
        artist: `@${username}`,
        album: 'Earnify Reels',
        artwork: post.thumbnailUrl
          ? [{ src: new URL(post.thumbnailUrl, window.location.origin).href, sizes: '512x512', type: 'image/jpeg' }]
          : [],
      });
    } catch { /* ignore */ }
    const set = (action, handler) => {
      try { ms.setActionHandler(action, handler); } catch { /* unsupported */ }
    };
    set('play', () => {
      setPaused(false);
      const video = videoRef.current;
      if (video) video.play?.().catch(() => {});
    });
    set('pause', () => {
      setPaused(true);
      videoRef.current?.pause?.();
    });
    set('stop', () => {
      setPaused(true);
      videoRef.current?.pause?.();
    });
    set('seekbackward', (details) => {
      const video = videoRef.current;
      if (video) video.currentTime = Math.max(0, video.currentTime - Number(details?.seekOffset || 5));
    });
    set('seekforward', (details) => {
      const video = videoRef.current;
      if (video) {
        const max = Number.isFinite(video.duration) ? video.duration : video.currentTime + 5;
        video.currentTime = Math.min(max, video.currentTime + Number(details?.seekOffset || 5));
      }
    });
    set('nexttrack', () => scrollReelBy(stageRef.current, 1));
    set('previoustrack', () => scrollReelBy(stageRef.current, -1));
    return () => {
      for (const action of ['play', 'pause', 'stop', 'seekbackward', 'seekforward', 'nexttrack', 'previoustrack']) {
        set(action, null);
      }
    };
  }, [inView, videoMounted, isImage, post.id, post.caption, post.thumbnailUrl, post.author?.username]);

  useEffect(() => {
    if (!inView || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = shouldPlay && !paused ? 'playing' : 'paused';
    } catch { /* ignore */ }
  }, [inView, shouldPlay, paused]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed;
  }, [speed, videoMounted]);

  const tags = useMemo(() => (post.hashtags || []).slice(0, 3), [post.hashtags]);
  const extras = useMemo(
    () => (post.tags || []).filter((tag) => !tags.includes(tag)).slice(0, 2),
    [post.tags, tags],
  );
  const isOwn = user?.id === post.author.id;
  const isOfficial = Boolean(post.author.role && post.author.role !== 'USER');

  const togglePlay = () => {
    if (dataSaver && !manualPlay) {
      setManualPlay(true);
      setPaused(false);
      return;
    }
    setPaused((current) => !current);
  };

  const toggleMuted = () => {
    const next = !muted;
    setMuted(next);
    try { window.localStorage.setItem(REEL_SOUND_KEY, next ? 'off' : 'on'); } catch { /* ignore */ }
    if (!next) {
      setReelAudioSession('playback');
      const video = videoRef.current;
      if (video) {
        try { video.muted = false; } catch { /* ignore */ }
        const attempt = video.play?.();
        if (attempt?.catch) attempt.catch(() => {});
      }
    }
  };

  const clearStageHold = () => {
    clearTimeout(stageHoldTimer.current);
    stageHoldTimer.current = null;
    stagePressOrigin.current = null;
  };

  const startStageHold = (event) => {
    if (isImage) return;
    if (event.target.closest('a, button')) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    stagePressOrigin.current = { x: event.clientX, y: event.clientY };
    longPressFired.current = false;
    clearTimeout(stageHoldTimer.current);
    stageHoldTimer.current = setTimeout(() => {
      stageHoldTimer.current = null;
      longPressFired.current = true;
      setSettingsOpen(true);
      if (navigator.vibrate) navigator.vibrate(8);
    }, 480);
  };

  const moveStageHold = (event) => {
    const origin = stagePressOrigin.current;
    if (!origin) return;
    if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 14) clearStageHold();
  };

  const endStageHold = () => {
    clearTimeout(stageHoldTimer.current);
    stageHoldTimer.current = null;
    stagePressOrigin.current = null;
  };

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    setDownloadProgress(0);
    try {
      const result = await downloadWatermarkedReel(post, { onProgress: setDownloadProgress });
      toast(
        result.watermarked
          ? `Downloaded with Earnify logo and @${post.author.username}.`
          : 'Downloaded — this browser could not add the watermark.',
        'success',
      );
      setSettingsOpen(false);
    } catch (error) {
      toast(error.message || 'Download failed.', 'error');
    } finally {
      setDownloading(false);
      setDownloadProgress(0);
    }
  };

  const handleStageTap = () => {
    if (longPressFired.current) {
      longPressFired.current = false;
      return;
    }
    if (tapTimer.current) {
      clearTimeout(tapTimer.current);
      tapTimer.current = null;
      if (!post.viewer.liked) toggle('like');
      setBurst(Date.now());
      return;
    }
    tapTimer.current = setTimeout(() => {
      tapTimer.current = null;
      togglePlay();
    }, 240);
  };

  const startRepostHold = () => {
    repostLongPressed.current = false;
    clearTimeout(repostHoldTimer.current);
    repostHoldTimer.current = setTimeout(() => {
      repostLongPressed.current = true;
      setRepostersOpen(true);
    }, 550);
  };

  const endRepostHold = () => {
    clearTimeout(repostHoldTimer.current);
  };

  const handleRepostClick = () => {
    if (repostLongPressed.current) {
      repostLongPressed.current = false;
      return;
    }
    toggle('repost');
  };

  const handleTimeUpdate = (event) => {
    const video = event.currentTarget;
    if (!(video.duration && Number.isFinite(video.duration) && video.duration > 0)) return;
    const time = video.currentTime;
    setProgress(Math.min(100, (time / video.duration) * 100));
    // Complete watch: reached the end, or looped back after passing the last 20%.
    const reachedEnd = time >= video.duration - 0.35;
    const wrapped = prevTimeRef.current - time > 1 && prevTimeRef.current >= video.duration * 0.8;
    if (reachedEnd || wrapped) markComplete();
    prevTimeRef.current = time;
  };

  return (
    <>
      <article className={cx('video-card', 'reel-card', immersive && 'reel-immersive')} style={accent}>
        <div className={cx('vc-stage-wrap', paused && 'paused')} ref={stageRef}>
          <div
            className="vc-stage"
            onClick={handleStageTap}
            onPointerDown={startStageHold}
            onPointerMove={moveStageHold}
            onPointerUp={endStageHold}
            onPointerLeave={endStageHold}
            onPointerCancel={endStageHold}
            onContextMenu={(event) => {
              if (!isImage && !event.target.closest('a, button')) event.preventDefault();
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => event.key === 'Enter' && togglePlay()}
            aria-label="Video player. Double tap to like. Hold for reel settings."
          >
            {isImage ? (
              <img className="vc-media" src={post.videoUrl} alt={post.caption || 'Post image'} loading="lazy" />
            ) : videoMounted ? (
              <>
                {videoAspect !== null && videoAspect > 1 && (
                  <span
                    className="vc-blur-bg"
                    style={post.thumbnailUrl
                      ? { backgroundImage: `url(${post.thumbnailUrl})` }
                      : { background: gradientFor(post.id) }}
                    aria-hidden="true"
                  />
                )}
                <video
                  ref={videoRef}
                  className={cx('vc-media', videoAspect !== null && videoAspect > 1 && 'vc-media-fit')}
                  src={post.videoUrl}
                  poster={post.thumbnailUrl || undefined}
                  muted={muted}
                  loop
                  playsInline
                  preload={dataSaver ? 'none' : 'metadata'}
                  autoPlay={!dataSaver}
                  onLoadedMetadata={(event) => {
                    const { videoWidth, videoHeight } = event.currentTarget;
                    if (videoWidth && videoHeight) setVideoAspect(videoWidth / videoHeight);
                  }}
                  onTimeUpdate={handleTimeUpdate}
                  onPlay={() => { if (inView) setPaused(false); }}
                  onPause={() => { if (inView && !adPaused) setPaused(true); }}
                />
              </>
            ) : (
              <div className="vc-poster">
                <span
                  className="vc-poster-inner"
                  style={{
                    backgroundImage: post.thumbnailUrl ? `url(${post.thumbnailUrl})` : undefined,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                    background: post.thumbnailUrl ? undefined : gradientFor(post.id),
                  }}
                />
                <span className="vc-poster-label">
                  <span className="big-icon"><Play size={24} fill="currentColor" /></span>
                  <strong>Tap to load video</strong>
                  <span>Data Saver is on</span>
                </span>
              </div>
            )}

            <span className="vc-shade-top" />
            <span className="vc-shade-bottom" />

            <header className="vc-author" style={immersive ? { display: 'none' } : undefined}>
              <Link to={`/u/${post.author.username}`} className="vc-author-avatar">
                <Avatar src={post.author.avatarUrl} name={post.author.displayName} color={post.author.avatarColor} size="sm" />
              </Link>
              <div className="vc-author-meta">
                <div className="vc-author-name">
                  <Link to={`/u/${post.author.username}`}>{post.author.displayName}</Link>
                  {post.author.monetizationVerified && <BadgeCheck size={13} className="verified-tick" />}
                </div>
                <div className="vc-author-sub">
                  {!immersive && (
                    <>
                      <span>@{post.author.username}</span>
                      <span className="dot-sep" />
                    </>
                  )}
                  <span>{TYPE_LABEL[post.type] || 'Reel'}</span>
                  {isOfficial && <span className="badge badge-gold no-dot" style={{ height: 15, fontSize: 8, letterSpacing: 0.3 }}>OFFICIAL</span>}
                  <span className="dot-sep" />
                  <span>{timeAgo(post.createdAt)}</span>
                  {post.live && <span className="live-chip sm"><span className="dot" /> LIVE</span>}
                  {post.isAdult && <span className="badge badge-red no-dot" style={{ height: 16, fontSize: 8 }}>18+</span>}
                </div>
              </div>
              {!immersive && !isOwn && (
                <button
                  type="button"
                  className={cx('vc-follow-pill', post.viewer.following && 'following')}
                  onClick={(event) => { event.stopPropagation(); toggleFollow(); }}
                  disabled={busy === 'follow'}
                >
                  {post.viewer.following ? <><Check size={12} /> Following</> : <><Plus size={12} /> Follow</>}
                </button>
              )}
            </header>

            <div className="vc-top-actions">
              {!isImage && (
                <button
                  type="button"
                  className="vc-glass-btn"
                  onClick={(event) => { event.stopPropagation(); toggleMuted(); }}
                  aria-label={muted ? 'Unmute video' : 'Mute video'}
                >
                  {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                </button>
              )}
            </div>

            {!isImage && (
              <div className="vc-center-play">
                <span className="ring"><Play size={26} fill="currentColor" /></span>
              </div>
            )}

            {burst > 0 && (
              <span key={burst} className="vc-heart-pop" aria-hidden="true">
                <Heart size={96} fill="currentColor" />
              </span>
            )}

            <div className="vc-info">
              <div className="vc-byline">
                <Link to={`/u/${post.author.username}`} className="creator-line">
                  {immersive ? post.author.displayName : `@${post.author.username}`}
                  {post.author.monetizationVerified && <BadgeCheck size={13} className="verified-tick" />}
                  {isOfficial && <span className="badge badge-gold no-dot" style={{ height: 17, fontSize: 8, letterSpacing: 0.3 }}>OFFICIAL</span>}
                  {post.live && <span className="badge badge-rose no-dot" style={{ height: 17, fontSize: 8 }}>LIVE</span>}
                </Link>
                {immersive && !isOwn && (
                  <button
                    type="button"
                    className={cx('vc-follow-pill', post.viewer.following && 'following')}
                    onClick={(event) => { event.stopPropagation(); toggleFollow(); }}
                    disabled={busy === 'follow'}
                  >
                    {post.viewer.following ? <><Check size={12} /> Following</> : <><Plus size={12} /> Follow</>}
                  </button>
                )}
              </div>
              {post.caption && (
                <div
                  ref={captionRef}
                  className={cx('vc-caption', !captionOpen && 'clamped')}
                  onClick={(event) => {
                    if (captionOpen || !captionOverflow) return;
                    if (event.target.closest('a, button')) return;
                    event.stopPropagation();
                    setCaptionOpen(true);
                  }}
                >
                  <RichText
                    text={post.caption}
                    onHashtag={(tag) => navigate(`/tag/${encodeURIComponent(tag)}`)}
                    onMention={(name) => navigate(`/u/${name}`)}
                  />
                </div>
              )}
              {captionOverflow && (
                <button
                  type="button"
                  className="vc-more"
                  onClick={(event) => { event.stopPropagation(); setCaptionOpen((current) => !current); }}
                >
                  {captionOpen ? 'See less' : 'See more'}
                </button>
              )}
              <div className="vc-tags">
                {post.author.accountType === 'brand' && <span className="vc-brand-tag">{post.author.displayName} · brand</span>}
                {tags.map((tag) => (
                  <button
                    type="button"
                    key={tag}
                    className="vc-tag"
                    onClick={(event) => { event.stopPropagation(); navigate(`/tag/${encodeURIComponent(tag)}`); }}
                  >
                    #{tag}
                  </button>
                ))}
                {extras.map((tag) => (
                  <span key={tag} className="vc-tag">#{tag}</span>
                ))}
              </div>
              <div className="vc-audio">
                <Music2 size={12} />
                <span className="marquee">{post.author.displayName} · original audio</span>
              </div>
            </div>

            <div className="vc-rail" onClick={(event) => event.stopPropagation()}>
              {!isOwn && (
                <div className="vc-rail-avatar">
                  <Link to={`/u/${post.author.username}`}>
                    <Avatar src={post.author.avatarUrl} name={post.author.displayName} color={post.author.avatarColor} size="md" />
                  </Link>
                  {!immersive && !post.viewer.following && (
                    <button type="button" className="follow-plus" onClick={toggleFollow} disabled={busy === 'follow'} aria-label={`Follow ${post.author.displayName}`}>
                      <Plus size={10} strokeWidth={3.2} />
                      <span>Follow</span>
                    </button>
                  )}
                </div>
              )}
              <button type="button" className={cx('vc-rail-btn', post.viewer.liked && 'liked')} onClick={() => toggle('like')} disabled={busy === 'like'} aria-label="Like video">
                <span className="bubble"><Heart size={19} fill={post.viewer.liked ? 'currentColor' : 'none'} /></span>
                {!post.hideLikes && <span>{formatNumber(post.stats.likes)}</span>}
              </button>
              <button type="button" className="vc-rail-btn" onClick={(event) => { event.stopPropagation(); setCommentsOpen(true); }} aria-label="Open comments">
                <span className="bubble"><MessageCircle size={19} /></span>
                {!post.hideComments && <span>{formatNumber(post.stats.comments)}</span>}
              </button>
              <button
                type="button"
                className={cx('vc-rail-btn', post.viewer.reposted && 'reposted')}
                onClick={handleRepostClick}
                onPointerDown={startRepostHold}
                onPointerUp={endRepostHold}
                onPointerLeave={endRepostHold}
                onPointerCancel={endRepostHold}
                onContextMenu={(event) => { event.preventDefault(); endRepostHold(); setRepostersOpen(true); }}
                disabled={busy === 'repost'}
                aria-label="Repost video. Hold to see who reposted."
                title="Tap to repost · hold to see who reposted"
              >
                <span className="bubble"><Repeat2 size={19} /></span>
                <span>{formatNumber(post.stats.reposts)}</span>
              </button>
              <button type="button" className="vc-rail-btn" onClick={(event) => { event.stopPropagation(); setShareOpen(true); }} aria-label="Share video">
                <span className="bubble"><Send size={19} /></span>
                {!post.hideShares && <span>{formatNumber(post.shares)}</span>}
              </button>
              <button type="button" className={cx('vc-rail-btn', post.viewer.saved && 'saved')} onClick={() => toggle('save')} disabled={busy === 'save'} aria-label="Save video">
                <span className="bubble"><Bookmark size={19} fill={post.viewer.saved ? 'currentColor' : 'none'} /></span>
                <span>{formatNumber(post.stats.saves)}</span>
              </button>
              <div className="vc-rail-btn vc-rail-music">
                <span className="bubble"><span className="disc" /></span>
                <span>Audio</span>
              </div>
            </div>

            {!post.live && !isImage && (
              <div className="vc-progress">
                <span style={{ width: `${progress}%` }} />
              </div>
            )}
          </div>
        </div>

        {!immersive && (
          <footer className="vc-footnote">
            <span>{formatNumber(post.views)} views{post.hideShares ? '' : ` · ${formatNumber(post.shares)} shares`}</span>
            <span className="vc-footnote-tag">{post.viewer.following ? 'Following creator' : 'Suggested for you'}</span>
          </footer>
        )}
      </article>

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
      <RepostersModal post={post} open={repostersOpen} onClose={() => setRepostersOpen(false)} />
      {!isImage && (
        <ReelSettingsSheet
          post={post}
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          speed={speed}
          onSpeed={setSpeed}
          volume={volume}
          onVolume={changeVolume}
          muted={muted}
          downloading={downloading}
          progress={downloadProgress}
          onDownload={handleDownload}
        />
      )}
    </>
  );
}
