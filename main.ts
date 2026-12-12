// Entry point: paper-trading bot for the pump.fun replay. See strategy.ts.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
