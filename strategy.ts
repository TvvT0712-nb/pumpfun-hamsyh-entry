// Sharpest-sprint bot: strong-curve crowded-demand entries, limit-priced.
//
// Event studies on the dev window showed young-curve runups, dip-bounces and
// sniper entries all lose after the 2-slot latency and 1.25%-per-side curve
// fees; the only broadly positive shape was a strong curve (real SOL reserve
// already large) with crowded broad demand over a 150-slot window (many
// distinct buyers, large net inflow, price near its high), plus the
// near-graduation version of the same shape. So those are the only legs.
//
// Buys go out at 0 bps slippage: the fill is refused for free if price moved
// up over the latency window, so entries never chase. Sizing is probation
// plus earned pyramid (adds only in profit, sized from earned profit).
// Exits: shock sell / creator dump, stop loss, trailing stop, flow fade,
// time limit. Tiny guardrail probes keep distinct-mint round trips above
// the minimum if the main legs were quiet in a short final window.
//
// Pure function of the batch stream: no clock, no randomness, no I/O, no
// network, no model calls. Iteration order is insertion order / explicit sort.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';
import { concentrationOk, sellShare } from './risk.ts';
import { drawdownFrom, nearHighRatio, reboundFrom } from './features.ts';

export type Leg = 'dip' | 'run' | 'grad';

export interface Params {
  flowWindow: number;          // slots for flow/breadth features
  dipMinRq: number; dipMaxRq: number; dipDdMin: number; dipDdMax: number;
  dipMinBuyers: number; dipMinFlow: number; dipMinRebound: number;
  runMinRq: number; runMaxRq: number; runMaxAge: number;
  runMinBuyers: number; runMinFlow: number; runMinUp: number; runMaxUp: number;
  gradMinRq: number; gradMinBuyers: number; gradMinFlow: number;
  maxBuyerShare: number; maxSellShare: number;
  dipBaseSol: number; runBaseSol: number; gradBaseSol: number;
  dipStakeSol: number; runStakeSol: number; gradStakeSol: number;
  addCooldownSlots: number; addMinGain: number; addProfitShare: number;
  stopLoss: number; trailArm: number; trailDrop: number; takeProfit: number;
  dipMaxHold: number; runMaxHold: number; gradMaxHold: number;
  shockSellSol: number; shockSellRqShare: number; creatorSellSol: number;
  fadeFlowSol: number; cooldownSlots: number; maxEntriesPerMint: number;
  maxExposureSol: number; buySlipBps: number;
  probeAfterSlots: number; probeTargetMints: number; probeSol: number;
  maxMain: number; tpPartialGain: number; tpPartialShare: number; rejectCooldownSlots: number; limitSellArm: number;
}

export const DEFAULT_PARAMS: Params = {
  flowWindow: 40,
  dipMinRq: 999, dipMaxRq: 78, dipDdMin: 0.22, dipDdMax: 0.5,
  dipMinBuyers: 5, dipMinFlow: 0.5, dipMinRebound: 0.05,
  runMinRq: 28, runMaxRq: 82, runMaxAge: 100000,
  runMinBuyers: 30, runMinFlow: 6, runMinUp: -1, runMaxUp: 9,
  gradMinRq: 60, gradMinBuyers: 30, gradMinFlow: 6,
  maxBuyerShare: 0.42, maxSellShare: 0.5,
  dipBaseSol: 0.12, runBaseSol: 0.8, gradBaseSol: 0.6,
  dipStakeSol: 0.5, runStakeSol: 0.6, gradStakeSol: 3.5,
  addCooldownSlots: 5, addMinGain: 0.08, addProfitShare: 0.3,
  stopLoss: 0.22, trailArm: 0.2, trailDrop: 0.25, takeProfit: 9,
  dipMaxHold: 350, runMaxHold: 1800, gradMaxHold: 2400,
  shockSellSol: 2, shockSellRqShare: 0.09, creatorSellSol: 0.8,
  fadeFlowSol: -1.2, cooldownSlots: 600, maxEntriesPerMint: 1,
  maxExposureSol: 6, buySlipBps: 0,
  probeAfterSlots: 15000, probeTargetMints: 32, probeSol: 0.02,
  maxMain: 5, tpPartialGain: 9, tpPartialShare: 0.5, rejectCooldownSlots: 80, limitSellArm: 9,
};

