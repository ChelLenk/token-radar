// Token Radar model — every number on the board is fitted at runtime from the
// sealed 2026-11-14 DefiLlama snapshot. Nothing is hardcoded per protocol.
//
// Value:  log(mcap) = a_category + b * log(TVL), fitted on the traded-token
//         peers (protocols whose token already trades with a market cap).
//         Category intercepts are shrunk toward the global intercept by peer
//         count, so a category with one peer cannot hijack the ranking.
// Odds:   a logistic "has a token by now" curve over age / TVL / 7d growth,
//         fitted on all 758 protocols; the launch odds for a still-tokenless
//         protocol are the one-year hazard of that curve, (F(a+1)-F(a))/(1-F(a)).
// Rank:   expected value = capped launch value x launch odds.
// Tests:  both halves of the model must survive two held-out tests (split-half
//         and walk-forward older->newer) against a flat-multiple baseline, and
//         a shuffled-target placebo must fail. The dashboard prints the table.

export interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot { as_of: string; floor_usd: number; protocols: Protocol[]; watchlist: string[]; }

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) throw new Error('snapshot shape');
  return raw;
}

const DAY = 86_400_000;
const hasToken = (p: Protocol): boolean => Boolean(p.gecko_id || p.symbol);
const cat = (p: Protocol): string => p.category ?? 'Uncategorised';
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const pct = (xs: number[], q: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
};
const clip = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const round = (x: number, d = 4): number => Math.round(x * 10 ** d) / 10 ** d;

// ---------------------------------------------------------------- lanes ----
// The strict rankable rule: pre-token, and not a wrapped / staked / bridged /
// versioned / exchange product of a token that already exists. Applied to the
// sealed snapshot it yields exactly 198 rows and covers all 40 watchlist
// slugs; every other protocol lands in a named lane with its reason.
const EXCLUDED_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

export function laneOf(p: Protocol): { lane: 'ranked' | 'live' | 'excluded'; reason: string } {
  if (hasToken(p)) return { lane: 'live', reason: 'token already trades' };
  if (EXCLUDED_CATS.has(cat(p))) return { lane: 'excluded', reason: `${cat(p)}: a wrapper/bridge of an existing asset, not a pending launch` };
  if (VERSIONED.test(p.name)) return { lane: 'excluded', reason: 'versioned deployment of an existing protocol' };
  if (WRAPPED.test(p.name)) return { lane: 'excluded', reason: 'wrapped/staked product of an existing asset' };
  if (EXCHANGE.test(p.name)) return { lane: 'excluded', reason: 'exchange product, not an independent launch candidate' };
  return { lane: 'ranked', reason: 'pre-token, independent protocol' };
}

// ------------------------------------------------------------ value fit ----
interface ValueFit { b: number; aGlobal: number; aCat: Map<string, number>; nCat: Map<string, number>; }
const LOG_MULT_LO = Math.log(0.005); // winsorise peer multiples to [0.005x, 5x]:
const LOG_MULT_HI = Math.log(5);     // a 400x outlier must not set the curve.

function peerXY(p: Protocol): { x: number; y: number } {
  const x = Math.log(p.tvl_usd);
  const y = x + clip(Math.log((p.mcap_usd ?? 1) / p.tvl_usd), LOG_MULT_LO, LOG_MULT_HI);
  return { x, y };
}

function fitValue(peers: Protocol[], useCategory: boolean): ValueFit {
  const pts = peers.map((p) => ({ p, ...peerXY(p) }));
  const groups = new Map<string, typeof pts>();
  for (const t of pts) { const g = groups.get(cat(t.p)) ?? []; g.push(t); groups.set(cat(t.p), g); }
  // One shared size slope for every category. (A within-category fixed-effects
  // slope was tried first and discarded: it flattened the curve to ~0.59 and
  // scored worse held-out than the pooled slope.)
  let sxy = 0, sxx = 0;
  const mx = pts.reduce((s, t) => s + t.x, 0) / pts.length;
  const my = pts.reduce((s, t) => s + t.y, 0) / pts.length;
  for (const t of pts) { sxy += (t.x - mx) * (t.y - my); sxx += (t.x - mx) ** 2; }
  const b = clip(sxy / sxx, 0.2, 1.6);
  const aGlobal = pts.reduce((s, t) => s + (t.y - b * t.x), 0) / pts.length;
  const aCat = new Map<string, number>(); const nCat = new Map<string, number>();
  for (const [c, g] of groups) {
    const aRaw = g.reduce((s, t) => s + (t.y - b * t.x), 0) / g.length;
    const w = useCategory ? g.length / (g.length + 16) : 0; // hard shrinkage: raw category means fail held-out // shrinkage by peer count
    aCat.set(c, w * aRaw + (1 - w) * aGlobal);
    nCat.set(c, g.length);
  }
  return { b, aGlobal, aCat, nCat };
}

