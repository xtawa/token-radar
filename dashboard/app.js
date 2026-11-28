// Token Radar dashboard: renders window.RADAR with no network and no framework.
// Views: Still to come (the ranked board) and Already trading (live tokens at their
// recorded market cap). Click a row for its detail; the hash carries the state, so
// #protocol=<slug> opens a detail and #cat=<category> filters the board.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) { document.getElementById('board').innerHTML = '<p class="empty">No radar data was loaded.</p>'; return; }

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function usd(n) {
    if (n == null || !isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function pct(v) {
    if (v == null || !isFinite(v)) return '<span class="flat">—</span>';
    var cls = v > 0 ? 'pos' : v < 0 ? 'neg' : 'flat';
    return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
  }
  function age(days) {
    if (days == null) return '—';
    if (days < 365) return days + 'd';
    return (days / 365).toFixed(1) + 'y';
  }
  function chains(list) {
    if (!list || list.length === 0) return '—';
    var s = list.slice(0, 2).join(', ');
    return list.length > 2 ? s + ' +' + (list.length - 2) : s;
  }

  var state = { tab: 'pre', q: '', cat: '', chain: '', scope: '', sort: 'value', dir: -1, slug: null };
  var SORTS = {
    value: function (a, b) { return b.implied_value_usd - a.implied_value_usd; },
    tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
    growth: function (a, b) { return (b.change_7d == null ? -1e9 : b.change_7d) - (a.change_7d == null ? -1e9 : a.change_7d); },
    age: function (a, b) { return (b.age_days == null ? -1 : b.age_days) - (a.age_days == null ? -1 : a.age_days); },
    name: function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; }
  };

  function readHash() {
    var h = location.hash.replace(/^#/, '');
    var parts = h ? h.split('&') : [];
    var next = { tab: 'pre', q: '', cat: '', chain: '', scope: '', sort: 'value', dir: -1, slug: null };
    parts.forEach(function (kv) {
      var i = kv.indexOf('='), k = i < 0 ? kv : kv.slice(0, i), v = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1));
      if (k === 'tab' && (v === 'pre' || v === 'live')) next.tab = v;
      else if (k === 'protocol') next.slug = v;
      else if (k === 'q') next.q = v;
      else if (k === 'cat') next.cat = v;
      else if (k === 'chain') next.chain = v;
      else if (k === 'scope') next.scope = v;
      else if (k === 'sort' && SORTS[v]) next.sort = v;
    });
    state = next;
  }
  function writeHash() {
    var p = [];
    if (state.tab !== 'pre') p.push('tab=' + state.tab);
    if (state.slug) p.push('protocol=' + encodeURIComponent(state.slug));
    if (state.q) p.push('q=' + encodeURIComponent(state.q));
    if (state.cat) p.push('cat=' + encodeURIComponent(state.cat));
    if (state.chain) p.push('chain=' + encodeURIComponent(state.chain));
    if (state.scope) p.push('scope=' + encodeURIComponent(state.scope));
    if (state.sort !== 'value') p.push('sort=' + state.sort);
    var h = p.join('&');
    if (location.hash.replace(/^#/, '') !== h) history.replaceState(null, '', h ? '#' + h : location.pathname + location.search);
  }

  function filteredRows() {
    var rows = D.rows.slice();
    if (state.scope === 'watchlist') rows = rows.filter(function (r) { return r.watchlist; });
    if (state.scope === 'early') rows = rows.filter(function (r) { return !r.watchlist; });
    if (state.cat) rows = rows.filter(function (r) { return r.category === state.cat; });
    if (state.chain) rows = rows.filter(function (r) { return r.chains.indexOf(state.chain) >= 0; });
    if (state.q) {
      var q = state.q.toLowerCase();
      rows = rows.filter(function (r) { return r.name.toLowerCase().indexOf(q) >= 0 || r.slug.toLowerCase().indexOf(q) >= 0; });
    }
    var fn = SORTS[state.sort] || SORTS.value;
    rows.sort(function (a, b) { return state.sort === 'name' ? fn(a, b) * state.dir : fn(a, b) * (state.dir < 0 ? 1 : -1) * (state.sort === 'value' ? 1 : 1); });
    if (state.sort === 'value') rows.sort(SORTS.value);
    return rows;
  }

  function rowHtml(r) {
    return '<tr data-slug="' + esc(r.slug) + '">' +
      '<td class="num">' + r.rank + '</td>' +
      '<td class="name"><b>' + esc(r.name) + '</b><small>' + esc(r.slug) + '</small>' +
        (r.watchlist ? '<span class="badge wl">WATCHLIST</span>' : '<span class="badge early">EARLY</span>') + '</td>' +
      '<td>' + esc(r.category || '—') + '</td>' +
      '<td>' + esc(chains(r.chains)) + '</td>' +
      '<td class="num">' + usd(r.tvl_usd) + '</td>' +
      '<td class="num">' + pct(r.change_7d) + '</td>' +
      '<td class="num">' + age(r.age_days) + '</td>' +
      '<td class="num"><b>' + usd(r.implied_value_usd) + '</b></td></tr>';
  }

  function renderBoard() {
    var rows = filteredRows();
    var head = '<table class="board"><thead><tr>' +
      '<th data-sort="value" class="num" aria-sort="' + (state.sort === 'value' ? 'descending' : 'none') + '">#</th>' +
      '<th data-sort="name" aria-sort="' + (state.sort === 'name' ? (state.dir > 0 ? 'ascending' : 'descending') : 'none') + '">Protocol</th>' +
      '<th>Category</th><th>Chains</th>' +
      '<th data-sort="tvl" class="num" aria-sort="' + (state.sort === 'tvl' ? 'descending' : 'none') + '">TVL</th>' +
      '<th data-sort="growth" class="num" aria-sort="' + (state.sort === 'growth' ? 'descending' : 'none') + '">7d</th>' +
      '<th data-sort="age" class="num" aria-sort="' + (state.sort === 'age' ? 'descending' : 'none') + '">Age</th>' +
      '<th data-sort="value" class="num" aria-sort="' + (state.sort === 'value' ? 'descending' : 'none') + '">Implied value</th>' +
      '</tr></thead><tbody>' + rows.map(rowHtml).join('') + '</tbody></table>';
    $('board').innerHTML = '<p class="count">Showing <b>' + rows.length + '</b> of ' + D.board_size +
      ' pre-token protocols' + (state.cat ? ' in ' + esc(state.cat) : '') + (state.scope === 'watchlist' ? ' on the watchlist' : state.scope === 'early' ? ' found early' : '') + '.</p>' +
      (rows.length ? head : '<p class="empty">Nothing matches these filters.</p>');
  }

  function renderLive() {
    var rows = D.live.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"><td class="name"><b>' + esc(r.name) + '</b><small>' + esc(r.slug) + '</small><span class="badge live">LIVE</span></td>' +
        '<td>' + esc(r.category || '—') + '</td><td>' + esc(chains(r.chains)) + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td><td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num"><b>' + usd(r.mcap_usd) + '</b></td></tr>';
    }).join('');
    $('board').innerHTML = '<p class="count">These tokens already trade, so their value is the market\u2019s own: the recorded market cap, not a model claim. Shown for comparison with the radar.</p>' +
      '<table class="board"><thead><tr><th>Protocol</th><th>Category</th><th>Chains</th><th class="num">TVL</th><th class="num">7d</th><th class="num">Market cap</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function renderDetail() {
    var box = $('detail');
    var r = null;
    if (state.slug) { for (var i = 0; i < D.rows.length; i++) if (D.rows[i].slug === state.slug) { r = D.rows[i]; break; } }
    if (!r) { box.hidden = true; box.innerHTML = ''; $('board').hidden = false; return; }
    var m = r.model;
    var steps = r.farm_steps.map(function (s, i) {
      var parts = s.split(' Cost: ');
      var main = parts[0] || s, ct = parts[1] || '';
      var ci = ct.indexOf(' Time: ');
      var cost = ci >= 0 ? ct.slice(0, ci) : ct, time = ci >= 0 ? ct.slice(ci + 7).replace(/\.$/, '') : '';
      return '<li><b>' + (i + 1) + '</b>' + esc(main) +
        '<span class="ct"><b>Cost:</b> ' + esc(cost) + ' &nbsp;·&nbsp; <b>Time:</b> ' + esc(time) + '</span></li>';
    }).join('');
    box.innerHTML = '<article class="detail"><button type="button" class="back" id="back">← Back to the board</button>' +
      '<h2>' + esc(r.name) + (r.watchlist ? '<span class="badge wl">WATCHLIST</span>' : '<span class="badge early">EARLY</span>') + '</h2>' +
      '<p class="sub">' + esc(r.slug) + ' · ' + esc(r.category || 'No category') + ' · ' + esc(chains(r.chains)) +
      ' · Records no token in the snapshot.</p>' +
      '<div class="grid">' +
      '<div class="cell"><span>Implied value</span><b>' + usd(r.implied_value_usd) + '</b></div>' +
      '<div class="cell"><span>Rank</span><b>#' + r.rank + ' of ' + D.board_size + '</b></div>' +
      '<div class="cell"><span>TVL</span><b>' + usd(r.tvl_usd) + '</b></div>' +
      '<div class="cell"><span>7-day change</span><b>' + (r.change_7d == null ? '—' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') + '</b></div>' +
      '<div class="cell"><span>Age</span><b>' + age(r.age_days) + '</b></div>' +
      '<div class="cell"><span>Listed</span><b>' + esc(r.listed_at || '—') + '</b></div></div>' +
      '<h3>How its value is worked out</h3>' +
      '<p class="formula">' + usd(r.tvl_usd) + ' TVL × <b>' + m.category_multiple + '</b> category multiple × <b>' + m.growth_multiplier +
      '</b> growth × <b>' + m.maturity_multiplier + '</b> maturity × <b>' + m.chain_multiplier + '</b> chains = <b>' + usd(r.implied_value_usd) + '</b><br>' +
      'Growth uses the 7-day TVL change (' + (r.change_7d == null ? 'not reported, read as 0' : r.change_7d.toFixed(1) + '%') +
      '); maturity uses ' + (m.age_days == null ? 'one year, as no listing date is recorded' : m.age_days + ' days since listing') + '.</p>' +
      '<h3>How to farm it</h3><ol class="steps">' + steps + '</ol>' +
      '<p class="note">Farming is not free and a launch is not promised: the steps above are a plan for the record as it stands, and the implied value is this entry\u2019s model claim, not a price.</p>' +
      '</article>';
    box.hidden = false;
    $('board').hidden = true;
    $('back').addEventListener('click', function () { state.slug = null; writeHash(); render(); });
    box.scrollIntoView();
  }

  function renderModel() {
    var mults = Object.keys(D.category_multiples).sort().map(function (k) {
      return '<tr><td>' + esc(k) + '</td><td class="num">' + D.category_multiples[k] + '</td></tr>';
    }).join('');
    $('modelbody').innerHTML =
      '<p><code>implied = TVL × category multiple × growth × maturity × chains</code></p>' +
      '<p><b>Category multiple</b> — the median market-cap-over-TVL of the snapshot\u2019s own live-token protocols in the same category (at least 3 of them), clamped to 0.05–0.60. A category with too few live protocols falls back to the global median, <code>' + D.global_multiple + '</code>.</p>' +
      '<p><b>Growth</b> — 1 + the 7-day TVL change, clamped to −60%…+120%, times 0.5. <b>Maturity</b> — 0.65 + 0.35 × days since listing (capped at 4 years); no listing date reads as one year. <b>Chains</b> — 1 + 0.02 per chain, up to 8 chains.</p>' +
      '<table><thead><tr><th>Category</th><th>Multiple</th></tr></thead><tbody>' + mults +
      '<tr><td>Any other category (global median)</td><td class="num">' + D.global_multiple + '</td></tr></tbody></table>' +
      '<p>Wrapped, staked and bridged products of a token that already trades never rank: the board only holds protocols that record no token and could plausibly launch one. Exact ties are nudged down by a dollar so the ranking is strict.</p>';
  }

  function render() {
    $('meta').textContent = 'Snapshot as of ' + D.as_of + ' · ' + D.source + ' · watchlist floor ' + usd(D.floor_usd);
    $('asof').textContent = D.as_of;
    $('mver').textContent = D.model_version;
    $('stats').innerHTML =
      '<div class="stat"><b>' + D.board_size + '</b><span>Protocols ranked</span></div>' +
      '<div class="stat"><b>' + D.watchlist_size + '</b><span>On the watchlist</span></div>' +
      '<div class="stat"><b>' + D.early_size + '</b><span>Found early</span></div>' +
      '<div class="stat"><b>' + D.live_size + '</b><span>Already trading</span></div>' +
      '<div class="stat"><b>' + usd(D.rows[0].implied_value_usd) + '</b><span>Top implied value</span></div>';
    var tabs = document.querySelectorAll('#tabs button');
    tabs.forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === state.tab); });
    $('filters').style.display = state.tab === 'live' ? 'none' : 'flex';
    $('modelbox').style.display = state.tab === 'live' ? 'none' : 'block';
    if (state.tab === 'live') { $('detail').hidden = true; $('board').hidden = false; renderLive(); }
    else if (state.slug) { renderDetail(); }
    else { $('detail').hidden = true; $('board').hidden = false; renderBoard(); }
    writeHash();
  }

  function fillSelects() {
    var cats = [], chs = [];
    D.rows.forEach(function (r) {
      if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category);
      r.chains.forEach(function (c) { if (chs.indexOf(c) < 0) chs.push(c); });
    });
    cats.sort(); chs.sort();
    $('cat').innerHTML = '<option value="">All categories</option>' + cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
    $('chain').innerHTML = '<option value="">All chains</option>' + chs.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  }

  function bind() {
    document.querySelectorAll('#tabs button').forEach(function (b) {
      b.addEventListener('click', function () { state.tab = b.getAttribute('data-tab'); state.slug = null; render(); });
    });
    $('q').addEventListener('input', function () { state.q = $('q').value; state.slug = null; render(); });
    $('cat').addEventListener('change', function () { state.cat = $('cat').value; state.slug = null; render(); });
    $('chain').addEventListener('change', function () { state.chain = $('chain').value; state.slug = null; render(); });
    $('scope').addEventListener('change', function () { state.scope = $('scope').value; state.slug = null; render(); });
    $('sort').addEventListener('change', function () { state.sort = $('sort').value; state.slug = null; render(); });
    $('board').addEventListener('click', function (e) {
      var th = e.target.closest('th[data-sort]');
      if (th) {
        var s = th.getAttribute('data-sort');
        if (state.sort === s && s !== 'value') state.dir = -state.dir; else { state.sort = s; state.dir = s === 'name' ? 1 : -1; }
        $('sort').value = state.sort;
        render(); return;
      }
      var tr = e.target.closest('tr[data-slug]');
      if (tr && state.tab === 'pre') { state.slug = tr.getAttribute('data-slug'); render(); }
    });
    window.addEventListener('hashchange', function () { readHash(); syncInputs(); render(); });
  }

  function syncInputs() {
    $('q').value = state.q; $('cat').value = state.cat; $('chain').value = state.chain;
    $('scope').value = state.scope; $('sort').value = state.sort;
  }

  readHash();
  fillSelects();
  syncInputs();
  renderModel();
  bind();
  render();
})();
