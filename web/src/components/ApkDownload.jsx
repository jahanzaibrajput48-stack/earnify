import { Download } from 'lucide-react';
import { isNativeApp } from '../lib/nativeApp.js';

export const APK_DOWNLOAD_URL = '/downloads/Earnify-1.1.3.apk';

export function isAndroidMobileWeb() {
  if (isNativeApp()) return false;
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

export function ApkDownloadLink({ className = '', label = 'Download APK' }) {
  if (!isAndroidMobileWeb()) return null;
  return (
    <a
      className={`apk-download${className ? ` ${className}` : ''}`}
      href={APK_DOWNLOAD_URL}
      download="Earnify.apk"
      aria-label="Download Earnify Android APK"
    >
      <Download size={15} strokeWidth={2.4} aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}
