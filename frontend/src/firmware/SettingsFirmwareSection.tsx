import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { toast } from '../components/ui/sonner';
import type { HealthStatus } from '../types';
import { firmwareApi, type FirmwareCommand, type SettingValue } from './api';
import { CommandRow } from './CommandRow';
import { FirmwareConsole } from './FirmwareConsole';
import { isStringKey, setLang, useLang, type Lang } from './i18n';
import { MeshtacorePanels } from './MeshtacorePanels';
import { MtChannelsPanel } from './MtChannelsPanel';

const READ_BATCH = 40;
// Managed by the Meshtastic channel panel instead.
const HIDDEN = new Set(['mt.channel', 'mt.channel.add', 'mt.channel.remove']);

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
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const isMeshtacore = health?.radio_firmware?.kind === 'meshtacore';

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

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const result = new Map<string, FirmwareCommand[]>();
    for (const command of commands) {
      if (HIDDEN.has(command.id)) continue;
      const text = `${command.id} ${command.title[lang]} ${command.help[lang]}`.toLowerCase();
      if (needle && !text.includes(needle)) continue;
      result.set(command.group, [...(result.get(command.group) ?? []), command]);
    }
    return result;
  }, [commands, query, lang]);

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
          {capabilities.includes('mt_channels') && <MtChannelsPanel />}
          <FirmwareConsole commands={commands} extraSuggestions={suggestions} />
          <h4 className="text-sm font-semibold">{t('settings')}</h4>
          {isMeshtacore ? (
            <MeshtacorePanels onCommands={setSuggestions} />
          ) : (
            <Input
              aria-label={t('search')}
              placeholder={t('search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          {[...groups].map(([group, entries]) => {
            const key = `group_${group}`;
            const label = isStringKey(key) ? t(key) : group;
            const expanded = open === group || query.trim() !== '';
            return (
              <div key={group} className="rounded-md border border-input">
                <button
                  type="button"
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-sm font-medium hover:bg-muted/40"
                  aria-expanded={expanded}
                  onClick={() => setOpen(open === group ? null : group)}
                >
                  <span>{label}</span>
                  <span className="text-xs text-muted-foreground">{entries.length}</span>
                </button>
                {expanded && (
                  <div className="border-t border-input px-3 py-2">
                    {entries.some((c) => c.kind === 'setting') && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          read(entries.filter((c) => c.kind === 'setting' && !c.secret))
                        }
                      >
                        {t('readAll')}
                      </Button>
                    )}
                    {entries.map((command) => (
                      <CommandRow
                        key={command.id}
                        command={command}
                        current={values[command.id]}
                        reply={replies[command.id]}
                        busy={busy}
                        onWrite={write}
                        onRead={(c) => read([c])}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}
