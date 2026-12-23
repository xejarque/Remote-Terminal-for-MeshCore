import { useCallback, useEffect, useState } from 'react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { toast } from '../components/ui/sonner';
import { firmwareApi } from './api';
import { useLang } from './i18n';
import {
  cleanReply,
  fillCommand,
  readFields,
  readFlags,
  readList,
  readValue,
  type Panel,
  type PanelEntry,
} from './meshtacoreReplies';

type Run = (command: string, risk?: string) => Promise<string | null>;

function Entry({
  entry,
  replies,
  busy,
  run,
}: {
  entry: PanelEntry;
  replies: Record<string, string>;
  busy: boolean;
  run: Run;
}) {
  const { t } = useLang();
  const reply = entry.read ? replies[entry.read.cmd] : undefined;
  const [values, setValues] = useState<Record<string, string>>({});
  const [seen, setSeen] = useState<string>();
  const [result, setResult] = useState('');

  if (reply !== seen) {
    setSeen(reply);
    if (reply !== undefined && entry.type === 'values') setValues(readFields(entry, reply));
  }

  // Change something, then read it back so the panel shows what the node says.
  const apply = async (command: string, risk?: string) => {
    const answer = await run(command, risk ?? entry.risk);
    if (answer === null) return;
    setResult(cleanReply(answer));
    if (entry.read) await run(entry.read.cmd);
  };

  const template = (text: string | undefined, fill: Record<string, string>, risk?: string) => {
    if (!text) return;
    try {
      void apply(fillCommand(text, fill), risk);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const flags = entry.type === 'flags' && reply !== undefined ? readFlags(entry, reply) : {};
  const current = entry.type === 'enum' && reply !== undefined ? readValue(entry, reply) : null;
  const items = entry.type === 'list' && reply !== undefined ? readList(entry, reply) : null;

  return (
    <div className="space-y-1 border-b border-border/60 py-2 last:border-b-0">
      <h5 className="text-sm font-medium">{entry.title}</h5>
      {entry.help && <p className="text-xs text-muted-foreground">{entry.help}</p>}

      {entry.flags?.map((flag) => {
        const state = flags[flag.key];
        const commands = flag.write ?? entry.write;
        const toggle = (on: boolean) =>
          template(
            on ? commands?.on : commands?.off,
            { key: flag.writeKey ?? flag.key },
            flag.risk
          );
        return (
          <div key={flag.key} className="flex items-center justify-between gap-2 text-sm">
            <span title={flag.help}>
              {flag.title}{' '}
              <span className="text-xs text-muted-foreground">
                {state === true ? 'ON' : state === false ? 'OFF' : '?'}
              </span>
            </span>
            <span className="flex gap-1">
              {[true, false].map((on) => (
                <Button
                  key={String(on)}
                  type="button"
                  size="sm"
                  variant={state === on ? 'default' : 'outline'}
                  disabled={busy}
                  aria-label={`${flag.title}: ${on ? 'ON' : 'OFF'}`}
                  onClick={() => toggle(on)}
                >
                  {on ? 'ON' : 'OFF'}
                </Button>
              ))}
            </span>
          </div>
        );
      })}

      {entry.options && (
        <div className="flex flex-wrap gap-1">
          {entry.options.map((option) => (
            <Button
              key={option.value}
              type="button"
              size="sm"
              variant={
                current !== null &&
                (option.read ?? option.value).toUpperCase() === current.toUpperCase()
                  ? 'default'
                  : 'outline'
              }
              title={option.help}
              disabled={busy}
              onClick={() => template(entry.write?.set, { value: option.value }, option.risk)}
            >
              {option.title}
            </Button>
          ))}
        </div>
      )}

      {entry.fields?.map((field) => (
        <label key={field.key} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="flex-1">{field.title}</span>
          <Input
            className="h-8 w-28"
            type="number"
            min={field.min}
            max={field.max}
            value={values[field.key] ?? ''}
            onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
          />
          {field.write && (
            <Button
              type="button"
              size="sm"
              disabled={busy || !values[field.key]}
              onClick={() => template(field.write, { value: values[field.key] ?? '' })}
            >
              {t('apply')}
            </Button>
          )}
        </label>
      ))}
      {entry.fields && entry.write?.set && (
        <Button
          type="button"
          size="sm"
          disabled={busy || entry.fields.some((field) => !values[field.key])}
          onClick={() => template(entry.write?.set, values)}
        >
          {t('apply')}
        </Button>
      )}

      {entry.list && (
        <>
          {items?.map((item) => (
            <div key={item.value} className="flex items-center justify-between gap-2 text-sm">
              <code className="text-xs">{item.label}</code>
              {entry.list?.remove && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => template(entry.list?.remove, { value: item.value })}
                >
                  {t('remove')}
                </Button>
              )}
            </div>
          ))}
          <div className="flex gap-2">
            {entry.list.add && (
              <>
                <Input
                  className="h-8 flex-1"
                  aria-label={entry.title}
                  placeholder={entry.list.placeholder}
                  value={values.value ?? ''}
                  onChange={(e) => setValues({ value: e.target.value })}
                />
                <Button
                  type="button"
                  size="sm"
                  disabled={busy || !values.value?.trim()}
                  onClick={() => template(entry.list?.add, values)}
                >
                  {t('add')}
                </Button>
              </>
            )}
            {entry.list.clear && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`${entry.title}: ${t('confirmDanger')}`)) {
                    void apply(entry.list!.clear!);
                  }
                }}
              >
                {t('clearList')}
              </Button>
            )}
          </div>
        </>
      )}

      {entry.actions && (
        <div className="flex flex-wrap gap-1">
          {entry.actions.map((action) => (
            <Button
              key={action.cmd}
              type="button"
              size="sm"
              variant={action.risk === 'danger' ? 'destructive' : 'outline'}
              title={action.help}
              disabled={busy}
              onClick={async () => {
                const answer = await run(action.cmd, action.risk);
                if (answer !== null) setResult(cleanReply(answer));
              }}
            >
              {action.title}
            </Button>
          ))}
        </div>
      )}
      {result && <pre className="whitespace-pre-wrap font-mono text-xs">{result}</pre>}
    </div>
  );
}

