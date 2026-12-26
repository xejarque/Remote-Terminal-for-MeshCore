import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { BbsClient, BbsHelloInfo } from './core/client';

export type ScreenName =
  | 'home'
  | 'mail'
  | 'games'
  | 'news'
  | 'files'
  | 'board'
  | 'bulletin'
  | 'latest'
  | 'wall'
  | 'poll'
  | 'room'
  | 'directory'
  | 'profile'
  | 'mailItem'
  | 'mailNew'
  | 'game'
  | 'door'
  | 'file';

export interface Screen {
  name: ScreenName;
  /** What it shows: a board, a mail, the recipient of a new one... */
  id?: string;
  title?: string;
}

export interface RunOptions {
  /** The action changes something on the BBS: a lost reply must not invite a repeat. */
  write?: boolean;
  /** Higher numbers wait: what the user asks for goes before what a screen loads by itself. */
  priority?: number;
  /** Shows the error in place instead of as a notice. */
  onError?: (text: string) => void;
}
/** Queue a BBS exchange. Resolves to false if it failed or was abandoned. */
export type RunBbs = (action: () => Promise<unknown>, options?: RunOptions) => Promise<boolean>;

export interface BbsSession {
  client: BbsClient;
  hello: BbsHelloInfo;
  setHello: (patch: Partial<BbsHelloInfo>) => void;
  run: RunBbs;
  /** Everything read in this call: going back to a screen costs no airtime. */
  data: Readonly<Record<string, unknown>>;
  setData: (key: string, value: unknown) => void;
  /** Drop what was read under a prefix, so that it is read again when shown. */
  forget: (prefix: string) => void;
  reads: Readonly<Record<string, { error?: string }>>;
  read: (key: string, reader: () => Promise<unknown>, priority?: number) => Promise<boolean>;
  open: (screen: Screen) => void;
  back: () => void;
  onRefresh: (action: () => void) => () => void;
}

export const BbsContext = createContext<BbsSession | null>(null);

export function useBbs(): BbsSession {
  const session = useContext(BbsContext);
  if (!session) throw new Error('useBbs outside of a BBS call');
  return session;
}

/** Run `action` when the user asks to refresh the screen. */
export function useRefresh(action: () => void) {
  const { onRefresh } = useBbs();
  const latest = useRef(action);
  useEffect(() => {
    latest.current = action;
  });
  useEffect(() => onRefresh(() => latest.current()), [onRefresh]);
}

export interface BbsData<T> {
  value: T | undefined;
  loading: boolean;
  error?: string;
  load: () => Promise<boolean>;
}

/** Something the BBS holds, read the first time it is shown. */
export function useBbsData<T>(
  key: string,
  reader: () => Promise<T>,
  { auto = true, priority = 0 } = {}
): BbsData<T> {
  const { data, read, reads } = useBbs();
  const value = data[key] as T | undefined;
  const latest = useRef(reader);
  useEffect(() => {
    latest.current = reader;
  });
  const load = useCallback(() => {
    // Now, not when its turn comes: by then the screen may show another key.
    const reader = latest.current;
    return read(key, reader, priority);
  }, [key, read, priority]);
  const missing = value === undefined;
  useEffect(() => {
    if (auto && missing) void load();
  }, [auto, missing, load]);
  useRefresh(() => {
    if (auto || !missing) void load();
  });
  const state = reads[key];
  return { value, load, error: state?.error, loading: !!state && !state.error };
}

/** A list the BBS serves in pages; the page is remembered during the call. */
export function useBbsPages<T extends { page: number; totalPages: number }>(
  key: string,
  reader: (page: number) => Promise<T>
) {
  const { data, setData } = useBbs();
  const page = (data[`page:${key}`] as number | undefined) ?? 1;
  const result = useBbsData(`${key}:${page}`, () => reader(page));
  return { ...result, page, setPage: (next: number) => setData(`page:${key}`, next) };
}

/** Run writes one at a time, telling whether one is on its way. */
export function useWrite(): [boolean, (action: () => Promise<unknown>) => Promise<boolean>] {
  const { run } = useBbs();
  const [writing, setWriting] = useState(false);
  const write = useCallback(
    async (action: () => Promise<unknown>) => {
      setWriting(true);
      try {
        return await run(action, { write: true });
      } finally {
        setWriting(false);
      }
    },
    [run]
  );
  return [writing, write];
}
