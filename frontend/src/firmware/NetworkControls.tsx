import { cn } from '../lib/utils';
import { useLang } from './i18n';
import { setNetworkFilter, type NetworkFilter } from './network';

export function MtBadge({ kind }: { kind: 'channel' | 'contact' }) {
  const { t } = useLang();
  const label = t(kind === 'channel' ? 'meshtasticChannel' : 'meshtasticContact');
  return (
    <span
      className="shrink-0 rounded border border-primary/40 px-1 text-[0.5625rem] font-semibold leading-4 text-primary"
      title={label}
      aria-label={label}
    >
      MT
    </span>
  );
}

export function NetworkFilterControl({
  value,
  className,
}: {
  value: NetworkFilter;
  className?: string;
}) {
  const { t } = useLang();
  const options: [NetworkFilter, string][] = [
    ['all', t('allNetworks')],
    ['mc', 'MeshCore'],
    ['mt', 'Meshtastic'],
  ];
  return (
    <div className={cn('flex gap-1', className)} role="group" aria-label="Network">
      {options.map(([option, label]) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => setNetworkFilter(option)}
          className={cn(
            'flex-1 rounded border border-border px-2 py-0.5 text-[0.6875rem] text-muted-foreground hover:bg-accent',
            value === option && 'bg-accent font-semibold text-foreground'
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