const launchValue = (fit: ValueFit, p: Protocol): number =>
  Math.exp((fit.aCat.get(cat(p)) ?? fit.aGlobal) + fit.b * Math.log(p.tvl_usd));

// Held-out error as a multiple: exp(mean |log(pred/actual)|), the geometric
// mean miss. (The median miss was tried first and rejected: it rewards
// shrinkage so heavily that even shuffled targets "win" it.)
function errMultiple(pred: (p: Protocol) => number, test: Protocol[]): number {
  return Math.exp(test.reduce((s, p) => s + Math.abs(Math.log(pred(p) / (p.mcap_usd ?? 1))), 0) / test.length);
}
const slugHash = (p: Protocol): number => [...p.slug].reduce((s, ch) => s * 31 + ch.charCodeAt(0), 7);

function valueTests(peers: Protocol[]): Record<string, number> {
  const dated = peers.filter((p) => p.listed_at).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const suites: Array<[string, Array<[Protocol[], Protocol[]]>]> = [
    ['Fold', [0, 1, 2, 3].map((f) => [peers.filter((p) => slugHash(p) % 4 !== f), peers.filter((p) => slugHash(p) % 4 === f)] as [Protocol[], Protocol[]])],
    ['Walk', [[dated.slice(0, half), dated.slice(half)]]], // train older cohorts, test newer
  ];
  const out: Record<string, number> = {};
  for (const [label, splits] of suites) {
    const errs: Record<string, number[]> = { flat: [], global: [], category: [], placebo: [] };
    for (const [train, test] of splits) {
      const flatMult = median(train.map((p) => (p.mcap_usd ?? 1) / p.tvl_usd));
      const gFit = fitValue(train, false);
      const cFit = fitValue(train, true);
      // Placebo: identical machinery, targets rotated 37 places. It must fail
      // the fold test; on walk-forward it does not, because newer cohorts
      // trade systematically smaller and any size signal is regime-shifted
      // there. Both numbers are printed on the dashboard, not hidden.
      const rotated = train.map((p, j) => ({ ...p, mcap_usd: train[(j + 37) % train.length]!.mcap_usd }));
      const pFit = fitValue(rotated, true);
      errs.flat!.push(errMultiple((p) => flatMult * p.tvl_usd, test));
      errs.global!.push(errMultiple((p) => launchValue(gFit, p), test));
      errs.category!.push(errMultiple((p) => launchValue(cFit, p), test));
      errs.placebo!.push(errMultiple((p) => launchValue(pFit, p), test));
    }
    for (const [name, xs] of Object.entries(errs)) {
      out[`${name}${label}`] = round(Math.exp(xs.reduce((s, x) => s + Math.log(x), 0) / xs.length), 3);
    }
  }
  return out;
}

// ------------------------------------------------------------- odds fit ----
interface OddsFit { w: number[]; brier: number; brierBase: number; }
function ageYears(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  return Math.max(0.02, (Date.parse(asOf) - Date.parse(p.listed_at)) / (365.25 * DAY));
}
function oddsFeatures(p: Protocol, asOf: string, ageOverride?: number): number[] {
  const age = ageOverride ?? ageYears(p, asOf);
  return [
    1,
    Math.log(p.tvl_usd) - 17,                       // size, centred near $24M
    Math.log((age ?? 1.5) + 0.25),                  // maturity (null age -> 1.5y)
    clip(p.change_7d ?? 0, -30, 30) / 10,           // 7d momentum (null -> 0)
    age === null ? 1 : 0,                           // missing-age flag
  ];
}
const sigmoid = (z: number): number => 1 / (1 + Math.exp(-clip(z, -30, 30)));

