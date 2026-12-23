import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import {
  getInstances,
  INSTANCES_EVENT,
  instanceStatus,
  normalizeUrl,
  saveInstances,
  type Instance,
  type InstanceStatus,
} from './instances';
import { useLang } from './i18n';

const DOTS: Record<InstanceStatus, string> = { connected: '🟢', disconnected: '🔴', unknown: '⚪' };

function useInstances() {
  const [instances, setInstances] = useState(getInstances);
  useEffect(() => {
    const reload = () => setInstances(getInstances());
    window.addEventListener(INSTANCES_EVENT, reload);
    return () => window.removeEventListener(INSTANCES_EVENT, reload);
  }, []);
  return instances;
}

/** Jump to another instance from the status bar; hidden until one is added. */
export function InstanceSelector() {
  const { t } = useLang();
  const instances = useInstances();
  const [status, setStatus] = useState<Record<string, InstanceStatus>>({});

  const refresh = () => {
    for (const { url } of instances) {
      void instanceStatus(url).then((found) => setStatus((prev) => ({ ...prev, [url]: found })));
    }
  };

  if (instances.length === 0) return null;
  return (
    <select
      className="max-w-[10rem] rounded-md border border-input bg-background px-1 py-0.5 text-xs"
      aria-label={t('instances')}
      value=""
      // Ask only when the list is about to be read.
      onFocus={refresh}
      onChange={(e) => {
        if (e.target.value) window.location.assign(e.target.value);
      }}
    >
      <option value="">{t('instances')}</option>
      {instances.map((instance) => (
        <option key={instance.url} value={instance.url}>
          {DOTS[status[instance.url] ?? 'unknown']} {instance.name}
        </option>
      ))}
    </select>
  );
}

export function InstancesPanel() {
  const { t } = useLang();
  const instances = useInstances();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const address = normalizeUrl(url);

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!address || !name.trim()) return;
    const rest = instances.filter((i) => i.url !== address);
    saveInstances([...rest, { name: name.trim(), url: address }]);
    setName('');
    setUrl('');
  };

  const remove = (target: Instance) => saveInstances(instances.filter((i) => i.url !== target.url));

  return (
    <div className="space-y-2 rounded-md border border-input p-3">
      <h4 className="text-sm font-semibold">{t('instances')}</h4>
      <p className="text-xs text-muted-foreground">{t('instancesHelp')}</p>
      <ul className="space-y-1">
        {instances.map((instance) => (
          <li key={instance.url} className="flex items-center justify-between gap-2 text-sm">
            <span>
              {instance.name} <code className="text-xs">{instance.url}</code>
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => remove(instance)}>
              {t('remove')}
            </Button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="flex flex-wrap gap-2">
        <Input
          className="w-36"
          aria-label={t('instanceName')}
          placeholder={t('instanceName')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Input
          className="min-w-[14rem] flex-1"
          aria-label="URL"
          placeholder="http://192.168.1.10:8001"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <Button type="submit" size="sm" disabled={!address || !name.trim()}>
          {t('add')}
        </Button>
      </form>
    </div>
  );
}
