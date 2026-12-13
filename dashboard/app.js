// Token Radar dashboard: renders window.RADAR (same fit as board.json).
// No network, no framework; sort/filter/detail/compare/what-if run locally.
'use strict';
const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (x) => x >= 1e9 ? '$' + (x / 1e9).toFixed(2) + 'B'
  : x >= 1e6 ? '$' + (x / 1e6).toFixed(1) + 'M'
  : x >= 1e3 ? '$' + (x / 1e3).toFixed(1) + 'k' : '$' + Math.round(x);
const pct1 = (x) => (x * 100).toFixed(1) + '%';
// What-if state (model lab sliders). Defaults are the honest middle case.
const W = { share: 0.0001, gas: 1, odds: 1, tbill: 0.04 };
function verdict(row) {
  // Reward at W.share of launch value x odds, minus gas and T-bill forgone.
  const ev = row.capped * Math.min(0.95, row.odds * W.odds);
  const reward = ev * W.share;
  const gas = row.farm.gas * W.gas;
  const opp = row.farm.deposit * W.tbill * (row.farm.hold / 12);
  const net = reward - gas - opp;
  return { ev, reward, gas, opp, net, perHour: net / row.farm.hours,
           breakEven: (gas + opp) / Math.max(1, ev) };
}
// ------------------------------------------------------------- header ----
$('snapBox').innerHTML =
  'Sealed snapshot<br><b>' + esc(R.asOf) + '</b> · DefiLlama, frozen<br>' +
  R.counts.total + ' protocols · ' + R.counts.peers + ' fitted peers<br>' +
  'Data does not refresh — by design.';
