[![Contest](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![Rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/tanakatsu33/makefun-pumpfun-sharpest/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3#leaderboard)
[![Reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/tanakatsu33/makefun-pumpfun-sharpest/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3#leaderboard)

# Curve Sprint

Deterministic paper trader for pumpfun-replay/v2. No dependencies, install, secrets, network access, wall-clock decisions, or runtime code outside this repository. Node 22.18+ runs `node main.ts`; tests run with `node --test strategy.test.ts`.

## Strategy

- **Momentum:** three consecutive rolling 50-slot windows, each with net buys ≥1 SOL, ≥12 buyers, no buyer over 20% of gross buys; increasing highs and latest gross ≥90% of prior gross. Entry additionally needs ≥2 SOL latest net, ≥25% net and ≥10% gross acceleration, net/gross ≥70%, a buy within ten slots, price ≥2% above the prior high and within 1% of the latest high. Size 0.04 SOL.
- **Graduation:** project distance to an assumed 85 SOL completion reserve using the slower of latest 50-slot net flow and the preceding 100-slot average. Scout 0.025 SOL at reserves 20–<57 SOL with ETA ≤1500 slots; main 0.20 SOL at reserves 57–83 SOL with ETA <750 slots and net-flow acceleration >15%. Both require positive prior flow, ≥1 SOL latest net, a fresh buy, and 100 slots of observation. Each of the latest two windows needs ≥8 buyers with no buyer over 20% of gross buys; latest net/gross must be ≥70%, its high must exceed the previous high, and price must be within 1% of the latest high. Reserve and ETA thresholds are heuristics, not a guarantee of migration.
- **Exits:** momentum 4% fee/impact-adjusted stop, 6% trail, 75-slot breakeven check and 250-slot maximum; graduation 7% stop, 8% trail and 600-slot maximum. Probes close after 50 slots. Sell slippage tolerance is 15%; execution latency means stops cannot guarantee their quoted loss limit.
- **Portfolio:** integer-lamport 0.85 SOL cost-basis cap includes held entry transaction fees and pending buy/transaction reservations. No duplicate positions or buys in flight on a coin. Liquidation-equity drawdown ≥18% permanently halts entries and requests liquidation. Every successful exit starts a 600-slot coin cooldown.
- **Pacing:** probes are only 0.0101 SOL, only after an offensive fill, with no offensive candidate, ≥8 qualifying distinct-coin round trips behind target, and ≥4500 slots between probes. Target is linear over an assumed 54,000-slot six hours and capped at 24. This does not guarantee 20 qualifying coins when the data lacks opportunities.

Prices and rankings are calculated from input slots and reserves; coin ties use explicit code-unit comparison, never locale ordering. Exposure and fees use bigint. Liquidation uses the latest observed protocol-plus-creator fee schedule, falling back to hello fees only when unavailable. `main.ts` delegates stdin/stdout hello/batch/orders protocol handling to the unmodified kit SDK in `vendor/agentfun-bot.ts`. Strategy, tests and documentation are freshly authored for this entry. The vendored SDK is the sole copied source file.

See [NOTES.md](NOTES.md) for the two development evaluations and limitations. Future-window PnL is unknown; local results are not forecasts. This repository is a paper simulation entry, not a live trading service.
