import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from '../components/ui/sonner';
import type { HealthStatus } from '../types';
import { firmwareApi, type FirmwareCommand, type SettingValue } from './api';
import { BackupPanel } from './BackupPanel';
import { CommandGroups } from './CommandGroups';
import { InstancesPanel } from './InstanceSwitcher';
import { UpdateNotice } from './UpdateNotice';
import { FirmwareConsole } from './FirmwareConsole';
import { setLang, useLang, type Lang } from './i18n';
import { MeshtacorePanels } from './MeshtacorePanels';
import { MeshtacoreRemote } from './MeshtacoreRemote';
import { MtChannelsPanel } from './MtChannelsPanel';

const READ_BATCH = 40;
// Managed by the Meshtastic channel panel instead.
const HIDDEN = new Set(['mt.channel', 'mt.channel.add', 'mt.channel.remove']);

// The user confirms an export or a restore as a whole, so its commands go confirmed.
const localCli = async (command: string) => (await firmwareApi.cli(command, true)).reply;

export function SettingsFirmwareSection({
  health,
  className,
}: {
  health: HealthStatus | null;
  className?: string;
}) {
  const { lang, t } = useLang();
  const capabilities = health?.radio_firmware?.capabilities ?? [];
  const hasCli = health?.radio_connected === true && capabilities.includes('local_cli');
  const [commands, setCommands] = useState<FirmwareCommand[]>([]);
  const [values, setValues] = useState<Record<string, SettingValue>>({});
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const kind = health?.radio_firmware?.kind;
  const isMeshtacore = kind === 'meshtacore';

  useEffect(() => {
    if (!hasCli) return;
    let cancelled = false;
    firmwareApi
      .catalog()
      .then((catalog) => !cancelled && setCommands(catalog.commands))
      .catch((err: Error) => toast.error(err.message));
    return () => {
      cancelled = true;
    };
  }, [hasCli, health?.radio_firmware?.kind]);

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, []);

  const read = useCallback(
    (targets: FirmwareCommand[]) =>
      run(async () => {
        const ids = targets.filter((c) => c.read).map((c) => c.id);
        for (let i = 0; i < ids.length; i += READ_BATCH) {
          const result = await firmwareApi.readSettings(ids.slice(i, i + READ_BATCH));
          setValues((prev) => ({ ...prev, ...result.values }));
        }
      }),
    [run]
  );

  const write = useCallback(
    (command: FirmwareCommand, input: Record<string, string>) => {
      const danger = command.risk === 'danger';
      if (danger && !window.confirm(`${command.title[lang]}\n\n${t('confirmDanger')}`)) return;
      void run(async () => {
        const result = await firmwareApi.writeSetting(command.id, input, danger);
        setReplies((prev) => ({ ...prev, [command.id]: result.reply }));
        if (result.ok) toast.success(`${command.title[lang]}: ${t('applied')}`);
        else toast.error(t('failed'), { description: result.reply });
      });
    },
    [lang, t, run]
  );

  const visible = useMemo(() => commands.filter((c) => !HIDDEN.has(c.id)), [commands]);

  return (
    <div className={className}>
      <label className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
        {t('language')}
        <select
          className="rounded-md border border-input bg-background px-2 py-1 text-xs"
          value={lang}
          onChange={(e) => setLang(e.target.value as Lang)}
        >
          <option value="es">Español</option>
          <option value="en">English</option>
        </select>
      </label>
      {!hasCli ? (
        <p className="rounded-md border border-input bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
          {t('noCli')}
        </p>
      ) : (
        <>
          {kind && kind !== 'meshcore' && (
            <UpdateNotice
              kind={kind}
              version={health?.radio_device_info?.firmware_version ?? null}
            />
          )}
          {capabilities.includes('mt_channels') && <MtChannelsPanel />}
          <FirmwareConsole commands={commands} extraSuggestions={suggestions} />
          <h4 className="text-sm font-semibold">{t('settings')}</h4>
          {isMeshtacore ? (
            <>
              <MeshtacoreRemote />
              <MeshtacorePanels onCommands={setSuggestions} />
            </>
          ) : (
            <CommandGroups
              commands={visible}
              values={values}
              replies={replies}
              busy={busy}
              onRead={read}
              onWrite={write}
            />
          )}
          {kind === 'zephtacore' && <BackupPanel cli={localCli} />}
        </>
      )}
      <InstancesPanel />
    </div>
  );
}
