import { useState } from 'react';
import { Button } from '../components/ui/button';
import { toast } from '../components/ui/sonner';
import {
  ADMIN_PASSWORD,
  collectBackup,
  diffBackup,
  parseBackup,
  restoreBackup,
  restoreCommands,
  type Backup,
  type Difference,
  type NodeCli,
} from './backup';
import { useLang } from './i18n';

function download(backup: Backup) {
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  const id = backup.publicKey.slice(0, 8) || 'node';
  link.download = `zephtacore-${id}-${backup.created.slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}

/** Backup of one ZephtaCore node; `cli` reaches it over USB or over the mesh. */
export function BackupPanel({ cli }: { cli: NodeCli }) {
  const { t } = useLang();
  const [secrets, setSecrets] = useState(false);
  const [status, setStatus] = useState('');
  const [saved, setSaved] = useState<Backup | null>(null);
  const [differences, setDifferences] = useState<Difference[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const busy = status !== '';

  const run = async (action: () => Promise<void>) => {
    setStatus(t('loading'));
    try {
      await action();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setStatus('');
    }
  };

  const onProgress = (done: number, total: number) => setStatus(`${done}/${total}`);

  const exportNode = () =>
    run(async () => {
      if (secrets && !window.confirm(t('backupSecretsWarning'))) return;
      const { backup, warnings } = await collectBackup(cli, { secrets, onProgress });
      download(backup);
      if (warnings.includes('prv.key')) toast.warning(t('backupNoKey'));
    });

  const compare = (file: File) =>
    run(async () => {
      const wanted = parseBackup(await file.text());
      const { backup } = await collectBackup(cli, {
        secrets: false,
        keys: new Set([
          ...Object.keys(wanted.settings),
          ...(wanted.password ? [ADMIN_PASSWORD] : []),
        ]),
        onProgress,
      });
      setSaved(wanted);
      setDifferences(diffBackup(backup, wanted));
      setSelected(new Set());
    });

  const restore = () =>
    run(async () => {
      if (!saved) return;
      const commands = restoreCommands(saved, selected);
      if (!window.confirm(`${t('backupConfirmRestore')} (${selected.size})`)) return;
      const refused = await restoreBackup(cli, commands);
      if (refused.length) toast.error(t('failed'), { description: refused.join('\n') });
      else toast.success(t('applied'));
      setDifferences(null);
    });

  const toggle = (key: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <div className="space-y-2 rounded-md border border-input p-3">
      <h4 className="text-sm font-semibold">{t('backups')}</h4>
      <p className="text-xs text-muted-foreground">{t('backupHelp')}</p>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={secrets} onChange={(e) => setSecrets(e.target.checked)} />
        {t('backupSecrets')}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={exportNode}>
          {t('backupExport')}
        </Button>
        <label className="text-xs">
          {t('backupCompare')}{' '}
          <input
            type="file"
            accept="application/json,.json"
            aria-label={t('backupCompare')}
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void compare(file);
            }}
          />
        </label>
        {busy && <span className="text-xs text-muted-foreground">{status}</span>}
      </div>
      {differences && differences.length === 0 && <p className="text-sm">{t('backupSame')}</p>}
      {differences && differences.length > 0 && (
        <>
          <ul className="space-y-1">
            {differences.map((d) => (
              <li key={d.key}>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={selected.has(d.key)}
                    onChange={() => toggle(d.key)}
                  />
                  <span>
                    <code className="text-xs">{d.key}</code>{' '}
                    <span className="text-muted-foreground">
                      {d.secret ? '••••' : (d.current ?? '—')}
                    </span>{' '}
                    → {d.secret ? '••••' : d.saved}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Button type="button" size="sm" disabled={busy || selected.size === 0} onClick={restore}>
            {t('backupRestore')}
          </Button>
        </>
      )}
    </div>
  );
}
