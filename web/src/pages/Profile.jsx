import { useCallback, useEffect, useRef, useState, Fragment } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  BadgeCheck, Camera, Check, ChevronDown, Crown, Link2, LockKeyhole, MessageCircle,
  Pencil, Play, Plus, Share2, ShieldCheck, Sparkles, UserCheck, Users, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { AccountSwitcher } from '../components/AccountSwitcher.jsx';
import { PostTile } from '../components/PostTile.jsx';
import { PostModal } from '../components/PostModal.jsx';
import { DisplayAd } from '../components/DisplayAd.jsx';
import { NetworkAd } from '../components/NetworkAd.jsx';
import { FeedAdReel } from '../components/FeedAdReel.jsx';
import {
  EmptyState, Modal, Skeleton, Spinner,
} from '../components/ui.jsx';
import { copyText } from '../lib/clipboard.js';
import { cx, formatNumber } from '../lib/format.js';
import { useBackHandler } from '../lib/backNav.js';

const LEVEL_AD_UNAVAILABLE = {
  quota_reached: 'Today’s rewarded-ad limit is done — try again tomorrow.',
  no_ads: 'No rewarded ad is available right now. Try again shortly.',
  phase1_off: 'Rewarded ads are currently off.',
  phase2_off: 'Rewarded ads are currently off.',
  load_failed: 'Ad could not load — check your connection and try again.',
};

const TABS = [
  { key: 'posts', label: 'Posts' },
  { key: 'reposts', label: 'Reposts' },
  { key: 'saved', label: 'Saved' },
];

const BANNER_RATIO = 3;

function bannerCover(w, h, vw, vh) {
  return Math.max(vw / Math.max(1, w), vh / Math.max(1, h));
}

function clampCrop(x, y, w, h, vw, vh, zoom) {
  const scale = bannerCover(w, h, vw, vh) * zoom;
  const maxX = Math.max(0, (w * scale - vw) / 2);
  const maxY = Math.max(0, (h * scale - vh) / 2);
  return {
    x: Math.min(maxX, Math.max(-maxX, x)),
    y: Math.min(maxY, Math.max(-maxY, y)),
  };
}

function BioText({ text }) {
  if (!text) return null;
  return (
    <p className="tagline">
      {String(text).split(/(@[a-zA-Z0-9_]{3,24})/g).map((part, index) => (
        part.startsWith('@')
          ? <Link key={`${part}-${index}`} to={`/u/${part.slice(1)}`} className="bio-mention">{part}</Link>
          : <span key={index}>{part}</span>
      ))}
    </p>
  );
}

