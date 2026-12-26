import { useCallback, useSyncExternalStore } from 'react';

export const LOOKS = ['phosphor', 'amber', 'ansi', 'micro', 'teletext', 'paper', 'synth'] as const;
export type Look = (typeof LOOKS)[number];
export interface Appearance {
  look: Look;
  /** Scanlines and glow. */
  crt: boolean;
  /** The system's monospaced font instead of the pixel one. */
  smooth: boolean;
}

const STORAGE_KEY = 'remoteterm-bbs-look';
const listeners = new Set<() => void>();

function read(): Appearance {
  const initial: Appearance = { look: 'phosphor', crt: false, smooth: true };
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (LOOKS.includes(stored.look)) initial.look = stored.look;
    if (typeof stored.crt === 'boolean') initial.crt = stored.crt;
    if (typeof stored.smooth === 'boolean') initial.smooth = stored.smooth;
  } catch {
    // Unreadable storage: the default look.
  }
  return initial;
}

let current = read();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** How the BBS looks, kept in this browser. */
export function useAppearance() {
  const appearance = useSyncExternalStore(subscribe, () => current);
  const change = useCallback((patch: Partial<Appearance>) => {
    current = { ...current, ...patch };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
    } catch {
      // Not persisted; it still applies to this session.
    }
    listeners.forEach((listener) => listener());
  }, []);
  return [appearance, change] as const;
}
