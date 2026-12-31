import { lazy, Suspense, useEffect } from 'react';
import {
  BrowserRouter, Navigate, Route, Routes, useLocation,
} from 'react-router-dom';
import { AppProvider, useApp } from './context/AppContext.jsx';
import { CallProvider } from './context/CallContext.jsx';
import { CallCenter } from './components/CallCenter.jsx';
import { Layout } from './components/Layout.jsx';
import { UpdatePrompt } from './components/UpdatePrompt.jsx';
import { WarningBanner } from './components/WarningBanner.jsx';
import { Loading } from './components/ui.jsx';
import { Auth } from './pages/Auth.jsx';
import { ComingSoon } from './pages/ComingSoon.jsx';
import {
  loadNetworkAdScripts, useAdConsent, useNetworkAdsConfig,
} from './lib/networkAds.js';

const page = (loader, name) => lazy(() => loader().then((mod) => ({ default: mod[name] })));
const Home = page(() => import('./pages/Home.jsx'), 'Home');
const Reels = page(() => import('./pages/Reels.jsx'), 'Reels');
const Live = page(() => import('./pages/Live.jsx'), 'Live');
const LiveRoom = page(() => import('./pages/LiveRoom.jsx'), 'LiveRoom');
const GoLive = page(() => import('./pages/GoLive.jsx'), 'GoLive');
const CollabStudio = page(() => import('./pages/CollabStudio.jsx'), 'CollabStudio');
const Explore = page(() => import('./pages/Explore.jsx'), 'Explore');
const Hashtag = page(() => import('./pages/Hashtag.jsx'), 'Hashtag');
const Messages = page(() => import('./pages/Messages.jsx'), 'Messages');
const WalletPage = page(() => import('./pages/Wallet.jsx'), 'WalletPage');
const Activity = page(() => import('./pages/Activity.jsx'), 'Activity');
const Leaderboard = page(() => import('./pages/Leaderboard.jsx'), 'Leaderboard');
const Agency = page(() => import('./pages/Agency.jsx'), 'Agency');
const Studio = page(() => import('./pages/Studio.jsx'), 'Studio');
const Analytics = page(() => import('./pages/Analytics.jsx'), 'Analytics');
const Boost = page(() => import('./pages/Boost.jsx'), 'Boost');
const Monetization = page(() => import('./pages/Monetization.jsx'), 'Monetization');
const Profile = page(() => import('./pages/Profile.jsx'), 'Profile');
const PostPage = page(() => import('./pages/PostPage.jsx'), 'PostPage');
const Settings = page(() => import('./pages/Settings.jsx'), 'Settings');
const Accounts = page(() => import('./pages/Accounts.jsx'), 'Accounts');
const Admin = page(() => import('./pages/Admin.jsx'), 'Admin');
const Terms = page(() => import('./pages/Legal.jsx'), 'Terms');
const Privacy = page(() => import('./pages/Legal.jsx'), 'Privacy');
const Guidelines = page(() => import('./pages/Legal.jsx'), 'Guidelines');
const CookieAds = page(() => import('./pages/Legal.jsx'), 'CookieAds');
const Contact = page(() => import('./pages/Legal.jsx'), 'Contact');
const NotFound = page(() => import('./pages/NotFound.jsx'), 'NotFound');

function RequireAuth({ children }) {
  const { user, loading } = useApp();
  const location = useLocation();

  if (loading) return <Loading />;
  if (!user) {
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={`/auth?next=${encodeURIComponent(next)}`} replace />;
  }
  return children;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
}

function GlobalAdScripts() {
  const config = useNetworkAdsConfig();
  const consent = useAdConsent();
  const { pathname } = useLocation();
  const skip = pathname === '/auth' || pathname.startsWith('/admin');
  useEffect(() => {
    if (skip || consent !== 'granted' || !config?.enabled) return;
    loadNetworkAdScripts(config);
  }, [skip, consent, config]);
  return null;
}

function Shell() {
  const { configLoaded, comingSoonEnabled } = useApp();
  const location = useLocation();
  const path = location.pathname;
  const nextParam = new URLSearchParams(location.search).get('next') || '';
  const adminSurface = path === '/admin'
    || path.startsWith('/admin/')
    || (path === '/auth' && nextParam.startsWith('/admin'));

  if (!configLoaded) return <Loading />;
  if (comingSoonEnabled && !adminSurface) {
    return (
      <>
        <UpdatePrompt />
        <ComingSoon />
      </>
    );
  }

  return (
    <>
      <UpdatePrompt />
      <WarningBanner />
      <ScrollToTop />
      <GlobalAdScripts />
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/auth" element={<Auth />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/guidelines" element={<Guidelines />} />
          <Route path="/cookies" element={<CookieAds />} />
          <Route path="/contact" element={<Contact />} />
          <Route
            path="/reels"
            element={(
              <RequireAuth>
                <Reels />
              </RequireAuth>
            )}
          />
          <Route
            path="/live"
            element={(
              <RequireAuth>
                <Live />
              </RequireAuth>
            )}
          />
          <Route
            path="/live/:id"
            element={(
              <RequireAuth>
                <LiveRoom />
              </RequireAuth>
            )}
          />
          <Route
            path="/go-live"
            element={(
              <RequireAuth>
                <GoLive />
              </RequireAuth>
            )}
          />
          <Route
            path="/collab/:id"
            element={(
              <RequireAuth>
                <CollabStudio />
              </RequireAuth>
            )}
          />
          <Route
            element={(
              <RequireAuth>
                <Layout />
              </RequireAuth>
            )}
          >
            <Route index element={<Home />} />
            <Route path="/explore" element={<Explore />} />
            <Route path="/tag/:tag" element={<Hashtag />} />
            <Route path="/watch" element={<Navigate to="/reels" replace />} />
            <Route path="/messages" element={<Messages />} />
            <Route path="/wallet" element={<WalletPage />} />
            <Route path="/activity" element={<Activity />} />
            <Route path="/leaderboard" element={<Leaderboard />} />
            <Route path="/agency" element={<Agency />} />
            <Route path="/studio" element={<Studio />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/boost" element={<Boost />} />
            <Route path="/monetization" element={<Monetization />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/u/:username" element={<Profile />} />
            <Route path="/p/:id" element={<PostPage />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/accounts" element={<Accounts />} />
            <Route path="/admin" element={<Admin />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <CallProvider>
          <Shell />
          <CallCenter />
        </CallProvider>
      </AppProvider>
    </BrowserRouter>
  );
}
