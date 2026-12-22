import { useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';

const STORE_KEY = 'earnify:warning-dismissed';

export function WarningBanner() {
  const { user } = useApp();
  const [closedKey, setClosedKey] = useState(() => {
    try {
      return localStorage.getItem(STORE_KEY) || '';
    } catch {
      return '';
    }
  });
  const key = user?.lastWarning ? String(user.lastWarningAt || 'warning') : '';
  if (!user || !user.lastWarning || !key || key === closedKey) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(STORE_KEY, key);
    } catch {
      // private mode: the banner simply reappears next reload
    }
    setClosedKey(key);
  };
  return (
    <div className="warning-banner" role="alert">
      <ShieldAlert size={17} className="icon" />
      <div className="txt">
        <strong>Admin warning{user.warnings > 1 ? ` (${user.warnings})` : ''}</strong>
        <span>{user.lastWarning}</span>
      </div>
      <button type="button" className="close" onClick={dismiss} aria-label="Dismiss warning">
        <X size={14} />
      </button>
    </div>
  );
}
