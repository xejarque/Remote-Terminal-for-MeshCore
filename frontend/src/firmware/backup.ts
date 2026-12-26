/**
 * Export, compare and restore the settings of a ZephtaCore node, over its CLI.
 *
 * The file is ZephtaCore's `zephtacore-node-backup` version 1, as written by its
 * web flasher (node-backup.js, MIT, ZephCore contributors), and its keys keep the
 * flasher's names; commands are sent with the current firmware syntax. Files made
 * by the flasher are read here. The flasher reads ours only for a repeater or room
 * server exported with its private key. Regions and the node identity are not
 * restored here.
 */

export const BACKUP_FORMAT = 'zephtacore-node-backup';
export const BACKUP_VERSION = 1;

/** Sends one CLI command to the node and returns its reply. */
export type NodeCli = (command: string) => Promise<string>;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  warning: string;
  created: string;
  role: string;
  publicKey: string;
  identity: { prv: string } | null;
  password: string | null;
  settings: Record<string, string>;
  regions: { lines: string[]; default: string | null } | null;
}

interface Setting {
  key: string;
  read: string;
  parse: (reply: string) => string | null;
  write: (value: string) => string[];
  secret?: boolean;
}

/** `> value` as the node writes a setting. */
const value = (reply: string) => (reply.startsWith('>') ? reply.slice(1).replace(/^ /, '') : null);
const word = (pattern: RegExp) => (reply: string) => pattern.exec(reply)?.[1] ?? null;

/** A setting of the common CLI: `get key` / `set key value`. */
function plain(key: string, parse = value): Setting {
  return { key, read: `get ${key}`, parse, write: (v) => [`set ${key} ${v}`] };
}

/** An extension setting: the command alone reads it, with a value it writes it. */
function extension(key: string, command: string, parse = value): Setting {
  return { key, read: command, parse, write: (v) => [`${command} ${v}`] };
}

function dropRules(protocol: 'mc' | 'mt'): Setting {
  const command = `${protocol}.fw.drop`;
  return {
    key: `z.${command}`,
    read: command,
    // "> none", or each dropped rule followed by its count.
    parse: (reply) =>
      value(reply)
        ?.split(' ')
        .filter((w) => w !== 'none' && !/^\d*$/.test(w))
        .join(' ') ?? null,
    write: (v) => [
      `${command} none`,
      ...v
        .split(' ')
        .filter(Boolean)
        .map((rule) => `${command} ${rule} on`),
    ],
  };
}

