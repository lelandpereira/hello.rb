  // ===== Shots tab: how the chances start (rebound, rush, off a faceoff, other in-zone) and shot types =====
  // Classes come from build_data.py (shot_class): one per 5-on-5 unblocked attempt, tested in that order.
  const SJ = window.sj;
  const SH = window.sjShot;
  const CLS = [['Reb', 'Rebound', 'Rebound'], ['Rush', 'Rush', 'Rush'], ['Fo', 'Faceoff', 'Off a faceoff'], ['Rest', 'Other', 'Other in-zone']];
  const TYPES = [['Wrist', 'Wrist'], ['Snap', 'Snap'], ['Slap', 'Slap'], ['Back', 'Backhand'], ['Tip', 'Tip or deflection'], ['Wrap', 'Wraparound']];
  Object.assign(SJ.KIND, {
    sog: 'int',
    a60All: 'dec1', a60Reb: 'dec1', a60Rush: 'dec1', a60Fo: 'dec1', a60Rest: 'dec1',
    x60All: 'dec2', x60Reb: 'dec2', x60Rush: 'dec2', x60Fo: 'dec2', x60Rest: 'dec2',
  });
  const seasonOf = (gamesNow) => String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
  const xgKey = () => (dash.params().xg === 'adj' ? 'xg' : 'xgRaw');
  const credit = () => {
    const p = document.createElement('p');
    p.className = 'sj-credit';
    p.textContent = 'Data: MoneyPuck.com';
    return p;
  };
  const r1 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
  const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
  // Goals an average finisher scores on n shots 90% of the time (exact binomial, 5th to 95th percentile), as rates.
  const luck = (n, p) => {
    if (!(n > 0) || !(p > 0 && p < 1)) return null;
    let pmf = Math.pow(1 - p, n);
    let cdf = pmf;
    let lo = null;
    for (let k = 0; k <= n; k++) {
      if (k > 0) { pmf *= ((n - k + 1) / k) * (p / (1 - p)); cdf += pmf; }
      if (lo == null && cdf >= 0.05) lo = k;
      if (cdf >= 0.95) return [lo / n, k / n];
    }
    return [lo / n, 1];
  };

  // ----- The class mix, for and against, with NHL ranks -----
  sjSeason.calc('shotMix', {
    title: 'How 5-on-5 chances start: class mix for and against, with NHL ranks',
    description: "For the Sharks and every NHL team at 5-on-5: each class's share of the team's unblocked attempts and expected goals, its expected goals per 60, and the Sharks' rank (1st = largest). Shooting % (Sharks shots) and save % (shots against) are goals on shots on goal for that class; the luck range is the 5th to 95th percentile an average finisher or goalie reaches on the same number of shots at the NHL rate for the class (exact binomial). Expected goals follow the Adjusted/Raw switch; Adjusted here means flurry-discounted.",
    inputs: ['shotTeams', 'shotTeamsArchive', 'games'],
    fn: (teamsNow, teamsPast, gamesNow) => {
      const season = seasonOf(gamesNow);
      const xg = xgKey();
      const rows = teamsNow.concat(teamsPast).filter((r) => r.season === season && r.state === '5v5' && r.group.length === 3 && r.minutes > 0);
      const lgFor = rows.filter((r) => r.side === 'for');
      const out = [];
      for (const side of ['for', 'against']) {
        const teams = rows.filter((r) => r.side === side);
        const sj = teams.find((r) => r.group === 'SJS');
        if (!sj) continue;
        for (const [, c, name] of CLS) {
          const share = (r, f) => (r[f] > 0 ? (100 * r[f + c]) / r[f] : null);
          const per60 = (r) => (r[xg + c] / r.minutes) * 60;
          const sum = (f) => lgFor.reduce((t, r) => t + (r[f] || 0), 0);
          const rank = (get) => 1 + teams.filter((r) => get(r) > get(sj) + 1e-9).length;
          const p = sum('sog' + c) > 0 ? sum('goals' + c) / sum('sog' + c) : null;
          const n = sj['sog' + c] || 0;
          const fin = n > 0 ? sj['goals' + c] / n : null;
          const band = p == null ? null : luck(n, p);
          // Shooting % for the Sharks' shots; save % (1 - goals on shots on goal) for shots against.
          const asPct = (v) => (v == null ? null : side === 'for' ? 100 * v : 100 - 100 * v);
          const lo = band ? Math.min(asPct(band[0]), asPct(band[1])) : null;
          const hi = band ? Math.max(asPct(band[0]), asPct(band[1])) : null;
          const finPct = r1(asPct(fin));
          out.push({
            rowId: `${side}|${c}`, side, cls: c, teams: teams.length,
            label: `${name}, ${side === 'for' ? 'Sharks shots' : 'shots against'}`,
            attShare: r1(share(sj, 'att')), attShareLg: r1((100 * sum('att' + c)) / sum('att')), attShareRank: rank((r) => share(r, 'att')),
            xgShare: r1(share(sj, xg)), xgShareLg: r1((100 * sum(xg + c)) / sum(xg)), xgShareRank: rank((r) => share(r, xg)),
            xg60: r2(per60(sj)), xg60Lg: r2((sum(xg + c) / sum('minutes')) * 60), xg60Rank: rank(per60),
            sog: n, goals: sj['goals' + c] || 0, finPct, finPctLg: r1(asPct(p)),
            finRange: band ? `${lo.toFixed(1)}–${hi.toFixed(1)}` : null, finLo: lo, finHi: hi,
          });
        }
      }
      return out;
    },
  });
  sjSeason.draw('mixRows', (tbody) => {
    const d = SJ.loaded(tbody, 'shotMix');
    if (!d) return;
    const rows = d.status === 'ok' && Array.isArray(d.data) ? d.data : [];
    SJ.fillRows(tbody, rows, 'rowId', d.status === 'ok' ? 'No 5-on-5 shots yet.' : "Shot data didn't load.", (td, f, r) => {
      if (f === 'xg60Rank' && r[f] != null) {
        const t = (r.teams + 1 - 2 * r[f]) / (r.teams - 1); // 1st = most: good on offence, bad on defence
        SJ.shade(td, r.side === 'for' ? t : -t);
      }
      // Higher is better for both shooting % and save %; shade only what lies outside the luck range.
      if (f === 'finPct' && r.finPct != null && r.finLo != null) {
        if (r.finPct > r.finHi) SJ.shade(td, 0.6);
        else if (r.finPct < r.finLo) SJ.shade(td, -0.6);
      }
    });
  });
  sjSeason.draw('mixLede', (el) => {
    const d = SJ.loaded(el, 'shotMix');
    if (!d) return;
    const rows = d.status === 'ok' && Array.isArray(d.data) ? d.data : [];
    const get = (side, c) => rows.find((r) => r.rowId === `${side}|${c}`);
    const fr = get('for', 'Rebound');
    const fu = get('for', 'Rush');
    const ar = get('against', 'Rebound');
    const au = get('against', 'Rush');
    if (!fr || !fu || !ar || !au) { el.textContent = ''; return; }
    const part = (r, f) => SJ.markSpan('shotMix', f, `rowId=${encodeURIComponent(r.rowId)}`, SJ.fmt(f, r[f]));
    el.replaceChildren(
      'At 5-on-5, rebounds make up ', part(fr, 'xgShare'), '% of the Sharks\' expected goals (NHL ', part(fr, 'xgShareLg'), '%) and rushes ',
      part(fu, 'xgShare'), '% (NHL ', part(fu, 'xgShareLg'), '%). Against them, rebounds make up ', part(ar, 'xgShare'), '% and rushes ',
      part(au, 'xgShare'), '%.',
    );
  });

  // ----- Rolling rush and rebound share of expected goals -----
  sjSeason.calc('mixTrend', {
    title: 'Rush and rebound share of 5-on-5 expected goals, 10-game rolling',
    description: "For each Sharks game of the shown season, the share of the Sharks' 5-on-5 expected goals, for and against, that came from rebounds and from rushes over that game and the nine before it. Empty for the first nine games. Expected goals follow the Adjusted/Raw switch (Adjusted = flurry-discounted).",
    inputs: ['shotGames', 'shotGamesArchive', 'games'],
    fn: (gNow, gPast, gamesNow) => {
      const season = seasonOf(gamesNow);
      const xg = xgKey();
      const games = gNow.concat(gPast).filter((g) => g.season === season).sort((a, b) => a.gameDate.localeCompare(b.gameDate));
      return games.map((g, i) => {
        const win = games.slice(Math.max(0, i - 9), i + 1);
        const sum = (f) => win.reduce((t, w) => t + (w[f] || 0), 0);
        const share = (side, c) => (i >= 9 && sum(xg + side) > 0 ? r1((100 * sum(xg + side + c)) / sum(xg + side)) : null);
        return {
          rowId: g.gameId, n: i + 1, gameDate: g.gameDate, opponent: g.opponent,
          rebFor: share('F', 'Rebound'), rushFor: share('F', 'Rush'), rebAgainst: share('A', 'Rebound'), rushAgainst: share('A', 'Rush'),
          xgFor10: i >= 9 ? r1(sum(xg + 'F')) : null, xgAgainst10: i >= 9 ? r1(sum(xg + 'A')) : null,
        };
      });
    },
  });
  const leagueShare = (season, c) => {
    const teams = SH.seasonRowsOf('shotTeams', season);
    if (!Array.isArray(teams)) return null;
    const xg = xgKey();
    const lg = teams.filter((r) => r.state === '5v5' && r.side === 'for' && r.group.length === 3);
    const tot = lg.reduce((t, r) => t + (r[xg] || 0), 0);
    return tot > 0 ? (100 * lg.reduce((t, r) => t + (r[xg + c] || 0), 0)) / tot : null;
  };
  const LINES = [['reb', 'Rebound', 'Rebounds', '--sj-orange'], ['rush', 'Rush', 'Rushes', '--sj-slate']];
  sjSeason.draw('mixTrend', (el) => {
    const d = SJ.loaded(el, 'mixTrend');
    if (!d) return;
    const side = el.dataset.side;
    const suf = side === 'for' ? 'For' : 'Against';
    const all = d.status === 'ok' && Array.isArray(d.data) ? d.data : null;
    if (!all) return SJ.message(el, "Shot data didn't load.");
    const rows = all.filter((r) => r[`reb${suf}`] != null);
    if (!rows.length) return SJ.message(el, 'Fewer than 10 games so far.');
    const season = SH.shownSeason();
    const ref = Object.fromEntries(LINES.map(([k, c]) => [k, leagueShare(season, c)]));
    const W = el.clientWidth || 480;
    const H = 220;
    const m = { top: 12, right: 58, bottom: 26, left: 36 };
    const x = d3.scaleLinear().domain(rows.length > 1 ? d3.extent(rows, (r) => r.n) : [rows[0].n - 1, rows[0].n]).range([m.left, W - m.right]);
    // One scale for both charts (for and against), so the two read against each other.
    const top = d3.max([...rows.flatMap((r) => LINES.flatMap(([k]) => [r[k + 'For'], r[k + 'Against']])), ...Object.values(ref).filter((v) => v != null)]);
    const yEnd = Math.max(20, Math.ceil((top * 1.05) / 5) * 5);
    const yTicks = d3.range(0, yEnd + 0.1, yEnd > 30 ? 10 : 5);
    const y = d3.scaleLinear().domain([0, yEnd]).range([H - m.bottom, m.top]);
    const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H).attr('role', 'img')
      .attr('aria-label', `${side === 'for' ? 'Sharks shots' : 'Shots against the Sharks'}: share of 5-on-5 expected goals from rebounds and rushes, 10-game rolling, with the NHL season average dashed`);
    svg.append('g').attr('class', 'sj-grid').selectAll('line').data(yTicks).join('line')
      .attr('x1', m.left).attr('x2', W - m.right).attr('y1', (v) => y(v)).attr('y2', (v) => y(v));
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(0,${H - m.bottom})`)
      .call(d3.axisBottom(x).ticks(W < 420 ? 4 : 8).tickFormat(d3.format('d')).tickSizeOuter(0));
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(${m.left},0)`)
      .call(d3.axisLeft(y).tickValues(yTicks).tickFormat((v) => `${v}%`).tickSize(0).tickPadding(6))
      .call((g) => g.select('.domain').remove());
    const last = rows[rows.length - 1];
    const ends = [];
    for (const [k, , name, color] of LINES) {
      if (ref[k] != null) {
        svg.append('line').attr('x1', m.left).attr('x2', W - m.right).attr('y1', y(ref[k])).attr('y2', y(ref[k]))
          .style('stroke', `var(${color})`).style('stroke-dasharray', '4 3').style('opacity', 0.6);
      }
      svg.append('path').attr('d', d3.line().x((r) => x(r.n)).y((r) => y(r[k + suf]))(rows))
        .style('fill', 'none').style('stroke', `var(${color})`).style('stroke-width', 2).style('stroke-linejoin', 'round');
      ends.push({ k, name, color, y: y(last[k + suf]) });
    }
    // End labels, nudged apart when the two lines finish close together.
    ends.sort((a, b) => a.y - b.y);
    if (ends.length === 2 && ends[1].y - ends[0].y < 13) { const mid = (ends[0].y + ends[1].y) / 2; ends[0].y = mid - 6.5; ends[1].y = mid + 6.5; }
    for (const e of ends) {
      const t = svg.append('text').attr('class', 'sj-endlabel').attr('x', W - m.right + 6).attr('y', e.y).attr('dy', '0.35em').style('fill', `var(${e.color})`);
      t.append('tspan').attr('data-source', sjSeason.pick('mixTrend')).attr('data-field', e.k + suf)
        .attr('data-where', `rowId=${encodeURIComponent(last.rowId)}`).text(SJ.fmt(e.k + suf, last[e.k + suf]));
      t.append('tspan').text('%');
    }
    const guide = svg.append('line').attr('y1', m.top).attr('y2', H - m.bottom).style('stroke', 'var(--cds-chart-axis)').attr('visibility', 'hidden');
    el.replaceChildren(svg.node(), credit());
    const tip = SJ.makeTip(el);
    const fmtPct = (v) => (v == null ? '—' : `${v.toFixed(1)}%`);
    svg.append('rect').attr('x', m.left).attr('y', m.top).attr('width', Math.max(0, W - m.left - m.right)).attr('height', H - m.top - m.bottom)
      .style('fill', 'transparent')
      .on('pointermove pointerdown', (ev) => {
        const [px] = d3.pointer(ev);
        const r = rows.reduce((b, c) => (Math.abs(x(c.n) - px) < Math.abs(x(b.n) - px) ? c : b));
        guide.attr('x1', x(r.n)).attr('x2', x(r.n)).attr('visibility', 'visible');
        tip.show([
          `Games ${r.n - 9}–${r.n} · through ${SJ.fmt('date', r.gameDate)} vs ${r.opponent}`,
          `Rebounds ${fmtPct(r['reb' + suf])} · rushes ${fmtPct(r['rush' + suf])} of ${side === 'for' ? 'Sharks' : 'opponents\''} 5-on-5 xG`,
          `xG in those 10 games: ${(side === 'for' ? r.xgFor10 : r.xgAgainst10).toFixed(1)}`,
          `NHL, same season: rebounds ${fmtPct(ref.reb)} · rushes ${fmtPct(ref.rush)}`,
        ], x(r.n), y(Math.max(r['reb' + suf], r['rush' + suf])));
      })
      .on('pointerleave', () => { guide.attr('visibility', 'hidden'); tip.hide(); });
  });

  // ----- Shot types -----
  sjSeason.draw('typeMix', (el) => {
    const season = SH.shownSeason();
    const teams = SH.seasonRowsOf('shotTeams', season);
    if (teams === 'loading') return;
    el.classList.remove('dash-skeleton');
    if (!teams) return SJ.message(el, "Shot data didn't load.");
    const side = el.dataset.side;
    const xg = xgKey();
    const five = teams.filter((r) => r.state === '5v5' && r.group.length === 3);
    const sj = five.find((r) => r.group === 'SJS' && r.side === side);
    const lg = five.filter((r) => r.side === 'for');
    if (!sj) return SJ.message(el, 'No 5-on-5 shots yet.');
    const shares = (get) => {
      const v = TYPES.map(([t]) => get(t));
      const tot = v.reduce((a, b) => a + b, 0);
      return v.map((x) => (tot > 0 ? (100 * x) / tot : 0));
    };
    const meA = shares((t) => sj['att' + t] || 0);
    const meX = shares((t) => sj[xg + t] || 0);
    const lgA = shares((t) => lg.reduce((a, r) => a + (r['att' + t] || 0), 0));
    const lgX = shares((t) => lg.reduce((a, r) => a + (r[xg + t] || 0), 0));
    const key = document.createElement('div');
    key.className = 'sj-legend';
    for (const [cls, text] of [['sj-mix-me', side === 'for' ? 'Sharks shots' : 'Shots against the Sharks'], ['sj-mix-lg', 'NHL']]) {
      const s = document.createElement('span');
      const i = document.createElement('i');
      i.className = `sj-sw ${cls}`;
      s.append(i, text);
      key.append(s);
    }
    const wrap = document.createElement('div');
    wrap.className = 'sj-mix';
    el.replaceChildren(key, wrap, credit());
    const tip = SJ.makeTip(el);
    const top = Math.max(...meA, ...lgA, 1);
    TYPES.forEach(([t, name], i) => {
      const row = document.createElement('div');
      row.className = 'sj-mix-row';
      const label = document.createElement('span');
      label.className = 'sj-mix-name';
      label.textContent = name;
      const bars = document.createElement('span');
      bars.className = 'sj-mix-bars';
      for (const [v, cls] of [[meA[i], 'sj-mix-me'], [lgA[i], 'sj-mix-lg']]) {
        const line = document.createElement('span');
        line.className = 'sj-mix-line';
        const b = document.createElement('i');
        b.className = cls;
        b.style.width = `calc((100% - 3.6em) * ${Math.max(0.005, v / top).toFixed(4)})`;
        const n = document.createElement('span');
        n.className = 'sj-mix-val';
        n.textContent = `${v.toFixed(1)}%`;
        line.append(b, n);
        bars.append(line);
      }
      row.append(label, bars);
      const show = (ev) => {
        const [px, py] = d3.pointer(ev, el);
        tip.show([
          name,
          `${side === 'for' ? 'Sharks' : 'Against'}: ${meA[i].toFixed(1)}% of attempts (${sj['att' + t] || 0}), ${meX[i].toFixed(1)}% of xG`,
          `NHL: ${lgA[i].toFixed(1)}% of attempts, ${lgX[i].toFixed(1)}% of xG`,
          ...(t === 'Wrist' || t === 'Snap'
            ? [`Wrist and snap together: ${(meA[0] + meA[1]).toFixed(1)}% (NHL ${(lgA[0] + lgA[1]).toFixed(1)}%), since the San Jose scorer logs few snaps`]
            : []),
        ], px, py);
      };
      row.addEventListener('pointermove', show);
      row.addEventListener('pointerdown', show);
      row.addEventListener('pointerleave', () => tip.hide());
      wrap.append(row);
    });
  });

  // ----- Each skater's own shots by class -----
  sjSeason.calc('skaterMix', {
    title: "Each Sharks skater's own 5-on-5 attempts and expected goals by class, per 60",
    description: "Each Sharks skater with 100+ minutes at 5-on-5 in Sharks games this season: their own unblocked attempts and expected goals in all and by class, per 60 minutes of their 5-on-5 time in Sharks games, with the NHL average for forwards and for defencemen (every shot by a forward or defenceman, per 60 of all their time). Expected goals follow the Adjusted/Raw switch.",
    inputs: ['shotSkaters', 'shotSkatersArchive', 'shotTeams', 'shotTeamsArchive', 'games'],
    fn: (sNow, sPast, tNow, tPast, gamesNow) => {
      const season = seasonOf(gamesNow);
      const xg = xgKey();
      const rate = (row, src, min) => {
        for (const [k, c] of [['All', ''], ...CLS]) {
          row['a60' + k] = min > 0 ? r1(((src['att' + c] || 0) / min) * 60) : null;
          row['x60' + k] = min > 0 ? r2(((src[xg + c] || 0) / min) * 60) : null;
        }
        return row;
      };
      const rows = sNow.concat(sPast).filter((r) => r.season === season && r.toi5v5 >= 6000)
        .sort((a, b) => b.toi5v5 - a.toi5v5)
        .map((s) => rate({ rowId: s.playerId, name: s.name, pos: s.position, group: s.position === 'D' ? 'D' : 'F', toi: Math.round(s.toi5v5 / 60), g: s.goals }, s, s.toi5v5 / 60));
      for (const [grp, g, name] of [['NHL forwards', 'F', 'NHL forwards'], ['NHL defence', 'D', 'NHL defencemen']]) {
        const t = tNow.concat(tPast).find((r) => r.season === season && r.group === grp && r.state === '5v5' && r.side === 'for');
        if (t && t.minutes > 0) rows.push(rate({ rowId: `NHL ${g}`, name: `${name}, average`, pos: g, group: g, ref: true, toi: null, g: null }, t, t.minutes));
      }
      return rows;
    },
  });
  sjSeason.draw('skaterMixRows', (tbody) => {
    const d = SJ.loaded(tbody, 'skaterMix');
    if (!d) return;
    const rows = d.status === 'ok' && Array.isArray(d.data) ? d.data : [];
    const ref = Object.fromEntries(rows.filter((r) => r.ref).map((r) => [r.group, r]));
    SJ.fillRows(tbody, rows, 'rowId', d.status === 'ok' ? 'No skater with 100+ minutes at 5-on-5 yet.' : "Shot data didn't load.", (td, f, r) => {
      if (r.ref || !/^[ax]60/.test(f) || r[f] == null) return;
      const base = ref[r.group]?.[f];
      if (base > 0) SJ.shade(td, (r[f] / base - 1) / 0.8);
    }, (tr, r) => { if (r.ref) tr.classList.add('sj-ref-row'); });
  });

  window.sjSegDraws = Object.assign(window.sjSegDraws || {}, { mixskmetric: [] });
