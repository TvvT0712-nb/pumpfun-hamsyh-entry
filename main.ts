// Entry point for the pump.fun 6h paper sprint.
// The strategy itself lives in strategy.ts: strong-curve, crowded-demand
// entries priced as tight limit orders, with shock/stop/trailing/flow exits.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
