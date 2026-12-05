// Sea Lions dashboard: loaders, shared helpers and every calculation the page shows.
// Each dataset is a compact JSON file written by build_pwhl.py (lelandpereira/hello.rb, sea-lions-dashboard/).

const SL_FILES = ['games', 'standings', 'skaters', 'goalies', 'shots', 'onice', 'teamGames', 'lines', 'roster', 'history',
  'gamesArchive', 'standingsArchive', 'skatersArchive', 'goaliesArchive', 'shotsArchive', 'oniceArchive', 'teamGamesArchive', 'linesArchive'];
for (const id of SL_FILES) {
  dash.loader(id, {
    description: 'Turns the compact file (its column names, then one list of values per row) back into rows. No value changes.',
    fn: ({ answer }) => ({
      columns: answer.columns,
      data: answer.rows.map((r) => Object.fromEntries(answer.columns.map((c, i) => [c, r[i]]))),
      meta: answer.meta,
      truncated: false,
    }),
  });
}

// Fixed references, each drawn wherever the page mentions it.
const K = {
  roll: 5,             // games in a rolling window
  z90: 1.645,          // 90% intervals
  regShare: 150,       // regressed: shares blended with 50% as if this many more league-average shots
  regPP: 30,           // power play and penalty kill: this many more league-average chances
  regSv: 300,          // goalies: this many more league-average shots
  smallTeamGames: 10,  // a team's rates are flagged before this many games
  smallSkater5v5: 100, // a skater's 5-on-5 numbers are flagged under this many minutes
  smallLine5v5: 30,    // a line's or pair's under this many minutes
  smallGoalieShots: 300,
  smallPPChances: 30,
  pctlPerGame: 5,      // percentile pool: 5-on-5 minutes per team game played, up to pctlCap
  pctlCap: 100,
  histMin5v5: 100,     // Before San Jose: league percentile among skaters with this many 5-on-5 minutes that season
  histMinShots: 200,   //   and goalies with this many shots faced
  shareText: '150 shots',
};
window.SL = window.SL || {};
SL.K = K;

const r1 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 1000) / 1000);
const pct = (a, b) => (b > 0 ? (100 * a) / b : null);
const seasonLabel = (s) => (s == null ? '' : `${s}-${String((s + 1) % 100).padStart(2, '0')}`);
// 90% Wilson interval for k of n, in percent.
const wilson = (k, n, z = K.z90) => {
  if (!n || n <= 0) return [null, null];
  const p = Math.max(0, Math.min(1, k / n));
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [r1((100 * (c - m)) / d), r1((100 * (c + m)) / d)];
};
// Blend a percentage with a league average as if `k` more events at that average had been seen.
const shrink = (p, n, mean, k) => (p == null ? null : (p * n + mean * k) / (n + k));
const mmss = (sec) => (sec == null ? null : `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`);
const pctile = (pool, v) => {
  if (v == null || !pool.length) return null;
  const below = pool.filter((x) => x < v).length;
  const same = pool.filter((x) => x === v).length;
  return Math.round((100 * (below + 0.5 * same)) / pool.length);
};
const rankOf = (vals, v, higherBetter = true) => (v == null ? null : 1 + vals.filter((x) => x != null && (higherBetter ? x > v : x < v)).length);

// Which season and team are showing. Season '' means the current one; a team missing from that season falls back to its leader.
const context = (p, gamesNow, gamesPast, standNow, standPast) => {
  const current = gamesNow.length ? gamesNow[0].season : standNow.length ? standNow[0].season : null;
  const seasons = [...new Set([current, ...gamesPast.map((g) => g.season)].filter((s) => s != null))].sort((a, b) => b - a);
  let season = Number(p.season) || current;
  if (!seasons.includes(season)) season = current;
  const isCur = season === current;
  const games = (isCur ? gamesNow : gamesPast).filter((g) => g.season === season);
  const stand = (isCur ? standNow : standPast).filter((s) => s.season === season);
  const wanted = String(p.team || 'SJ');
  let row = stand.find((s) => s.team === wanted);
  const fallback = !row;
  if (!row) row = [...stand].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))[0] || {};
  return { current, seasons, season, isCur, label: seasonLabel(season), games, stand, wanted, fallback,
    team: row.team, teamId: row.teamId, teamName: row.name };
};
const ofSeason = (now, past, ctx) => (ctx.isCur ? now : past).filter((r) => r.season === ctx.season);
const nameMap = (...lists) => {
  const m = new Map();
  for (const list of lists) for (const r of list || []) if (r && r.playerId != null && !m.has(r.playerId) && r.name) m.set(r.playerId, { name: r.name, pos: r.pos || '' });
  return m;
};
const resultOf = (g, home) => {
  const gf = home ? g.homeGoals : g.awayGoals;
  const ga = home ? g.awayGoals : g.homeGoals;
  const win = gf > ga;
  const suffix = g.decision === 'REG' ? '' : g.decision;
  return { gf, ga, result: (suffix ? suffix : '') + (win ? 'W' : 'L'), pts: win ? (suffix ? 2 : 3) : (suffix ? 1 : 0) };
};
// "San Jose Sea Lions" -> city "San Jose", nickname "Sea Lions" (two-word cities listed; otherwise the first word is the city).
const splitName = (name) => {
  const m = String(name || '').match(/^(New York|San Jose|Las Vegas|Los Angeles|San Diego|St\. \S+|\S+) (.+)$/);
  return m ? { city: m[1], nick: m[2] } : { city: String(name || ''), nick: String(name || '') };
};
const ordinal = (n) => (n == null ? null : `${n}${(n % 100 >= 11 && n % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th'}`);
Object.assign(SL, { r1, r2, r3, pct, seasonLabel, wilson, shrink, mmss, pctile, rankOf, context, ofSeason, nameMap, splitName, ordinal });