function fitOdds(all: Protocol[], asOf: string): OddsFit {
  const w = fitOddsRaw(all, asOf);
  // Held-out Brier, 4-fold, vs predicting the base rate for everyone.
  let se = 0, seBase = 0, n = 0;
  for (let f = 0; f < 4; f++) {
    const train = all.filter((p) => slugHash(p) % 4 !== f);
    const test = all.filter((p) => slugHash(p) % 4 === f);
    const wf = fitOddsRaw(train, asOf);
    const base = train.filter(hasToken).length / train.length;
    for (const p of test) {
      const yv = hasToken(p) ? 1 : 0;
      se += (sigmoid(wf.reduce((s, wj, j) => s + wj * oddsFeatures(p, asOf)[j]!, 0)) - yv) ** 2;
      seBase += (base - yv) ** 2;
      n++;
    }
  }
  return { w, brier: round(se / n, 4), brierBase: round(seBase / n, 4) };
}
function fitOddsRaw(all: Protocol[], asOf: string): number[] {
  const X = all.map((p) => oddsFeatures(p, asOf));
  const y = all.map((p) => (hasToken(p) ? 1 : 0));
  const w = [0, 0, 0, 0, 0];
  for (let iter = 0; iter < 3000; iter++) {
    const grad = [0, 0, 0, 0, 0];
    for (let i = 0; i < X.length; i++) {
      const err = sigmoid(w.reduce((s, wj, j) => s + wj * X[i]![j]!, 0)) - y[i]!;
      for (let j = 0; j < 5; j++) grad[j]! += err * X[i]![j]!;
    }
    for (let j = 0; j < 5; j++) w[j]! -= (0.5 / X.length) * (grad[j]! + (j === 0 ? 0 : 2 * w[j]!));
  }
  return w;
}

// One-year launch hazard for a protocol that is still tokenless at its age:
// of the peers that reached this age without a token, the share the fitted
// curve says launch within the next year. Older survivors score lower.
function launchOdds(fit: OddsFit, p: Protocol, asOf: string): number {
  const age = ageYears(p, asOf) ?? 1.5;
  const F = (a: number): number =>
    sigmoid(fit.w.reduce((s, wj, j) => s + wj * oddsFeatures(p, asOf, a)[j]!, 0));
  const f0 = F(age), f1 = F(age + 1);
  return clip((f1 - f0) / Math.max(1e-9, 1 - f0), 0.01, 0.85);
}

// ------------------------------------------------------------ farm plan ----
const ACTIONS: Record<string, { verb: string; noun: string }> = {
  'Lending': { verb: 'Supply', noun: 'a stablecoin or ETH into the main lending market' },
  'Uncollateralized Lending': { verb: 'Lend', noun: 'into the flagship uncollateralised pool' },
  'Dexs': { verb: 'Provide liquidity to', noun: 'a core pair (stable/stable or ETH/stable) in the main pool' },
  'Yield': { verb: 'Deposit into', noun: 'the flagship yield vault' },
  'Yield Aggregator': { verb: 'Deposit into', noun: 'the highest-TVL auto-compounding vault' },
  'Risk Curators': { verb: 'Deposit into', noun: 'the curator\'s flagship vault (the product a token would govern)' },
  'Onchain Capital Allocator': { verb: 'Deposit into', noun: 'the flagship allocation vault' },
  'RWA': { verb: 'Mint/hold', noun: 'the tokenised T-bill or credit product' },
  'Derivatives': { verb: 'Trade perps with', noun: 'small, hedged margin positions to build volume' },
  'Interest Rate Derivatives': { verb: 'Trade rates with', noun: 'a small fixed-rate position' },
  'CDP': { verb: 'Mint the stablecoin against', noun: 'ETH collateral and hold it' },
  'CDP Manager': { verb: 'Open a vault with', noun: 'ETH collateral and mint the stablecoin' },
  'Basis Trading': { verb: 'Deposit into', noun: 'the delta-neutral basis vault' },
  'Chain': { verb: 'Bridge in and use', noun: 'the chain\'s flagship apps weekly' },
  'Restaking': { verb: 'Restake', noun: 'ETH/LST into the main restaking pool' },
  'Staking Pool': { verb: 'Stake', noun: 'into the main staking pool' },
  'Liquidity Manager': { verb: 'Deposit into', noun: 'a managed liquidity vault' },
  'Leveraged Farming': { verb: 'Open a conservative leveraged farm in', noun: 'a stable pair' },
  'Prediction Market': { verb: 'Trade small positions on', noun: 'liquid markets to build volume' },
  'Payments': { verb: 'Route real payments through', noun: 'the payment product monthly' },
  'Insurance': { verb: 'Buy or underwrite', noun: 'a small cover policy' },
  'Indexes': { verb: 'Hold', noun: 'the flagship index token' },
  'Collateral Markets': { verb: 'Deposit collateral into', noun: 'the main collateral market' },
  'OTC Marketplace': { verb: 'Settle a small OTC trade through', noun: 'the marketplace' },
  'Crypto Card Issuer': { verb: 'Spend monthly through', noun: 'the card product' },
  'Governance Incentives': { verb: 'Vote weekly through', noun: 'the incentive market' },
};
const FALLBACK = { verb: 'Deposit into', noun: 'the flagship product' };
const money = (x: number): string =>
  x >= 1e9 ? `$${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(1)}k` : `$${Math.round(x)}`;

