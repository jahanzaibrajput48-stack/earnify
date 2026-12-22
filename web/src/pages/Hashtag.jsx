import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, Boxes, Flame, Hash, Link2, Search, Users,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { PostTile } from '../components/PostTile.jsx';
import { PostModal } from '../components/PostModal.jsx';
import { RichText } from '../components/RichText.jsx';
import { EmptyState, Skeleton } from '../components/ui.jsx';
import { cx, formatNumber, timeAgo } from '../lib/format.js';

const GENESIS_HASH = '0'.repeat(64);

export function Hashtag() {
  const { tag: rawTag } = useParams();
  const tag = decodeURIComponent(rawTag || '').replace(/^#/, '').toLowerCase();
  const navigate = useNavigate();
  const { toast } = useApp();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activePost, setActivePost] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setData(null);
    setActivePost(null);
    api.get(`/hashtags/${encodeURIComponent(tag)}/chain`)
      .then((result) => { if (!cancelled) setData(result); })
      .catch((error) => { if (!cancelled) { setData(null); toast(error.message, 'error'); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [tag, toast]);

  const updatePost = (next) => {
    setActivePost((current) => (current?.id === next.id ? next : current));
    setData((current) => (current ? {
      ...current,
      blocks: current.blocks.map((block) => (
        block.post?.id === next.id ? { ...block, post: next } : block
      )),
    } : current));
  };

  const goHashtag = (next) => navigate(`/tag/${encodeURIComponent(String(next).toLowerCase())}`);

  return (
    <div className="page hashtag-page">
      <div className="ht-hero">
        <div className="ht-hero-top">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate(-1)}>
            <ArrowLeft size={14} /> Back
          </button>
          <Link to="/explore" className="btn btn-ghost btn-sm"><Search size={13} /> Explore</Link>
        </div>
        <span className="eyebrow"><Boxes size={12} /> Hashtag chain</span>
        <h1 className="ht-title"><span>#</span>{tag}</h1>
        <p className="sub">
          Every post that uses #{tag} is linked into one chain — each new post appends a block
          that stores the previous block's hash, so the whole history stays connected.
        </p>
        {data && (
          <div className="ht-stats">
            <div className="ht-stat"><strong>{formatNumber(data.postCount)}</strong><span>Posts</span></div>
            <div className="ht-stat"><strong>{formatNumber(data.creators)}</strong><span>Creators</span></div>
            <div className="ht-stat"><strong>{formatNumber(data.chainLength)}</strong><span>Blocks</span></div>
            <div className="ht-stat ht-stat-hash" title={data.headHash}>
              <strong className="mono">{data.headHash.slice(0, 10)}…</strong>
              <span>Head hash</span>
            </div>
          </div>
        )}
      </div>

      {loading ? (
        <div className="ht-chain">
          {[0, 1, 2, 3].map((index) => <Skeleton key={index} style={{ height: 148, borderRadius: 18 }} />)}
        </div>
      ) : !data ? (
        <div className="card">
          <EmptyState
            icon={Hash}
            title={`No chain for #${tag} yet`}
            action={<Link to="/explore" className="btn btn-primary btn-sm">Find hashtags</Link>}
          >
            Be the first creator to use #{tag} — your post becomes block #1.
          </EmptyState>
        </div>
      ) : data.blocks.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Flame}
            title={`#${tag} has no blocks yet`}
            action={<Link to="/studio" className="btn btn-primary btn-sm">Create a post</Link>}
          >
            Use #{tag} in a caption to start its chain.
          </EmptyState>
        </div>
      ) : (
        <div className="ht-chain">
          <div className="section-head">
            <h2><Link2 size={15} /> Chain history</h2>
            <span className="fs-11 muted">
              {data.blocks.length < data.chainLength
                ? `Latest ${data.blocks.length} of ${formatNumber(data.chainLength)} blocks`
                : `${formatNumber(data.chainLength)} linked block${data.chainLength === 1 ? '' : 's'}`}
            </span>
          </div>
          {data.blocks.map((block, index) => {
            const isGenesis = block.prevHash === GENESIS_HASH;
            const post = block.post;
            return (
              <article
                key={`${block.seq}-${block.hash}`}
                className={cx('ht-block', index === 0 && 'is-head', !post && 'is-removed')}
              >
                <div className="ht-rail" aria-hidden="true">
                  <span className="ht-dot" />
                  {index < data.blocks.length - 1 && <span className="ht-line" />}
                </div>
                <div className="ht-block-body">
                  <header className="ht-block-meta">
                    <span className="ht-block-seq">Block #{block.seq}</span>
                    {index === 0 && <span className="badge badge-gold no-dot">HEAD</span>}
                    {post?.type === 'reel' && <span className="badge badge-muted no-dot">Reel</span>}
                    <span className="ht-block-time">{timeAgo(block.createdAt)}</span>
                  </header>
                  <div className="ht-hashrow mono">
                    <span title={block.hash}>hash {block.hash.slice(0, 14)}…</span>
                    <span className="ht-link">←</span>
                    <span title={block.prevHash} className="ht-prev">
                      prev {isGenesis ? 'genesis' : `${block.prevHash.slice(0, 14)}…`}
                    </span>
                  </div>
                  {post ? (
                    <div className="ht-block-post">
                      <div className="ht-block-tile">
                        <PostTile post={post} onOpen={setActivePost} />
                      </div>
                      <div className="ht-block-info">
                        <Link to={`/u/${post.author.username}`} className="ht-author">
                          <Avatar
                            src={post.author.avatarUrl}
                            name={post.author.displayName}
                            color={post.author.avatarColor}
                            size="sm"
                          />
                          <span>
                            <strong>{post.author.displayName}</strong>
                            <em>@{post.author.username}</em>
                          </span>
                        </Link>
                        {post.caption && (
                          <p className="ht-caption">
                            <RichText
                              text={post.caption}
                              onHashtag={goHashtag}
                              onMention={(name) => navigate(`/u/${name}`)}
                            />
                          </p>
                        )}
                        <span className="ht-sub">
                          {formatNumber(post.views)} views · {timeAgo(post.createdAt)}
                        </span>
                        <button type="button" className="btn btn-ghost btn-sm ht-open" onClick={() => setActivePost(post)}>
                          Open post
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="ht-removed-note">
                      <Users size={13} /> Post removed — the block stays so later links remain valid.
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <PostModal
        post={activePost}
        open={Boolean(activePost)}
        onClose={() => setActivePost(null)}
        onUpdate={updatePost}
      />
    </div>
  );
}
