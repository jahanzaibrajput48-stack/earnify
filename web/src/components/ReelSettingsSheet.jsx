import { createPortal } from 'react-dom';
import { Download, Gauge, Volume2, X } from 'lucide-react';
import { cx } from '../lib/format.js';
import { useBackHandler } from '../lib/backNav.js';

const SPEEDS = [0.5, 1, 1.5, 2];

export function ReelSettingsSheet({
  post, open, onClose, speed, onSpeed, volume, onVolume, muted, downloading, progress, onDownload,
}) {
  useBackHandler(() => onClose?.(), open);
  if (!open) return null;
  return createPortal(
    <>
      <button type="button" className="account-switch-backdrop" aria-label="Close reel settings" onClick={onClose} />
      <div className="account-switch-sheet reel-settings-sheet" role="dialog" aria-modal="true" aria-label="Reel settings">
        <span className="sheet-grip" />
        <header className="reel-settings-head">
          <div>
            <strong>Reel settings</strong>
            <span>@{post.author.username} · {post.author.displayName}</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>

        <div className="reel-settings-scroll">
          <section className="reel-settings-block">
            <span className="reel-settings-label">Caption</span>
            <p className="reel-settings-caption-text">{post.caption?.trim() || 'No caption on this reel.'}</p>
          </section>

          <section className="reel-settings-block">
            <span className="reel-settings-label"><Gauge size={11} /> Playback speed</span>
            <div className="reel-speed-row" role="group" aria-label="Playback speed">
              {SPEEDS.map((value) => (
                <button
                  type="button"
                  key={value}
                  className={cx('reel-speed', speed === value && 'active')}
                  onClick={() => onSpeed(value)}
                  aria-pressed={speed === value}
                >
                  {value}x
                </button>
              ))}
            </div>
          </section>

          <section className="reel-settings-block">
            <span className="reel-settings-label"><Volume2 size={11} /> Volume</span>
            <div className="reel-volume-row">
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={Math.round((muted ? 0 : volume) * 100)}
                onChange={(event) => onVolume(Number(event.target.value) / 100)}
                aria-label="Reel volume"
              />
              <span className="reel-volume-val">{muted ? 'Muted' : `${Math.round(volume * 100)}%`}</span>
            </div>
          </section>
        </div>

        <button type="button" className="reel-download-btn" onClick={onDownload} disabled={downloading}>
          <span className="reel-download-icon"><Download size={17} /></span>
          <span className="txt">
            <strong>{downloading ? `Preparing download… ${progress}%` : 'Download video'}</strong>
            <em>Watermark: Earnify logo + @{post.author.username}</em>
          </span>
          {downloading && <span className="reel-download-progress" style={{ width: `${progress}%` }} />}
        </button>
      </div>
    </>,
    document.body,
  );
}
