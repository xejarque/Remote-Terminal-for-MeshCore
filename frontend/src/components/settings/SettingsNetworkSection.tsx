import { useEffect, useState } from 'react';

import { api } from '../../api';
import { cn } from '../../lib/utils';
import { refreshNetworkStatus, useNetworkStatus } from '../../stores/networkStore';
import {
  CONTACT_TYPE_REPEATER,
  CONTACT_TYPE_ROOM,
  type Contact,
  type NetworkSettings,
} from '../../types';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Separator } from '../ui/separator';
import { toast } from '../ui/sonner';

const STATUS_REFRESH_MS = 10_000;
const MAX_ALERTS = 20;
const MAX_ALERT_HOURS = 168;

function StatusRow({
  label,
  ok,
  text,
  error,
}: {
  label: string;
  ok: boolean | null;
  text: string;
  error?: string | null;
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="truncate">{label}</span>
        <span className="flex flex-shrink-0 items-center gap-2 text-muted-foreground">
          <span
            className={cn(
              'h-2 w-2 rounded-full',
              ok === null ? 'bg-muted-foreground' : ok ? 'bg-status-connected' : 'bg-destructive'
            )}
            aria-hidden="true"
          />
          {text}
        </span>
      </div>
      {error && <p className="text-xs text-destructive break-words">{error}</p>}
    </div>
  );
}