const CTX_INPUTS = ['games', 'gamesArchive', 'standings', 'standingsArchive'];

dash.calc('seasons', {
  title: 'Seasons',
  description: 'The seasons this dashboard holds, newest first, and which one is showing.',
  inputs: CTX_INPUTS,
  fn: (games, gamesArchive, standings, standingsArchive) => {
    const ctx = SL.context(dash.params(), games, gamesArchive, standings, standingsArchive);
    return ctx.seasons.map((s) => ({ season: s, label: SL.seasonLabel(s), current: s === ctx.current, showing: s === ctx.season,
      finalGames: (s === ctx.current ? games : gamesArchive).filter((g) => g.season === s && g.status === 'final').length }));
  },
});

dash.calc('teams', {
  title: 'Teams in the season showing',
  description: 'Every team in the season showing (from the league standings), and which one the page is about.',
  inputs: CTX_INPUTS,
  fn: (games, gamesArchive, standings, standingsArchive) => {
    const ctx = SL.context(dash.params(), games, gamesArchive, standings, standingsArchive);
    return [...ctx.stand].sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({ teamId: s.teamId, team: s.team, name: s.name, showing: s.team === ctx.team, wanted: s.team === ctx.wanted }));
  },
});

dash.calc('teamTable', {
  title: 'League table with 5-on-5 and special-teams rates',
  description: 'Each team in the season: the official standings, its 5-on-5 shot and expected-goal shares from the play-by-play, and its power play and penalty kill from the official box scores. Ranks count from 1 = best among the teams in the season.',
  inputs: [...CTX_INPUTS, 'teamGames', 'teamGamesArchive'],
  fn: (games, gamesArchive, standings, standingsArchive, teamGames, teamGamesArchive) => {
    const p = dash.params();
    const ctx = SL.context(p, games, gamesArchive, standings, standingsArchive);
    const tg = SL.ofSeason(teamGames, teamGamesArchive, ctx).filter((r) => r.strength === '5v5');
    const final = ctx.games.filter((g) => g.status === 'final');
    const rows = ctx.stand.map((s) => {
      const mine = tg.filter((r) => r.teamId === s.teamId);
      const sum = (k) => mine.reduce((a, r) => a + (r[k] || 0), 0);
      const xgF = sum('xgF'), xgA = sum('xgA'), sogF = sum('sogF'), sogA = sum('sogA'), blkF = sum('blkF'), blkA = sum('blkA');
      let ppG = 0, ppO = 0, pkGA = 0, pkO = 0;
      for (const g of final) {
        if (g.homeId === s.teamId) { ppG += g.homePPG || 0; ppO += g.homePPO || 0; pkGA += g.awayPPG || 0; pkO += g.awayPPO || 0; }
        if (g.awayId === s.teamId) { ppG += g.awayPPG || 0; ppO += g.awayPPO || 0; pkGA += g.homePPG || 0; pkO += g.homePPO || 0; }
      }
      return { team: s.team, teamId: s.teamId, name: s.name, gp: s.gp, rw: s.rw, otw: s.nrw, otl: s.nrl, l: s.l,
        record: `${s.rw}-${s.nrw}-${s.nrl}-${s.l}`, points: s.points, pointPct: SL.r1(SL.pct(s.points, 3 * s.gp)), rank: s.rank,
        gf: s.gf, ga: s.ga, gd: s.gf - s.ga,
        xgF5: SL.r2(xgF), xgA5: SL.r2(xgA), xgPct5Raw: SL.pct(xgF, xgF + xgA), nXg: sogF + sogA,
        sharePct5Raw: SL.pct(sogF + blkF, sogF + sogA + blkF + blkA), nShare: sogF + sogA + blkF + blkA,
        ppG, ppO, ppPctRaw: SL.pct(ppG, ppO), pkGA, pkO, pkPctRaw: ppO >= 0 && pkO ? 100 - SL.pct(pkGA, pkO) : null };
    });
    const lg = (k, n) => { const t = rows.reduce((a, r) => a + (r[k] ?? 0) * r[n], 0); const d = rows.reduce((a, r) => a + (r[k] != null ? r[n] : 0), 0); return d ? t / d : null; };
    const ppMean = lg('ppPctRaw', 'ppO'), pkMean = lg('pkPctRaw', 'pkO');
    const reg = !!p.regress;
    for (const r of rows) {
      r.xgPct5 = SL.r1(reg ? SL.shrink(r.xgPct5Raw, r.nXg, 50, SL.K.regShare) : r.xgPct5Raw);
      r.sharePct5 = SL.r1(reg ? SL.shrink(r.sharePct5Raw, r.nShare, 50, SL.K.regShare) : r.sharePct5Raw);
      r.ppPct = SL.r1(reg ? SL.shrink(r.ppPctRaw, r.ppO, ppMean, SL.K.regPP) : r.ppPctRaw);
      r.pkPct = SL.r1(reg ? SL.shrink(r.pkPctRaw, r.pkO, pkMean, SL.K.regPP) : r.pkPctRaw);
      [r.xgLo, r.xgHi] = SL.wilson((r.xgPct5Raw ?? 0) / 100 * r.nXg, r.nXg);
      [r.shareLo, r.shareHi] = SL.wilson((r.sharePct5Raw ?? 0) / 100 * r.nShare, r.nShare);
      [r.ppLo, r.ppHi] = SL.wilson(r.ppG, r.ppO);
      [r.pkLo, r.pkHi] = SL.wilson(r.pkO - r.pkGA, r.pkO);
      r.xgPct5Raw = SL.r1(r.xgPct5Raw); r.sharePct5Raw = SL.r1(r.sharePct5Raw); r.ppPctRaw = SL.r1(r.ppPctRaw); r.pkPctRaw = SL.r1(r.pkPctRaw);
      r.regressed = reg;
      r.selected = r.team === ctx.team;
    }
    for (const [k, rk] of [['xgPct5', 'xgRank'], ['sharePct5', 'shareRank'], ['ppPct', 'ppRank'], ['pkPct', 'pkRank'], ['pointPct', 'pointRank']]) {
      const vals = rows.map((r) => r[k]);
      for (const r of rows) r[rk] = SL.rankOf(vals, r[k]);
    }
    return rows.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  },
});