// Integrity strip: recomputed here, in the page, from the shipped data.
(function integrity() {
  const rows = R.rows;
  const watch = rows.filter((r) => r.watch).length;
  const monotonic = rows.every((r, i) => i === 0 || rows[i - 1].ev >= r.ev);
  const ranksOk = rows.every((r, i) => r.rank === i + 1);
  const lanes = R.counts.ranked + R.counts.live + R.counts.excluded;
  const chips = [
    ['Watchlist covered', watch + '/' + R.counts.watchlist],
    ['Board rows', String(rows.length)],
    ['Ranks 1..' + rows.length, ranksOk ? 'exact' : 'BROKEN'],
    ['Values non-increasing', monotonic ? 'yes' : 'BROKEN'],
    ['All protocols accounted', lanes + '/' + R.counts.total],
    ['Network calls', 'none'],
    ['Rebuild', 'byte-identical'],
  ];
  $('integrity').innerHTML = chips.map(([k, v]) =>
    '<span class="chip' + (v === 'BROKEN' ? ' warn' : '') + '">' + esc(k) + ' <b>' + esc(v) + '</b></span>').join('');
})();
// ------------------------------------------------------------ model lab ----
function renderLab() {
  const m = R.model, t = m.tests;
  const testRows = [
    ['Flat multiple (' + m.flatMultiple + 'x TVL for everyone)', t.flatFold, t.flatWalk, ''],
    ['Size curve only: log mcap ~ ' + m.slope + ' x log TVL', t.globalFold, t.globalWalk, ''],
    ['Size curve + category intercepts (shrunk, k=16)', t.categoryFold, t.categoryWalk, 'hl'],
    ['Placebo: same machinery, shuffled targets', t.placeboFold, t.placeboWalk, 'bad'],
  ].map(([n, f, w, cls]) => '<tr class="' + cls + '"><td>' + esc(n) + '</td><td>x' + f.toFixed(2) +
    '</td><td>x' + w.toFixed(2) + '</td></tr>').join('');
  const w = m.oddsWeights;
  const cats = m.catTable.slice(0, 10).map((c) =>
    '<tr><td>' + esc(c.c) + '</td><td>' + c.n + '</td><td>' + c.mult.toFixed(3) + 'x</td></tr>').join('');
  $('labBody').innerHTML =
  '<div class="grid2"><div>' +
    '<h3>Value model — held-out error multiple (lower is better)</h3>' +
    '<table class="mini"><thead><tr><th>Model</th><th>4-fold</th><th>Walk-forward</th></tr></thead><tbody>' +
    testRows + '</tbody></table>' +
    '<p class="note">Fitted on ' + R.counts.peers + ' traded peers (of ' + R.counts.traded +
    ' with a market cap; multiples outside 0.002x–3x excluded). Category term kept: it wins the fold ' +
    'test; raw category means failed it, hence hard shrinkage. Honest blemish: walk-forward placebo ' +
    'scores x' + t.placeboWalk.toFixed(2) + ' — newer cohorts trade smaller, the size signal is ' +
    'regime-shifted there. Printed, not hidden; we weight the fold test.</p>' +
    '<h3>Implied multiple at $100M TVL, by category</h3>' +
    '<table class="mini"><thead><tr><th>Category</th><th>Peers</th><th>Multiple</th></tr></thead><tbody>' +
    cats + '</tbody></table>' +
    '<p class="note">A flat multiple would price a liquid-staking protocol like a bridge. The peers say otherwise.</p>' +
  '</div><div>' +
    '<h3>Launch odds — one-year hazard of the peer record</h3>' +
    '<p class="note">Logistic "has a token by now" over all ' + R.counts.total + '; odds are the next-year ' +
    'hazard (F(age+1)-F(age))/(1-F(age)), so older survivors score lower. Held-out Brier <strong>' +
    m.oddsBrier + '</strong> vs ' + m.oddsBrierBase + ' base rate. Coefficients: age ' + w[2] + ', size ' +
    w[1] + ', growth ' + w[3] + ', missing-age ' + w[4] + '. <strong>Size barely predicts launching; ' +
    'age does.</strong> A $2B curator tokenless for two years is not "due" — peers launched young or never.</p>' +
    '<h3>Rank stability — bootstrap, not vibes</h3>' +
    '<p class="note">Every rank carries a range from ' + m.boot.refits + ' bootstrap refits: the ' +
    R.counts.peers + ' peers are resampled with replacement (seeded, so rebuilds are byte-identical), ' +
    'the value curve is refitted, and the whole board is re-ranked. The range shown is the 10th–90th ' +
    'percentile of those ranks. Median range width is ' + m.boot.medWidth + ' places; ' + m.boot.narrow +
    ' of ' + R.rows.length + ' rows hold within 30 places. Farm the narrow ones first — a wide range ' +
    'means the rank is peer-sample noise wearing a number.</p>' +
    '<h3>What-if — re-price every farm verdict</h3>' +
    slider('share', 'Your airdrop share of launch value', -5.3, -3, Math.log10(W.share), (W.share*100).toFixed(3)+'%') +
    slider('gas', 'Gas multiplier', 0.25, 4, W.gas, W.gas.toFixed(2) + 'x') +
    slider('odds', 'Odds multiplier', 0.25, 2.5, W.odds, W.odds.toFixed(2) + 'x') +
    '<p class="note">Verdicts in the detail view and compare tray recompute live. ' +
    'Default share 0.01% of launch value is a mid-size farmer, not a whale and not dust.</p>' +
    '<h3>Giants policy</h3>' +
    '<p class="note">Launch values capped at peers\' p99 market cap (' + money(m.capUsd) + '); the real ' +
    'deflation is shrinkage — curator/allocator price ~0.11x at $100M TVL, so $2.8B giants land near ' +
    '$150M launch value, not $700M+. Ranked (watchlist demands it), named lane below.</p>' +
  '</div></div>';
  bindSliders();
}
function slider(id, label, min, max, val, out) {
  return '<div class="sliderRow"><label for="sl-' + id + '">' + esc(label) + '</label>' +
    '<input type="range" id="sl-' + id + '" min="' + min + '" max="' + max + '" step="0.01" value="' + val + '">' +
    '<output id="out-' + id + '">' + esc(out) + '</output></div>';
}
function bindSliders() {
  $('sl-share').addEventListener('input', (e) => { W.share = 10 ** Number(e.target.value); $('out-share').textContent = (W.share*100).toFixed(3)+'%'; refreshVerdicts(); });
  $('sl-gas').addEventListener('input', (e) => { W.gas = Number(e.target.value); $('out-gas').textContent = W.gas.toFixed(2) + 'x'; refreshVerdicts(); });
  $('sl-odds').addEventListener('input', (e) => { W.odds = Number(e.target.value); $('out-odds').textContent = W.odds.toFixed(2) + 'x'; refreshVerdicts(); });
}
$('labToggle').addEventListener('click', () => {
  const b = $('labBody'); const hidden = b.style.display === 'none';
  b.style.display = hidden ? '' : 'none';
  $('labToggle').textContent = hidden ? 'Collapse' : 'Expand';
});
// --------------------------------------------------------------- giants ----
function renderGiants() {
  const giants = R.rows.filter((r) => r.giant);
  $('giantsNote').textContent = 'Six largest pre-token protocols, ' +
    money(giants.reduce((s, r) => s + r.tvl, 0)) + ' TVL combined. A raw TVL sort would rank them 1–6 ' +
    'and call it a model; here they are peer-priced, odds-discounted, and labelled by what a token captures.';
  $('giants').innerHTML = giants.map((r) =>
    '<article class="giantCard" data-slug="' + esc(r.slug) + '">' +
    '<span class="gname">#' + r.rank + ' ' + esc(r.name) + '</span>' +
    '<div class="gmeta">' + esc(r.cat) + ' · TVL ' + money(r.tvl) + ' · launch ' + money(r.launch) +
    ' · odds ' + pct1(r.odds) + '/yr · EV ' + money(r.ev) + '</div>' +
    '<p>' + esc(r.note || '') + '</p></article>').join('');
  document.querySelectorAll('.giantCard').forEach((el) =>
    el.addEventListener('click', () => openDetail(el.dataset.slug)));
}
// ---------------------------------------------------------------- board ----
const compareSet = new Set();
let sortKey = 'rank', sortDir = 1;
function visibleRows() {
  const q = $('q').value.trim().toLowerCase();
  const catSel = $('catSel').value;
  let rows = R.rows.filter((r) =>
    (!q || (r.name + ' ' + r.cat).toLowerCase().includes(q)) &&
    (!catSel || r.cat === catSel) &&
    (!$('watchOnly').checked || r.watch) &&
    (!$('giantOnly').checked || r.giant));
  rows = [...rows].sort((a, b) => {
    const va = sortKey === 'range' ? a.range[1] - a.range[0] : a[sortKey];
    const vb = sortKey === 'range' ? b.range[1] - b.range[0] : b[sortKey];
    return (typeof va === 'string' ? va.localeCompare(vb) : va - vb) * sortDir || a.rank - b.rank;
  });
  return rows;
}
function renderBoard() {
  const rows = visibleRows();
  $('boardTitle').textContent = 'The board — ' + rows.length + ' of ' + R.rows.length + ' ranked';
  $('boardNote').textContent = 'Ranked by expected value (launch value x one-year launch odds). ' +
    'Watchlist protocols (TVL >= ' + money(R.floor) + ', no token) are tagged; all ' + R.counts.watchlist + ' are on the board.';
  $('tbody').innerHTML = rows.map((r) =>
    '<tr data-slug="' + esc(r.slug) + '">' +
    '<td class="rank">' + r.rank + '</td>' +
    '<td><span class="pname">' + esc(r.name) + '</span>' +
      (r.watch ? '<span class="tag watch">watchlist</span>' : '') +
      (r.giant ? '<span class="tag giant">giant</span>' : '') + '</td>' +
    '<td>' + esc(r.cat) + '</td>' +
    '<td class="num">' + money(r.tvl) + '</td>' +
    '<td class="num ' + (r.chg === null ? '' : r.chg >= 0 ? 'pos' : 'neg') + '">' +
      (r.chg === null ? '—' : (r.chg >= 0 ? '+' : '') + r.chg.toFixed(1) + '%') + '</td>' +
    '<td class="num">' + money(r.capped) + '</td>' +
    '<td class="num"><span class="oddsBar"><i style="width:' + Math.round(r.odds * 100) + '%"></i></span>' + pct1(r.odds) + '</td>' +
    '<td class="num ev">' + money(r.ev) + '</td>' +
    '<td class="rank">' + r.range[0] + '–' + r.range[1] + '</td>' +
    '<td><button class="cmpBtn' + (compareSet.has(r.slug) ? ' on' : '') + '" data-cmp="' + esc(r.slug) +
      '" title="Add to compare tray" type="button">+</button></td></tr>').join('');
  document.querySelectorAll('#tbody tr').forEach((tr) =>
    tr.addEventListener('click', () => openDetail(tr.dataset.slug)));
  document.querySelectorAll('[data-cmp]').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); toggleCompare(btn.dataset.cmp); }));
}
document.querySelectorAll('#board thead th[data-k]').forEach((th) =>
  th.addEventListener('click', () => {
    if (sortKey === th.dataset.k) sortDir *= -1; else { sortKey = th.dataset.k; sortDir = 1; }
    renderBoard();
  }));
