import { useEffect, useState } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { Modal, Spinner } from './ui.jsx';
import { HashtagTextarea } from './HashtagTextarea.jsx';
import { useApp } from '../context/AppContext.jsx';
import { api } from '../lib/api.js';

export function EditPostModal({ post, open, onClose, onSaved, onDeleted }) {
  const { toast } = useApp();
  const [caption, setCaption] = useState('');
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open || !post) return;
    setCaption(post.caption || '');
    setTags((post.tags || []).join(', '));
    setConfirmDelete(false);
  }, [open, post]);

  if (!post) return null;

  const save = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!caption.trim()) {
      toast('Caption cannot be empty.', 'error');
      return;
    }
    setBusy(true);
    try {
      const tagList = tags.split(',').map((tag) => tag.trim().replace(/^#/, '')).filter(Boolean).slice(0, 12);
      const data = await api.patch(`/posts/${post.id}`, {
        caption: caption.trim(),
        tags: tagList,
      });
      toast('Post updated.');
      onSaved?.(data.post);
      onClose();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      await api.delete(`/posts/${post.id}`);
      toast('Post deleted.', 'info');
      onDeleted?.(post);
      onClose();
    } catch (error) {
      toast(error.message, 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title="Edit post"
      subtitle="Update the caption or tags. Media cannot be replaced after publishing."
      footer={(
        <>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="edit-post-form" className="btn btn-primary btn-sm" disabled={busy}>
            {busy ? <Spinner /> : <><Check size={13} /> Save changes</>}
          </button>
        </>
      )}
    >
      <form id="edit-post-form" className="profile-edit-form" onSubmit={save}>
        <div className="field">
          <label>Caption <span className="hint">{caption.length}/2200</span></label>
          <HashtagTextarea
            className="input"
            rows={4}
            maxLength={2200}
            value={caption}
            onValueChange={setCaption}
            style={{ resize: 'vertical' }}
          />
          <p className="field-note">Hashtags in the caption are re-indexed for Explore automatically.</p>
        </div>
        <div className="field">
          <label>Extra tags <span className="hint">comma separated</span></label>
          <input
            className="input"
            value={tags}
            maxLength={240}
            onChange={(event) => setTags(event.target.value)}
            placeholder="behindthescenes, workflow"
          />
        </div>
        <div className="edit-post-danger">
          <div>
            <strong><Trash2 size={13} /> Delete this post</strong>
            <span>{confirmDelete ? 'Tap delete again to confirm. This removes it from feeds, profiles and saved lists.' : 'Permanently remove this upload from Earnify.'}</span>
          </div>
          <button
            type="button"
            className={confirmDelete ? 'btn btn-danger btn-sm' : 'btn btn-ghost btn-sm'}
            onClick={remove}
            disabled={busy}
          >
            {busy ? <Spinner /> : confirmDelete ? 'Yes, delete' : 'Delete'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
