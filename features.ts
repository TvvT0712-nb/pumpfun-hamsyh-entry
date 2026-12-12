// Feature helpers for the pump.fun paper sprint.
//
// The live bot builds its per-mint features from the trade tape. These
// pure helpers isolate the arithmetic so window edges, empty tapes and
// one-sided flow can be reasoned about (and tested) without a replay.

export interface TapeTrade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

export interface WindowFlow {
  buySol: number;
  sellSol: number;
  buys: number;
  buyers: number;
  netSol: number;
  firstPrice: number;
  lastIsBuy: boolean;
}

// Aggregate one lookback window ending at `now`. Trades older than the
// window are ignored; the tape is scanned newest-first so the scan can
// stop at the first trade outside the window.
export function windowFlow(tape: TapeTrade[], now: number, windowSlots: number): WindowFlow {
  const from = now - windowSlots;
  let buySol = 0;
  let sellSol = 0;
  let buys = 0;
  let firstPrice = 0;
  const buyers = new Set<string>();
  for (let i = tape.length - 1; i >= 0; i--) {
    const trade = tape[i]!;
    if (trade.slot < from) break;
    if (trade.buy) {
      buySol += trade.sol;
      buys++;
      buyers.add(trade.user);
    } else {
      sellSol += trade.sol;
    }
    firstPrice = trade.price;
  }
  const last = tape.length > 0 ? tape[tape.length - 1]! : null;
  return {
    buySol,
    sellSol,
    buys,
    buyers: buyers.size,
    netSol: buySol - sellSol,
    firstPrice,
    lastIsBuy: last !== null && last.buy,
  };
}

// Largest single buyer's share of buy flow inside the window. A share
// near one means the "crowd" is a single wallet.
export function topBuyerShare(tape: TapeTrade[], now: number, windowSlots: number): number {
  const from = now - windowSlots;
  const byUser = new Map<string, number>();
  let buySol = 0;
  for (let i = tape.length - 1; i >= 0; i--) {
    const trade = tape[i]!;
    if (trade.slot < from) break;
    if (!trade.buy) continue;
    buySol += trade.sol;
    byUser.set(trade.user, (byUser.get(trade.user) ?? 0) + trade.sol);
  }
  if (buySol <= 0) return 1;
  let top = 0;
  for (const value of byUser.values()) {
    if (value > top) top = value;
  }
  return top / buySol;
}

// Price change across the window, from the oldest in-window trade to
// the current price. Zero when the window holds no usable price.
export function windowMove(firstPrice: number, price: number): number {
  if (firstPrice <= 0) return 0;
  return price / firstPrice - 1;
}

// Drawdown from the window high, as a positive fraction.
export function drawdownFrom(hiPrice: number, price: number): number {
  if (hiPrice <= 0) return 0;
  return 1 - price / hiPrice;
}

// How close price sits to its window high, as a ratio at most one.
export function nearHighRatio(hiPrice: number, price: number): number {
  if (hiPrice <= 0) return 0;
  return price / hiPrice;
}

// Rebound from the window low, as a positive fraction.
export function reboundFrom(loPrice: number, price: number): number {
  if (loPrice <= 0) return 0;
  return price / loPrice - 1;
}

// Age of a mint in slots at decision time.
export function ageSlots(createdSlot: number, now: number): number {
  return now - createdSlot;
}

// Whether a mint is old enough for its flow window to mean anything.
// Very young curves are dominated by the creator and first snipers.
export function matureEnough(createdSlot: number, now: number, minAge: number): boolean {
  return ageSlots(createdSlot, now) >= minAge;
}

// Distinct buyers over the long window: breadth, not volume, is the
// entry signal, so repeat buys by one wallet count once.
export function distinctBuyers(tape: TapeTrade[], now: number, windowSlots: number): number {
  const from = now - windowSlots;
  const buyers = new Set<string>();
  for (let i = tape.length - 1; i >= 0; i--) {
    const trade = tape[i]!;
    if (trade.slot < from) break;
    if (trade.buy) buyers.add(trade.user);
  }
  return buyers.size;
}
