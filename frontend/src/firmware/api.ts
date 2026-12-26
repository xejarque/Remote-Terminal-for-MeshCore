import { fetchJson } from '../api';
import type { Panel } from './meshtacoreReplies';

export type Risk = 'read' | 'change' | 'danger';

export interface CommandParam {
  key: string;
  type: 'toggle' | 'choice' | 'int' | 'number' | 'text';
  options?: string[] | null;
  min?: number | null;
  max?: number | null;
  hint?: string | null;
  optional?: boolean;
  secret?: boolean;
}

export interface FirmwareCommand {
  id: string;
  group: string;
  kind: 'setting' | 'action' | 'report';
  read: string | null;
  write: string | null;
  params: CommandParam[];
  risk: Risk;
  secret: boolean;
  title: { es: string; en: string };
  help: { es: string; en: string };
}

export interface CliResult {
  command: string;
  reply: string;
  ok: boolean;
}

export interface SettingValue {
  value: string | null;
  error: string | null;
}

export interface MtChannel {
  name: string;
  key_kind: string;
}

const post = <T>(url: string, body: unknown) =>
  fetchJson<T>(url, { method: 'POST', body: JSON.stringify(body) });

export const firmwareApi = {
  catalog: () => fetchJson<{ firmware: string; commands: FirmwareCommand[] }>('/firmware/catalog'),
  cli: (command: string, confirm = false) => post<CliResult>('/firmware/cli', { command, confirm }),
  readSettings: (ids: string[]) =>
    post<{ values: Record<string, SettingValue> }>('/firmware/settings/read', { ids }),
  writeSetting: (id: string, values: Record<string, string>, confirm = false) =>
    post<CliResult>('/firmware/settings/write', { id, values, confirm }),
  mtChannels: () => fetchJson<MtChannel[]>('/firmware/mt-channels'),
  addMtChannel: (name: string, key?: string) =>
    post<CliResult>('/firmware/mt-channels', { name, key: key || null }),
  remoteCatalog: () =>
    fetchJson<{ firmware: string; commands: FirmwareCommand[] }>('/firmware/catalog/remote'),
  render: (id: string, values: Record<string, string>) =>
    post<{ command: string }>('/firmware/render', { id, values }),
  meshtacorePanels: () =>
    fetchJson<{
      configured: boolean;
      panels: Panel[];
      commands: { name: string; usage?: { syntax: string }[] }[];
    }>('/firmware/meshtacore/panels'),
  removeMtChannel: (name: string) =>
    fetchJson<CliResult>(`/firmware/mt-channels/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    }),
};
