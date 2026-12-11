import { type Batch, type Bot, BotState, type Curve, type Holding, type OrderInput } from './vendor/agentfun-bot.ts';

const SOL = 1_000_000_000n;
export const EXPOSURE_CAP = 850_000_000n;
export const SIZE = { momentum: 40_000_000n, scout: 25_000_000n, graduation: 200_000_000n, probe: 10_100_000n };
export type Leg = keyof typeof SIZE;
export const lexical = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export interface Tick { slot: number; buy: boolean; sol: bigint; wallet: string; price: number }
export interface Window { gross: bigint; net: bigint; high: number; wallets: Map<string, bigint>; lastBuy: number }
export function windows(ticks: Tick[], slot: number): Window[] {
  const out: Window[] = Array.from({ length: 3 }, () => ({ gross: 0n, net: 0n, high: 0, wallets: new Map(), lastBuy: -Infinity }));
  for (const t of ticks) {
    const i = Math.floor((t.slot - (slot - 149)) / 50);
    if (i < 0 || i > 2) continue;
    const w = out[i];
    w.high = Math.max(w.high, t.price);
    w.net += t.buy ? t.sol : -t.sol;
    if (t.buy) {
      w.gross += t.sol;
      w.wallets.set(t.wallet, (w.wallets.get(t.wallet) ?? 0n) + t.sol);
      w.lastBuy = Math.max(w.lastBuy, t.slot);
    }
  }
  return out;
}
export function dispersed(w: Window, minimum: number): boolean {
  return w.wallets.size >= minimum && [...w.wallets.values()].every(v => v * 5n <= w.gross);
}
export function confirmed(ws: Window[]): boolean {
  return ws.every(w => w.net >= SOL && dispersed(w, 12)) &&
    ws[0].high < ws[1].high && ws[1].high < ws[2].high &&
    ws[2].gross * 10n >= ws[1].gross * 9n;
}
export function accelerating(ws: Window[], slot: number, price: number): boolean {
  const [, prev, last] = ws;
  return confirmed(ws) && last.net >= 2n * SOL && last.net * 4n >= prev.net * 5n &&
    last.gross * 10n >= prev.gross * 11n && last.net * 10n >= last.gross * 7n &&
    slot - last.lastBuy <= 10 && price >= prev.high * 1.02 && price >= last.high * 0.99;
}
export function pacingTarget(elapsed: number): number {
  // 6h at 400ms/slot: no wall clock, no hidden-window metadata.
  return Math.min(24, Math.max(0, Math.floor(elapsed * 24 / 54_000)));
}
export function probeAllowed(offensive: boolean, candidate: boolean, trips: number, elapsed: number, sinceProbe: number): boolean {
  return offensive && !candidate && pacingTarget(elapsed) - trips >= 8 && sinceProbe >= 4500;
}
export function cooling(lastExit: number | undefined, slot: number): boolean {
  return lastExit !== undefined && slot - lastExit < 600;
}

/** Conservative constant-product liquidation, including reserve ceiling, curve fees and tx fee. */
export function liquidation(c: Curve | undefined, p: Holding, feeBps: bigint, tx: bigint): bigint {
  if (!c || c.virtual_token_reserves <= 0n) return 0n;
  const raw = p.token_amount * c.virtual_quote_reserves / (c.virtual_token_reserves + p.token_amount);
  const capped = raw < c.real_quote_reserves ? raw : c.real_quote_reserves;
  const net = capped * (10_000n - feeBps) / 10_000n - tx;
  return net > 0n ? net : 0n;
}
/** Slow a burst-driven ETA using the full preceding 100 slots. */
export function graduationEta(reserves: number, previousNet: bigint, latestNet: bigint): number {
  const average = (previousNet + latestNet) / 2n;
  const net = latestNet < average ? latestNet : average;
  return net > 0n ? Math.max(0, 85 - reserves) * 50 * 1e9 / Number(net) : Infinity;
}
export function observedFee(e: { fee_basis_points: string; creator_fee_basis_points: string }): bigint | undefined {
  if (!/^\d+$/.test(e.fee_basis_points) || !/^\d+$/.test(e.creator_fee_basis_points)) return undefined;
  const total = BigInt(e.fee_basis_points) + BigInt(e.creator_fee_basis_points);
  return total <= 10_000n ? total : undefined;
}
interface Watch { first: number; ticks: Tick[] }
interface Held { leg: Leg; opened: number; peak: bigint; tx: bigint }
interface Candidate { mint: string; leg: Leg; score: number }

