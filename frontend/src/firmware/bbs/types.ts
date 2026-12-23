/** Run one BBS exchange at a time, reporting its error. */
export type RunBbs = (action: () => Promise<unknown>) => Promise<void>;