dash.calc('teamGameLog', {
  title: 'Game log for the team showing',
  description: 'Each finished game: score and result (official), shots on goal (official box score), and 5-on-5 expected goals and shot share from the play-by-play, with rolling windows that pool the last few games\' counts (not an average of percentages).',
  inputs: [...CTX_INPUTS, 'teamGames', 'teamGamesArchive'],
  fn: (games, gamesArchive, standings, standingsArchive, teamGames, teamGamesArchive) => {
    const ctx = SL.context(dash.params(), games, gamesArchive, standings, standingsArchive);
    const tg = SL.ofSeason(teamGames, teamGamesArchive, ctx).filter((r) => r.teamId === ctx.teamId && r.strength === '5v5');
    const byGame = new Map(tg.map((r) => [r.gameId, r]));
    const codes = new Map(ctx.stand.map((s) => [s.teamId, s]));
    const out = [];
    const mine = ctx.games.filter((g) => g.status === 'final' && (g.homeId === ctx.teamId || g.awayId === ctx.teamId))
      .sort((a, b) => (a.date + a.gameId).localeCompare(b.date + b.gameId));
    mine.forEach((g, i) => {
      const home = g.homeId === ctx.teamId;
      const opp = codes.get(home ? g.awayId : g.homeId) || {};
      const res = resultOf(g, home);
      const t = byGame.get(g.gameId) || {};
      out.push({ gameId: g.gameId, n: i + 1, date: g.date, ha: home ? 'vs' : 'at', opp: opp.team || (home ? g.away : g.home), oppName: opp.name || '',
        gf: res.gf, ga: res.ga, decision: g.decision, result: res.result, pts: res.pts, score: `${res.gf}-${res.ga}`,
        sogF: home ? g.homeShots : g.awayShots, sogA: home ? g.awayShots : g.homeShots,
        xgF5: SL.r2(t.xgF ?? null), xgA5: SL.r2(t.xgA ?? null), xgPct5: SL.r1(SL.pct(t.xgF || 0, (t.xgF || 0) + (t.xgA || 0))),
        sharePct5: SL.r1(SL.pct((t.sogF || 0) + (t.blkF || 0), (t.sogF || 0) + (t.sogA || 0) + (t.blkF || 0) + (t.blkA || 0))),
        _c: t });
    });
    out.forEach((r, i) => {
      const win = out.slice(Math.max(0, i - SL.K.roll + 1), i + 1).map((x) => x._c);
      const s = (k) => win.reduce((a, c) => a + (c[k] || 0), 0);
      r.rollN = win.length;
      r.roll5Xg = SL.r1(SL.pct(s('xgF'), s('xgF') + s('xgA')));
      r.roll5Share = SL.r1(SL.pct(s('sogF') + s('blkF'), s('sogF') + s('sogA') + s('blkF') + s('blkA')));
    });
    out.forEach((r) => { delete r._c; });
    return out;
  },
});

dash.calc('teamSummary', {
  title: 'Headline numbers for the team showing',
  description: 'The team\'s row of the league table, its last few games, the date of its latest finished game and its next game.',
  inputs: ['teamTable', 'teamGameLog', ...CTX_INPUTS],
  fn: (teamTable, teamGameLog, games, gamesArchive, standings, standingsArchive) => {
    const p = dash.params();
    const ctx = SL.context(p, games, gamesArchive, standings, standingsArchive);
    const t = teamTable.find((r) => r.team === ctx.team) || {};
    const last = teamGameLog.slice(-SL.K.roll);
    const lastRow = last[last.length - 1] || {};
    const upcoming = ctx.games.filter((g) => g.status !== 'final' && (g.homeId === ctx.teamId || g.awayId === ctx.teamId))
      .sort((a, b) => (a.date + a.gameId).localeCompare(b.date + b.gameId));
    const nx = upcoming[0];
    const names = new Map(ctx.stand.map((s) => [s.teamId, s.name]));
    const city = (id) => SL.splitName(names.get(id)).city;
    const nextText = nx ? `${nx.homeId === ctx.teamId ? 'vs' : 'at'} ${city(nx.homeId === ctx.teamId ? nx.awayId : nx.homeId)}, ${d3.utcFormat('%b %-d')(new Date(nx.date + 'T00:00:00Z'))}` : null;
    const through = teamGameLog.length ? teamGameLog[teamGameLog.length - 1].date : null;
    return [{ team: ctx.team, name: ctx.teamName, nick: SL.splitName(ctx.teamName).nick, isSJ: ctx.team === 'SJ',
      rankLabel: SL.ordinal(t.rank), xgRankLabel: SL.ordinal(t.xgRank), shareRankLabel: SL.ordinal(t.shareRank),
      ppRankLabel: SL.ordinal(t.ppRank), pkRankLabel: SL.ordinal(t.pkRank), pointRankLabel: SL.ordinal(t.pointRank), fallback: ctx.fallback, wanted: ctx.wanted, season: ctx.season, label: ctx.label,
      current: ctx.isCur, nTeams: ctx.stand.length, gp: t.gp ?? 0, record: t.record, points: t.points, rank: t.rank, pointPct: t.pointPct,
      xgPct5: t.xgPct5, xgRank: t.xgRank, xgLo: t.xgLo, xgHi: t.xgHi, nXg: t.nXg,
      sharePct5: t.sharePct5, shareRank: t.shareRank, shareLo: t.shareLo, shareHi: t.shareHi, nShare: t.nShare,
      ppPct: t.ppPct, ppRank: t.ppRank, ppG: t.ppG, ppO: t.ppO, ppLo: t.ppLo, ppHi: t.ppHi,
      pkPct: t.pkPct, pkRank: t.pkRank, pkGA: t.pkGA, pkO: t.pkO, pkLo: t.pkLo, pkHi: t.pkHi,
      gf: t.gf, ga: t.ga, gd: t.gd, regressed: !!p.regress,
      lastN: last.length, last5Xg: lastRow.roll5Xg ?? null, last5Share: lastRow.roll5Share ?? null,
      small: (t.gp ?? 0) < SL.K.smallTeamGames, through, nextText, nextDate: nx ? nx.date : null,
      remaining: upcoming.length }];
  },
});

