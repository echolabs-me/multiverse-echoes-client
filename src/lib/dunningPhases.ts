import type { DunningPhase } from '../types/generated.ts';

/** Every phase, by name: one the server adds fails the type check here until
 *  it is named. */
const PHASES: Record<DunningPhase, true> = {
  active: true,
  renewal_pending: true,
  renewal_imminent: true,
  grace_period: true,
  lapsed: true,
};

/** The dunning phases, in the order a subscription passes through them. */
export const DUNNING_PHASES = Object.keys(PHASES) as readonly DunningPhase[];
