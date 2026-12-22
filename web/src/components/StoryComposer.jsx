import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Sparkles, Upload } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Modal, Spinner } from './ui.jsx';

export function StoryComposer({ open, onClose, onPosted }) {
  const { toast } = useApp();
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setCaption('');
    setBusy(false);
  }, [open]);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const choose = (next) => {
    if (!next) return;
    if (!next.type.startsWith('image/')) {
      toast('Choose a photo for your story.', 'error');
      return;
    }
    if (preview) URL.revokeObjectURL(preview);
    setFile(next);
    setPreview(URL.createObjectURL(next));
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!file) {
      toast('Add a photo for your story.', 'error');
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('image', file);
      form.append('caption', caption.trim());
      await api.upload('/stories', form);
      toast('Story shared · visible to your followers for 24 hours', 'success');
      onPosted?.();
      onClose?.();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add to your story"
      subtitle="Your story appears at the top of Home for your followers and disappears after 24 hours."
      footer={(
        <>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button>
          <button type="submit" form="story-composer-form" className="btn btn-primary btn-sm" disabled={busy || !file}>
            {busy ? <Spinner /> : <><Sparkles size={13} /> Share story</>}
          </button>
        </>
      )}
    >
      <form id="story-composer-form" className="col gap-12" onSubmit={submit}>
        {preview ? (
          <div className="story-composer-preview">
            <img src={preview} alt="Story preview" />
            <button type="button" className="btn btn-ghost btn-sm story-composer-change" onClick={() => inputRef.current?.click()}>
              <ImageIcon size={13} /> Change photo
            </button>
          </div>
        ) : (
          <div
            className="upload-zone"
            role="button"
            tabIndex={0}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click(); }}
          >
            <span className="up-icon"><Upload size={20} /></span>
            <strong>Choose a photo for your story</strong>
            <span>JPG, PNG or WebP · shown for 24 hours to your followers.</span>
          </div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(event) => {
            choose(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        <div className="field">
          <label htmlFor="story-caption">Caption <span className="hint">optional · {caption.length}/120</span></label>
          <input
            id="story-caption"
            className="input"
            value={caption}
            maxLength={120}
            onChange={(event) => setCaption(event.target.value)}
            placeholder="Say something about this moment…"
          />
        </div>
      </form>
    </Modal>
  );
}
