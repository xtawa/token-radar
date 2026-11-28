// Token Radar: the value model and the farm plans.
//
// The board ranks pre-token protocols by an implied value that follows only from the
// snapshot's own figures. Nothing here names a protocol: the same function scores
// every row, and the category multiples are calibrated from the snapshot itself.
//
//   implied = tvl_usd x categoryMultiple x growthMultiplier x maturityMultiplier x chainMultiplier
//
//   categoryMultiple   the median market-cap-to-TVL ratio of the snapshot's own live-token
//                      protocols in the same category (at least 3 of them), clamped to
//                      [0.05, 0.60]; a category with too few live protocols, or none, falls back
//                      to the median over all live protocols. Bridge and liquid-staking ratios
//                      sit at the clamp's ends: bridge TVL is transient pass-through value, so
//                      its raw ratio would dominate the board, and liquid-staking tokens trade
//                      at a small fraction of the value they secure.
//   growthMultiplier   1 + clamp(change_7d, -60, 120) / 100 x 0.5  (no 7-day change: 1)
//   maturityMultiplier 0.65 + 0.35 x min(age_days, 1460) / 1460, where age_days is the days from
//                      listed_at to the snapshot's as_of; a protocol with no listed_at is read
//                      as one year old. A protocol that has run longer with no token recorded
//                      has more pent-up value to unlock, up to a four-year horizon.
//   chainMultiplier    1 + 0.02 x min(chains.length, 8): wider distribution, wider reach.
//
// A protocol is pre-token when its record carries no token (gecko_id and symbol both
// null). The board covers the whole watchlist and adds early rows below the floor: the
// same wrapped / staked / bridged exclusion the watchlist rule uses, so a wrapped or
// staked product of a token that already trades never ranks as a launch. Live-token
// protocols are kept apart in their own section, valued at their recorded market cap,
// never mixed into the ranked board.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  chain_step: number;
  chain_cap: number;
  multiple_floor: number;
  multiple_cap: number;
  min_live_for_category: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.65,
  maturity_range: 0.35,
  maturity_days: 1460,
  unknown_age_days: 365,
  chain_step: 0.02,
  chain_cap: 8,
  multiple_floor: 0.05,
  multiple_cap: 0.6,
  min_live_for_category: 3,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Already trading view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chain_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_multiple: number;
  category_multiples: Record<string, number>;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: BoardRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/**
 * The category multiples, calibrated from the snapshot's own live-token protocols:
 * for each category with at least `min_live_for_category` live protocols carrying a
 * market cap and a positive TVL, the median of market-cap-over-TVL, clamped to the
 * model's [multiple_floor, multiple_cap]. The global multiple is the same median
 * over every live protocol, and the fallback for any category without its own.
 */
export function calibrateMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): { global: number; byCategory: Record<string, number> } {
  const clamp = (v: number): number => Math.min(model.multiple_cap, Math.max(model.multiple_floor, v));
  const live = snapshot.protocols.filter((p) => p.symbol !== null && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const global = clamp(median(live.map((p) => p.mcap_usd! / p.tvl_usd)));
  const byCategory: Record<string, number> = {};
  const perCategory = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? '(none)';
    const list = perCategory.get(key);
    if (list === undefined) perCategory.set(key, [p.mcap_usd! / p.tvl_usd]);
    else list.push(p.mcap_usd! / p.tvl_usd);
  }
  for (const [key, ratios] of [...perCategory.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (ratios.length >= model.min_live_for_category) byCategory[key] = clamp(median(ratios));
  }
  return { global, byCategory };
}

/** The multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  multiples: { global: number; byCategory: Record<string, number> },
  model: ModelConstants = MODEL,
): { implied: number; categoryMultiple: number; growthPct: number; growthMult: number; maturityMult: number; chainMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const categoryMultiple = multiples.byCategory[protocol.category ?? '(none)'] ?? multiples.global;
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const chainMult = 1 + model.chain_step * Math.min(protocol.chains.length, model.chain_cap);
  const implied = Math.max(1, Math.round(protocol.tvl_usd * categoryMultiple * growthMult * maturityMult * chainMult));
  return { implied, categoryMultiple, growthPct, growthMult, maturityMult, chainMult, age };
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * The watchlist rule's wrapped / staked / bridged exclusion, from the record alone:
 * a bridge, liquid-staking, liquid-restaking, restaked-BTC or CEX category, a name
 * ending in a version marker, a name carrying a whole word wrapped, staked or staking,
 * or a name beginning with an exchange's name. A wrapped or staked product of a token
 * that already trades is not a protocol still waiting on a launch of its own.
 */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const EXCLUDED_CATEGORY = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

export function isWrappedProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORY.has(p.category)) return true;
  if (VERSIONED.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  if (EXCHANGE_PREFIX.test(p.name)) return true;
  return false;
}

