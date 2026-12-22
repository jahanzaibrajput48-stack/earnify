import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, BadgeCheck, Eye, Flame, MessageCircle, Pencil, Share2, Sparkles } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { EditPostModal } from '../components/EditPostModal.jsx';
import { HomeCard } from '../components/HomeCard.jsx';
import { NetworkAd } from '../components/NetworkAd.jsx';
import { VideoCard } from '../components/VideoCard.jsx';
import { EmptyState, Loading } from '../components/ui.jsx';
import { copyText } from '../lib/clipboard.js';
import { formatDateTime, formatNumber, timeAgo } from '../lib/format.js';

export function PostPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, toast } = useApp();
  const [post, setPost] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editOpen, setEditOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api.get(`/posts/${id}`)
      .then((data) => !cancelled && setPost(data.post))
      .catch((err) => !cancelled && setError(err.message))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [id]);

  const share = async () => {
    const ok = await copyText(window.location.href);
    toast(ok ? 'Video link copied to clipboard.' : 'Clipboard unavailable in this browser.', ok ? 'info' : 'error');
  };

  if (loading) return <Loading label="Loading post…" />;

  if (error || !post) {
    return (
      <div className="page">
        <div className="card">
          <EmptyState
            icon={Eye}
            title="Video unavailable"
            action={<button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/')}>Back to feed</button>}
          >
            {error || 'This video may have been removed or is not visible on your account.'}
          </EmptyState>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="post-page-top">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate(-1)}><ArrowLeft size={14} /> Back</button>
        <span className="fs-10 muted">/p/{post.id.slice(0, 8)} · {timeAgo(post.createdAt)}</span>
      </div>

      <div className="home-layout" style={{ justifyContent: 'start' }}>
        <section className="home-main">
          {post.type === 'post'
            ? <HomeCard post={post} onUpdate={setPost} />
            : <VideoCard post={post} onUpdate={setPost} />}
        </section>

        <aside className="home-aside">
          <div className="card card-pad">
            <div className="row gap-10" style={{ alignItems: 'flex-start' }}>
              <Link to={`/u/${post.author.username}`}>
                <Avatar src={post.author.avatarUrl} name={post.author.displayName} color={post.author.avatarColor} size="lg" ring />
              </Link>
              <div style={{ flex: 1, minWidth: 0 }}>
                <Link to={`/u/${post.author.username}`} className="row gap-4" style={{ fontSize: 13, fontWeight: 700, alignItems: 'center' }}>
                  {post.author.displayName}
                  {post.author.monetizationVerified && <BadgeCheck size={13} className="verified-tick" />}
                </Link>
                <span className="fs-10 muted" style={{ display: 'block' }}>@{post.author.username}</span>
                <span className="badge badge-gold no-dot" style={{ marginTop: 6 }}><Sparkles size={10} /> {post.author.levelName || 'Rising'}</span>
              </div>
            </div>
            <Link to={`/u/${post.author.username}`} className="btn btn-ghost btn-sm btn-block" style={{ marginTop: 12 }}>View creator profile</Link>
          </div>

          <div className="card card-pad">
            <h3 className="fs-13">Post details</h3>
            <div className="post-detail-stats">
              <div><Eye size={13} /><span>Views</span><strong>{formatNumber(post.views)}</strong></div>
              <div><Flame size={13} /><span>Likes</span><strong>{post.hideLikes ? 'Hidden' : formatNumber(post.stats.likes)}</strong></div>
              <div><MessageCircle size={13} /><span>Comments</span><strong>{post.hideComments ? 'Hidden' : formatNumber(post.stats.comments)}</strong></div>
              <div><Share2 size={13} /><span>Shares</span><strong>{post.hideShares ? 'Hidden' : formatNumber(post.shares)}</strong></div>
            </div>
            <div className="row between fs-10 muted" style={{ marginTop: 12 }}>
              <span>Format</span><strong className="fs-10" style={{ color: 'var(--text-soft)' }}>{post.type.toUpperCase()}{post.isAdult ? ' · 18+' : ''}</strong>
            </div>
            {post.category && (
              <div className="row between fs-10 muted" style={{ marginTop: 6 }}>
                <span>Category</span><strong className="fs-10" style={{ color: 'var(--text-soft)' }}>{post.category}</strong>
              </div>
            )}
            <div className="row between fs-10 muted" style={{ marginTop: 6 }}>
              <span>Published</span><strong className="fs-10" style={{ color: 'var(--text-soft)' }}>{formatDateTime(post.createdAt)}</strong>
            </div>
            <div className="row between fs-10 muted" style={{ marginTop: 6 }}>
              <span>Duration</span><strong className="fs-10" style={{ color: 'var(--text-soft)' }}>{post.durationSeconds || 0}s</strong>
            </div>
            {user?.id === post.author.id && (
              <button type="button" className="btn btn-ghost btn-sm btn-block" style={{ marginTop: 10 }} onClick={() => setEditOpen(true)}>
                <Pencil size={13} /> Edit or delete post
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm btn-block" style={{ marginTop: 8 }} onClick={share}><Share2 size={13} /> Copy link</button>
          </div>

          {post.hashtags?.length > 0 && (
            <div className="card card-pad">
              <h3 className="fs-13">Tags</h3>
              <div className="row wrap gap-5" style={{ marginTop: 9 }}>
                {post.hashtags.map((tag) => (
                  <Link key={tag} to={`/tag/${encodeURIComponent(tag)}`} className="hashtag-pill" style={{ padding: '5px 9px', fontSize: 10 }}>#{tag}</Link>
                ))}
              </div>
            </div>
          )}

          <NetworkAd placement="post" />

          <div className="card card-pad fs-10 muted" style={{ lineHeight: 1.7 }}>
            <strong className="fs-11" style={{ color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={12} /> Earn while you scroll
            </strong>
            <p style={{ marginTop: 5 }}>
              Watch rewarded drops in the feed and turn your attention into EFY. Every ad shows its exact gross, fee, and net reward before you claim.
            </p>
            <Link to="/reels" className="btn btn-gold btn-sm btn-block" style={{ marginTop: 10 }}>Open Reels &amp; Earn</Link>
          </div>
        </aside>
      </div>

      <EditPostModal
        post={post}
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={setPost}
        onDeleted={() => navigate('/profile')}
      />
    </div>
  );
}
