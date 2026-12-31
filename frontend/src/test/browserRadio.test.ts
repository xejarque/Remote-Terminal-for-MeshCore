import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../api';

import {
  browserRadioSupport,
  connectBrowserRadio,
  getBrowserRadioState,
  stopBrowserRadio,
} from '../utils/browserRadio';

const NUS = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
const MT = '6ba1b218-15a8-461f-9fa8-5dcae273eafd';
const MT_TO = 'f75c76d2-129e-4dad-a1dd-7866124401e7';
const MT_FROM = '2c55e69e-4993-11ed-b878-0242ac120002';
const MT_NUM = 'ed9da18c-a800-4f66-a670-aa7547e34453';

/** The largest frame either protocol sends. */
const BIG = Uint8Array.from({ length: 512 }, (_, i) => i % 256);

class FakeCharacteristic extends EventTarget {
  value?: DataView;
  written: Uint8Array[] = [];
  queue: Uint8Array[] = [];
  busy = false;

  private async only<T>(result: T): Promise<T> {
    if (this.busy) throw new Error('GATT operation already in progress');
    this.busy = true;
    await Promise.resolve();
    this.busy = false;
    return result;
  }
  startNotifications = () => this.only(this);
  writeValueWithResponse = async (value: Uint8Array) => {
    await this.only(null);
    this.written.push(value);
  };
  readValue = () => {
    const next = this.queue.shift() ?? new Uint8Array();
    return this.only(new DataView(next.buffer));
  };
  notify(data: Uint8Array) {
    this.value = new DataView(data.slice().buffer);
    this.dispatchEvent(new Event('characteristicvaluechanged'));
  }
}

function fakeDevice(serviceUuid: string) {
  const uuids = serviceUuid === NUS ? [NUS_RX, NUS_TX] : [MT_TO, MT_FROM, MT_NUM];
  const chars = new Map(uuids.map((uuid) => [uuid, new FakeCharacteristic()]));
  const device = Object.assign(new EventTarget(), {
    name: 'MeshCore-Test',
    gatt: {
      connected: false,
      aborted: 0,
      async connect() {
        this.connected = true;
        return this;
      },
      disconnect() {
        this.aborted += 1;
        if (!this.connected) return;
        this.connected = false;
        device.dispatchEvent(new Event('gattserverdisconnected'));
      },
      async getPrimaryService(uuid: string) {
        if (uuid !== serviceUuid) throw new Error('No such service');
        return { getCharacteristic: async (id: string) => chars.get(id)! };
      },
    },
  });
  return { device, chars };
}

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  binaryType = '';
  sent: (string | Uint8Array)[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.();
    });
  }
  send(data: string | Uint8Array) {
    this.sent.push(data);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    // As a browser does: the event comes later, also for a socket still connecting.
    queueMicrotask(() => this.onclose?.({ code: 1005, reason: '' }));
  }
  answer(connected = true, error: string | null = null) {
    this.onmessage?.({ data: JSON.stringify({ type: 'status', connected, error }) });
  }
  serverCloses(code: number, reason = '') {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

async function lend(serviceUuid = NUS) {
  const fake = fakeDevice(serviceUuid);
  const requestDevice = vi.fn().mockResolvedValue(fake.device);
  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true,
    value: { requestDevice },
  });
  const result = connectBrowserRadio();
  await vi.advanceTimersByTimeAsync(0);
  const socket = FakeSocket.all[FakeSocket.all.length - 1];
  socket.answer();
  return { ...fake, socket, connected: await result };
}

const sessionOf = (socket: FakeSocket) => JSON.parse(socket.sent[0] as string).session as string;

function choose(device: unknown) {
  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true,
    value: { requestDevice: vi.fn().mockResolvedValue(device) },
  });
  return connectBrowserRadio();
}

