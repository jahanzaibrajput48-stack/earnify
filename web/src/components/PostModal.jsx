import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BadgeCheck, Bookmark, Download, Heart, MessageCircle, Pencil, Repeat2, Send } from 'lucide-react';
import { Avatar } from './Avatar.jsx';
import { RichText } from './RichText.jsx';
import { Modal } from './ui.jsx';
import { CommentsDrawer } from './CommentsDrawer.jsx';
import { EditPostModal } from './EditPostModal.jsx';
import { RepostersModal } from './RepostersModal.jsx';
import { ShareSheet } from './ShareSheet.jsx';
import { useApp } from '../context/AppContext.jsx';
import { usePostActions } from '../hooks/usePostActions.js';
import { cx, formatNumber, timeAgo } from '../lib/format.js';
import { downloadWatermarkedReel } from '../lib/downloadReel.js';

export function PostModal({ post, open, onClose, onUpdate, onDeleted }) {
  const { user, toast } = useApp();
  const navigate = useNavigate();
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [repostersOpen, setRepostersOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const repostHoldTimer = useRef(null);
  const repostLongPressed = useRef(false);
  const { busy, toggle, registerShare, setCommentCount } = usePostActions(post, onUpdate);
  const [paused, setPaused] = useState(true);

  useEffect(() => {
    setPaused(true);
  }, [post?.id]);

  useEffect(() => () => clearTimeout(repostHoldTimer.current), []);

  if (!post) return null;
  const isOwn = user?.id === post.author.id;
  const isImagePost = post.type === 'post' && (post.mediaKind || 'image') === 'image';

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
    } catch (error) {
      toast(error.message || 'Download failed.', 'error');
    } finally {
      setDownloading(false);
      setDownloadProgress(0);
    }
  };

  const startRepostHold = () => {
    repostLongPressed.current = false;
    clearTimeout(repostHoldTimer.current);
    repostHoldTimer.current = setTimeout(() => {
      repostLongPressed.current = true;
      setRepostersOpen(true);
    }, 550);
  };

  const handleRepostClick = () => {
    if (repostLongPressed.current) {
      repostLongPressed.current = false;
      return;
    }
    toggle('repost');
  };

  return (
    <>
      <Modal open={open} onClose={onClose} title={post.caption ? 'Video' : 'Earnify video'} size="lg" footer={
        <>
          <span className="fs-10 muted" style={{ marginRight: 'auto' }}>{formatNumber(post.views)} views · {timeAgo(post.createdAt)}</span>
          {isOwn && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditOpen(true)}>
              <Pencil size={13} /> Edit / delete
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
          <Link className="btn btn-primary" to={`/p/${post.id}`}>Full page</Link>
        </>
      }>
        <div className="post-modal-creator">
          <Avatar src={post.author.avatarUrl} name={post.author.displayName} color={post.author.avatarColor} ring />
          <div className="meta">
            <strong>
              {post.author.displayName}
              {post.author.monetizationVerified && <BadgeCheck size={13} className="verified-tick" />}
            </strong>
            <span>@{post.author.username} · {timeAgo(post.createdAt)}</span>
          </div>
          {!isOwn && <Link to={`/u/${post.author.username}`} className="btn btn-ghost btn-sm btn-round">View profile</Link>}
        </div>

        <div className="post-modal-video">
          {isImagePost ? (
            Array.isArray(post.images) && post.images.length > 1 ? (
              <div className="post-modal-gallery">
                {post.images.map((src, index) => <img key={`${src}-${index}`} src={src} alt={`Photo ${index + 1}`} />)}
              </div>
            ) : (
              <img src={post.videoUrl} alt={post.caption || 'Post image'} />
            )
          ) : post.videoUrl ? (
            <video
              src={post.videoUrl}
              poster={post.thumbnailUrl || undefined}
              controls
              controlsList="nodownload noplaybackrate noremoteplayback"
              disablePictureInPicture
              loop
              playsInline
              onContextMenu={(event) => event.preventDefault()}
              onPlay={() => setPaused(false)}
              onPause={() => setPaused(true)}
            />
          ) : null}
        </div>

        {post.caption && (
          <div className="fs-12 soft mt-12" style={{ lineHeight: 1.6 }}>
            <RichText
              text={post.caption}
              onHashtag={(tag) => { onClose?.(); navigate(`/tag/${encodeURIComponent(tag)}`); }}
              onMention={(name) => { onClose?.(); navigate(`/u/${name}`); }}
            />
          </div>
        )}

        <div className="post-stats-row">
          <span><Heart size={13} /> {post.hideLikes ? 'Hidden' : `${formatNumber(post.stats.likes)} likes`}</span>
          <span><MessageCircle size={13} /> {post.hideComments ? 'Hidden' : `${formatNumber(post.stats.comments)} comments`}</span>
          <span><Repeat2 size={13} /> {formatNumber(post.stats.reposts)} reposts</span>
          <span><Bookmark size={13} /> {formatNumber(post.stats.saves)} saves</span>
          <span><Send size={13} /> {post.hideShares ? 'Hidden' : `${formatNumber(post.shares)} shares`}</span>
        </div>

        <div className="row wrap gap-6">
          <button type="button" className={cx('btn btn-sm', post.viewer.liked ? 'btn-danger' : 'btn-ghost')} onClick={() => toggle('like')} disabled={busy === 'like'}>
            <Heart size={14} fill={post.viewer.liked ? 'currentColor' : 'none'} /> Like
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setCommentsOpen(true)}>
            <MessageCircle size={14} /> Comment
          </button>
          <button
            type="button"
            className={cx('btn btn-sm', post.viewer.reposted ? 'btn-success' : 'btn-ghost')}
            onClick={handleRepostClick}
            onPointerDown={startRepostHold}
            onPointerUp={() => clearTimeout(repostHoldTimer.current)}
            onPointerLeave={() => clearTimeout(repostHoldTimer.current)}
            onPointerCancel={() => clearTimeout(repostHoldTimer.current)}
            onContextMenu={(event) => { event.preventDefault(); setRepostersOpen(true); }}
            disabled={busy === 'repost'}
            title="Tap to repost · hold to see who reposted"
          >
            <Repeat2 size={14} /> Repost
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShareOpen(true)}>
            <Send size={14} /> Share
          </button>
          {!isImagePost && post.videoUrl && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={handleDownload} disabled={downloading}>
              <Download size={14} /> {downloading ? `Downloading… ${downloadProgress}%` : 'Download'}
            </button>
          )}
          <button type="button" className={cx('btn btn-sm', post.viewer.saved ? 'btn-gold' : 'btn-ghost')} onClick={() => toggle('save')} disabled={busy === 'save'}>
            <Bookmark size={14} fill={post.viewer.saved ? 'currentColor' : 'none'} /> Save
          </button>
        </div>
        <span className="sr-only">{paused ? 'Video paused' : 'Video playing'}</span>
      </Modal>

      <CommentsDrawer post={post} open={commentsOpen} onClose={() => setCommentsOpen(false)} onCountChange={setCommentCount} />
      <ShareSheet post={post} open={shareOpen} onClose={() => setShareOpen(false)} onShared={registerShare} />
      <RepostersModal post={post} open={repostersOpen} onClose={() => setRepostersOpen(false)} />
      <EditPostModal
        post={post}
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={(updated) => onUpdate?.(updated)}
        onDeleted={(removed) => { onDeleted?.(removed); onClose?.(); }}
      />
    </>
  );
}
