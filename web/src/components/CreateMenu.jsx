import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Clapperboard, Image as ImageIcon, Lock, Plus, Radio, X,
} from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { api } from '../lib/api.js';
import { useBackHandler } from '../lib/backNav.js';

const OPTIONS = [
  { type: 'reel', label: 'Reel', note: '9:16 video', icon: Clapperboard },
  { type: 'post', label: 'Photo', note: 'Share a photo', icon: ImageIcon },
  { type: 'live', label: 'Live', note: 'Go live', icon: Radio },
];

export function CreateMenu() {
  const [open, setOpen] = useState(false);
  const [quota, setQuota] = useState(null);
  useBackHandler(() => setOpen(false), open);
  const navigate = useNavigate();
  const { user, toast, platform, isAdmin } = useApp();
  const quotaSource = quota || platform || {};
  const liveMode = quotaSource.liveAccessMode || 'auto';
  const uploadMode = quotaSource.uploadAccessMode || 'auto';
  const staffBypass = Boolean(isAdmin || (user?.role && user.role !== 'USER'));
  const canGoLive = staffBypass || (liveMode !== 'stop' && Boolean(user?.monetizationVerified));
  const uploadLocked = uploadMode === 'stop'
    || (uploadMode === 'auto' && Number(quotaSource.uploadsToday || 0) >= Number(quotaSource.dailyUploadLimit || 2));

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    api.get('/platform')
      .then((data) => {
        const p = data.platform || {};
        if (!cancelled) {
          setQuota({
            uploadsToday: Number(p.uploadsToday || 0),
            dailyUploadLimit: Number(p.dailyUploadLimit || 2),
            uploadAccessMode: p.uploadAccessMode || 'auto',
            liveAccessMode: p.liveAccessMode || 'auto',
          });
        }
      })
      .catch(() => {});
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const start = (type) => {
    if (type === 'live' && !canGoLive) {
      toast(
        liveMode === 'stop'
          ? 'Live is paused by the admin right now.'
          : 'Go Live is only available for verified (monetized) creators.',
        'error',
      );
      return;
    }
    if (type !== 'live' && uploadLocked) {
      const liveNote = canGoLive ? ' Live is still available.' : '';
      toast(
        uploadMode === 'stop'
          ? `Uploads are paused by the admin right now.${liveNote}`
          : `Today’s uploads are finished.${liveNote}`,
        'error',
      );
      return;
    }
    setOpen(false);
    if (type === 'live') {
      navigate('/go-live');
      return;
    }
    navigate(`/studio?type=${type}`);
  };

  return (
    <>
      <button
        type="button"
        className={`create-fab ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-label="Create a post"
        aria-expanded={open}
        title="Create"
      >
        <Plus size={19} strokeWidth={2.6} />
      </button>

      {open && createPortal(
        <>
          <button type="button" className="account-switch-backdrop" aria-label="Close create menu" onClick={() => setOpen(false)} />
          <div className="create-sheet" role="dialog" aria-label="Create">
            <div className="create-sheet-head">
              <div>
                <strong>Create</strong>
                <span>Post, photo, reel or go live</span>
              </div>
              <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            <div className="create-options">
              {OPTIONS.map(({ type, label, note, icon: Icon }) => {
                const locked = (type === 'live' && !canGoLive) || (type !== 'live' && uploadLocked);
                const disabled = type !== 'live' && uploadLocked;
                const lockedNote = type === 'live'
                  ? (liveMode === 'stop' ? 'Live paused' : 'Monetized only')
                  : (uploadMode === 'stop' ? 'Uploads paused' : 'Daily limit reached');
                return (
                  <button
                    key={type}
                    type="button"
                    className="create-option"
                    disabled={disabled}
                    style={disabled ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
                    onClick={() => start(type)}
                  >
                    <span className="create-option-icon"><Icon size={18} /></span>
                    <strong>{label}</strong>
                    <span className="create-option-note">
                      {locked ? <><Lock size={9} /> {lockedNote}</> : note}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}
