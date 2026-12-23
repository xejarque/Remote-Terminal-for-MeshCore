import { useEffect, useState } from 'react';
import { useLang } from './i18n';
import {
  FIRMWARE_SOURCES,
  getCheckUpdates,
  latestRelease,
  releaseVersion,
  setCheckUpdates,
} from './updates';

export function UpdateNotice({
  kind,
  version,
}: {
  kind: keyof typeof FIRMWARE_SOURCES;
  version: string | null;
}) {
  const { t } = useLang();
  const [enabled, setEnabled] = useState(getCheckUpdates);
  const [latest, setLatest] = useState<string | null>(null);
  const [error, setError] = useState('');
  const source = FIRMWARE_SOURCES[kind];

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    latestRelease(source.repo)
      .then((found) => !cancelled && setLatest(found))
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [enabled, source.repo]);

  const current = version ? releaseVersion(version.trim()) : null;

  return (
    <div className="space-y-1 text-xs">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => {
            setCheckUpdates(e.target.checked);
            setEnabled(e.target.checked);
          }}
        />
        {t('updatesCheck')}
      </label>
      {enabled && error && <p className="text-destructive">{error}</p>}
      {enabled && latest && (
        <p>
          {current?.startsWith(latest) ? (
            t('updatesCurrent')
          ) : (
            <>
              {t('updatesPublished')} <strong>{latest}</strong> ({current ?? '?'}) ·{' '}
              <a
                className="text-primary underline"
                href={source.flasher}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('updatesFlasher')}
              </a>
            </>
          )}
        </p>
      )}
    </div>
  );
}
