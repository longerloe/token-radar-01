// Token Radar dashboard (radar-2). Reads window.RADAR from data.js beside this folder.
// No network, no libraries: every byte shown comes from data.js.
// Views are hash-routed: #/ board, #/live live tokens, #/method method, #/protocol/<slug> detail.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('view');
  if (!DATA || !DATA.rows) {
    app.textContent = 'No data found. data.js must sit next to the dashboard folder and set window.RADAR.';
    app.setAttribute('aria-busy', 'false');
    return;
  }

  var state = { q: '', category: 'all', chain: 'all', watchOnly: false, sort: 'implied', dir: -1 };

  /* ---------- formatting ---------- */
  var usdFull = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return usdFull.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtNum(n, d) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return n.toFixed(d === undefined ? 3 : d);
  }
  function esc(s) { return String(s); } // textContent is used everywhere; no HTML injection path.

  /* ---------- the model, named so the method panel can point at it ----------
     scoreProtocol(row) recomputes implied value from the snapshot fields plus the
     calibration table carried in data.js — the same arithmetic main.ts ran.
     Multiple comes from the category table when the category has >= 5 comparable
     issued protocols, otherwise the global median. */
  function scoreProtocol(row) {
    var cal = DATA.calibration || {};
    var cm = (cal.category_multiples && row.category && cal.category_multiples[row.category]) || null;
    var multiple = cm ? cm.multiple : cal.global_median;
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : Math.min(50, Math.max(-50, row.change_7d));
    var growth = Math.sqrt(1 + g / 100);
    var age = row.age_days === null || row.age_days === undefined ? cal.median_age_days : row.age_days;
    var maturity = 0.60 + 0.40 * Math.log(1 + Math.min(age, 1825)) / Math.log(1826);
    var n = row.chains && row.chains.length ? row.chains.length : 1;
    var breadth = 1 + 0.02 * Math.min(Math.max(n - 1, 0), 4);
    return {
      implied: Math.max(1, Math.round(row.tvl_usd * multiple * growth * maturity * breadth)),
      multiple: multiple, multipleSource: cm ? cm.source : 'global', comparableN: cm ? cm.comparable_n : 0,
      growthUsed: g, growth: growth, ageUsed: age, maturity: maturity, chains: n, breadth: breadth
    };
  }

  /* ---------- DOM helper ---------- */
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c !== null && c !== undefined) node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
      else if (typeof child === 'string' || typeof child === 'number') node.appendChild(document.createTextNode(String(child)));
      else node.appendChild(child);
    }
    return node;
  }

  /* ---------- routing ---------- */
  function route() {
    var h = window.location.hash || '#/';
    if (h.indexOf('#/protocol/') === 0) return { view: 'detail', slug: decodeURIComponent(h.slice(11)) };
    if (h === '#/live') return { view: 'live' };
    if (h === '#/method') return { view: 'method' };
    return { view: 'board' };
  }
  function go(hash) { window.location.hash = hash; }

  /* ---------- filtering + sorting ---------- */
  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watchOnly && !r.is_watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).some(function (c) { return c === state.chain; })) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) >= 0;
    });
  }
  function sortVal(r, key) {
    if (key === 'rank') return r.rank;
    if (key === 'tvl') return r.tvl_usd;
    if (key === 'growth') return r.change_7d;
    if (key === 'age') return r.age_days;
    return r.implied_value_usd;
  }
  function sortedRows(list) {
    var key = state.sort, dir = state.dir;
    return list.slice().sort(function (a, b) {
      var av = sortVal(a, key), bv = sortVal(b, key);
      var aNull = av === null || av === undefined;
      var bNull = bv === null || bv === undefined;
      if (aNull && bNull) return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
      if (aNull) return 1; // nulls always last, either direction
      if (bNull) return -1;
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  /* ---------- shared chrome ---------- */
  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }),
        el('span', { class: 'brand-name' }, [el('b', { text: 'TOKEN RADAR' }), ' — pre-token board'])),
      el('div', { class: 'top-meta' },
        el('span', null, ['Snapshot ', el('span', { class: 'num', text: DATA.as_of })]),
        el('span', null, ['Model ', el('span', { class: 'num', text: DATA.model_version })]),
        el('span', null, ['Floor ', el('span', { class: 'num', text: fmtUsd(DATA.floor_usd) })])
      )
    );
  }
  function tabs(active) {
    function tab(view, label) {
      return el('button', {
        type: 'button', 'aria-pressed': active === view ? 'true' : 'false',
        onclick: function () { go(view === 'board' ? '#/' : '#/' + view); }
      }, label);
    }
    return el('nav', { class: 'tabs', 'aria-label': 'Views' },
      tab('board', 'Board'), tab('live', 'Live token'), tab('method', 'Method'));
  }
  function lede() {
    var watchN = DATA.rows.filter(function (r) { return r.is_watchlist; }).length;
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: watchN + ' watchlist protocols, ranked by implied value' }),
        el('p', { text: 'Every protocol on this board has no token on record — no market cap, no listing id, no symbol — and passed the watchlist exclusion rules. Implied value is a model estimate of what the protocol would be worth if it traded like its issued peers. It is not a price, and not a promise that a token ever ships.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: watchN + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Below-floor rows added' }), el('b', { text: String(DATA.board_size - DATA.watchlist_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Top implied value' }), el('b', { text: fmtUsd(DATA.rows[0] ? DATA.rows[0].implied_value_usd : 0) }))
      )
    );
  }

  /* ---------- board view ---------- */
  function controls() {
    var cats = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name or slug', value: state.q, 'aria-label': 'Search by name or slug' });
    search.addEventListener('input', function () { state.q = search.value; render(); });
    var catSel = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      cats.map(function (c) { return el('option', { value: c, text: c + ' (' + DATA.rows.filter(function (r) { return (r.category || 'Other') === c; }).length + ')', selected: c === state.category ? 'selected' : null }); })
    );
    catSel.addEventListener('change', function () { state.category = catSel.value; render(); });
    var chainSel = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; render(); });
    var watch = el('label', { class: 'check' },
      el('input', { type: 'checkbox', checked: state.watchOnly ? 'checked' : null, 'aria-label': 'Watchlist only' }), 'Watchlist only');
    watch.querySelector('input').addEventListener('change', function (e) { state.watchOnly = e.target.checked; render(); });
    var n = filteredRows().length;
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSel),
      el('div', { class: 'field' }, el('span', { text: 'Scope' }), watch),
      el('span', { class: 'count', text: n + ' of ' + DATA.rows.length + ' rows shown' })
    );
  }

  function sortHeader(key, label) {
    var active = state.sort === key;
    return el('th', { scope: 'col' },
      el('button', { type: 'button', 'aria-label': 'Sort by ' + label, onclick: function () {
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = key === 'rank' ? 1 : -1; }
        render();
      } }, label, active ? el('span', { class: 'arrow', 'aria-hidden': 'true', text: state.dir < 0 ? ' ↓' : ' ↑' }) : null)
    );
  }

  function boardTable() {
    var list = sortedRows(filteredRows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category, chain, or scope.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watchOnly = false; render(); } })
      ));
    }
    var maxLog = Math.log10(Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) || 1);
    var tbody = el('tbody');
    list.forEach(function (r) {
      var w = Math.max(4, Math.round((Math.log10(r.implied_value_usd) / maxLog) * 100));
      var tr = el('tr', {
        'data-selected': 'false', tabindex: '0',
        onclick: function () { go('#/protocol/' + encodeURIComponent(r.slug)); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go('#/protocol/' + encodeURIComponent(r.slug)); } }
      },
        el('td', { class: 'rank num' }, el('b', { text: '#' + r.rank })),
        el('td', null, el('div', { class: 'name' },
          el('span', null, [el('b', { text: r.name }),
            r.is_watchlist ? el('span', { class: 'pill watch', text: 'WATCHLIST' }) : null]),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + ((r.chains || []).slice(0, 2).join(', ') || 'no chain listed') + ((r.chains || []).length > 2 ? ' +' + ((r.chains || []).length - 2) : '') })
        )),
        el('td', { class: 'num', text: (r.category || 'Other') }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + w + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        ))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'Pre-token protocols, strongest implied value first. Select a row for its score breakdown and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            el('th', { scope: 'col', text: 'Protocol' }),
            el('th', { scope: 'col', text: 'Category' }),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value')
          )),
          tbody
        )
      )
    );
  }

  /* ---------- live view ---------- */
  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r, i) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'rank num' }, el('b', { text: '#' + (i + 1) })),
        el('td', null, el('div', { class: 'name' },
          el('span', null, [el('b', { text: r.name }), el('span', { class: 'pill live', text: 'LIVE' })]),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + ((r.chains || []).slice(0, 2).join(', ') || 'no chain listed') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: fmtNum(r.mcap_tvl_ratio, 4) })
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'Already trading: market cap is a fact, not a model. These ' + DATA.live.length + ' protocols are set aside from the pre-token ranking and carry no implied value.' }),
          el('thead', null, el('tr', null,
            el('th', { scope: 'col', text: 'Rank by mcap' }),
            el('th', { scope: 'col', text: 'Protocol' }),
            el('th', { scope: 'col', text: 'TVL' }),
            el('th', { scope: 'col', text: '7d' }),
            el('th', { scope: 'col', text: 'Market cap' }),
            el('th', { scope: 'col', text: 'Mcap / TVL' })
          )),
          tbody
        )
      )
    );
  }

  /* ---------- method panel ---------- */
  function factorCard(title, range, body) {
    return el('div', { class: 'factor' }, el('b', { text: title }), el('span', { class: 'range', text: range }), el('p', { text: body }));
  }
  function calibrationTable() {
    var cal = DATA.calibration || {};
    var entries = Object.keys(cal.category_multiples || {}).map(function (c) {
      var v = cal.category_multiples[c];
      return { category: c, multiple: v.multiple, n: v.comparable_n, source: v.source };
    }).sort(function (a, b) { return b.multiple - a.multiple; });
    var tbody = el('tbody');
    entries.forEach(function (e) {
      tbody.appendChild(el('tr', null,
        el('td', { text: e.category }),
        el('td', { class: 'num', text: fmtNum(e.multiple, 3) }),
        el('td', { class: 'num', text: String(e.n) }),
        el('td', { text: e.source === 'category' ? 'Category median, shrunk toward global' : 'Global median (too few comparables)' })
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'Category multiples, recomputed from the snapshot at build time. Global median ' + fmtNum(cal.global_median, 3) + ' · median listed age ' + (cal.median_age_days || 'n/a') + ' days.' }),
          el('thead', null, el('tr', null,
            el('th', { scope: 'col', text: 'Category' }),
            el('th', { scope: 'col', text: 'Multiple' }),
            el('th', { scope: 'col', text: 'Comparables' }),
            el('th', { scope: 'col', text: 'Source' })
          )),
          tbody
        )
      )
    );
  }
  function workedExample(slug, title, note) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return null;
    var s = row.score_breakdown;
    return el('div', { class: 'example' },
      el('b', { text: title + ' — ' + row.name + ' (rank #' + row.rank + ')' }),
      el('div', { class: 'eq' },
        el('span', null, [fmtUsd(row.tvl_usd) + ' TVL × ', el('b', { text: fmtNum(s.multiple, 3) }), ' multiple × ',
          el('b', { text: fmtNum(s.growth_multiplier, 3) }), ' growth × ',
          el('b', { text: fmtNum(s.maturity_multiplier, 3) }), ' maturity × ',
          el('b', { text: fmtNum(s.breadth_multiplier, 3) }), ' breadth = ',
          el('b', { text: usdFull.format(row.implied_value_usd) })]),
        el('br'),
        el('span', { text: note })
      )
    );
  }
  function methodPanel() {
    var cal = DATA.calibration || {};
    return el('section', { class: 'panel method', id: 'method' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'One function scores every row: scoreProtocol(protocol, calibration). No protocol name is special-cased, no row is hand-picked, and every input comes from the snapshot itself.' }),
      el('div', { class: 'formula' },
        el('span', { class: 'fn', text: 'scoreProtocol(p) = ' }),
        'round( TVL × multiple(category)\n  × (1 + clamp(change_7d, −50, +50) / 100) ^ 0.5\n  × (0.60 + 0.40 × ln(1 + min(age, 1825)) / ln(1826))\n  × (1 + 0.02 × min(max(chains − 1, 0), 4)) )'
      ),
      el('div', { class: 'factor-grid' },
        factorCard('1 · Category multiple', '0.10 – 0.55', 'Median market-cap / TVL of issued protocols in the same category, shrunk toward the global median ' + fmtNum(cal.global_median, 3) + ' with weight n / (n + 5). A category needs at least 5 comparables to use its own median; otherwise it takes the global value.'),
        factorCard('2 · Growth (7d)', '0.707 – 1.225', 'One week of growth, clamped to ±50% and square-root damped. A week is noise, not a trend: +50% is worth +22.5%, −50% costs −29.3%. Missing growth counts as 0% and is flagged, never silently treated as a real zero.'),
        factorCard('3 · Maturity (age)', '0.60 – 1.00', 'Log curve on days since first listing, capped at 5 years. Surviving the first 3 months matters most (0.60 → 0.84); after 3 years extra age barely adds. Unknown listing dates use the board median age (' + (cal.median_age_days || 'n/a') + ' days) and are flagged as estimated.'),
        factorCard('4 · Breadth (chains)', '1.00 – 1.08', '+2% per extra chain beyond the first, capped at 4 extra chains. A tie-breaker, never the ranking driver — one protocol lists 45 chains, and chain counts are partly a labelling choice.')
      ),
      el('h3', { text: 'Category multiples used by this snapshot' }),
      calibrationTable(),
      el('h3', { text: 'Worked examples (computed live from this board)' }),
      workedExample('steakhouse-financial', 'Largest row', 'Risk Curators has only 1 comparable, so it takes the global multiple — deliberately, not by omission.'),
      workedExample('shift-defi', 'Growth outlier', 'Seven-day growth of +4448.47% is clamped to +50% first, then square-rooted to 1.225. A data jump is not 45× the value.'),
      workedExample('nonce-capital', 'Young, large TVL', 'Only 45 days old, so maturity is 0.804 — a 20% discount, not the 38% a linear age curve would charge. TVL is real money; youth is discounted with restraint.'),
      el('h3', { text: 'Who gets on the board' }),
      el('p', { class: 'sub', text: 'All 40 watchlist protocols, plus every sub-floor protocol with no token on record (market cap, listing id and symbol all empty) that is not a bridge, liquid-staking / restaking product, CEX, wrapped / staked product, exchange-branded product, or versioned pool. Above-floor non-watchlist protocols are left out: the house already screened them with information the snapshot does not carry.' }),
      el('h3', { text: 'Honest limits — read before acting on any number here' }),
      el('ul', { class: 'honest' },
        el('li', { text: 'Implied value is this model\u2019s benchmark estimate, not a price prediction and not a promise that a token ever ships. A protocol may never issue one.' }),
        el('li', { text: 'The numerator is circulating market cap, not fully diluted value. The snapshot carries no supply figures, so no FDV version of this number exists.' }),
        el('li', { text: 'listed_at is when DefiLlama started tracking the protocol, not when it launched. Age is a proxy for “tracked time with no token”, not operating history.' }),
        el('li', { text: 'Seven-day growth is one week of noise. The formula gives it square-root weight on purpose; do not read a one-week move as a long-term trend.' }),
        el('li', { text: '“No token on record” is not “no token”. A token DefiLlama did not record may exist; the watchlist definition itself is written this way.' }),
        el('li', { text: 'TVL double-counts, especially in lending and restaking. The category multiple only partly corrects for that.' })
      )
    );
  }

  /* ---------- detail view ---------- */
  function splitStep(step) {
    var costAt = step.indexOf('Cost:');
    var timeAt = step.indexOf('Time:');
    var action = step, cost = '', time = '';
    if (costAt >= 0) {
      action = step.slice(0, costAt).trim();
      if (timeAt > costAt) { cost = step.slice(costAt + 5, timeAt).trim(); time = step.slice(timeAt + 5).trim(); }
      else cost = step.slice(costAt + 5).trim();
    }
    cost = cost.replace(/\.$/, ''); time = time.replace(/\.$/, '');
    return { action: action, cost: cost, time: time };
  }
  function factorRow(title, input, factor, lo, hi, note) {
    var pct = (factor === null || lo === null) ? 0 : Math.max(0, Math.min(100, ((factor - lo) / (hi - lo)) * 100));
    return el('div', { class: 'factor-row' },
      el('div', { class: 'fr-head' }, el('b', { text: title }), el('span', { class: 'num', text: factor === null ? '—' : '× ' + fmtNum(factor, 3) })),
      el('p', { text: input }),
      lo === null ? null : el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(2, pct) + '%' })),
      lo === null ? null : el('div', { class: 'range-note' }, el('span', { text: '× ' + fmtNum(lo, 3) }), el('span', { text: '× ' + fmtNum(hi, 3) })),
      note ? el('p', { text: note }) : null
    );
  }
  function detailView(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) {
      return el('div', { class: 'shell' },
        el('button', { class: 'button back', type: 'button', text: '← Back to board', onclick: function () { go('#/'); } }),
        el('h1', { text: 'Protocol not found' }),
        el('p', { class: 'muted', text: 'No board row has the slug “' + slug + '”. It may be a live-token protocol, which has no detail page.' })
      );
    }
    var s = row.score_breakdown;
    var check = scoreProtocol(row);
    var diff = check.implied - row.implied_value_usd;
    var shell = el('div', { class: 'shell' });
    shell.appendChild(el('button', { class: 'button back', type: 'button', text: '← Back to board', onclick: function () { go('#/'); } }));
    shell.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name' }, [el('b', { text: 'RANK #' + row.rank }) , ' of ' + DATA.board_size + ' · PRE-TOKEN']),
        el('h1', null, [row.name, row.is_watchlist ? el('span', { class: 'pill watch', text: 'WATCHLIST' }) : null]),
        el('p', { class: 'sub', text: row.slug + ' · ' + (row.category || 'Category not listed') + ' · ' + ((row.chains || []).join(', ') || 'no chain listed') })
      ),
      el('div', null,
        el('div', { class: 'sub', text: 'Implied value' }),
        el('div', { class: 'num', text: fmtUsd(row.implied_value_usd), style: 'font-size:26px;color:var(--accent)' }),
        el('div', { class: 'sub num', text: usdFull.format(row.implied_value_usd) })
      )
    ));
    var grid = el('div', { class: 'detail-grid' });
    var left = el('div', { class: 'detail-col' });
    left.appendChild(el('h2', { text: 'Snapshot record' }));
    left.appendChild(el('dl', { class: 'kv' },
      el('div', null, el('dt', { text: 'TVL' }), el('dd', { class: 'num', text: usdFull.format(row.tvl_usd) })),
      el('div', null, el('dt', { text: '7-day change' }), el('dd', { class: 'num ' + (row.change_7d === null ? '' : row.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(row.change_7d) })),
      el('div', null, el('dt', { text: 'First listed' }), el('dd', { text: row.listed_at || 'not recorded' })),
      el('div', null, el('dt', { text: 'Age (listed days)' }), el('dd', { class: 'num', text: row.age_days === null ? 'unknown' : row.age_days + ' days (' + fmtAge(row.age_days) + ')' })),
      el('div', null, el('dt', { text: 'Chains' }), el('dd', { text: (row.chains || []).join(', ') || 'none listed' })),
      el('div', null, el('dt', { text: 'Market cap' }), el('dd', { text: 'none on record' })),
      el('div', null, el('dt', { text: 'Listing id / symbol' }), el('dd', { text: 'none on record' })),
      el('div', null, el('dt', { text: 'Token status' }), el('dd', { text: 'pre-token — no token on record' })),
      el('div', null, el('dt', { text: 'Watchlist' }), el('dd', { text: row.is_watchlist ? 'yes' : 'no' }))
    ));
    left.appendChild(el('h2', { text: 'Score breakdown — scoreProtocol' }));
    var bd = el('div', { class: 'breakdown' });
    bd.appendChild(factorRow('TVL (base)', usdFull.format(s.tvl_usd) + ' locked. Value scales linearly with TVL; no log compression, no cap.', null, null, null, null));
    bd.appendChild(factorRow('Category multiple',
      (row.category || 'Uncategorised') + ' · ' + (s.multiple_source === 'category' ? 'category median from ' + s.comparable_n + ' issued comparables, shrunk toward the global median' : 'global median — only ' + s.comparable_n + ' comparable(s) in this category, below the 5 needed for a category value'),
      s.multiple, 0.10, 0.55, null));
    bd.appendChild(factorRow('Growth multiplier',
      s.growth_unknown ? '7-day change not recorded — treated as 0% (factor 1.000) and flagged here, not hidden.' : '7-day change ' + fmtPct(s.growth_pct_raw) + ' → clamped to ' + fmtPct(s.growth_pct_used) + ', then square-root damped.',
      s.growth_multiplier, 0.707, 1.225, null));
    bd.appendChild(factorRow('Maturity multiplier',
      s.age_estimated ? 'Listing date not recorded — age estimated at the board median, ' + s.age_used_days + ' days, and flagged here.' : 'Listed ' + s.age_days + ' days ago (age used: ' + s.age_used_days + ' days). Log curve, capped at 5 years.',
      s.maturity_multiplier, 0.60, 1.00, null));
    bd.appendChild(factorRow('Breadth multiplier',
      s.chains_count + (s.chains_count === 1 ? ' chain' : ' chains') + ' listed → +2% per extra chain, capped at 4 extra.',
      s.breadth_multiplier, 1.00, 1.08, null));
    left.appendChild(bd);
    left.appendChild(el('div', { class: 'product' },
      el('b', { text: 'Implied value' }),
      el('span', { class: 'num', text: usdFull.format(row.implied_value_usd) })
    ));
    left.appendChild(el('p', { class: 'sub', text: 'Recomputed on this page by scoreProtocol from the snapshot fields and the calibration table: ' + usdFull.format(check.implied) + ' (difference ' + (diff >= 0 ? '+' : '') + usdFull.format(diff) + '). The stored factors are rounded to 6 decimals for display, so a small rounding difference is expected; the board value above is authoritative.' }));
    var right = el('div', { class: 'detail-col' });
    right.appendChild(el('h2', { text: 'Farm plan — 7 steps' }));
    right.appendChild(el('p', { class: 'sub', text: 'Steps are generated from this protocol\u2019s category, main chain, TVL band and age. Each step states its cost and time. Nothing here promises a token or a reward — step 6 says to check the protocol\u2019s own page first.' }));
    var ol = el('ol', { class: 'steps' });
    (row.farm_steps || []).forEach(function (step) {
      var parts = splitStep(step);
      ol.appendChild(el('li', null,
        el('p', { text: parts.action }),
        el('div', { class: 'chips' },
          el('span', { class: 'chip' }, [el('b', { text: 'Cost: ' }), parts.cost || '—']),
          el('span', { class: 'chip' }, [el('b', { text: 'Time: ' }), parts.time || '—'])
        )
      ));
    });
    right.appendChild(ol);
    right.appendChild(el('div', { class: 'note', text: 'Implied value is this model\u2019s benchmark estimate, not a price prediction and not a promise that a token ever ships. Do not farm with money you cannot afford to lose; gas and prices move, and the figures above are the snapshot\u2019s, not live quotes.' }));
    grid.appendChild(left);
    grid.appendChild(right);
    shell.appendChild(grid);
    return shell;
  }

  /* ---------- render ---------- */
  function render() {
    var r = route();
    app.textContent = '';
    if (r.view === 'detail') {
      app.appendChild(detailView(r.slug));
    } else {
      var shell = el('div', { class: 'shell' });
      shell.appendChild(header());
      shell.appendChild(lede());
      shell.appendChild(tabs(r.view));
      if (r.view === 'board') {
        shell.appendChild(controls());
        shell.appendChild(boardTable());
        shell.appendChild(methodPanel());
      } else if (r.view === 'live') {
        shell.appendChild(el('p', { class: 'sub', style: 'padding:16px 0 0', text: 'Live-token protocols, ranked by market cap. They already trade, so there is nothing to imply — and nothing to farm here.' }));
        shell.appendChild(liveTable());
      } else {
        shell.appendChild(methodPanel());
      }
      app.appendChild(shell);
    }
    app.setAttribute('aria-busy', 'false');
  }

  window.addEventListener('hashchange', render);
  render();
})();
