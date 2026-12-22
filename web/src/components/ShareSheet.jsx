import { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, MessageCircle, Send } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { copyText } from '../lib/clipboard.js';
import { Avatar } from './Avatar.jsx';
import { Modal, Spinner } from './ui.jsx';

export function ShareSheet({ post, open, onClose, onShared }) {
  const { toast } = useApp();
  const navigate = useNavigate();
  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(null);
  const [sent, setSent] = useState(null);
  const [copied, setCopied] = useState(false);
  const counted = useRef(false);

  useEffect(() => {
    if (!open) {
      setSent(null);
      setCopied(false);
      counted.current = false;
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    api
      .get('/messages/conversations')
      .then((data) => !cancelled && setConversations((data.items || []).slice(0, 8)))
      .catch(() => !cancelled && setConversations([]))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [open]);

  const link = post ? `${window.location.origin}/p/${post.id}` : '';

  const track = () => {
    if (!counted.current) {
      counted.current = true;
      onShared?.(post);
    }
  };

  const copy = async () => {
    const ok = await copyText(link);
    if (ok) {
      setCopied(true);
      toast('Video link copied to clipboard');
      track();
      window.setTimeout(() => setCopied(false), 2200);
    } else {
      toast('Could not access the clipboard in this browser.', 'error');
    }
  };

  const external = async () => {
    track();
    if (navigator.share) {
      try {
        await navigator.share({
          title: post ? `${post.author.displayName} on Earnify` : 'Earnify video',
          text: post?.caption?.slice(0, 120) || 'Watch this on Earnify',
          url: link,
        });
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return;
      }
    }
    const ok = await copyText(link);
    toast(ok ? 'Link copied — paste it anywhere.' : 'Sharing is unavailable in this browser.', ok ? 'info' : 'error');
  };

  const sendTo = async (conversation) => {
    if (sending) return;
    setSending(conversation.user.username);
    try {
      await api.post('/messages', { toUsername: conversation.user.username, sharedPostId: post.id });
      track();
      setSent(conversation.user.username);
      toast(`Sent to @${conversation.user.username}`);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setSending(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Share this video"
      subtitle="Copy the link, drop it in a DM, or send it out."
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onClose?.();
              navigate(`/messages${sent ? `?with=${sent}` : ''}`);
            }}
          >
            <MessageCircle size={15} /> Open messages
          </button>
        </>
      }
    >
      <div className="share-sheet-grid">
        <button type="button" className="share-target" onClick={copy}>
          <span className="share-icon">{copied ? <Check size={18} /> : <Copy size={18} />}</span>
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <button type="button" className="share-target" onClick={external}>
          <span className="share-icon"><ExternalLink size={18} /></span>
          Share externally
        </button>
        <button type="button" className="share-target" onClick={() => navigate(`/messages?with=${post?.author.username}`)}>
          <span className="share-icon"><MessageCircle size={18} /></span>
          New message
        </button>
        <button
          type="button"
          className="share-target"
          onClick={() => {
            copy();
            navigate(`/explore?q=${post?.hashtags?.[0] || post?.author.username || ''}`);
          }}
        >
          <span className="share-icon"><Send size={18} /></span>
          More like this
        </button>
      </div>

      <div className="share-link-row">
        <input className="input" value={link} readOnly onFocus={(event) => event.target.select()} aria-label="Video link" />
        <button type="button" className="btn btn-ghost btn-icon" onClick={copy} aria-label="Copy link">
          {copied ? <Check size={15} /> : <Copy size={15} />}
        </button>
      </div>

      <div className="share-section-label">Send in a direct message</div>
      {loading ? (
        <div style={{ display: 'grid', placeItems: 'center', padding: 22 }}><Spinner /></div>
      ) : conversations.length === 0 ? (
        <p className="fs-11 muted" style={{ lineHeight: 1.6 }}>
          No recent conversations yet. Open Messages to find a creator and share this video.
        </p>
      ) : (
        <div className="share-sheet-grid">
          {conversations.map((conversation) => (
            <button
              key={conversation.user.id}
              type="button"
              className="share-target"
              onClick={() => sendTo(conversation)}
              disabled={Boolean(sending)}
            >
              <span style={{ position: 'relative' }}>
                <Avatar
                  src={conversation.user.avatarUrl}
                  name={conversation.user.displayName}
                  color={conversation.user.avatarColor}
                />
                {sending === conversation.user.username && (
                  <span style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,0.5)', borderRadius: '50%' }}>
                    <Spinner />
                  </span>
                )}
                {sent === conversation.user.username && (
                  <span style={{ position: 'absolute', right: -2, bottom: -2, width: 16, height: 16, borderRadius: '50%', background: 'var(--emerald)', display: 'grid', placeItems: 'center', color: '#fff', border: '2px solid var(--bg-elev)' }}>
                    <Check size={9} />
                  </span>
                )}
              </span>
              @{conversation.user.username}
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}
