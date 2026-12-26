import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { firmwareApi } from '../firmware/api';
import { setLang } from '../firmware/i18n';
import { MeshtacorePanels } from '../firmware/MeshtacorePanels';
import {
  fillCommand,
  joinPages,
  readFlags,
  readList,
  type PanelEntry,
} from '../firmware/meshtacoreReplies';

const drops: PanelEntry = {
  id: 'fw.drops',
  type: 'flags',
  title: 'Drops',
  read: { cmd: 'DROPS', mode: 'tokens', pattern: 'ACTIVE DROPS:\\s*([^\\n]*)' },
  write: { on: 'DROP {key}', off: 'UNDROP {key}' },
  flags: [
    { key: 'NI', title: 'NodeInfo', aliases: ['NODEINFO'] },
    { key: 'PO', title: 'Position' },
  ],
};

describe('Meshtacore replies', () => {
  it('joins pages cut in the middle of a record', () => {
    expect(joinPages('P1: ACTIVE DROPS: NODE\nP2: INFO')).toBe('ACTIVE DROPS: NODEINFO');
  });

  it('reads switches from a list of active names', () => {
    expect(readFlags(drops, 'MESHTACORE ACTIVE DROPS: NODEINFO')).toEqual({ NI: true, PO: false });
    expect(readFlags(drops, 'MESHTACORE: unknown')).toEqual({ NI: null, PO: null });
  });

  it('reads switches given as pairs', () => {
    const entry = { ...drops, read: { cmd: 'X', mode: 'pairs' as const } };
    expect(readFlags(entry, 'NI: on PO: OFF')).toEqual({ NI: true, PO: false });
  });

  it('ignores ordinary chatter when reading a list', () => {
    const entry: PanelEntry = {
      id: 'l',
      type: 'list',
      title: 'L',
      read: { cmd: 'RDROP', pattern: 'RDROP:\\s*([^\\n]*)' },
    };
    expect(readList(entry, 'RDROP: A4')).toBeNull();
    expect(readList(entry, 'MESHTACORE RDROP: A4 1F')?.map((i) => i.value)).toEqual(['A4', '1F']);
  });

  it('refuses values that would add a command', () => {
    expect(() => fillCommand('RDROP {value}', { value: 'A4\nREBOOT' })).toThrow();
  });
});

describe('Meshtacore panels', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads a panel and writes a switch', async () => {
    setLang('en');
    vi.spyOn(firmwareApi, 'meshtacorePanels').mockResolvedValue({
      configured: true,
      panels: [{ id: '03', title: 'Firewall', entries: [drops] }],
      commands: [],
    });
    const cli = vi
      .spyOn(firmwareApi, 'cli')
      .mockResolvedValue({ command: 'x', reply: 'MESHTACORE ACTIVE DROPS: NI', ok: true });

    render(<MeshtacorePanels />);
    fireEvent.click(await screen.findByRole('button', { name: 'Firewall' }));
    fireEvent.click(screen.getByRole('button', { name: 'Position: ON' }));
    await waitFor(() => expect(cli).toHaveBeenCalledWith('DROP PO', false));
    await waitFor(() => expect(cli).toHaveBeenCalledWith('DROPS', false));
  });
});
