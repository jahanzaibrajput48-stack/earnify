import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight, Hash, RefreshCw, Search, Sparkles, Users, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { DisplayAd } from '../components/DisplayAd.jsx';
import { FirstGiftCard } from '../components/FirstGiftCard.jsx';
import { NetworkAd } from '../components/NetworkAd.jsx';
import { HomeCard } from '../components/HomeCard.jsx';
import { StoriesRow } from '../components/StoriesRow.jsx';
import { EmptyState, Skeleton, Spinner } from '../components/ui.jsx';
import { cx, formatNumber } from '../lib/format.js';

function newFeedSeed() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function mixForHome(list) {
  const posts = list.filter((post) => post.type !== 'reel');
  const reels = list.filter((post) => post.type === 'reel');
  if (!reels.length || !posts.length) return list;
  const mixed = [];
  let pi = 0;
  let ri = 0;
  while (pi < posts.length || ri < reels.length) {
    for (let step = 0; step < 3 && pi < posts.length; step += 1) mixed.push(posts[pi++]);
    if (ri < reels.length) mixed.push(reels[ri++]);
  }
  return mixed;
}

function HomeSearch() {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const boxRef = useRef(null);
  const trimmed = query.trim();

  useEffect(() => {
    if (!trimmed) {
      setData(null);
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const result = await api.get(`/explore?q=${encodeURIComponent(trimmed)}`);
        if (!cancelled) {
          setData({
            creators: result.creators || [],
            hashtags: result.hashtags || [],
            posts: result.posts || [],
          });
          setLoading(false);
        }
      } catch {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed]);

  useEffect(() => {
    const onDown = (event) => {
      if (boxRef.current && !boxRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const go = (path) => {
    setOpen(false);
    navigate(path);
  };

  const submit = (event) => {
    event.preventDefault();
    if (!trimmed) return;
    go(`/explore?q=${encodeURIComponent(trimmed)}`);
  };

  const clear = () => {
    setQuery('');
    setData(null);
    setOpen(false);
  };

  const creators = data?.creators.slice(0, 4) || [];
  const hashtags = data?.hashtags.slice(0, 6) || [];
  const postCount = data?.posts.length || 0;

  return (
    <div className="home-search" ref={boxRef}>
      <form className="home-search-form" onSubmit={submit} role="search">
        <div className="search-input">
          <Search size={17} />
          <input
            className="input"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
            onFocus={() => { if (trimmed) setOpen(true); }}
            onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false); }}
            placeholder="Search account ID, #topic or @creator…"
            aria-label="Search by account ID or topic"
          />
          {query && (
            <button type="button" className="home-search-clear" onClick={clear} aria-label="Clear search">
              <X size={13} />
            </button>
          )}
        </div>
        <button type="submit" className="btn btn-primary home-search-btn" disabled={!trimmed}>
          <Search size={14} /> Search
        </button>
      </form>

      {open && trimmed && (
        <div className="home-search-panel">
          {loading && <div className="home-search-state"><Spinner /> Searching…</div>}
          {!loading && data && (
            <>
              {creators.length === 0 && hashtags.length === 0 && postCount === 0 && (
                <div className="home-search-state">
                  Nothing matched “{trimmed}”. Try a #topic or a numeric account ID.
                </div>
              )}
              {creators.length > 0 && (
                <div className="home-search-group">
                  <span className="home-search-label">Accounts</span>
                  {creators.map((creator) => (
                    <button key={creator.id} type="button" className="home-search-row" onClick={() => go(`/u/${creator.username}`)}>
                      <Avatar src={creator.avatarUrl} name={creator.displayName} color={creator.avatarColor} size="xs" />
                      <span className="meta">
                        <strong>{creator.displayName}</strong>
                        <span>@{creator.username}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {hashtags.length > 0 && (
                <div className="home-search-group">
                  <span className="home-search-label">Topics</span>
                  <div className="home-search-topics">
                    {hashtags.map((tag) => (
                      <button key={tag.tag} type="button" className="home-search-topic" onClick={() => go(`/explore?q=${encodeURIComponent(tag.tag)}`)}>
                        <Hash size={11} /> {tag.tag}
                        <span>{formatNumber(tag.postCount)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <button type="button" className="home-search-all" onClick={submit}>
                {postCount > 0 ? `${postCount}${postCount >= 18 ? '+' : ''} videos` : 'Search videos'} for “{trimmed}”
                <ArrowRight size={13} />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function Home() {
  const { user, platform, toast } = useApp();
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [creators, setCreators] = useState([]);
  const [displayAds, setDisplayAds] = useState([]);
  const [followBusy, setFollowBusy] = useState(null);
  const [liveInvites, setLiveInvites] = useState([]);
  const [inviteBusy, setInviteBusy] = useState(null);
  const sentinel = useRef(null);
  const seedRef = useRef(newFeedSeed());

  const adEvery = Math.max(1, Math.min(50, Number(platform?.adInterval) || 1));

  const loadFeed = useCallback(async (nextPage, { append = false } = {}) => {
    if (append) setMore(true);
    else setLoading(true);
    try {
      const [postData, reelData] = await Promise.all([
        api.get(`/feed?tab=foryou&page=${nextPage}&limit=6&kind=posts&seed=${seedRef.current}`),
        api.get(`/feed?tab=foryou&page=${nextPage}&limit=2&kind=reels&seed=${seedRef.current}`),
      ]);
      const seen = new Set();
      const batch = [...(postData.items || []), ...(reelData.items || [])].filter((post) => {
        if (seen.has(post.id)) return false;
        seen.add(post.id);
        return true;
      });
      setItems((current) => {
        if (!append) return mixForHome(batch);
        const seenIds = new Set(current.map((post) => post.id));
        return mixForHome([...current, ...batch.filter((post) => !seenIds.has(post.id))]);
      });
      setHasMore(Boolean(postData.hasMore || reelData.hasMore));
      setPage(nextPage);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setLoading(false);
      setMore(false);
    }
  }, [toast]);

  useEffect(() => {
    seedRef.current = newFeedSeed();
    loadFeed(1);
  }, [loadFeed]);

  const refreshFeed = () => {
    seedRef.current = newFeedSeed();
    loadFeed(1);
  };

  useEffect(() => {
    let cancelled = false;
    api.get('/users?limit=8')
      .then((data) => !cancelled && setCreators(data.items || []))
      .catch(() => {});
    api.get('/ads/display')
      .then((data) => !cancelled && setDisplayAds(data.items || []))
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting && !more && !loading) loadFeed(page + 1, { append: true });
    }, { rootMargin: '500px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, more, loading, page, loadFeed]);

  useEffect(() => {
    let cancelled = false;
    const check = () => {
      api.get('/live/invites/mine')
        .then((res) => !cancelled && setLiveInvites(res.items || []))
        .catch(() => {});
    };
    check();
    const timer = window.setInterval(() => {
      if (!document.hidden) check();
    }, 12000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const respondInvite = async (invite, action) => {
    setInviteBusy(invite.id);
    try {
      await api.post(`/live/${invite.postId}/invite/respond`, { action });
      setLiveInvites((current) => current.filter((item) => item.id !== invite.id));
      if (action === 'accept') navigate(`/collab/${invite.postId}`);
      else toast('Collab invite declined.', 'info');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setInviteBusy(null);
    }
  };

  const updatePost = (next) => {
    setItems((current) => current.map((post) => (post.id === next.id ? next : post)));
  };

  const followCreator = async (creator) => {
    setFollowBusy(creator.id);
    try {
      if (creator.isFollowing) await api.delete(`/users/${creator.id}/follow`);
      else await api.post(`/users/${creator.id}/follow`);
      setCreators((current) => current.map((item) => (
        item.id === creator.id
          ? { ...item, isFollowing: !creator.isFollowing, followers: item.followers + (creator.isFollowing ? -1 : 1) }
          : item
      )));
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setFollowBusy(null);
    }
  };

  return (
    <div className="page home-page">
      <HomeSearch />
      <div className="home-layout">
        <section className="home-main">
          {liveInvites.map((invite) => (
            <div key={invite.id} className="live-invite-banner">
              <Avatar src={invite.host.avatarUrl} name={invite.host.displayName} color={invite.host.avatarColor} size="sm" ring />
              <div className="lib-text">
                <strong>{invite.host.displayName} <span>sent a collab invite</span></strong>
                <span>@{invite.host.username}&apos;s live{invite.caption ? ` · ${invite.caption}` : ''}</span>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={inviteBusy === invite.id}
                onClick={() => respondInvite(invite, 'accept')}
              >
                Join collab
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                disabled={inviteBusy === invite.id}
                onClick={() => respondInvite(invite, 'decline')}
                aria-label="Decline collab invite"
              >
                <X size={14} />
              </button>
            </div>
          ))}
          <StoriesRow />
          <FirstGiftCard />

          <div className="home-tabs-row home-refresh-row">
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              onClick={refreshFeed}
              aria-label="Refresh feed"
              title="Refresh feed"
            >
              <RefreshCw size={14} />
            </button>
          </div>

          {loading ? (
            <div className="col gap-14">
              {[0, 1].map((index) => (
                <div key={index} className="card" style={{ overflow: 'hidden' }}>
                  <div className="card-body row gap-10">
                    <Skeleton style={{ width: 42, height: 42, borderRadius: '50%' }} />
                    <div className="grow"><Skeleton style={{ width: '42%', height: 12 }} /><Skeleton style={{ width: '26%', height: 9, marginTop: 6 }} /></div>
                  </div>
                  <Skeleton style={{ width: '100%', height: 500, borderRadius: 0 }} />
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={Users}
                title="No videos yet"
                action={<Link to="/explore" className="btn btn-primary btn-sm">Explore creators <ArrowRight size={14} /></Link>}
              >
                Be the first to publish a video from Creator Studio.
              </EmptyState>
            </div>
          ) : (
            <>
              {items.map((post, index) => (
                <Fragment key={post.id}>
                  <HomeCard post={post} onUpdate={updatePost} />
                  {(index + 1) % adEvery === 0 && (
                    displayAds.length > 0
                      ? <DisplayAd ad={displayAds[Math.floor(index / adEvery) % displayAds.length]} />
                      : <NetworkAd placement="feed" />
                  )}
                </Fragment>
              ))}
              <div ref={sentinel} className="row center" style={{ padding: '10px 0 30px' }}>
                {hasMore ? (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => loadFeed(page + 1, { append: true })} disabled={more}>
                    {more ? 'Loading more…' : <>Load more posts <ArrowRight size={13} /></>}
                  </button>
                ) : (
                  <span className="fs-10 muted">You are all caught up · {items.length} videos</span>
                )}
              </div>
            </>
          )}
        </section>

        <aside className="home-aside home-aside-clean">
          <div className="home-side-head">
            <Avatar src={user?.avatarUrl} name={user?.displayName} color={user?.avatarColor} size="sm" />
            <div className="meta">
              <strong>{user?.displayName}</strong>
              <span>@{user?.username}</span>
            </div>
            <Link to="/profile" className="home-side-switch">Profile</Link>
          </div>

          <div className="home-side-section">
            <div className="side-title">
              <h3>Suggested for you</h3>
              <Link to="/explore">See all</Link>
            </div>
            {creators.map((creator) => (
              <div key={creator.id} className="creator-suggest">
                <Link to={`/u/${creator.username}`}>
                  <Avatar src={creator.avatarUrl} name={creator.displayName} color={creator.avatarColor} size="sm" />
                </Link>
                <div className="meta">
                  <Link to={`/u/${creator.username}`}><strong>{creator.displayName}</strong></Link>
                  <span>@{creator.username} · {formatNumber(creator.followers)} followers</span>
                </div>
                <button
                  type="button"
                  className={cx('btn btn-sm btn-round', creator.isFollowing ? 'btn-ghost' : 'btn-primary')}
                  onClick={() => followCreator(creator)}
                  disabled={followBusy === creator.id}
                >
                  {creator.isFollowing ? 'Following' : 'Follow'}
                </button>
              </div>
            ))}
            {creators.length === 0 && <p className="fs-11 muted">Creator suggestions load with the feed.</p>}
          </div>

          <div className="home-side-tip">
            <Sparkles size={13} />
            <span>Sponsored cards sit between posts. Watch rewarded reels in the Reels tab to claim EFY.</span>
          </div>

          <div className="side-foot-links">
            <span>About</span><span>Creator terms</span><span>Privacy</span><span>Safety</span><span>Help</span>
            <span className="copy">© 2026 Earnify · EFY sandbox build</span>
          </div>
        </aside>
      </div>
    </div>
  );
}
