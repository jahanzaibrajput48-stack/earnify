import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { handleBackStep } from '../lib/backNav.js';
import { forgetAccount, loadAccounts, saveAccount } from '../lib/accounts.js';
import {
  addNativeBackListener,
  enableNativePush,
  exitNativeApp,
  getNativeAppInfo,
  getNativePushState,
  getNativePushToken,
  initNativePush,
  isNativeApp,
  nativePlatformName,
  requestNativePushRegistration,
} from '../lib/nativeApp.js';

const AppContext = createContext(null);
const ROOT_BACK_PATHS = new Set(['/', '/reels', '/explore', '/messages', '/profile', '/live']);
const DOUBLE_BACK_MS = 2000;

const DEFAULT_PREFS = {
  theme: 'light',
  reducedMotion: false,
  dataSaver: false,
  adPacing: 1,
  allowAdultContent: false,
  isPrivate: false,
  whoCanSeeFollowing: 'everyone',
  whoCanMessage: 'everyone',
  whoCanComment: 'everyone',
  showActivity: true,
};

function applyDocumentTheme(prefs) {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme || 'light';
  root.dataset.motion = prefs.reducedMotion ? 'reduced' : 'full';
  root.dataset.dataSaver = prefs.dataSaver ? 'true' : 'false';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', prefs.theme === 'amoled' ? '#000000' : prefs.theme === 'light' ? '#F6F2EA' : '#0B0E14');
}

