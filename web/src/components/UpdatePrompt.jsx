import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ShieldCheck } from 'lucide-react';
import {
  addUpdaterProgressListener,
  getNativeAppInfo,
  isNativeApp,
  nativeDownloadAndInstall,
  openUnknownSourcesSettings,
} from '../lib/nativeApp.js';

// App-store style updates: web clients reload on a new release; native APK builds
// download the signed APK and hand it to the Android installer.
export function UpdatePrompt() {
  const baseline = useRef(null);
  const [nextVersion, setNextVersion] = useState('');
  const [busy, setBusy] = useState(false);

  const [latest, setLatest] = useState(null);
  const [installed, setInstalled] = useState({ version: '', build: '' });
  const [nativeShow, setNativeShow] = useState(false);
  const [phase, setPhase] = useState('idle');
  const [percent, setPercent] = useState(0);
  const [message, setMessage] = useState('');
  const [errorText, setErrorText] = useState('');

  useEffect(() => {
    if (isNativeApp()) return undefined;
    let disposed = false;
    const check = async () => {
      try {
        const res = await fetch(`/version.json?ts=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const { version } = await res.json();
        if (!version || disposed) return;
        if (!baseline.current) baseline.current = version;
        else if (version !== baseline.current) setNextVersion(version);
      } catch {
        // server unreachable; the watchdog handles reloads after restarts
      }
    };
    check();
    const timer = window.setInterval(check, 30000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!isNativeApp()) return undefined;
    let disposed = false;
    const check = async () => {
      try {
        const [info, res] = await Promise.all([
          getNativeAppInfo(),
          fetch(`/api/app/version?ts=${Date.now()}`, { cache: 'no-store' }),
        ]);
        if (!res.ok || disposed) return;
        const data = await res.json();
        if (!data || disposed) return;
        setInstalled(info);
        const code = Number(data.latestVersionCode || 0);
        const currentCode = Number(info.build || 0);
        if (Number.isFinite(code) && code > 0 && code > currentCode) {
          setLatest(data);
          let dismissed = false;
          try {
            dismissed = sessionStorage.getItem(`earnify-update-dismissed-${code}`) === '1';
          } catch {
            dismissed = false;
          }
          if (!dismissed || data.mandatory) setNativeShow(true);
        } else {
          setNativeShow(false);
        }
      } catch {
        /* offline or server restarting */
      }
    };
    check();
    const timer = window.setInterval(check, 60000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!isNativeApp()) return undefined;
    let disposed = false;
    let sub = null;
    addUpdaterProgressListener((data) => {
      const value = Number(data?.percent);
      if (Number.isFinite(value)) setPercent(Math.max(0, Math.min(100, Math.round(value))));
    }).then((listener) => {
      if (disposed) listener?.remove?.();
      else sub = listener;
    });
    return () => {
      disposed = true;
      try {
        sub?.remove?.();
      } catch {
        /* ignore */
      }
    };
  }, []);

  const dismissNative = useCallback(() => {
    if (!latest) return;
    try {
      sessionStorage.setItem(`earnify-update-dismissed-${latest.latestVersionCode}`, '1');
    } catch {
      /* ignore */
    }
    setNativeShow(false);
  }, [latest]);

  const startNativeUpdate = useCallback(async () => {
    if (!latest || phase === 'downloading' || phase === 'installing') return;
    setPhase('downloading');
    setPercent(0);
    setMessage('');
    setErrorText('');
    try {
      const absoluteUrl = new URL(latest.apkUrl || '/downloads/Earnify.apk', window.location.origin).href;
      const result = await nativeDownloadAndInstall({
        url: absoluteUrl,
        sha256: latest.sha256 || '',
        fileName: 'Earnify.apk',
      });
      if (result?.status === 'permission_required') {
        setPhase('permission');
        setMessage('Settings me "Install unknown apps" allow karke wapas aayein, phir Download & Install dabayein.');
      } else if (result?.status === 'started') {
        setPhase('installing');
        setMessage('Installer khul raha hai — Install dabayein aur update complete karein.');
      } else {
        setPhase('idle');
      }
    } catch (error) {
      setPhase('error');
      setErrorText(error?.message || 'Download fail ho gaya. Internet check karke dobara try karein.');
    }
  }, [latest, phase]);

  const openSettings = useCallback(async () => {
    try {
      await openUnknownSourcesSettings();
    } catch {
      setErrorText('Settings khul nahi sake. Phone settings me "Install unknown apps" se Earnify ko allow karein.');
    }
  }, []);

  if (isNativeApp()) {
    if (!nativeShow || !latest) return null;
    const versionLabel = latest.latestVersionName || `v${latest.latestVersionCode}`;
    const downloading = phase === 'downloading';
    const installing = phase === 'installing';
    return (
      <div className="native-update-overlay" role="dialog" aria-modal="true" aria-labelledby="native-update-title">
        <div className="native-update-card">
          <div className="native-update-icon" aria-hidden="true">
            <ArrowDownToLine size={22} />
          </div>
          <h2 id="native-update-title">Naya app update available</h2>
          <p className="native-update-version">
            {versionLabel} aa gaya hai{installed.version ? ` (aapke paas v${installed.version} hai)` : ''}. Naya version download karke install karein.
          </p>
          {latest.notes ? <p className="native-update-notes">{latest.notes}</p> : null}
          <p className="native-update-safe">
            <ShieldCheck size={14} /> Official Earnify APK — signature verified
          </p>
          {downloading ? (
            <div className="native-update-progress" aria-label="Download progress">
              <div className="native-update-progress-bar">
                <span style={{ width: `${percent}%` }} />
              </div>
              <span className="native-update-progress-text">{percent}% download ho gaya…</span>
            </div>
          ) : null}
          {message ? <p className="native-update-msg">{message}</p> : null}
          {errorText ? <p className="native-update-msg is-error">{errorText}</p> : null}
          <div className="native-update-actions">
            {phase === 'permission' ? (
              <button type="button" className="btn btn-outline" onClick={openSettings}>
                Settings kholo
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-primary"
              onClick={startNativeUpdate}
              disabled={downloading || installing}
            >
              {downloading
                ? `Downloading ${percent}%`
                : installing
                  ? 'Installer khul raha hai…'
                  : phase === 'error'
                    ? 'Dobara try karein'
                    : phase === 'permission'
                      ? 'Download & Install'
                      : 'Download & Install'}
            </button>
            {!latest.mandatory && !downloading && !installing ? (
              <button type="button" className="btn btn-ghost" onClick={dismissNative}>
                Baad me
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  if (!nextVersion) return null;

  const apply = () => {
    setBusy(true);
    window.setTimeout(() => window.location.reload(), 900);
  };

  return (
    <div className="update-bar" role="status">
      <span className="update-bar-text">
        <strong>Naya update available hai</strong>
        <span>Naya version load karne ke liye update download karo.</span>
      </span>
      <button type="button" className="btn btn-primary btn-sm" onClick={apply} disabled={busy}>
        {busy ? 'Downloading…' : <><ArrowDownToLine size={13} /> Download</>}
      </button>
    </div>
  );
}
