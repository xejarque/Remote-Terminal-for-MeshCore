import { useCallback, useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { api } from '../api';
import type {
  DiscoveredRadio,
  HealthStatus,
  RadioConnection,
  RadioConnectionChange,
  RadioConnectionRequest,
  RadioScanResult,
  ScanKind,
} from '../types';
import {
  browserRadioSupport,
  connectBrowserRadio,
  getBrowserRadioState,
  stopBrowserRadio,
  subscribeBrowserRadio,
  type BrowserRadioSupport,
} from '../utils/browserRadio';
import { setSwitchingConnection } from '../utils/connectionSwitch';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { toast } from './ui/sonner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';

interface ConnectionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  health: HealthStatus | null;
}

type Scans = Partial<Record<ScanKind, RadioScanResult>>;
type Progress = NonNullable<RadioConnection['progress']>;

const PROGRESS_TEXT: Record<Progress, string> = {
  searching: 'Looking for the radio...',
  connecting: 'Connecting to the radio...',
  pairing:
    'Pairing. The first time, macOS asks for the PIN in a window on the server computer. ' +
    'It can take more than a minute to appear: keep waiting and type the PIN there.',
  syncing: 'Connected. Loading contacts and channels... Changing radio waits for this to finish.',
};
const PROGRESS_POLL_MS = 1000;

/** What the attempt in progress is doing, and for how long it has been at it. */
function ConnectionProgress({ step }: { step: Progress | null }) {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - started) / 1000)),
      1000
    );
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="space-y-1 rounded-md border border-warning/30 bg-warning/10 px-3 py-2">
      <p className="text-sm" role="status">
        {step ? PROGRESS_TEXT[step] : 'Connecting... this can take a while.'}
      </p>
      <p className="text-xs text-muted-foreground">{seconds} s</p>
    </div>
  );
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Request failed';
}

function toRequest(radio: DiscoveredRadio, blePin: string): RadioConnectionRequest {
  if (radio.type === 'serial') {
    return { type: 'serial', serial_port: radio.serial_port, protocol: radio.protocol };
  }
  if (radio.type === 'tcp') {
    return {
      type: 'tcp',
      tcp_host: radio.tcp_host,
      tcp_port: radio.tcp_port,
      protocol: radio.protocol,
    };
  }
  return {
    type: 'ble',
    ble_address: radio.ble_address,
    ble_pin: blePin,
    protocol: radio.protocol,
  };
}

interface RadioListProps {
  result: RadioScanResult | undefined;
  scanning: boolean;
  busy: boolean;
  emptyText: string;
  onConnect: (radio: DiscoveredRadio) => void;
}