/** Whether a protocol is one the board may rank: pre-token and not a wrapped product. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !isWrappedProduct(p);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The protocols the board ranks, strongest first, with ranks 1..n and strictly falling values. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const multiples = calibrateMultiples(snapshot, model);
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug on it, in full.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: rankable pre-token protocols the list leaves out, by TVL.
  // Never a replacement for a watchlist row: a chosen protocol stays chosen.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, multiples, model);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  // A real ranking: no two rows share a value. An exact tie is nudged down by a dollar.
  let prev = Number.POSITIVE_INFINITY;
  const rows = scored.map((s, i) => {
    let value = s.implied;
    if (value >= prev) value = prev - 1;
    if (value < 1) value = 1;
    prev = value;
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token' as const,
      watchlist: watchlist.has(s.p.slug),
      age_days: s.age,
      implied_value_usd: value,
      model: {
        category_multiple: round4(s.categoryMultiple),
        growth_pct: round4(s.growthPct),
        growth_multiplier: round4(s.growthMult),
        maturity_multiplier: round4(s.maturityMult),
        chain_multiplier: round4(s.chainMult),
        age_days: s.age,
      },
      farm_steps: farmSteps(s.p, s.age).map(stepText),
    };
  });
  return rows;
}

/** The live-token protocols, by market cap, for the dashboard's Already trading view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      change_7d: p.change_7d,
    }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const multiples = calibrateMultiples(snapshot, model);
  const early = board.filter((r) => !r.watchlist).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    // The source names the fetch endpoint; the dashboard shows it as text, never as a link.
    source: snapshot.source.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim(),
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_multiple: round4(multiples.global),
    category_multiples: Object.fromEntries(Object.entries(multiples.byCategory).map(([k, v]) => [k, round4(v)])),
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board,
    live,
  };
  return { board, radar };
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 597)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The context a step template fills in: the protocol's own record, in short. */
interface FarmCtx {
  name: string;
  chain: string;
  chain2: string | null;
  capital: number;
  hold: number;
}

/** A template: one concrete action, with what it costs and how long it takes. */
interface StepTemplate {
  needsChain2?: boolean;
  make: (c: FarmCtx) => FarmStep;
}

const T = (text: (c: FarmCtx) => string, cost: (c: FarmCtx) => string, time: (c: FarmCtx) => string, needsChain2 = false): StepTemplate => ({
  needsChain2,
  make: (c) => ({ text: text(c), cost: cost(c), time: time(c) }),
});

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** A small deterministic offset from a slug, so two protocols in one category do not read identically. */
function hashOffset(slug: string, span: number): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return span === 0 ? 0 : h % span;
}

