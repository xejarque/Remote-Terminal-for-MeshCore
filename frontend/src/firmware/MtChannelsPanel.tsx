import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { toast } from '../components/ui/sonner';
import { firmwareApi, type MtChannel } from './api';
import { useLang } from './i18n';

export function MtChannelsPanel() {
  const { t } = useLang();
  const [channels, setChannels] = useState<MtChannel[] | null>(null);
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);

  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, []);

  const load = useCallback(async () => setChannels(await firmwareApi.mtChannels()), []);

  useEffect(() => {
    void run(load);
  }, [run, load]);

  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await firmwareApi.addMtChannel(name.trim(), key.trim());
      setName('');
      setKey('');
      await load();
    });
  };

  const remove = (channel: string) => {
    if (!window.confirm(`${channel}: ${t('mtConfirmRemove')}`)) return;
    void run(async () => {
      await firmwareApi.removeMtChannel(channel);
      await load();
    });
  };

  return (
    <div className="space-y-2 rounded-md border border-input p-3">
      <h4 className="text-sm font-semibold">{t('mtChannels')}</h4>
      <p className="text-xs text-muted-foreground">{t('mtChannelsHelp')}</p>
      {channels === null ? (
        <p className="text-sm text-muted-foreground">{t('loading')}</p>
      ) : channels.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('mtNone')}</p>
      ) : (
        <ul className="space-y-1">
          {channels.map((channel) => (
            <li key={channel.name} className="flex items-center justify-between gap-2 text-sm">
              <span>
                {channel.name}{' '}
                <span className="text-xs text-muted-foreground">
                  ({channel.key_kind === 'key' ? t('mtOwnKey') : t('mtDefaultKey')})
                </span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => remove(channel.name)}
              >
                {t('remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="flex flex-wrap gap-2">
        <Input
          className="w-40"
          maxLength={11}
          aria-label={t('mtName')}
          placeholder={t('mtName')}
          value={name}
          onChange={(e) => setName(e.target.value.replace(/\s/g, ''))}
        />
        <Input
          className="min-w-[14rem] flex-1"
          type="password"
          autoComplete="off"
          aria-label={t('mtKey')}
          placeholder={t('mtKey')}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <Button type="submit" size="sm" disabled={busy || !name.trim()}>
          {t('add')}
        </Button>
      </form>
    </div>
  );
}