function RadioList({ result, scanning, busy, emptyText, onConnect }: RadioListProps) {
  if (scanning) {
    return (
      <p className="py-2 text-sm text-muted-foreground" role="status">
        Searching...
      </p>
    );
  }
  if (!result) return null;

  return (
    <div className="space-y-2">
      {result.reason && <p className="text-sm text-warning">{result.reason}</p>}
      {result.devices.length === 0 ? (
        result.available &&
        !result.reason && <p className="text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="max-h-56 space-y-1 overflow-y-auto">
          {result.devices.map((radio) => (
            <li
              key={`${radio.type}:${radio.detail}`}
              className="flex items-center gap-2 rounded-md border border-border px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{radio.label}</p>
                <p className="truncate font-mono text-[0.6875rem] text-muted-foreground">
                  {radio.detail}
                  {radio.rssi !== null && ` · ${radio.rssi} dBm`}
                </p>
              </div>
              {radio.current ? (
                <span className="text-xs text-status-connected">In use</span>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  aria-label={`Connect to ${radio.label}`}
                  onClick={() => onConnect(radio)}
                >
                  Connect
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const UNSUPPORTED_TEXT: Record<Exclude<BrowserRadioSupport, 'ok'>, string> = {
  insecure:
    'Browsers only allow Bluetooth over HTTPS or on localhost. Open RemoteTerm that way to use this.',
  unsupported:
    'This browser has no Web Bluetooth. Use Chrome or Edge, on a computer or an Android phone.',
};

/** The radio near the person using the app, lent to the server. */
function BrowserRadio({ busy, onConnected }: { busy: boolean; onConnected: () => void }) {
  const radio = useSyncExternalStore(subscribeBrowserRadio, getBrowserRadioState);
  const support = browserRadioSupport();

  if (support !== 'ok') {
    return <p className="text-sm text-warning">{UNSUPPORTED_TEXT[support]}</p>;
  }

  const choose = async () => {
    setSwitchingConnection(true);
    try {
      if (await connectBrowserRadio()) onConnected();
    } finally {
      setSwitchingConnection(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Keep this tab open: the server only has the radio while it is. If the tab goes away, the
        server waits two minutes and returns to its own radio. Everyone using this server shares it.
      </p>
      {radio.phase !== 'idle' && (
        <p className="text-sm" role="status">
          {radio.phase === 'active' && `Lending ${radio.name} to the server.`}
          {radio.phase === 'connecting' && `Connecting to ${radio.name}...`}
          {radio.phase === 'waiting' && `Lost ${radio.name}. Trying to get it back...`}
        </p>
      )}
      {radio.error && (
        <p className="text-sm text-destructive" role="alert">
          {radio.error}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy || radio.phase === 'connecting'}
          onClick={choose}
        >
          Choose a radio
        </Button>
        {radio.phase !== 'idle' && (
          <Button type="button" variant="outline" onClick={stopBrowserRadio}>
            Stop using it
          </Button>
        )}
      </div>
    </div>
  );
}

export function ConnectionDialog({ open, onOpenChange, health }: ConnectionDialogProps) {
  const [tab, setTab] = useState<ScanKind>('usb');
  const [connection, setConnection] = useState<RadioConnection | null>(null);
  const [scans, setScans] = useState<Scans>({});
  const [scanning, setScanning] = useState<Partial<Record<ScanKind, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blePin, setBlePin] = useState('');
  const [bleSide, setBleSide] = useState<'server' | 'browser'>('server');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('5000');
  const [subnet, setSubnet] = useState('');

  const scan = useCallback(async (kind: ScanKind, network?: string) => {
    setScanning((prev) => ({ ...prev, [kind]: true }));
    let result: RadioScanResult;
    try {
      result = await api.scanForRadios(kind, network);
    } catch (err) {
      result = { available: false, reason: errorText(err), subnet: null, devices: [] };
    }
    setScans((prev) => ({ ...prev, [kind]: result }));
    setScanning((prev) => ({ ...prev, [kind]: false }));
  }, []);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setScans({});
    const lending = getBrowserRadioState().phase !== 'idle';
    setTab(lending ? 'ble' : 'usb');
    setBleSide(lending ? 'browser' : 'server');
    void scan('usb');
    api
      .getRadioConnection()
      .then((current) => {
        setConnection(current);
        setHost(current.tcp_host);
        setPort(String(current.tcp_port));
      })
      .catch((err) => setError(errorText(err)));
  }, [open, scan]);

  const connected = health?.radio_connected ?? false;
  const initializing = health?.radio_initializing ?? false;
  const watching = open && (busy || !connected || initializing);

  // The request only answers at the end, so the step is asked for separately.
  // This also shows attempts the server started on its own.
  useEffect(() => {
    if (!watching) {
      setStep(null);
      return;
    }
    const timer = window.setInterval(() => {
      api
        .getRadioConnection()
        .then((current) => setStep(current.progress ?? null))
        .catch(() => {});
    }, PROGRESS_POLL_MS);
    return () => window.clearInterval(timer);
  }, [watching]);

  const changeTab = (value: string) => {
    const kind = value as ScanKind;
    setTab(kind);
    // A network scan probes other hosts, so it only runs on request.
    if (kind === 'ble' && !scans.ble && !scanning.ble) void scan('ble');
  };

  const change = async (action: () => Promise<RadioConnectionChange>) => {
    setBusy(true);
    setError(null);
    setSwitchingConnection(true);
    try {
      const result = await action();
      setConnection(result.connection);
      if (result.connected) {
        onOpenChange(false);
      } else {
        setError(result.error ?? 'Could not connect to the radio.');
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSwitchingConnection(false);
      setBusy(false);
    }
  };

  const connect = (request: RadioConnectionRequest) =>
    change(() => api.setRadioConnection(request));

  const retry = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.reconnectRadio();
      if (result.connected) {
        toast.success('Reconnected', { description: result.message });
        onOpenChange(false);
      } else {
        setError(result.message);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const connectToHost = (event: FormEvent) => {
    event.preventDefault();
    void connect({ type: 'tcp', tcp_host: host.trim(), tcp_port: Number(port) || 5000 });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* A shrinkable column, so long addresses truncate instead of widening the dialog. */}
      <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Connect to a radio</DialogTitle>
          <DialogDescription>
            Radios are searched from the computer running the server, unless you choose this
            browser&apos;s Bluetooth.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2 rounded-md border border-border px-3 py-2">
          <p className="min-w-0 flex-1 truncate text-sm">
            {connected
              ? `Connected: ${health?.connection_info ?? 'radio'}`
              : health?.connection_info
                ? `Not connected (last: ${health.connection_info})`
                : 'Not connected'}
          </p>
          {!connected && (
            <Button type="button" size="sm" disabled={busy || step !== null} onClick={retry}>
              Retry
            </Button>
          )}
        </div>

        {(busy || step) && <ConnectionProgress step={step} />}
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}

        <Tabs value={tab} onValueChange={changeTab}>
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="usb">USB</TabsTrigger>
            <TabsTrigger value="ble">Bluetooth</TabsTrigger>
            <TabsTrigger value="tcp">WiFi / network</TabsTrigger>
          </TabsList>

          <TabsContent value="usb" className="space-y-3">
            <RadioList
              result={scans.usb}
              scanning={!!scanning.usb}
              busy={busy}
              emptyText="No USB radios found."
              onConnect={(radio) => connect(toRequest(radio, blePin))}
            />
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={scanning.usb}
                onClick={() => scan('usb')}
              >
                Search again
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => connect({ type: 'serial', serial_port: '' })}
              >
                Auto-detect
              </Button>
            </div>
          </TabsContent>

          <TabsContent value="ble" className="space-y-3">
            <div className="flex gap-2" role="group" aria-label="Whose Bluetooth">
              {(['server', 'browser'] as const).map((side) => (
                <Button
                  key={side}
                  type="button"
                  size="sm"
                  variant={bleSide === side ? 'default' : 'outline'}
                  aria-pressed={bleSide === side}
                  onClick={() => {
                    setBleSide(side);
                    // The dialog can open on the browser's side, with nothing searched.
                    if (side === 'server' && !scans.ble && !scanning.ble) void scan('ble');
                  }}
                >
                  {side === 'server' ? "The server's" : "This browser's"}
                </Button>
              ))}
            </div>
            {bleSide === 'browser' ? (
              <BrowserRadio busy={busy} onConnected={() => onOpenChange(false)} />
            ) : (
              <>
                {connection?.system_pairing ? (
                  <p className="text-xs text-muted-foreground">
                    The first time, macOS asks for the PIN in its own window on the server computer.
                    It can take more than a minute to appear.
                  </p>
                ) : (
                  <div className="space-y-1">
                    <Label htmlFor="connection-ble-pin">Pairing PIN</Label>
                    <Input
                      id="connection-ble-pin"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder={connection?.has_ble_pin ? 'Saved for the current radio' : ''}
                      value={blePin}
                      onChange={(e) => setBlePin(e.target.value)}
                    />
                  </div>
                )}
                <RadioList
                  result={scans.ble}
                  scanning={!!scanning.ble}
                  busy={busy}
                  emptyText="No Bluetooth radios found. A radio already paired to another app is not listed."
                  onConnect={(radio) => connect(toRequest(radio, blePin))}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={scanning.ble}
                  onClick={() => scan('ble')}
                >
                  Search again
                </Button>
              </>
            )}
          </TabsContent>

          <TabsContent value="tcp" className="space-y-3">
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <Label htmlFor="connection-subnet">Network to scan</Label>
                <Input
                  id="connection-subnet"
                  placeholder={scans.tcp?.subnet ?? "The server's network"}
                  value={subnet}
                  onChange={(e) => setSubnet(e.target.value)}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={scanning.tcp}
                onClick={() => scan('tcp', subnet.trim())}
              >
                Scan
              </Button>
            </div>
            <RadioList
              result={scans.tcp}
              scanning={!!scanning.tcp}
              busy={busy}
              emptyText="No radios found. One already serving another app may not answer."
              onConnect={(radio) => connect(toRequest(radio, blePin))}
            />
            <form className="flex items-end gap-2" onSubmit={connectToHost}>
              <div className="min-w-0 flex-1 space-y-1">
                <Label htmlFor="connection-host">IP or host name</Label>
                <Input
                  id="connection-host"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                />
              </div>
              <div className="w-24 space-y-1">
                <Label htmlFor="connection-port">Port</Label>
                <Input
                  id="connection-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={busy || !host.trim()}>
                Connect
              </Button>
            </form>
          </TabsContent>
        </Tabs>

        {connection?.source === 'saved' && (
          <Button
            type="button"
            variant="link"
            className="h-auto justify-start p-0 text-xs"
            disabled={busy}
            onClick={() => change(api.resetRadioConnection)}
          >
            Forget this choice and use the server configuration
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
