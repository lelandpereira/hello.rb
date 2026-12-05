// Sea Lions dashboard: everything the data decides is drawn here, into elements stored empty.

const DASH = '—';
const fmtBy = {
  text: (v) => String(v),
  int: (v) => String(Math.round(v)),
  pct: (v) => v.toFixed(1),
  dec1: (v) => v.toFixed(1),
  dec2: (v) => v.toFixed(2),
  signed: (v) => (v > 0 ? '+' : '') + v.toFixed(1),
  signed2: (v) => (v > 0 ? '+' : '') + v.toFixed(2),
  signedInt: (v) => (v > 0 ? '+' : '') + String(Math.round(v)),
  sv3: (v) => v.toFixed(3).replace(/^0/, ''),
  date: (v) => d3.utcFormat('%b %-d, %Y')(new Date(`${v}T00:00:00Z`)),
  day: (v) => d3.utcFormat('%a %b %-d')(new Date(`${v}T00:00:00Z`)),
  // A start time as the feed gives it, with its zone from the UTC offset ("2026-12-05T19:00:00-05:00" is 7:00 PM ET).
  local: (v) => {
    const m = String(v).match(/T(\d\d):(\d\d)(?::\d\d)?([+-]\d\d:\d\d)?/);
    if (!m) return String(v);
    const h = Number(m[1]);
    const zone = ({ '-05:00': 'ET', '-04:00': 'ET', '-06:00': 'CT', '-07:00': 'PT', '-08:00': 'PT' })[m[3]] || (m[3] ? `UTC${m[3]}` : '');
    return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}${zone ? ` ${zone}` : ''}`;
  },
};
const KIND = {
  name: 'text', nick: 'text', label: 'text', record: 'text', nextText: 'text', wanted: 'text', team: 'text', opp: 'text', oppName: 'text', ha: 'text',
  result: 'text', score: 'text', toiGP: 'text', toiText: 'text', pos: 'text', prevTeams: 'text', lastLabel: 'text', names: 'text', unit: 'text',
  split: 'text', shooter: 'text', type: 'text', strength: 'text', time: 'text',
  through: 'date', date: 'day', start: 'local',
  gp: 'int', points: 'int', rank: 'int', nTeams: 'int', ppG: 'int', ppO: 'int', pkGA: 'int', pkO: 'int', gf: 'int', ga: 'int', lastN: 'int',
  remaining: 'int', nXg: 'int', nShare: 'int', g: 'int', a: 'int', pts: 'int', iSog: 'int', games: 'int', sa: 'int', shots: 'int', goals: 'int',
  offMap: 'int', minPool: 'int', poolSize: 'int', pool: 'int', lastGP: 'int', lastPts: 'int', jersey: 'int', n: 'int', sogF: 'int', sogA: 'int',
  gF: 'int', gA: 'int', rollN: 'int', pctXg: 'int', pctIxg60: 'int', pctP60: 'int', pctSv: 'int', pctGsax: 'int',
  gd: 'signedInt', relXg: 'signed', gsax: 'signed', lastGsax: 'signed', gsaxRaw: 'signed', gax: 'signed2', gsaxGame: 'signed2', gsaxTotal: 'signed2', gsax100: 'signed2',
  ixg: 'dec2', xgF5: 'dec2', xgA5: 'dec2', xgF: 'dec2', xgA: 'dec2', ixg60: 'dec2', p60: 'dec2', ptsGP: 'dec2', ixgGP: 'dec2',
  toi: 'dec1', toi5: 'dec1', xga: 'dec1', xg: 'dec1', minutes: 'dec1', officialSv: 'sv3',
};
const kindOf = (f) => KIND[f] ?? (/Label$/.test(f) ? 'text' : 'pct');
const fmt = (f, v) => (v == null || v === '' || (typeof v === 'number' && !Number.isFinite(v)) ? DASH : fmtBy[kindOf(f)](v));
SL.fmt = fmt;

const rowOf = (el, rows) => {
  if (el.dataset.where) {
    const [k, v] = el.dataset.where.split('=');
    return rows.find((r) => String(r[k]) === decodeURIComponent(v || ''));
  }
  return rows[Number(el.dataset.row || 0)];
};
const settle = (el, d) => { if (d.status !== 'loading') el.classList.remove('dash-skeleton'); };

// One figure from one row of a dataset or calc.
dash.draw('sum', (el) => {
  const d = dash.data(el.dataset.source);
  settle(el, d);
  const rows = d.status === 'ok' && Array.isArray(d.data) ? d.data : [];
  const row = rowOf(el, rows);
  const v = row ? row[el.dataset.field] : null;
  el.textContent = d.status === 'ok' && (v == null || v === '') && el.dataset.empty ? el.dataset.empty : fmt(el.dataset.field, v);
});

// A fixed reference from the script (SL.K), wherever the words mention it.
dash.draw('konst', (el) => { const v = SL.K[el.dataset.k]; el.textContent = v == null ? DASH : String(v); });
dash.draw('minLineVal', (el) => { el.textContent = `${Math.max(0, Number(dash.params().minLine) || 0)} minutes`; });

// ---------- Pickers ----------
dash.draw('seasonPick', (sel) => {
  const d = dash.data('seasons');
  const rows = d.status === 'ok' ? d.data : [];
  sel.replaceChildren(...rows.map((r) => new Option(r.current ? `${r.label} (current)` : r.label, String(r.season), false, r.showing)));
  sel.onchange = () => { const r = rows.find((x) => String(x.season) === sel.value); dash.setParams({ season: r && r.current ? '' : sel.value, player: '', shotGame: '' }); };
});
dash.draw('teamPick', (sel) => {
  const d = dash.data('teams');
  const rows = d.status === 'ok' ? d.data : [];
  sel.replaceChildren(...rows.map((r) => new Option(r.name, r.team, false, r.showing)));
  sel.onchange = () => dash.setParams({ team: sel.value, player: '', shotGame: '' });
});
dash.draw('playerPick', (sel) => {
  const d = dash.data('playerList');
  const rows = d.status === 'ok' ? d.data : [];
  const groups = [['F', 'Forwards'], ['D', 'Defence'], ['G', 'Goalies']].map(([g, label]) => {
    const og = document.createElement('optgroup');
    og.label = label;
    og.append(...rows.filter((r) => r.group === g).map((r) => new Option(`${r.name}${r.played ? '' : ' (no games yet)'}`, String(r.playerId), false, r.showing)));
    return og;
  }).filter((og) => og.children.length);
  sel.replaceChildren(...groups);
  sel.onchange = () => dash.setParams({ player: sel.value });
});
dash.draw('shotGamePick', (sel) => {
  const d = dash.data('teamGameLog');
  const rows = d.status === 'ok' ? d.data : [];
  const cur = String(dash.params().shotGame || '');
  sel.replaceChildren(new Option('All games', ''), ...[...rows].reverse().map((r) => new Option(`${fmt('date', r.date)} ${r.ha} ${r.opp} (${r.score})`, String(r.gameId), false, String(r.gameId) === cur)));
  sel.value = rows.some((r) => String(r.gameId) === cur) ? cur : '';
  sel.onchange = () => dash.setParams({ shotGame: sel.value });
});

// ---------- Tables ----------
// Fill a tbody from rows: one cell per header that names a field, keyed for Sources by data-key.
const fillRows = (tbody, source, keyField, decorate, transform) => {
  const d = dash.data(source);
  const table = tbody.closest('table');
  const ths = table ? [...table.querySelectorAll('thead th')] : [];
  if (d.status === 'loading') { tbody.replaceChildren(); return; }
  if (d.status !== 'ok') {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = ths.length || 1;
    td.textContent = d.status === 'error' ? 'This table didn\'t load.' : DASH;
    tr.append(td);
    tbody.replaceChildren(tr);
    return;
  }
  const rows = transform ? transform(d.data) : d.data;
  tbody.replaceChildren(...rows.map((r) => {
    const tr = document.createElement('tr');
    tr.dataset.key = encodeURIComponent(String(r[keyField]));
    const cells = {};
    for (const th of ths) {
      const td = document.createElement('td');
      const f = th.dataset.field;
      if (th.classList.contains('num')) td.className = 'num';
      if (f) { td.textContent = fmt(f, r[f]); cells[f] = td; }
      tr.append(td);
    }
    if (decorate) decorate(tr, r, cells);
    return tr;
  }));
};
const shadeAround = (td, v, center, band) => { if (!td || v == null) return; if (v >= center + band) td.classList.add('is-good'); else if (v <= center - band) td.classList.add('is-bad'); };
const tipRange = (td, lo, hi, n, what, extra) => {
  if (!td || lo == null) return;
  td.dataset.tip = [`90% range ${lo.toFixed(1)}–${hi.toFixed(1)}%`, `n = ${n} ${what}`, ...(extra || [])].join('|');
};
const nameButton = (td, r, id) => {
  if (!td) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'sl-link';
  b.textContent = r.name;
  b.onclick = () => { dash.setParams({ player: String(id) }); if (SL.openTab) SL.openTab('player'); };
  td.replaceChildren(b);
};
const pctlCell = (td, v) => {
  if (!td || v == null) return;
  const s = document.createElement('span');
  s.className = 'sl-pctl';
  const n = document.createElement('span');
  n.textContent = String(v);
  const bar = document.createElement('i');
  bar.style.setProperty('--w', `${v}%`);
  s.append(n, bar);
  td.replaceChildren(s);
  if (v >= 75) td.classList.add('is-good'); else if (v <= 25) td.classList.add('is-bad');
};

dash.draw('teamTableBody', (tb) => fillRows(tb, 'teamTable', 'team', (tr, r, c) => {
  if (r.selected) tr.classList.add('is-team');
  shadeAround(c.xgPct5, r.xgPct5, 50, 2.5);
  shadeAround(c.sharePct5, r.sharePct5, 50, 2.5);
  tipRange(c.xgPct5, r.xgLo, r.xgHi, r.nXg, 'shots on goal', r.regressed ? [`Before regressing ${fmt('pct', r.xgPct5Raw)}%`] : []);
  tipRange(c.sharePct5, r.shareLo, r.shareHi, r.nShare, 'shots on goal and blocked', r.regressed ? [`Before regressing ${fmt('pct', r.sharePct5Raw)}%`] : []);
  tipRange(c.ppPct, r.ppLo, r.ppHi, r.ppO, 'power-play chances', [`${r.ppG} goals`]);
  tipRange(c.pkPct, r.pkLo, r.pkHi, r.pkO, 'times shorthanded', [`${r.pkGA} goals allowed`]);
}));

dash.draw('gameLogBody', (tb) => fillRows(tb, 'teamGameLog', 'gameId', (tr, r, c) => {
  if (c.result) c.result.classList.add(r.result.endsWith('W') ? 'sl-good' : 'sl-bad');
  shadeAround(c.xgPct5, r.xgPct5, 50, 5);
}, (rows) => [...rows].reverse()));

dash.draw('scheduleBody', (tb) => fillRows(tb, 'schedule', 'gameId'));

dash.draw('rosterBody', (tb) => fillRows(tb, 'rosterBefore', 'playerId', (tr, r, c) => {
  nameButton(c.name, r, r.playerId);
  if (c.lastXgPct5 && r.lastXgPct5 != null) shadeAround(c.lastXgPct5, r.lastXgPct5, 50, 2.5);
  if (c.lastGsax && r.lastGsax != null) shadeAround(c.lastGsax, r.lastGsax, 0, 2);
}));

SL.sort = SL.sort || { key: 'pts', dir: -1, kind: 'num' };
const toiSec = (t) => { const m = String(t || '').match(/^(\d+):(\d+)$/); return m ? 60 * Number(m[1]) + Number(m[2]) : -1; };
dash.draw('skaterBody', (tb) => fillRows(tb, 'skaterTable', 'playerId', (tr, r, c) => {
  nameButton(c.name, r, r.playerId);
  if (r.small && c.name) c.name.classList.add('sl-dot');
  shadeAround(c.xgPct5, r.xgPct5, 50, 3);
  shadeAround(c.relXg, r.relXg, 0, 3);
  shadeAround(c.sharePct5, r.sharePct5, 50, 3);
  tipRange(c.xgPct5, r.xgLo, r.xgHi, r.nXg, 'shots on goal at 5-on-5 with her on the ice', r.regressed ? [`Before regressing ${fmt('pct', r.xgPct5Raw)}%`] : []);
  pctlCell(c.pctXg, r.pctXg); pctlCell(c.pctIxg60, r.pctIxg60); pctlCell(c.pctP60, r.pctP60);
}, (rows) => {
  const { key, dir, kind } = SL.sort;
  const val = (r) => (kind === 'toi' ? toiSec(r[key]) : r[key]);
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return (kind === 'text' ? String(x).localeCompare(String(y)) : x - y) * dir;
  });
}));

dash.draw('splitBody', (tb) => fillRows(tb, 'playerSplit', 'split'));
dash.draw('playerGamesBody', (tb) => fillRows(tb, 'playerGames', 'gameId', null, (rows) => [...rows].reverse()));
dash.draw('beforeBody', (tb) => fillRows(tb, 'before', 'key', (tr, r, c) => {
  shadeAround(c.xgPct5, r.xgPct5, 50, 2.5);
  pctlCell(c.pctXg, r.pctXg); pctlCell(c.pctP60, r.pctP60); pctlCell(c.pctIxg60, r.pctIxg60);
}, (rows) => rows.filter((r) => r.group !== 'G')));
dash.draw('beforeGoalieBody', (tb) => fillRows(tb, 'before', 'key', (tr, r, c) => {
  shadeAround(c.gsax, r.gsax, 0, 2);
  pctlCell(c.pctSv, r.pctSv); pctlCell(c.pctGsax, r.pctGsax);
}, (rows) => rows.filter((r) => r.group === 'G')));

dash.draw('lineBody', (tb) => fillRows(tb, 'lineTable', 'key', (tr, r, c) => {
  if (r.small && c.names) c.names.classList.add('sl-dot');
  shadeAround(c.xgPct, r.xgPct, 50, 5);
  tipRange(c.xgPct, r.xgLo, r.xgHi, r.nXg, 'shots on goal with the unit on the ice', r.regressed ? [`Before regressing ${fmt('pct', r.xgPctRaw)}%`] : []);
}));

dash.draw('goalieBody', (tb) => fillRows(tb, 'goalieTable', 'playerId', (tr, r, c) => {
  if (r.small && c.name) c.name.classList.add('sl-dot');
  shadeAround(c.gsax, r.gsax, 0, 2);
  tipRange(c.svPct, r.svLo, r.svHi, r.sa, 'shots on goal', [`League ${fmt('pct', r.leagueSv)}% on the same kind of shots`, ...(r.regressed ? [`GSAx before regressing ${fmt('gsax', r.gsaxRaw)}`] : [])]);
}));

// ---------- Tooltips for tables: one host per card, shown for any cell with data-tip ----------
dash.draw('tip', {
  mount(el) {
    const card = el.parentElement;
    const tip = document.createElement('div');
    tip.className = 'sl-tip';
    tip.hidden = true;
    el.append(tip);
    const hide = () => { tip.hidden = true; };
    const show = (e) => {
      const t = e.target && e.target.closest ? e.target.closest('[data-tip]') : null;
      if (!t || !card.contains(t)) { hide(); return; }
      const lines = t.dataset.tip.split('|');
      tip.replaceChildren(...lines.map((s, i) => { const n = document.createElement(i ? 'div' : 'strong'); n.textContent = s; return n; }));
      tip.hidden = false;
      const cr = el.getBoundingClientRect();
      const tr = t.getBoundingClientRect();
      const w = tip.offsetWidth, h = tip.offsetHeight;
      let left = Math.min(Math.max(0, tr.left - cr.left + tr.width / 2 - w / 2), Math.max(0, cr.width - w));
      let top = tr.top - cr.top - h - 6;
      if (tr.top - h - 6 < 0) top = tr.bottom - cr.top + 6;
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    };
    card.addEventListener('pointermove', show);
    card.addEventListener('click', show);
    card.addEventListener('pointerleave', hide);
    return { card, show, hide };
  },
  update() {},
  unmount(el, m) {
    if (!m) return;
    m.card.removeEventListener('pointermove', m.show);
    m.card.removeEventListener('click', m.show);
    m.card.removeEventListener('pointerleave', m.hide);
  },
});

// ---------- Charts ----------
const makeTip = (el) => {
  const tip = document.createElement('div');
  tip.className = 'sl-tip';
  tip.hidden = true;
  el.append(tip);
  return {
    show(lines, px, py) {
      tip.replaceChildren(...lines.filter(Boolean).map((t, i) => { const n = document.createElement(i ? 'div' : 'strong'); n.textContent = t; return n; }));
      tip.hidden = false;
      const w = tip.offsetWidth, h = tip.offsetHeight, W = el.clientWidth;
      let left = px + 14;
      if (left + w > W) left = px - w - 14;
      left = Math.max(0, Math.min(left, W - w));
      let top = py - h - 10;
      if (top < 0) top = py + 14;
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    },
    hide() { tip.hidden = true; },
  };
};
const chartState = (el, d, emptyText, rows) => {
  settle(el, d);
  if (d.status === 'loading') { el.replaceChildren(); return false; }
  if (d.status !== 'ok') { const p = document.createElement('p'); p.className = 'sl-empty'; p.textContent = d.status === 'error' ? 'This chart didn\'t load.' : DASH; el.replaceChildren(p); return false; }
  if (!rows.length) { const p = document.createElement('p'); p.className = 'sl-empty'; p.textContent = emptyText; el.replaceChildren(p); return false; }
  return true;
};
const firstDraw = new Set();
const enter = (sel, key) => { if (!firstDraw.has(key)) { firstDraw.add(key); sel.classed('enter', true); } };

dash.draw('rollChart', (el) => {
  const d = dash.data('teamGameLog');
  const rows = d.status === 'ok' ? d.data : [];
  if (!chartState(el, d, 'No games yet.', rows)) return;
  const W = Math.max(260, el.clientWidth || 600), H = 260, m = { t: 12, r: 14, b: 30, l: 40 };
  const n = rows.length;
  const x = d3.scaleLinear().domain(n > 1 ? [1, n] : [0.5, 1.5]).range([m.l, W - m.r]);
  const vals = rows.flatMap((r) => [r.roll5Xg, r.roll5Share, r.xgPct5]).filter((v) => v != null);
  const y = d3.scaleLinear().domain([Math.max(0, Math.min(35, d3.min(vals) - 3)), Math.min(100, Math.max(65, d3.max(vals) + 3))]).nice().range([H - m.b, m.t]);
  const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H);
  svg.append('g').attr('class', 'grid').selectAll('line').data(y.ticks(5)).join('line')
    .attr('x1', m.l).attr('x2', W - m.r).attr('y1', (v) => y(v)).attr('y2', (v) => y(v));
  svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => `${v}%`).tickSizeOuter(0));
  const xt = Math.max(2, Math.min(n, Math.floor((W - m.l - m.r) / 40)));
  svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`)
    .call(d3.axisBottom(x).ticks(xt).tickFormat((v) => (Number.isInteger(v) ? `G${v}` : '')).tickSizeOuter(0));
  svg.append('line').attr('class', 'ref').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(50)).attr('y2', y(50));
  const g = svg.append('g');
  enter(g, 'roll');
  g.selectAll('circle.game').data(rows.filter((r) => r.xgPct5 != null)).join('circle').attr('class', 'game')
    .attr('cx', (r) => x(r.n)).attr('cy', (r) => y(r.xgPct5)).attr('r', 3).style('fill', 'color-mix(in srgb, #1b75bb 35%, transparent)');
  for (const [k, color, w] of [['roll5Share', 'var(--sl-orange)', 2], ['roll5Xg', 'var(--sl-blue)', 2.6]]) {
    const pts = rows.filter((r) => r[k] != null);
    if (pts.length > 1) g.append('path').datum(pts).attr('fill', 'none').style('stroke', color).attr('stroke-width', w)
      .attr('d', d3.line().x((r) => x(r.n)).y((r) => y(r[k])));
    g.selectAll(`circle.${k}`).data(pts.slice(-1)).join('circle').attr('class', k).attr('cx', (r) => x(r.n)).attr('cy', (r) => y(r[k])).attr('r', 3.5).style('fill', color);
  }
  const hover = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-reference)').attr('visibility', 'hidden');
  const node = svg.node();
  el.replaceChildren(node);
  const tip = makeTip(el);
  const at = (event) => {
    const [px, py] = d3.pointer(event, node);
    const r = rows.reduce((best, q) => (Math.abs(x(q.n) - px) < Math.abs(x(best.n) - px) ? q : best), rows[0]);
    hover.attr('x1', x(r.n)).attr('x2', x(r.n)).attr('visibility', 'visible');
    tip.show([`Game ${r.n}: ${fmt('date', r.date)} ${r.ha} ${r.opp}`, `${r.result} ${r.score}`, `This game's 5v5 xG share ${fmt('pct', r.xgPct5)}%`,
      `Last ${r.rollN}: xG share ${fmt('pct', r.roll5Xg)}%, shot share ${fmt('pct', r.roll5Share)}%`], px, py);
  };
  svg.on('pointermove', at).on('click', at).on('pointerleave', () => { tip.hide(); hover.attr('visibility', 'hidden'); });
});

