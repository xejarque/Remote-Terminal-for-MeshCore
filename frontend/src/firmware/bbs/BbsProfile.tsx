import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { toast } from '../../components/ui/sonner';
import { useLang } from '../i18n';
import { Compose, Load, useFirstLoad } from './common';
import type { BbsNodeTelemetry } from './core/client';
import { BbsCommunity, type ProfileField } from './core/community';
import { formatUptime } from './core/station-meters';
import type { SectionProps } from './types';

// Sizes the firmware stores (BbsTypes.h)
const NICK_MAX = 16;
const BIO_MAX = 64;

/** The caller's profile on this BBS, and the state of its node. */
export function BbsProfile({ client, hello, onHandle, run, busy }: SectionProps) {
  const { t } = useLang();
  const [node, setNode] = useState<BbsNodeTelemetry | null>(null);
  const community = new BbsCommunity(client);
  const load = () => run(async () => setNode(await client.nodeInfo()));
  useFirstLoad(load);

  const save = async (field: ProfileField, value: string) => {
    const saved = await run(
      async () => {
        const kept = await community.updateProfile(field, value);
        if (field === 'nick') onHandle(kept);
      },
      { write: true }
    );
    if (saved) toast.success(t('applied'));
    return saved;
  };

  const choice = (field: ProfileField, value: string, label: string) => (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={() => save(field, value)}
    >
      {label}
    </Button>
  );

  return (
    <div className="space-y-3 text-sm">
      <p>
        {t('bbsHandle')}: <span className="font-semibold">{hello.handle}</span>
      </p>
      <Compose
        label={t('bbsNewHandle')}
        action={t('apply')}
        busy={busy}
        maxBytes={NICK_MAX}
        onSend={(text) => save('nick', text)}
      />
      <Compose
        label={t('bbsBio')}
        action={t('apply')}
        busy={busy}
        maxBytes={BIO_MAX}
        allowEmpty
        onSend={(text) => save('bio', text)}
      />
      <div className="flex flex-wrap items-center gap-2">
        {t('bbsReplyLanguage')} {choice('lang', 'es', 'Español')} {choice('lang', 'en', 'English')}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {t('bbsNotify')} {choice('notify', 'on', t('bbsOn'))} {choice('notify', 'off', t('bbsOff'))}
      </div>
      <div className="space-y-1 border-t border-border pt-2">
        <Load busy={busy} onClick={load} />
        {node && (
          <p>
            <span className="font-semibold">{node.name}</span>
            {node.batteryMv > 0 && ` · ${(node.batteryMv / 1000).toFixed(2)} V`} · SNR {node.snrDb}{' '}
            dB · RSSI {node.rssiDbm} dBm · {t('bbsNeighbors')}: {node.neighbors} · {t('bbsHops')}:{' '}
            {node.hops} · {t('bbsUptime')}: {formatUptime(node.uptimeSecs)}
          </p>
        )}
      </div>
    </div>
  );
}