dash.calc('schedule', {
  title: 'Upcoming games',
  description: 'The team\'s games not yet final in the season showing, from the league schedule.',
  inputs: CTX_INPUTS,
  fn: (games, gamesArchive, standings, standingsArchive) => {
    const ctx = SL.context(dash.params(), games, gamesArchive, standings, standingsArchive);
    const names = new Map(ctx.stand.map((s) => [s.teamId, s.name]));
    return ctx.games.filter((g) => g.status !== 'final' && (g.homeId === ctx.teamId || g.awayId === ctx.teamId))
      .sort((a, b) => (a.date + a.gameId).localeCompare(b.date + b.gameId)).slice(0, 10)
      .map((g) => { const home = g.homeId === ctx.teamId; return { gameId: g.gameId, date: g.date, start: g.start, ha: home ? 'vs' : 'at',
        opp: home ? g.away : g.home, oppName: names.get(home ? g.awayId : g.homeId) || '', status: g.status }; });
  },
});

// Per-player season totals from the on-ice rows: all situations and 5-on-5.
const playerTotals = (rows) => {
  const m = new Map();
  for (const r of rows) {
    let a = m.get(r.playerId);
    if (!a) m.set(r.playerId, a = { playerId: r.playerId, games: new Set(), teams: new Set(), toi: 0, g: 0, a: 0, iSog: 0, iXg: 0,
      toi5: 0, sogF: 0, sogA: 0, blkF: 0, blkA: 0, xgF: 0, xgA: 0, gF: 0, gA: 0 });
    a.games.add(r.gameId); a.teams.add(r.teamId);
    a.toi += r.toi; a.g += r.iG; a.a += r.iA1 + r.iA2; a.iSog += r.iSog; a.iXg += r.iXg;
    if (r.strength === '5v5') { a.toi5 += r.toi; for (const k of ['sogF', 'sogA', 'blkF', 'blkA', 'xgF', 'xgA', 'gF', 'gA']) a[k] += r[k]; }
  }
  return m;
};
SL.playerTotals = playerTotals;

dash.calc('skaterTable', {
  title: 'Skaters on the team showing',
  description: 'Each skater\'s season for the team: scoring, ice time and individual expected goals in all situations, and on-ice 5-on-5 shares from the play-by-play and shift charts. Relative xG% is the share with the skater on the ice minus the team\'s share with them off it, in the games they played. Percentiles rank each skater among every league skater above the minutes shown.',
  inputs: [...CTX_INPUTS, 'onice', 'oniceArchive', 'teamGames', 'teamGamesArchive', 'skaters', 'skatersArchive', 'roster'],
  fn: (games, gamesArchive, standings, standingsArchive, onice, oniceArchive, teamGames, teamGamesArchive, skaters, skatersArchive, roster) => {
    const p = dash.params();
    const ctx = SL.context(p, games, gamesArchive, standings, standingsArchive);
    const all = SL.ofSeason(onice, oniceArchive, ctx);
    const names = SL.nameMap(SL.ofSeason(skaters, skatersArchive, ctx), roster);
    const league = SL.playerTotals(all);
    const team = SL.playerTotals(all.filter((r) => r.teamId === ctx.teamId));
    const tg = new Map(SL.ofSeason(teamGames, teamGamesArchive, ctx).filter((r) => r.teamId === ctx.teamId && r.strength === '5v5').map((r) => [r.gameId, r]));
    const teamGp = ctx.stand.find((s) => s.teamId === ctx.teamId)?.gp || 0;
    const minPool = Math.min(SL.K.pctlCap, SL.K.pctlPerGame * Math.max(1, teamGp));
    const rate = (a) => ({ xg: SL.pct(a.xgF, a.xgF + a.xgA), ixg60: a.toi ? (a.iXg * 3600) / a.toi : null, p60: a.toi ? ((a.g + a.a) * 3600) / a.toi : null });
    const pool = [...league.values()].filter((a) => a.toi5 >= minPool * 60).map(rate);
    const poolOf = (k) => pool.map((x) => x[k]).filter((x) => x != null);
    const pools = { xg: poolOf('xg'), ixg60: poolOf('ixg60'), p60: poolOf('p60') };
    const reg = !!p.regress;
    const rows = [];
    for (const a of team.values()) {
      const nm = names.get(a.playerId) || { name: `Player ${a.playerId}`, pos: '' };
      if (nm.pos === 'G') continue;
      let offF = 0, offA = 0;
      for (const gid of a.games) { const t = tg.get(gid); if (t) { offF += t.xgF; offA += t.xgA; } }
      offF -= a.xgF; offA -= a.xgA;
      const nXg = a.sogF + a.sogA, nShare = nXg + a.blkF + a.blkA;
      const xgRaw = SL.pct(a.xgF, a.xgF + a.xgA);
      const r = rate(a);
      const lg = league.get(a.playerId);
      const qualifies = lg && lg.toi5 >= minPool * 60;
      const [lo, hi] = SL.wilson(a.xgF / Math.max(1e-9, a.xgF + a.xgA) * nXg, nXg);
      rows.push({ playerId: a.playerId, name: nm.name, pos: nm.pos, gp: a.games.size, toi: SL.r1(a.toi / 60), toiGP: SL.mmss(a.toi / a.games.size),
        toi5: SL.r1(a.toi5 / 60), g: a.g, a: a.a, pts: a.g + a.a, iSog: a.iSog, ixg: SL.r2(a.iXg), gax: SL.r2(a.g - a.iXg),
        xgF5: SL.r2(a.xgF), xgA5: SL.r2(a.xgA), xgPct5Raw: SL.r1(xgRaw),
        xgPct5: SL.r1(reg ? SL.shrink(xgRaw, nXg, 50, SL.K.regShare) : xgRaw), xgLo: lo, xgHi: hi, nXg,
        relXg: offF + offA > 0 && xgRaw != null ? SL.r1(xgRaw - SL.pct(offF, offF + offA)) : null,
        sharePct5: SL.r1(reg ? SL.shrink(SL.pct(a.sogF + a.blkF, nShare), nShare, 50, SL.K.regShare) : SL.pct(a.sogF + a.blkF, nShare)), nShare,
        ixg60: SL.r2(r.ixg60), p60: SL.r2(r.p60),
        pctXg: qualifies ? SL.pctile(pools.xg, r.xg) : null, pctIxg60: qualifies ? SL.pctile(pools.ixg60, r.ixg60) : null,
        pctP60: qualifies ? SL.pctile(pools.p60, r.p60) : null,
        small: a.toi5 < SL.K.smallSkater5v5 * 60, minPool, poolSize: pool.length, regressed: reg });
    }
    return rows.sort((x, y) => y.pts - x.pts || y.toi - x.toi);
  },
});

