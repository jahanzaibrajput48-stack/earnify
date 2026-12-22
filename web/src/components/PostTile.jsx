import { useEffect, useState } from 'react';
import { Heart, MessageCircle, Play, Radio } from 'lucide-react';
import { api } from '../lib/api.js';
import { captureThumbnail } from '../lib/captureThumbnail.js';
import { gradientFor, formatNumber } from '../lib/format.js';

const TYPE_LABEL = { reel: 'Reel', post: 'Post', live: 'Live' };

export function PostTile({ post, onOpen, persistThumbnail = false, viewsOnly = false }) {
  const isImage = post.type === 'post' && (post.mediaKind || 'image') === 'image';
  const [captured, setCaptured] = useState(null);

  useEffect(() => {
    if (post.type !== 'reel' || post.thumbnailUrl || !post.videoUrl) return undefined;
    let cancelled = false;
    let objectUrl = null;
    const source = post.videoUrl.startsWith('/uploads/') ? post.videoUrl : `/api/posts/${post.id}/media`;
    captureThumbnail(source).then((blob) => {
      if (cancelled || !blob) return;
      objectUrl = URL.createObjectURL(blob);
      setCaptured(objectUrl);
      if (persistThumbnail) {
        const form = new FormData();
        form.append('image', new File([blob], 'thumbnail.jpg', { type: 'image/jpeg' }));
        api.upload(`/posts/${post.id}/thumbnail`, form).catch(() => {});
      }
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [post.id, post.type, post.videoUrl, post.thumbnailUrl, persistThumbnail]);

  const mediaUrl = isImage ? post.videoUrl : (post.thumbnailUrl || captured);

  return (
    <button type="button" className="post-tile" onClick={() => onOpen?.(post)} aria-label={`Open ${TYPE_LABEL[post.type] || 'video'} by ${post.author.displayName}`}>
      {mediaUrl ? (
        <img className="post-tile-media" src={mediaUrl} alt="" loading="lazy" />
      ) : (
        <span className="post-tile-media post-tile-gradient" style={{ background: gradientFor(post.id) }} />
      )}
      <span className="post-tile-top">
        {post.live ? (
          <span className="badge badge-rose no-dot"><Radio size={9} /> Live</span>
        ) : (
          <span className="badge badge-muted no-dot">{TYPE_LABEL[post.type] || 'Reel'}</span>
        )}
        {post.isAdult && <span className="badge badge-red no-dot">18+</span>}
      </span>
      {!isImage && <span className="post-tile-play"><Play size={17} fill="currentColor" /></span>}
      <span className="post-tile-bottom">
        <span className="cap">{post.caption || 'Untitled Earnify video'}</span>
        {post.type === 'reel' || viewsOnly ? (
          <span className="post-tile-stats">
            <span>{formatNumber(post.views)} views</span>
          </span>
        ) : (
          <span className="post-tile-stats">
            {!post.hideLikes && <span><Heart size={11} /> {formatNumber(post.stats.likes)}</span>}
            {!post.hideComments && <span><MessageCircle size={11} /> {formatNumber(post.stats.comments)}</span>}
            <span>{formatNumber(post.views)} views</span>
          </span>
        )}
      </span>
    </button>
  );
}