export function AppProvider({ children }) {
  const navigate = useNavigate();
  const [me, setMe] = useState(null);
  const [platform, setPlatform] = useState(null);
  const [loading, setLoading] = useState(true);
  const [publicConfig, setPublicConfig] = useState(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [prefs, setPrefs] = useState(() => {
    const stored = localStorage.getItem('earnify-theme-v2') || localStorage.getItem('earnify-theme');
    return { ...DEFAULT_PREFS, theme: !stored || stored === 'obsidian' ? 'light' : stored };
  });
  const [toasts, setToasts] = useState([]);
  const [pushToken, setPushToken] = useState(() => (isNativeApp() ? getNativePushToken() : ''));
  const [pushState, setPushState] = useState(() => (isNativeApp()
    ? getNativePushState()
    : { permission: 'unsupported', error: '', registering: false }));
  const [serverPush, setServerPush] = useState({ configured: false, tokens: 0, lastRegisteredAt: null });
  const [pushBusy, setPushBusy] = useState(false);
  const toastId = useRef(0);
  const hadUser = useRef(false);
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    applyDocumentTheme(prefs);
    localStorage.setItem('earnify-theme-v2', prefs.theme);
  }, [prefs]);

  const dismissToast = useCallback((id) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback((message, type = 'success', title) => {
    const id = ++toastId.current;
    setToasts((current) => [...current.slice(-2), { id, message, type, title }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((t) => t.id !== id));
    }, 4200);
    return id;
  }, []);

  const toastRef = useRef(null);
  const lastBackRef = useRef({ at: 0, path: '' });
  toastRef.current = (message, type, title) => toast(message, type, title);

  useEffect(() => {
    if (!isNativeApp()) return undefined;
    const sync = (event) => setPushState(event.detail || getNativePushState());
    window.addEventListener('earnify:push-state', sync);
    setPushState(getNativePushState());
    return () => window.removeEventListener('earnify:push-state', sync);
  }, []);

  useEffect(() => {
    if (!isNativeApp()) return undefined;
    let disposed = false;
    let cleanup = () => {};
    initNativePush({
      onToken: (token) => {
        if (!disposed) setPushToken(token);
      },
      onNotification: (notification) => {
        const title = notification?.title || '';
        const body = notification?.body || '';
        if (title || body) toastRef.current(body || title, 'info', title || undefined);
      },
      onAction: (data) => {
        const url = typeof data?.url === 'string' && data.url.startsWith('/') ? data.url : '/';
        navigateRef.current(url);
      },
    }).then((fn) => {
      if (disposed) fn?.();
      else cleanup = fn || (() => {});
    });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  useEffect(() => {
    if (!isNativeApp()) return undefined;
    let disposed = false;
    let sub = null;
    addNativeBackListener(({ canGoBack } = {}) => {
      const pathname = window.location.pathname;
      if (handleBackStep()) {
        lastBackRef.current = { at: 0, path: '' };
        return;
      }
      const idx = window.history.state?.idx;
      if (!ROOT_BACK_PATHS.has(pathname)) {
        lastBackRef.current = { at: 0, path: '' };
        if ((typeof idx === 'number' && idx > 0) || canGoBack) {
          window.history.back();
        } else {
          navigateRef.current('/', { replace: true });
        }
        return;
      }
      const now = Date.now();
      const last = lastBackRef.current;
      if (last.path === pathname && now - last.at < DOUBLE_BACK_MS) {
        lastBackRef.current = { at: 0, path: '' };
        exitNativeApp();
        return;
      }
      lastBackRef.current = { at: now, path: pathname };
      toastRef.current?.('Press back again to exit', 'info');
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

  const adoptMe = useCallback((data) => {
    setMe(data);
    hadUser.current = true;
    if (data?.sessionToken && data.user) {
      saveAccount({
        token: data.sessionToken,
        username: data.user.username,
        displayName: data.user.displayName,
        avatarUrl: data.user.avatarUrl || '',
        avatarColor: data.user.avatarColor || '',
      });
    }
    if (data?.settings) {
      const next = { ...DEFAULT_PREFS, ...data.settings };
      if (!next.theme || next.theme === 'obsidian') next.theme = 'light';
      setPrefs(next);
      applyDocumentTheme(next);
    }
  }, []);

  const refreshMe = useCallback(async ({ silent = true } = {}) => {
    try {
      const data = await api.get('/auth/me');
      adoptMe(data);
      return data;
    } catch (error) {
      if (!silent) toast(error.message, 'error');
      return null;
    }
  }, [adoptMe, toast]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await api.get('/auth/me');
        if (!cancelled) adoptMe(data);
      } catch {
        /* signed out */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adoptMe]);

  useEffect(() => {
    let cancelled = false;
    api.get('/public/config')
      .then((data) => { if (!cancelled) setPublicConfig(data || {}); })
      .catch(() => { if (!cancelled) setPublicConfig({ comingSoonEnabled: true, depositEnabled: true }); })
      .finally(() => { if (!cancelled) setConfigLoaded(true); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const handler = () => {
      setMe(null);
      if (hadUser.current) toast('Your session ended. Please sign in again.', 'warning');
      hadUser.current = false;
    };
    window.addEventListener('earnify:unauth', handler);
    return () => window.removeEventListener('earnify:unauth', handler);
  }, [toast]);

  const login = useCallback(async (identifier, password) => {
    const data = await api.post('/auth/login', { identifier, password });
    adoptMe(data);
    return data;
  }, [adoptMe]);

  const logout = useCallback(async () => {
    const token = isNativeApp() ? getNativePushToken() : '';
    if (token) {
      try {
        await api.post('/push/unregister', { token });
      } catch {
        /* ignore */
      }
    }
    try {
      await api.post('/auth/logout');
    } catch {
      /* ignore */
    }
    setMe(null);
    hadUser.current = false;
    if (isNativeApp()) {
      setPushToken(getNativePushToken());
      requestNativePushRegistration();
    }
  }, []);

  const [accounts, setAccounts] = useState(loadAccounts);
  const userId = me?.user?.id || null;

  const refreshPushStatus = useCallback(async () => {
    if (!isNativeApp() || !userId) return null;
    try {
      const res = await api.get('/push/status');
      setServerPush({
        configured: Boolean(res.configured),
        tokens: Number(res.tokens || 0),
        lastRegisteredAt: res.lastRegisteredAt || null,
      });
      return res;
    } catch {
      return null;
    }
  }, [userId]);

  useEffect(() => {
    if (!isNativeApp() || !userId) {
      setServerPush({ configured: false, tokens: 0, lastRegisteredAt: null });
      return;
    }
    refreshPushStatus();
  }, [userId, refreshPushStatus]);

  useEffect(() => {
    if (!isNativeApp() || !userId) return undefined;
    let cancelled = false;
    let retryTimer = null;
    let attempts = 0;
    const register = async () => {
      const token = pushToken || getNativePushToken();
      if (!token || cancelled) return;
      try {
        const info = await getNativeAppInfo();
        if (cancelled) return;
        await api.post('/push/register', {
          token,
          platform: nativePlatformName(),
          appVersion: info.version || undefined,
        });
        attempts = 0;
        refreshPushStatus();
      } catch {
        attempts += 1;
        if (!cancelled && attempts <= 4) {
          retryTimer = window.setTimeout(register, 1500 * attempts);
        }
      }
    };
    register();
    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [userId, pushToken, refreshPushStatus]);

  const enablePush = useCallback(async () => {
    if (!isNativeApp()) return { ok: false, reason: 'not-native' };
    setPushBusy(true);
    try {
      const res = await enableNativePush();
      if (res.ok) {
        toast('Notifications enabled — you can tap Test notification now.', 'success');
        requestNativePushRegistration();
      } else if (res.openedSettings) {
        toast('Turn on Earnify notifications in phone Settings, then come back to the app.', 'info');
      } else {
        toast('Notification permission was not granted — try again.', 'error');
      }
      return res;
    } finally {
      setPushBusy(false);
    }
  }, [toast]);

  const sendTestPush = useCallback(async () => {
    if (!isNativeApp()) return null;
    setPushBusy(true);
    try {
      const res = await api.post('/push/test');
      setServerPush((current) => ({
        ...current,
        tokens: Number(res.tokens || 0),
        configured: Boolean(res.configured),
      }));
      if (!res.configured) toast('Push service is not configured on the server.', 'error');
      else if (!res.tokens) toast('This device is not registered yet — tap Enable notifications first.', 'error');
      else if (res.sent > 0) toast('Test notification sent — check your phone.', 'success');
      else toast('Notification was not delivered — check your phone notification settings.', 'error');
      return res;
    } catch (error) {
      toast(error.message || 'Test notification could not be sent.', 'error');
      return null;
    } finally {
      setPushBusy(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!userId) {
      setPlatform(null);
      return undefined;
    }
    let cancelled = false;
    const loadPlatform = () => {
      api.get('/platform')
        .then((data) => { if (!cancelled) setPlatform(data.platform || null); })
        .catch(() => {});
    };
    loadPlatform();
    const timer = window.setInterval(() => { if (!document.hidden) loadPlatform(); }, 25000);
    const onVisible = () => { if (!document.hidden) loadPlatform(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId]);

  useEffect(() => {
    const sync = () => setAccounts(loadAccounts());
    window.addEventListener('earnify:accounts', sync);
    return () => window.removeEventListener('earnify:accounts', sync);
  }, []);

  useEffect(() => {
    if (!me?.user) return;
    if (loadAccounts().some((item) => item.username === me.user.username)) return;
    api.get('/auth/session-token')
      .then(({ token }) => saveAccount({
        token,
        username: me.user.username,
        displayName: me.user.displayName,
        avatarUrl: me.user.avatarUrl || '',
        avatarColor: me.user.avatarColor || '',
      }))
      .catch(() => {});
  }, [me]);

  const switchAccount = useCallback(async (token) => {
    const data = await api.post('/auth/session', { token });
    adoptMe(data);
    return data;
  }, [adoptMe]);

  const forgetSavedAccount = useCallback((username) => forgetAccount(username), []);

  const updatePrefs = useCallback(async (patch) => {
    const previous = prefs;
    const next = { ...prefs, ...patch };
    setPrefs(next);
    setMe((current) => (current ? { ...current, settings: { ...current.settings, ...patch } } : current));
    try {
      const data = await api.put('/settings', patch);
      setPrefs((current) => ({ ...current, ...data.prefs }));
    } catch (error) {
      setPrefs(previous);
      toast(error.message, 'error');
      throw error;
    }
  }, [prefs, toast]);

  const can = useCallback(
    (permission) => Boolean(me?.user && (me.user.permissions || []).includes(permission)),
    [me],
  );

  const isAdmin = Boolean(me?.user && (me.user.permissions || []).includes('admin:access'));
  const dataSaver = Boolean(me?.settings?.dataSaver ?? prefs.dataSaver);
  const reducedMotion = Boolean(me?.settings?.reducedMotion ?? prefs.reducedMotion);

  const value = useMemo(
    () => ({
      me,
      user: me?.user || null,
      settings: me?.settings || prefs,
      platform,
      prefs,
      loading,
      configLoaded,
      comingSoonEnabled: Boolean(publicConfig?.comingSoonEnabled),
      isAdmin,
      can,
      dataSaver,
      reducedMotion,
      adoptMe,
      refreshMe,
      login,
      logout,
      updatePrefs,
      accounts,
      switchAccount,
      forgetSavedAccount,
      toast,
      pushStatus: {
        native: isNativeApp(),
        permission: pushState.permission,
        error: pushState.error,
        registering: Boolean(pushState.registering),
        token: pushToken || (isNativeApp() ? getNativePushToken() : ''),
        registered: serverPush.tokens > 0,
        tokens: serverPush.tokens,
        configured: serverPush.configured,
        lastRegisteredAt: serverPush.lastRegisteredAt,
        busy: pushBusy,
      },
      enablePush,
      sendTestPush,
      refreshPushStatus,
    }),
    [me, platform, loading, configLoaded, publicConfig, prefs, isAdmin, can, dataSaver, reducedMotion, adoptMe, refreshMe, login, logout, updatePrefs, accounts, switchAccount, forgetSavedAccount, toast, pushState, pushToken, serverPush, pushBusy, enablePush, sendTestPush, refreshPushStatus],
  );

  return (
    <AppContext.Provider value={value}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((item) => (
          <div key={item.id} className={`toast toast-${item.type}`}>
            <span className="toast-icon">
              {item.type === 'error' ? <AlertTriangle size={17} /> : item.type === 'warning' ? <AlertTriangle size={17} /> : item.type === 'info' ? <Info size={17} /> : <CheckCircle2 size={17} />}
            </span>
            <div className="toast-body">
              {item.title && <strong>{item.title}</strong>}
              <span>{item.message}</span>
            </div>
            <button type="button" className="toast-close" onClick={() => dismissToast(item.id)} aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used inside AppProvider');
  return context;
}
