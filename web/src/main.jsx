import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { initErrorReporter } from './lib/errorReporter.js';
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/pages.css';
import './styles/feed.css';
import './styles/activity.css';
import './styles/live.css';
import './styles/golive.css';
import './styles/live-dp.css';
import './styles/live-chat.css';
import './styles/live-extras.css';
import './styles/boost.css';
import './styles/live-hub.css';
import './styles/coming-soon.css';
import './styles/wallet-services.css';
import './styles/messages.css';
import './styles/groups-calls.css';
import './styles/agency.css';

initErrorReporter();

// Lock app scale like a native app: block pinch-zoom (incl. iOS gesture events), multi-touch zoom and ctrl+wheel zoom.
function lockZoom() {
  const stop = (e) => e.preventDefault();
  document.addEventListener('gesturestart', stop, { passive: false });
  document.addEventListener('gesturechange', stop, { passive: false });
  document.addEventListener('gestureend', stop, { passive: false });
  document.addEventListener('touchmove', (e) => {
    if (e.touches.length > 1) e.preventDefault();
  }, { passive: false });
  window.addEventListener('wheel', (e) => {
    if (e.ctrlKey) e.preventDefault();
  }, { passive: false });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '0'].includes(e.key)) e.preventDefault();
  });
}
lockZoom();

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

const bootSplash = document.getElementById('boot-splash');
if (bootSplash) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    bootSplash.classList.add('is-hidden');
    window.setTimeout(() => bootSplash.remove(), 320);
  }));
}
