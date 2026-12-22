import { Fragment } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  Compass,
  Film,
  Home,
  MessageCircle,
} from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { Avatar } from './Avatar.jsx';
import { CreateMenu } from './CreateMenu.jsx';
import { cx } from '../lib/format.js';

const DOCK_ITEMS = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/reels', label: 'Reels', icon: Film },
  { to: '/explore', label: 'Explore', icon: Compass, secondary: true },
  { to: '/messages', label: 'Messages', icon: MessageCircle, badge: true },
];

const ACCOUNT_PATHS = ['/profile', '/u/', '/studio', '/analytics', '/monetization', '/settings', '/admin'];

export function AppDock({ immersive = false }) {
  const { user } = useApp();
  const location = useLocation();
  const unread = user?.unreadMessages || 0;
  const accountActive = ACCOUNT_PATHS.some((path) => (
    path === '/u/' ? location.pathname.startsWith(path) : location.pathname === path || location.pathname.startsWith(`${path}/`)
  ));

  return (
    <nav className={cx('app-dock', immersive && 'app-dock--immersive')} aria-label="Primary navigation">
      <CreateMenu />
      <div className="app-dock-items">
        {DOCK_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <Fragment key={item.to}>
              <NavLink
                to={item.to}
                end={item.end}
                className={({ isActive }) => cx('app-dock-btn', item.secondary && 'app-dock-btn-secondary', isActive && 'active')}
                data-tooltip={item.label}
                aria-label={item.label}
                title={item.label}
              >
                <Icon size={19} />
                {item.badge && unread > 0 && (
                  <span className="app-dock-badge">{unread > 9 ? '9+' : unread}</span>
                )}
              </NavLink>
              {item.to === '/reels' && <span className="app-dock-create-gap" aria-hidden="true" />}
            </Fragment>
          );
        })}
      </div>
      <span className="app-dock-sep" />
      <Link
        to="/profile"
        className={cx('app-dock-btn', 'app-dock-avatar', accountActive && 'active')}
        data-tooltip="Profile"
        aria-label="Your profile"
        title="Profile"
      >
        <Avatar src={user?.avatarUrl} name={user?.displayName} color={user?.avatarColor} size="xs" />
      </Link>
    </nav>
  );
}