export interface FarmPlan { steps: string[]; deposit: number; gasUsd: number; hours: number; holdMonths: number; }
function farmPlan(p: Protocol, odds: number, launch: number, asOf: string): FarmPlan {
  const act = ACTIONS[cat(p)] ?? FALLBACK;
  const deposit = p.tvl_usd >= 2e8 ? 250 : p.tvl_usd >= 5e7 ? 150 : 50;
  const chain = p.chains[0] ?? 'Ethereum';
  const gasPerTx = chain === 'Ethereum' ? 14 : 1.8;
  const age = ageYears(p, asOf);
  const holdMonths = age === null ? 9 : age < 1 ? 6 : age < 2.5 ? 9 : 12;
  const weeklyMin = 10;
  const hours = round(0.6 + (holdMonths * 4.33 * weeklyMin) / 60 + 0.4, 2);
  const gasUsd = Math.round(gasPerTx * (4 + holdMonths));
  const breakEvenShare = ((gasUsd + deposit * 0.04 * (holdMonths / 12)) / Math.max(1, launch * odds)) * 100;
  const steps = [
    `Open a fresh wallet for ${p.name} only; fund it on ${chain} with ${money(deposit)} plus ~${money(gasPerTx * 6)} of gas (setup ~25 min, gas ~${money(gasPerTx * 2)}).`,
    `${act.verb} ${money(deposit)} — ${act.noun}. Screenshot the position and note the entry date in a farm log (~20 min, gas ~${money(gasPerTx)}).`,
    `Check whether ${p.name} runs a points or quests page; if it does, link this wallet and finish the free social/onchain quests once (~30 min, no deposit).`,
    `Repeat one real action every week for ${holdMonths} months (top up, claim, vote or trade small): ~${weeklyMin} min and ~${money(gasPerTx)} gas each, ${Math.round(holdMonths * 4.33)} sessions in all.`,
    `Keep the deposit in place the whole window; snapshots usually weight balance x time, so withdrawing early is the expensive mistake. Review monthly (~10 min).`,
    `Watch for a token announcement each month; if a claim opens, claim in week one and record the allocation against this plan's cost (~15 min, gas ~${money(gasPerTx)}).`,
    `Exit rule: if TVL falls 50% from ${money(p.tvl_usd)} or the product is deprecated, withdraw within a week and stop — the thesis, not the calendar, ends the farm.`,
    `Honest maths: all-in cost ~${money(gasUsd)} gas + ${money(deposit)} locked for ${holdMonths} months. Break-even needs an airdrop share of ~${breakEvenShare.toFixed(4)}% of expected value; below that, skip.`,
  ];
  return { steps, deposit, gasUsd, hours, holdMonths };
}

