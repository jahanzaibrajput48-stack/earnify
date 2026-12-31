import { useEffect, useRef } from 'react';

const handlers = [];

export function pushBackHandler(handler) {
  const entry = { handler };
  handlers.push(entry);
  return () => {
    const index = handlers.lastIndexOf(entry);
    if (index >= 0) handlers.splice(index, 1);
  };
}

export function handleBackStep() {
  const entry = handlers[handlers.length - 1];
  if (!entry) return false;
  try {
    entry.handler();
  } catch {
    const index = handlers.lastIndexOf(entry);
    if (index >= 0) handlers.splice(index, 1);
  }
  return true;
}

export function useBackHandler(handler, active = true) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!active) return undefined;
    return pushBackHandler(() => ref.current?.());
  }, [active]);
}