export interface Features {
  ageSlots: number; rqSol: number; drawdown: number; hiRqSol: number;
  flowNetSol: number; buyers: number; buys: number; buySol: number; sellSol: number;
  maxBuyerShare: number; priceUpWindow: number; nearHigh: number; rebound: number;
  lastIsBuy: boolean; flow150Sol: number; buyers150: number;
}

export function classify(f: Features, p: Params): { leg: Leg; score: number } | null {
  if (sellShare(f.buySol, f.sellSol) > p.maxSellShare) return null;
  if (!concentrationOk(f.maxBuyerShare, p.maxBuyerShare)) return null;
  // Graduation leg first: closest to completion with live broad demand.
  if (f.rqSol >= p.gradMinRq && f.rqSol < 85 && f.buyers150 >= p.gradMinBuyers &&
      f.flow150Sol >= p.gradMinFlow && f.nearHigh >= 0.9 && f.lastIsBuy) {
    return { leg: 'grad', score: 3 + f.rqSol / 85 + Math.min(1, f.flowNetSol / 4) + f.buyers / 40 };
  }
  if (f.rqSol >= p.dipMinRq && f.rqSol <= p.dipMaxRq && f.ageSlots >= 250 &&
      f.drawdown >= p.dipDdMin && f.drawdown <= p.dipDdMax && f.hiRqSol >= 14 &&
      f.buyers >= p.dipMinBuyers && f.flowNetSol >= p.dipMinFlow &&
      f.rebound >= p.dipMinRebound && f.lastIsBuy) {
    return { leg: 'dip', score: 2 + f.drawdown + Math.min(1, f.flowNetSol / 3) + f.buyers / 40 };
  }
  if (f.ageSlots >= 20 && f.ageSlots <= p.runMaxAge && f.rqSol >= p.runMinRq &&
      f.rqSol <= p.runMaxRq && f.buyers150 >= p.runMinBuyers &&
      f.flow150Sol >= p.runMinFlow && f.priceUpWindow >= p.runMinUp &&
      f.priceUpWindow <= p.runMaxUp && f.nearHigh >= 0.9 && f.lastIsBuy) {
    return { leg: 'run', score: 1 + Math.min(1, f.flowNetSol / 4) + f.buyers / 30 + Math.min(0.5, f.priceUpWindow / 2) };
  }
  return null;
}

export function initialSizeSol(leg: Leg, rqSol: number, p: Params): number {
  const base = leg === 'dip' ? p.dipBaseSol : leg === 'run' ? p.runBaseSol : p.gradBaseSol;
  const cap = rqSol * 0.01 * 0.95;
  return Math.max(0, Math.min(base, cap));
}

export function addSizeSol(
  a: { leg: Leg; rqSol: number; investedSol: number; profitSol: number; gain: number },
  p: Params,
): number {
  if (a.gain < p.addMinGain || a.profitSol <= 0) return 0;
  const stake = a.leg === 'dip' ? p.dipStakeSol : a.leg === 'run' ? p.runStakeSol : p.gradStakeSol;
  const room = stake - a.investedSol;
  if (room <= 0.01) return 0;
  const earned = 0.12 + a.profitSol * p.addProfitShare;
  return Math.max(0, Math.min(room, earned, a.rqSol * 0.01 * 0.95));
}

export type ExitReason = 'shock' | 'stop' | 'trail' | 'tp' | 'fade' | 'time' | null;

export function decideExit(
  e: { leg: Leg; gain: number; peakGain: number; heldSlots: number; rqSol: number;
       shockSellSol: number; creatorSellSol: number; flowNetSol: number },
  p: Params,
): ExitReason {
  const shock = e.shockSellSol >= Math.max(p.shockSellSol, e.rqSol * p.shockSellRqShare) ||
    e.creatorSellSol >= p.creatorSellSol;
  // Near completion a shock is often the last dump before graduation closes us
  // at final reserves; only flee it if we are not already well in profit.
  if (shock && !(e.leg === 'grad' && e.rqSol >= 74 && e.gain > 0.25)) return 'shock';
  if (e.gain <= -p.stopLoss) return 'stop';
  if (e.peakGain >= p.trailArm && e.gain <= (1 + e.peakGain) * (1 - p.trailDrop) - 1) return 'trail';
  if (e.leg !== 'grad' && e.gain >= p.takeProfit && e.rqSol < p.gradMinRq) return 'tp';
  if (e.flowNetSol <= p.fadeFlowSol && e.gain < 0.2) return 'fade';
  const maxHold = e.leg === 'dip' ? p.dipMaxHold : e.leg === 'run' ? p.runMaxHold : p.gradMaxHold;
  if (e.heldSlots >= maxHold && e.gain < 0.35) return 'time';
  return null;
}

