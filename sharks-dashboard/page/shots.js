  // ===== Shots tab, the Player tab's shot maps and the Goalies tab's shots faced =====
  // Shot locations are MoneyPuck's arena-adjusted coordinates in feet, flipped so the shooter attacks +x:
  // the net is at x = 89, the blue line at x = 25, y runs across the ice. The page draws the net at the top.
  const SJ = window.sj;
  const SLOT = [[89, -3], [69, -22], [54, -22], [54, 22], [69, 22], [89, 3]];
  const INNER = [[89, -3], [69, -11], [69, 11], [89, 3]];
  const ZONE_NAME = { inner: 'Inner slot', slot: 'Slot, outside the inner slot', outside: 'Outside the slot' };
  const STATE_NAME = { '5v5': '5-on-5', all: 'All situations', pp: 'Power play', pk: 'Penalty kill' };
  const CLASS_NAME = { rebound: 'rebound', rush: 'rush', faceoff: 'off a faceoff', other: 'other in-zone play' };
  const TOI_FIELD = { '5v5': 'toi5V5', all: 'toiALL', pp: 'toiPP', pk: 'toiPK' };
  const CREDIT = 'Data: MoneyPuck.com · shift data: NHL';
  Object.assign(SJ.KIND, { label: 'text', att60: 'dec1', att60Lg: 'dec1', xg60: 'dec2', xg60Lg: 'dec2' });

  const currentSeason = () => { const g = sjSeason.data('games'); return g.status === 'ok' && g.data[0] ? g.data[0].season : ''; };
  const shownSeason = () => String(dash.params().season || '') || currentSeason();
  // One season's rows of a dataset: the current-season file, or its Archive twin, read only when a past season is shown.
  // Kept while the content is the same (by fingerprint: each read is a fresh copy), so it hands back the same array
  // and the caches below, which compare arrays, hold between redraws.
  const memo = new Map();
  const seasonRowsOf = (id, season) => {
    // While the games file (re)loads, this season isn't known yet: wait, keeping what is drawn, rather than read no rows.
    if (!season && sjSeason.data('games').status === 'loading') return 'loading';
    const d = sjSeason.data(season === currentSeason() ? id : `${id}Archive`);
    if (d.status !== 'ok' || !Array.isArray(d.data)) return d.status === 'loading' ? 'loading' : null;
    const key = `${id}|${season}`;
    const fp = SJ.fingerprint(d.data);
    const hit = memo.get(key);
    if (hit && hit.fp === fp) return hit.rows;
    const rows = d.data.filter((r) => r.season === season);
    memo.set(key, { fp, rows });
    return rows;
  };
  const useAdj = () => dash.params().xg === 'adj';
  const xgOf = (s) => (useAdj() ? s.xgAdj : s.xg);
  const xgLabel = () => (useAdj() ? 'expected goals (flurry-adjusted)' : 'expected goals (raw)');

  // The same kernel as build_data.py: Gaussian, sigma 10 ft, cut at 3 sigma; per 60 minutes, per 100 square feet.
  // The dashboard hands a list inside a cell to the page as JSON text, so a grid's values may arrive as text: read either.
  const parsedGrids = new WeakMap();
  const gridValues = (g) => {
    if (Array.isArray(g.values)) return g.values;
    if (parsedGrids.has(g)) return parsedGrids.get(g);
    let v = null;
    try { v = JSON.parse(g.values); } catch (err) { v = null; }
    if (!Array.isArray(v) || !v.length || v.length % g.nx || !v.every((z) => Number.isFinite(z))) v = null;
    parsedGrids.set(g, v);
    return v;
  };
  const geometry = (g, values) => ({ x0: g.x0, y0: g.y0, nx: g.nx, ny: values.length / g.nx, cell: g.cell, sigma: g.sigma });
  const smooth = (shots, weight, minutes, geo) => {
    const out = new Float64Array(geo.nx * geo.ny);
    if (!(minutes > 0)) return out;
    const pts = new Map();
    for (const s of shots) {
      const k = `${s.x},${s.y}`;
      pts.set(k, (pts.get(k) || 0) + weight(s));
    }
    const s2 = 2 * geo.sigma * geo.sigma;
    const reach = 3 * geo.sigma;
    const norm = (100 * 60) / (minutes * Math.PI * s2);
    const xs = Array.from({ length: geo.nx }, (_, i) => geo.x0 + geo.cell / 2 + i * geo.cell);
    const ys = Array.from({ length: geo.ny }, (_, j) => geo.y0 + geo.cell / 2 + j * geo.cell);
    for (const [k, w] of pts) {
      if (!w) continue;
      const [px, py] = k.split(',').map(Number);
      const wx = [];
      xs.forEach((x, i) => { if (Math.abs(x - px) <= reach) wx.push([i, Math.exp(-((x - px) ** 2) / s2)]); });
      ys.forEach((y, j) => {
        if (Math.abs(y - py) > reach) return;
        const ey = Math.exp(-((y - py) ** 2) / s2) * w * norm;
        const row = j * geo.nx;
        for (const [i, ex] of wx) out[row + i] += ex * ey;
      });
    }
    return out;
  };
  const inside = ([x, y], poly) => {
    let hit = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [x1, y1] = poly[i];
      const [x2, y2] = poly[j];
      if ((y1 > y) !== (y2 > y) && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) hit = !hit;
    }
    return hit;
  };
  const zoneAt = (x, y) => (inside([x, y], INNER) ? 'inner' : inside([x, y], SLOT) ? 'slot' : 'outside');
  const quantile = (arr, q) => {
    const a = Array.from(arr).filter(Number.isFinite).sort((p, r) => p - r);
    return a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : 0;
  };

  // ----- The rink, in feet (net at the top) -----
  const SVGNS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs, parent) => {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.append(n);
    return n;
  };
  const rinkSvg = (el, label, x0 = 24) => {
    const W = Math.max(160, el.clientWidth || 600);
    const span = 100 - x0;
    const svg = svgEl('svg', { viewBox: `-43 0 86 ${span}`, width: W, height: Math.round((W * span) / 86), role: 'img', 'aria-label': label, class: 'sj-rink-svg' });
    return svg;
  };
  const sy = (x) => 100 - x; // feet from the end boards
  const BOARD = `M -42.5 ${sy(24)} L -42.5 28 A 28 28 0 0 1 -14.5 0 L 14.5 0 A 28 28 0 0 1 42.5 28 L 42.5 ${sy(24)}`;
  const drawRink = (svg, { zones = true } = {}) => {
    const g = svgEl('g', { class: 'sj-rink-lines', fill: 'none' }, svg);
    svgEl('path', { d: BOARD, class: 'sj-rink-board' }, g);
    svgEl('line', { x1: -42.5, x2: 42.5, y1: sy(25), y2: sy(25), class: 'sj-rink-blue' }, g);
    svgEl('line', { x1: -36.8, x2: 36.8, y1: sy(89), y2: sy(89), class: 'sj-rink-goal' }, g);
    svgEl('path', { d: `M -6 ${sy(89)} A 6 6 0 0 0 6 ${sy(89)} Z`, class: 'sj-rink-crease' }, g);
    svgEl('rect', { x: -3, y: sy(92.3), width: 6, height: 3.3, class: 'sj-rink-net' }, g);
    for (const side of [-22, 22]) {
      svgEl('circle', { cx: side, cy: sy(69), r: 15, class: 'sj-rink-circle' }, g);
      svgEl('circle', { cx: side, cy: sy(69), r: 1, class: 'sj-rink-dot' }, g);
    }
    if (zones) {
      for (const poly of [SLOT, INNER]) {
        svgEl('path', { d: `M ${poly.map(([x, y]) => `${y} ${sy(x)}`).join(' L ')} Z`, class: 'sj-rink-zone' }, g);
      }
    }
    return g;
  };
  const credit = () => {
    const p = document.createElement('p');
    p.className = 'sj-credit';
    p.textContent = CREDIT;
    return p;
  };
  const ftFromPointer = (ev, svg, x0 = 24) => {
    const r = svg.getBoundingClientRect();
    const y = ((ev.clientX - r.left) / r.width) * 86 - 43;
    const x = 100 - ((ev.clientY - r.top) / r.height) * (100 - x0);
    return [x, y];
  };
  // An excess map as filled contours of (value - base): eight bands each way, up to `scale`; on offence more is
  // teal, on defence more is red. Bands stack, so the colour deepens toward the largest differences.
  const BANDS = 8;
  let clipSeq = 0;
  const drawExcess = (svg, geo, value, base, scale, side) => {
    // Keep the colour inside the boards: the smoothed grid is square, the rink's corners are round.
    const id = `sj-rink-clip-${++clipSeq}`;
    svgEl('path', { d: `${BOARD} Z` }, svgEl('clipPath', { id }, svgEl('defs', {}, svg)));
    const g = svgEl('g', { class: 'sj-rink-heat', 'clip-path': `url(#${id})` }, svg);
    const diff = Array.from(value, (v, k) => v - base[k]);
    const levels = d3.range(1, BANDS + 1).map((i) => ((i - 0.5) / BANDS) * scale);
    const path = d3.geoPath(d3.geoTransform({
      point(u, v) { this.stream.point(geo.y0 + v * geo.cell, sy(geo.x0 + u * geo.cell)); },
    }));
    const contours = d3.contours().size([geo.nx, geo.ny]).thresholds(levels);
    for (const [sign, more] of [[1, true], [-1, false]]) {
      const good = side === 'for' ? more : !more;
      for (const c of contours(diff.map((d) => sign * d))) {
        const d = path(c);
        if (!d) continue;
        svgEl('path', { d, style: `fill:var(${good ? '--sj-good' : '--sj-bad'});fill-opacity:${(0.8 / BANDS).toFixed(3)}` }, g);
      }
    }
  };
  const cellAt = (geo, x, y) => {
    const i = Math.floor((x - geo.x0) / geo.cell);
    const j = Math.floor((y - geo.y0) / geo.cell);
    return i >= 0 && i < geo.nx && j >= 0 && j < geo.ny ? j * geo.nx + i : -1;
  };
  const pctVs = (v, b) => (b > 0 ? `${v >= b ? '+' : '−'}${Math.abs(Math.round((100 * (v - b)) / b))}%` : '');

  // ----- Team maps -----
  // League grid to compare with: by the shooting team's state (pp: shots on a power play, sh: shorthanded shots).
  const leagueState = (state, side) => ({ '5v5': '5v5', all: 'all', pp: side === 'for' ? 'pp' : 'sh', pk: side === 'for' ? 'sh' : 'pp' }[state]);
  const teamMaps = () => {
    const season = shownSeason();
    const shots = seasonRowsOf('shots', season);
    const grids = seasonRowsOf('shotGrid', season);
    const games = seasonRowsOf('shotGames', season);
    if ([shots, grids, games].includes('loading')) return 'loading';
    if (!shots || !grids || !games) return null;
    const state = SJ.pressed('shotst', '5v5');
    const metric = SJ.pressed('shotmetric', 'att');
    const span = SJ.pressed('shotspan', 'season');
    const adj = useAdj();
    const key = [season, state, metric, span, adj].join('|');
    const hit = memo.get(key);
    if (hit && hit.src === shots && hit.g === grids) return hit.out;
    const list = [...games].sort((a, b) => a.gameDate.localeCompare(b.gameDate));
    const used = span === 'last10' ? list.slice(-10) : list;
    const ids = new Set(used.map((g) => g.gameId));
    const minutes = used.reduce((t, g) => t + (g[TOI_FIELD[state]] || 0), 0) / 60;
    const inState = (s) => ids.has(s.gameId) && (state === 'all' || s.state === state);
    const weight = metric === 'att' ? () => 1 : xgOf;
    const gm = metric === 'att' ? 'att' : adj ? 'xg' : 'xgRaw';
    const out = {};
    for (const side of ['for', 'against']) {
      const lg = grids.find((r) => r.state === leagueState(state, side) && r.metric === gm);
      const base = lg && gridValues(lg);
      if (!base) return null;
      const geo = geometry(lg, base);
      const mine = shots.filter((s) => inState(s) && (side === 'for' ? s.sharks === 1 : s.sharks === 0));
      out[side] = { geo, base, value: smooth(mine, weight, minutes, geo), n: mine.length, total: mine.reduce((t, s) => t + weight(s), 0), lgRate: lg.total / lg.teamMinutes * 60 };
    }
    const diffs = [];
    for (const side of ['for', 'against']) out[side].value.forEach((v, k) => diffs.push(Math.abs(v - out[side].base[k])));
    const peak = Math.max(...out.for.base, ...out.against.base);
    out.scale = Math.max(quantile(diffs, 0.99), peak * 0.12, 1e-6);
    Object.assign(out, { season, state, metric, span, minutes, games: used.length, of: list.length });
    memo.set(key, { src: shots, g: grids, out });
    return out;
  };
  const unit = (metric) => (metric === 'att' ? 'unblocked attempts' : xgLabel());
  sjSeason.draw('shotMap', (el) => {
    const side = el.dataset.side;
    const m = teamMaps();
    if (m === 'loading') return;
    el.classList.remove('dash-skeleton');
    if (!m) return SJ.message(el, "Shot data didn't load.");
    const d = m[side];
    if (!(m.minutes > 0)) return SJ.message(el, `No ${STATE_NAME[m.state].toLowerCase()} time in these games.`);
    const svg = rinkSvg(el, `${side === 'for' ? 'Sharks offence' : 'Sharks defence'}: ${unit(m.metric)} per 60 against the NHL average, ${STATE_NAME[m.state]}`);
    drawExcess(svg, d.geo, d.value, d.base, m.scale, side);
    drawRink(svg);
    el.replaceChildren(svg, credit());
    const tip = SJ.makeTip(el);
    const show = (ev) => {
      const [x, y] = ftFromPointer(ev, svg);
      const k = cellAt(d.geo, x, y);
      if (k < 0) return tip.hide();
      const v = d.value[k];
      const b = d.base[k];
      const dp = m.metric === 'att' ? 2 : 3;
      const [px, py] = d3.pointer(ev, el);
      tip.show([
        `${side === 'for' ? 'Sharks shots' : 'Shots against the Sharks'} · ${ZONE_NAME[zoneAt(x, y)]}`,
        `Here: ${v.toFixed(dp)} vs NHL ${b.toFixed(dp)} ${unit(m.metric)} per 60 per 100 sq ft (${pctVs(v, b)})`,
        `${STATE_NAME[m.state]}, ${m.span === 'last10' ? `last ${m.games} games` : `${m.games} games`}, ${Math.round(m.minutes)} min`,
        `Whole map: ${m.metric === 'att' ? d.n : d.total.toFixed(1)} ${unit(m.metric)}, ${((d.total / m.minutes) * 60).toFixed(m.metric === 'att' ? 1 : 2)} per 60 vs NHL ${d.lgRate.toFixed(m.metric === 'att' ? 1 : 2)}`,
      ], px, py);
    };
    svg.addEventListener('pointermove', show);
    svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointerleave', () => tip.hide());
  });
  // A colour key shared by both maps.
  sjSeason.draw('shotLegend', (el) => {
    const m = teamMaps();
    if (m === 'loading') return;
    if (!m) return el.replaceChildren();
    const dp = m.metric === 'att' ? 2 : 3;
    const side = el.dataset.side;
    const item = (good, text) => {
      const s = document.createElement('span');
      const i = document.createElement('i');
      i.className = 'sj-sw';
      i.style.cssText = `width:12px;height:10px;background:var(${good ? '--sj-good' : '--sj-bad'})`;
      s.append(i, text);
      return s;
    };
    const more = `more than the NHL (darkest: +${m.scale.toFixed(dp)} per 60 per 100 sq ft)`;
    el.replaceChildren(
      item(side === 'for', side === 'for' ? `Sharks shoot ${more}` : `Sharks allow ${more}`),
      item(side !== 'for', side === 'for' ? 'Sharks shoot less' : 'Sharks allow less'),
      Object.assign(document.createElement('span'), { textContent: 'Dashed: slot and inner slot' }),
    );
  });

  // ----- Slot table -----
  sjSeason.calc('slotTable', {
    title: 'Slot and inner-slot shots, for and against, with NHL ranks',
    description: "Each team's unblocked attempts and expected goals from the slot and the inner slot (this page's polygons), per 60 minutes in that state and as a share of all its attempts or xG, and the Sharks' rank among NHL teams (1st = most). Expected goals follow the page's Adjusted/Raw switch; Adjusted here means flurry-discounted. Every strength is computed; the table shows the one picked above it.",
    inputs: ['shotTeams', 'shotTeamsArchive', 'games'],
    fn: (teamsNow, teamsPast, gamesNow) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const xg = dash.params().xg === 'adj' ? 'xg' : 'xgRaw';
      const rows = teamsNow.concat(teamsPast).filter((r) => r.season === season && r.group.length === 3 && r.minutes > 0);
      const out = [];
      const r1 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
      const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
      for (const state of ['5v5', 'all', 'pp', 'pk']) {
        for (const side of ['for', 'against']) {
          const teams = rows.filter((r) => r.state === state && r.side === side);
          const sj = teams.find((r) => r.group === 'SJS');
          if (!sj) continue;
          for (const zone of ['Slot', 'Inner']) {
            const per60 = (r, f) => (r[f + zone] / r.minutes) * 60;
            const share = (r, f) => (r[f] > 0 ? (100 * r[f + zone]) / r[f] : null);
            const lg = (f) => (teams.reduce((t, r) => t + r[f + zone], 0) / teams.reduce((t, r) => t + r.minutes, 0)) * 60;
            const lgShare = (f) => (100 * teams.reduce((t, r) => t + r[f + zone], 0)) / teams.reduce((t, r) => t + r[f], 0);
            const rank = (get) => 1 + teams.filter((r) => get(r) > get(sj) + 1e-9).length;
            out.push({
              rowId: `${state}|${side}|${zone.toLowerCase()}`, state, side, zone: zone.toLowerCase(),
              label: `${zone === 'Slot' ? 'Slot' : 'Inner slot'}, ${side === 'for' ? 'Sharks shots' : 'shots against'}`,
              att60: r1(per60(sj, 'att')), att60Lg: r1(lg('att')), att60Rank: rank((r) => per60(r, 'att')),
              attShare: r1(share(sj, 'att')), attShareLg: r1(lgShare('att')), attShareRank: rank((r) => share(r, 'att')),
              xg60: r2(per60(sj, xg)), xg60Lg: r2(lg(xg)), xg60Rank: rank((r) => per60(r, xg)),
              xgShare: r1(share(sj, xg)), xgShareLg: r1(lgShare(xg)), xgShareRank: rank((r) => share(r, xg)),
              teams: teams.length, minutes: Math.round(sj.minutes), attInner: sj.attInner, att: sj.att,
            });
          }
        }
      }
      return out;
    },
  });
  sjSeason.draw('slotRows', (tbody) => {
    const d = SJ.loaded(tbody, 'slotTable');
    if (!d) return;
    const state = SJ.pressed('shotst', '5v5');
    const rows = d.status === 'ok' && Array.isArray(d.data) ? d.data.filter((r) => r.state === state) : [];
    SJ.fillRows(tbody, rows, 'rowId', d.status === 'ok' ? 'No shots at this strength yet.' : "Shot data didn't load.", (td, f, r) => {
      if (!/Rank$/.test(f) || r[f] == null) return;
      // 1st = most: good on offence, bad on defence.
      const t = (r.teams + 1 - 2 * r[f]) / (r.teams - 1);
      SJ.shade(td, r.side === 'for' ? t : -t);
    });
  });
  // The free-data check of Stathletes' "last in 5-on-5 inner-slot shots per 60".
  sjSeason.draw('slotCheck', (el) => {
    const d = SJ.loaded(el, 'slotTable');
    if (!d) return;
    const r = d.status === 'ok' && Array.isArray(d.data) ? d.data.find((x) => x.rowId === '5v5|for|inner') : null;
    if (!r) { el.textContent = '—'; return; }
    const part = (field, text) => SJ.markSpan('slotTable', field, `rowId=${encodeURIComponent(r.rowId)}`, text);
    const ord = (n) => `${n}${['th', 'st', 'nd', 'rd'][((n % 100) - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th'}`;
    const last = r.att60Rank === r.teams;
    const lead = shownSeason() === currentSeason()
      ? 'Stathletes has the Sharks last in 5-on-5 inner-slot shots per 60 this season. With free data and this page\'s inner slot, they rank '
      : 'With this page\'s inner slot, the Sharks rank ';
    el.replaceChildren(
      lead, part('att60Rank', ord(r.att60Rank)), ' of ', part('teams', String(r.teams)), ' in 5-on-5 inner-slot unblocked attempts per 60 (',
      part('att60', SJ.fmt('att60', r.att60)), ' vs an NHL average of ', part('att60Lg', SJ.fmt('att60Lg', r.att60Lg)), ')',
      shownSeason() === currentSeason()
        ? (last ? ': the free data agrees.' : r.att60Rank >= r.teams - 3 ? ': near the bottom, though not last. Stathletes counts blocked shots too, uses its own zone and tracks every game itself, so a few places either way is within the difference in method.' : ': the free data does not agree. Stathletes counts blocked shots too and draws its own zone, so the two measure somewhat different things.')
        : '.',
    );
  });

  // ----- Player tab: where this skater shoots from, and the ice with this skater on it -----
  const gameInfo = (season) => {
    const games = seasonRowsOf('shotGames', season);
    return Array.isArray(games) ? new Map(games.map((g) => [g.gameId, g])) : new Map();
  };
  const clock = (sec) => {
    const p = Math.min(4, Math.floor(sec / 1200) + 1);
    const t = sec - (p - 1) * 1200;
    return `${p === 4 ? 'OT' : ['1st', '2nd', '3rd'][p - 1]} ${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  };
  const shotWhat = (s) => `${s.event === 'GOAL' ? 'Goal' : s.event === 'SHOT' ? 'Saved' : 'Missed the net'}${s.shotType ? ` · ${s.shotType.toLowerCase()}` : ''}`;
  const dotMap = (el, shots, { label, tone, info, who, after = [] }) => {
    const svg = rinkSvg(el, label);
    drawRink(svg);
    const g = svgEl('g', {}, svg);
    shots = shots.filter((s) => s.x >= 25); // the map ends at the blue line
    const top = Math.max(0.25, ...shots.map((s) => s.xg));
    const size = shots.length > 300 ? 0.7 : 1; // a goalie's season of shots crowds the rink
    const sorted = [...shots].sort((a, b) => a.xg - b.xg);
    for (const s of sorted) {
      const t = Math.sqrt(s.xg / top);
      svgEl('circle', {
        cx: s.y, cy: sy(s.x), r: size * (0.7 + 2.3 * t),
        class: s.event === 'GOAL' ? 'sj-shot-dot sj-shot-goal' : 'sj-shot-dot',
        style: `fill:color-mix(in srgb, var(${tone}) ${Math.round(18 + 70 * t)}%, transparent)`,
      }, g);
    }
    el.replaceChildren(svg, ...after, credit());
    const tip = SJ.makeTip(el);
    const show = (ev) => {
      const [x, y] = ftFromPointer(ev, svg);
      let best = null;
      let bd = 9;
      for (const s of shots) {
        const dd = (s.x - x) ** 2 + (s.y - y) ** 2;
        if (dd < bd) { bd = dd; best = s; }
      }
      if (!best) return tip.hide();
      const gm = info.get(best.gameId);
      const [px, py] = d3.pointer(ev, el);
      tip.show([
        `${shotWhat(best)} · xG ${best.xg.toFixed(2)}`,
        `${gm ? `${SJ.fmt('date', gm.gameDate)} vs ${gm.opponent} · ` : ''}${clock(best.sec)} · ${STATE_NAME[best.state] ?? 'Other strength'}`,
        who ? who(best) : '',
        [ZONE_NAME[best.zone], CLASS_NAME[best.cls]].filter(Boolean).join(' · '),
      ].filter(Boolean), px, py);
    };
    svg.addEventListener('pointermove', show);
    svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointerleave', () => tip.hide());
    return svg;
  };
  const pdState = () => SJ.pressed('pdshotst', '5v5');
  const pdShots = () => {
    const season = shownSeason();
    const shots = seasonRowsOf('shots', season);
    if (shots === 'loading') return 'loading';
    const id = SJ.selectedPlayerId();
    if (!id && SJ.playerPending()) return 'loading';
    if (!shots || !id) return null;
    const state = pdState();
    return { season, id, rows: shots.filter((s) => s.sharks === 1 && s.shooter === id && (state === 'all' || s.state === state)) };
  };
  sjSeason.draw('pdShotMap', (el) => {
    const p = pdShots();
    if (p === 'loading') return;
    el.classList.remove('dash-skeleton');
    if (!p) return SJ.message(el, "Shot data didn't load.");
    if (!p.rows.length) return SJ.message(el, `No unblocked attempts at ${STATE_NAME[pdState()].toLowerCase()} this season.`);
    const goals = p.rows.filter((s) => s.event === 'GOAL').length;
    dotMap(el, p.rows, { label: `Unblocked attempts: ${p.rows.length}, goals: ${goals}`, tone: '--sj-good', info: gameInfo(p.season) });
  });
  sjSeason.draw('pdShotMix', (el) => {
    const p = pdShots();
    if (p === 'loading') return;
    const teams = seasonRowsOf('shotTeams', shownSeason());
    if (teams === 'loading') return;
    el.classList.remove('dash-skeleton');
    if (!p || !teams) return SJ.message(el, "Shot data didn't load.");
    const pr = SJ.seasonRows()?.find((r) => r.playerId === p.id);
    const group = pr && pr.group === 'D' ? 'NHL defence' : 'NHL forwards';
    const state = pdState();
    const lg = teams.find((r) => r.group === group && r.state === state && r.side === 'for');
    if (!lg || !p.rows.length) return SJ.message(el, 'Not enough shots to compare.');
    const xgF = useAdj() ? 'xg' : 'xgRaw';
    const mine = (z, get) => p.rows.filter((s) => s.zone === z).reduce((t, s) => t + get(s), 0);
    const tot = (get) => p.rows.reduce((t, s) => t + get(s), 0);
    const zones = [
      ['inner', 'Inner slot', (f) => lg[f + 'Inner']],
      ['slot', 'Rest of the slot', (f) => lg[f + 'Slot'] - lg[f + 'Inner']],
      ['outside', 'Outside the slot', (f) => lg[f] - lg[f + 'Slot']],
    ];
    const rows = zones.map(([z, name, lgGet]) => ({
      name,
      me: (100 * mine(z, () => 1)) / p.rows.length, lg: (100 * lgGet('att')) / lg.att,
      meXg: (100 * mine(z, xgOf)) / tot(xgOf), lgXg: (100 * lgGet(xgF)) / lg[xgF], n: mine(z, () => 1),
    }));
    const wrap = document.createElement('div');
    wrap.className = 'sj-mix';
    const key = document.createElement('div');
    key.className = 'sj-legend';
    for (const [cls, text] of [['sj-mix-me', 'This skater'], ['sj-mix-lg', `${group}, same strength`]]) {
      const s = document.createElement('span');
      const i = document.createElement('i');
      i.className = `sj-sw ${cls}`;
      s.append(i, text);
      key.append(s);
    }
    el.replaceChildren(key, wrap, credit());
    const tip = SJ.makeTip(el);
    for (const r of rows) {
      const row = document.createElement('div');
      row.className = 'sj-mix-row';
      const name = document.createElement('span');
      name.className = 'sj-mix-name';
      name.textContent = r.name;
      const bars = document.createElement('span');
      bars.className = 'sj-mix-bars';
      for (const [v, cls] of [[r.me, 'sj-mix-me'], [r.lg, 'sj-mix-lg']]) {
        const b = document.createElement('i');
        b.className = cls;
        b.style.width = `${Math.max(0.5, v)}%`;
        bars.append(b);
      }
      row.append(name, bars);
      const show = (ev) => {
        const [px, py] = d3.pointer(ev, el);
        tip.show([r.name, `This skater: ${r.me.toFixed(0)}% of attempts (${r.n}), ${r.meXg.toFixed(0)}% of xG`, `${group}: ${r.lg.toFixed(0)}% of attempts, ${r.lgXg.toFixed(0)}% of xG`], px, py);
      };
      row.addEventListener('pointermove', show);
      row.addEventListener('pointerdown', show);
      row.addEventListener('pointerleave', () => tip.hide());
      wrap.append(row);
    }
  });

  // On the ice vs on the bench, 5-on-5, in the games with NHL shift data (a shift chart or a time-on-ice report).
  const onIceMaps = () => {
    const season = shownSeason();
    const shots = seasonRowsOf('shots', season);
    const games = seasonRowsOf('shotGames', season);
    const grids = seasonRowsOf('shotGrid', season);
    if ([shots, games, grids].includes('loading')) return 'loading';
    const sg = sjSeason.data(season === currentSeason() ? 'skaterGames' : 'skaterGamesArchive');
    if (sg.status === 'loading') return 'loading';
    const id = SJ.selectedPlayerId();
    if (!id && SJ.playerPending()) return 'loading';
    if (!shots || !games || !grids || sg.status !== 'ok' || !id) return null;
    const metric = SJ.pressed('pdonmetric', 'att');
    const adj = useAdj();
    const key = ['on', season, id, metric, adj].join('|');
    const hit = memo.get(key);
    if (hit && hit.src === shots) return hit.out;
    const covered = new Set(games.filter((g) => g.shifts === 1).map((g) => g.gameId));
    const teamMin = games.filter((g) => covered.has(g.gameId)).reduce((t, g) => t + (g.toi5V5 || 0), 0) / 60;
    const onMin = sg.data.filter((r) => r.season === season && r.playerId === id && r.situation === '5on5' && covered.has(r.gameId)).reduce((t, r) => t + (r.icetime || 0), 0) / 60;
    const ev = shots.filter((s) => s.state === '5v5' && covered.has(s.gameId) && s.onIce);
    const weight = metric === 'att' ? () => 1 : xgOf;
    const lg = grids.find((r) => r.state === '5v5' && r.metric === 'att');
    const lgValues = lg && gridValues(lg);
    if (!lgValues) return null;
    const geo = geometry(lg, lgValues);
    const out = { covered: covered.size, of: games.length, onMin, offMin: teamMin - onMin, metric };
    for (const side of ['for', 'against']) {
      const mine = ev.filter((s) => (side === 'for') === (s.sharks === 1));
      const on = mine.filter((s) => s.onIce.split(' ').includes(id));
      const off = mine.filter((s) => !s.onIce.split(' ').includes(id));
      out[side] = {
        geo, on: smooth(on, weight, out.onMin, geo), off: smooth(off, weight, out.offMin, geo),
        onRate: (on.reduce((t, s) => t + weight(s), 0) / out.onMin) * 60, offRate: (off.reduce((t, s) => t + weight(s), 0) / out.offMin) * 60,
      };
    }
    const diffs = [];
    for (const side of ['for', 'against']) out[side].on.forEach((v, k) => diffs.push(Math.abs(v - out[side].off[k])));
    out.scale = Math.max(quantile(diffs, 0.99), 1e-6);
    memo.set(key, { src: shots, out });
    return out;
  };
  sjSeason.draw('pdOnIceMap', (el) => {
    const side = el.dataset.side;
    const m = onIceMaps();
    if (m === 'loading') return;
    el.classList.remove('dash-skeleton');
    if (!m) return SJ.message(el, "Shot data didn't load.");
    if (!(m.onMin >= 20) || !(m.offMin > 0)) return SJ.message(el, 'Fewer than 20 minutes at 5-on-5 in the games with NHL shift data.');
    const d = m[side];
    const svg = rinkSvg(el, `${side === 'for' ? 'Sharks shots' : 'Shots against'} with this skater on the ice minus on the bench, 5-on-5`);
    drawExcess(svg, d.geo, d.on, d.off, m.scale, side);
    drawRink(svg);
    el.replaceChildren(svg, credit());
    const tip = SJ.makeTip(el);
    const dp = m.metric === 'att' ? 2 : 3;
    const show = (ev) => {
      const [x, y] = ftFromPointer(ev, svg);
      const k = cellAt(d.geo, x, y);
      if (k < 0) return tip.hide();
      const [px, py] = d3.pointer(ev, el);
      tip.show([
        `${side === 'for' ? 'Sharks shots' : 'Shots against'} · ${ZONE_NAME[zoneAt(x, y)]}`,
        `On the ice: ${d.on[k].toFixed(dp)} · on the bench: ${d.off[k].toFixed(dp)} per 60 per 100 sq ft (${pctVs(d.on[k], d.off[k])})`,
        `Whole map: ${d.onRate.toFixed(dp - 1)} vs ${d.offRate.toFixed(dp - 1)} ${unit(m.metric)} per 60`,
        `${Math.round(m.onMin)} min on, ${Math.round(m.offMin)} min off, in ${m.covered} of ${m.of} games`,
      ], px, py);
    };
    svg.addEventListener('pointermove', show);
    svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointerleave', () => tip.hide());
  });
  sjSeason.calc('onIceCoverage', {
    title: 'Games and minutes behind the on-ice maps',
    description: "For each Sharks skater, the games of the shown season with NHL shift data, from a shift chart or a time-on-ice report (the on-ice maps use only those), and the skater's 5-on-5 minutes on the ice and on the bench in them, from MoneyPuck's game logs.",
    inputs: ['shotGames', 'shotGamesArchive', 'skaterGames', 'skaterGamesArchive', 'games'],
    fn: (gNow, gPast, sNow, sPast, gamesNow) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const games = gNow.concat(gPast).filter((g) => g.season === season);
      const covered = new Set(games.filter((g) => g.shifts === 1).map((g) => g.gameId));
      const teamMin = games.filter((g) => covered.has(g.gameId)).reduce((t, g) => t + (g.toi5V5 || 0), 0) / 60;
      const on = new Map();
      for (const r of sNow.concat(sPast)) {
        if (r.season === season && r.situation === '5on5' && covered.has(r.gameId)) on.set(r.playerId, (on.get(r.playerId) || 0) + (r.icetime || 0) / 60);
      }
      return [...on].map(([playerId, m]) => ({ playerId, covered: covered.size, games: games.length, onMin: Math.round(m), offMin: Math.round(teamMin - m) }));
    },
  });
  sjSeason.draw('pdOnIceNote', (el) => {
    const d = SJ.loaded(el, 'onIceCoverage');
    if (!d || SJ.playerPending()) return;
    const id = SJ.selectedPlayerId();
    const r = d.status === 'ok' && Array.isArray(d.data) ? d.data.find((x) => x.playerId === id) : null;
    if (!r) { el.textContent = ''; return; }
    const part = (f) => SJ.markSpan('onIceCoverage', f, `playerId=${encodeURIComponent(id)}`, String(r[f]));
    el.replaceChildren('From the ', part('covered'), ' of ', part('games'), ' games with NHL shift data', r.covered < r.games ? ' (the NHL has published none for the others)' : '',
      ': ', part('onMin'), ' minutes at 5-on-5 with this skater on the ice, ', part('offMin'),
      ' on the bench. On offence, teal means more Sharks shots with this skater on; on defence, red means more shots against. One skater\'s on-ice map is noisy: read only large areas.');
  });

  // ----- Goalies tab: the shots each goalie faced -----
  const goalieList = () => {
    const season = shownSeason();
    const shots = seasonRowsOf('shots', season);
    if (shots === 'loading') return 'loading';
    const gs = sjSeason.data('goalieStats');
    if (!shots || gs.status !== 'ok' || !Array.isArray(gs.data)) return null;
    const faced = new Map();
    for (const s of shots) if (s.goalie) faced.set(s.goalie, (faced.get(s.goalie) || 0) + 1);
    return { season, shots, goalies: gs.data.filter((g) => faced.has(g.playerId)).sort((a, b) => faced.get(b.playerId) - faced.get(a.playerId)) };
  };
  let chosenGoalie = null;
  sjSeason.draw('goalieShotPick', (sel) => {
    const l = goalieList();
    if (l === 'loading') { sel.replaceChildren(new Option('Loading…', '')); return; }
    if (!l || !l.goalies.length) { sel.replaceChildren(new Option('No shots faced', '')); return; }
    if (!l.goalies.some((g) => g.playerId === chosenGoalie)) chosenGoalie = l.goalies[0].playerId;
    sel.replaceChildren(...l.goalies.map((g) => new Option(g.name, g.playerId, false, g.playerId === chosenGoalie)));
    if (!sel.dataset.wired) {
      sel.dataset.wired = '1';
      sel.addEventListener('change', () => { chosenGoalie = sel.value; sjSeason.draw('goalieShotMap'); });
    }
  });
  sjSeason.draw('goalieShotMap', (el) => {
    const l = goalieList();
    if (l === 'loading') return;
    el.classList.remove('dash-skeleton');
    if (!l) return SJ.message(el, "Shot data didn't load.");
    const g = l.goalies.find((x) => x.playerId === chosenGoalie) ?? l.goalies[0];
    if (!g) return SJ.message(el, 'No shots faced yet.');
    const rows = l.shots.filter((s) => s.goalie === g.playerId);
    const goals = rows.filter((s) => s.event === 'GOAL').length;
    const xg = rows.reduce((t, s) => t + s.xg, 0);
    dotMap(el, rows, { label: `${g.name}: ${rows.length} unblocked shots faced, ${goals} goals on ${xg.toFixed(1)} expected`, tone: '--sj-bad', info: gameInfo(l.season) });
  });

  // The segmented controls these drawings listen to.
  window.sjSegDraws = Object.assign(window.sjSegDraws || {}, {
    shotst: ['shotMap', 'shotLegend', 'slotRows'],
    shotmetric: ['shotMap', 'shotLegend'],
    shotspan: ['shotMap', 'shotLegend'],
    pdshotst: ['pdShotMap', 'pdShotMix'],
    pdonmetric: ['pdOnIceMap'],
  });
  // Shared with mix.js.
  window.sjShot = { shownSeason, seasonRowsOf };
