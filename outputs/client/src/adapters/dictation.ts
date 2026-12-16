import { useSyncExternalStore } from 'react';

// A local device choice, kept out of document exports and account backups.
const key = 'ai4u.dictation.online.v1';
const listeners = new Set<() => void>();
export type VoiceChoice = { profileId: string; fingerprint: string; model: string };
let online = false;
let choice: VoiceChoice | undefined;
try {
  const saved = localStorage.getItem(key);
  if (saved === 'deepseek') online = true; // Existing opt-in, official DeepSeek only.
  else if (saved) {
    const value = JSON.parse(saved);
    if (value?.choice?.profileId && value.choice.fingerprint && typeof value.choice.model === 'string') {
      choice = value.choice;
      online = value.online === true;
    }
  }
} catch { /* Default to local recognition. */ }

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function useOnlineDictation() {
  return useSyncExternalStore(subscribe, () => online);
}

export function useVoiceChoice() {
  return useSyncExternalStore(subscribe, () => choice);
}

export function setOnlineDictation(enabled: boolean, selected: VoiceChoice | null | undefined = choice) {
  choice = selected ?? undefined;
  online = enabled;
  try {
    if (choice) localStorage.setItem(key, JSON.stringify({ online, choice }));
    else if (enabled) localStorage.setItem(key, 'deepseek');
    else localStorage.removeItem(key);
  } catch { /* Session only when storage is unavailable. */ }
  listeners.forEach(notify => notify());
}
