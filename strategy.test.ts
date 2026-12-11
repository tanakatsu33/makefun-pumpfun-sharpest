import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BotState, type Hello, type Batch, type TradeEventRecord, type Fill } from './vendor/agentfun-bot.ts';
import { SprintBot, windows, confirmed, accelerating, probeAllowed, pacingTarget, cooling, liquidation, EXPOSURE_CAP, graduationEta, observedFee, type Tick } from './strategy.ts';

const mint = '11111111111111111111111111111111';
const hello: Hello = {
  type: 'hello', protocol: 'agent-fun/replay/v2', seed: '1',
  universe: { program: '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', quote: 'SOL', mayhem: 'excluded', exclude_cashback: true, sample: { hash: 'sha256', modulus: 1, residue: 0 } },
  capital: { lamports: '10000000000' }, caps: { max_open_positions: 5, max_order_bps_of_real_reserve: 100, max_orders_per_batch: 16, shorts: false, leverage: false },
  latency_slots: 2, fees: { protocol_bps_fallback: 95, creator_bps_fallback: 30, base_fee_lamports: '5000', priority_fee_lamports: '100000', failed_tx_bps: 200 },
};
function ticks(gross = [1_200_000_000n, 1_600_000_008n, 2_400_000_000n]): Tick[] {
  return gross.flatMap((amount, w) => Array.from({ length: 12 }, (_, i) => ({ slot: w * 50 + (i === 11 ? 49 : i * 4), buy: true, sol: amount / 12n, wallet: `wallet${i}`, price: [1, 1.03, 1.06][w] })));
}
function events(ts: Tick[], reserves = 10): TradeEventRecord[] {
  return ts.map((t, i) => ({ event: 'TradeEvent', mint, slot: t.slot, chain_seq: i, signature: `sig${i}`, block_time: null,
    sol_amount: t.sol.toString(), token_amount: '1', is_buy: t.buy, user: t.wallet,
    virtual_token_reserves: '1000000000', virtual_quote_reserves: String(Math.round(t.price * 1e9)),
    real_quote_reserves: String(reserves * 1e9), real_token_reserves: '1000000000', fee_basis_points: '95', creator_fee_basis_points: '30',
  } as TradeEventRecord));
}
function setup() {
  const s = new BotState(hello), bot = new SprintBot(); bot.onHello(s);
  return { s, bot };
}
function step(s: BotState, bot: SprintBot, slot: number, es = events(ticks()), fills: Fill[] = [], positions: Batch['account']['positions'] = []) {
  const batch: Batch = { type: 'batch', seq: s.seq + 1, slot, events: es, marks: [], fills, account: { cash_lamports: '10000000000', positions } };
  s.applyBatch(batch);
  const orders = s.toOrders(bot.onBatch(s, batch)); s.recordOrders(orders);
  return orders;
}

