import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Sparkles, Upload, Video as VideoIcon } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { Modal, Spinner } from './ui.jsx';

const MAX_STORY_BYTES = 60 * 1024 * 1024;
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|avif|heic|heif)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|3gp)$/i;

function mediaKindOf(file) {
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('image/')) return 'image';
  if (VIDEO_EXT.test(file.name || '')) return 'video';
  if (IMAGE_EXT.test(file.name || '')) return 'image';
  return null;
}

export function StoryComposer({ open, onClose, onPosted }) {
  const { toast } = useApp();
  const [file, setFile] = useState(null);
  const [kind, setKind] = useState('image');
  const [preview, setPreview] = useState(null);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setKind('image');
    setPreview(null);
    setCaption('');
    setBusy(false);
  }, [open]);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const choose = (next) => {
    if (!next) return;
    const mediaKind = mediaKindOf(next);
    if (!mediaKind) {
      toast('Choose a photo or video for your story.', 'error');
      return;
    }
    if (next.size > MAX_STORY_BYTES) {
      toast('Story file must be under 60 MB.', 'error');
      return;
    }
    setKind(mediaKind);
    setFile(next);
    setPreview(URL.createObjectURL(next));
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!file) {
      toast('Add a photo or video for your story.', 'error');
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

  const isVideo = kind === 'video';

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
            {isVideo ? (
              <video src={preview} controls playsInline preload="metadata" />
            ) : (
              <img src={preview} alt="Story preview" />
            )}
            <button type="button" className="btn btn-ghost btn-sm story-composer-change" onClick={() => inputRef.current?.click()}>
              {isVideo ? <VideoIcon size={13} /> : <ImageIcon size={13} />} {isVideo ? 'Change video' : 'Change photo'}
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
            <strong>Choose a photo or video for your story</strong>
            <span>JPG, PNG, WebP or MP4, WebM, MOV · up to 60 MB · shown for 24 hours to your followers.</span>
          </div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/*,video/*"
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