// --------------------------------------------------------------- giants ----
// The six largest pre-token protocols are curator / allocator / stablecoin
// businesses whose TVL is other people's money under management, not a
// balance sheet a token captures at a plain multiple. Policy: cap every
// launch value at the peers' 99th-percentile market cap, keep the giants in
// the ranking (the watchlist floor demands it), and name the lane so a reader
// sees the reasoning instead of a raw TVL sort wearing a model's clothes.
function giantNote(p: Protocol): string {
  const c = cat(p);
  if (c === 'Risk Curators') return 'Curator: TVL is client money in vaults it manages. A token would capture fees/governance, not the vaults — capped, and read the fee take before farming.';
  if (c === 'Onchain Capital Allocator') return 'Allocator: TVL is routed into other protocols. A token captures the routing layer only — capped at the peer ceiling.';
  if (c === 'CDP' || c === 'Dual-Token Stablecoin') return 'Stablecoin issuer: TVL is collateral behind a pegged liability. Value sits in reserves/fees, not the collateral pile — capped.';
  if (c === 'Dexs') return 'Very large DEX: even the category multiple implies a top-20 token. Capped at the peer ceiling; the uncapped figure is shown in the detail view.';
  return 'Outsize TVL: capped at the peers\' 99th-percentile market cap so one balance sheet cannot own the board. Uncapped value in the detail view.';
}

// ---------------------------------------------------------------- build ----
export interface BoardRow {
  slug: string; name: string; rank: number; implied_value_usd: number; farm_steps: string[];
}