export class SprintBot implements Bot {
  readonly watch = new Map<string, Watch>();
  readonly held = new Map<string, Held>();
  readonly feeBps = new Map<string, bigint>();
  readonly intents = new Map<string, Leg>();
  readonly exits = new Map<string, number>();
  readonly bought = new Map<string, bigint>();
  readonly trips = new Set<string>();
  offensiveFilled = false;
  halted = false;
  firstSlot: number | undefined;
  lastProbe = -Infinity;
  peakEquity = 0n;

  onHello(s: BotState): void { this.peakEquity = BigInt(s.hello.capital.lamports); }

  onBatch(s: BotState, batch: Batch): OrderInput[] {
    this.firstSlot ??= batch.slot;
    const tx = s.txFeeLamports();
    const fallbackFee = BigInt(s.hello.fees.protocol_bps_fallback + s.hello.fees.creator_bps_fallback);
    const feeFor = (mint: string) => this.feeBps.get(mint) ?? fallbackFee;
    for (const f of batch.fills) {
      const leg = this.intents.get(f.client_id);
      this.intents.delete(f.client_id);
      if (f.status !== 'filled') continue;
      if (f.side === 'buy') {
        const old = this.held.get(f.mint);
        this.held.set(f.mint, { leg: leg ?? 'momentum', opened: old?.opened ?? f.slot, peak: old?.peak ?? 0n, tx: (old?.tx ?? 0n) + BigInt(f.tx_fee_lamports) });
        this.bought.set(f.mint, (this.bought.get(f.mint) ?? 0n) + BigInt(f.quote_lamports));
        if (leg && leg !== 'probe') this.offensiveFilled = true;
      } else {
        this.exits.set(f.mint, f.slot);
        if (!s.positions.has(f.mint)) {
          if ((this.bought.get(f.mint) ?? 0n) >= 10_000_000n) this.trips.add(f.mint);
          this.held.delete(f.mint);
        }
      }
    }
    for (const e of batch.events) {
      if (e.event === 'CompleteEvent') { this.watch.delete(e.mint); continue; }
      let w = this.watch.get(e.mint);
      if (!w) { w = { first: e.slot, ticks: [] }; this.watch.set(e.mint, w); }
      if (e.event === 'TradeEvent') {
        const observed = observedFee(e);
        if (observed !== undefined) this.feeBps.set(e.mint, observed);
        const tokens = Number(e.virtual_token_reserves);
        if (tokens > 0) w.ticks.push({ slot: e.slot, buy: e.is_buy, sol: BigInt(e.sol_amount), wallet: e.user, price: Number(e.virtual_quote_reserves) / tokens });
      }
    }
    for (const [mint, w] of this.watch) {
      w.ticks = w.ticks.filter(t => t.slot >= batch.slot - 149);
      if (!w.ticks.length && !s.positions.has(mint) && batch.slot - w.first > 600) this.watch.delete(mint);
    }
    let equity = s.cash;
    let exposure = 0n;
    for (const [mint, p] of s.positions) {
      equity += liquidation(s.curves.get(mint), p, feeFor(mint), tx);
      exposure += p.cost_lamports + (this.held.get(mint)?.tx ?? tx);
    }
    for (const p of s.pending.values()) {
      exposure += tx;
      if (p.order.side === 'buy') exposure += BigInt(p.order.quote_lamports);
    }
    if (equity > this.peakEquity) this.peakEquity = equity;
    if (equity * 100n <= this.peakEquity * 82n) this.halted = true;
    const busy = new Set([...s.pending.values()].map(p => p.order.mint));
    const orders: OrderInput[] = [];
    let free = s.freeCashLamports();
    const cap = s.hello.caps.max_orders_per_batch;
    for (const mint of [...s.positions.keys()].sort(lexical)) {
      if (busy.has(mint) || orders.length >= cap) continue;
      const p = s.positions.get(mint)!;
      const h = this.held.get(mint) ?? { leg: 'momentum', opened: batch.slot, peak: 0n, tx };
      this.held.set(mint, h);
      const value = liquidation(s.curves.get(mint), p, feeFor(mint), tx);
      h.peak = value > h.peak ? value : h.peak;
      const cost = p.cost_lamports + h.tx;
      const age = batch.slot - h.opened;
      const grad = h.leg === 'graduation' || h.leg === 'scout';
      const exit = this.halted || (h.leg === 'probe' ? age >= 50 :
        value * 100n <= cost * BigInt(grad ? 93 : 96) ||
        value * 100n <= h.peak * BigInt(grad ? 92 : 94) ||
        age >= (grad ? 600 : 250) || (!grad && age >= 75 && value <= cost));
      if (exit && free >= tx) {
        orders.push({ side: 'sell', mint, token_amount: p.token_amount, max_slippage_bps: 1500 });
        free -= tx;
        exposure += tx;
        busy.add(mint);
      }
    }
    if (this.halted) return orders;
    const candidates: Candidate[] = [];
    const probes: Candidate[] = [];
    for (const mint of [...this.watch.keys()].sort(lexical)) {
      const c = s.curves.get(mint);
      const w = this.watch.get(mint)!;
      if (!c || c.complete || busy.has(mint) || s.positions.has(mint) || cooling(this.exits.get(mint), batch.slot)) continue;
      const ws = windows(w.ticks, batch.slot);
      const [, prev, last] = ws;
      const price = Number(c.virtual_quote_reserves) / Number(c.virtual_token_reserves);
      const reserves = Number(c.real_quote_reserves) / 1e9;
      const eta = graduationEta(reserves, prev.net, last.net);
      let leg: Leg | undefined;
      if (w.first <= batch.slot - 99 && last.net >= SOL && prev.net > 0n && batch.slot - last.lastBuy <= 10 &&
        dispersed(prev, 8) && dispersed(last, 8) && last.net * 10n >= last.gross * 7n &&
        last.high > prev.high && price >= last.high * 0.99) {
        if (reserves >= 57 && reserves <= 83 && eta < 750 && last.net * 100n > prev.net * 115n) leg = 'graduation';
        else if (reserves >= 20 && reserves < 57 && eta <= 1500) leg = 'scout';
      }
      if (!leg && w.first <= batch.slot - 149 && accelerating(ws, batch.slot, price)) leg = 'momentum';
      if (leg) candidates.push({ mint, leg, score: leg === 'graduation' ? 3 + 1 / (1 + eta) : leg === 'momentum' ? 2 + Number(last.net) / 1e12 : 1 + 1 / (1 + eta) });
      if (!this.trips.has(mint) && reserves >= 2 && last.net > 0n && last.wallets.size >= 4 && batch.slot - last.lastBuy <= 10) probes.push({ mint, leg: 'probe', score: Number(last.net) / 1e9 });
    }
    const elapsed = batch.slot - this.firstSlot;
    const choices = candidates.length ? candidates : probeAllowed(this.offensiveFilled, false, this.trips.size, elapsed, batch.slot - this.lastProbe) ? probes : [];
    choices.sort((a, b) => b.score - a.score || lexical(a.mint, b.mint));
    let room = s.hello.caps.max_open_positions - s.committedPositionCount();
    for (const c of choices) {
      const size = SIZE[c.leg];
      if (orders.length >= cap || room <= 0) break;
      if (size > s.maxBuyLamports(c.mint) || size + tx > free || exposure + size + tx > EXPOSURE_CAP) continue;
      const client_id = s.clientId();
      this.intents.set(client_id, c.leg);
      orders.push({ side: 'buy', mint: c.mint, quote_lamports: size, max_slippage_bps: 300, client_id });
      free -= size + tx;
      exposure += size + tx;
      room--;
      if (c.leg === 'probe') { this.lastProbe = batch.slot; break; }
    }
    return orders;
  }
}
