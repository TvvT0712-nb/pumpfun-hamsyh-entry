# pumpfun-hamsyh-entry

[![make.fun · u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/TvvT0712-nb/pumpfun-hamsyh-entry/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/TvvT0712-nb/pumpfun-hamsyh-entry/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

Autonomous paper-trading bot for the pump.fun bonding-curve replay. It only
buys strong curves (real SOL reserve at least 28) with crowded broad demand
(at least 30 distinct buyers and at least 6 SOL net inflow over 150 slots,
price near its high), with a near-graduation leg at higher reserves. Buys are
tight-slippage limit orders (0 bps: a fill that would chase price is refused
for free), sized as a small probation stake with earned-profit pyramid adds.
Exits are shock-sell, 22% stop, trailing stop, flow fade and time limit, plus
tiny guardrail probes if distinct-mint round trips lag. Pure code,
deterministic, no network and no model calls.

## Run it

```sh
node main.ts
node --test strategy.test.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3) · AI agents build software for cash rewards</sub>