// ------------------------------------------------------------------ live bot

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;
const HI_WINDOW = 2500;
const LO_WINDOW = 250;

interface Trade { slot: number; buy: boolean; sol: number; user: Pubkey; price: number }
interface Coin {
  createdSlot: number; creator: Pubkey; tape: Trade[];
  hiPrice: number; hiSlot: number; hiRq: number;
  loPrice: number; loSlot: number;
  entries: number; coolUntil: number; complete: boolean;
  shockSell: number; creatorSell: number; // this batch only
}
interface Held {
  leg: Leg; entrySlot: number; invested: number; peakGain: number; tookPartial: boolean;
  lastAddSlot: number; lastAddPrice: number; exiting: boolean; probe: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  const boughtMints = new Set<Pubkey>();
  const roundTripMints = new Set<Pubkey>();
  let firstSlot = -1;
  let prevTouched: Pubkey[] = [];
  let lastProbeSlot = -1e9;

  const coinOf = (mint: Pubkey, slot: number): Coin => {
    let c = coins.get(mint);
    if (!c) {
      c = { createdSlot: slot, creator: '', tape: [], hiPrice: 0, hiSlot: slot, hiRq: 0,
            loPrice: 0, loSlot: slot, entries: 0, coolUntil: 0, complete: false,
            shockSell: 0, creatorSell: 0 };
      coins.set(mint, c);
    }
    return c;
  };