test('three confirmed windows enter 0.04 SOL momentum through SDK', () => {
  const { s, bot } = setup();
  const ws = windows(ticks(), 149);
  assert.equal(confirmed(ws), true); assert.equal(accelerating(ws, 149, 1.06), true);
  const orders = step(s, bot, 149);
  assert.equal(orders.length, 1); assert.equal(orders[0].side, 'buy');
  assert.equal('quote_lamports' in orders[0] && orders[0].quote_lamports, '40000000');
});
test('single dominating wallet is rejected', () => {
  const ts = ticks().map(t => ({ ...t, wallet: t.slot % 2 ? t.wallet : 'whale' }));
  assert.equal(confirmed(windows(ts, 149)), false);
  const { s, bot } = setup(); assert.deepEqual(step(s, bot, 149, events(ts)), []);
});
test('weak flow fails despite rising prices', () => {
  const ts = ticks([600_000_000n, 800_000_004n, 900_000_000n]);
  assert.equal(confirmed(windows(ts, 149)), false);
  const { s, bot } = setup(); assert.deepEqual(step(s, bot, 149, events(ts)), []);
});
test('base confirmation is insufficient without acceleration', () => {
  const ts = ticks([1_200_000_000n, 2_400_000_000n, 2_400_000_000n]);
  assert.equal(confirmed(windows(ts, 149)), true);
  assert.equal(accelerating(windows(ts, 149), 149, 1.06), false);
  const { s, bot } = setup(); assert.deepEqual(step(s, bot, 149, events(ts)), []);
});
test('tight gates reject stale buys, insufficient breakout, and sell-heavy flow', () => {
  const ws = windows(ticks(), 149);
  assert.equal(accelerating(ws, 160, 1.06), false);
  assert.equal(accelerating(ws, 149, 1.04), false);
  ws[2].net = 1_900_000_000n;
  assert.equal(accelerating(ws, 149, 1.06), false);
});
test('graduation main and scout stay offensive', () => {
  for (const [reserves, amount] of [[60, '200000000'], [30, '25000000']] as const) {
    const { s, bot } = setup(); const orders = step(s, bot, 149, events(ticks(), reserves));
    assert.equal(orders.length, 1);
    assert.equal('quote_lamports' in orders[0] && orders[0].quote_lamports, amount);
  }
});
test('probe boundaries: offensive fill, candidate absence, deficit eight, spacing, cap', () => {
  assert.equal(pacingTarget(18_000), 8); assert.equal(pacingTarget(100_000), 24);
  assert.equal(probeAllowed(true, false, 0, 18_000, 4500), true);
  assert.equal(probeAllowed(false, false, 0, 18_000, 4500), false);
  assert.equal(probeAllowed(true, true, 0, 18_000, 4500), false);
  assert.equal(probeAllowed(true, false, 0, 17_999, 4500), false);
  assert.equal(probeAllowed(true, false, 0, 18_000, 4499), false);
  assert.equal(probeAllowed(true, false, 17, 100_000, 4500), false);
});
test('successful sell installs 600-slot cooldown, including forced closes', () => {
  const { s, bot } = setup();
  const sell = { client_id: '_complete_1', mint, side: 'sell', status: 'filled', reason: null, decided_slot: 149, slot: 150, quote_lamports: '10000000', token_amount: '100', fee_lamports: '1', tx_fee_lamports: '105000', fee_fallback: false } as Fill;
  assert.deepEqual(step(s, bot, 150, events(ticks()), [sell]), []);
  assert.equal(bot.exits.get(mint), 150);
  assert.equal(cooling(150, 749), true); assert.equal(cooling(150, 750), false);
});
test('pending buys reserve exposure and prevent duplicate risk', () => {
  const { s, bot } = setup();
  step(s, bot, 149);
  assert.deepEqual(step(s, bot, 150, []), []);
  assert.equal(s.freeCashLamports(), 9_959_895_000n);
  assert.equal(EXPOSURE_CAP, 850_000_000n);
});
test('liquidation includes curve impact, reserve ceiling and fees', () => {
  const { s, bot } = setup(); step(s, bot, 149);
  const c = s.curves.get(mint)!;
  const p = { token_amount: 100_000_000n, cost_lamports: 100_000_000n };
  assert.equal(liquidation(c, p, 125n, 105_000n), 95_054_090n);
});
test('graduation projection discounts a one-window burst', () => {
  assert.equal(graduationEta(60, 400_000_000n, 2_400_000_000n) > 750, true);
  assert.equal(graduationEta(60, 1_600_000_000n, 2_400_000_000n), 625);
  assert.equal(graduationEta(60, -2_400_000_000n, 2_400_000_000n), Infinity);
});
test('graduation rejects concentrated wallets and a reversal', () => {
  const { s, bot } = setup();
  const whale = ticks().map(t => ({ ...t, wallet: 'whale' }));
  assert.deepEqual(step(s, bot, 149, events(whale, 60)), []);
  const other = setup();
  const reversal = ticks(); reversal[reversal.length - 1].price = 1.01;
  assert.deepEqual(step(other.s, other.bot, 149, events(reversal, 60)), []);
});
test('observed fee schedules replace fallback estimates', () => {
  assert.equal(observedFee({ fee_basis_points: '200', creator_fee_basis_points: '50' }), 250n);
  assert.equal(observedFee({ fee_basis_points: 'bad', creator_fee_basis_points: '50' }), undefined);
  assert.equal(observedFee({ fee_basis_points: '10000', creator_fee_basis_points: '50' }), undefined);
  const { s, bot } = setup();
  step(s, bot, 149, events(ticks()).map(e => ({ ...e, fee_basis_points: '200' })));
  assert.equal(bot.feeBps.get(mint), 230n);
});
test('batch-wide integer exposure reserves all four main buys and their fees', () => {
  const { s, bot } = setup();
  const es = ['1', '2', '3', '4', '5'].flatMap(ch => events(ticks(), 60).map(e => ({ ...e, mint: ch.repeat(32) })));
  const orders = step(s, bot, 149, es);
  assert.equal(orders.length, 4);
  const committed = orders.reduce((sum, o) => sum + (o.side === 'buy' ? BigInt(o.quote_lamports) : 0n) + s.txFeeLamports(), 0n);
  assert.equal(committed, 800_420_000n); assert.ok(committed <= EXPOSURE_CAP);
});
test('filled momentum loss emits a full sell and does not count pending buy as a fill', () => {
  const { s, bot } = setup(); const [buy] = step(s, bot, 149);
  assert.equal(bot.offensiveFilled, false);
  const fill: Fill = { client_id: buy.client_id, mint, side: 'buy', status: 'filled', reason: null, decided_slot: 149, slot: 151,
    quote_lamports: '40000000', token_amount: '1000000', fee_lamports: '500000', tx_fee_lamports: '105000', fee_fallback: false };
  const orders = step(s, bot, 151, [], [fill], [{ mint, token_amount: '1000000', cost_lamports: '40000000' }]);
  assert.equal(bot.offensiveFilled, true); assert.equal(orders.length, 1); assert.equal(orders[0].side, 'sell');
});
test('18% drawdown permanently halts fresh risk', () => {
  const { s, bot } = setup();
  const batch: Batch = { type: 'batch', seq: 0, slot: 149, events: events(ticks()), marks: [], fills: [], account: { cash_lamports: '8200000000', positions: [] } };
  s.applyBatch(batch); assert.deepEqual(bot.onBatch(s, batch), []); assert.equal(bot.halted, true);
  assert.deepEqual(step(s, bot, 150, events(ticks())), []);
});
test('identical batches yield byte-identical decisions', () => {
  function run() {
    const { s, bot } = setup(); const all = [step(s, bot, 149)];
    for (let slot = 150; slot < 170; slot++) all.push(step(s, bot, slot, []));
    return JSON.stringify(all);
  }
  assert.equal(run(), run());
});