dash.calc('playerList', {
  title: 'Players to choose from',
  description: 'The team\'s skaters who have played this season (most points first), then anyone on its current roster who hasn\'t, and its goalies; the one showing on the Player page is marked.',
  inputs: ['skaterTable', ...CTX_INPUTS, 'roster', 'goalies', 'goaliesArchive', 'shots', 'shotsArchive'],
  fn: (skaterTable, games, gamesArchive, standings, standingsArchive, roster, goalies, goaliesArchive, shots, shotsArchive) => {
    const p = dash.params();
    const ctx = SL.context(p, games, gamesArchive, standings, standingsArchive);
    const list = skaterTable.map((s) => ({ playerId: s.playerId, name: s.name, pos: s.pos, group: s.pos === 'D' || /D$/.test(s.pos) ? 'D' : 'F', played: true }));
    const seen = new Set(list.map((x) => x.playerId));
    if (ctx.isCur) {
      for (const r of roster.filter((r) => r.teamId === ctx.teamId && r.group !== 'G').sort((a, b) => a.name.localeCompare(b.name))) {
        if (!seen.has(r.playerId)) { list.push({ playerId: r.playerId, name: r.name, pos: r.pos, group: r.group, played: false }); seen.add(r.playerId); }
      }
    }
    const gNames = SL.nameMap(SL.ofSeason(goalies, goaliesArchive, ctx), ctx.isCur ? roster : []);
    const faced = new Set(SL.ofSeason(shots, shotsArchive, ctx).filter((s) => s.oppId === ctx.teamId && s.goalieId != null).map((s) => s.goalieId));
    const gIds = new Set([...faced, ...(ctx.isCur ? roster.filter((r) => r.teamId === ctx.teamId && r.group === 'G').map((r) => r.playerId) : [])]);
    for (const id of gIds) if (!seen.has(id)) { list.push({ playerId: id, name: gNames.get(id)?.name || `Goalie ${id}`, pos: 'G', group: 'G', played: faced.has(id) }); seen.add(id); }
    const want = Number(p.player) || null;
    const showing = list.find((x) => x.playerId === want) ? want : (list[0] ? list[0].playerId : null);
    return list.map((x) => ({ ...x, showing: x.playerId === showing }));
  },
});

dash.calc('playerGames', {
  title: 'Game log for the player showing',
  description: 'Each game the player showing played for the team: ice time, scoring and individual xG in all situations, and on-ice 5-on-5 expected goals for and against.',
  inputs: ['playerList', ...CTX_INPUTS, 'onice', 'oniceArchive'],
  fn: (playerList, games, gamesArchive, standings, standingsArchive, onice, oniceArchive) => {
    const ctx = SL.context(dash.params(), games, gamesArchive, standings, standingsArchive);
    const who = playerList.find((x) => x.showing);
    if (!who || who.group === 'G') return [];
    const rows = SL.ofSeason(onice, oniceArchive, ctx).filter((r) => r.playerId === who.playerId && r.teamId === ctx.teamId);
    const gmap = new Map(ctx.games.map((g) => [g.gameId, g]));
    const per = new Map();
    for (const r of rows) {
      let a = per.get(r.gameId);
      if (!a) per.set(r.gameId, a = { toi: 0, toi5: 0, g: 0, a: 0, iSog: 0, iXg: 0, xgF: 0, xgA: 0 });
      a.toi += r.toi; a.g += r.iG; a.a += r.iA1 + r.iA2; a.iSog += r.iSog; a.iXg += r.iXg;
      if (r.strength === '5v5') { a.toi5 += r.toi; a.xgF += r.xgF; a.xgA += r.xgA; }
    }
    return [...per.entries()].map(([gid, a]) => {
      const g = gmap.get(gid) || {};
      const home = g.homeId === ctx.teamId;
      return { gameId: gid, date: g.date, ha: home ? 'vs' : 'at', opp: home ? g.away : g.home, toi: SL.r1(a.toi / 60), toiText: SL.mmss(a.toi),
        toi5: SL.r1(a.toi5 / 60), g: a.g, a: a.a, pts: a.g + a.a, iSog: a.iSog, ixg: SL.r2(a.iXg), xgF5: SL.r2(a.xgF), xgA5: SL.r2(a.xgA) };
    }).sort((x, y) => (x.date + x.gameId).localeCompare(y.date + y.gameId));
  },
});

