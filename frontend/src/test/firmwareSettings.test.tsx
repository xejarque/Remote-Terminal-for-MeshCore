import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { firmwareApi, type FirmwareCommand } from '../firmware/api';
import { toParamValues } from '../firmware/commandValues';
import { setLang } from '../firmware/i18n';
import { SettingsFirmwareSection } from '../firmware/SettingsFirmwareSection';
import type { HealthStatus } from '../types';

const radio: FirmwareCommand = {
  id: 'radio',
  group: 'radio',
  kind: 'setting',
  read: 'get radio',
  write: 'set radio {freq},{sf}',
  params: [
    { key: 'freq', type: 'number' },
    { key: 'sf', type: 'int' },
  ],
  risk: 'danger',
  secret: false,
  title: { es: 'Parámetros de radio', en: 'Radio parameters' },
  help: { es: 'Ayuda', en: 'Help' },
};

function health(capabilities: string[]): HealthStatus {
  return {
    radio_connected: true,
    radio_firmware: { kind: 'zephtacore', capabilities },
  } as HealthStatus;
}

describe('firmware settings', () => {
  beforeEach(() => {
    setLang('es');
    vi.spyOn(firmwareApi, 'catalog').mockResolvedValue({
      firmware: 'zephtacore',
      commands: [radio],
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('explains itself when the radio has no CLI', () => {
    render(<SettingsFirmwareSection health={health([])} />);
    expect(screen.getByText(/no tiene consola local/)).toBeInTheDocument();
    expect(firmwareApi.catalog).not.toHaveBeenCalled();
  });

  it('reads a value into the inputs and asks before a dangerous write', async () => {
    vi.spyOn(firmwareApi, 'readSettings').mockResolvedValue({
      values: { radio: { value: '869.618,7', error: null } },
    });
    const write = vi
      .spyOn(firmwareApi, 'writeSetting')
      .mockResolvedValue({ command: 'x', reply: 'OK', ok: true });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<SettingsFirmwareSection health={health(['local_cli'])} />);
    fireEvent.click(await screen.findByRole('button', { name: /Radio y CAD/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Leer' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Parámetros de radio: freq')).toHaveValue('869.618')
    );

    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(confirm).toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith('radio', { freq: '869.618', sf: '7' }, true)
    );
  });

  it('splits reported values per parameter', () => {
    const toggle = { ...radio, params: [{ key: 'value', type: 'toggle' as const }] };
    expect(toParamValues(toggle, 'on (saved)')).toEqual({ value: 'on' });
    expect(toParamValues(radio, '869.618, 7')).toEqual({ freq: '869.618', sf: '7' });
  });
});
