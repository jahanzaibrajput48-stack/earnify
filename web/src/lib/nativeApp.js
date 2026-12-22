import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { PushNotifications } from '@capacitor/push-notifications';

const AppUpdater = registerPlugin('AppUpdater');
export const PUSH_CHANNEL_ID = 'earnify_default';
const TOKEN_KEY = 'earnify-push-token';
let pushToken = '';
let pushState = { permission: 'unknown', error: '', registering: false };

function setPushState(patch) {
  pushState = { ...pushState, ...patch };
  try {
    window.dispatchEvent(new CustomEvent('earnify:push-state', { detail: pushState }));
  } catch {
    /* ignore */
  }
}

export function getNativePushState() {
  return pushState;
}

function readToken() {
  if (pushToken) return pushToken;
  try {
    pushToken = localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    pushToken = '';
  }
  return pushToken;
}

export function getNativePushToken() {
  return readToken();
}

export function isNativeApp() {
  return Capacitor.isNativePlatform();
}

export function isAndroidNative() {
  return isNativeApp() && Capacitor.getPlatform() === 'android';
}

export function nativePlatformName() {
  return Capacitor.getPlatform() === 'ios' ? 'ios' : 'android';
}

export async function getNativeAppInfo() {
  if (!isNativeApp()) return { version: '', build: '' };
  try {
    const info = await App.getInfo();
    return { version: info.version || '', build: info.build || '' };
  } catch {
    return { version: '', build: '' };
  }
}

export async function initNativePush({ onToken, onNotification, onAction } = {}) {
  if (!isNativeApp()) return () => {};
  const subs = [];
  const add = async (event, handler) => {
    try {
      subs.push(await PushNotifications.addListener(event, handler));
    } catch {
      /* listener unsupported */
    }
  };
  await add('registration', (token) => {
    const value = String(token?.value || '').trim();
    if (!value) return;
    console.log('[push] FCM token received', value.slice(0, 12) + '…');
    pushToken = value;
    try {
      localStorage.setItem(TOKEN_KEY, value);
    } catch {
      /* ignore */
    }
    setPushState({ permission: 'granted', error: '', registering: false });
    onToken?.(value);
  });
  await add('registrationError', (error) => {
    const message = String(error?.error || error?.message || error || 'Registration failed');
    console.warn('[push] registration failed:', message);
    setPushState({ error: message.slice(0, 160), registering: false });
  });
  await add('pushNotificationReceived', (notification) => {
    onNotification?.(notification || {});
  });
  await add('pushNotificationActionPerformed', (action) => {
    onAction?.(action?.notification?.data || {}, action || {});
  });

  if (isAndroidNative()) {
    try {
      await PushNotifications.createChannel({
        id: PUSH_CHANNEL_ID,
        name: 'Earnify Notifications',
        description: 'Messages, gifts, live aur wallet updates',
        importance: 5,
        visibility: 1,
        vibration: true,
        lights: true,
        lightColor: '#B4552F',
      });
    } catch {
      /* channel may already exist */
    }
  }

  try {
    let permission = await PushNotifications.checkPermissions();
    if (permission.receive !== 'granted' && permission.receive !== 'denied') {
      permission = await PushNotifications.requestPermissions();
    }
    const receive = permission.receive || 'prompt';
    setPushState({ permission: receive });
    if (receive === 'granted') await registerNativePush();
  } catch (error) {
    console.warn('[push] permission/register failed:', error?.message || error);
    setPushState({ error: String(error?.message || error).slice(0, 160) });
  }

  try {
    const appSub = await App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) refreshNativePushPermission();
    });
    subs.push(appSub);
  } catch {
    /* ignore */
  }

  return () => {
    subs.forEach((sub) => {
      try {
        sub?.remove?.();
      } catch {
        /* ignore */
      }
    });
  };
}

async function registerNativePush() {
  setPushState({ registering: true, error: '' });
  await PushNotifications.register();
}

export async function refreshNativePushPermission({ register = true } = {}) {
  if (!isNativeApp()) return { receive: 'unsupported' };
  try {
    const permission = await PushNotifications.checkPermissions();
    const receive = permission.receive || 'prompt';
    setPushState({ permission: receive });
    if (receive === 'granted' && register) await registerNativePush();
    return { receive };
  } catch (error) {
    setPushState({ error: String(error?.message || error).slice(0, 160) });
    return { receive: 'unknown' };
  }
}

export async function openNativeNotificationSettings() {
  if (!isNativeApp()) return;
  try {
    await AppUpdater.openNotificationSettings();
  } catch (error) {
    console.warn('[push] open notification settings failed:', error?.message || error);
  }
}

export async function enableNativePush() {
  if (!isNativeApp()) return { ok: false, reason: 'not-native' };
  try {
    let permission = await PushNotifications.checkPermissions();
    if (permission.receive !== 'granted' && permission.receive !== 'denied') {
      permission = await PushNotifications.requestPermissions();
    }
    const receive = permission.receive || 'prompt';
    setPushState({ permission: receive, error: '' });
    if (receive === 'granted') {
      await registerNativePush();
      return { ok: true, permission: receive };
    }
    if (receive === 'denied') {
      await openNativeNotificationSettings();
      return { ok: false, reason: 'denied', openedSettings: true };
    }
    return { ok: false, reason: receive };
  } catch (error) {
    const message = String(error?.message || error);
    setPushState({ error: message.slice(0, 160), registering: false });
    return { ok: false, reason: 'error', error: message };
  }
}

export async function requestNativePushRegistration() {
  if (!isNativeApp()) return;
  await refreshNativePushPermission({ register: true });
}

export async function addNativeBackListener(handler) {
  if (!isNativeApp()) return { remove: () => {} };
  try {
    return await App.addListener('backButton', handler);
  } catch {
    return { remove: () => {} };
  }
}

export async function addNativeAppStateListener(handler) {
  if (!isNativeApp()) return { remove: () => {} };
  try {
    return await App.addListener('appStateChange', handler);
  } catch {
    return { remove: () => {} };
  }
}

export async function exitNativeApp() {
  try {
    await App.exitApp();
  } catch {
    /* ignore */
  }
}

export async function nativeDownloadAndInstall({ url, sha256, fileName }) {
  return AppUpdater.downloadAndInstall({
    url,
    sha256: sha256 || '',
    fileName: fileName || 'Earnify.apk',
  });
}

export async function openUnknownSourcesSettings() {
  return AppUpdater.openInstallSettings();
}

export async function addUpdaterProgressListener(handler) {
  if (!isNativeApp()) return { remove: () => {} };
  try {
    return await AppUpdater.addListener('downloadProgress', handler);
  } catch {
    return { remove: () => {} };
  }
}