dash.calc('playerSplit', {
  title: 'Season against the last few games',
  description: 'The player showing: per-game averages and the on-ice 5-on-5 expected-goal share over the season and over the last few games.',
  inputs: ['playerGames'],
  fn: (playerGames) => {
    const part = (rows, split) => {
      const n = rows.length;
      const s = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
      return { split, games: n, ptsGP: n ? SL.r2(s('pts') / n) : null, ixgGP: n ? SL.r2(s('ixg') / n) : null,
        toiGP: n ? SL.mmss((60 * s('toi')) / n) : null, xgPct5: SL.r1(SL.pct(s('xgF5'), s('xgF5') + s('xgA5'))) };
    };
    return [part(playerGames, 'Season'), part(playerGames.slice(-SL.K.roll), `Last ${SL.K.roll}`)];
  },
});

// League percentiles inside one past season, from the history file.
const historyPools = (history, season) => {
  const sk = new Map(), gk = new Map();
  for (const h of history.filter((x) => x.season === season)) {
    if (h.group === 'G') {
      const a = gk.get(h.playerId) || { sa: 0, ga: 0, xga: 0 };
      a.sa += h.sa || 0; a.ga += h.ga || 0; a.xga += h.xga || 0; gk.set(h.playerId, a);
    } else {
      const a = sk.get(h.playerId) || { gp: 0, toi: 0, pts: 0, iXg: 0, toi5: 0, xgF5: 0, xgA5: 0 };
      a.gp += h.gp; a.toi += h.toi; a.pts += h.pts; a.iXg += h.iXg; a.toi5 += h.toi5; a.xgF5 += h.xgF5; a.xgA5 += h.xgA5; sk.set(h.playerId, a);
    }
  }
  const skQ = [...sk.values()].filter((a) => a.toi5 >= SL.K.histMin5v5 * 60);
  const gQ = [...gk.values()].filter((a) => a.sa >= SL.K.histMinShots);
  return {
    xg: skQ.map((a) => SL.pct(a.xgF5, a.xgF5 + a.xgA5)).filter((x) => x != null),
    p60: skQ.map((a) => (a.toi ? (a.pts * 3600) / a.toi : null)).filter((x) => x != null),
    ixg60: skQ.map((a) => (a.toi ? (a.iXg * 3600) / a.toi : null)).filter((x) => x != null),
    gsax100: gQ.map((a) => (100 * (a.xga - a.ga)) / a.sa), sv: gQ.map((a) => SL.pct(a.sa - a.ga, a.sa)),
    nSk: skQ.length, nG: gQ.length,
  };
};

dash.calc('before', {
  title: 'Before San Jose: earlier PWHL seasons',
  description: 'The player showing, in each earlier PWHL season and team, from the 2023-24 to 2025-26 play-by-play. Percentiles place them among that season\'s league skaters (or goalies) above the minimum shown, at the time.',
  inputs: ['playerList', 'history', ...CTX_INPUTS],
  fn: (playerList, history, games, gamesArchive, standings, standingsArchive) => {
    const ctx = SL.context(dash.params(), games, gamesArchive, standings, standingsArchive);
    const who = playerList.find((x) => x.showing);
    if (!who) return [];
    const rows = history.filter((h) => h.playerId === who.playerId && h.season < ctx.season).sort((a, b) => a.season - b.season || a.team.localeCompare(b.team));
    const cache = new Map();
    return rows.map((h) => {
      if (!cache.has(h.season)) cache.set(h.season, historyPools(history, h.season));
      const pl = cache.get(h.season);
      if (h.group === 'G') {
        const sv = SL.pct(h.sa - h.ga, h.sa), gsax = h.xga - h.ga, per100 = h.sa ? (100 * gsax) / h.sa : null;
        const q = h.sa >= SL.K.histMinShots;
        return { key: `${h.season}-${h.team}`, season: h.season, label: SL.seasonLabel(h.season), team: h.team, group: 'G', gp: h.gp,
          sa: h.sa, ga: h.ga, xga: SL.r1(h.xga), gsax: SL.r1(gsax), svPct: SL.r1(sv), pctSv: q ? SL.pctile(pl.sv, sv) : null,
          pctGsax: q ? SL.pctile(pl.gsax100, per100) : null, pool: pl.nG };
      }
      const xg = SL.pct(h.xgF5, h.xgF5 + h.xgA5), p60 = h.toi ? (h.pts * 3600) / h.toi : null, ix = h.toi ? (h.iXg * 3600) / h.toi : null;
      const q = h.toi5 >= SL.K.histMin5v5 * 60;
      return { key: `${h.season}-${h.team}`, season: h.season, label: SL.seasonLabel(h.season), team: h.team, group: h.group, gp: h.gp,
        g: h.g, a: h.a, pts: h.pts, ptsGP: SL.r2(h.pts / Math.max(1, h.gp)), toi5: SL.r1(h.toi5 / 60), xgPct5: SL.r1(xg),
        p60: SL.r2(p60), ixg60: SL.r2(ix), pctXg: q ? SL.pctile(pl.xg, xg) : null, pctP60: q ? SL.pctile(pl.p60, p60) : null,
        pctIxg60: q ? SL.pctile(pl.ixg60, ix) : null, pool: pl.nSk };
    });
  },
});

