const active = new Set();
const listeners = new Set();

export function setReelPause(reason, paused) {
  const before = active.size > 0;
  if (paused) active.add(reason);
  else active.delete(reason);
  const after = active.size > 0;
  if (before !== after) {
    for (const listener of listeners) listener(after);
  }
}

export function reelPauseActive() {
  return active.size > 0;
}

export function subscribeReelPause(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
