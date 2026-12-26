import { fetchJson } from '../../api';
import { subscribeBbsLines } from './bus';
import type { BbsTransport, BbsTransportStatus } from './core/transport';

const post = <T>(url: string, body?: unknown) =>
  fetchJson<T>(url, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });

export const bbsApi = {
  openSession: (publicKey: string) =>
    post<{ session: string; first_sequence: number; settle_seconds?: number }>(
      `/bbs/${publicKey}/session`
    ),
  send: (publicKey: string, session: string, line: string) =>
    post<{ status: string }>(`/bbs/${publicKey}/send`, { session, line }),
};

/** bbs-core's transport over this server: REST to send, WebSocket to receive. */
export class RemoteTermBbsTransport implements BbsTransport {
  /** The `ble-` prefix makes bbs-core pace file transfers for a radio link. */
  readonly mode = 'ble-remoteterm';
  status: BbsTransportStatus = 'disconnected';
  requestSession?: object;
  private session = '';
  private sequence = 1;
  private readonly listeners = new Set<(line: string) => void>();
  private unsubscribe: (() => void) | null = null;
  /** One transport per call: once hung up it never dials again. */
  private closed = false;

  constructor(private readonly publicKey: string) {}

  /** Sequence numbers from the block the server gave this session. */
  nextSequence = () => this.sequence++;

  async connect() {
    // The client reconnects by itself for work still queued or in progress.
    this.assertOpen();
    this.status = 'connecting';
    try {
      const opened = await bbsApi.openSession(this.publicKey);
      this.session = opened.session;
      this.sequence = opened.first_sequence;
      // The BBS answers only to nodes it has heard: let the advert reach it first.
      const wait = (opened.settle_seconds ?? 0) * 1000;
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    } catch (err) {
      this.status = 'disconnected';
      throw err;
    }
    this.assertOpen();
    const key = this.publicKey.toLowerCase();
    this.unsubscribe?.();
    this.unsubscribe = subscribeBbsLines(({ public_key, line }) => {
      if (public_key === key) this.listeners.forEach((listener) => listener(line));
    });
    this.requestSession = {};
    this.status = 'connected';
  }

  private assertOpen() {
    if (!this.closed) return;
    this.status = 'disconnected';
    throw new Error('The call has ended');
  }

  async disconnect() {
    this.closed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.requestSession = undefined;
    this.status = 'disconnected';
  }

  async sendLine(line: string) {
    this.assertOpen();
    await bbsApi.send(this.publicKey, this.session, line);
  }

  onLine(listener: (line: string) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
