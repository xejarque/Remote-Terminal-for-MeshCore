import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { NetworkFilterControl } from '../firmware/NetworkControls';
import {
  channelDisplayName,
  channelNetwork,
  setNetworkFilter,
  useNetworkFilter,
} from '../firmware/network';

function Probe({ available }: { available: boolean }) {
  const { filter, shows } = useNetworkFilter(available);
  return (
    <>
      <NetworkFilterControl value={filter} />
      <p>{`mc:${shows('mc')} mt:${shows('mt')}`}</p>
    </>
  );
}

describe('network helpers', () => {
  beforeEach(() => setNetworkFilter('all'));

  it('tells Meshtastic slots from MeshCore channels', () => {
    expect(channelNetwork('#mt-sfnarrow')).toBe('mt');
    expect(channelNetwork('#mtb')).toBe('mc');
    expect(channelDisplayName('#mt-sfnarrow')).toBe('sfnarrow');
    expect(channelDisplayName('#cat')).toBe('#cat');
  });

  it('filters one network at a time', () => {
    render(<Probe available />);
    fireEvent.click(screen.getByRole('button', { name: 'Meshtastic' }));
    expect(screen.getByText('mc:false mt:true')).toBeInTheDocument();
  });

  it('never hides anything without Meshtastic conversations', () => {
    setNetworkFilter('mt');
    render(<Probe available={false} />);
    expect(screen.getByText('mc:true mt:true')).toBeInTheDocument();
  });
});
