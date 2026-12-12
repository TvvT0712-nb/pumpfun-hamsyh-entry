// Risk helpers for the pump.fun paper sprint.
//
// These pure functions encode the guardrails that sit around the main
// strong-curve strategy: how much exposure is allowed, when a signal is
// strong enough to act on, and how exits are prioritised when several
// reasons fire in the same batch. Keeping them separate makes each rule
// unit-testable without replaying a whole batch stream.

export interface ExposureView {
  openPositions: number;
  investedSol: number;
  pendingBuys: number;
}

export interface SignalView {
  score: number;
  buyers: number;
  flowNetSol: number;
  nearHigh: number;
  sellShare: number;
}

// A signal must clear every breadth gate before capital is committed.
// One large buyer is not demand; it is a single exit waiting to happen.
export function breadthOk(s: SignalView, minBuyers: number): boolean {
  if (s.buyers < minBuyers) return false;
  if (s.flowNetSol <= 0) return false;
  if (s.nearHigh < 0.85) return false;
  if (s.sellShare > 0.5) return false;
  return true;
}

// Rank competing signals so the strongest crowded curve wins the slot
// when several mints qualify in one batch.
export function rankSignals<T extends SignalView>(signals: T[]): T[] {
  return [...signals].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.buyers !== a.buyers) return b.buyers - a.buyers;
    return b.flowNetSol - a.flowNetSol;
  });
}

// Exposure is capped in SOL, not in position count, because a single
// graduation leg can be several times the size of a probe.
export function exposureRoom(view: ExposureView, capSol: number): number {
  const used = view.investedSol + view.pendingBuys;
  const room = capSol - used;
  return room > 0 ? room : 0;
}

export function canOpen(view: ExposureView, capSol: number, maxMain: number): boolean {
  if (view.openPositions >= maxMain) return false;
  return exposureRoom(view, capSol) > 0.01;
}

// Probation sizing: the first fill is deliberately small. Size is earned
// by the market moving our way, never granted up front.
export function probationSize(baseSol: number, rqSol: number): number {
  const curveCap = rqSol * 0.0095;
  const sized = Math.min(baseSol, curveCap);
  return sized > 0 ? sized : 0;
}

// Pyramid adds are funded from realised paper profit on the same mint.
// If the position has not paid for its own add, the add does not happen.
export function earnedAdd(profitSol: number, share: number, roomSol: number): number {
  if (profitSol <= 0) return 0;
  if (roomSol <= 0.01) return 0;
  const earned = 0.12 + profitSol * share;
  return Math.min(earned, roomSol);
}

// Exit priority when several triggers fire together: a shock dump is
// information about other people's intent and outranks our own stops.
export type ExitKind = 'shock' | 'stop' | 'trail' | 'tp' | 'fade' | 'time';

const EXIT_ORDER: Record<ExitKind, number> = {
  shock: 0,
  stop: 1,
  trail: 2,
  tp: 3,
  fade: 4,
  time: 5,
};

export function strongestExit(reasons: ExitKind[]): ExitKind | null {
  if (reasons.length === 0) return null;
  let best = reasons[0]!;
  for (const reason of reasons) {
    if (EXIT_ORDER[reason] < EXIT_ORDER[best]) best = reason;
  }
  return best;
}

// Trailing stop arithmetic in gain space: arm only after a real peak,
// then exit when the retrace from that peak exceeds the drop budget.
export function trailTriggered(peakGain: number, gain: number, arm: number, drop: number): boolean {
  if (peakGain < arm) return false;
  const floor = (1 + peakGain) * (1 - drop) - 1;
  return gain <= floor;
}

// A creator sell is treated more harshly than an anonymous sell of the
// same size, because the creator knows what is coming next.
export function shockTriggered(
  shockSellSol: number,
  creatorSellSol: number,
  rqSol: number,
  shockSol: number,
  shockShare: number,
  creatorSol: number,
): boolean {
  const anonymousBar = Math.max(shockSol, rqSol * shockShare);
  if (shockSellSol >= anonymousBar) return true;
  return creatorSellSol >= creatorSol;
}

// Near graduation, a late dump can be the final shakeout before the
// curve completes at final reserves. Well-in-profit graduation legs
// ride through it instead of selling into the shakeout.
export function rideThroughShock(leg: string, rqSol: number, gain: number): boolean {
  return leg === 'grad' && rqSol >= 74 && gain > 0.25;
}

// Flow fade: net outflow over the window while barely in profit means
// the crowd that justified entry has already left.
export function flowFaded(flowNetSol: number, gain: number, fadeSol: number): boolean {
  return flowNetSol <= fadeSol && gain < 0.2;
}

// Time exit only applies to positions that never proved themselves.
// A position up strongly is allowed to keep running past the clock.
export function timeExpired(heldSlots: number, gain: number, maxHold: number): boolean {
  return heldSlots >= maxHold && gain < 0.35;
}

// Guardrail probes exist only to satisfy the distinct-mint round-trip
// minimum in a quiet final window. They are tiny, late, and never
// allowed to compete with a real signal for capital.
export function probeDue(
  slotsElapsed: number,
  roundTrips: number,
  afterSlots: number,
  targetMints: number,
): boolean {
  if (slotsElapsed < afterSlots) return false;
  return roundTrips < targetMints;
}

export function probeSize(probeSol: number, rqSol: number): number {
  const curveCap = rqSol * 0.0095;
  return Math.max(0, Math.min(probeSol, curveCap));
}

// Rejected tight-limit buys cost nothing and must not burn the mint's
// single entry. The cooldown stops immediate re-chasing of the same
// signal at a worse price.
export function rejectCooldown(now: number, cooldownSlots: number): number {
  return now + cooldownSlots;
}

// Sell share of gross flow is the simplest wash-trading smell test:
// genuine crowded demand buys far more than it sells.
export function sellShare(buySol: number, sellSol: number): number {
  const gross = buySol + sellSol;
  if (gross <= 0) return 1;
  return sellSol / gross;
}

// Concentration: the largest single buyer must not dominate flow.
export function concentrationOk(maxBuyerShare: number, cap: number): boolean {
  return maxBuyerShare <= cap;
}

// Near-high requirement: entries happen while price holds near its
// window high, never after a collapse that flow data has not caught.
export function nearHighOk(nearHigh: number, floor: number): boolean {
  return nearHigh >= floor;
}
