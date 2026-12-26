import {
  useEffect,
  useId,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { useLang } from '../i18n';
import { WIRE_LINE_MAX_BYTES, wireLineBytes } from './core/protocol';
import type { BbsData } from './session';

/** Icons of the pixel font (tools/font/icons.txt of zephbbs-app), in the private use area. */
const ICONS = [
  ...['home', 'mail', 'games', 'news', 'files', 'refresh', 'close', 'compose', 'back', 'theme'],
  ...['link', 'lock', 'send', 'add', 'trash', 'check', 'users', 'door', 'pin', 'help'],
  ...['bulletin', 'trophy', 'weather', 'wall', 'profile', 'poll'],
] as const;
export type IconName = (typeof ICONS)[number];

export function Icon({ name }: { name: IconName }) {
  return (
    <span className="bbs-icon" aria-hidden="true">
      {String.fromCodePoint(0xe000 + ICONS.indexOf(name))}
    </span>
  );
}

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="bbs-panel" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;

export function Btn({
  kind,
  icon,
  children,
  ...props
}: ButtonProps & { kind?: 'main' | 'danger' | 'quiet'; icon?: IconName }) {
  return (
    <button type="button" className="bbs-btn" data-kind={kind} {...props}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

/** A button that asks once more before doing something that cannot be undone. */
export function ConfirmBtn({
  question,
  onConfirm,
  children,
  ...props
}: Omit<Parameters<typeof Btn>[0], 'onClick'> & { question: string; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAsking(false), 5000);
    return () => clearTimeout(timer);
  }, [asking]);
  return asking ? (
    <Btn
      {...props}
      kind="danger"
      aria-label={undefined}
      onClick={() => {
        setAsking(false);
        onConfirm();
      }}
    >
      {question}
    </Btn>
  ) : (
    <Btn {...props} onClick={() => setAsking(true)}>
      {children}
    </Btn>
  );
}

/** A line of a menu: what it opens, a dotted leader and a detail. */
export function Row({
  icon,
  mark,
  label,
  detail,
  value,
  onClick,
}: {
  icon?: IconName;
  mark?: ReactNode;
  label: ReactNode;
  detail?: ReactNode;
  value?: ReactNode;
  onClick?: () => void;
}) {
  const content = (
    <>
      {mark && <span className="bbs-key">{mark}</span>}
      {icon && <Icon name={icon} />}
      <span className="bbs-row-text">
        <span className="bbs-hi">{label}</span>
        {detail && <span className="bbs-dim block">{detail}</span>}
      </span>
      {detail && !value ? <span className="flex-1" /> : <span className="bbs-leader" />}
      {value && <span className="bbs-dim flex-shrink-0">{value}</span>}
      {!value && onClick && (
        <span className="bbs-dim" aria-hidden="true">
          ►
        </span>
      )}
    </>
  );
  return onClick ? (
    <button type="button" className="bbs-row" onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className="bbs-row">{content}</div>
  );
}

export function Meter({
  label,
  value,
  fill,
}: {
  label: string;
  value: ReactNode;
  /** 0 to 1, for readings with a range. */
  fill?: number;
}) {
  const level = fill === undefined ? undefined : Math.max(0, Math.min(1, fill));
  return (
    <div className="bbs-meter">
      <span>{label}</span>
      {level !== undefined && (
        <span className={`bbs-gauge ${level <= 0.25 ? 'bbs-err' : 'bbs-ok'}`} aria-hidden="true">
          <span style={{ width: `${Math.round(level * 8) * 12.5}%` }} />
        </span>
      )}
      <span className="bbs-leader" />
      <span className="bbs-hi">{value}</span>
    </div>
  );
}

export function Busy({ label }: { label: string }) {
  return (
    <p className="bbs-text bbs-dim" role="status">
      {label}
      <span className="bbs-blink" aria-hidden="true">
        {' '}
        █
      </span>
    </p>
  );
}

/** What was read, or why there is nothing to show yet. */
export function Loaded<T>({
  data,
  empty,
  children,
}: {
  data: BbsData<T>;
  /** Whether what was read has nothing in it. */
  empty?: (value: T) => boolean;
  children: (value: T) => ReactNode;
}) {
  const { t } = useLang();
  return (
    <>
      {data.error && (
        <div className="bbs-actions">
          <span className="bbs-err">{data.error}</span>
          <Btn icon="refresh" onClick={() => void data.load()}>
            {t('bbsRetry')}
          </Btn>
        </div>
      )}
      {data.value === undefined
        ? data.loading && <Busy label={t('bbsReading')} />
        : empty?.(data.value)
          ? !data.error && <p className="bbs-text bbs-dim">{t('bbsEmpty')}</p>
          : children(data.value)}
    </>
  );
}

export function Pager({
  page,
  totalPages,
  onPage,
}: {
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
}) {
  const { t } = useLang();
  if (totalPages <= 1) return null;
  return (
    <nav className="bbs-actions justify-center" aria-label={t('bbsPages')}>
      <Btn aria-label={t('bbsPrevious')} disabled={page <= 1} onClick={() => onPage(page - 1)}>
        ◄
      </Btn>
      <span className="bbs-dim">
        {page} / {totalPages}
      </span>
      <Btn aria-label={t('bbsNext')} disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
        ►
      </Btn>
    </nav>
  );
}

export const utf8Length = (text: string) => new TextEncoder().encode(text).length;

/**
 * Bytes left for the text of a command, whose line must fit in one radio message.
 * `command` is its name and the arguments before the text: `MAIL_SEND:anna:`. Counted
 * as the client does before sending, so that what the screen accepts is not refused.
 */
export const textBudget = (command: string, limit: number) => {
  const [name, ...args] = command.split(':');
  const head = wireLineBytes(`@B1:${name}:0:${args.join(':')}`);
  return Math.min(limit, WIRE_LINE_MAX_BYTES - head);
};

export function TextField({
  label,
  value,
  onChange,
  maxBytes,
  lines = 1,
  ...props
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Counts bytes, as texts must fit in a radio message. */
  maxBytes?: number;
  lines?: number;
  type?: string;
  placeholder?: string;
  maxLength?: number;
  autoFocus?: boolean;
  list?: string;
  'aria-invalid'?: boolean;
}) {
  const id = useId();
  const bytes = utf8Length(value.trim());
  const tooLong = maxBytes !== undefined && bytes > maxBytes;
  const common = {
    id,
    value,
    autoComplete: 'off',
    'aria-invalid': tooLong,
    ...props,
  };
  return (
    <div className="bbs-field">
      <span>
        <label htmlFor={id}>{label}</label>
        {maxBytes !== undefined && (
          <span className={tooLong ? 'bbs-err' : undefined}>
            {bytes}/{maxBytes}
          </span>
        )}
      </span>
      {lines > 1 ? (
        <textarea
          {...common}
          rows={lines}
          onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))}
        />
      ) : (
        <input {...common} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

export function SelectField({
  label,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  const id = useId();
  return (
    <div className="bbs-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} {...props}>
        {children}
      </select>
    </div>
  );
}

/** A form for one text. It stays if sending fails, so nothing typed is lost. */
export function Compose({
  label,
  action,
  maxBytes,
  lines = 3,
  allowEmpty = false,
  disabled = false,
  autoFocus,
  onSend,
  children,
}: {
  label: string;
  action?: string;
  maxBytes: number;
  lines?: number;
  allowEmpty?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  onSend: (text: string) => Promise<boolean>;
  children?: ReactNode;
}) {
  const { t } = useLang();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const clean = text.trim();
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setSending(true);
        const sent = await onSend(clean);
        setSending(false);
        if (sent) setText('');
      }}
    >
      <TextField
        label={label}
        value={text}
        onChange={setText}
        maxBytes={maxBytes}
        lines={lines}
        autoFocus={autoFocus}
      />
      <div className="bbs-actions">
        <Btn
          type="submit"
          kind="main"
          icon={action ? 'check' : 'send'}
          disabled={
            disabled || sending || utf8Length(clean) > maxBytes || (!allowEmpty && clean === '')
          }
        >
          {sending ? t('bbsSending') : (action ?? t('bbsSend'))}
        </Btn>
        {children}
      </div>
    </form>
  );
}

/** A button that opens the form to write something new in this place. */
export function WritePanel({
  title,
  maxBytes,
  onSend,
}: {
  title: string;
  maxBytes: number;
  onSend: (text: string) => Promise<boolean>;
}) {
  const { t } = useLang();
  const [writing, setWriting] = useState(false);
  if (!writing) {
    return (
      <div>
        <Btn kind="main" icon="compose" onClick={() => setWriting(true)}>
          {title}
        </Btn>
      </div>
    );
  }
  return (
    <Panel title={title}>
      <Compose
        label={t('bbsText')}
        maxBytes={maxBytes}
        autoFocus
        onSend={async (text) => {
          const sent = await onSend(text);
          if (sent) setWriting(false);
          return sent;
        }}
      >
        <Btn onClick={() => setWriting(false)}>{t('bbsCancel')}</Btn>
      </Compose>
    </Panel>
  );
}
