/**
 * Lend this browser's Bluetooth radio to the server.
 *
 * The browser only moves bytes: one WebSocket message per BLE frame. It lives
 * outside React so the bridge keeps running while no dialog is open.
 */
import { api } from '../api';
import { toast } from '../components/ui/sonner';

const MESHCORE = {
  service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  toRadio: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
  fromRadio: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
};
const MESHTASTIC = {
  service: '6ba1b218-15a8-461f-9fa8-5dcae273eafd',
  toRadio: 'f75c76d2-129e-4dad-a1dd-7866124401e7',
  fromRadio: '2c55e69e-4993-11ed-b878-0242ac120002',
  fromNum: 'ed9da18c-a800-4f66-a670-aa7547e34453',
};

/** The server closes with this when another radio was chosen. */
const RELEASED_CODE = 4000;
const REFUSED_CODES = [1002, 4003];
/** Matches the time the server waits before returning to its own radio. */
const GIVE_UP_MS = 120_000;
const RETRY_MS = 3000;
const GATT_TIMEOUT_MS = 30_000;
const SUBSCRIBE_ATTEMPTS = 3;

// The parts of Web Bluetooth used here; TypeScript's DOM types lack them.
interface Characteristic extends EventTarget {
  value?: DataView;
  readValue(): Promise<DataView>;
  writeValueWithResponse(value: Uint8Array): Promise<void>;
  startNotifications(): Promise<unknown>;
}
interface Service {
  getCharacteristic(uuid: string): Promise<Characteristic>;
}
interface Gatt {
  connected: boolean;
  connect(): Promise<Gatt>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<Service>;
}
interface Device extends EventTarget {
  name?: string;
  gatt: Gatt;
}
interface Bluetooth {
  requestDevice(options: unknown): Promise<Device>;
}

export type BrowserRadioSupport = 'ok' | 'insecure' | 'unsupported';

export interface BrowserRadioState {
  /** 'waiting' means the radio or the server dropped and is being sought. */
  phase: 'idle' | 'connecting' | 'active' | 'waiting';
  name: string | null;
  error: string | null;
}

const IDLE: BrowserRadioState = { phase: 'idle', name: null, error: null };

let state: BrowserRadioState = IDLE;
let session: Session | null = null;
const listeners = new Set<() => void>();

