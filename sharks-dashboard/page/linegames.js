  // ===== Lines tab: the picked line or pairing game by game =====
  // Each game the unit played together at 5-on-5 (from both teams' NHL shift charts), as its xGF% in that game, sized by
  // its minutes together, with its rolling xGF% over its last few games together. It follows the chance-quality picker.
  // Members of different lines overlap for a few seconds at line changes, so most units turn up for a moment in games
  // they didn't play as a unit: a game counts only with MIN_GAME minutes or more together.
  const SJ = window.sj;
  const S = window.sjSeason;
  const { DASH, makeTip, message, markSpan } = SJ;
  // Games together pooled in the rolling share: a line plays fewer games together than the team plays, so fewer than 10.
  const SPAN = 5;
  const MIN_GAME = 3;
  // The rolling line is dashed across a stretch this many Sharks games or more between games together.
  const GAP = 10;
  Object.assign(SJ.KIND, {
    lgN: 'int', lgSeasonN: 'int', lgShortN: 'int', lgShortMin: 'dec1', lgMin: 'dec1', lgXgF: 'dec2', lgXgA: 'dec2', lgGF: 'int', lgGA: 'int', lgRollN: 'int', lgMatch: 'text',
  });
  const seasonOf = (gamesNow) => String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
  const round = (x, dp) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);
  const share = (f, a) => (f + a > 0 ? (100 * f) / (f + a) : null);

  S.calc('unitGames', {
    title: 'Line and pairing games',
    description: `Each Sharks forward line and defence pairing (MoneyPuck's), game by game at 5-on-5 from both teams' NHL shift charts: its minutes together in each game (every second its members were all on the ice at 5-on-5), the expected goals and goals for and against in that time, its xGF% in the game, and its rolling xGF% over its last ${SPAN} games together (expected goals for over for plus against, pooled across those games; fewer before its ${SPAN}th game). A game counts only with ${MIN_GAME}+ minutes together: lgShortN and lgShortMin are the unit's games with less (mostly a few seconds' overlap at line changes) and their minutes, left out. lgN is the Sharks' game number in the season, and lgSeasonN the Sharks' games so far. Expected goals follow the Adjusted/Raw switch; Adjusted here means flurry-discounted.`,
    inputs: ['lineGames', 'lineGamesArchive', 'games', 'gamesArchive'],
    fn: (lgNow, lgPast, gamesNow, gamesPast) => {
      const season = seasonOf(gamesNow);
      const adj = dash.params().xg === 'adj';
      const F = adj ? 'xgF' : 'xgRawF';
      const A = adj ? 'xgA' : 'xgRawA';
      // The Sharks' games in order, with the final score (MoneyPuck's all-situations row, shootout goals left out).
      const finals = gamesNow.concat(gamesPast).filter((g) => g.season === season && g.situation === 'all')
        .sort((a, b) => (a.gameDate < b.gameDate ? -1 : a.gameDate > b.gameDate ? 1 : a.gameId < b.gameId ? -1 : 1));
      const game = new Map(finals.map((g, i) => [String(g.gameId), { ...g, n: i + 1 }]));
      const byUnit = new Map();
      for (const r of lgNow.concat(lgPast)) {
        if (r.season !== season || !game.has(String(r.gameId))) continue;
        if (!byUnit.has(r.lineId)) byUnit.set(r.lineId, []);
        byUnit.get(r.lineId).push(r);
      }
      const out = [];
      for (const [lineId, all] of byUnit) {
        all.sort((a, b) => game.get(String(a.gameId)).n - game.get(String(b.gameId)).n);
        const list = all.filter((r) => r.minutes >= MIN_GAME);
        const short = all.filter((r) => r.minutes < MIN_GAME);
        const shortMin = round(short.reduce((t, r) => t + r.minutes, 0), 2);
        list.forEach((r, i) => {
          const g = game.get(String(r.gameId));
          const win = list.slice(Math.max(0, i - SPAN + 1), i + 1);
          const wf = win.reduce((t, w) => t + w[F], 0);
          const wa = win.reduce((t, w) => t + w[A], 0);
          const gf = g.goalsFor;
          const ga = g.goalsAgainst;
          out.push({
            rowId: `${lineId}:${r.gameId}`,
            lineId,
            unit: r.unit,
            gameId: String(r.gameId),
            lgN: g.n,
            lgSeasonN: finals.length,
            lgShortN: short.length,
            lgShortMin: shortMin,
            date: g.gameDate,
            lgMatch: `${g.homeAway === 'home' ? 'vs' : 'at'} ${g.opponent}`,
            result: gf == null ? '' : gf > ga ? `W ${gf}–${ga}` : gf < ga ? `L ${gf}–${ga}` : `SO ${gf}–${ga}`,
            lgMin: r.minutes,
            lgXgF: r[F],
            lgXgA: r[A],
            lgGF: r.gF,
            lgGA: r.gA,
            xgf: round(share(r[F], r[A]), 1),
            xgfRoll: round(share(wf, wa), 1),
            lgRollN: win.length,
          });
        });
      }
      return out;
    },
  });

  // ----- The unit the chance-quality picker shows (danger.js) -----
  const unit = () => (window.sjDangerUnit ? window.sjDangerUnit() : null);
  const gameRows = () => {
    const d = S.data('unitGames');
    return d.status === 'ok' && Array.isArray(d.data) ? d.data : null;
  };
  const gamesOf = (u) => (gameRows() || []).filter((r) => r.lineId === u.lineId);
  const where = (r) => `rowId=${encodeURIComponent(r.rowId)}`;
  const totals = (list) => {
    const f = list.reduce((t, r) => t + r.lgXgF, 0);
    const a = list.reduce((t, r) => t + r.lgXgA, 0);
    return { f, a, min: list.reduce((t, r) => t + r.lgMin, 0), xgf: share(f, a) };
  };

  S.draw('lgTitle', (el) => {
    const u = unit();
    el.textContent = u ? `${SJ.unitName(u)}, game by game` : 'Game by game';
  });
  S.draw('lgCount', (el) => {
    const u = unit();
    const list = u ? gamesOf(u) : [];
    el.textContent = list.length ? `· ${list.length} game${list.length === 1 ? '' : 's'} together` : '';
  });
  S.draw('lgSummary', (el) => {
    const u = unit();
    const list = u ? gamesOf(u) : [];
    if (!list.length) { el.textContent = ''; return; }
    const n = list.length;
    const all = totals(list);
    const last = list[n - 1];
    const strong = (v) => Object.assign(document.createElement('strong'), { textContent: v == null ? DASH : v.toFixed(1) });
    const parts = [`Over its ${n} game${n === 1 ? '' : 's'} together (${Math.round(all.min)} minutes), xGF% `, strong(all.xgf), '.'];
    if (n > SPAN) parts.push(` Its last ${SPAN} games together, through game ${last.lgN}: `, strong(last.xgfRoll), '.');
    const k = last.lgShortN;
    if (k) parts.push(` Left out: ${k} game${k === 1 ? '' : 's'} with under ${MIN_GAME} minutes together (${last.lgShortMin.toFixed(1)} minutes in all).`);
    el.replaceChildren(...parts);
  });

  S.draw('lgChart', (el) => {
    const d = SJ.loaded(el, 'unitGames');
    if (!d) return;
    if (d.status !== 'ok' || !Array.isArray(d.data)) return message(el, "The line games didn't load.");
    const u = unit();
    if (!u) return message(el, 'Pick a line or pairing above to see its games.');
    const rows = gamesOf(u);
    if (!rows.length) return message(el, `${SJ.unitName(u)} never had ${MIN_GAME} or more minutes together at 5-on-5 in a game.`);
    const N = Math.max(rows[0].lgSeasonN, 2);
    const W = el.clientWidth || 640;
    const narrow = W < 480;
    const H = narrow ? 230 : 260;
    const m = { top: 12, right: 62, bottom: 28, left: 42 };
    const x = d3.scaleLinear().domain([1, N]).range([m.left + 6, W - m.right]);
    const y = d3.scaleLinear().domain([0, 100]).range([H - m.bottom, m.top]);
    // Dot area for minutes together: one scale for every unit of the season, so dots compare across units.
    const maxMin = Math.max(15, d3.max(gameRows(), (r) => r.lgMin) ?? 15);
    const r = d3.scaleSqrt().domain([0, maxMin]).range([0, narrow ? 9 : 11]);
    const rad = (g) => Math.max(4, r(g.lgMin));
    const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H)
      .attr('role', 'img')
      .attr('aria-label', `${SJ.unitName(u)}: 5-on-5 expected-goal share in each of its ${rows.length} games together, sized by minutes together, with its ${SPAN}-game rolling share`);
    svg.append('g').attr('class', 'sj-grid').selectAll('line').data([0, 25, 75, 100]).join('line')
      .attr('x1', m.left).attr('x2', W - m.right).attr('y1', (v) => y(v)).attr('y2', (v) => y(v));
    svg.append('line').attr('class', 'sj-ref').attr('x1', m.left).attr('x2', W - m.right).attr('y1', y(50)).attr('y2', y(50));
    const nt = Math.min(N, narrow ? 5 : 10);
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(0,${H - m.bottom})`)
      .call(d3.axisBottom(x).tickValues(x.ticks(nt).filter(Number.isInteger)).tickFormat(d3.format('d')).tickSizeOuter(0));
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(${m.left},0)`)
      .call(d3.axisLeft(y).tickValues([0, 25, 50, 75, 100]).tickFormat((v) => `${v}%`).tickSize(0).tickPadding(8))
      .call((g) => g.select('.domain').remove());
    const shown = rows.filter((g) => g.xgf != null);
    // Bigger dots first, so a small one is never hidden under a big one.
    svg.append('g').selectAll('circle').data([...shown].sort((a, b) => b.lgMin - a.lgMin)).join('circle')
      .attr('class', 'sj-lg-dot')
      .attr('cx', (g) => x(g.lgN)).attr('cy', (g) => y(g.xgf)).attr('r', rad);
    // Solid between games close together; dashed across a long stretch apart, so it never reads as a trend
    // through games the unit didn't play together.
    const rolled = rows.filter((g) => g.xgfRoll != null);
    const runs = [];
    const jumps = [];
    rolled.forEach((g, i) => {
      const prev = rolled[i - 1];
      if (prev && g.lgN - prev.lgN >= GAP) jumps.push([prev, g]);
      if (!prev || g.lgN - prev.lgN >= GAP) runs.push([]);
      runs[runs.length - 1].push(g);
    });
    const line = d3.line().x((g) => x(g.lgN)).y((g) => y(g.xgfRoll));
    svg.append('g').selectAll('path').data(jumps).join('path').attr('d', line)
      .style('fill', 'none').style('stroke', 'var(--sj-shark)').style('stroke-width', 1.5).style('stroke-dasharray', '3 4');
    svg.append('g').selectAll('path').data(runs.filter((r) => r.length > 1)).join('path').attr('d', line)
      .style('fill', 'none').style('stroke', 'var(--sj-shark)')
      .style('stroke-width', 2.5).style('stroke-linejoin', 'round').style('stroke-linecap', 'round');
    svg.append('g').selectAll('circle').data(runs.filter((r) => r.length === 1 && rolled.length > 1).map((r) => r[0])).join('circle')
      .attr('cx', (g) => x(g.lgN)).attr('cy', (g) => y(g.xgfRoll)).attr('r', 2.5).style('fill', 'var(--sj-shark)');
    const last = rows[rows.length - 1];
    if (last.xgfRoll != null) {
      const ly = y(last.xgfRoll);
      svg.append('circle').attr('cx', x(last.lgN)).attr('cy', ly).attr('r', 4)
        .style('fill', 'var(--sj-shark)').style('stroke', 'var(--color-bg)').style('stroke-width', 2);
      svg.append('line').attr('x1', x(last.lgN) + 8).attr('x2', x(last.lgN) + 16).attr('y1', ly).attr('y2', ly)
        .style('stroke', 'var(--sj-shark)').style('stroke-width', 2).style('stroke-linecap', 'round');
      svg.append('text').attr('class', 'sj-endlabel').attr('x', x(last.lgN) + 19).attr('y', ly).attr('dy', '0.35em')
        .text(`${last.xgfRoll.toFixed(1)}%`);
    }
    const ring = svg.append('circle').attr('class', 'sj-lg-hover').attr('visibility', 'hidden');
    const guide = svg.append('line').attr('y1', m.top).attr('y2', H - m.bottom)
      .style('stroke', 'var(--cds-chart-axis)').attr('visibility', 'hidden');
    el.replaceChildren(svg.node());
    const tip = makeTip(el);
    const day = (v) => d3.utcFormat('%b %-d')(new Date(`${v}T00:00:00Z`));
    svg.append('rect').attr('x', m.left).attr('y', m.top).attr('width', Math.max(0, W - m.left - m.right)).attr('height', H - m.top - m.bottom)
      .style('fill', 'transparent')
      .on('pointermove pointerdown', (ev) => {
        const [px] = d3.pointer(ev);
        const g = rows.reduce((best, c) => (Math.abs(x(c.lgN) - px) < Math.abs(x(best.lgN) - px) ? c : best), rows[0]);
        guide.attr('x1', x(g.lgN)).attr('x2', x(g.lgN)).attr('visibility', 'visible');
        if (g.xgf != null) ring.attr('cx', x(g.lgN)).attr('cy', y(g.xgf)).attr('r', rad(g) + 3).attr('visibility', 'visible');
        else ring.attr('visibility', 'hidden');
        tip.show([
          `Game ${g.lgN} · ${day(g.date)} ${g.lgMatch}${g.result ? ` · ${g.result}` : ''}`,
          `${g.lgMin.toFixed(1)} minutes together at 5-on-5`,
          g.xgf == null ? 'No unblocked attempts either way while together' : `xGF% ${g.xgf.toFixed(1)} · xG ${g.lgXgF.toFixed(2)} for, ${g.lgXgA.toFixed(2)} against`,
          `Goals while together: ${g.lgGF} for, ${g.lgGA} against`,
          g.xgfRoll == null ? '' : `Rolling xGF% ${g.xgfRoll.toFixed(1)} (last ${g.lgRollN} game${g.lgRollN === 1 ? '' : 's'} together)`,
        ].filter(Boolean), x(g.lgN), g.xgf == null ? y(50) : y(g.xgf));
      })
      .on('pointerleave', () => { guide.attr('visibility', 'hidden'); ring.attr('visibility', 'hidden'); tip.hide(); });
  });

  S.draw('lgRows', (tbody) => {
    const d = SJ.loaded(tbody, 'unitGames');
    if (!d) return;
    const u = unit();
    const rows = u ? gamesOf(u) : [];
    SJ.fillRows(tbody, rows, 'rowId', gameRows() ? (u ? `${SJ.unitName(u)} never had ${MIN_GAME} or more minutes together at 5-on-5 in a game.` : 'Pick a line or pairing above.') : "The line games didn't load.",
      (td, f, r) => {
        if (f === 'xgf' || f === 'xgfRoll' || f === 'lgMin') td.replaceChildren(markSpan('unitGames', f, where(r), td.textContent));
      });
  });

  const DRAWS = ['lgTitle', 'lgCount', 'lgSummary', 'lgChart', 'lgRows'];
  window.sjLineDraws = (window.sjLineDraws || []).concat(DRAWS);
  window.sjDangerDraws = (window.sjDangerDraws || []).concat(DRAWS);
