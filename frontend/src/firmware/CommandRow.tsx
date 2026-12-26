import { useState } from 'react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import type { CommandParam, FirmwareCommand, SettingValue } from './api';
import { toParamValues } from './commandValues';
import { useLang } from './i18n';

const selectClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm';

function ParamInput({
  param,
  label,
  value,
  onChange,
}: {
  param: CommandParam;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  if (param.type === 'toggle' || param.type === 'choice') {
    const options = param.type === 'toggle' ? ['on', 'off'] : (param.options ?? []);
    return (
      <select
        className={selectClass}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">—</option>
        {/* Keep showing a value the catalog does not list */}
        {value && !options.includes(value) && <option value={value}>{value}</option>}
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  return (
    <Input
      className="h-9 w-40 flex-1 text-sm"
      type={param.secret ? 'password' : 'text'}
      inputMode={param.type === 'int' || param.type === 'number' ? 'decimal' : undefined}
      autoComplete="off"
      aria-label={label}
      placeholder={param.hint ?? param.key}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function CommandRow({
  command,
  current,
  busy,
  reply,
  onWrite,
  onRead,
}: {
  command: FirmwareCommand;
  current?: SettingValue;
  busy: boolean;
  reply?: string;
  onWrite: (command: FirmwareCommand, values: Record<string, string>) => void;
  onRead: (command: FirmwareCommand) => void;
}) {
  const { lang, t } = useLang();
  const [values, setValues] = useState<Record<string, string>>({});
  const [seen, setSeen] = useState<SettingValue | undefined>(undefined);

  // A fresh reading replaces whatever was typed.
  if (current !== seen) {
    setSeen(current);
    if (current?.value != null) setValues(toParamValues(command, current.value));
  }

  const title = command.title[lang];
  const help = command.help[lang];
  const missing = command.params.some((p) => !p.optional && !values[p.key]?.trim());
  // Whether the fields fail to show all that the node said.
  const shown = current?.value != null ? toParamValues(command, current.value) : {};
  const partly =
    command.params.length === 1
      ? shown[command.params[0].key] !== current?.value
      : command.params.some((p) => !shown[p.key]);

  return (
    <div className="space-y-1 border-b border-border/60 py-2 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[10rem] flex-1">
          <span className="text-sm font-medium">{title}</span>
          {title !== command.id && (
            <code className="ml-2 text-xs text-muted-foreground">{command.id}</code>
          )}
        </div>
        {command.write &&
          command.params.map((param) => (
            <ParamInput
              key={param.key}
              param={param}
              label={command.params.length > 1 ? `${title}: ${param.key}` : title}
              value={values[param.key] ?? ''}
              onChange={(value) => setValues((prev) => ({ ...prev, [param.key]: value }))}
            />
          ))}
        {command.read && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onRead(command)}
          >
            {command.kind === 'report' ? t('view') : t('read')}
          </Button>
        )}
        {command.write && (
          <Button
            type="button"
            size="sm"
            variant={command.risk === 'danger' ? 'destructive' : 'default'}
            disabled={busy || missing}
            onClick={() => onWrite(command, values)}
          >
            {command.kind === 'action' ? t('run') : t('apply')}
          </Button>
        )}
      </div>
      {help && help !== title && <p className="text-xs text-muted-foreground">{help}</p>}
      {current?.error && <p className="text-xs text-destructive">{current.error}</p>}
      {/* Also under a setting whose field shows only part of what the node said */}
      {current?.value != null && (command.kind === 'report' || !command.write || partly) && (
        <pre className="whitespace-pre-wrap font-mono text-xs">{current.value}</pre>
      )}
      {reply && <pre className="whitespace-pre-wrap font-mono text-xs">{reply}</pre>}
    </div>
  );
}