dash.calc('rosterBefore', {
  title: 'Roster, with each player\'s PWHL past',
  description: 'The team\'s current roster (league roster feed) with the PWHL teams each player played for before this season and their latest earlier season, from the 2023-24 to 2025-26 play-by-play.',
  inputs: ['roster', 'history', ...CTX_INPUTS],
  fn: (roster, history, games, gamesArchive, standings, standingsArchive) => {
    const ctx = SL.context(dash.params(), games, gamesArchive, standings, standingsArchive);
    if (!ctx.isCur) return [];
    const order = { F: 0, D: 1, G: 2 };
    return roster.filter((r) => r.teamId === ctx.teamId).map((r) => {
      const h = history.filter((x) => x.playerId === r.playerId && x.season < ctx.season).sort((a, b) => a.season - b.season);
      const teams = [];
      for (const x of h) if (!teams.includes(x.team)) teams.push(x.team);
      const lastSeason = h.length ? h[h.length - 1].season : null;
      const lastRows = h.filter((x) => x.season === lastSeason);
      const s = (k) => lastRows.reduce((a, x) => a + (x[k] || 0), 0);
      const base = { playerId: r.playerId, name: r.name, pos: r.pos, group: r.group, jersey: r.jersey, prevTeams: teams.length ? teams.join(', ') : 'New to the PWHL',
        seasons: new Set(h.map((x) => x.season)).size, lastLabel: lastSeason ? SL.seasonLabel(lastSeason) : null, lastGP: lastSeason ? s('gp') : null };
      if (r.group === 'G') {
        return { ...base, lastPts: null, lastXgPct5: null, lastSvPct: lastSeason ? SL.r1(SL.pct(s('sa') - s('ga'), s('sa'))) : null,
          lastGsax: lastSeason ? SL.r1(s('xga') - s('ga')) : null, _o: order.G };
      }
      return { ...base, lastPts: lastSeason ? s('pts') : null, lastXgPct5: lastSeason ? SL.r1(SL.pct(s('xgF5'), s('xgF5') + s('xgA5'))) : null,
        lastSvPct: null, lastGsax: null, _o: order[r.group] ?? 0 };
    }).sort((a, b) => a._o - b._o || (b.lastPts ?? -1) - (a.lastPts ?? -1) || a.name.localeCompare(b.name)).map(({ _o, ...x }) => x);
  },
});

dash.calc('lineTable', {
  title: 'Forward lines and defence pairs at 5-on-5',
  description: 'Every trio of forwards and pair of defenders the team has used together at 5-on-5 for at least the minutes chosen, from the shift charts, with the expected goals and shots on goal plus blocked shots for and against while they were out.',
  inputs: [...CTX_INPUTS, 'lines', 'linesArchive'],
  fn: (games, gamesArchive, standings, standingsArchive, lines, linesArchive) => {
    const p = dash.params();
    const ctx = SL.context(p, games, gamesArchive, standings, standingsArchive);
    const min = Math.max(0, Number(p.minLine) || 0);
    const reg = !!p.regress;
    return SL.ofSeason(lines, linesArchive, ctx).filter((l) => l.teamId === ctx.teamId && l.toi >= min * 60).map((l) => {
      const nXg = l.sogF + l.sogA, nShare = nXg + l.blkF + l.blkA;
      const raw = SL.pct(l.xgF, l.xgF + l.xgA);
      const [lo, hi] = SL.wilson(raw == null ? 0 : (raw / 100) * nXg, nXg);
      return { key: `${l.unit}:${l.players}`, unit: l.unit === 'F' ? 'Forwards' : 'Defence', names: l.names, games: l.games, toi: SL.r1(l.toi / 60),
        xgF: SL.r2(l.xgF), xgA: SL.r2(l.xgA), xgPct: SL.r1(reg ? SL.shrink(raw, nXg, 50, SL.K.regShare) : raw), xgPctRaw: SL.r1(raw), xgLo: lo, xgHi: hi,
        sharePct: SL.r1(SL.pct(l.sogF + l.blkF, nShare)), gF: l.gF, gA: l.gA, nXg, small: l.toi < SL.K.smallLine5v5 * 60, regressed: reg };
    }).sort((a, b) => (a.unit === b.unit ? b.toi - a.toi : a.unit === 'Forwards' ? -1 : 1));
  },
});

// Shots on goal faced by the team's goalies, with xG (no empty nets, which have no xG).
const goalieShots = (shots, shotsArchive, ctx) => SL.ofSeason(shots, shotsArchive, ctx)
  .filter((s) => s.oppId === ctx.teamId && s.event !== 'block' && s.goalieId != null && s.xg != null);

dash.calc('goalieTable', {
  title: 'Goalies: goals saved above expected',
  description: 'For each of the team\'s goalies, the shots on goal faced that have an xG (no empty nets or shootouts), goals allowed on them, the xG of those shots, and GSAx = xG minus goals allowed. The official save percentage and minutes are from the league\'s goalie stats.',
  inputs: [...CTX_INPUTS, 'shots', 'shotsArchive', 'goalies', 'goaliesArchive'],
  fn: (games, gamesArchive, standings, standingsArchive, shots, shotsArchive, goalies, goaliesArchive) => {
    const p = dash.params();
    const ctx = SL.context(p, games, gamesArchive, standings, standingsArchive);
    const all = SL.ofSeason(shots, shotsArchive, ctx).filter((s) => s.event !== 'block' && s.goalieId != null && s.xg != null);
    const lgSv = SL.pct(all.filter((s) => !s.goal).length, all.length);
    const off = new Map(SL.ofSeason(goalies, goaliesArchive, ctx).map((g) => [g.playerId, g]));
    const by = new Map();
    for (const s of goalieShots(shots, shotsArchive, ctx)) {
      let a = by.get(s.goalieId);
      if (!a) by.set(s.goalieId, a = { games: new Set(), sa: 0, ga: 0, xga: 0 });
      a.games.add(s.gameId); a.sa += 1; a.ga += s.goal; a.xga += s.xg;
    }
    const reg = !!p.regress;
    return [...by.entries()].map(([id, a]) => {
      const o = off.get(id) || {};
      const gsax = a.xga - a.ga;
      const [lo, hi] = SL.wilson(a.sa - a.ga, a.sa);
      const sv = SL.pct(a.sa - a.ga, a.sa);
      return { playerId: id, name: o.name || `Goalie ${id}`, gp: a.games.size, sa: a.sa, ga: a.ga, svPct: SL.r1(reg ? SL.shrink(sv, a.sa, lgSv, SL.K.regSv) : sv),
        svLo: lo, svHi: hi, xga: SL.r1(a.xga), gsax: SL.r1(reg ? (gsax * a.sa) / (a.sa + SL.K.regSv) : gsax), gsaxRaw: SL.r1(gsax),
        gsax100: SL.r2((100 * gsax) / a.sa), minutes: SL.r1(o.minutes ?? null), officialSv: o.svPct != null ? SL.r3(o.svPct) : null,
        small: a.sa < SL.K.smallGoalieShots, leagueSv: SL.r1(lgSv), regressed: reg };
    }).sort((x, y) => y.sa - x.sa);
  },
});

