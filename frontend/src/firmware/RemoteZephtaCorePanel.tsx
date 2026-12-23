import { useCallback, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/ui/button';
import { toast } from '../components/ui/sonner';
import { firmwareApi, type FirmwareCommand, type SettingValue } from './api';
import { BackupPanel } from './BackupPanel';
import { CommandGroups } from './CommandGroups';
import { useLang } from './i18n';

const failed = (reply: string) =>
  /^(>\s*)?(error|err[ :-]|\(err|unknown|board not supported)/i.test(reply.trim());

/**
 * Typed settings of a logged-in ZephtaCore repeater or room server. Every command
 * travels over the mesh, so nothing is read until asked for.
 */
export function RemoteZephtaCorePanel({ publicKey }: { publicKey: string }) {
  const { lang, t } = useLang();
  const [commands, setCommands] = useState<FirmwareCommand[] | null>(null);
  const [values, setValues] = useState<Record<string, SettingValue>>({});
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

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

  const send = async (command: string) =>
    (await api.sendRepeaterCommand(publicKey, command)).response;

  const open = () =>
    run(async () => {
      const version = await send('ver');
      if (!version.includes('-ztc.')) {
        toast.error(t('notZephtaCore'), { description: version });
        return;
      }
      setCommands((await firmwareApi.remoteCatalog()).commands);
    });

  const read = (targets: FirmwareCommand[]) =>
    void run(async () => {
      for (const command of targets) {
        if (!command.read) continue;
        const reply = (await send(command.read)).trim();
        const value: SettingValue = failed(reply)
          ? { value: null, error: reply }
          : { value: reply.replace(/^>\s*/, ''), error: null };
        setValues((prev) => ({ ...prev, [command.id]: value }));
      }
    });

  const write = (command: FirmwareCommand, input: Record<string, string>) =>
    void run(async () => {
      const line = (await firmwareApi.render(command.id, input)).command;
      const shown = command.secret ? command.id : line;
      const warning = command.risk === 'danger' ? `\n\n${t('confirmDanger')}` : '';
      if (command.risk === 'danger' && !window.confirm(`${shown}${warning}`)) return;
      const reply = await send(line);
      setReplies((prev) => ({ ...prev, [command.id]: reply }));
      if (failed(reply)) toast.error(t('failed'), { description: reply });
      else toast.success(`${command.title[lang]}: ${t('applied')}`);
    });

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">ZephtaCore</h3>
        {commands === null && (
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={open}>
            {busy ? t('loading') : t('openSettings')}
          </Button>
        )}
      </div>
      {commands && <BackupPanel cli={send} />}
      {commands && (
        <CommandGroups
          commands={commands}
          values={values}
          replies={replies}
          busy={busy}
          onRead={read}
          onWrite={write}
        />
      )}
    </div>
  );
}
