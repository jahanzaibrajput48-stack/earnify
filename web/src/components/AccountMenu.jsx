import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  BadgeCheck, BookOpen, ChevronRight, CircleHelp, Download, Flag, Gift, LayoutGrid, LifeBuoy,
  LogOut, Menu, Scale, Settings, ShieldCheck, Sparkles, Trophy, UserRound, Wallet, X,
} from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from './Avatar.jsx';
import { APK_DOWNLOAD_URL, isAndroidMobileWeb } from './ApkDownload.jsx';
import { cx } from '../lib/format.js';

export function AccountMenu({ immersive = false }) {
  const {
    user, isAdmin, logout,
  } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);

  if (!user) return null;

  const signOut = async () => {
    setOpen(false);
    await logout();
    navigate('/auth', { replace: true });
  };

  return (
    <>
      <button
        type="button"
        className={cx('account-fab', immersive && 'account-fab-immersive', open && 'is-open')}
        onClick={() => setOpen((value) => !value)}
        aria-label="Account menu"
        aria-expanded={open}
        title="Menu"
      >
        {open ? <X size={18} /> : <Menu size={19} />}
      </button>

      {open && (
        <>
          <button type="button" className="account-backdrop" aria-label="Close menu" onClick={() => setOpen(false)} />
          <aside className="account-drawer" aria-label="Account and privacy menu">
            <div className="account-user">
              <Avatar src={user.avatarUrl} name={user.displayName} color={user.avatarColor} size="md" ring />
              <div className="meta">
                <strong>
                  {user.displayName}
                  {user.monetizationVerified && <BadgeCheck size={12} className="verified-tick" />}
                </strong>
                <span>@{user.username}</span>
                <span className="account-level">
                  <Sparkles size={10} /> {user.level?.name || 'New'}
                </span>
              </div>
              <Link to="/profile" className="account-user-link" aria-label="Open profile">
                <ChevronRight size={16} />
              </Link>
            </div>

            <div className="account-scroll">
              <div className="account-section">
                <span className="account-label">Your account</span>
                <Link to="/profile" className="account-item"><UserRound size={16} /> Profile</Link>
                <Link to="/accounts" className="account-item"><LayoutGrid size={16} /> Accounts <span className="account-hint">Analytics &amp; privacy</span></Link>
                <Link to="/wallet" className="account-item"><Wallet size={16} /> Wallet <span className="account-hint">EFY balance</span></Link>
                <Link to="/activity" className="account-item"><Gift size={16} /> Activity &amp; bonuses</Link>
                <Link to="/leaderboard" className="account-item"><Trophy size={16} /> Leaderboard <span className="account-hint">Top 10</span></Link>
                <Link to="/settings" className="account-item"><Settings size={16} /> Settings &amp; appearance</Link>
                {isAdmin && (
                  <Link to="/admin" className="account-item account-item-admin">
                    <ShieldCheck size={16} /> Master Admin <span className="account-hint">Control room</span>
                  </Link>
                )}
              </div>

              <div className="account-section">
                <span className="account-label">Support &amp; features</span>
                {isAndroidMobileWeb() && (
                  <a
                    href={APK_DOWNLOAD_URL}
                    download="Earnify.apk"
                    className="account-item account-item-download"
                    onClick={() => setOpen(false)}
                  >
                    <Download size={16} /> Download Android app <span className="account-hint">APK</span>
                  </a>
                )}
                <Link to="/contact" className="account-item"><LifeBuoy size={16} /> Help &amp; support</Link>
                <Link to="/contact?topic=report" className="account-item"><Flag size={16} /> Report a problem</Link>
                <Link to="/contact?topic=about" className="account-item"><CircleHelp size={16} /> About Earnify</Link>
                <Link to="/settings" className="account-item"><Settings size={16} /> Account &amp; content settings</Link>
              </div>

              <div className="account-section">
                <span className="account-label">Legal</span>
                <Link to="/privacy" className="account-item"><ShieldCheck size={16} /> Privacy Policy</Link>
                <Link to="/terms" className="account-item"><Scale size={16} /> Terms of Service</Link>
                <Link to="/guidelines" className="account-item"><BookOpen size={16} /> Community Guidelines</Link>
                <Link to="/cookies" className="account-item"><ShieldCheck size={16} /> Cookies &amp; Ads Policy</Link>
                <Link to="/contact" className="account-item"><LifeBuoy size={16} /> Contact &amp; About</Link>
              </div>

              <button type="button" className="account-item account-logout" onClick={signOut}>
                <LogOut size={16} /> Log out
              </button>
            </div>

            <div className="account-foot">Earnify · EFY sandbox build · Every action is audited.</div>
          </aside>
        </>
      )}
    </>
  );
}