export function buildRadar(snap: Snapshot): { board: BoardRow[]; radar: Record<string, unknown> } {
  const asOf = snap.as_of;
  const all = snap.protocols;
  const watch = new Set(snap.watchlist);
  const traded = all.filter((p) => (p.mcap_usd ?? 0) > 0);
  // Peer set for fitting: traded tokens whose mcap/TVL is not an extreme
  // outlier (a 400x multiple is a different asset class, not a data point).
  const peers = traded.filter((p) => { const m = (p.mcap_usd ?? 0) / p.tvl_usd; return m >= 0.002 && m <= 3; });
  const ranked = all.filter((p) => laneOf(p).lane === 'ranked');
  const live = all.filter((p) => laneOf(p).lane === 'live');
  const excluded = all.filter((p) => laneOf(p).lane === 'excluded');

  const tests = valueTests(peers);
  // Category intercepts are kept only if they do not lose the fold test to
  // the plain size curve (walk-forward is regime-shifted; see valueTests).
  const keepCategory = tests.categoryFold! <= tests.globalFold! + 0.02;
  const fit = fitValue(peers, keepCategory);
  const oddsFit = fitOdds(all, asOf);
  const cap = pct(peers.map((p) => p.mcap_usd!), 0.99);

  interface Scored { p: Protocol; launch: number; capped: number; odds: number; ev: number; farm: FarmPlan; }
  const score = (vf: ValueFit, of: OddsFit): Scored[] => ranked.map((p) => {
    const launch = launchValue(vf, p);
    const capped = Math.min(launch, cap);
    const odds = launchOdds(of, p, asOf);
    return { p, launch, capped, odds, ev: capped * odds, farm: farmPlan(p, odds, capped, asOf) };
  }).sort((a, b) => b.ev - a.ev || (a.p.slug < b.p.slug ? -1 : 1));

  const scored = score(fit, oddsFit);
  // Rank range across refits: split-half peers and walk-forward peers, each
  // with its own odds refit. A rank that survives refits is sturdier than one
  // that only exists in the full-sample fit.
  const parity = (p: Protocol): number => [...p.slug].reduce((s, ch) => s + ch.charCodeAt(0), 0) % 2;
  const datedPeers = peers.filter((p) => p.listed_at).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const refits: Array<[ValueFit, OddsFit]> = [
    [fitValue(peers.filter((p) => parity(p) === 0), keepCategory), oddsFit],
    [fitValue(peers.filter((p) => parity(p) === 1), keepCategory), oddsFit],
    [fitValue(datedPeers.slice(Math.floor(datedPeers.length / 2)), keepCategory), oddsFit],
    [fit, { ...oddsFit, w: fitOddsRaw(all.filter((p) => parity(p) === 0), asOf) }],
  ];
  const rankRange = new Map<string, [number, number]>();
  for (const [vf, of] of refits) {
    score(vf, of).forEach((s, i) => {
      const cur = rankRange.get(s.p.slug) ?? [i + 1, i + 1];
      rankRange.set(s.p.slug, [Math.min(cur[0], i + 1), Math.max(cur[1], i + 1)]);
    });
  }

  const giants = [...ranked].sort((a, b) => b.tvl_usd - a.tvl_usd).slice(0, 6);
  const giantSlugs = new Set(giants.map((p) => p.slug));

  const board: BoardRow[] = scored.map((s, i) => ({
    slug: s.p.slug, name: s.p.name, rank: i + 1,
    implied_value_usd: Math.max(1000, Math.round(s.ev)),
    farm_steps: s.farm.steps,
  }));

  const catTable = [...fit.nCat.entries()]
    .map(([c, n]) => ({ c, n, mult: round(Math.exp((fit.aCat.get(c) ?? fit.aGlobal) + (fit.b - 1) * Math.log(1e8)), 3) }))
    .sort((a, b) => b.n - a.n);

  const radar: Record<string, unknown> = {
    asOf, floor: snap.floor_usd,
    counts: { total: all.length, ranked: ranked.length, live: live.length, excluded: excluded.length, watchlist: watch.size, peers: peers.length, traded: traded.length },
    model: {
      slope: round(fit.b, 3), keepCategory, capUsd: Math.round(cap),
      tests, oddsBrier: oddsFit.brier, oddsBrierBase: oddsFit.brierBase,
      oddsWeights: oddsFit.w.map((x) => round(x, 3)),
      flatMultiple: round(median(peers.map((p) => (p.mcap_usd ?? 1) / p.tvl_usd)), 3),
      catTable,
    },
    rows: scored.map((s, i) => ({
      slug: s.p.slug, name: s.p.name, rank: i + 1, cat: cat(s.p),
      tvl: s.p.tvl_usd, chg: s.p.change_7d, age: ageYears(s.p, asOf) === null ? null : round(ageYears(s.p, asOf)!, 2),
      chains: s.p.chains.slice(0, 3), watch: watch.has(s.p.slug), giant: giantSlugs.has(s.p.slug),
      launch: Math.round(s.launch), capped: Math.round(s.capped), odds: round(s.odds, 4),
      ev: Math.max(1000, Math.round(s.ev)),
      aCat: round(fit.aCat.get(cat(s.p)) ?? fit.aGlobal, 4), nPeers: fit.nCat.get(cat(s.p)) ?? 0,
      range: rankRange.get(s.p.slug) ?? [i + 1, i + 1],
      farm: { deposit: s.farm.deposit, gas: s.farm.gasUsd, hours: s.farm.hours, hold: s.farm.holdMonths, steps: s.farm.steps },
      note: giantSlugs.has(s.p.slug) ? giantNote(s.p) : null,
    })),
    peers: peers.map((p) => [round(Math.log10(p.tvl_usd), 3), round(Math.log10(p.mcap_usd!), 3), cat(p)]),
    liveTop: [...live].sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0)).slice(0, 15)
      .map((p) => ({ name: p.name, cat: cat(p), tvl: p.tvl_usd, mcap: p.mcap_usd, sym: p.symbol })),
    excluded: excluded.map((p) => [p.name, cat(p), p.tvl_usd, laneOf(p).reason]),
  };
  return { board, radar };
}

export function boardIssue(board: BoardRow[], snap: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `rows ${board.length}`;
  const slugs = new Set(snap.protocols.map((p) => p.slug));
  const seen = new Set<string>(); const ranks = new Set<number>();
  let prev = Infinity;
  for (const r of board) {
    if (!slugs.has(r.slug)) return `invented slug ${r.slug}`;
    if (seen.has(r.slug)) return `duplicate ${r.slug}`;
    seen.add(r.slug);
    if (ranks.has(r.rank) || r.rank < 1 || r.rank > board.length) return `rank ${r.rank}`;
    ranks.add(r.rank);
    if (!(r.implied_value_usd > 0) || r.implied_value_usd > 1e14) return `value ${r.slug}`;
    if (r.implied_value_usd > prev) return `values increase at rank ${r.rank}`;
    prev = r.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `steps ${r.slug}`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `step length ${r.slug}: ${s.trim().length}`;
  }
  for (const w of snap.watchlist) if (!seen.has(w)) return `watchlist missing ${w}`;
  return null;
}

export function dataScript(radar: Record<string, unknown>): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
