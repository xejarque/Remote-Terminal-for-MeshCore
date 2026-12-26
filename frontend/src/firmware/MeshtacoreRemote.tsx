import { useState, type FormEvent } from 'react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { firmwareApi } from './api';
import { useLang } from './i18n';
import { cleanReply } from './meshtacoreReplies';

/** Run one command on another Meshtacore node, or on every node of a group. */
export function MeshtacoreRemote() {
  const { t } = useLang();
  const [mode, setMode] = useState<'device' | 'group'>('device');
  const [target, setTarget] = useState('');
  const [command, setCommand] = useState('');
  const [output, setOutput] = useState('');
  const [busy, setBusy] = useState(false);

  const id = target.trim().replace(/^!/, '').toLowerCase();
  const validTarget = mode === 'device' ? /^[0-9a-f]{8}$/.test(id) : /^\S+$/.test(target.trim());

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const line =
      mode === 'device'
        ? `/mtc-device !${id} ${command.trim()}`
        : `/mtc-group ${target.trim()} ${command.trim()}`;
    const warning = t(mode === 'device' ? 'remoteConfirm' : 'groupConfirm');
    if (!window.confirm(`${line}\n\n${warning}`)) return;
    setBusy(true);
    setOutput(t('waitingReply'));
    try {
      setOutput(cleanReply((await firmwareApi.cli(line, true)).reply));
    } catch (err) {
      setOutput(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={send} className="space-y-2 rounded-md border border-input p-3">
      <h4 className="text-sm font-semibold">{t('remoteAdmin')}</h4>
      <div className="flex flex-wrap gap-2">
        <select
          className="rounded-md border border-input bg-background px-2 text-sm"
          aria-label={t('remoteAdmin')}
          value={mode}
          onChange={(e) => setMode(e.target.value as 'device' | 'group')}
        >
          <option value="device">{t('remoteNode')}</option>
          <option value="group">{t('remoteGroup')}</option>
        </select>
        <Input
          className="w-36"
          aria-label={t(mode === 'device' ? 'remoteNode' : 'remoteGroup')}
          placeholder={mode === 'device' ? '!0a0b0c0d' : t('remoteGroup')}
          value={target}
          onChange={(e) => setTarget(e.target.value)}
        />
        <Input
          className="min-w-[10rem] flex-1 font-mono"
          aria-label={t('remoteCommand')}
          placeholder={t('remoteCommand')}
          value={command}
          onChange={(e) => setCommand(e.target.value)}
        />
        <Button type="submit" size="sm" disabled={busy || !validTarget || !command.trim()}>
          {t('run')}
        </Button>
      </div>
      {output && <pre className="whitespace-pre-wrap font-mono text-xs">{output}</pre>}
    </form>
  );
}
