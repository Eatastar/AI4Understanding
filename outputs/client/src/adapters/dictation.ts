import { useSyncExternalStore } from 'react';

// A local device choice, kept out of document exports and account backups.
const key = 'ai4u.dictation.online.v1';
const listeners = new Set<() => void>();
let online = false;
try { online = localStorage.getItem(key) === 'deepseek'; } catch { /* Default to local recognition. */ }

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function useOnlineDictation() {
  return useSyncExternalStore(subscribe, () => online);
}

export function setOnlineDictation(enabled: boolean) {
  online = enabled;
  try {
    if (enabled) localStorage.setItem(key, 'deepseek');
    else localStorage.removeItem(key);
  } catch { /* Session only when storage is unavailable. */ }
  listeners.forEach(notify => notify());
}
