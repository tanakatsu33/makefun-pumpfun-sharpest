import { runBot } from './vendor/agentfun-bot.ts';
import { SprintBot } from './strategy.ts';

await runBot(new SprintBot());
