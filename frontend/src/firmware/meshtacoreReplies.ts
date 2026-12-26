/**
 * Read the state of a Meshtacore node out of its text replies, following the
 * panel descriptions the node's web builder ships as JSON.
 */

export interface PanelRead {
  cmd: string;
  mode?: 'tokens' | 'pairs';
  pattern?: string;
  items?: string;
  state?: string;
  accept?: string;
}

export interface PanelFlag {
  key: string;
  title: string;
  help?: string;
  group?: string;
  aliases?: string[];
  readKey?: string;
  readPattern?: string;
  writeKey?: string;
  write?: { on: string; off: string };
  risk?: string;
}

export interface PanelField {
  key: string;
  title: string;
  min: number;
  max: number;
  write?: string;
}

export interface PanelOption {
  value: string;
  title: string;
  help?: string;
  read?: string;
  risk?: string;
}

export interface PanelAction {
  title: string;
  cmd: string;
  help?: string;
  risk?: string;
}

export interface PanelEntry {
  id: string;
  type: 'flags' | 'values' | 'list' | 'actions' | 'enum';
  title: string;
  help?: string;
  risk?: string;
  read?: PanelRead;
  write?: { on?: string; off?: string; set?: string };
  flags?: PanelFlag[];
  fields?: PanelField[];
  options?: PanelOption[];
  actions?: PanelAction[];
  list?: { add?: string; remove?: string; clear?: string; placeholder?: string };
}

export interface Panel {
  id: string;
  title: string;
  icon?: string;
  intro?: string;
  entries: PanelEntry[];
}

/**
 * Long replies arrive as pages cut at a byte budget, possibly mid-record.
 * Drop the paging banner and the `P2: ` markers to get the text back.
 */
export function joinPages(reply: string): string {
  return reply
    .replace(/^\S+ MESHTACORE:? Paging [^\n]*\n?/, '')
    .replace(/\nP\d+: /g, '')
    .replace(/^P1: /, '')
    .trim();
}

function match(pattern: string, text: string, flags: string): RegExpExecArray | null {
  try {
    return new RegExp(pattern, flags).exec(text);
  } catch {
    return null;
  }
}

/** Which switches are on; null for those the reply does not mention. */
export function readFlags(entry: PanelEntry, reply: string): Record<string, boolean | null> {
  const text = joinPages(reply);
  const flags = entry.flags ?? [];
  if (entry.read?.mode === 'tokens') {
    const found = match(entry.read.pattern ?? '', text, 's');
    const active = found ? new Set(found[1].toUpperCase().split(/\s+/)) : null;
    return Object.fromEntries(
      flags.map((flag) => [
        flag.key,
        active && [flag.key, ...(flag.aliases ?? [])].some((k) => active.has(k.toUpperCase())),
      ])
    );
  }
  return Object.fromEntries(
    flags.map((flag) => {
      const key = (flag.readKey ?? flag.key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const found = match(flag.readPattern ?? `(?:^|\\s)${key}\\s*:\\s*(on|off)\\b`, text, 'im');
      return [flag.key, found ? ['on', '1', 'frozen'].includes(found[1].toLowerCase()) : null];
    })
  );
}

/** The value an enum or single-value entry currently has, as the node writes it. */
export function readValue(entry: PanelEntry, reply: string): string | null {
  const found = match(entry.read?.pattern ?? '', joinPages(reply), 'im');
  return found?.[1]?.trim() ?? null;
}

export function readFields(entry: PanelEntry, reply: string): Record<string, string> {
  const found = match(entry.read?.pattern ?? '', joinPages(reply), 'im');
  return Object.fromEntries(
    (entry.fields ?? []).map((field, i) => [field.key, found?.[i + 1] ?? ''])
  );
}

/** The items of a list entry, or null when the reply is not the expected one. */
export function readList(
  entry: PanelEntry,
  reply: string
): { value: string; label: string }[] | null {
  const text = joinPages(reply);
  const { accept, items, pattern } = entry.read ?? {};
  if (!reply.includes('MESHTACORE') && !(accept && match(accept, text, ''))) return null;
  if (items) {
    try {
      return [...text.matchAll(new RegExp(items, 'g'))].map((m) => ({ value: m[1], label: m[0] }));
    } catch {
      return null;
    }
  }
  const found = match(pattern ?? '', text, 's');
  return found
    ? found[1]
        .split(/\s+/)
        .filter(Boolean)
        .map((value) => ({ value, label: value }))
    : null;
}

/** Fill a command template; refuses a missing value or one that would add a line. */
export function fillCommand(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = values[key]?.trim();
    if (!value || /[\r\n]/.test(value)) throw new Error(`${key}?`);
    return value;
  });
}

/** A reply for people: pages joined and the node's signature dropped. */
export function cleanReply(reply: string): string {
  return joinPages(reply).replace(/^\S+\s+MESHTACORE:?\s*/, '');
}