export function Profile() {
  const { username: routeUsername } = useParams();
  const {
    user: me, isAdmin, toast, refreshMe, settings,
  } = useApp();
  const navigate = useNavigate();
  const username = routeUsername || me?.username;
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('posts');
  const [posts, setPosts] = useState([]);
  const [postsLoading, setPostsLoading] = useState(true);
  const [displayAds, setDisplayAds] = useState([]);
  const [followBusy, setFollowBusy] = useState(false);
  const [activePost, setActivePost] = useState(null);
  const [editOpen, setEditOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [editForm, setEditForm] = useState({ displayName: '', bio: '', website: '' });
  const [editBusy, setEditBusy] = useState(false);
  const [uploading, setUploading] = useState('');
  const [crop, setCrop] = useState(null);
  const [cropView, setCropView] = useState({ w: 0, h: 0 });
  const [connections, setConnections] = useState(null);
  const [connectionsFor, setConnectionsFor] = useState('');
  const [connectionsLoading, setConnectionsLoading] = useState(false);
  const [connectionBusy, setConnectionBusy] = useState(null);
  const [levelAdOpen, setLevelAdOpen] = useState(false);
  useBackHandler(() => setLevelAdOpen(false), levelAdOpen);
  const [levelBusy, setLevelBusy] = useState(false);
  const avatarInput = useRef(null);
  const bannerInput = useRef(null);
  const cropBoxRef = useRef(null);
  const cropDragRef = useRef(null);

  const isSelf = profile ? profile.isSelf : username === me?.username;

  const loadProfile = useCallback(async () => {
    if (!username) return;
    setLoading(true);
    setError('');
    try {
      const data = await api.get(`/users/${username}`);
      setProfile(data);
    } catch (err) {
      setProfile(null);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [username]);

  const refreshProfile = useCallback(async () => {
    if (!username) return;
    try {
      setProfile(await api.get(`/users/${username}`));
    } catch {
      /* keep current profile on silent refresh failure */
    }
  }, [username]);

  const handleLevelAdReward = async () => {
    if (levelBusy) return;
    setLevelBusy(true);
    try {
      const result = await api.post('/activity/level-up');
      const up = result.unlock?.level;
      toast(up ? `Level up! You are now Lv ${up.levelNumber} ${up.name}.` : 'Level up!', 'success');
      setLevelAdOpen(false);
      await Promise.all([refreshProfile(), refreshMe({ silent: true })]);
    } catch (err) {
      toast(err.message, 'error');
      setLevelAdOpen(false);
      refreshProfile();
    } finally {
      setLevelBusy(false);
    }
  };

  const handleLevelAdUnavailable = (reason) => {
    toast(LEVEL_AD_UNAVAILABLE[reason] || LEVEL_AD_UNAVAILABLE.load_failed, 'info');
    setLevelAdOpen(false);
  };

  useEffect(() => {
    setTab('posts');
    setPosts([]);
    setConnections(null);
    loadProfile();
  }, [username, loadProfile]);

  useEffect(() => {
    if (!username) return undefined;
    let cancelled = false;
    setPostsLoading(true);
    api.get(`/users/${username}/posts?tab=${tab}`)
      .then((data) => !cancelled && setPosts(data.items || []))
      .catch((err) => !cancelled && (tab === 'saved' ? setPosts([]) : toast(err.message, 'error')))
      .finally(() => !cancelled && setPostsLoading(false));
    return () => { cancelled = true; };
  }, [username, tab, toast]);

  useEffect(() => {
    let cancelled = false;
    api.get('/ads/display')
      .then((data) => !cancelled && setDisplayAds(data.items || []))
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const toggleFollow = async () => {
    if (!profile || followBusy) return;
    setFollowBusy(true);
    try {
      if (profile.isFollowing) await api.delete(`/users/${profile.user.id}/follow`);
      else await api.post(`/users/${profile.user.id}/follow`);
      setProfile((current) => ({
        ...current,
        isFollowing: !current.isFollowing,
        user: {
          ...current.user,
          stats: {
            ...current.user.stats,
            followers: current.user.stats.followers + (current.isFollowing ? -1 : 1),
          },
        },
      }));
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setFollowBusy(false);
    }
  };

  const shareProfile = async () => {
    const url = `${window.location.origin}/u/${username}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `${profile?.user.displayName} on Earnify`, url });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    const ok = await copyText(url);
    toast(ok ? 'Profile link copied.' : 'Sharing is unavailable in this browser.', ok ? 'info' : 'error');
  };

  const updatePost = (next) => {
    setPosts((current) => current.map((post) => (post.id === next.id ? next : post)));
    setActivePost((current) => (current?.id === next.id ? next : current));
  };

  const deletePost = (removed) => {
    setPosts((current) => current.filter((post) => post.id !== removed.id));
    setActivePost(null);
    setProfile((current) => (current
      ? { ...current, user: { ...current.user, stats: { ...current.user.stats, posts: Math.max(0, current.user.stats.posts - 1) } } }
      : current));
  };

  const openEdit = () => {
    setEditForm({
      displayName: profile?.user.displayName || '',
      bio: profile?.user.bio || '',
      website: profile?.user.website || '',
    });
    setEditOpen(true);
  };

  const saveProfile = async (event) => {
    event.preventDefault();
    if (editBusy) return;
    setEditBusy(true);
    try {
      await api.patch('/users/me', {
        displayName: editForm.displayName.trim(),
        bio: editForm.bio.trim(),
        website: editForm.website.trim(),
      });
      toast('Profile updated.');
      setEditOpen(false);
      await Promise.all([loadProfile(), refreshMe()]);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setEditBusy(false);
    }
  };

  const uploadMedia = async (event, kind) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await uploadFile(file, kind);
  };

  const uploadFile = async (file, kind) => {
    setUploading(kind);
    try {
      const form = new FormData();
      form.append('image', file);
      form.append('kind', kind);
      await api.upload('/users/me/media', form);
      toast(kind === 'banner' ? 'Banner updated.' : 'Profile photo updated.');
      await Promise.all([loadProfile(), refreshMe()]);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setUploading('');
    }
  };

  const pickBanner = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const ratio = img.naturalWidth / Math.max(1, img.naturalHeight);
      if (ratio >= BANNER_RATIO - 0.4 && ratio <= BANNER_RATIO + 0.6) {
        URL.revokeObjectURL(url);
        uploadFile(file, 'banner');
        return;
      }
      setCrop({
        url, img, w: img.naturalWidth, h: img.naturalHeight, zoom: 1, x: 0, y: 0,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      toast('That image could not be read. Try another file.', 'error');
    };
    img.src = url;
  };

  useEffect(() => {
    if (!crop) return undefined;
    const measure = () => {
      const rect = cropBoxRef.current?.getBoundingClientRect();
      if (rect?.width) setCropView({ w: rect.width, h: rect.height });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [crop]);

  const cropPointerDown = (event) => {
    if (!crop) return;
    cropDragRef.current = {
      startX: event.clientX, startY: event.clientY, x: crop.x, y: crop.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const cropPointerMove = (event) => {
    const drag = cropDragRef.current;
    if (!drag || !crop || !cropView.w) return;
    const next = clampCrop(
      drag.x + event.clientX - drag.startX,
      drag.y + event.clientY - drag.startY,
      crop.w, crop.h, cropView.w, cropView.h, crop.zoom,
    );
    setCrop((current) => (current ? { ...current, ...next } : current));
  };

  const cropPointerUp = () => {
    cropDragRef.current = null;
  };

  const cropZoomChange = (value) => {
    const zoom = Number(value);
    setCrop((current) => (current
      ? {
        ...current,
        zoom,
        ...clampCrop(current.x, current.y, current.w, current.h, cropView.w, cropView.h, zoom),
      }
      : current));
  };

  const cancelBannerCrop = () => {
    if (crop) URL.revokeObjectURL(crop.url);
    setCrop(null);
  };

  const saveBannerCrop = async () => {
    if (!crop || uploading) return;
    const width = 1500;
    const height = Math.round(width / BANNER_RATIO);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const scale = bannerCover(crop.w, crop.h, width, height) * crop.zoom;
    const drawW = crop.w * scale;
    const drawH = crop.h * scale;
    const k = cropView.w ? width / cropView.w : 1;
    ctx.drawImage(
      crop.img,
      (width - drawW) / 2 + crop.x * k,
      (height - drawH) / 2 + crop.y * k,
      drawW,
      drawH,
    );
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) {
      toast('Could not process that image. Try another file.', 'error');
      return;
    }
    URL.revokeObjectURL(crop.url);
    setCrop(null);
    await uploadFile(new File([blob], 'banner.jpg', { type: 'image/jpeg' }), 'banner');
  };

  const openConnections = async (kind) => {
    if (!profile) return;
    setConnectionsFor(kind);
    setConnectionsLoading(true);
    setConnections(null);
    try {
      const data = await api.get(`/users/${username}/${kind}`);
      setConnections(data.items || []);
    } catch (err) {
      toast(err.message, 'error');
      setConnectionsFor('');
    } finally {
      setConnectionsLoading(false);
    }
  };

  const toggleConnectionFollow = async (person) => {
    setConnectionBusy(person.id);
    try {
      if (person.isFollowing) await api.delete(`/users/${person.id}/follow`);
      else await api.post(`/users/${person.id}/follow`);
      setConnections((current) => current?.map((item) => (
        item.id === person.id
          ? { ...item, isFollowing: !item.isFollowing, followers: item.followers + (item.isFollowing ? -1 : 1) }
          : item
      )));
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setConnectionBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="page">
        <Skeleton style={{ height: 168, borderRadius: 20 }} />
        <div className="row gap-12" style={{ marginTop: -30, padding: '0 12px' }}>
          <Skeleton style={{ width: 92, height: 92, borderRadius: '50%' }} />
          <div className="grow"><Skeleton style={{ width: 200, height: 18 }} /><Skeleton style={{ width: 130, height: 11, marginTop: 7 }} /></div>
        </div>
        <div className="post-grid" style={{ marginTop: 26 }}>
          {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} style={{ aspectRatio: '4 / 5', borderRadius: 14 }} />)}
        </div>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="page">
        <div className="card">
          <EmptyState icon={Users} title="Creator not found" action={<Link to="/explore" className="btn btn-ghost btn-sm">Back to Explore</Link>}>
            {error || 'This profile may be inactive or the username changed.'}
          </EmptyState>
        </div>
      </div>
    );
  }

  const creator = profile.user;
  const stats = creator.stats;
  const self = profile.isSelf;
  const canViewSaved = self || Boolean(profile.canViewSaved);
  const visibleTabs = canViewSaved ? TABS : TABS.filter((item) => item.key !== 'saved');
  const locked = creator.isPrivate && !self && !profile.isFollowing;
  const levelInfo = creator.level || null;
  const canLevelUp = Boolean(self && levelInfo && !levelInfo.maxed && levelInfo.canLevelUp);

  return (
    <div className="page page-profile">
      <div
        className={cx('profile-cover', self && 'editable')}
        style={creator.bannerUrl ? { backgroundImage: `linear-gradient(180deg, rgba(4,7,12,0.05), rgba(4,7,12,0.55)), url(${creator.bannerUrl})`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined}
        onClick={self ? () => bannerInput.current?.click() : undefined}
        role={self ? 'button' : undefined}
        tabIndex={self ? 0 : undefined}
        onKeyDown={self ? (event) => { if (event.key === 'Enter') bannerInput.current?.click(); } : undefined}
        aria-label={self ? 'Change profile banner' : undefined}
      >
        <span className="cover-grid" />
        {self && (
          <span className="cover-edit">
            {uploading === 'banner' ? <Spinner /> : <><Camera size={13} /> Change cover</>}
          </span>
        )}
      </div>
      {self && (
        <input ref={bannerInput} type="file" accept="image/*" hidden onChange={pickBanner} />
      )}

      <div className="profile-head-block">
        <div className="profile-identity">
          <div className="profile-avatar-col">
            <button
              type="button"
              className={cx('profile-avatar-btn', self && 'editable', !self && creator.livePostId && 'is-live')}
              onClick={self
                ? () => avatarInput.current?.click()
                : creator.livePostId ? () => navigate(`/live/${creator.livePostId}`) : undefined}
              aria-label={self ? 'Change profile photo' : creator.livePostId ? `${creator.displayName} is live — watch now` : creator.displayName}
              disabled={!self && !creator.livePostId}
            >
              <Avatar src={creator.avatarUrl} name={creator.displayName} color={creator.avatarColor} size="2xl" ring />
              {!self && creator.livePostId && <span className="profile-live-dot">LIVE</span>}
              {self && (
                <span className="profile-avatar-edit">
                  {uploading === 'avatar' ? <Spinner /> : <Camera size={15} />}
                </span>
              )}
            </button>
            {self && (
              <input ref={avatarInput} type="file" accept="image/*" hidden onChange={(event) => uploadMedia(event, 'avatar')} />
            )}
            {creator.accountType === 'creator' && (self || !creator.livePostId) && <span className="profile-role">Creator</span>}
            {!self && creator.livePostId && (
              <button type="button" className="profile-role profile-role-live" onClick={() => navigate(`/live/${creator.livePostId}`)}>
                ● LIVE NOW
              </button>
            )}
          </div>
          <div className="who">
            <h1>
              {self ? (
                <button
                  type="button"
                  className="profile-name-btn"
                  onClick={() => setSwitcherOpen(true)}
                  aria-haspopup="dialog"
                  aria-label="Switch account"
                >
                  {creator.displayName}
                  {creator.monetizationVerified && <BadgeCheck size={17} className="verified-tick" />}
                  <ChevronDown size={15} className="name-chevron" />
                </button>
              ) : (
                <>
                  {creator.displayName}
                  {creator.monetizationVerified && <BadgeCheck size={17} className="verified-tick" />}
                </>
              )}
              {profile.followsYou && !self && <span className="badge badge-violet no-dot"><UserCheck size={10} /> Follows you</span>}
            </h1>
            <div className="handle">@{creator.username}</div>
            <BioText text={creator.bio} />
            {creator.website && (
              <a className="profile-website" href={creator.website} target="_blank" rel="noreferrer">
                <Link2 size={12} /> {creator.website.replace(/^https?:\/\//, '').replace(/\/$/, '')}
              </a>
            )}
            <div className="profile-meta-chips">
              {creator.level?.name && <span className="profile-level-text">{creator.level.name}</span>}
              {creator.isPrivate && <span className="badge badge-violet"><LockKeyhole size={10} /> Private account</span>}
            </div>
          </div>
        </div>

        <div className="profile-actions">
          <button type="button" className="btn btn-ghost btn-icon" onClick={shareProfile} aria-label="Share profile"><Share2 size={15} /></button>
          {self ? (
            <>
              <button type="button" className="btn btn-primary btn-sm" onClick={openEdit}><Pencil size={13} /> Edit profile</button>
              {isAdmin && <Link to="/admin" className="btn btn-ghost btn-icon" aria-label="Admin panel" title="Admin panel"><ShieldCheck size={15} /></Link>}
            </>
          ) : (
            <>
              <button
                type="button"
                className={cx('btn btn-sm', profile.isFollowing ? 'btn-ghost' : 'btn-primary')}
                onClick={toggleFollow}
                disabled={followBusy}
              >
                {followBusy ? <Spinner /> : profile.isFollowing ? <><Check size={13} /> Following</> : <><Plus size={13} /> Follow</>}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate(`/messages?with=${creator.username}`)}>
                <MessageCircle size={13} /> Message
              </button>
            </>
          )}
        </div>
      </div>

      <div className="profile-stats">
        <div className="profile-stat"><strong>{formatNumber(stats.posts)}</strong><span>Posts</span></div>
        <button type="button" className="profile-stat clickable" onClick={() => openConnections('followers')}>
          <strong>{formatNumber(stats.followers)}</strong><span>Followers</span>
        </button>
        <button type="button" className="profile-stat clickable" onClick={() => openConnections('following')}>
          <strong>{formatNumber(stats.following)}</strong><span>Following</span>
        </button>
        <div className="profile-stat"><strong>{formatNumber(stats.likes)}</strong><span>Total likes</span></div>
        <div className="profile-stat"><strong>{formatNumber(stats.views)}</strong><span>Total views</span></div>
      </div>

      {canLevelUp && (
        <div className="level-unlock-card">
          <span className="level-unlock-icon"><Crown size={19} /></span>
          <div className="level-unlock-copy">
            <strong>Lv {levelInfo.nextLevelNumber} {levelInfo.nextName} unlock ready!</strong>
            <span>Watch a short ad to unlock the next level. After unlocking, uploads, days and streak start fresh from zero — referrals stay lifetime.</span>
          </div>
          <button
            type="button"
            className="btn btn-gold btn-sm level-unlock-btn"
            onClick={() => setLevelAdOpen(true)}
            disabled={levelBusy}
          >
            <Play size={13} /> Level Unlock
          </button>
        </div>
      )}

      <div className="profile-tabs-row">
        <div className="tabs">
          {visibleTabs.map((item) => (
            <button key={item.key} type="button" className={cx('tab', tab === item.key && 'active')} onClick={() => setTab(item.key)}>
              {item.label}
            </button>
          ))}
        </div>
        <span className="fs-10 muted">{self ? 'Only you can see Saved' : `@${creator.username}`}</span>
      </div>

      <div className="profile-content">
        {postsLoading ? (
          <div className="post-grid">
            {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} style={{ aspectRatio: '4 / 5', borderRadius: 14 }} />)}
          </div>
        ) : posts.length === 0 ? (
          <>
            <div className="card">
              <EmptyState
                icon={locked ? LockKeyhole : Sparkles}
                title={locked
                  ? 'This account is private'
                  : tab === 'posts' ? (self ? 'Your first video is waiting' : 'No posts yet') : tab === 'reposts' ? 'No reposts yet' : 'Nothing saved yet'}
                action={locked
                  ? <button type="button" className="btn btn-primary btn-sm" onClick={toggleFollow}>Follow to see posts</button>
                  : undefined}
              >
                {locked
                  ? 'Follow this creator and their posts will appear once approved.'
                  : tab === 'saved' ? 'Videos you save from the feed will show up here privately.' : 'When videos appear, they will be collected right here.'}
              </EmptyState>
            </div>
            {displayAds.length > 0
              ? <DisplayAd ad={displayAds[0]} />
              : <NetworkAd placement="profile" className="profile-network-ad" />}
          </>
        ) : (
          <div className="post-grid">
            {posts.map((post, index) => {
              const rowEnd = (index + 1) % 3 === 0;
              const isLast = index === posts.length - 1;
              const slot = Math.floor(index / 3);
              return (
                <Fragment key={post.id}>
                  <PostTile post={post} onOpen={setActivePost} viewsOnly persistThumbnail={self && post.author?.id === me?.id} />
                  {(rowEnd || isLast) && (
                    displayAds.length > 0
                      ? <DisplayAd ad={displayAds[slot % displayAds.length]} />
                      : <NetworkAd placement="profile" className="profile-network-ad" />
                  )}
                </Fragment>
              );
            })}
          </div>
        )}
      </div>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit profile"
        subtitle="Your name, bio, mentions and link are visible on your public profile."
        footer={(
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditOpen(false)}>Cancel</button>
            <button type="submit" form="edit-profile-form" className="btn btn-primary btn-sm" disabled={editBusy}>
              {editBusy ? <Spinner /> : <><Check size={13} /> Save changes</>}
            </button>
          </>
        )}
      >
        <form id="edit-profile-form" onSubmit={saveProfile} className="profile-edit-form">
          <div className="field">
            <label>Name</label>
            <input
              className="input"
              value={editForm.displayName}
              onChange={(event) => setEditForm((current) => ({ ...current, displayName: event.target.value }))}
              minLength={2}
              maxLength={60}
              required
            />
          </div>
          <div className="field">
            <label>Bio</label>
            <textarea
              className="input"
              rows={4}
              value={editForm.bio}
              onChange={(event) => setEditForm((current) => ({ ...current, bio: event.target.value }))}
              maxLength={280}
              placeholder="Tell people what you create. Mention collaborators with @username."
            />
            <p className="field-note">Mentions like @creator become links automatically. {280 - editForm.bio.length} characters left.</p>
          </div>
          <div className="field">
            <label>Link</label>
            <div className="input-affix">
              <span className="affix-icon"><Link2 size={14} /></span>
              <input
                className="input"
                value={editForm.website}
                onChange={(event) => setEditForm((current) => ({ ...current, website: event.target.value }))}
                placeholder="https://your-site.com"
                maxLength={200}
              />
            </div>
            <p className="field-note">One public link, shown as a tappable URL on your profile.</p>
          </div>
          <div className="profile-edit-media">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => avatarInput.current?.click()}>
              <Camera size={13} /> Change photo
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => bannerInput.current?.click()}>
              <Camera size={13} /> Change banner
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(connectionsFor)}
        onClose={() => setConnectionsFor('')}
        title={connectionsFor === 'followers' ? 'Followers' : 'Following'}
        subtitle={`@${creator.username}`}
      >
        {connectionsLoading ? (
          <div className="col center" style={{ padding: 40 }}><Spinner /></div>
        ) : connections?.length === 0 ? (
          <EmptyState icon={Users} title="Nothing here yet">
            {connectionsFor === 'followers' ? 'No followers to show.' : 'Not following anyone yet.'}
          </EmptyState>
        ) : (
          <div className="connection-list">
            {connections?.map((person) => (
              <div key={person.id} className="connection-row">
                <Link to={`/u/${person.username}`} className="connection-avatar">
                  <Avatar src={person.avatarUrl} name={person.displayName} color={person.avatarColor} size="sm" />
                </Link>
                <div className="meta">
                  <Link to={`/u/${person.username}`}>
                    <strong>{person.displayName}{person.monetizationVerified && <BadgeCheck size={11} className="verified-tick" />}</strong>
                  </Link>
                  <span>@{person.username} · {formatNumber(person.followers)} followers</span>
                </div>
                {person.id !== me?.id && (
                  <button
                    type="button"
                    className={cx('btn btn-sm btn-round', person.isFollowing ? 'btn-ghost' : 'btn-primary')}
                    onClick={() => toggleConnectionFollow(person)}
                    disabled={connectionBusy === person.id}
                  >
                    {connectionBusy === person.id ? <Spinner /> : person.isFollowing ? 'Following' : 'Follow'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(crop)}
        onClose={cancelBannerCrop}
        title="Position your banner"
        subtitle="Drag the photo to frame it and zoom in. The visible frame is exactly what gets saved."
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={cancelBannerCrop} disabled={uploading === 'banner'}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={saveBannerCrop} disabled={uploading === 'banner'}>
              {uploading === 'banner' ? <><Spinner /> Saving…</> : 'Save banner'}
            </button>
          </>
        )}
      >
        {crop && (
          <div className="banner-crop">
            <div
              className="banner-crop-box"
              ref={cropBoxRef}
              onPointerDown={cropPointerDown}
              onPointerMove={cropPointerMove}
              onPointerUp={cropPointerUp}
              onPointerCancel={cropPointerUp}
            >
              {cropView.w > 0 && (
                <img
                  src={crop.url}
                  alt="Banner preview"
                  draggable={false}
                  style={{
                    width: crop.w * bannerCover(crop.w, crop.h, cropView.w, cropView.h) * crop.zoom,
                    height: crop.h * bannerCover(crop.w, crop.h, cropView.w, cropView.h) * crop.zoom,
                    left: (cropView.w - crop.w * bannerCover(crop.w, crop.h, cropView.w, cropView.h) * crop.zoom) / 2 + crop.x,
                    top: (cropView.h - crop.h * bannerCover(crop.w, crop.h, cropView.w, cropView.h) * crop.zoom) / 2 + crop.y,
                  }}
                />
              )}
            </div>
            <div className="banner-crop-zoom">
              <span className="fs-10 muted">Zoom</span>
              <input type="range" min="1" max="3" step="0.01" value={crop.zoom} onChange={(event) => cropZoomChange(event.target.value)} />
            </div>
            <span className="banner-crop-hint">3:1 banner · drag to position · zoom to fill the frame.</span>
          </div>
        )}
      </Modal>

      <PostModal
        post={activePost}
        open={Boolean(activePost)}
        onClose={() => setActivePost(null)}
        onUpdate={updatePost}
        onDeleted={deletePost}
      />

      <AccountSwitcher open={switcherOpen} onClose={() => setSwitcherOpen(false)} />

      {levelAdOpen && createPortal(
        <div className="reel-coin-overlay" role="dialog" aria-modal="true" aria-label="Level unlock ad">
          <FeedAdReel
            interval={99}
            immersive
            celebrate={false}
            surface="watch"
            onReward={handleLevelAdReward}
            onUnavailable={handleLevelAdUnavailable}
          />
          <button type="button" className="reel-coin-close" onClick={() => setLevelAdOpen(false)} aria-label="Close level unlock ad">
            <X size={17} />
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
