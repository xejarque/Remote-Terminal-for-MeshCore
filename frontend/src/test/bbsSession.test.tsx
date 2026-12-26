import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BbsContext, useBbsData, type BbsSession } from '../firmware/bbs/session';

it('reads what was asked for even if the screen moves on before its turn', async () => {
  const queued: [string, () => Promise<unknown>][] = [];
  const session = {
    data: {},
    reads: {},
    read: vi.fn(async (key: string, reader: () => Promise<unknown>) => {
      queued.push([key, reader]);
      return true;
    }),
    onRefresh: () => () => {},
  } as unknown as BbsSession;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BbsContext.Provider value={session}>{children}</BbsContext.Provider>
  );

  const { rerender } = renderHook(({ kind }) => useBbsData(`hof:${kind}`, async () => kind), {
    wrapper,
    initialProps: { kind: 'doors' },
  });
  await act(async () => rerender({ kind: 'chess' }));

  const results = await Promise.all(queued.map(async ([key, reader]) => [key, await reader()]));
  expect(results).toEqual([
    ['hof:doors', 'doors'],
    ['hof:chess', 'chess'],
  ]);
});
