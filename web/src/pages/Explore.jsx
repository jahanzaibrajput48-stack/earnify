import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Car, Clapperboard, Dumbbell, Flame, Gamepad2, Music2, Palette, Plus,
  Search, Shirt, Sparkles, Users, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { PostTile } from '../components/PostTile.jsx';
import { PostModal } from '../components/PostModal.jsx';
import { NetworkAd } from '../components/NetworkAd.jsx';
import { EmptyState, Skeleton } from '../components/ui.jsx';
import { cx, formatNumber } from '../lib/format.js';

const CATEGORIES = [
  { label: 'Cinematic', tag: 'cinematic', icon: Clapperboard, tone: 'rose' },
  { label: 'Fitness', tag: 'fitness', icon: Dumbbell, tone: 'emerald' },
  { label: 'Design', tag: 'design', icon: Palette, tone: 'violet' },
  { label: 'Fashion', tag: 'fashion', icon: Shirt, tone: 'pink' },
  { label: 'Skate', tag: 'skate', icon: Gamepad2, tone: 'amber' },
  { label: 'Music', tag: 'ambient', icon: Music2, tone: 'blue' },
  { label: 'Offroad', tag: 'offroad', icon: Car, tone: 'gold' },
];

export function Explore() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { toast } = useApp();
  const q = searchParams.get('q') || '';
  const category = searchParams.get('category') || '';
  const [query, setQuery] = useState(q);
  const [loading, setLoading] = useState(true);
  const [creators, setCreators] = useState([]);
  const [hashtags, setHashtags] = useState([]);
  const [trending, setTrending] = useState([]);
  const [posts, setPosts] = useState([]);
  const [activePost, setActivePost] = useState(null);
  const [followBusy, setFollowBusy] = useState(null);

  useEffect(() => {
    setQuery(q);
  }, [q]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api.get(`/explore?q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}`),
      api.get('/hashtags/trending'),
    ])
      .then(([data, trendData]) => {
        if (cancelled) return;
        setCreators(data.creators || []);
        setHashtags(data.hashtags || []);
        setPosts(data.posts || []);
        setTrending(trendData.items || []);
      })
      .catch((error) => !cancelled && toast(error.message, 'error'))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [q, category, toast]);

  const activeCategory = useMemo(() => CATEGORIES.find((item) => item.tag === category), [category]);
  const heading = q ? `Results for “${q}”` : activeCategory ? `${activeCategory.label} videos` : 'Trending across Earnify';

  const setFilters = (next) => {
    const params = new URLSearchParams();
    if (next.q) params.set('q', next.q);
    if (next.category) params.set('category', next.category);
    setSearchParams(params, { replace: true });
  };

  const submitSearch = (event) => {
    event.preventDefault();
    setFilters({ q: query.trim(), category: '' });
  };

  const clearSearch = () => {
    setQuery('');
    setFilters({});
  };

  const followCreator = async (creator) => {
    setFollowBusy(creator.id);
    try {
      if (creator.isFollowing) await api.delete(`/users/${creator.id}/follow`);
      else await api.post(`/users/${creator.id}/follow`);
      setCreators((current) => current.map((item) => (item.id === creator.id
        ? { ...item, isFollowing: !creator.isFollowing, followers: item.followers + (creator.isFollowing ? -1 : 1) }
        : item)));
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setFollowBusy(null);
    }
  };

  const updatePost = (next) => {
    setPosts((current) => current.map((post) => (post.id === next.id ? next : post)));
    setActivePost((current) => (current?.id === next.id ? next : current));
  };

  return (
    <div className="page">
      <div className="explore-head">
        <div>
          <span className="eyebrow"><Sparkles size={12} /> Discover</span>
          <h1>Explore Earnify</h1>
          <p className="sub">Find creators, trending sounds, and the tags moving the feed today.</p>
        </div>
        <div className="explore-stat">
          <span><strong>{formatNumber(posts.length)}</strong> results</span>
          <span className="dot" />
          <span><strong>{formatNumber(creators.length)}</strong> creators</span>
        </div>
      </div>

      <form className="explore-search" onSubmit={submitSearch}>
        <div className="search-input">
          <Search size={18} />
          <input
            className="input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search videos, creators, #hashtags, @mentions…"
            aria-label="Search Explore"
          />
          {q && (
            <button type="button" className="search-clear" onClick={clearSearch} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </div>
        <button type="submit" className="btn btn-primary btn-sm search-submit"><Search size={13} /> Search</button>
      </form>

      <div className="category-grid">
        {CATEGORIES.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.tag}
              type="button"
              className={cx('category-card', `tone-${item.tone}`, category === item.tag && 'active')}
              onClick={() => setFilters({ category: category === item.tag ? '' : item.tag })}
            >
              <span className="cat-icon"><Icon size={18} /></span>
              <strong>{item.label}</strong>
              <span>#{item.tag}</span>
            </button>
          );
        })}
      </div>

      {hashtags.length > 0 && (
        <div className="hashtag-row">
          <span className="hashtag-row-label"><Flame size={12} /> Related tags</span>
          {hashtags.slice(0, 10).map((tag) => (
            <button
              key={tag.tag}
              type="button"
              className={cx('hashtag-pill', q.toLowerCase().replace(/^#/, '') === tag.tag.toLowerCase() && 'active')}
              onClick={() => navigate(`/tag/${encodeURIComponent(tag.tag)}`)}
            >
              #{tag.tag} <span>{formatNumber(tag.postCount)}</span>
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="creator-grid">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} style={{ height: 112, borderRadius: 16 }} />)}
        </div>
      ) : creators.length > 0 && (
        <>
          <div className="section-head">
            <h2><Users size={15} /> Creators</h2>
            <Link to="/messages" className="fs-11">Message a creator</Link>
          </div>
          <div className="creator-grid">
            {creators.map((creator) => (
              <div key={creator.id} className="creator-card">
                <Link to={`/u/${creator.username}`} aria-label={`${creator.displayName} profile`}>
                  <Avatar src={creator.avatarUrl} name={creator.displayName} color={creator.avatarColor} size="md" />
                </Link>
                <Link to={`/u/${creator.username}`} className="name">{creator.displayName}</Link>
                <span className="handle">@{creator.username}</span>
                <span className="stats">{formatNumber(creator.followers)} followers · Lv. {creator.level?.name || 'Rising'}</span>
                <p className="creator-bio">{creator.bio || 'Creating on Earnify.'}</p>
                <button
                  type="button"
                  className={cx('btn btn-sm btn-round btn-block', creator.isFollowing ? 'btn-ghost' : 'btn-primary')}
                  onClick={() => followCreator(creator)}
                  disabled={followBusy === creator.id}
                >
                  {creator.isFollowing ? 'Following' : <><Plus size={12} /> Follow</>}
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="section-head" style={{ marginTop: 18 }}>
        <h2>{heading}</h2>
        <span className="fs-11 muted">{posts.length} videos</span>
      </div>

      {loading ? (
        <div className="post-grid">
          {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} style={{ aspectRatio: '9 / 13', borderRadius: 14 }} />)}
        </div>
      ) : posts.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Search}
            title="Nothing matched that search"
            action={<button type="button" className="btn btn-ghost btn-sm" onClick={clearSearch}>Reset search</button>}
          >
            Try a different hashtag or browse one of the categories above.
          </EmptyState>
        </div>
      ) : (
        <div className="post-grid">
          {posts.map((post) => (
            <PostTile key={post.id} post={post} onOpen={setActivePost} />
          ))}
        </div>
      )}

      <NetworkAd placement="explore" className="explore-network-ad" />

      {trending.length > 0 && !q && !category && (
        <div className="explore-trending">
          <div className="section-head">
            <h2><Flame size={15} className="gold-text" /> Trending hashtags</h2>
          </div>
          <div className="trending-cloud">
            {trending.map((tag, index) => (
              <button
                key={tag.tag}
                type="button"
                className={cx('trending-chip', index < 3 && 'hot')}
                onClick={() => navigate(`/tag/${encodeURIComponent(tag.tag)}`)}
              >
                <span className="hash">#</span>{tag.tag}
                <span className="count">{formatNumber(tag.postCount)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <PostModal post={activePost} open={Boolean(activePost)} onClose={() => setActivePost(null)} onUpdate={updatePost} />
    </div>
  );
}
