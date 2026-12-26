import { describe, expect, it, vi } from 'vitest';
import {
  collectBackup,
  diffBackup,
  parseBackup,
  restoreBackup,
  restoreCommands,
} from '../firmware/backup';
import { normalizeUrl } from '../firmware/instances';
import { releaseVersion } from '../firmware/updates';

const NODE: Record<string, string> = {
  'get name': '> Montjuic',
  'get radio': '> 869.618,62.5,7,6',
  'get guest.password': '> hola',
  'mc.fw.drop': '> advert 4 text 0',
  'mt.zerohop': '> auto !a1b2c3d4',
  'get role': '> repeater',
  'get public.key': '> abcd',
  'get prv.key': `> ${'a'.repeat(128)}`,
};
const cli = vi.fn(async (command: string) => NODE[command] ?? 'Error: unknown');

describe('node backup', () => {
  it('leaves secrets out unless asked', async () => {
    const { backup } = await collectBackup(cli, { secrets: false });
    expect(backup.settings).toEqual({
      name: 'Montjuic',
      radio: '869.618,62.5,7,6',
      'z.mc.fw.drop': 'advert text',
      'z.mt.zerohop': 'auto !a1b2c3d4',
    });
    expect(backup.identity).toBeNull();
    expect(cli).not.toHaveBeenCalledWith('get prv.key');
    expect(cli).not.toHaveBeenCalledWith('get guest.password');

    const full = await collectBackup(cli, { secrets: true });
    expect(full.backup.settings['guest.password']).toBe('hola');
    expect(full.backup.identity?.prv).toHaveLength(128);
  });

  it('writes back only what differs and is chosen, in the current syntax', async () => {
    const { backup } = await collectBackup(cli, { secrets: false });
    const saved = parseBackup(
      JSON.stringify({
        ...backup,
        settings: { ...backup.settings, name: 'Tibidabo', 'z.mt.zerohop': 'off', repeat: 'off' },
      })
    );
    expect(diffBackup(backup, saved).map((d) => d.key)).toEqual(['name', 'repeat', 'z.mt.zerohop']);
    expect(restoreCommands(saved, new Set(['name', 'z.mt.zerohop']))).toEqual([
      'set name Tibidabo',
      'mt.zerohop off',
      'mt.zerohop.clear',
    ]);
  });

  it('can set a node back to having no extra SF', async () => {
    const none = vi.fn(async (command: string) =>
      command === 'get extra.sf' ? 'No extra SF configured' : 'Error: unknown'
    );
    const { backup } = await collectBackup(none, { secrets: false });
    expect(backup.settings['extra.sf']).toBe('');
    const now = { ...backup, settings: { 'extra.sf': '10,11' } };
    expect(diffBackup(now, backup).map((d) => d.key)).toEqual(['extra.sf']);
    expect(restoreCommands(backup, new Set(['extra.sf']))).toEqual(['set extra.sf off']);
  });

  it('never shows a password among the refused commands', async () => {
    expect(
      await restoreBackup(cli, ['password hunter2', 'mc.room.password x', 'set guest.password y'])
    ).toEqual([
      'password: Error: unknown',
      'mc.room.password: Error: unknown',
      'set guest.password: Error: unknown',
    ]);
  });

  it('offers the admin password of the file, and restores it last', async () => {
    const { backup } = await collectBackup(cli, { secrets: false });
    const saved = { ...backup, password: 'hunter2', settings: { name: 'Tibidabo' } };
    const [, password] = diffBackup(backup, saved);
    expect(password).toMatchObject({ key: 'password', secret: true });
    expect(restoreCommands(saved, new Set(['password', 'name']))).toEqual([
      'set name Tibidabo',
      'password hunter2',
    ]);
    expect(
      diffBackup({ ...backup, password: 'hunter2' }, { ...backup, password: 'hunter2' })
    ).toEqual([]);
  });

  it('retries a silent read once and then gives up', async () => {
    const silent = vi.fn(async () => '(no response - command may have been processed)');
    await expect(collectBackup(silent, { secrets: false })).rejects.toThrow('No reply');
    expect(silent).toHaveBeenCalledTimes(2);
    expect(await restoreBackup(silent, ['set name X'])).toHaveLength(1);
  });

  it('rejects other files and values carrying a second line', () => {
    expect(() => parseBackup('{}')).toThrow();
    expect(() =>
      parseBackup(
        JSON.stringify({
          format: 'zephtacore-node-backup',
          version: 1,
          settings: { name: 'a\nerase' },
        })
      )
    ).toThrow();
  });
});

describe('instances and releases', () => {
  it('accepts web addresses only', () => {
    expect(normalizeUrl('http://pi.local:8001/')).toBe('http://pi.local:8001');
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeUrl('nonsense')).toBeNull();
  });

  it('reads the version out of both tag styles', () => {
    expect(releaseVersion('meshtacore-beta-2.8.303.68c79ea')).toBe('2.8.303.68c79ea');
    expect(releaseVersion('v1.19.1-ztc.2')).toBe('1.19.1-ztc.2');
  });
});