dash.calc('goalieRun', {
  title: 'Running GSAx, game by game',
  description: 'Each of the team\'s goalies: goals saved above expected in each game they faced a shot, and the season total after it.',
  inputs: ['goalieTable', ...CTX_INPUTS, 'shots', 'shotsArchive'],
  fn: (goalieTable, games, gamesArchive, standings, standingsArchive, shots, shotsArchive) => {
    const ctx = SL.context(dash.params(), games, gamesArchive, standings, standingsArchive);
    const names = new Map(goalieTable.map((g) => [g.playerId, g.name]));
    const dates = new Map(ctx.games.map((g) => [g.gameId, g.date]));
    const per = new Map();
    for (const s of goalieShots(shots, shotsArchive, ctx)) {
      const k = `${s.goalieId}|${s.gameId}`;
      const a = per.get(k) || { goalieId: s.goalieId, gameId: s.gameId, sa: 0, ga: 0, xga: 0 };
      a.sa += 1; a.ga += s.goal; a.xga += s.xg; per.set(k, a);
    }
    const rows = [...per.values()].sort((a, b) => ((dates.get(a.gameId) || '') + a.gameId).localeCompare((dates.get(b.gameId) || '') + b.gameId));
    const run = new Map();
    return rows.map((a) => {
      const t = (run.get(a.goalieId) || { n: 0, total: 0 });
      t.n += 1; t.total += a.xga - a.ga; run.set(a.goalieId, t);
      return { key: `${a.goalieId}-${a.gameId}`, goalieId: a.goalieId, name: names.get(a.goalieId) || '', gameId: a.gameId, date: dates.get(a.gameId),
        n: t.n, sa: a.sa, ga: a.ga, gsaxGame: SL.r2(a.xga - a.ga), gsaxTotal: SL.r2(t.total) };
    });
  },
});

dash.calc('shotMap', {
  title: 'Shots on the map',
  description: 'Shots on goal (goals included) by or against the team, filtered by the choices above the map, with each shot\'s xG. Coordinates are in feet, turned so every shot attacks the goal on the right. Blocked shots are left off: the feed\'s location for them may be where the block happened.',
  inputs: [...CTX_INPUTS, 'shots', 'shotsArchive', 'skaters', 'skatersArchive', 'roster'],
  fn: (games, gamesArchive, standings, standingsArchive, shots, shotsArchive, skaters, skatersArchive, roster) => {
    const p = dash.params();
    const ctx = SL.context(p, games, gamesArchive, standings, standingsArchive);
    const names = SL.nameMap(SL.ofSeason(skaters, skatersArchive, ctx), roster);
    const gmap = new Map(ctx.games.map((g) => [g.gameId, g]));
    const side = p.shotSide === 'against' ? 'against' : 'for';
    const str = String(p.shotStrength || 'all');
    const game = Number(p.shotGame) || null;
    const keep = (s) => s.event !== 'block' && (side === 'for' ? s.teamId === ctx.teamId : s.oppId === ctx.teamId)
      && (str === 'all' || s.bucket === str) && (!game || s.gameId === game);
    return SL.ofSeason(shots, shotsArchive, ctx).filter(keep).map((s, i) => {
      const g = gmap.get(s.gameId) || {};
      const opp = s.teamId === g.homeId ? (side === 'for' ? g.away : g.home) : (side === 'for' ? g.home : g.away);
      return { key: `${s.gameId}-${s.period}-${s.t}-${i}`, gameId: s.gameId, date: g.date, opp, period: s.period, time: SL.mmss(s.t),
        shooter: names.get(s.shooterId)?.name || '', type: s.type, strength: s.strength, bucket: s.bucket, x: s.x, y: s.y, dist: s.dist,
        xg: s.xg == null ? null : SL.r3(s.xg), goal: s.goal, rebound: s.rebound, rush: s.rush };
    });
  },
});

dash.calc('shotSummary', {
  title: 'Totals for the shots on the map',
  description: 'How many shots on goal the map holds, the goals among them and their summed xG, and how many sit outside the half-rink drawn.',
  inputs: ['shotMap'],
  fn: (shotMap) => [{ shots: shotMap.length, goals: shotMap.reduce((a, s) => a + s.goal, 0), xg: SL.r1(shotMap.reduce((a, s) => a + (s.xg || 0), 0)),
    shPct: SL.r1(SL.pct(shotMap.reduce((a, s) => a + s.goal, 0), shotMap.length)), offMap: shotMap.filter((s) => s.x == null || s.x < 0).length,
    noXg: shotMap.filter((s) => s.xg == null).length }],
});
