import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle, Send, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from './Avatar.jsx';
import { EmptyState, Spinner } from './ui.jsx';
import { timeAgo, formatNumber } from '../lib/format.js';
import { useBackHandler } from '../lib/backNav.js';

function CommentNode({ comment, onReply, busy }) {
  return (
    <div className="comment">
      <Avatar src={comment.author.avatarUrl} name={comment.author.displayName} color={comment.author.avatarColor} size="sm" />
      <div className="comment-main">
        <div className="comment-head">
          <strong>{comment.author.displayName}</strong>
          <span className="handle">@{comment.author.username}</span>
          <span className="time">{timeAgo(comment.createdAt)}</span>
        </div>
        <p className="comment-text">{comment.body}</p>
        <div className="comment-actions">
          <button type="button" className="comment-action" onClick={() => onReply(comment)} disabled={busy}>
            Reply
          </button>
        </div>
        {comment.replies?.length > 0 && (
          <div className="comment-replies">
            {comment.replies.map((reply) => (
              <CommentNode key={reply.id} comment={reply} onReply={onReply} busy={busy} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function CommentsDrawer({ post, open, onClose, onCountChange }) {
  const { user, toast } = useApp();
  const [items, setItems] = useState([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const inputRef = useRef(null);
  const scrollRef = useRef(null);

  useEffect(() => {
    if (!open || !post?.id) return undefined;
    let cancelled = false;
    setLoading(true);
    api
      .get(`/posts/${post.id}/comments`)
      .then((data) => {
        if (cancelled) return;
        setItems(data.items || []);
        setCount(data.count || 0);
      })
      .catch((error) => !cancelled && toast(error.message, 'error'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [open, post?.id, toast]);

  useEffect(() => {
    if (!open) {
      setText('');
      setReplyTo(null);
      setItems([]);
    }
  }, [open]);

  const insertReply = (nodes, parentId, reply) => {
    return nodes.map((node) => {
      if (node.id === parentId) return { ...node, replies: [...(node.replies || []), reply] };
      if (node.replies?.length) return { ...node, replies: insertReply(node.replies, parentId, reply) };
      return node;
    });
  };

  const submit = async (event) => {
    event.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const data = await api.post(`/posts/${post.id}/comments`, { body, parentId: replyTo?.id || null });
      if (replyTo) setItems((current) => insertReply(current, replyTo.id, data.comment));
      else setItems((current) => [data.comment, ...current]);
      setCount(data.count);
      onCountChange?.(data.count);
      setText('');
      setReplyTo(null);
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
      });
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setSending(false);
    }
  };

  const replyLabel = useMemo(
    () => (replyTo ? `Replying to @${replyTo.author.username}` : null),
    [replyTo],
  );
  useBackHandler(() => onClose?.(), open);

  if (!open) return null;

  return createPortal(
    <>
      <div className="drawer-overlay" onClick={onClose} role="presentation" />
      <aside className="drawer" aria-label="Comments">
        <header className="drawer-head">
          <h3>
            <MessageCircle size={16} /> Comments <span className="count">{formatNumber(count)}</span>
          </h3>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close comments">
            <X size={17} />
          </button>
        </header>
        <div className="drawer-body" ref={scrollRef}>
          {loading ? (
            <div style={{ display: 'grid', placeItems: 'center', padding: 40 }}><Spinner /></div>
          ) : items.length === 0 ? (
            <EmptyState icon={MessageCircle} title="Start the conversation">
              No comments yet. Be the first to say something kind.
            </EmptyState>
          ) : (
            items.map((comment) => (
              <CommentNode key={comment.id} comment={comment} onReply={(target) => { setReplyTo(target); inputRef.current?.focus(); }} busy={sending} />
            ))
          )}
        </div>
        <form className="comment-form" onSubmit={submit}>
          {replyLabel && (
            <div className="row between fs-11" style={{ paddingLeft: 40 }}>
              <span className="muted">{replyLabel}</span>
              <button type="button" className="fs-11 rose-text" onClick={() => setReplyTo(null)}>Cancel</button>
            </div>
          )}
          <div className="comment-form-row">
            <Avatar src={user?.avatarUrl} name={user?.displayName} color={user?.avatarColor} size="sm" />
            <input
              ref={inputRef}
              className="input"
              value={text}
              maxLength={800}
              placeholder="Add a comment…"
              onChange={(event) => setText(event.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-icon btn-sm btn-round" disabled={!text.trim() || sending} aria-label="Send comment">
              {sending ? <Spinner /> : <Send size={14} />}
            </button>
          </div>
          <div className="comment-hint">Keep it respectful — Earnify enforces community safety.</div>
        </form>
      </aside>
    </>,
    document.body,
  );
}