export function MeshtacorePanels({
  onCommands,
}: {
  /** Receives the command syntax, for the console's suggestions */
  onCommands?: (commands: string[]) => void;
}) {
  const { t } = useLang();
  const [panels, setPanels] = useState<Panel[] | null>(null);
  const [configured, setConfigured] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [output, setOutput] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    firmwareApi
      .meshtacorePanels()
      .then((data) => {
        if (cancelled) return;
        setConfigured(data.configured);
        setPanels(data.panels);
        onCommands?.(
          data.commands.flatMap((command) => command.usage?.map((u) => u.syntax) ?? [command.name])
        );
      })
      .catch((err: Error) => toast.error(err.message));
    return () => {
      cancelled = true;
    };
  }, [onCommands]);

  /** Run one command; null when the user declines or it fails. */
  const run = useCallback<Run>(
    async (command, risk) => {
      const confirm = risk === 'danger';
      if (confirm && !window.confirm(`${command}\n\n${t('confirmDanger')}`)) return null;
      setBusy(true);
      try {
        const { reply } = await firmwareApi.cli(command, confirm);
        setReplies((prev) => ({ ...prev, [command]: reply }));
        return reply;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [t]
  );

  const show = async (command: string) => {
    const reply = await run(command);
    if (reply !== null) setOutput(cleanReply(reply));
  };

  const readPanel = async (panel: Panel) => {
    const commands = new Set(panel.entries.flatMap((entry) => entry.read?.cmd ?? []));
    for (const command of commands) {
      // One at a time: the node answers them in order over the same link.
      if ((await run(command)) === null) return;
    }
  };

  const enableRawTunnel = async () => {
    if (!window.confirm(t('rawTunnelConfirm'))) return;
    if ((await run('FEATURES RAW ON')) !== null) await show('SAVE');
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => show('VAULT DIFF')}
        >
          {t('unsaved')}
        </Button>
        <Button type="button" size="sm" disabled={busy} onClick={() => show('SAVE')}>
          {t('saveNode')}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={enableRawTunnel}>
          {t('rawTunnel')}
        </Button>
      </div>
      {output && <pre className="whitespace-pre-wrap font-mono text-xs">{output}</pre>}
      {!configured && <p className="text-xs text-muted-foreground">{t('panelsMissing')}</p>}
      {panels?.map((panel) => (
        <div key={panel.id} className="rounded-md border border-input">
          <button
            type="button"
            className="flex w-full items-center px-3 py-2 text-left text-sm font-medium hover:bg-muted/40"
            aria-expanded={open === panel.id}
            onClick={() => setOpen(open === panel.id ? null : panel.id)}
          >
            {panel.icon} {panel.title}
          </button>
          {open === panel.id && (
            <div className="border-t border-input px-3 py-2">
              {panel.intro && <p className="text-xs text-muted-foreground">{panel.intro}</p>}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => readPanel(panel)}
              >
                {t('readAll')}
              </Button>
              {panel.entries.map((entry) => (
                <Entry key={entry.id} entry={entry} replies={replies} busy={busy} run={run} />
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
