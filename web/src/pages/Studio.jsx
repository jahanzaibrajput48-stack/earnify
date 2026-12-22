import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Camera, CheckCircle2, Image as ImageIcon, Lock,
  Plus, ShieldAlert, ShieldCheck, Sparkles, Upload, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { scanMediaForAdult } from '../lib/adultScan.js';
import { useApp } from '../context/AppContext.jsx';
import { PageHead, SwitchRow } from '../components/ui.jsx';
import { HashtagTextarea } from '../components/HashtagTextarea.jsx';
import { cx, formatNumber } from '../lib/format.js';

const TYPE_LABELS = { reel: 'Reel', post: 'Photo' };

const CATEGORIES = [
  'Entertainment', 'Music', 'Comedy', 'Food', 'Travel', 'Tech',
  'Sports', 'Fashion', 'Gaming', 'Education', 'Other',
];

const clampInt = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
};

function extractTags(text) {
  const matches = text.match(/#[\p{L}\p{N}_]+/gu) || [];
  return [...new Set(matches.map((tag) => tag.slice(1).toLowerCase()))];
}

export function Studio() {
  const { user, toast, refreshMe, platform } = useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const typeParam = searchParams.get('type');
  const [postType, setPostType] = useState(() => (typeParam === 'post' ? 'post' : 'reel'));
  const [videoItems, setVideoItems] = useState([]);
  const [videoAspect, setVideoAspect] = useState(null);
  const [imageGroups, setImageGroups] = useState([[]]);
  const [activeGroup, setActiveGroup] = useState(0);
  const [thumbFile, setThumbFile] = useState(null);
  const [caption, setCaption] = useState('');
  const [tags, setTags] = useState('');
  const [category, setCategory] = useState('');
  const [hideLikes, setHideLikes] = useState(false);
  const [hideComments, setHideComments] = useState(false);
  const [hideShares, setHideShares] = useState(false);
  const [copyright, setCopyright] = useState(false);
  const [adultCheck, setAdultCheck] = useState({ enabled: true, status: 'idle', score: 0 });
  const [dragging, setDragging] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [createdPost, setCreatedPost] = useState(null);
  const [createdCount, setCreatedCount] = useState(1);
  const [uploadLimits, setUploadLimits] = useState({ photosPerPost: 15, maxPosts: 2 });
  const [dailyUpload, setDailyUpload] = useState({ used: 0, limit: 2 });
  const [uploadMode, setUploadMode] = useState(platform?.uploadAccessMode || 'auto');
  const fileRef = useRef(null);
  const cameraRef = useRef(null);
  const thumbRef = useRef(null);
  const imageGroupsRef = useRef(imageGroups);
  const videoItemsRef = useRef(videoItems);
  const uploadStopped = uploadMode === 'stop';
  const uploadUnlimited = uploadMode === 'on';

  const MAX_IMAGES = uploadLimits.photosPerPost;
  const MAX_POSTS = uploadLimits.maxPosts;
  const uploadRemaining = uploadUnlimited ? 9999 : Math.max(0, dailyUpload.limit - dailyUpload.used);
  const uploadLocked = uploadStopped || (!uploadUnlimited && uploadRemaining <= 0);
  const uploadLockedMessage = uploadStopped
    ? 'Reels aur photo uploads admin ne temporarily pause kiye hain.'
    : `Aaj ke ${dailyUpload.limit} uploads poore ho gaye. Kal dobara try karein.`;
  const imageItems = imageGroups[activeGroup] || [];

  useEffect(() => { imageGroupsRef.current = imageGroups; }, [imageGroups]);
  useEffect(() => { videoItemsRef.current = videoItems; }, [videoItems]);

  useEffect(() => () => {
    imageGroupsRef.current.flat().forEach((item) => URL.revokeObjectURL(item.preview));
    videoItemsRef.current.forEach((item) => URL.revokeObjectURL(item.preview));
  }, []);

  useEffect(() => {
    if (typeParam === 'live') {
      navigate('/go-live', { replace: true });
      return;
    }
    if (!['reel', 'post'].includes(typeParam)) return;
    setPostType(typeParam);
    setCreatedPost(null);
    if (fileRef.current) fileRef.current.value = '';
  }, [typeParam, navigate]);

  const applyPlatform = (platformData) => {
    setAdultCheck((current) => ({
      ...current,
      enabled: platformData?.adultDetectionEnabled !== false,
    }));
    setUploadLimits({
      photosPerPost: clampInt(platformData?.uploadPhotosPerPost, 1, 15, 15),
      maxPosts: clampInt(platformData?.uploadMaxPosts, 1, 10, 2),
    });
    setDailyUpload({
      used: clampInt(platformData?.uploadsToday, 0, 1000000, 0),
      limit: clampInt(platformData?.dailyUploadLimit, 1, 1000, 2),
    });
    setUploadMode(platformData?.uploadAccessMode || 'auto');
  };

  const refreshUploadQuota = () => {
    api.get('/platform').then((data) => applyPlatform(data.platform)).catch(() => {});
  };

  useEffect(() => {
    if (!user?.id) return;
    refreshUploadQuota();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    if (activeGroup >= imageGroups.length) setActiveGroup(Math.max(0, imageGroups.length - 1));
  }, [activeGroup, imageGroups.length]);

  // One cover per post (first photo) and every video in the batch is scanned.
  const scanTargets = useMemo(() => {
    if (postType === 'post') return imageGroups.map((group) => group[0]?.file).filter(Boolean);
    return videoItems.map((item) => item.file);
  }, [postType, imageGroups, videoItems]);
  const scanSig = scanTargets.map((file) => `${file.name}:${file.size}:${file.lastModified}`).join('|');

  useEffect(() => {
    if (!adultCheck.enabled || !scanTargets.length) {
      setAdultCheck((current) => ({ ...current, status: 'idle', score: 0 }));
      return undefined;
    }
    let cancelled = false;
    setAdultCheck((current) => ({ ...current, status: 'scanning', score: 0 }));
    (async () => {
      let maxScore = 0;
      let flaggedFile = null;
      for (const target of scanTargets) {
        if (cancelled) return;
        try {
          const result = await scanMediaForAdult(target);
          maxScore = Math.max(maxScore, Number(result.score) || 0);
          if (result.flagged) {
            flaggedFile = { target, score: Number(result.score) || 0 };
            break;
          }
        } catch {
          /* scanner unavailable — treat as clean, server still checks */
        }
      }
      if (cancelled) return;
      setAdultCheck((current) => ({ ...current, status: flaggedFile ? 'flagged' : 'clean', score: maxScore }));
      if (flaggedFile) {
        toast(`18+ content detected in ${flaggedFile.target.name}. This upload is blocked.`, 'error');
        api.post('/posts/nsfw-report', {
          score: Number(flaggedFile.score.toFixed(4)),
          mediaKind: flaggedFile.target.type.startsWith('video/') ? 'video' : 'image',
          fileName: flaggedFile.target.name,
        }).catch(() => {});
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanSig, adultCheck.enabled, postType]);

  const chooseVideos = (files) => {
    const list = [...files].filter((file) => file.type.startsWith('video/'));
    if (!list.length) {
      toast('Choose a video file (MP4, WebM, or MOV).', 'error');
      return;
    }
    if (uploadRemaining <= 0) {
      toast(uploadLockedMessage, 'error');
      return;
    }
    setVideoItems((current) => {
      current.forEach((item) => URL.revokeObjectURL(item.preview));
      if (list.length > 1) toast('Ek waqt me sirf 1 reel upload ho sakta hai — pehla video select kiya gaya.', 'info');
      return [{ file: list[0], preview: URL.createObjectURL(list[0]) }];
    });
  };

  const chooseImages = (files) => {
    const list = [...files].filter((file) => file.type.startsWith('image/'));
    if (!list.length) {
      toast('Choose image files (JPG, PNG, or WebP).', 'error');
      return;
    }
    setImageGroups((groups) => {
      const next = groups.map((group) => [...group]);
      while (next.length <= activeGroup) next.push([]);
      const current = next[activeGroup];
      const room = MAX_IMAGES - current.length;
      if (room <= 0) {
        toast(`This post already has ${MAX_IMAGES} photos.`, 'error');
        return groups;
      }
      if (list.length > room) toast(`Only ${MAX_IMAGES} photos per post — added the first ${room}.`, 'info');
      next[activeGroup] = [...current, ...list.slice(0, room).map((file) => ({ file, preview: URL.createObjectURL(file) }))];
      return next;
    });
  };

  const removeImage = (photoIndex) => {
    setImageGroups((groups) => {
      const next = groups.map((group) => [...group]);
      const group = next[activeGroup] || [];
      const item = group[photoIndex];
      if (item) URL.revokeObjectURL(item.preview);
      next[activeGroup] = group.filter((_, i) => i !== photoIndex);
      return next;
    });
  };

  const addPostGroup = () => {
    const limit = Math.min(MAX_POSTS, Math.max(1, uploadRemaining));
    if (uploadLocked) {
      toast(uploadLockedMessage, 'error');
      return;
    }
    if (imageGroups.length >= limit) {
      toast(`Ek waqt me max ${limit} post${limit > 1 ? 's' : ''} upload ho sakte hain.`, 'error');
      return;
    }
    if (!imageItems.length) {
      toast('Pehle is post me photo add karo.', 'error');
      return;
    }
    setImageGroups((groups) => [...groups, []]);
    setActiveGroup(imageGroups.length);
  };

  const removePostGroup = (index) => {
    if (imageGroups.length <= 1) return;
    const target = imageGroups[index] || [];
    target.forEach((item) => URL.revokeObjectURL(item.preview));
    const next = imageGroups.filter((_, i) => i !== index);
    setImageGroups(next);
    setActiveGroup((current) => Math.max(0, Math.min(next.length - 1, current > index ? current - 1 : current)));
  };

  const removeVideo = (index) => {
    setVideoItems((current) => {
      const item = current[index];
      if (item) URL.revokeObjectURL(item.preview);
      return current.filter((_, i) => i !== index);
    });
    if (index === 0) setVideoAspect(null);
  };

  const chooseMedia = (file) => (postType === 'post' ? chooseImages([file]) : chooseVideos([file]));

  const clearVideo = () => {
    videoItems.forEach((item) => URL.revokeObjectURL(item.preview));
    setVideoItems([]);
    setVideoAspect(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const clearImage = () => {
    imageGroups.forEach((group) => group.forEach((item) => URL.revokeObjectURL(item.preview)));
    setImageGroups([[]]);
    setActiveGroup(0);
    if (fileRef.current) fileRef.current.value = '';
  };

  const tagList = useMemo(
    () => [...new Set(tags.split(',').map((tag) => tag.trim().replace(/^#/, '')).filter(Boolean))].slice(0, 5),
    [tags],
  );
  const captionTags = useMemo(() => extractTags(caption), [caption]);
  const captionMentions = useMemo(() => {
    const matches = caption.match(/@[a-zA-Z0-9_]{2,30}/g) || [];
    return [...new Set(matches)];
  }, [caption]);

  const publish = async (event) => {
    event.preventDefault();
    if (publishing) return;
    if (uploadLocked) {
      toast(uploadLockedMessage, 'error');
      return;
    }
    const filledGroups = imageGroups.filter((group) => group.length);
    if (postType === 'post') {
      if (!filledGroups.length) {
        toast('Add at least one photo to share.', 'error');
        return;
      }
    } else if (!videoItems.length) {
      toast('Add a video file or record with the camera.', 'error');
      return;
    }
    if (!caption.trim()) {
      toast('Add a caption so others can discover it.', 'error');
      return;
    }
    if (!copyright) {
      toast('Please confirm the copyright check before publishing.', 'error');
      return;
    }
    if (adultCheck.enabled && adultCheck.status === 'scanning') {
      toast('Wait for the 18+ content check to finish.', 'error');
      return;
    }
    if (adultCheck.enabled && adultCheck.status === 'flagged') {
      toast('This content was flagged as 18+. Remove it and try again.', 'error');
      return;
    }
    setPublishing(true);
    const published = [];
    try {
      const baseForm = () => {
        const form = new FormData();
        form.append('type', postType);
        form.append('caption', caption.trim());
        if (adultCheck.enabled && adultCheck.status === 'clean') {
          form.append('nsfwScore', adultCheck.score.toFixed(4));
        }
        form.append('tags', JSON.stringify(tagList));
        if (category) form.append('category', category);
        form.append('hideLikes', String(hideLikes));
        form.append('hideComments', String(hideComments));
        form.append('hideShares', String(hideShares));
        form.append('copyrightConfirmed', String(copyright));
        return form;
      };
      if (postType === 'post') {
        for (const group of filledGroups.slice(0, uploadRemaining)) {
          const form = baseForm();
          group.forEach((item) => form.append('images', item.file));
          const data = await api.upload('/posts', form);
          published.push(data.post);
        }
      } else {
        for (let i = 0; i < Math.min(videoItems.length, uploadRemaining); i += 1) {
          const form = baseForm();
          form.append('video', videoItems[i].file);
          if (i === 0 && thumbFile) form.append('thumbnail', thumbFile);
          const data = await api.upload('/posts', form);
          published.push(data.post);
        }
      }
      setCreatedPost(published[0]);
      setCreatedCount(published.length);
      toast(
        postType === 'post'
          ? (published.length > 1 ? `${published.length} photo posts shared to your feed.` : 'Photo shared to your feed.')
          : (published.length > 1 ? `${published.length} reels published to your feed.` : 'Reel published to your feed.'),
      );
      clearVideo();
      clearImage();
      if (thumbRef.current) thumbRef.current.value = '';
      setThumbFile(null);
      setCaption('');
      setTags('');
      setCategory('');
      setHideLikes(false);
      setHideComments(false);
      setHideShares(false);
      setCopyright(false);
      refreshMe();
    } catch (error) {
      if (published.length) {
        setCreatedPost(published[0]);
        setCreatedCount(published.length);
        refreshMe();
        toast(`${published.length} publish ho gaye, phir error aya: ${error.message}`, 'error');
      } else {
        toast(error.message, 'error');
      }
    } finally {
      setPublishing(false);
      refreshUploadQuota();
    }
  };

  const parsedPreview = [...new Set([...captionTags, ...tagList])].slice(0, 5);

  return (
    <div className="page">
      <PageHead
        eyebrow={<span className="eyebrow"><Sparkles size={12} /> Creator Studio</span>}
        title="Create &amp; publish"
        sub="Publish a reel or share a photo post. Daily upload limits apply. Live stream ke liye + button me Live option use karein."
        actions={
          <>
            <Link to={`/u/${user?.username || ''}`} className="btn btn-ghost btn-sm">View public profile</Link>
          </>
        }
      />

      {createdPost && (
        <div className="admin-banner" style={{ marginBottom: 16 }}>
          <CheckCircle2 size={16} style={{ color: 'var(--emerald)' }} />
          <div style={{ flex: 1 }}>
            <strong>
              {createdCount > 1
                ? `${createdCount} items are live on Earnify`
                : `“${createdPost.caption?.slice(0, 48) || 'Video'}” is live on Earnify`}
            </strong>
            <span>
              {createdCount > 1 ? `${createdCount} published` : `Published as ${createdPost.type.toUpperCase()}`} · {formatNumber(createdPost.views)} initial views
            </span>
          </div>
          <Link
            to={createdPost.type === 'live' ? `/live/${createdPost.id}` : `/p/${createdPost.id}`}
            className="btn btn-primary btn-sm"
          >
            {createdPost.type === 'live' ? 'Open live room' : 'Open post'}
          </Link>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCreatedPost(null)}>Dismiss</button>
        </div>
      )}

      <div className="studio-grid studio-grid-solo">
        <div className="col gap-16">
          <form className="card" onSubmit={publish}>
            <div className="card-head">
              <div>
                <h3>
                  {postType === 'post' ? 'Share photos' : 'Upload a reel'}
                </h3>
                <p className="sub">
                  {postType === 'post'
                    ? `JPG, PNG or WebP · up to ${MAX_IMAGES} photos per post${MAX_POSTS > 1 ? ` · up to ${MAX_POSTS} posts at once` : ''}`
                    : 'Vertical 9:16 recommended · MP4, WebM, or MOV · 1 reel at a time'}
                  {' '}· {uploadUnlimited
                    ? 'Unlimited uploads'
                    : uploadStopped
                      ? 'Uploads paused by admin'
                      : `Aaj ${Math.max(0, uploadRemaining)} upload${uploadRemaining === 1 ? '' : 's'} baaqi`}.
                </p>
              </div>
              <span className={cx('badge', 'no-dot', postType === 'post' ? 'badge-blue' : 'badge-gold')}>
                {TYPE_LABELS[postType] || 'Reel'}
              </span>
            </div>
            <div className="card-body col gap-14">
              {uploadLocked ? (
                <div className="watch-notice tone-warning" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
                  <Lock size={13} />
                  <span style={{ flex: 1, minWidth: 200 }}>
                    {uploadStopped
                      ? 'Reels aur photo uploads admin ne temporarily pause kiye hain.'
                      : `Aaj ke ${dailyUpload.limit} uploads poore ho gaye. Reel aur Post kal dobara khulenge.`}
                  </span>
                </div>
              ) : (
                <>
              {postType === 'post' ? (
                <div className="col gap-8">
                  {MAX_POSTS > 1 && (
                    <div className="row wrap gap-8" style={{ alignItems: 'center' }}>
                      <div className="send-recipient-tabs" style={{ marginBottom: 0 }}>
                        {imageGroups.map((group, index) => (
                          <button
                            key={index}
                            type="button"
                            className={activeGroup === index ? 'active' : ''}
                            onClick={() => setActiveGroup(index)}
                          >
                            Post {index + 1}{group.length ? ` (${group.length})` : ''}
                          </button>
                        ))}
                      </div>
                      {imageGroups.length < Math.min(MAX_POSTS, Math.max(1, uploadRemaining)) && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={addPostGroup}>
                          <Plus size={13} /> Add another post
                        </button>
                      )}
                      {imageGroups.length > 1 && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => removePostGroup(activeGroup)}>
                          <X size={13} /> Remove this post
                        </button>
                      )}
                    </div>
                  )}
                  {imageItems.length ? (
                    <>
                      <div className="studio-photo-grid">
                        {imageItems.map((item, index) => (
                          <div className="studio-photo" key={item.preview}>
                            <img src={item.preview} alt={`Photo ${index + 1}`} />
                            {index === 0 && <span className="studio-photo-cover">Cover</span>}
                            <button type="button" className="remove" onClick={() => removeImage(index)} aria-label={`Remove photo ${index + 1}`}><X size={12} /></button>
                          </div>
                        ))}
                        {imageItems.length < MAX_IMAGES && (
                          <button type="button" className="studio-photo-add" onClick={() => fileRef.current?.click()}>
                            <Plus size={16} />
                            <span>{MAX_IMAGES - imageItems.length} left</span>
                          </button>
                        )}
                      </div>
                      <span className="fs-9 muted">
                        Post {activeGroup + 1}: {imageItems.length}/{MAX_IMAGES} photos · the first photo is the cover. Tap × to remove, or add more.
                      </span>
                    </>
                  ) : (
                    <div
                      className={cx('upload-zone', dragging && 'dragging')}
                      role="button"
                      tabIndex={0}
                      onClick={() => fileRef.current?.click()}
                      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') fileRef.current?.click(); }}
                      onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                      onDragLeave={() => setDragging(false)}
                      onDrop={(event) => { event.preventDefault(); setDragging(false); chooseImages(event.dataTransfer.files || []); }}
                    >
                      <span className="up-icon"><ImageIcon size={20} /></span>
                      <strong>{imageGroups.length > 1 ? `Drop photos for Post ${activeGroup + 1}` : 'Drop photos or click to browse'}</strong>
                      <span>JPG, PNG or WebP · up to {MAX_IMAGES} photos per post. Use the camera button below for a fresh shot.</span>
                    </div>
                  )}
                </div>
              ) : (
                videoItems.length ? (
                  <div className="col gap-8">
                    {videoItems.map((item, index) => (
                      <div className="upload-preview upload-preview-tall" key={item.preview}>
                        <div className={cx('upload-preview-stage', index === 0 && videoAspect !== null && videoAspect > 1 && 'is-wide')}>
                          {index === 0 && videoAspect !== null && videoAspect > 1 && (
                            <video className="upload-preview-blur" src={item.preview} muted playsInline loop autoPlay aria-hidden="true" />
                          )}
                          <video
                            src={item.preview}
                            muted
                            playsInline
                            loop
                            autoPlay
                            onLoadedMetadata={(event) => {
                              if (index !== 0) return;
                              const { videoWidth, videoHeight } = event.currentTarget;
                              if (videoWidth && videoHeight) setVideoAspect(videoWidth / videoHeight);
                            }}
                          />
                        </div>
                        <div className="upload-preview-meta">
                          <div className="meta">
                            <strong>{item.file.name}</strong>
                            <span>{(item.file.size / (1024 * 1024)).toFixed(1)} MB · {item.file.type || 'video'}</span>
                          </div>
                          <button type="button" className="remove" onClick={() => removeVideo(index)} aria-label={`Remove video ${index + 1}`}><X size={14} /></button>
                        </div>
                      </div>
                    ))}
                    {videoItems.length < 1 && (
                      <button type="button" className="studio-photo-add" style={{ width: '100%' }} onClick={() => fileRef.current?.click()}>
                        <Plus size={16} />
                        <span>Choose a reel video</span>
                      </button>
                    )}
                    <span className="fs-9 muted">
                      {videoItems.length}/1 video selected. Replace karne ke liye remove karein aur naya choose karein.
                    </span>
                  </div>
                ) : (
                  <div
                    className={cx('upload-zone', dragging && 'dragging')}
                    role="button"
                    tabIndex={0}
                    onClick={() => fileRef.current?.click()}
                    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') fileRef.current?.click(); }}
                    onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(event) => { event.preventDefault(); setDragging(false); chooseVideos(event.dataTransfer.files || []); }}
                  >
                    <span className="up-icon"><Upload size={20} /></span>
                    <strong>Drag &amp; drop your video</strong>
                    <span>
                      or click to browse your device. Max 120 MB per file. Keep it vertical for the best feed experience.
                    </span>
                    <div className="upload-types">
                      <span className="chip">Reel</span>
                    </div>
                  </div>
                )
              )}

              {adultCheck.enabled && scanTargets.length > 0 && adultCheck.status !== 'idle' && (
                <div className={`nsfw-check nsfw-check-${adultCheck.status}`}>
                  {adultCheck.status === 'scanning' && <><Sparkles size={12} /> Checking for 18+ content…</>}
                  {adultCheck.status === 'clean' && <><ShieldCheck size={12} /> 18+ check passed — safe to publish.</>}
                  {adultCheck.status === 'flagged' && <><ShieldAlert size={12} /> 18+ content detected. This upload is blocked.</>}
                </div>
              )}

              <div className="row wrap gap-8">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => cameraRef.current?.click()}>
                  <Camera size={13} /> {postType === 'post' ? 'Take a photo' : 'Record with camera'}
                </button>
                <span className="fs-9 muted">Opens your device camera for a fresh capture.</span>
              </div>

              <input
                ref={fileRef}
                type="file"
                accept={postType === 'post' ? 'image/*' : 'video/*'}
                multiple={postType === 'post'}
                hidden
                onChange={(event) => {
                  if (postType === 'post') chooseImages(event.target.files || []);
                  else chooseVideos(event.target.files || []);
                  event.target.value = '';
                }}
              />
              <input ref={cameraRef} type="file" accept={postType === 'post' ? 'image/*' : 'video/*'} capture="environment" hidden onChange={(event) => chooseMedia(event.target.files?.[0])} />

              {postType !== 'post' && (
                <div className="row between">
                  <span className="fs-10 muted">Thumbnail (optional{videoItems.length > 1 ? ' · first reel' : ''})</span>
                  <input ref={thumbRef} type="file" accept="image/*" hidden onChange={(event) => setThumbFile(event.target.files?.[0] || null)} />
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => thumbRef.current?.click()}>
                    <ImageIcon size={13} /> {thumbFile ? thumbFile.name.slice(0, 22) : 'Add thumbnail'}
                  </button>
                </div>
              )}

              <div className="field">
                <label htmlFor="studio-caption">Caption <span className="hint">{caption.length}/2200</span></label>
                <HashtagTextarea
                  id="studio-caption"
                  className="input"
                  rows={4}
                  maxLength={2200}
                  value={caption}
                  onValueChange={setCaption}
                  placeholder="Tell viewers what they are watching. Type # to pick a top hashtag, add @mentions to get discovered."
                  style={{ resize: 'vertical', minHeight: 92 }}
                />
              </div>

              <div className="field">
                <label htmlFor="studio-category">Category <span className="hint">optional</span></label>
                <select
                  id="studio-category"
                  className="input"
                  value={category}
                  onChange={(event) => setCategory(event.target.value)}
                >
                  <option value="">No category</option>
                  {CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </div>

              <div className="field">
                <label htmlFor="studio-tags">Extra tags <span className="hint">up to 5 · comma separated</span></label>
                <input
                  id="studio-tags"
                  className="input"
                  value={tags}
                  onChange={(event) => setTags(event.target.value)}
                  placeholder="behindthescenes, workflow, creator"
                />
              </div>

              {parsedPreview.length > 0 && (
                <div className="row wrap gap-5">
                  <span className="fs-9 muted">Indexed as:</span>
                  {parsedPreview.map((tag) => <span key={tag} className="hashtag-pill" style={{ padding: '4px 8px', fontSize: 9.5 }}>#{tag}</span>)}
                  {captionMentions.map((mention) => <span key={mention} className="chip">{mention}</span>)}
                </div>
              )}

              <div className="col gap-10">
                <SwitchRow
                  title="Hide like count"
                  description="Viewers see the heart button but not the number of likes."
                  checked={hideLikes}
                  onChange={setHideLikes}
                />
                <SwitchRow
                  title="Hide comment count"
                  description="Viewers see the comment button but not how many comments exist."
                  checked={hideComments}
                  onChange={setHideComments}
                />
                <SwitchRow
                  title="Hide share count"
                  description="Viewers see the share button but not how many times it was shared."
                  checked={hideShares}
                  onChange={setHideShares}
                />
              </div>

              <SwitchRow
                title="Copyright check"
                description="I confirm this content is my own work or I have permission to publish it."
                checked={copyright}
                onChange={setCopyright}
              />

              <div className="row between" style={{ gap: 8 }}>
                <span className="fs-9 muted" style={{ lineHeight: 1.5 }}>
                  Publishing grants +10 XP and updates your creator level.
                </span>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={
                    publishing
                    || (adultCheck.enabled && (adultCheck.status === 'scanning' || adultCheck.status === 'flagged'))
                  }
                >
                  {publishing
                    ? 'Publishing…'
                    : postType === 'post'
                      ? <><ImageIcon size={14} /> Share {imageGroups.filter((g) => g.length).length > 1 ? `${imageGroups.filter((g) => g.length).length} posts` : 'post'}</>
                      : <><Upload size={14} /> Publish {videoItems.length > 1 ? `${videoItems.length} reels` : 'reel'}</>}
                </button>
              </div>
                </>
              )}
            </div>
          </form>
        </div>

        <aside className="studio-side">
          <div className="card card-pad fs-10 muted" style={{ lineHeight: 1.7 }}>
            <strong className="fs-12" style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text)' }}>
              <ShieldCheck size={13} /> Official broadcast
            </strong>
            <p style={{ marginTop: 5 }}>
              {user?.role && user.role !== 'USER'
                ? 'Your uploads are marked OFFICIAL and pinned to the top of every member’s reel feed across the app.'
                : 'Official drops from the Earnify admin appear first in every member’s reel feed, marked with an OFFICIAL badge.'}
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