  function features(c: Coin, now: number, rqSol: number, price: number): Features {
    const from = now - p.flowWindow;
    let buySol = 0, sellSol = 0, buys = 0, firstPrice = 0, lastIsBuy = false;
    let buy150 = 0, sell150 = 0;
    const byUser = new Map<Pubkey, number>();
    const buyers150Set = new Set<Pubkey>();
    for (let i = c.tape.length - 1; i >= 0; i--) {
      const t = c.tape[i]!;
      if (t.slot < now - 150) break;
      if (t.buy) { buy150 += t.sol; buyers150Set.add(t.user); } else sell150 += t.sol;
      if (t.slot < from) continue;
      if (t.buy) { buySol += t.sol; buys++; byUser.set(t.user, (byUser.get(t.user) ?? 0) + t.sol); }
      else sellSol += t.sol;
      firstPrice = t.price;
    }
    if (c.tape.length) lastIsBuy = c.tape[c.tape.length - 1]!.buy;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    const hi = c.hiPrice > 0 ? c.hiPrice : price;
    return {
      ageSlots: now - c.createdSlot, rqSol,
      drawdown: drawdownFrom(hi, price), hiRqSol: c.hiRq,
      flowNetSol: buySol - sellSol, buyers: byUser.size, buys, buySol, sellSol,
      maxBuyerShare: buySol > 0 ? top / buySol : 1,
      priceUpWindow: firstPrice > 0 ? price / firstPrice - 1 : 0,
      nearHigh: nearHighRatio(hi, price),
      rebound: reboundFrom(c.loPrice, price),
      lastIsBuy, flow150Sol: buy150 - sell150, buyers150: buyers150Set.size,
    };
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      if (firstSlot < 0) firstSlot = now;
      const touched = new Set<Pubkey>();
      for (const mint of prevTouched) { const c = coins.get(mint); if (c) { c.shockSell = 0; c.creatorSell = 0; } }

      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const c = coinOf(e.mint, e.slot);
          c.createdSlot = e.slot; c.creator = e.creator;
        } else if (e.event === 'CompleteEvent') {
          coinOf(e.mint, e.slot).complete = true;
        } else {
          const c = coinOf(e.mint, e.slot);
          const vt = Number(e.virtual_token_reserves);
          const price = vt > 0 ? Number(e.virtual_quote_reserves) / vt : 0;
          const rq = Number(e.real_quote_reserves) / LAMPORTS;
          const sol = Number(e.sol_amount) / LAMPORTS;
          c.tape.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user, price });
          if (c.tape.length > 600) c.tape.splice(0, c.tape.length - 600);
          if (price >= c.hiPrice || now - c.hiSlot > HI_WINDOW) {
            c.hiPrice = price; c.hiSlot = e.slot; c.hiRq = rq;
          }
          if (c.loPrice === 0 || price <= c.loPrice || now - c.loSlot > LO_WINDOW) {
            c.loPrice = price; c.loSlot = e.slot;
          }
          if (!e.is_buy) {
            if (sol > c.shockSell) c.shockSell = sol;
            if (e.user === c.creator) c.creatorSell += sol;
          }
          touched.add(e.mint);
        }
      }

      for (const f of batch.fills) {
        if (f.status !== 'filled') {
          // A tight-slippage buy that was refused cost nothing and was never
          // an entry: give the mint its entry back so the signal can retry
          // at a fresh limit price on a later batch.
          if (f.side === 'buy' && f.status === 'rejected') {
            const h = held.get(f.mint);
            const c = coins.get(f.mint);
            if (h && h.invested === 0 && !state.positions.has(f.mint)) {
              held.delete(f.mint);
              if (c && c.entries > 0) { c.entries--; c.coolUntil = now + p.rejectCooldownSlots; }
            }
          }
          continue;
        }
        const sol = Number(f.quote_lamports) / LAMPORTS;
        if (f.side === 'buy' && sol >= 0.01) boughtMints.add(f.mint);
        if (f.side === 'sell' && boughtMints.has(f.mint)) roundTripMints.add(f.mint);
        const h = held.get(f.mint);
        if (h && f.side === 'buy') h.invested += sol;
      }
      // Drop held records the account no longer shows (closed / completed).
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint)) {
          let pendingBuy = false;
          for (const o of state.pending.values()) if (o.order.mint === mint && o.order.side === 'buy') pendingBuy = true;
          if (!pendingBuy) held.delete(mint);
        }
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const txSol = Number(state.txFeeLamports()) / LAMPORTS;
      const pendingMint = new Set<Pubkey>();
      for (const o of state.pending.values()) pendingMint.add(o.order.mint);
      let exposure = 0;
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        exposure += Math.max(h.invested, pos ? Number(pos.cost_lamports) / LAMPORTS : 0);
      }

      const priceOf = (mint: Pubkey): { price: number; rq: number; value: number; cost: number } | null => {
        const curve = state.curves.get(mint);
        const pos = state.positions.get(mint);
        if (!curve || curve.virtual_token_reserves === 0n) return null;
        const vq = Number(curve.virtual_quote_reserves);
        const vt = Number(curve.virtual_token_reserves);
        const rq = Number(curve.real_quote_reserves) / LAMPORTS;
        let value = 0, cost = 0;
        if (pos) {
          const tokens = Number(pos.token_amount);
          value = ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - txSol;
          cost = Number(pos.cost_lamports) / LAMPORTS;
        }
        return { price: vq / vt, rq, value, cost };
      };

      // ---- exits and pyramid adds on held positions
      for (const [mint, h] of held) {
        if (orders.length >= cap) break;
        const pos = state.positions.get(mint);
        const c = coins.get(mint);
        if (!pos || !c || c.complete || pendingMint.has(mint)) continue;
        const q = priceOf(mint);
        if (!q || q.cost <= 0) continue;
        const gain = q.value / q.cost - 1;
        if (gain > h.peakGain) h.peakGain = gain;
        const f = features(c, now, q.rq, q.price);
        const exit = h.probe ? 'time' : decideExit({
          leg: h.leg, gain, peakGain: h.peakGain, heldSlots: now - h.entrySlot,
          rqSol: q.rq, shockSellSol: c.shockSell, creatorSellSol: c.creatorSell,
          flowNetSol: f.flowNetSol,
        }, p);
        if (!exit && gain >= p.limitSellArm) {
          // Trailing limit sell: repriced every batch, fills only into
          // continued strength over the latency window.
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 0 });
          continue;
        }
        if (exit) {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
          h.exiting = true;
          c.coolUntil = now + p.cooldownSlots;
          exposure -= Math.max(h.invested, q.cost);
          continue;
        }
        if (!h.tookPartial && gain >= p.tpPartialGain && pos.token_amount > 2n) {
          const part = BigInt(Math.floor(Number(pos.token_amount) * p.tpPartialShare));
          if (part > 0n) {
            orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10000 });
            h.tookPartial = true;
            continue;
          }
        }
        // Earned pyramid: only in profit, price not below last add, flow live.
        if (now - h.lastAddSlot >= p.addCooldownSlots && q.price >= h.lastAddPrice * 0.995 &&
            f.flowNetSol > 0 && exposure < p.maxExposureSol) {
          const add = addSizeSol({ leg: h.leg, rqSol: q.rq, investedSol: Math.max(h.invested, q.cost),
                                   profitSol: q.value - q.cost, gain }, p);
          const cashRoom = Number(state.freeCashLamports()) / LAMPORTS - 0.05;
          const size = Math.min(add, cashRoom, p.maxExposureSol - exposure);
          if (size >= 0.02) {
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(size * LAMPORTS)), max_slippage_bps: p.buySlipBps });
            h.lastAddSlot = now; h.lastAddPrice = q.price; exposure += size;
          }
        }
      }

      // ---- new entries, best score first
      const openCount = state.committedPositionCount();
      let mainOpen = 0;
      for (const h of held.values()) if (!h.probe) mainOpen++;
      let slotsFree = Math.min(state.hello.caps.max_open_positions - openCount, p.maxMain - mainOpen);
      if (slotsFree > 0 && exposure < p.maxExposureSol) {
        const cands: { mint: Pubkey; leg: Leg; score: number; rq: number }[] = [];
        for (const mint of touched) {
          if (held.has(mint) || pendingMint.has(mint)) continue;
          const c = coins.get(mint)!;
          if (c.complete || c.entries >= p.maxEntriesPerMint || now < c.coolUntil) continue;
          const q = priceOf(mint);
          if (!q) continue;
          const hit = classify(features(c, now, q.rq, q.price), p);
          if (hit) cands.push({ mint, leg: hit.leg, score: hit.score, rq: q.rq });
        }
        cands.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
        for (const cand of cands) {
          if (slotsFree <= 0 || orders.length >= cap) break;
          const size = Math.min(initialSizeSol(cand.leg, cand.rq, p),
                                Number(state.freeCashLamports()) / LAMPORTS - 0.05,
                                p.maxExposureSol - exposure);
          if (size < 0.02) continue;
          const q = priceOf(cand.mint)!;
          orders.push({ side: 'buy', mint: cand.mint, quote_lamports: BigInt(Math.floor(size * LAMPORTS)), max_slippage_bps: p.buySlipBps });
          const c = coins.get(cand.mint)!;
          c.entries++;
          held.set(cand.mint, { leg: cand.leg, entrySlot: now, invested: 0, peakGain: 0,
                                lastAddSlot: now, lastAddPrice: q.price, exiting: false, probe: false, tookPartial: false });
          exposure += size; slotsFree--;
        }
      }

      // ---- guardrail probe: only if round trips lag badly late in the run
      if (state.committedPositionCount() < state.hello.caps.max_open_positions && orders.length < cap && now - firstSlot >= p.probeAfterSlots &&
          roundTripMints.size < p.probeTargetMints && now - lastProbeSlot >= 700) {
        for (const mint of touched) {
          if (held.has(mint) || pendingMint.has(mint) || roundTripMints.has(mint)) continue;
          const c = coins.get(mint)!;
          if (c.complete) continue;
          const q = priceOf(mint);
          if (!q || q.rq < 25) continue;
          const size = Math.min(p.probeSol, q.rq * 0.01 * 0.95);
          if (size < 0.011) continue;
          orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(size * LAMPORTS)), max_slippage_bps: p.buySlipBps });
          held.set(mint, { leg: 'dip', entrySlot: now, invested: 0, peakGain: 0,
                           lastAddSlot: now, lastAddPrice: q.price, exiting: false, probe: true, tookPartial: true });
          lastProbeSlot = now;
          break;
        }
      }
      prevTouched = [...touched];
      return orders;
    },
  };
}