export function SettingsNetworkSection({
  contacts = [],
  className,
}: {
  contacts?: Contact[];
  className?: string;
}) {
  const status = useNetworkStatus();
  const [settings, setSettings] = useState<NetworkSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [alertKey, setAlertKey] = useState('');
  const [alertHours, setAlertHours] = useState('6');

  useEffect(() => {
    let cancelled = false;
    api
      .getNetworkSettings()
      .then((loaded) => {
        if (cancelled) return;
        setSettings(loaded);
        setUrl(loaded.analyzer_url);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Unknown error');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void refreshNetworkStatus();
    const timer = setInterval(() => void refreshNetworkStatus(), STATUS_REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  const save = async (update: Partial<NetworkSettings>): Promise<boolean> => {
    setSaving(true);
    try {
      const saved = await api.updateNetworkSettings(update);
      setSettings(saved);
      if (update.analyzer_url !== undefined) setUrl(saved.analyzer_url);
      await refreshNetworkStatus();
      return true;
    } catch (err) {
      toast.error('Failed to save network settings', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  if (!settings) {
    return (
      <div className={className}>
        <p className="text-sm text-muted-foreground">
          {loadError ? `Network settings are not available: ${loadError}` : 'Loading...'}
        </p>
      </div>
    );
  }

  const contactName = (key: string) =>
    contacts.find((c) => c.public_key.toLowerCase() === key)?.name || key.slice(0, 12);
  const alertCandidates = contacts
    .filter(
      (c) =>
        (c.type === CONTACT_TYPE_REPEATER || c.type === CONTACT_TYPE_ROOM) &&
        !c.is_meshtastic &&
        c.public_key.length === 64 &&
        !settings.alerts.some((alert) => alert.public_key === c.public_key.toLowerCase())
    )
    .sort((a, b) => (a.name ?? a.public_key).localeCompare(b.name ?? b.public_key));
  const hours = Number(alertHours);
  const validHours = Number.isInteger(hours) && hours >= 1 && hours <= MAX_ALERT_HOURS;

  const addAlert = async () => {
    const alert = { public_key: alertKey.toLowerCase(), hours };
    if (await save({ alerts: [...settings.alerts, alert] })) setAlertKey('');
  };

  return (
    <div className={className}>
      <div className="space-y-3">
        <h3 className="text-base font-semibold tracking-tight">Network Analyzer</h3>
        <p className="text-[0.8125rem] text-muted-foreground">
          See what the rest of the mesh heard: who received a packet, by which route, and messages
          your radio missed. This uses a CoreScope analyzer fed by the community&apos;s observers.
        </p>
        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.enabled}
            disabled={saving}
            // The address goes along so an unsaved edit is never silently ignored
            onChange={(e) => void save({ enabled: e.target.checked, analyzer_url: url })}
            className="w-4 h-4 rounded border-input accent-primary"
          />
          <span className="text-sm">Use the network analyzer</span>
        </label>
        <div className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-[0.8125rem] text-warning">
          Privacy: while this is on, RemoteTerm looks up the messages you send as soon as they are
          on screen, direct messages included, as well as any packet you open. That tells the
          analyzer&apos;s operator which packets interest you. Message text and encryption keys are
          never sent; a node&apos;s public key is, when you ask about that node.
        </div>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ analyzer_url: url }).then(
              (ok) => ok && toast.success('Analyzer URL saved')
            );
          }}
        >
          <Label htmlFor="network-analyzer-url">Analyzer URL</Label>
          <div className="flex gap-2">
            <Input
              id="network-analyzer-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            <Button
              type="submit"
              variant="outline"
              disabled={saving || url === settings.analyzer_url}
            >
              Save
            </Button>
          </div>
          <p className="text-[0.8125rem] text-muted-foreground">
            Leave blank to go back to the default.
          </p>
        </form>
      </div>

      <Separator />

      <div className="space-y-3">
        <h3 className="text-base font-semibold tracking-tight">Status</h3>
        <div className="rounded-md border border-border bg-muted/30 p-3 space-y-2">
          {!status ? (
            <p className="text-sm text-muted-foreground">Status is not available.</p>
          ) : (
            <>
              <StatusRow
                label="Analyzer"
                ok={status.enabled ? status.analyzer_reachable : null}
                text={
                  !status.enabled
                    ? 'Off'
                    : status.analyzer_reachable === null
                      ? 'Unknown'
                      : status.analyzer_reachable
                        ? 'Reachable'
                        : 'Not reachable'
                }
              />
              {status.mqtt_sources.map((source, index) => (
                <StatusRow
                  key={`${source.name}-${index}`}
                  label={source.name}
                  ok={source.connected}
                  text={`${source.connected ? 'Connected' : 'Disconnected'} · ${source.received.toLocaleString()} received`}
                  error={source.error}
                />
              ))}
            </>
          )}
        </div>
        <p className="text-[0.8125rem] text-muted-foreground">
          Observations can also come straight from an MQTT broker: turn on &ldquo;Receive network
          observations&rdquo; in a Community MQTT integration under MQTT &amp; Automation.
        </p>
      </div>

      <Separator />

      <div className="space-y-3">
        <h3 className="text-base font-semibold tracking-tight">Node Silence Alerts</h3>
        <p className="text-[0.8125rem] text-muted-foreground">
          Get a notification when no observer has heard a repeater or room server for a while, and
          another when it is back. Sent through your Apprise integrations and Web Push.
        </p>
        {!settings.enabled && settings.alerts.length > 0 && (
          <p className="text-xs text-warning">Alerts are paused while the analyzer is off.</p>
        )}
        {settings.alerts.length > 0 && (
          <ul className="rounded-md border border-border divide-y divide-border">
            {settings.alerts.map((alert) => (
              <li
                key={alert.public_key}
                className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
              >
                <span className="truncate" title={alert.public_key}>
                  {contactName(alert.public_key)}
                </span>
                <span className="flex flex-shrink-0 items-center gap-3">
                  <span className="text-xs text-muted-foreground">silent for {alert.hours} h</span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={saving}
                    aria-label={`Remove alert for ${contactName(alert.public_key)}`}
                    onClick={() =>
                      void save({
                        alerts: settings.alerts.filter((a) => a.public_key !== alert.public_key),
                      })
                    }
                  >
                    Remove
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {settings.alerts.length >= MAX_ALERTS ? (
          <p className="text-xs text-muted-foreground">
            You have reached the limit of {MAX_ALERTS} alerts.
          </p>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-40 flex-1 space-y-1">
              <Label htmlFor="network-alert-node" className="text-xs text-muted-foreground">
                Repeater or room server
              </Label>
              <select
                id="network-alert-node"
                value={alertKey}
                onChange={(e) => setAlertKey(e.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="">Select a node...</option>
                {alertCandidates.map((c) => (
                  <option key={c.public_key} value={c.public_key}>
                    {c.name || c.public_key.slice(0, 12)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="network-alert-hours" className="text-xs text-muted-foreground">
                Silent for (hours)
              </Label>
              <Input
                id="network-alert-hours"
                type="number"
                min="1"
                max={MAX_ALERT_HOURS}
                value={alertHours}
                onChange={(e) => setAlertHours(e.target.value)}
                className="w-24"
              />
            </div>
            <Button
              variant="outline"
              disabled={saving || !alertKey || !validHours}
              onClick={() => void addAlert()}
            >
              Add alert
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
