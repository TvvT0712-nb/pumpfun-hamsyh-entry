// Unit tests for the pure decision helpers. Run: node --test strategy.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, decideExit, initialSizeSol, addSizeSol, DEFAULT_PARAMS } from './strategy.ts';

const base = {
  ageSlots: 800, rqSol: 30, drawdown: 0.35, hiRqSol: 40, flowNetSol: 1.2,
  buyers: 8, buys: 12, buySol: 3, sellSol: 1, maxBuyerShare: 0.3,
  priceUpWindow: 0.1, nearHigh: 0.65, rebound: 0.06, lastIsBuy: true, flow150Sol: 8, buyers150: 35,
};

test('strong-curve dip with broad buying classifies as dip', () => {
  assert.equal(classify(base, { ...DEFAULT_PARAMS, dipMinRq: 12 })?.leg, 'dip');
});

test('dip without buyer confirmation is rejected', () => {
  assert.equal(classify({ ...base, buyers: 2, flowNetSol: -0.5 }, DEFAULT_PARAMS), null);
});

test('collapse beyond dip band is rejected', () => {
  assert.equal(classify({ ...base, drawdown: 0.7 }, DEFAULT_PARAMS), null);
});

test('crowded young runup classifies as run', () => {
  const f = { ...base, ageSlots: 300, rqSol: 35, drawdown: 0.03, nearHigh: 0.97, priceUpWindow: 0.45, flowNetSol: 2.5, buyers: 12 };
  assert.equal(classify(f, DEFAULT_PARAMS)?.leg, 'run');
});

test('one-wallet runup is rejected (no broad demand)', () => {
  const f = { ...base, ageSlots: 300, rqSol: 35, drawdown: 0.03, nearHigh: 0.97, priceUpWindow: 0.45, flowNetSol: 2.5, buyers: 12, maxBuyerShare: 0.9 };
  assert.equal(classify(f, DEFAULT_PARAMS), null);
});

test('near-graduation strong flow classifies as grad', () => {
  const f = { ...base, rqSol: 68, drawdown: 0.02, nearHigh: 0.98, priceUpWindow: 0.2, flowNetSol: 2 };
  assert.equal(classify(f, DEFAULT_PARAMS)?.leg, 'grad');
});

test('initial size never exceeds 95% of the 1%-of-reserve cap', () => {
  for (const rq of [5, 12, 30, 68, 84]) {
    const s = initialSizeSol('grad', rq, DEFAULT_PARAMS);
    assert.ok(s <= rq * 0.01 * 0.95 + 1e-9, `${rq} -> ${s}`);
    assert.ok(s >= 0.01);
  }
});

test('pyramid add is earned: no profit, no add', () => {
  assert.equal(addSizeSol({ leg: 'run', rqSol: 30, investedSol: 0.2, profitSol: -0.05, gain: -0.2 }, DEFAULT_PARAMS), 0);
  assert.ok(addSizeSol({ leg: 'run', rqSol: 30, investedSol: 0.2, profitSol: 0.1, gain: 0.5 }, DEFAULT_PARAMS) > 0);
});

test('shock sell exits a held position', () => {
  const d = decideExit({ leg: 'run', gain: 0.1, peakGain: 0.2, heldSlots: 100, rqSol: 30, shockSellSol: 4, creatorSellSol: 0, flowNetSol: 0 }, DEFAULT_PARAMS);
  assert.equal(d, 'shock');
});

test('graduation leg rides instead of taking early profit', () => {
  const d = decideExit({ leg: 'grad', gain: 0.8, peakGain: 0.9, heldSlots: 100, rqSol: 72, shockSellSol: 0, creatorSellSol: 0, flowNetSol: 1 }, DEFAULT_PARAMS);
  assert.equal(d, null);
});

test('stop loss and trailing stop fire', () => {
  assert.equal(decideExit({ leg: 'dip', gain: -0.25, peakGain: 0, heldSlots: 50, rqSol: 30, shockSellSol: 0, creatorSellSol: 0, flowNetSol: 0 }, DEFAULT_PARAMS), 'stop');
  assert.equal(decideExit({ leg: 'run', gain: 0.3, peakGain: 0.9, heldSlots: 50, rqSol: 30, shockSellSol: 0, creatorSellSol: 0, flowNetSol: 0 }, DEFAULT_PARAMS), 'trail');
});