function setState(next: Partial<BrowserRadioState>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

export function subscribeBrowserRadio(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getBrowserRadioState(): BrowserRadioState {
  return state;
}

function bluetooth(): Bluetooth | undefined {
  return (navigator as Navigator & { bluetooth?: Bluetooth }).bluetooth;
}

export function browserRadioSupport(): BrowserRadioSupport {
  // Browsers only offer Bluetooth to pages served over HTTPS or from localhost.
  if (window.isSecureContext === false) return 'insecure';
  return bluetooth() ? 'ok' : 'unsupported';
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function releaseOnServer(session: string) {
  api.stopBrowserRadio(session).catch((err) => {
    // The server returns to its own radio after its wait anyway.
    console.warn('Could not tell the server to stop', err);
  });
}

function bytesOf(view: DataView): Uint8Array {
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice();
}

class Session {
  private protocol: 'meshcore' | 'meshtastic' = 'meshcore';
  private toRadio: Characteristic | null = null;
  private fromRadio: Characteristic | null = null;
  private socket: WebSocket | null = null;
  private stopped = false;
  private recovering = false;
  /** The radio's characteristics are found and listened to. */
  private ready = false;
  /** The radio has been usable once, so losing it is worth recovering from. */
  private established = false;
  /** The server has written on this socket, so what is read now reaches it. */
  private listening = false;
  /** The server has been told about this session. */
  private announced = false;
  private readonly id = crypto.randomUUID();
  // GATT allows one operation at a time.
  private gattQueue: Promise<unknown> = Promise.resolve();
  private draining: Promise<void> = Promise.resolve();
  private settle: ((connected: boolean) => void) | null = null;

  constructor(
    private readonly device: Device,
    /** The session this one takes over from, which the server still holds. */
    private readonly replaces: string | null
  ) {
    device.addEventListener('gattserverdisconnected', this.onRadioLost);
  }

  /** The session the server knows this tab by. */
  get serverSession(): string | null {
    return this.announced ? this.id : this.replaces;
  }

  private get name(): string {
    return this.device.name || 'radio';
  }

  /** Resolves once the server says whether it could use the radio. */
  async start(): Promise<boolean> {
    const answer = new Promise<boolean>((resolve) => {
      this.settle = resolve;
    });
    try {
      await this.openRadio();
      await this.openSocket();
    } catch (err) {
      // Once under way, recover() is what deals with a drop.
      if (!this.stopped && !this.recovering) this.end(errorText(err));
    }
    return answer;
  }

  /** The user is done: the server returns to its own radio at once. */
  stop() {
    const held = this.serverSession;
    this.close();
    if (held) releaseOnServer(held);
  }

  /** Let go of the radio without telling the server anything. */
  close() {
    this.stopped = true;
    this.device.removeEventListener('gattserverdisconnected', this.onRadioLost);
    this.socket?.close();
    this.socket = null;
    // Also while still connecting: this is what aborts the attempt.
    this.device.gatt.disconnect();
    this.answer(false);
  }

  private end(error: string | null) {
    this.close();
    if (session !== this) return;
    session = null;
    // Failed before reaching the server, which still waits for the radio we left.
    if (!this.announced && this.replaces) releaseOnServer(this.replaces);
    setState({ ...IDLE, error });
  }

  private answer(connected: boolean) {
    this.settle?.(connected);
    this.settle = null;
  }

  private gatt<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.gattQueue.then(operation);
    this.gattQueue = result.catch(() => {});
    return result;
  }

  private connectGatt(): Promise<Gatt> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.device.gatt.disconnect();
        reject(new Error('The radio did not answer.'));
      }, GATT_TIMEOUT_MS);
      this.device.gatt
        .connect()
        .then(resolve, reject)
        .finally(() => clearTimeout(timer));
    });
  }

  private async openRadio() {
    this.ready = false;
    const gatt = await this.connectGatt();
    if (this.stopped) {
      gatt.disconnect();
      throw new Error('Stopped');
    }
    this.gattQueue = Promise.resolve();

    let uuids: typeof MESHCORE | typeof MESHTASTIC = MESHCORE;
    let service: Service;
    try {
      service = await gatt.getPrimaryService(MESHCORE.service);
      this.protocol = 'meshcore';
    } catch {
      try {
        service = await gatt.getPrimaryService(MESHTASTIC.service);
      } catch {
        throw new Error('This device is not a MeshCore or Meshtastic radio.');
      }
      uuids = MESHTASTIC;
      this.protocol = 'meshtastic';
    }

    this.toRadio = await service.getCharacteristic(uuids.toRadio);
    this.fromRadio = await service.getCharacteristic(uuids.fromRadio);
    if (this.protocol === 'meshcore') {
      this.fromRadio.addEventListener('characteristicvaluechanged', this.onFrame);
      await this.subscribe(this.fromRadio);
    } else {
      const fromNum = await service.getCharacteristic(MESHTASTIC.fromNum);
      fromNum.addEventListener('characteristicvaluechanged', this.onFramesWaiting);
      await this.subscribe(fromNum);
    }
    if (!gatt.connected) throw new Error('The radio disconnected.');
    this.ready = true;
    this.established = true;
  }

  /** The first subscription can fail while the system is still pairing. */
  private async subscribe(characteristic: Characteristic) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.gatt(() => characteristic.startNotifications());
        return;
      } catch (err) {
        if (attempt >= SUBSCRIBE_ATTEMPTS || this.stopped) throw err;
        await delay(RETRY_MS);
      }
    }
  }

  private openSocket(): Promise<void> {
    // The user may have stopped while the radio was still pairing.
    if (this.stopped) return Promise.reject(new Error('Stopped'));
    const base = new URL('./api/radio/connection/browser', window.location.href);
    const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${scheme}//${base.host}${base.pathname}`);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    this.listening = false;

    return new Promise((resolve, reject) => {
      let opened = false;
      socket.onopen = () => {
        opened = true;
        socket.send(
          JSON.stringify({
            type: 'hello',
            protocol: this.protocol,
            name: this.name,
            session: this.id,
          })
        );
        this.announced = true;
        setState({ phase: 'connecting', error: null });
        resolve();
      };
      socket.onmessage = (event: MessageEvent) => {
        if (typeof event.data === 'string') {
          this.onStatus(event.data);
          return;
        }
        this.listening = true;
        void this.write(new Uint8Array(event.data as ArrayBuffer));
      };
      socket.onclose = (event: CloseEvent) => {
        // Settled first: nothing else would, for a socket we closed ourselves.
        if (!opened) reject(new Error('Could not reach the server.'));
        if (this.stopped || this.socket !== socket) return;
        this.socket = null;
        if (event.code === RELEASED_CODE || REFUSED_CODES.includes(event.code)) {
          const reason = event.reason || 'The server stopped using this radio.';
          toast.info('Browser radio released', { description: reason });
          this.end(reason);
        } else if (opened) {
          void this.recover();
        }
      };
    });
  }

  private onStatus(text: string) {
    const status = JSON.parse(text) as { type: string; connected: boolean; error: string | null };
    if (status.type !== 'status') return;
    // The server keeps trying over this link, so it stays up either way.
    setState({ phase: 'active', error: status.connected ? null : status.error });
    this.answer(status.connected);
  }

  private async write(frame: Uint8Array) {
    try {
      await this.gatt(async () => this.toRadio?.writeValueWithResponse(frame));
    } catch (err) {
      console.warn('Write to the radio failed', err);
      this.device.gatt.disconnect();
      return;
    }
    // A Meshtastic reply may be queued without a new notification.
    if (this.protocol === 'meshtastic') await this.drain();
  }

  private relay(frame: Uint8Array) {
    if (frame.length && this.socket?.readyState === WebSocket.OPEN) this.socket.send(frame);
  }

  private onFrame = (event: Event) => {
    const value = (event.target as Characteristic).value;
    if (value) this.relay(bytesOf(value));
  };

  private onFramesWaiting = () => {
    void this.drain();
  };

  /** Read a Meshtastic node's queue until it is empty, one reader at a time. */
  private drain(): Promise<void> {
    this.draining = this.draining.then(async () => {
      try {
        // Reading takes a packet off the node, so only while the server can take it.
        while (
          !this.stopped &&
          this.listening &&
          this.socket?.readyState === WebSocket.OPEN &&
          this.device.gatt.connected
        ) {
          const value = await this.gatt(async () => this.fromRadio?.readValue());
          if (!value?.byteLength) return;
          this.relay(bytesOf(value));
        }
      } catch (err) {
        console.warn('Read from the radio failed', err);
      }
    });
    return this.draining;
  }

  private onRadioLost = () => {
    // Before the radio was ever usable, start() reports what went wrong.
    if (this.stopped || !this.established) return;
    this.ready = false;
    setState({ phase: 'waiting' });
    // A dropped socket makes the server wait for us before changing radio.
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    void this.recover();
  };

  /** Bring back whichever side dropped, for as long as the server waits. */
  private async recover() {
    if (this.recovering) return;
    this.recovering = true;
    this.answer(false);
    setState({ phase: 'waiting' });
    const deadline = Date.now() + GIVE_UP_MS;
    while (!this.stopped) {
      await delay(RETRY_MS);
      if (this.stopped) break;
      try {
        if (!this.ready || !this.device.gatt.connected) await this.openRadio();
        await this.openSocket();
        break;
      } catch (err) {
        if (Date.now() >= deadline) {
          toast.error('Lost the browser radio', { description: errorText(err) });
          this.end(errorText(err));
        }
      }
    }
    this.recovering = false;
  }
}

/**
 * Ask the user for a radio and lend it to the server. Must be called from a
 * click. Resolves to whether the server connected to it.
 */
export async function connectBrowserRadio(): Promise<boolean> {
  const api = bluetooth();
  if (!api) return false;
  setState({ error: null });
  let device: Device;
  try {
    device = await api.requestDevice({
      filters: [
        { services: [MESHCORE.service] },
        { services: [MESHTASTIC.service] },
        { namePrefix: 'MeshCore' },
        { namePrefix: 'Meshtastic' },
      ],
      optionalServices: [MESHCORE.service, MESHTASTIC.service],
    });
  } catch (err) {
    // Closing the chooser is not a failure.
    if ((err as { name?: string }).name !== 'NotFoundError') setState({ error: errorText(err) });
    return false;
  }
  // Not stopped on the server: it would return to its own radio just to leave it again.
  const replaces = session?.serverSession ?? null;
  session?.close();
  session = new Session(device, replaces);
  setState({ phase: 'connecting', name: device.name || 'radio', error: null });
  return session.start();
}

export function stopBrowserRadio(): void {
  session?.stop();
  session = null;
  setState(IDLE);
}
