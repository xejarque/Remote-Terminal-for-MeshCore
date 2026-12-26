import { afterEach, expect, it, vi } from 'vitest';
import { BbsClient } from '../firmware/bbs/core/client';
import { bbsApi, RemoteTermBbsTransport } from '../firmware/bbs/transport';

afterEach(() => vi.restoreAllMocks());

it('does not dial again for work left over after hanging up', async () => {
  const open = vi
    .spyOn(bbsApi, 'openSession')
    .mockResolvedValue({ session: 's', first_sequence: 1 });
  const send = vi.spyOn(bbsApi, 'send').mockResolvedValue({ status: 'sent' });
  const client = new BbsClient(new RemoteTermBbsTransport('ab'.repeat(32)));

  await client.connect();
  await client.disconnect();

  await expect(client.sendCommand('NODE')).rejects.toThrow('The call has ended');
  expect(open).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
});

it('stays hung up if that happens while still dialling', async () => {
  let answer = () => {};
  vi.spyOn(bbsApi, 'openSession').mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = () => resolve({ session: 's', first_sequence: 1 });
      })
  );
  const transport = new RemoteTermBbsTransport('ab'.repeat(32));

  const dialling = transport.connect();
  await transport.disconnect();
  answer();

  await expect(dialling).rejects.toThrow('The call has ended');
  expect(transport.status).toBe('disconnected');
});