// In the order they are set again: the radio before its CAD values, which a new
// radio resets, and a ping bot's command before it is switched on.
export const SETTINGS: Setting[] = [
  plain('name'),
  plain('owner.info'),
  { ...plain('guest.password'), secret: true },
  {
    ...plain('ro.password'),
    secret: true,
    write: (v) => [v === '' ? 'set ro.password' : `set ro.password ${v}`],
  },
  plain('radio'),
  plain('tx'),
  plain('radio.rxgain'),
  plain('radio.fem.rxgain'),
  plain('af'),
  plain('int.thresh'),
  plain('multi.acks'),
  plain('cad.auto'),
  plain('cad.offset'),
  plain('cad.busycap', word(/^> (\d+)/)),
  plain('cad.ceiling'),
  plain('probe.interval'),
  {
    key: 'extra.sf',
    read: 'get extra.sf',
    // Without any, the node answers with a sentence.
    parse: (reply) => (reply === 'No extra SF configured' ? '' : word(/^(\d+(?:,\d+)*)$/)(reply)),
    write: (v) => [`set extra.sf ${v ? v.replace(/,/g, ' ') : 'off'}`],
  },
  plain('rxduty'),
  plain('lat'),
  plain('lon'),
  { key: 'gps', read: 'gps', parse: word(/^(?:> )?(on|off)\b/), write: (v) => [`gps ${v}`] },
  { key: 'gps.advert', read: 'gps advert', parse: value, write: (v) => [`gps advert ${v}`] },
  {
    key: 'gps.duty',
    read: 'get gps duty',
    parse: word(/^> (?:always on \()?(\d+)\)?$/),
    write: (v) => [`set gps duty ${v}`],
  },
  {
    key: 'gps.standby',
    read: 'get gps standby',
    parse: word(/^> (\d+)$/),
    write: (v) => [`set gps standby ${v}`],
  },
  plain('repeat'),
  plain('advert.interval'),
  plain('flood.advert.interval'),
  plain('flood.max'),
  plain('flood.max.unscoped'),
  plain('flood.max.advert'),
  plain('twin.guard', word(/^> (on|off)\b/)),
  plain('loop.detect'),
  plain('path.hash.mode'),
  plain('allow.read.only'),
  plain('meshtimesync', word(/^(?:> )?(on|off)\b/)),
  extension('z.mt.enable', 'mt.enable'),
  extension('z.mt.role', 'mt.role'),
  extension('z.mt.relay', 'mt.relay'),
  extension('z.mt.relay.opaque', 'mt.relay.opaque'),
  extension('z.mt.hops', 'mt.hops'),
  extension('z.mt.nodeinfo', 'mt.nodeinfo.interval'),
  extension('z.mt.telemetry', 'mt.telemetry'),
  {
    // The repeater's primary channel. The node never prints a key of its own.
    key: 'z.mt.channel',
    read: 'mt.channel',
    parse: (reply) => (/\((default|custom) key\)$/.test(reply) ? value(reply) : null),
    write: (v) => {
      const found = /^\s*(.*?)\s*\(default key\)$/.exec(v);
      return found?.[1] ? [`mt.channel ${found[1]} default`] : [];
    },
  },
  {
    key: 'z.mt.zerohop',
    read: 'mt.zerohop',
    parse: value,
    write: (v) => {
      const [mode, ...nodes] = v.split(' ');
      return [`mt.zerohop ${mode}`, 'mt.zerohop.clear', ...nodes.map((n) => `mt.zerohop.add ${n}`)];
    },
  },
  dropRules('mc'),
  extension('z.mc.fw.gap', 'mc.fw.gap'),
  extension('z.mc.fw.rate', 'mc.fw.rate'),
  dropRules('mt'),
  extension('z.mt.fw.gap', 'mt.fw.gap'),
  extension('z.mt.fw.rate', 'mt.fw.rate'),
  extension('z.mc.ping.trigger', 'mc.ping.trigger'),
  extension('z.mc.ping.enable', 'mc.ping.enable'),
  extension('z.mt.ping.trigger', 'mt.ping.trigger'),
  extension('z.mt.ping.enable', 'mt.ping.enable'),
  extension('z.ping.snr', 'zc.ping.snr'),
  extension('z.ping.rssi', 'zc.ping.rssi'),
  extension('z.ping.ignore.direct', 'zc.ping.ignore.direct'),
  extension('z.ping.ignore.remote', 'zc.ping.ignore.remote'),
  extension('z.room.access', 'mc.room.access'),
  {
    key: 'z.room.password',
    read: 'mc.room.password',
    secret: true,
    parse: (reply) => (value(reply) === '(none)' ? '' : value(reply)),
    write: (v) => [`mc.room.password ${v || 'clear'}`],
  },
  extension('z.room.on', 'mc.room.enable'),
  extension('z.autoshutdown', 'zc.autoshutdown', (reply) =>
    reply === '> off' ? '0' : word(/^> (\d+) mV$/)(reply)
  ),
  {
    key: 'powersaving',
    read: 'powersaving',
    parse: word(/^(on|off)$/),
    write: (v) => [`powersaving ${v}`],
  },
];