/** The steps every plan opens and closes with, whatever the category. */
function coreSteps(c: FarmCtx): FarmStep[] {
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: `Do one qualifying action each week on ${c.name} — a deposit, a swap, a borrow or a vote — so the wallet shows repeated use.`,
      cost: 'about $2–$5 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${c.hold} days so the activity spans more than one snapshot window.`,
      cost: `the $${c.capital} stays in the position`,
      time: `${c.hold} days`,
    },
    {
      text: `Before you withdraw, open ${c.name}'s own rewards page from the link it publishes and claim only there — never pay anyone to claim for you.`,
      cost: 'no fee to check',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it cleanly.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

// ---------------------------------------------------------------- per-category actions

const DEX_ACTIONS: StepTemplate[] = [
  T((c) => `Swap $${c.capital} of USDC for the other side of ${c.name}'s busiest pool on ${c.chain} in a single transaction.`,
    (c) => `$${c.capital} of capital and about $3–$8 of gas on ${c.chain}`, () => '5 minutes'),
  T((c) => `Add $${c.capital} of liquidity to ${c.name}'s main USDC pool on ${c.chain} in a 50/50 split and keep the LP tokens in your wallet.`,
    (c) => `$${c.capital} of capital and about $5 of gas`, () => '10 minutes to set up'),
  T((c) => `Open a concentrated-liquidity position on ${c.name} on ${c.chain} around the current price, inside a ±10% range, and leave it open.`,
    (c) => `$${c.capital} of capital and about $6 of gas`, () => '15 minutes'),
  T((c) => `Place a limit order on ${c.name} on ${c.chain} a few percent away from the market price and leave it to fill on its own.`,
    (c) => `$${c.capital} of capital and about $3 of gas`, () => '5 minutes, then wait'),
  T((c) => `Stake the LP tokens from ${c.name} on ${c.chain} in its rewards gauge or farm so the position earns points.`,
    () => 'about $3 of gas', () => '5 minutes'),
  T((c) => `Vote in ${c.name}'s gauge or governance round on ${c.chain} with the position you hold, once per round.`,
    () => 'about $1–$3 of gas', () => '5 minutes a round'),
  T((c) => `Repeat one swap on ${c.name}'s ${c.chain2} deployment with a smaller amount so the wallet is active on two chains.`,
    () => '$50 of capital and about $4 of gas', () => '10 minutes', true),
];

const LEND_ACTIONS: StepTemplate[] = [
  T((c) => `Supply $${c.capital} of USDC to ${c.name} on ${c.chain} as collateral and keep the supply position open.`,
    (c) => `$${c.capital} of capital and about $4 of gas`, () => '10 minutes to set up'),
  T((c) => `Borrow a small amount of a stable asset against your supply on ${c.name} on ${c.chain}, keeping the health factor above 2.`,
    () => 'about $4 of gas, plus borrow interest', () => '10 minutes'),
  T((c) => `Loop once on ${c.name} on ${c.chain}: borrow, swap the borrowed asset back to USDC and re-supply it, then stop.`,
    () => 'about $8 of gas for the loop', () => '20 minutes'),
  T((c) => `Supply a second asset, such as ETH, to ${c.name} on ${c.chain} so the wallet shows more than one market used.`,
    () => '$50 of capital and about $4 of gas', () => '10 minutes'),
  T((c) => `Repay part of the borrow on ${c.name} on ${c.chain} each month so the position stays active without drifting toward liquidation.`,
    () => 'about $3 of gas a month', () => '5 minutes a month'),
  T((c) => `Vote on ${c.name}'s governance proposals on ${c.chain} when a lending-market change is proposed.`,
    () => 'about $1–$3 of gas', () => '5 minutes a proposal'),
  T((c) => `Repeat the supply on ${c.name}'s ${c.chain2} deployment with a smaller amount so the wallet is active on two chains.`,
    () => '$50 of capital and about $4 of gas', () => '10 minutes', true),
];

const STAKE_ACTIONS: StepTemplate[] = [
  T((c) => `Stake $${c.capital} of the chain's native asset through ${c.name} on ${c.chain} and keep the receipt token in your wallet.`,
    (c) => `$${c.capital} of capital and about $4 of gas`, () => '10 minutes to set up'),
  T((c) => `Use the receipt token from ${c.name} in one DeFi position on ${c.chain}, such as a lending market, instead of leaving it idle.`,
    () => 'about $4 of gas', () => '10 minutes'),
  T((c) => `Restake the receipt token through ${c.name} on ${c.chain} if it offers a restaking vault, and keep the new receipt.`,
    () => 'about $5 of gas', () => '10 minutes'),
  T((c) => `Add the receipt token and its paired asset to a liquidity pool on ${c.chain} with a small amount.`,
    () => '$50 of capital and about $5 of gas', () => '10 minutes'),
  T((c) => `Claim the staking rewards from ${c.name} on ${c.chain} once a month and re-stake them into the same position.`,
    () => 'about $3 of gas a month', () => '5 minutes a month'),
  T((c) => `Leave the stake untouched for at least ${c.hold} days; unstaking early can reset the position's age.`,
    (c) => `the $${c.capital} stays staked`, (c) => `${c.hold} days`),
];

const BRIDGE_ACTIONS: StepTemplate[] = [
  T((c) => `Bridge $${c.capital} of USDC into ${c.chain} through ${c.name} and use the bridged funds in an app there.`,
    (c) => `$${c.capital} of capital and about $5–$10 of gas and bridge fees`, () => '15–30 minutes for the transfer'),
  T((c) => `Provide $${c.capital} of liquidity to ${c.name}'s bridge pool on ${c.chain} so the bridge can settle transfers.`,
    (c) => `$${c.capital} of capital and about $5 of gas`, () => '10 minutes'),
  T((c) => `Bridge a smaller amount back through ${c.name} a week later so the wallet shows two-way bridge use.`,
    () => '$50 of capital and about $5–$10 of fees', () => '15–30 minutes'),
  T((c) => `Bridge $${c.capital} of USDC from ${c.chain} to ${c.chain2} through ${c.name} and use the funds on the other side.`,
    (c) => `$${c.capital} of capital and about $5–$10 of fees`, () => '15–30 minutes', true),
];

const YIELD_ACTIONS: StepTemplate[] = [
  T((c) => `Deposit $${c.capital} of USDC into ${c.name}'s highest-TVL vault on ${c.chain} and keep the vault shares.`,
    (c) => `$${c.capital} of capital and about $5 of gas`, () => '10 minutes to set up'),
  T((c) => `Harvest the vault's rewards on ${c.name} on ${c.chain} once a week and compound them back into the same vault.`,
    () => 'about $3–$6 of gas a week', () => '10 minutes a week'),
  T((c) => `Move the position to ${c.name}'s next-best vault on ${c.chain} once, when its yield beats the first vault by a clear margin.`,
    () => 'about $6 of gas for the move', () => '15 minutes'),
  T((c) => `Open a small leveraged position on ${c.name} on ${c.chain} with at most 2x leverage and a wide liquidation buffer.`,
    (c) => `$${c.capital} of capital and about $6 of gas`, () => '15 minutes'),
  T((c) => `Turn on ${c.name}'s auto-compounding on ${c.chain} for the vault so rewards re-invest without a manual claim.`,
    () => 'about $3 of gas to enable', () => '5 minutes'),
  T((c) => `Deposit $${c.capital} into a second ${c.name} vault on ${c.chain} with a different strategy so the wallet shows two vaults used.`,
    (c) => `$${c.capital} of capital and about $5 of gas`, () => '10 minutes'),
];

const ALLOC_ACTIONS: StepTemplate[] = [
  T((c) => `Deposit $${c.capital} into a ${c.name} vault on ${c.chain} and keep the vault shares for the full term.`,
    (c) => `$${c.capital} of capital and about $5 of gas`, () => '10 minutes to set up'),
  T((c) => `Split the deposit across two ${c.name} vaults on ${c.chain} with different risk profiles instead of one.`,
    (c) => `$${c.capital} of capital and about $8 of gas`, () => '15 minutes'),
  T((c) => `Rebalance the ${c.name} vaults on ${c.chain} once a month, moving funds only when the allocation drifts by more than 10%.`,
    () => 'about $5 of gas a month', () => '10 minutes a month'),
  T((c) => `Follow one curator's vault on ${c.name} on ${c.chain} and mirror its allocation changes within a week of each update.`,
    () => 'about $4 of gas per change', () => '10 minutes per change'),
  T((c) => `Deposit $${c.capital} into a ${c.name} vault on ${c.chain2} as well, so the position spans two chains.`,
    (c) => `$${c.capital} of capital and about $5 of gas`, () => '10 minutes', true),
];

const RWA_ACTIONS: StepTemplate[] = [
  T((c) => `Mint $${c.capital} of ${c.name}'s yield-bearing asset on ${c.chain} and hold it in your wallet.`,
    (c) => `$${c.capital} of capital and about $5 of gas`, () => '10 minutes to set up'),
  T((c) => `Hold the asset for at least ${c.hold} days; the yield accrues daily and early redemption can cost a fee.`,
    (c) => `the $${c.capital} stays in the asset`, (c) => `${c.hold} days`),
  T((c) => `Redeem a small part of the position through ${c.name} on ${c.chain} once, to confirm the redemption path works.`,
    () => 'about $5 of gas, plus any redemption fee', () => '15 minutes'),
  T((c) => `Buy a small amount of ${c.name}'s asset on a secondary market on ${c.chain} instead of minting, and compare the price.`,
    () => '$50 of capital and about $4 of gas', () => '10 minutes'),
  T((c) => `Use ${c.name}'s asset as collateral in a lending market on ${c.chain} while it keeps earning yield.`,
    () => 'about $4 of gas', () => '10 minutes'),
];

const CDP_ACTIONS: StepTemplate[] = [
  T((c) => `Lock $${c.capital} of collateral in a ${c.name} vault on ${c.chain} and mint its stable asset against it, keeping collateral above 200%.`,
    (c) => `$${c.capital} of collateral and about $5 of gas`, () => '10 minutes to set up'),
  T((c) => `Use the minted stable asset in one position on ${c.chain}, such as a lending market, instead of selling it.`,
    () => 'about $4 of gas', () => '10 minutes'),
  T((c) => `Top up the vault's collateral on ${c.name} on ${c.chain} when the ratio falls toward 180%, so it never nears liquidation.`,
    () => 'about $4 of gas per top-up', () => '5 minutes per top-up'),
  T((c) => `Repay part of the minted stable asset on ${c.name} on ${c.chain} each month and unlock a matching share of collateral.`,
    () => 'about $4 of gas a month', () => '5 minutes a month'),
  T((c) => `Open a second, smaller vault on ${c.name} on ${c.chain} with a different collateral asset.`,
    () => '$50 of collateral and about $5 of gas', () => '10 minutes'),
];

const DERIV_ACTIONS: StepTemplate[] = [
  T((c) => `Deposit $${c.capital} of USDC as margin on ${c.name} on ${c.chain} and open one small hedged position, not a leveraged bet.`,
    (c) => `$${c.capital} of capital and about $5 of gas`, () => '15 minutes to set up'),
  T((c) => `Open a hedge on ${c.name} on ${c.chain} that offsets an existing holding, and keep it open for a week.`,
    () => 'about $5 of gas', () => '10 minutes'),
  T((c) => `Buy one small option on ${c.name} on ${c.chain} with a strike a few percent out of the money and let it run to expiry.`,
    () => '$50 of premium and about $4 of gas', () => '10 minutes'),
  T((c) => `Place one prediction-market position on ${c.name} on ${c.chain} with a small stake and hold it to resolution.`,
    () => '$50 of capital and about $3 of gas', () => '5 minutes'),
  T((c) => `Close the position on ${c.name} on ${c.chain} before expiry when it reaches your target, and record the outcome.`,
    () => 'about $4 of gas', () => '5 minutes'),
];

const GENERIC_ACTIONS: StepTemplate[] = [
  T((c) => `Deposit $${c.capital} of USDC into ${c.name} on ${c.chain} and keep the position open.`,
    (c) => `$${c.capital} of capital and about $4 of gas`, () => '10 minutes to set up'),
  T((c) => `Use ${c.name}'s main feature on ${c.chain} once a week with a small amount, so the wallet shows repeated activity.`,
    () => 'about $2–$5 of gas a week', () => '10 minutes a week'),
  T((c) => `Complete one task on ${c.name}'s quest or rewards page on ${c.chain}, such as a deposit or a referral, and record it.`,
    () => 'usually free, about $2 of gas', () => '15 minutes'),
  T((c) => `Repeat the main action on ${c.name}'s ${c.chain2} deployment with a smaller amount.`,
    () => '$50 of capital and about $4 of gas', () => '10 minutes', true),
  T((c) => `Hold a position on ${c.name} on ${c.chain} through one full rewards epoch before judging it.`,
    (c) => `the $${c.capital} stays in the position`, () => 'about 30 days'),
];

/** The category's actions, matched on the category's own words. */
function actionsFor(category: string | null): StepTemplate[] {
  const c = (category ?? '').toLowerCase();
  if (c.includes('dex')) return DEX_ACTIONS;
  if (c.includes('cdp') || c.includes('algo-stable') || c.includes('stablecoin') || c.includes('anchor btc') || c.includes('decentralized btc')) return CDP_ACTIONS;
  if (c.includes('lend') || c.includes('collateral')) return LEND_ACTIONS;
  if (c.includes('stak') || c.includes('restak')) return STAKE_ACTIONS;
  if (c.includes('bridge')) return BRIDGE_ACTIONS;
  if (c.includes('yield') || c.includes('farm') || c.includes('leveraged') || c.includes('basis trading')) return YIELD_ACTIONS;
  if (c.includes('allocator') || c.includes('curator') || c.includes('index') || c === 'dor') return ALLOC_ACTIONS;
  if (c.includes('rwa') || c.includes('reserve currency') || c.includes('token locker')) return RWA_ACTIONS;
  if (c.includes('deriv') || c.includes('option') || c.includes('prediction') || c.includes('synthetic') || c.includes('interest rate')) return DERIV_ACTIONS;
  return GENERIC_ACTIONS;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. The plan
 * is derived from the protocol's own record (category, chains, TVL, age), never from a
 * hand-written list of names. Three of the category's actions are picked by a
 * deterministic offset from the slug, so two protocols in one category read differently.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const ctx: FarmCtx = {
    name: p.name,
    chain: chainOf(p),
    chain2: p.chains.length > 1 ? p.chains[1]! : null,
    capital: capitalFor(p),
    hold: holdDaysFor(age),
  };
  const pool = actionsFor(p.category).filter((t) => !t.needsChain2 || ctx.chain2 !== null);
  const usable = pool.length === 0 ? GENERIC_ACTIONS : pool;
  const offset = hashOffset(p.slug, Math.max(1, usable.length - 2));
  const picked: StepTemplate[] = [];
  for (let i = 0; i < 3; i++) picked.push(usable[(offset + i) % usable.length]!);
  const core = coreSteps(ctx);
  // wallet, three category actions, weekly, hold, claim, log.
  return [core[0]!, ...picked.map((t) => t.make(ctx)), core[1]!, core[2]!, core[3]!, core[4]!];
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
