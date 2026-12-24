import type { BbsClient, BbsHelloInfo } from './core/client';

/**
 * Run one BBS exchange after the ones before it, and report its failure. Resolves to whether it
 * succeeded. `write`: it changes something on the BBS, so a lost reply must not invite a repeat.
 */
export type RunBbs = (
  action: () => Promise<unknown>,
  options?: { write?: boolean }
) => Promise<boolean>;

export interface SectionProps {
  client: BbsClient;
  hello: BbsHelloInfo;
  /** The user has a new name on the BBS, which is how their posts are recognised. */
  onHandle: (handle: string) => void;
  run: RunBbs;
  busy: boolean;
}
