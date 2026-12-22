import { useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { AccountMenu } from './AccountMenu.jsx';
import { AppDock } from './AppDock.jsx';
import { ApkDownloadLink } from './ApkDownload.jsx';
import { useApp } from '../context/AppContext.jsx';

const BACK_HIDDEN = ['/', '/explore', '/messages', '/profile'];

function PageBack() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  if (BACK_HIDDEN.includes(pathname)) return null;
  const goBack = () => {
    const idx = window.history.state?.idx;
    if (typeof idx === 'number' && idx > 0) navigate(-1);
    else navigate('/', { replace: true });
  };
  return (
    <button type="button" className="page-back" onClick={goBack} aria-label="Go back" title="Back">
      <ArrowLeft size={19} />
    </button>
  );
}

export function Layout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useApp();
  const isOwnProfile = location.pathname === '/profile'
    || (Boolean(user?.username) && location.pathname === `/u/${user.username}`);

  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        navigate('/explore');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  return (
    <div className="app-shell app-shell-dock">
      <AppDock />
      <PageBack />
      <ApkDownloadLink className="apk-download-fab" />
      {isOwnProfile && <AccountMenu immersive />}
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
