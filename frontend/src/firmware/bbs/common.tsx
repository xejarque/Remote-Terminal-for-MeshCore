import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { useLang } from '../i18n';

/** Load a section when it is first opened; later reads are asked for, as they cost airtime. */
export function useFirstLoad(load: () => unknown) {
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    void load();
  });
}

export function Load({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const { t } = useLang();
  return (
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onClick}>
      {t('refresh')}
    </Button>
  );
}

export function Empty({ show }: { show: boolean }) {
  const { t } = useLang();
  return show ? <p className="text-sm text-muted-foreground">{t('bbsEmpty')}</p> : null;
}

export function Pager({
  page,
  totalPages,
  busy,
  onPage,
}: {
  page: number;
  totalPages: number;
  busy: boolean;
  onPage: (page: number) => void;
}) {
  const { t } = useLang();
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center gap-2 text-xs">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={t('bbsPrevious')}
        disabled={busy || page <= 1}
        onClick={() => onPage(page - 1)}
      >
        ‹
      </Button>
      {page}/{totalPages}
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={t('bbsNext')}
        disabled={busy || page >= totalPages}
        onClick={() => onPage(page + 1)}
      >
        ›
      </Button>
    </div>
  );
}

const LINE_MAX_BYTES = 160;
export const utf8Length = (text: string) => new TextEncoder().encode(text).length;

/** Bytes left for the text of a command, whose line must fit in one radio message. */
export const textBudget = (command: string, limit: number) =>
  Math.min(limit, LINE_MAX_BYTES - utf8Length(`@B1:${command}`) - ':999999:'.length);

/** A one-line form that counts bytes; the text stays if sending fails, so nothing typed is lost. */
export function Compose({
  label,
  busy,
  maxBytes,
  action,
  allowEmpty = false,
  onSend,
}: {
  label: string;
  busy: boolean;
  maxBytes: number;
  action?: string;
  allowEmpty?: boolean;
  onSend: (text: string) => Promise<boolean>;
}) {
  const { t } = useLang();
  const [text, setText] = useState('');
  const bytes = utf8Length(text.trim());
  const tooLong = bytes > maxBytes;
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await onSend(text.trim())) setText('');
      }}
    >
      <Input
        className="h-8 min-w-0 flex-1"
        aria-label={label}
        aria-invalid={tooLong}
        placeholder={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <span className={`text-xs ${tooLong ? 'text-destructive' : 'text-muted-foreground'}`}>
        {bytes}/{maxBytes}
      </span>
      <Button type="submit" size="sm" disabled={busy || tooLong || (!allowEmpty && !text.trim())}>
        {action ?? t('bbsSend')}
      </Button>
    </form>
  );
}
