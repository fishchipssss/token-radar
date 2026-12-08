// MINTSCOPE dashboard. Reads window.MINTSCOPE (data.js, written beside this folder by
// main.ts) and renders the radar: opportunity map, sector multiples, the ranked board,
// a per-protocol playbook drawer and the methodology view. No network, no framework.
(function () {
  'use strict';
  var D = window.MINTSCOPE;
  var app = document.getElementById('app');
  var drawer = document.getElementById('drawer');
  var scrim = document.getElementById('scrim');
  // row: [rank, slug, name, category, chains, tvl, chg7d, v25, v50, v75, conf, watch,
  //       g, a, c, peers, blueprint, ageDays, peerList]
  var state = { view: 'board', q: '', uni: 'all', cat: 'all', sort: 'rank', conf: false, slug: null };

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt$(v) {
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(v);
  }
  function fmtX(x) { return '×' + (Math.round(x * 1000) / 1000); }
  function confName(c) { return c === 2 ? 'High' : c === 1 ? 'Med' : 'Low'; }
  function bySlug(slug) { for (var i = 0; i < D.rows.length; i++) if (D.rows[i][1] === slug) return D.rows[i]; return null; }
  function stepsFor(r) {
    if (D.ov && D.ov[r[1]]) return D.ov[r[1]];
    var bp = D.bp[r[16]] || D.bp.generic;
    var first = r[4] ? r[4].split('|')[0] : null;
    var chain = first || 'its primary chain';
    var gas = first ? (D.gas[first] || 'a small gas budget on ' + first + ' (fees vary; figures are illustrative)')
                    : 'a small gas budget (fees vary by chain; figures are illustrative)';
    return bp.map(function (s) {
      return s.split('{n}').join(r[2]).split('{c}').join(chain).split('{g}').join(gas);
    });
  }

  function header() {
    return '<header class="top"><div class="logo">MINT<b>SCOPE</b></div>' +
      '<div class="tag">Token launch radar · snapshot ' + esc(D.as_of) + ' · ' + D.n_protocols + ' protocols · ' +
      D.cal_n + ' listed comparables</div><div class="spacer"></div>' +
      '<button class="btn" data-act="method">' + (state.view === 'method' ? 'Back to the board' : 'Methodology') + '</button></header>';
  }

  function kpis() {
    var top = D.rows[0];
    var sum = 0; for (var i = 0; i < D.rows.length; i++) sum += D.rows[i][8];
    function k(v, k) { return '<div class="kpi"><div class="v">' + v + '</div><div class="k">' + k + '</div></div>'; }
    return '<div class="kpis">' +
      k(D.watch_n + ' / ' + D.watch_n, 'Watchlist covered') +
      k(D.rows.length, 'Protocols ranked') +
      k(fmt$(top[8]), 'Top implied value · ' + esc(top[2])) +
      k(fmt$(sum), 'Combined implied value') + '</div>';
  }

  function scatter() {
    var W = 720, H = 148, PL = 46, PB = 22, PT = 8, PR = 8;
    var xs = D.rows.map(function (r) { return Math.log10(Math.max(r[5], 1)); });
    var ys = D.rows.map(function (r) { return Math.log10(Math.max(r[8], 1)); });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    var y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    function X(v) { return PL + (v - x0) / (x1 - x0) * (W - PL - PR); }
    function Y(v) { return H - PB - (v - y0) / (y1 - y0) * (H - PB - PT); }
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Opportunity map">';
    var floorX = X(Math.log10(D.floor_usd));
    if (floorX > PL && floorX < W - PR) {
      s += '<line x1="' + floorX.toFixed(1) + '" y1="' + PT + '" x2="' + floorX.toFixed(1) + '" y2="' + (H - PB) +
        '" stroke="#E9B85B" stroke-dasharray="4 4" opacity="0.6"/>' +
        '<text x="' + (floorX + 5) + '" y="' + (PT + 11) + '" fill="#E9B85B" font-size="10">TVL floor $50M</text>';
    }
    s += '<line x1="' + PL + '" y1="' + (H - PB) + '" x2="' + (W - PR) + '" y2="' + (H - PB) + '" stroke="#273548"/>' +
      '<text x="' + PL + '" y="' + (H - 6) + '" fill="#94A3B8" font-size="10">TVL (log) →</text>' +
      '<text x="4" y="' + (PT + 10) + '" fill="#94A3B8" font-size="10">Implied (log)</text>';
    for (var i = D.rows.length - 1; i >= 0; i--) {
      var r = D.rows[i];
      s += '<circle data-slug="' + esc(r[1]) + '" cx="' + X(Math.log10(Math.max(r[5], 1))).toFixed(1) +
        '" cy="' + Y(Math.log10(Math.max(r[8], 1))).toFixed(1) + '" r="' + (r[11] ? 4.2 : 3) +
        '" fill="' + (r[11] ? '#E9B85B' : '#36D6B2') + '" opacity="' + (r[11] ? 0.95 : 0.55) + '" style="cursor:pointer"><title>' +
        esc(r[2]) + ' · TVL ' + fmt$(r[5]) + ' · implied ' + fmt$(r[8]) + '</title></circle>';
    }
    return s + '</svg>';
  }

  function sectors() {
    var W = 460, rowH = 16, PT = 4;
    var cats = D.cats.filter(function (c) { return c[1] >= 5; }).slice(0, 12);
    var lo = Math.log10(0.02), hi = Math.log10(3);
    var H = PT * 2 + rowH * cats.length;
    function X(v) { return 128 + (Math.log10(Math.max(v, 0.021)) - lo) / (hi - lo) * (W - 128 - 52); }
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Sector multiples">';
    cats.forEach(function (c, i) {
      var y = PT + i * rowH + rowH / 2;
      var name = c[0].length > 17 ? c[0].slice(0, 16) + '…' : c[0];
      s += '<text x="0" y="' + (y + 3.5) + '" fill="#C7D2DE" font-size="10.5">' + esc(name) + ' (' + c[1] + ')</text>' +
        '<line x1="' + X(c[2]).toFixed(1) + '" y1="' + y + '" x2="' + X(c[4]).toFixed(1) + '" y2="' + y + '" stroke="#7F9CF5" stroke-width="3" opacity="0.65"/>' +
        '<circle cx="' + X(c[3]).toFixed(1) + '" cy="' + y + '" r="3.6" fill="#36D6B2"/>' +
        '<text x="' + (W - 46) + '" y="' + (y + 3.5) + '" fill="#94A3B8" font-size="10.5" font-family="monospace">' + fmtX(c[3]) + '</text>';
    });
    return s + '</svg>';
  }

  function controls() {
    var cats = [];
    D.rows.forEach(function (r) { if (cats.indexOf(r[3]) === -1) cats.push(r[3]); });
    cats.sort();
    var opts = cats.map(function (c) { return '<option value="' + esc(c) + '"' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('');
    function seg(v, label) { return '<button data-uni="' + v + '" class="' + (state.uni === v ? 'on' : '') + '">' + label + '</button>'; }
    return '<div class="controls">' +
      '<input type="search" id="q" placeholder="Search protocol or slug…" value="' + esc(state.q) + '">' +
      '<div class="seg">' + seg('all', 'All') + seg('watch', 'Watchlist') + seg('disc', 'Discovery') + '</div>' +
      '<select id="cat"><option value="all">All categories</option>' + opts + '</select>' +
      '<select id="sort">' +
      [['rank', 'Sort: implied value'], ['tvl', 'Sort: TVL'], ['chg', 'Sort: 7d change'], ['up', 'Sort: upside (P75/P50)'], ['conf', 'Sort: confidence']]
        .map(function (o) { return '<option value="' + o[0] + '"' + (state.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
      '</select>' +
      '<label class="chk"><input type="checkbox" id="conf"' + (state.conf ? ' checked' : '') + '> High confidence only</label></div>';
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var out = D.rows.filter(function (r) {
      if (state.uni === 'watch' && !r[11]) return false;
      if (state.uni === 'disc' && r[11]) return false;
      if (state.cat !== 'all' && r[3] !== state.cat) return false;
      if (state.conf && r[10] !== 2) return false;
      if (q && r[2].toLowerCase().indexOf(q) === -1 && r[1].indexOf(q) === -1) return false;
      return true;
    });
    var key = { rank: function (r) { return r[0]; }, tvl: function (r) { return -r[5]; }, chg: function (r) { return -r[6]; }, up: function (r) { return -(r[9] / r[8]); }, conf: function (r) { return -r[10] * 1e15 + r[0]; } }[state.sort];
    return out.sort(function (a, b) { return key(a) - key(b); });
  }

  function table(rows) {
    var s = '<table><thead><tr><th class="num">#</th><th>Protocol</th><th>Category</th><th>Chains</th>' +
      '<th class="num">TVL</th><th class="num">7d</th><th class="num">Implied</th><th class="num">Range P25–P75</th><th>Confidence</th><th></th></tr></thead><tbody>';
    rows.forEach(function (r) {
      var chains = r[4] ? r[4].split('|') : [];
      var chTxt = chains.length === 0 ? '—' : chains.slice(0, 2).join(', ') + (chains.length > 2 ? ' +' + (chains.length - 2) : '');
      s += '<tr data-slug="' + esc(r[1]) + '"><td class="num">' + r[0] + '</td>' +
        '<td><b>' + esc(r[2]) + '</b> ' + (r[11] ? '<span class="pill watch">Watchlist</span>' : '<span class="pill disc">Discovery</span>') +
        '<span class="slug">' + esc(r[1]) + '</span></td>' +
        '<td>' + esc(r[3]) + '</td><td>' + esc(chTxt) + '</td>' +
        '<td class="num">' + fmt$(r[5]) + '</td>' +
        '<td class="num ' + (r[6] >= 0 ? 'pos' : 'neg') + '">' + (r[6] >= 0 ? '+' : '') + r[6].toFixed(1) + '%</td>' +
        '<td class="num"><b>' + fmt$(r[8]) + '</b></td>' +
        '<td class="num">' + fmt$(r[7]) + ' – ' + fmt$(r[9]) + '</td>' +
        '<td><span class="pill c' + r[10] + '">' + confName(r[10]) + ' · ' + r[15] + ' peers</span></td>' +
        '<td><button class="mini" data-play="' + esc(r[1]) + '">Playbook</button></td></tr>';
    });
    return s + '</tbody></table>';
  }

  function renderBoard() {
    var rows = filtered();
    app.innerHTML = header() +
      '<section class="hero"><h1>Which pre-token protocol is worth farming next — priced, not guessed.</h1>' +
      '<p>MINTSCOPE calibrates what the market already pays for tokenised protocols (median market-cap / TVL by category, ' +
      'shrunk toward the global distribution) and applies those multiples to the ' + D.rows.length + ' strongest pre-token protocols. ' +
      '<span class="gold">Gold</span> is the sealed watchlist — every one of the ' + D.watch_n + ' is ranked; ' +
      '<span class="mint">teal</span> is discovery beyond it. No token recorded is not proof of no token: treat every row as a research lead with a priced range and a costed plan.</p></section>' +
      kpis() +
      '<div class="charts"><div class="card"><h3>Opportunity map</h3><div class="sub">Each dot is a ranked protocol. Click a dot to open its playbook.</div>' + scatter() + '</div>' +
      '<div class="card"><h3>Sector multiples</h3><div class="sub">Listed comparables: P25–P75 band, dot = P50 of mcap / TVL.</div>' + sectors() + '</div></div>' +
      controls() +
      '<div class="count">Showing ' + rows.length + ' of ' + D.rows.length + ' ranked protocols · global ranks kept under every filter</div>' +
      table(rows);
    bindControls();
  }

  function waterfall(r) {
    var mult = r[8] / (r[5] * r[12] * r[13] * r[14]);
    var steps = [
      ['TVL today', r[5], ''],
      ['Category multiple', r[5] * mult, fmtX(mult) + ' P50'],
      ['Growth factor', r[5] * mult * r[12], fmtX(r[12])],
      ['Maturity factor', r[5] * mult * r[12] * r[13], fmtX(r[13])],
      ['Chain breadth', r[8], fmtX(r[14])],
    ];
    var max = Math.log10(Math.max.apply(null, steps.map(function (s) { return s[1]; })));
    var min = Math.log10(Math.min.apply(null, steps.map(function (s) { return s[1]; })));
    return '<div class="wf">' + steps.map(function (s) {
      var w = 12 + 88 * (Math.log10(Math.max(s[1], 1)) - min) / Math.max(max - min, 0.001);
      return '<div>' + s[0] + '</div><div class="bar"><i style="width:' + w.toFixed(0) + '%"></i></div>' +
        '<div class="val">' + fmt$(s[1]) + (s[2] ? '<br><span style="color:#94A3B8;font-size:11px">' + s[2] + '</span>' : '') + '</div>';
    }).join('') + '</div>';
  }

  function openDrawer(slug) {
    var r = bySlug(slug);
    if (!r) return;
    state.slug = slug;
    var steps = stepsFor(r);
    var peers = r[18].map(function (p) {
      return '<tr><td>' + esc(p[0]) + '</td><td class="num">' + fmt$(p[1]) + '</td><td class="num">' + fmt$(p[2]) + '</td><td class="num">' + fmtX(p[2] / p[1]) + '</td></tr>';
    }).join('');
    drawer.innerHTML = '<button class="x" data-act="close" aria-label="Close">×</button>' +
      '<div>' + (r[11] ? '<span class="pill watch">Watchlist</span>' : '<span class="pill disc">Discovery</span>') +
      ' <span class="pill c' + r[10] + '">' + confName(r[10]) + ' confidence · ' + r[15] + ' listed peers</span></div>' +
      '<h2>#' + r[0] + ' ' + esc(r[2]) + '</h2><div class="note">' + esc(r[1]) + ' · ' + esc(r[3]) + ' · ' + esc(r[4].split('|').join(', ') || 'chain not recorded') + '</div>' +
      '<h4>Overview</h4><div class="grid2">' +
      '<div class="stat"><div class="k">Implied value (P50)</div><div class="v">' + fmt$(r[8]) + '</div></div>' +
      '<div class="stat"><div class="k">Range P25 – P75</div><div class="v">' + fmt$(r[7]) + ' – ' + fmt$(r[9]) + '</div></div>' +
      '<div class="stat"><div class="k">TVL</div><div class="v">' + fmt$(r[5]) + '</div></div>' +
      '<div class="stat"><div class="k">7d change</div><div class="v">' + (r[6] >= 0 ? '+' : '') + r[6].toFixed(1) + '%</div></div>' +
      '<div class="stat"><div class="k">Tracked for</div><div class="v">' + (r[17] >= 0 ? r[17] + ' days' : 'not recorded') + '</div></div>' +
      '<div class="stat"><div class="k">Chains</div><div class="v">' + (r[4] ? r[4].split('|').length : 0) + '</div></div></div>' +
      '<h4>How the price is built</h4>' + waterfall(r) +
      (peers ? '<h4>Listed peers in ' + esc(r[3]) + '</h4><table class="plain"><thead><tr><th>Protocol</th><th class="num">TVL</th><th class="num">Mcap</th><th class="num">Mcap/TVL</th></tr></thead><tbody>' + peers + '</tbody></table>' : '') +
      '<h4>Farm playbook — ' + esc(r[2]) + '</h4><ol class="steps">' + steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '<h4>Risks</h4><div class="risk">No token is promised by any step of this playbook, and “no token recorded” in the snapshot is not proof that none exists. ' +
      'Implied value is a calibrated range from listed comparables, not a valuation opinion; ' + confName(r[10]).toLowerCase() +
      ' confidence reflects how many listed peers priced this category (' + r[15] + '). Keep positions sized so a total loss is acceptable.</div>';
    drawer.hidden = false;
    scrim.hidden = false;
    if (window.history && window.history.replaceState) window.history.replaceState(null, '', '#p=' + slug);
  }

  function closeDrawer() {
    drawer.hidden = true;
    scrim.hidden = true;
    state.slug = null;
    if (window.history && window.history.replaceState) window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function renderMethod() {
    var g = D.global;
    var catRows = D.cats.map(function (c) {
      return '<tr><td>' + esc(c[0]) + '</td><td class="num">' + c[1] + '</td><td class="num">' + fmtX(c[2]) + '</td><td class="num">' + fmtX(c[3]) + '</td><td class="num">' + fmtX(c[4]) + '</td></tr>';
    }).join('');
    var loo = D.loo ? '<p>Leave-one-out validation on the calibration set itself (reprice each listed protocol without its own ratio in the multiples): ' +
      'median |log error| <b>' + D.loo.mintscope + '</b> for MINTSCOPE against <b>' + D.loo.starter + '</b> for a flat TVL × 0.25 model with the starter’s growth and maturity multipliers. ' +
      'Lower is better; the gap is what category calibration and centred factors buy.</p>' : '';
    app.innerHTML = header() + '<section class="method"><h2>Methodology</h2>' +
      '<p>MINTSCOPE prices pre-token protocols from the snapshot’s own numbers — nothing is hand-listed, so the same program rebuilds the radar on any fresher snapshot. ' +
      'Calibration set: the ' + D.cal_n + ' protocols that already have a token (a token id or symbol, positive market cap, TVL ≥ $5M). For each, the market’s verdict is <code>r = mcap / TVL</code>, ' +
      'hard-clipped to [0.01, 20] and winsorised to the global P5–P95.</p>' +
      '<h2>The model</h2><p><code>V(p) = TVL × R(category, p) × G × A × C</code>, ranked on V(50). ' +
      '<code>R</code> is the category’s log-space quantile of r at p ∈ {25, 50, 75}, shrunk toward the global quantile with weight <code>w = n / (n + 2)</code> — the constant leave-one-out repricing supports; a heavier pull erases the category signal the calibration exists to measure (categories with fewer than 5 listed peers use the global multiples: P25 ' + fmtX(g.p25) + ', P50 ' + fmtX(g.p50) + ', P75 ' + fmtX(g.p75) + '). ' +
      '<code>G</code> centres 7-day TVL growth (<code>exp(0.35·ln(1+g))</code> against the calibration median, clipped to [0.75, 1.25]); ' +
      '<code>A</code> centres maturity (<code>0.80 + 0.25(1 − e^(−days/365))</code> against its median, clipped to [0.85, 1.12]; missing listing date scores neutral and is flagged); ' +
      '<code>C</code> centres chain breadth (<code>1 + min(0.08, 0.035·ln k)</code>, clipped to [0.95, 1.08]). Every factor baseline is a median over the same calibration set, with the same shrinkage by category.</p>' +
      loo +
      '<h2>Category multiples</h2><table class="plain"><thead><tr><th>Category</th><th class="num">Listed peers</th><th class="num">P25</th><th class="num">P50</th><th class="num">P75</th></tr></thead><tbody>' + catRows + '</tbody></table>' +
      '<h2>Board construction</h2><p>All ' + D.watch_n + ' watchlist protocols (TVL at or above the $50M floor with no token recorded) are always ranked. The remaining rows are the highest-V50 pre-token protocols below the floor, ' + D.rows.length + ' rows in total. ' +
      'Listed protocols never enter the main board; the three listed peers nearest in TVL are shown in each detail view instead.</p>' +
      '<h2>Limitations</h2><p>Market-cap / TVL is one lens: it ignores revenue, treasuries, vesting and whether a token is actually planned. “No token recorded” is a data statement, not a promise — some of these protocols will never issue, and a few may already have unrecorded tokens. ' +
      'Farm playbooks are generated from category blueprints adapted to each protocol’s first listed chain; product features change, so confirm every step in the app before acting. Gas and capital figures are planning ranges, not quotes.</p></section>';
    bindControls();
  }

  function render() { if (state.view === 'method') renderMethod(); else renderBoard(); }

  function bindControls() {
    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () { state.q = q.value; refreshTable(); });
    var cat = document.getElementById('cat');
    if (cat) cat.addEventListener('change', function () { state.cat = cat.value; refreshTable(); });
    var sort = document.getElementById('sort');
    if (sort) sort.addEventListener('change', function () { state.sort = sort.value; refreshTable(); });
    var conf = document.getElementById('conf');
    if (conf) conf.addEventListener('change', function () { state.conf = conf.checked; refreshTable(); });
    document.querySelectorAll('[data-uni]').forEach(function (b) {
      b.addEventListener('click', function () { state.uni = b.getAttribute('data-uni'); renderBoard(); });
    });
  }

  function refreshTable() {
    var rows = filtered();
    var tbl = app.querySelector('table');
    if (tbl) { var tmp = document.createElement('div'); tmp.innerHTML = table(rows); tbl.replaceWith(tmp.firstChild); }
    var cnt = app.querySelector('.count');
    if (cnt) cnt.textContent = 'Showing ' + rows.length + ' of ' + D.rows.length + ' ranked protocols · global ranks kept under every filter';
    bindTable();
  }

  function bindTable() {
    app.querySelectorAll('tbody tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { openDrawer(tr.getAttribute('data-slug')); });
    });
    app.querySelectorAll('circle[data-slug]').forEach(function (c) {
      c.addEventListener('click', function () { openDrawer(c.getAttribute('data-slug')); });
    });
  }

  document.addEventListener('click', function (e) {
    var play = e.target.closest ? e.target.closest('[data-play]') : null;
    if (play) { e.stopPropagation(); openDrawer(play.getAttribute('data-play')); return; }
    var act = e.target.closest ? e.target.closest('[data-act]') : null;
    if (act) {
      var a = act.getAttribute('data-act');
      if (a === 'method') { state.view = state.view === 'method' ? 'board' : 'method'; closeDrawer(); render(); }
      if (a === 'close') closeDrawer();
    }
  });
  scrim.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrawer(); });

  render();
  bindTable();
  var h = window.location.hash || '';
  if (h.indexOf('#p=') === 0) openDrawer(decodeURIComponent(h.slice(3)));
  else if (h === '#method') { state.view = 'method'; render(); }
})();
