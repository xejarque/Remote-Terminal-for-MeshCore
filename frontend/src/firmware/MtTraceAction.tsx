import { useState } from 'react';
import { Button } from '../components/ui/button';
import { firmwareApi } from './api';
import { useLang } from './i18n';

/**
 * Meshtastic traceroute to a contact, run by the firmware. The route arrives over
 * the mesh, so it is asked for separately once the node has had time to answer.
 */
export function MtTraceAction({ contactName }: { contactName: string }) {
  const { t } = useLang();
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (command: string) => {
    setBusy(true);
    try {
      setReply((await firmwareApi.cli(command)).reply);
    } catch (err) {
      setReply(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => run(`mt.trace @[${contactName}]`)}
        >
          {t('mtTrace')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => run('mt.trace')}
        >
          {t('mtTraceResult')}
        </Button>
      </div>
      {reply && <pre className="whitespace-pre-wrap font-mono text-xs">{reply}</pre>}
    </div>
  );
}
