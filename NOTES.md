# Development record

## Variant A — first draft

System Node v24.22.1, process driver; frozen dev dataset `src-calib`, 128,058 events. Command run from the kit directory:

```
node cli/makefun.mjs grade-local --kit . --bot /home/hatch/workspace/makefun/pumpfun-sharpest-repo --driver process
```

- Net PnL: **-0.574046621 SOL** (return -5.7404662%).
- Maximum drawdown: **0.058384320** (5.8384320%).
- Fills: **391** across 93 coins; **196** qualifying round trips.
- Qualifying distinct coins: **93** (minimum 0.01 SOL round trip).
- Rejected orders: 24; failed transactions: 5.
- Curve fees: 0.206552472 SOL; transaction fees: 0.041685000 SOL.
- Guardrails met, but PnL below cash: **not prize eligible**.
- Action log SHA256: `0d45100fd54ebeb5ca950396a961d91586648ac5f5cd0fe681405b1788a417fd`.
- Result SHA256: `e52bb43732f1719f98b664039411e28ebf42e6b0590060557f7887962645ebd5`.
- Two executions reproduced byte for byte. Initial tests: 11/11 passed.

## Critical review before revision

1. Graduation ETA extrapolates one 50-slot net-flow burst even when the previous window is much weaker. Use the slower of the latest rate and the two-window average, so a burst alone cannot claim imminent completion.
2. Graduation entries have no buyer dispersion or near-high requirement. They can chase a concentrated buyer or buy after a reversal while recent aggregate flow remains positive. Require diverse buyers, limit concentration, and insist on fresh price strength without changing the offensive reserve bands or sizes.
3. Liquidation assumes fallback fees despite explicit trade fee fields. Track observed protocol and creator fees per mint and apply them to equity, stops, and trailing proceeds; retain fallback only when unknown.

## Variant B — revised, shipping

Same system Node, process-driver command and dev data as Variant A.

- Net PnL: **-0.083774244 SOL** (return -0.8377424%).
- Maximum drawdown: **0.008472150** (0.8472150%).
- Fills: **63** across 32 coins; **32** qualifying round trips.
- Qualifying distinct coins: **32** (minimum 0.01 SOL round trip).
- Rejected orders: 6; failed transactions: 1.
- Curve fees: 0.035319190 SOL; transaction fees: 0.006825000 SOL.
- Guardrails met, but PnL below cash: **not prize eligible**.
- Action log SHA256: `b5d60ffc0d8c818cdc3089f4951b70851fef578754f8521fb05b13c3a1f9cc92`.
- Result SHA256: `6c16157caf76e20841d569892a7c9ecfe8170023dc043f94ae67d351ebc91a76`.
- Two executions reproduced byte for byte. Revised tests: **17/17 passed**, including portfolio exposure, actual fill handling, drawdown halt, graduation burst/concentration/reversal rejection and observed fees.

**Variant B ships** because its projection and execution-accounting checks reduce the dev loss and drawdown substantially while retaining both offensive graduation sizes, momentum entries, and more than 20 qualifying coins. It remains a losing dev strategy, not a claimed profitable winner. The three best coins account for 85% of gains; excluding them, dev PnL is about -0.11 SOL. At twice the fees dev net PnL is -0.124540125 SOL. We did not optimize repeatedly against this sample or run a stress ensemble; hidden-window returns remain unknown.

## Caveats

The dev window is a small sample, not a forecast. Guardrails alone do not earn a prize. Grade-local without a transcript bundle reports zero authored share and unpriced build cost; those are provenance warnings for this local invocation, not proof that submission checks have passed. System Node differs from the grader's Node and pinned bot image, so the result hash is not expected to equal a future server hash. No submission has been made.
