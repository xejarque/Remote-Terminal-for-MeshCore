import { describe, expect, it } from 'vitest';
import type { FirmwareCommand } from '../firmware/api';
import { toParamValues } from '../firmware/commandValues';

const command = (type: string) => ({ params: [{ key: 'value', type }] }) as FirmwareCommand;

describe('values as a T1000-E reports them', () => {
  it('keeps only the number of a numeric setting', () => {
    expect(toParamValues(command('int'), '10.0%')).toEqual({ value: '10.0' });
    expect(toParamValues(command('int'), '3200 mV')).toEqual({ value: '3200' });
    expect(toParamValues(command('int'), '1 (sound+vib)')).toEqual({ value: '1' });
  });

  it('leaves the field empty when there is no number to keep', () => {
    expect(toParamValues(command('int'), 'Removed - Automatic AGC reset is on').value).toBe('');
  });

  it('never offers to write back a placeholder', () => {
    for (const said of ['(none)', '(set)', '(not set)', 'No extra SF configured']) {
      expect(toParamValues(command('text'), said)).toEqual({ value: '' });
    }
  });

  it('reads a duty cycle that is always on', () => {
    expect(toParamValues(command('int'), 'always on (0)')).toEqual({ value: '0' });
  });

  it('does not split a list of drop rules into the fields', () => {
    const drop = { params: [{ key: 'rule' }, { key: 'value' }] } as FirmwareCommand;
    expect(toParamValues(drop, 'text 3 position 0')).toEqual({ rule: '', value: '' });
  });

  it('offers to set again only a channel with the public key', () => {
    const channel = { ...command('text'), id: 'mt.channel' };
    expect(toParamValues(channel, 'LongFast (default key)')).toEqual({ value: 'LongFast default' });
    expect(toParamValues(channel, 'Ours (custom key)')).toEqual({ value: '' });
  });

  it('reads the state at the start of a long report', () => {
    expect(toParamValues(command('toggle'), 'on eligible=0 votes=0/0\r\n 788c h0')).toEqual({
      value: 'on',
    });
  });
});
