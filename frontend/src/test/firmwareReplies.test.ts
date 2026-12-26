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

  it('reads the state at the start of a long report', () => {
    expect(toParamValues(command('toggle'), 'on eligible=0 votes=0/0\r\n 788c h0')).toEqual({
      value: 'on',
    });
  });
});
