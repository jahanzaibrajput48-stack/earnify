import { useEffect, useState } from 'react';
import { Check, Copy, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { copyText } from '../lib/clipboard.js';
import { ApkDownloadLink } from '../components/ApkDownload.jsx';

const STORAGE_KEY = 'earnify-prelaunch-account-v1';

function loadSaved() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function ComingSoon() {
  const [saved, setSaved] = useState(loadSaved);
  const [username, setUsername] = useState('');
  const [contact, setContact] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    const state = { earnifyComingSoon: true };
    try {
      window.history.pushState(state, '', window.location.href);
    } catch { /* ignore */ }
    const trap = () => {
      try {
        window.history.pushState(state, '', window.location.href);
      } catch { /* ignore */ }
    };
    window.addEventListener('popstate', trap);
    return () => window.removeEventListener('popstate', trap);
  }, []);

  const copy = async (field, value) => {
    const ok = await copyText(value);
    if (!ok) {
      setError('Clipboard is not available — select the value and copy it manually.');
      return;
    }
    setCopied(field);
    window.setTimeout(() => setCopied((current) => (current === field ? '' : current)), 1800);
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    const cleanUsername = username.trim().toLowerCase();
    const cleanContact = contact.trim();
    if (cleanUsername.length < 3) {
      setError('Username must be at least 3 characters.');
      return;
    }
    if (cleanContact.length < 5) {
      setError('Enter an email or mobile number.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await api.post('/prelaunch/account', { username: cleanUsername, contact: cleanContact });
      setSaved(data.account);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data.account));
      } catch { /* storage may be unavailable */ }
      setUsername('');
      setContact('');
    } catch (err) {
      setError(err.message || 'Account could not be saved. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setSaved(null);
    setError('');
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch { /* ignore */ }
  };

  return (
    <div className="cs-screen" role="main">
      <div className="cs-card">
        <img className="cs-logo" src="/icon-512-v4.png" alt="Earnify" draggable="false" />
        <span className="cs-eyebrow">Launching soon</span>
        <h1 className="cs-title">Coming Soon</h1>
        <p className="cs-sub">
          Watch reels, earn EFY points and grow as a creator. The app is launching soon — reserve your account now.
        </p>

        {saved ? (
          <div className="cs-saved">
            <div className="cs-saved-head">
              <span className="cs-check"><Check size={14} /></span>
              <div>
                <strong>Account reserved</strong>
                <span>These details are saved on the server.</span>
              </div>
            </div>
            <div className="cs-rows">
              <div className="cs-row">
                <span>Username</span>
                <strong>@{saved.username}</strong>
              </div>
              <div className="cs-row">
                <span>Account ID</span>
                <strong className="mono">{saved.id}</strong>
                <button type="button" className="cs-copy" onClick={() => copy('id', saved.id)} aria-label="Copy account ID">
                  {copied === 'id' ? <Check size={13} /> : <Copy size={13} />}
                </button>
              </div>
              <div className="cs-row">
                <span>EFY address</span>
                <strong className="mono">{saved.address}</strong>
                <button type="button" className="cs-copy" onClick={() => copy('address', saved.address)} aria-label="Copy address">
                  {copied === 'address' ? <Check size={13} /> : <Copy size={13} />}
                </button>
              </div>
              <div className="cs-row">
                <span>Contact</span>
                <strong>{saved.contact}</strong>
              </div>
            </div>
            {error && <div className="cs-error">{error}</div>}
            <p className="cs-note">
              Start with this account at launch. These details are also saved on this device — keep a screenshot too.
            </p>
            <button type="button" className="cs-link-btn" onClick={reset}>
              Reserve another account
            </button>
          </div>
        ) : (
          <form className="cs-form" onSubmit={submit} autoComplete="off">
            <div className="cs-form-title">Reserve your account before launch</div>
            <div className="cs-field">
              <label htmlFor="cs-username">Username</label>
              <input
                id="cs-username"
                value={username}
                onChange={(event) => setUsername(event.target.value.replace(/\s+/g, ''))}
                placeholder="e.g. ali_creator"
                maxLength={24}
                autoCapitalize="none"
                spellCheck={false}
              />
            </div>
            <div className="cs-field">
              <label htmlFor="cs-contact">Email or mobile number</label>
              <input
                id="cs-contact"
                value={contact}
                onChange={(event) => setContact(event.target.value)}
                placeholder="you@example.com or 03xx-xxxxxxx"
                maxLength={160}
                autoCapitalize="none"
                spellCheck={false}
              />
            </div>
            {error && <div className="cs-error">{error}</div>}
            <button type="submit" className="cs-submit" disabled={busy}>
              {busy ? 'Saving…' : 'Reserve my account'}
            </button>
            <p className="cs-form-note">Your Account ID and unique EFY address will be saved on the server.</p>
          </form>
        )}

        <ApkDownloadLink className="apk-download-cs" label="Download Android APK" />

        <div className="cs-foot">
          <ShieldCheck size={12} /> 18+ only · EFY are in-app reward points, not guaranteed income.
        </div>
      </div>
    </div>
  );
}
