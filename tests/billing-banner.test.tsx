import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BillingBanner } from '../src/components/BillingBanner.tsx';
import { useBillingHealth } from '../src/stores/useBillingHealth.ts';
import type { DunningPhase } from '../src/types/generated.ts';

// R839.3: a phase the banner's map does not hold draws no banner, and a name
// every object inherits is no exception.

function drawn(phase: string) {
  useBillingHealth.setState({
    phase: phase as DunningPhase,
    lastPaymentFailedAt: null,
  });
  render(
    <MemoryRouter>
      <BillingBanner />
    </MemoryRouter>,
  );
  return screen.queryByTestId('billing-banner-root');
}

afterEach(() => {
  useBillingHealth.setState({ phase: null, lastPaymentFailedAt: null });
});

describe('BillingBanner', () => {
  it('draws the banner of a phase its map holds', () => {
    expect(drawn('grace_period')).toBeInTheDocument();
  });

  it.each(['constructor', '__proto__', 'brand_new'])(
    'draws none for the phase %s, which its map does not hold',
    (phase) => {
      expect(drawn(phase)).not.toBeInTheDocument();
    },
  );
});