const GOALIE_COLORS = ['var(--sl-blue)', 'var(--sl-orange)', 'var(--sl-navy)', 'var(--sl-mist)'];
const goalieOrder = (rows) => [...new Set(rows.map((r) => r.goalieId))];
dash.draw('gsaxLegend', (el) => {
  const d = dash.data('goalieRun');
  const rows = d.status === 'ok' ? d.data : [];
  const ids = goalieOrder(rows);
  el.replaceChildren(...ids.map((id, i) => {
    const s = document.createElement('span');
    const k = document.createElement('span');
    k.className = 'sl-key';
    k.style.background = GOALIE_COLORS[i % GOALIE_COLORS.length];
    s.append(k, ` ${rows.find((r) => r.goalieId === id).name}`);
    return s;
  }));
});
dash.draw('gsaxChart', (el) => {
  const d = dash.data('goalieRun');
  const rows = d.status === 'ok' ? d.data : [];
  if (!chartState(el, d, 'No shots faced yet.', rows)) return;
  const W = Math.max(260, el.clientWidth || 600), H = 260, m = { t: 12, r: 14, b: 30, l: 40 };
  const parse = (s) => new Date(`${s}T00:00:00Z`);
  const x = d3.scaleUtc().domain(d3.extent(rows, (r) => parse(r.date))).range([m.l, W - m.r]);
  if (x.domain()[0].getTime() === x.domain()[1].getTime()) x.domain([d3.utcDay.offset(x.domain()[0], -1), d3.utcDay.offset(x.domain()[1], 1)]);
  const ext = d3.extent(rows, (r) => r.gsaxTotal);
  const y = d3.scaleLinear().domain([Math.min(-2, ext[0] - 0.5), Math.max(2, ext[1] + 0.5)]).nice().range([H - m.b, m.t]);
  const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H);
  svg.append('g').attr('class', 'grid').selectAll('line').data(y.ticks(5)).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', (v) => y(v)).attr('y2', (v) => y(v));
  svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format('+.0f')).tickSizeOuter(0));
  svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`)
    .call(d3.axisBottom(x).ticks(Math.max(2, Math.floor((W - m.l - m.r) / 80))).tickFormat(d3.utcFormat('%b %-d')).tickSizeOuter(0));
  svg.append('line').attr('class', 'ref').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(0)).attr('y2', y(0));
  const ids = goalieOrder(rows);
  const g = svg.append('g');
  enter(g, 'gsax');
  ids.forEach((id, i) => {
    const pts = rows.filter((r) => r.goalieId === id);
    const color = GOALIE_COLORS[i % GOALIE_COLORS.length];
    if (pts.length > 1) g.append('path').datum(pts).attr('fill', 'none').style('stroke', color).attr('stroke-width', 2.2)
      .attr('d', d3.line().x((r) => x(parse(r.date))).y((r) => y(r.gsaxTotal)));
    g.selectAll(null).data(pts).join('circle').attr('cx', (r) => x(parse(r.date))).attr('cy', (r) => y(r.gsaxTotal)).attr('r', 2.5).style('fill', color);
  });
  const node = svg.node();
  el.replaceChildren(node);
  const tip = makeTip(el);
  const at = (event) => {
    const [px, py] = d3.pointer(event, node);
    let best = null, bd = Infinity;
    for (const r of rows) { const dd = Math.hypot(x(parse(r.date)) - px, y(r.gsaxTotal) - py); if (dd < bd) { bd = dd; best = r; } }
    if (!best || bd > 40) { tip.hide(); return; }
    tip.show([best.name, `${fmt('date', best.date)}: ${best.sa} shots, ${best.ga} goals`, `This game ${fmt('gsaxGame', best.gsaxGame)} GSAx`, `Season so far ${fmt('gsaxTotal', best.gsaxTotal)}`], px, py);
  };
  svg.on('pointermove', at).on('click', at).on('pointerleave', () => tip.hide());
});

// Half rink, attacking right: x 0 (centre line) to 100 ft (end boards), y -42.5 to 42.5 ft.
dash.draw('shotMap', (el) => {
  const d = dash.data('shotMap');
  const rows = d.status === 'ok' ? d.data : [];
  if (!chartState(el, d, 'No shots on goal match these choices yet.', rows)) return;
  const W = Math.max(260, Math.min(760, el.clientWidth || 600)), H = Math.round(W * 0.85);
  const sx = d3.scaleLinear().domain([0, 100]).range([0, W]);
  const sy = d3.scaleLinear().domain([42.5, -42.5]).range([0, H]);
  const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H);
  const rink = svg.append('g');
  const P = (x, y) => `${sx(x)},${sy(y)}`;
  const rx = sx(28) - sx(0), ry = sy(0) - sy(28);
  rink.append('path').attr('class', 'rink-line').attr('d', `M${P(0, 42.5)} L${P(72, 42.5)} A${rx},${ry} 0 0 1 ${P(100, 14.5)} L${P(100, -14.5)} A${rx},${ry} 0 0 1 ${P(72, -42.5)} L${P(0, -42.5)} Z`);
  rink.append('line').attr('class', 'rink-line rink-red').attr('x1', sx(0)).attr('x2', sx(0)).attr('y1', sy(42.5)).attr('y2', sy(-42.5)).attr('stroke-width', 3);
  rink.append('line').attr('class', 'rink-line rink-blue').attr('x1', sx(25)).attr('x2', sx(25)).attr('y1', sy(42.5)).attr('y2', sy(-42.5)).attr('stroke-width', 3);
  const gy = 14.5 + Math.sqrt(28 * 28 - 17 * 17);
  rink.append('line').attr('class', 'rink-line rink-red').attr('x1', sx(89)).attr('x2', sx(89)).attr('y1', sy(gy)).attr('y2', sy(-gy));
  rink.append('path').attr('class', 'rink-line rink-red').attr('d', `M${P(89, 6)} A${sx(6) - sx(0)},${sy(0) - sy(6)} 0 0 0 ${P(89, -6)}`);
  rink.append('rect').attr('class', 'rink-line').attr('x', sx(89)).attr('y', sy(3)).attr('width', sx(3.3) - sx(0)).attr('height', sy(-3) - sy(3));
  for (const cy of [22, -22]) {
    rink.append('ellipse').attr('class', 'rink-line rink-red').attr('cx', sx(69)).attr('cy', sy(cy)).attr('rx', sx(15) - sx(0)).attr('ry', sy(0) - sy(15));
    for (const cx of [69, 20]) rink.append('circle').attr('cx', sx(cx)).attr('cy', sy(cy)).attr('r', 2.5).style('fill', 'var(--cds-chart-grid)');
  }
  const shown = rows.filter((r) => r.x != null && r.x >= 0);
  const rad = d3.scaleSqrt().domain([0, 0.5]).range([2.5, 12]).clamp(true);
  const fill = (xg) => `color-mix(in srgb, var(--sl-orange) ${Math.round(Math.min(1, xg / 0.25) * 100)}%, var(--sl-mist))`;
  const dots = svg.append('g');
  enter(dots, 'shots');
  dots.selectAll('circle').data([...shown].sort((a, b) => (a.xg ?? 0) - (b.xg ?? 0))).join('circle')
    .attr('cx', (r) => sx(r.x)).attr('cy', (r) => sy(r.y)).attr('r', (r) => (r.xg == null ? 3 : rad(r.xg)))
    .style('fill', (r) => (r.xg == null ? 'none' : fill(r.xg))).style('fill-opacity', 0.85)
    .style('stroke', (r) => (r.goal ? 'var(--sl-navy)' : r.xg == null ? 'var(--color-fg-muted)' : 'none')).attr('stroke-width', (r) => (r.goal ? 2 : 1));
  const node = svg.node();
  el.replaceChildren(node);
  const tip = makeTip(el);
  const at = (event) => {
    const [px, py] = d3.pointer(event, node);
    let best = null, bd = Infinity;
    for (const r of shown) { const dd = Math.hypot(sx(r.x) - px, sy(r.y) - py); if (dd < bd) { bd = dd; best = r; } }
    if (!best || bd > 16) { tip.hide(); return; }
    tip.show([`${best.goal ? 'Goal' : 'Shot'}${best.shooter ? `: ${best.shooter}` : ''}`, `${fmt('date', best.date)} vs ${best.opp} · P${best.period} ${best.time}`,
      `xG ${best.xg == null ? 'none (empty net)' : best.xg.toFixed(3)} · ${best.dist} ft · ${best.type}`, `${best.strength}${best.rebound ? ' · rebound' : ''}${best.rush ? ' · rush' : ''}`], px, py);
  };
  svg.on('pointermove', at).on('click', at).on('pointerleave', () => tip.hide());
});

dash.draw('refreshDetail', (el) => { el.textContent = SL.refreshDetail || DASH; });