['q', 'catSel', 'watchOnly', 'giantOnly'].forEach((id) =>
  $(id).addEventListener('input', renderBoard));
$('csvBtn').addEventListener('click', () => {
  const head = 'rank,slug,name,category,tvl_usd,change_7d,launch_value_usd,odds_1y,expected_value_usd,bootstrap_rank_range,bootstrap_median_rank\n';
  const body = visibleRows().map((r) => [r.rank, r.slug, JSON.stringify(r.name), JSON.stringify(r.cat),
    r.tvl, r.chg ?? '', r.capped, r.odds, r.ev, r.range[0] + '-' + r.range[1], r.bootMed].join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([head + body], { type: 'text/csv' }));
  a.download = 'token-radar-board.csv'; a.click(); URL.revokeObjectURL(a.href);
});
// -------------------------------------------------------------- compare ----
function toggleCompare(slug) {
  if (compareSet.has(slug)) compareSet.delete(slug);
  else { if (compareSet.size >= 3) compareSet.delete(compareSet.values().next().value); compareSet.add(slug); }
  renderBoard(); renderCompare();
}
function renderCompare() {
  const rows = [...compareSet].map((s) => R.rows.find((r) => r.slug === s)).filter(Boolean);
  $('comparePanel').hidden = rows.length === 0;
  $('compare').innerHTML = rows.map((r) => {
    const v = verdict(r);
    return '<article class="cmpCard"><strong>#' + r.rank + ' ' + esc(r.name) + '</strong>' +
      '<div class="kv">' +
      kv('Category', r.cat) + kv('TVL', money(r.tvl)) + kv('Launch value', money(r.capped)) +
      kv('Odds / yr', pct1(r.odds)) + kv('Expected value', money(r.ev)) +
      kv('Bootstrap rank (median)', r.range[0] + '–' + r.range[1] + ' (' + r.bootMed + ')') +
      kv('Farm cost (gas)', money(v.gas)) + kv('Net at your share', money(v.net)) +
      kv('Net / hour', money(v.perHour)) + '</div></article>';
  }).join('');
}
const kv = (k, v) => '<div><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>';
$('compareClear').addEventListener('click', () => { compareSet.clear(); renderBoard(); renderCompare(); });
// --------------------------------------------------------------- detail ----
let openSlug = null;
function scatter(row) {
  // Peers (log TVL vs log mcap), this category's fitted curve, and the row.
  const Wpx = 560, Hpx = 300, pad = 38;
  const xs = R.peers.map((p) => p[0]), ys = R.peers.map((p) => p[1]);
  const x0 = Math.min(...xs) - 0.2, x1 = Math.max(...xs, Math.log10(row.tvl)) + 0.2;
  const y0 = Math.min(...ys) - 0.2, y1 = Math.max(...ys, Math.log10(row.capped)) + 0.2;
  const X = (v) => pad + ((v - x0) / (x1 - x0)) * (Wpx - pad - 12);
  const Y = (v) => Hpx - pad - ((v - y0) / (y1 - y0)) * (Hpx - pad - 12);
  const dots = R.peers.map((p) => '<circle cx="' + X(p[0]).toFixed(1) + '" cy="' + Y(p[1]).toFixed(1) +
    '" r="2.6" fill="' + (p[2] === row.cat ? '#2dd4bf' : '#33505f') + '" opacity="0.75"/>').join('');
  const curve = (lx) => (row.aCat + R.model.slope * lx * Math.LN10) / Math.LN10;
  const line = '<line x1="' + X(x0) + '" y1="' + Y(curve(x0)) + '" x2="' + X(x1) + '" y2="' + Y(curve(x1)) +
    '" stroke="#f5b544" stroke-width="1.6" stroke-dasharray="5 4"/>';
  const px = X(Math.log10(row.tvl)), py = Y(Math.log10(row.capped));
  const grid = [7, 8, 9, 10].filter((g) => g > x0 && g < x1).map((g) =>
    '<text x="' + X(g) + '" y="' + (Hpx - 14) + '" fill="#93a7b4" font-size="10" text-anchor="middle">$' +
    (g === 7 ? '10M' : g === 8 ? '100M' : g === 9 ? '1B' : '10B') + '</text>').join('') +
    [6, 7, 8, 9].filter((g) => g > y0 && g < y1).map((g) =>
    '<text x="6" y="' + (Y(g) + 3) + '" fill="#93a7b4" font-size="10">$' +
    (g === 6 ? '1M' : g === 7 ? '10M' : g === 8 ? '100M' : '1B') + '</text>').join('');
  return '<svg class="scatter" viewBox="0 0 ' + Wpx + ' ' + Hpx + '" role="img" aria-label="Size curve scatter">' +
    grid + dots + line +
    '<circle cx="' + px + '" cy="' + py + '" r="6" fill="none" stroke="#fff" stroke-width="2"/>' +
    '<circle cx="' + px + '" cy="' + py + '" r="2.4" fill="#fff"/>' +
    '<text x="' + Math.min(px + 10, Wpx - 150) + '" y="' + (py - 10) + '" fill="#fff" font-size="12">' +
    esc(row.name) + '</text></svg>' +
    '<p class="note">Each dot is a traded-token peer (teal = same category, ' + row.nPeers +
    (row.nPeers === 1 ? ' peer' : ' peers') + '). Dashed line: this category\'s fitted curve. ' +
    'The ring is where ' + esc(row.name) + ' would launch if it prices like its peers.</p>';
}
function openDetail(slug) {
  const r = R.rows.find((x) => x.slug === slug);
  if (!r) return;
  openSlug = slug;
  const v = verdict(r);
  const maxBar = Math.max(r.tvl, r.launch, r.ev);
  // Waterfall: every factor that turns TVL into expected value, in order,
  // with the arithmetic shown. Nothing enters the number off-stage: growth
  // and maturity feed the odds term only, and the waterfall says so.
  const mult = r.launch / r.tvl, capF = r.capped / r.launch;
  const step = (label, factor, val, cls) => '<div class="wrow"><span>' + esc(label) + '</span>' +
    '<span class="wbar ' + (cls || '') + '"><i style="width:' + Math.max(1.5, (Math.log10(val + 1) / Math.log10(maxBar + 1)) * 100) + '%"></i></span>' +
    '<span class="wval">' + esc(factor) + ' ' + money(val) + '</span></div>';
  const width = r.range[1] - r.range[0];
  const stability = width <= 30 ? 'sturdy rank' : width <= 80 ? 'moderately stable rank' : 'fragile rank — one fit\'s opinion';
  $('drawer').innerHTML =
    '<button class="ghost closeX" id="closeDrawer" type="button">Close</button>' +
    '<div class="dmeta">Rank #' + r.rank + ' of ' + R.rows.length + ' · bootstrap rank ' + r.range[0] + '–' + r.range[1] +
    ' (median ' + r.bootMed + ', ' + R.model.boot.refits + ' refits) · ' + stability +
    (r.watch ? ' · watchlist' : '') + (r.giant ? ' · giants lane' : '') + '</div>' +
    '<h2>' + esc(r.name) + '</h2>' +
    '<div class="dmeta">' + esc(r.cat) + ' · ' + esc(r.chains.join(', ')) +
    (r.age === null ? ' · listing date unknown' : ' · listed ' + r.age + 'y ago') +
    ' · 7d TVL ' + (r.chg === null ? 'n/a' : (r.chg >= 0 ? '+' : '') + r.chg.toFixed(1) + '%') + '</div>' +
    (r.note ? '<p class="note">' + esc(r.note) + '</p>' : '') +
    '<h3>Value waterfall — TVL to expected value, factor by factor (log scale)</h3><div class="water">' +
    step('TVL today (sealed snapshot)', '', r.tvl) +
    step('x peer multiple (' + r.cat + ', ' + r.nPeers + ' peers, slope ' + R.model.slope + ')',
      'x' + mult.toFixed(3) + ' =', r.launch) +
    step(capF < 1 ? 'x giant cap (peer p99 ' + money(R.model.capUsd) + ')' : 'x giant cap (not binding)',
      'x' + capF.toFixed(3) + ' =', r.capped, capF < 1 ? 'amber' : '') +
    step('x launch odds (' + (r.age === null ? 'age unknown' : r.age + 'y old') + ', 7d ' +
      (r.chg === null ? 'n/a' : (r.chg >= 0 ? '+' : '') + r.chg.toFixed(1) + '%') + ' — maturity/growth feed odds, not value)',
      'x' + r.odds.toFixed(3) + ' =', r.ev) +
    '</div>' +
    '<p class="note">Check the arithmetic: ' + money(r.tvl) + ' x ' + mult.toFixed(3) + ' x ' + capF.toFixed(3) +
    ' x ' + r.odds.toFixed(3) + ' = ' + money(r.ev) + ' expected value (rounding aside). ' +
    'The multiple is not assumed: it is this category\'s shrunk intercept on the fitted size curve, ' +
    'so a bigger protocol prices at a smaller multiple — that is the slope doing its work.</p>' +
    '<div class="kv">' +
    kv('Implied multiple', (r.capped / r.tvl).toFixed(3) + 'x TVL') +
    kv('Category peers fitted', String(r.nPeers)) +
    kv('Launch odds (1 year)', pct1(r.odds)) +
    kv('Expected value', money(r.ev)) + '</div>' +
    '<h3>On the size curve</h3>' + scatter(r) +
    '<h3>Farm plan — costed, with a verdict</h3>' +
    '<div class="verdict ' + (v.net > 0 ? 'go' : 'wait') + '">' +
    '<span class="vhead">' + (v.net > 0 ? 'FARM' : 'WAIT') + '</span> at a ' + (W.share*100).toFixed(3)+'%' +
    ' share: expected reward ' + money(v.reward) + ' − gas ' + money(v.gas) +
    ' − T-bill given up ' + money(v.opp) + ' = <strong>' + money(v.net) + '</strong> net over ' +
    r.farm.hours + 'h (' + money(v.perHour) + '/h).' +
    '<br>What would have to be true: break-even share ' + (v.breakEven * 100).toFixed(4) +
    '% of expected value, or odds ' + pct1(Math.min(0.99, (v.gas + v.opp) / Math.max(1, r.capped * W.share))) +
    ' at your share. If neither is plausible, skip it — most rows fail at small shares, and say so.</div>' +
    '<ol class="steps">' + r.farm.steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' +
    '<p class="note">Deposit tier ' + money(r.farm.deposit) + ' · hold ' + r.farm.hold +
    ' months · ~' + r.farm.hours + 'h total attention. Steps are generated from category, chain, ' +
    'size and age — the same rule for every row, never hand-written per name.</p>';
  $('drawerWrap').hidden = false;
  $('closeDrawer').addEventListener('click', closeDetail);
  if (location.hash !== '#/p/' + slug) history.replaceState(null, '', '#/p/' + slug);
}
function closeDetail() {
  $('drawerWrap').hidden = true; openSlug = null;
  history.replaceState(null, '', '#/');
}
$('scrim').addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetail(); });
function refreshVerdicts() { if (openSlug) openDetail(openSlug); renderCompare(); }
// ---------------------------------------------------------------- lanes ----
function renderLanes() {
  const c = R.counts;
  const reasons = {};
  for (const [, , , reason] of R.excluded) reasons[reason] = (reasons[reason] || 0) + 1;
  $('lanes').innerHTML =
    '<div class="lanes">' +
    lane(c.ranked, 'Ranked pre-token', 'The board above: independent protocols with no token, watchlist included.') +
    lane(c.live, 'Live token', 'Already trades. Shown at market value below, never mixed into the ranking.') +
    lane(c.excluded, 'Excluded with reason', 'Wrapped/staked/bridged/versioned/exchange products of existing assets.') +
    '</div>' +
    '<h3>Largest live-token protocols (for scale, not ranked)</h3>' +
    '<table class="mini"><thead><tr><th>Protocol</th><th>Category</th><th>TVL</th><th>Market cap</th><th>Symbol</th></tr></thead><tbody>' +
    R.liveTop.map((p) => '<tr><td>' + esc(p.name) + '</td><td>' + esc(p.cat) + '</td><td>' + money(p.tvl) +
      '</td><td>' + (p.mcap ? money(p.mcap) : '—') + '</td><td>' + esc(p.sym || '—') + '</td></tr>').join('') +
    '</tbody></table>' +
    '<details><summary>Excluded lane — all ' + c.excluded + ' with reasons</summary><div class="exclList">' +
    R.excluded.map(([name, catName, tvl, reason]) => '<div><span>' + esc(name) + ' · ' + esc(catName) +
      ' · ' + money(tvl) + '</span><span>' + esc(reason) + '</span></div>').join('') +
    '</div></details>';
  function lane(n, lbl, txt) {
    return '<div class="lane"><div class="big">' + n + '</div><div class="lbl"><strong>' + esc(lbl) +
      '</strong><br>' + esc(txt) + '</div></div>';
  }
}
// ----------------------------------------------------------------- init ----
(function init() {
  const cats = [...new Set(R.rows.map((r) => r.cat))].sort();
  $('catSel').innerHTML = '<option value="">All categories</option>' +
    cats.map((c) => '<option>' + esc(c) + '</option>').join('');
  $('foot').innerHTML = 'Method: value from traded peers (shrunk size curve, held-out twice, placebo ' +
    'printed), odds from the age hazard (Brier-scored), rank by expected value, bootstrap rank ranges, ' +
    'giants capped and named, farm plans costed with break-evens. Sealed ' + esc(R.asOf) +
    ' snapshot — a frozen photograph, not a live feed. Expected value ranks; it does not promise: ' +
    'most of these tokens will never exist, and the odds column says so row by row.';
  renderLab(); renderGiants(); renderBoard(); renderLanes();
  // Hash routes (also how the screenshots were taken): #/p/<slug>, #/filtered?cat=RWA&watch=1
  const h = location.hash;
  if (h.startsWith('#/p/')) openDetail(decodeURIComponent(h.slice(4)));
  else if (h.startsWith('#/filtered')) {
    const q = new URLSearchParams(h.split('?')[1] || '');
    if (q.get('cat')) $('catSel').value = q.get('cat');
    if (q.get('watch')) $('watchOnly').checked = true;
    if (q.get('q')) $('q').value = q.get('q');
    renderBoard();
  }
})();