describe('browser radio', () => {
  const released = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    released.mockReset();
    vi.spyOn(api, 'stopBrowserRadio').mockImplementation(async (session) => released(session));
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    stopBrowserRadio();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'bluetooth');
  });

  it('says hello and relays the largest frames both ways', async () => {
    const { chars, socket, connected } = await lend();

    chars.get(NUS_TX)!.notify(BIG);
    socket.onmessage?.({ data: BIG.slice().buffer });
    await vi.advanceTimersByTimeAsync(0);

    expect(connected).toBe(true);
    expect(socket.url).toMatch(/\/api\/radio\/connection\/browser$/);
    expect(JSON.parse(socket.sent[0] as string)).toEqual({
      type: 'hello',
      protocol: 'meshcore',
      name: 'MeshCore-Test',
      session: expect.any(String),
    });
    expect(socket.sent[1]).toEqual(BIG);
    expect(chars.get(NUS_RX)!.written).toEqual([BIG]);
  });

  it('writes one frame at a time, in order', async () => {
    const { chars, socket } = await lend();

    for (const byte of [1, 2, 3]) socket.onmessage?.({ data: Uint8Array.of(byte).buffer });
    await vi.advanceTimersByTimeAsync(0);

    expect(chars.get(NUS_RX)!.written.map((frame) => frame[0])).toEqual([1, 2, 3]);
  });

  it('empties a Meshtastic node queue when told there is something', async () => {
    const { chars, socket } = await lend(MT);
    socket.onmessage?.({ data: Uint8Array.of(0).buffer });
    await vi.advanceTimersByTimeAsync(0);
    chars.get(MT_FROM)!.queue.push(BIG.slice(), Uint8Array.of(7));

    chars.get(MT_NUM)!.notify(Uint8Array.of(1));
    await vi.advanceTimersByTimeAsync(0);

    expect(JSON.parse(socket.sent[0] as string).protocol).toBe('meshtastic');
    expect(socket.sent.slice(1)).toEqual([BIG, Uint8Array.of(7)]);
  });

  it('says why the server could not use the radio, and keeps lending it', async () => {
    const { socket } = await lend();

    socket.answer(false, 'The radio did not answer.');

    expect(getBrowserRadioState()).toMatchObject({
      phase: 'active',
      error: 'The radio did not answer.',
    });
  });

  it('leaves a Meshtastic node queue alone while the server cannot take it', async () => {
    const { chars, socket } = await lend(MT);
    socket.onmessage?.({ data: Uint8Array.of(0).buffer });
    await vi.advanceTimersByTimeAsync(0);
    socket.serverCloses(1012);
    chars.get(MT_FROM)!.queue.push(Uint8Array.of(7));

    chars.get(MT_NUM)!.notify(Uint8Array.of(1));
    await vi.advanceTimersByTimeAsync(3000);
    expect(chars.get(MT_FROM)!.queue).toHaveLength(1);

    const next = FakeSocket.all[1];
    next.onmessage?.({ data: Uint8Array.of(0).buffer });
    await vi.advanceTimersByTimeAsync(0);
    expect(next.sent.slice(1)).toEqual([Uint8Array.of(7)]);
  });

  it('comes back after the radio drops, as the same session', async () => {
    const { device, socket } = await lend();

    device.gatt.disconnect();
    expect(getBrowserRadioState().phase).toBe('waiting');
    await vi.advanceTimersByTimeAsync(3000);

    expect(released).not.toHaveBeenCalled();
    expect(FakeSocket.all).toHaveLength(2);
    expect(sessionOf(FakeSocket.all[1])).toBe(sessionOf(socket));
    expect(device.gatt.connected).toBe(true);
  });

  it('reopens the socket when the server drops it', async () => {
    const { socket } = await lend();

    socket.serverCloses(1012);
    await vi.advanceTimersByTimeAsync(3000);

    expect(FakeSocket.all).toHaveLength(2);
    expect(getBrowserRadioState().phase).toBe('connecting');
  });

  it('lets go when another radio is chosen', async () => {
    const { device, socket } = await lend();

    socket.serverCloses(4000, 'Another radio was chosen');
    await vi.advanceTimersByTimeAsync(10_000);

    expect(device.gatt.connected).toBe(false);
    expect(FakeSocket.all).toHaveLength(1);
    expect(getBrowserRadioState()).toMatchObject({
      phase: 'idle',
      error: 'Another radio was chosen',
    });
  });

  it('tells the server when the user stops', async () => {
    const { device, socket } = await lend();

    stopBrowserRadio();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(released).toHaveBeenCalledWith(sessionOf(socket));
    expect(device.gatt.connected).toBe(false);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('tells the server even when stopped while looking for the radio', async () => {
    const { device, socket } = await lend();
    device.gatt.disconnect();

    stopBrowserRadio();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(released).toHaveBeenCalledWith(sessionOf(socket));
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('recovers when the radio drops while the socket is still opening', async () => {
    const { device } = fakeDevice(NUS);
    const result = choose(device);
    // Up to the socket existing, but before it opens.
    while (FakeSocket.all.length === 0) await Promise.resolve();

    device.gatt.disconnect();
    await vi.advanceTimersByTimeAsync(3000);

    await expect(result).resolves.toBe(false);
    expect(FakeSocket.all).toHaveLength(2);
    expect(getBrowserRadioState().phase).toBe('connecting');
  });

  it('gives the server back its radio when the replacement fails', async () => {
    const { socket } = await lend();
    const other = fakeDevice('0000180f-0000-1000-8000-00805f9b34fb');

    await expect(choose(other.device)).resolves.toBe(false);

    expect(released).toHaveBeenCalledWith(sessionOf(socket));
    expect(getBrowserRadioState().error).toMatch(/not a MeshCore or Meshtastic radio/);
  });

  it('gives up on a radio that never answers the connection', async () => {
    const { device } = fakeDevice(NUS);
    device.gatt.connect = () => new Promise(() => {});
    const result = choose(device);

    await vi.advanceTimersByTimeAsync(30_000);

    await expect(result).resolves.toBe(false);
    expect(device.gatt.aborted).toBeGreaterThan(0);
    expect(getBrowserRadioState()).toMatchObject({
      phase: 'idle',
      error: 'The radio did not answer.',
    });
  });

  it('aborts a pending connection when stopped', async () => {
    const { device } = fakeDevice(NUS);
    device.gatt.connect = () => new Promise(() => {});
    void choose(device);
    await vi.advanceTimersByTimeAsync(0);

    stopBrowserRadio();

    expect(device.gatt.aborted).toBeGreaterThan(0);
  });

  it('opens nothing when stopped while the radio is still pairing', async () => {
    const { device, chars } = fakeDevice(NUS);
    let paired = () => {};
    chars.get(NUS_TX)!.startNotifications = () =>
      new Promise((resolve) => {
        paired = () => resolve(chars.get(NUS_TX)!);
      });
    Object.defineProperty(navigator, 'bluetooth', {
      configurable: true,
      value: { requestDevice: vi.fn().mockResolvedValue(device) },
    });
    const result = connectBrowserRadio();
    await vi.advanceTimersByTimeAsync(0);

    stopBrowserRadio();
    paired();
    await vi.advanceTimersByTimeAsync(0);

    await expect(result).resolves.toBe(false);
    expect(FakeSocket.all).toHaveLength(0);
    expect(getBrowserRadioState()).toMatchObject({ phase: 'idle', error: null });
  });

  it('treats a closed chooser as nothing happening', async () => {
    Object.defineProperty(navigator, 'bluetooth', {
      configurable: true,
      value: { requestDevice: vi.fn().mockRejectedValue({ name: 'NotFoundError' }) },
    });

    await expect(connectBrowserRadio()).resolves.toBe(false);
    expect(getBrowserRadioState()).toMatchObject({ phase: 'idle', error: null });
  });

  it('tells apart a page that is not secure from a browser without Bluetooth', () => {
    expect(browserRadioSupport()).toBe('unsupported');
    vi.stubGlobal('isSecureContext', false);
    expect(browserRadioSupport()).toBe('insecure');
  });
});
