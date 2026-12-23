import { useMemo, useState } from 'react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import type { FirmwareCommand, SettingValue } from './api';
import { CommandRow } from './CommandRow';
import { isStringKey, useLang } from './i18n';

/** The typed catalog as searchable, collapsible groups of command rows. */
export function CommandGroups({
  commands,
  values,
  replies,
  busy,
  onRead,
  onWrite,
}: {
  commands: FirmwareCommand[];
  values: Record<string, SettingValue>;
  replies: Record<string, string>;
  busy: boolean;
  onRead: (commands: FirmwareCommand[]) => void;
  onWrite: (command: FirmwareCommand, values: Record<string, string>) => void;
}) {
  const { lang, t } = useLang();
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const result = new Map<string, FirmwareCommand[]>();
    for (const command of commands) {
      const text = `${command.id} ${command.title[lang]} ${command.help[lang]}`.toLowerCase();
      if (needle && !text.includes(needle)) continue;
      result.set(command.group, [...(result.get(command.group) ?? []), command]);
    }
    return result;
  }, [commands, query, lang]);

  return (
    <div className="space-y-2">
      <Input
        aria-label={t('search')}
        placeholder={t('search')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {[...groups].map(([group, entries]) => {
        const key = `group_${group}`;
        const expanded = open === group || query.trim() !== '';
        return (
          <div key={group} className="rounded-md border border-input">
            <button
              type="button"
              className="flex w-full items-center justify-between px-3 py-2 text-left text-sm font-medium hover:bg-muted/40"
              aria-expanded={expanded}
              onClick={() => setOpen(open === group ? null : group)}
            >
              <span>{isStringKey(key) ? t(key) : group}</span>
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
                    onClick={() => onRead(entries.filter((c) => c.kind === 'setting' && !c.secret))}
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
                    onWrite={onWrite}
                    onRead={(c) => onRead([c])}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
