import { useCallback, useState } from 'react';
import { ConsolePane } from '../components/repeater/RepeaterConsolePane';
import { firmwareApi, type FirmwareCommand } from './api';
import { suggestionsFor } from './commandValues';
import { useLang } from './i18n';

interface Entry {
  command: string;
  response: string;
  timestamp: number;
  outgoing: boolean;
}

const CONFIRMATION_NEEDED = 'This command needs explicit confirmation';

export function FirmwareConsole({
  commands,
  extraSuggestions = [],
}: {
  commands: FirmwareCommand[];
  extraSuggestions?: string[];
}) {
  const { t } = useLang();
  const [history, setHistory] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(false);

  const send = useCallback(
    async (command: string) => {
      const entry = (response: string, outgoing: boolean): Entry => ({
        command,
        response,
        outgoing,
        timestamp: Date.now(),
      });
      setHistory((prev) => [...prev, entry('', true)]);
      setLoading(true);
      try {
        let result;
        try {
          result = await firmwareApi.cli(command);
        } catch (err) {
          const needsConfirm = err instanceof Error && err.message === CONFIRMATION_NEEDED;
          if (!needsConfirm || !window.confirm(`${command}\n\n${t('confirmDanger')}`)) throw err;
          result = await firmwareApi.cli(command, true);
        }
        setHistory((prev) => [...prev, entry(result.reply, false)]);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setHistory((prev) => [...prev, entry(message, false)]);
      } finally {
        setLoading(false);
      }
    },
    [t]
  );

  return (
    <ConsolePane
      history={history}
      loading={loading}
      onSend={send}
      suggestions={[...suggestionsFor(commands), ...extraSuggestions]}
      title={t('console')}
      emptyText={t('consoleEmpty')}
    />
  );
}
