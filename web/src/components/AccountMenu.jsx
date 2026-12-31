import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  BadgeCheck, BookOpen, Building2, ChevronRight, CircleHelp, Download, Flag, Gift, LayoutGrid, LifeBuoy,
  LogOut, Menu, Scale, Settings, ShieldCheck, Sparkles, Trophy, UserRound, Wallet, X,
} from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from './Avatar.jsx';
import { APK_DOWNLOAD_URL, isAndroidMobileWeb } from './ApkDownload.jsx';
import { cx } from '../lib/format.js';
import { useBackHandler } from '../lib/backNav.js';

const OPEN_MENU_KEY = 'earnify-open-account-menu';

export function AccountMenu({ immersive = false }) {
  const {
    user, isAdmin, logout, platform,
  } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  useBackHandler(() => setOpen(false), open);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const reopen = () => {
      try { sessionStorage.removeItem(OPEN_MENU_KEY); } catch { /* ignore */ }
      setOpen(true);
    };
    window.addEventListener('earnify:open-account-menu', reopen);
    try {
      if (sessionStorage.getItem(OPEN_MENU_KEY) === '1') reopen();
    } catch { /* ignore */ }
    return () => window.removeEventListener('earnify:open-account-menu', reopen);
  }, []);

  if (!user) return null;

  const MenuLink = ({ children, ...rest }) => (
    <Link state={{ fromMenu: true }} onClick={() => setOpen(false)} {...rest}>{children}</Link>
  );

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
              <MenuLink to="/profile" className="account-user-link" aria-label="Open profile">
                <ChevronRight size={16} />
              </MenuLink>
            </div>

            <div className="account-scroll">
              <div className="account-section">
                <span className="account-label">Your account</span>
                <MenuLink to="/profile" className="account-item"><UserRound size={16} /> Profile</MenuLink>
                <MenuLink to="/accounts" className="account-item"><LayoutGrid size={16} /> Accounts <span className="account-hint">Analytics &amp; privacy</span></MenuLink>
                <MenuLink to="/wallet" className="account-item"><Wallet size={16} /> Wallet <span className="account-hint">EFY balance</span></MenuLink>
                <MenuLink to="/activity" className="account-item"><Gift size={16} /> Activity &amp; bonuses</MenuLink>
                <MenuLink to="/leaderboard" className="account-item"><Trophy size={16} /> Leaderboard <span className="account-hint">Top 10</span></MenuLink>
                {platform?.agencyEnabled !== false && (
                  <MenuLink to="/agency" className="account-item"><Building2 size={16} /> Live Agency <span className="account-hint">Agencies &amp; hosts</span></MenuLink>
                )}
                <MenuLink to="/settings" className="account-item"><Settings size={16} /> Settings &amp; appearance</MenuLink>
                {isAdmin && (
                  <MenuLink to="/admin" className="account-item account-item-admin">
                    <ShieldCheck size={16} /> Master Admin <span className="account-hint">Control room</span>
                  </MenuLink>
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
                <MenuLink to="/contact" className="account-item"><LifeBuoy size={16} /> Help &amp; support</MenuLink>
                <MenuLink to="/contact?topic=report" className="account-item"><Flag size={16} /> Report a problem</MenuLink>
                <MenuLink to="/contact?topic=about" className="account-item"><CircleHelp size={16} /> About Earnify</MenuLink>
                <MenuLink to="/settings" className="account-item"><Settings size={16} /> Account &amp; content settings</MenuLink>
              </div>

              <div className="account-section">
                <span className="account-label">Legal</span>
                <MenuLink to="/privacy" className="account-item"><ShieldCheck size={16} /> Privacy Policy</MenuLink>
                <MenuLink to="/terms" className="account-item"><Scale size={16} /> Terms of Service</MenuLink>
                <MenuLink to="/guidelines" className="account-item"><BookOpen size={16} /> Community Guidelines</MenuLink>
                <MenuLink to="/cookies" className="account-item"><ShieldCheck size={16} /> Cookies &amp; Ads Policy</MenuLink>
                <MenuLink to="/contact" className="account-item"><LifeBuoy size={16} /> Contact &amp; About</MenuLink>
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