const REFUSED =
  /^(>\s*)?(error|err[ :-]|\(err|unknown|board not supported|\?\?|unsupported|not supported|not available|cli not available|usage:|disable bbs first|reset incomplete|removed -)/i;
const isLine = (text: unknown): text is string =>
  // A value goes into a command line: a control character could add another one.
  // eslint-disable-next-line no-control-regex
  typeof text === 'string' && !/[\x00-\x1f\x7f]/.test(text);

/** The admin password has its own field in the file, outside `settings`. */
export const ADMIN_PASSWORD = 'password';

/** What this server answers when a remote node stays silent. */
const NO_REPLY = '(no response';

/** Whether a trimmed reply says that the node refused the command or stayed silent. */
export const isFailedReply = (reply: string) => REFUSED.test(reply) || reply.startsWith(NO_REPLY);

async function readSetting(cli: NodeCli, setting: Setting): Promise<string | null> {
  let reply = (await cli(setting.read)).trim();
  // Reading again is harmless. A second silence aborts: a partial backup would mislead.
  if (reply.startsWith(NO_REPLY)) reply = (await cli(setting.read)).trim();
  if (reply.startsWith(NO_REPLY)) throw new Error(`No reply to "${setting.read}"`);
  return REFUSED.test(reply) ? null : setting.parse(reply);
}

export async function collectBackup(
  cli: NodeCli,
  {
    secrets,
    keys,
    onProgress,
  }: {
    secrets: boolean;
    /** Only read these settings */
    keys?: Set<string>;
    onProgress?: (done: number, total: number) => void;
  }
): Promise<{ backup: Backup; warnings: string[] }> {
  const warnings: string[] = [];
  const optional = async (command: string) => {
    try {
      const reply = (await cli(command)).trim();
      return REFUSED.test(reply) ? null : value(reply);
    } catch {
      return null;
    }
  };

  const wanted = SETTINGS.filter((s) => (keys ? keys.has(s.key) : secrets || !s.secret));
  const settings: Record<string, string> = {};
  for (const [i, setting] of wanted.entries()) {
    onProgress?.(i + 1, wanted.length);
    const found = await readSetting(cli, setting);
    if (found !== null) settings[setting.key] = found;
  }

  let prv: string | null = null;
  let password: string | null = null;
  if (secrets) {
    const key = await optional('get prv.key');
    prv = key && /^[0-9a-f]{128}$/i.test(key) ? key : null;
    if (!prv) warnings.push('prv.key');
  }
  if (secrets || keys?.has(ADMIN_PASSWORD)) {
    password = (await optional('get password')) || null;
  }

  return {
    warnings,
    backup: {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      warning: secrets
        ? 'Contiene secretos del nodo: quien tenga este fichero puede administrarlo.'
        : 'Sin secretos.',
      created: new Date().toISOString(),
      role: (await optional('get role')) ?? 'companion',
      publicKey: (await optional('get public.key')) ?? '',
      identity: prv ? { prv } : null,
      password,
      settings,
      regions: null,
    },
  };
}

export function parseBackup(json: string): Backup {
  const data = JSON.parse(json) as Partial<Backup> | null;
  if (!data || data.format !== BACKUP_FORMAT || data.version !== BACKUP_VERSION) {
    throw new Error(`Not a ${BACKUP_FORMAT} v${BACKUP_VERSION} file`);
  }
  if (!data.settings || !Object.values(data.settings).every(isLine)) {
    throw new Error('The backup file is damaged');
  }
  if (data.password != null && !isLine(data.password)) {
    throw new Error('The backup file is damaged');
  }
  return data as Backup;
}

export interface Difference {
  key: string;
  current: string | null;
  saved: string;
  secret: boolean;
}

/** Settings of the file that the node holds differently and can be written back. */
export function diffBackup(current: Backup, saved: Backup): Difference[] {
  const differences: Difference[] = SETTINGS.filter((s) => {
    const wanted = saved.settings[s.key];
    return (
      wanted !== undefined &&
      wanted !== current.settings[s.key] &&
      s.write(wanted).length > 0 &&
      // There is no command that sets an empty trigger or text.
      (wanted !== '' || ['ro.password', 'z.room.password', 'extra.sf'].includes(s.key))
    );
  }).map((s) => ({
    key: s.key,
    current: current.settings[s.key] ?? null,
    saved: saved.settings[s.key],
    secret: Boolean(s.secret),
  }));
  if (saved.password && saved.password !== current.password) {
    differences.push({
      key: ADMIN_PASSWORD,
      current: current.password,
      saved: saved.password,
      secret: true,
    });
  }
  return differences;
}

export function restoreCommands(saved: Backup, keys: Set<string>): string[] {
  const commands = SETTINGS.filter(
    (s) => keys.has(s.key) && saved.settings[s.key] !== undefined
  ).flatMap((s) => s.write(saved.settings[s.key]));
  // Last, so that the rest is written with the session the node already accepted
  if (keys.has(ADMIN_PASSWORD) && saved.password) commands.push(`password ${saved.password}`);
  return commands;
}

/** Run every command; a refused one does not stop the rest. */
export async function restoreBackup(cli: NodeCli, commands: string[]): Promise<string[]> {
  const refused: string[] = [];
  for (const command of commands) {
    const reply = (await cli(command)).trim();
    if (isFailedReply(reply)) {
      // Name the command only: its argument may be a password.
      const words = command.split(' ');
      refused.push(`${words.slice(0, words[0] === 'set' ? 2 : 1).join(' ')}: ${reply}`);
    }
  }
  return refused;
}
