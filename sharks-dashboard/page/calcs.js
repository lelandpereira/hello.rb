  // Adjusted columns and the raw ones they fall back to (files from before the adjustments were added have only raw).
  const ADJ_FROM_RAW = {
    OnIce_F_flurryScoreVenueAdjustedxGoals: 'OnIce_F_xGoals', OnIce_A_flurryScoreVenueAdjustedxGoals: 'OnIce_A_xGoals',
    OnIce_F_scoreAdjustedShotsAttempts: 'OnIce_F_shotAttempts', OnIce_A_scoreAdjustedShotsAttempts: 'OnIce_A_shotAttempts',
    OnIce_F_scoreAdjustedUnblockedShotAttempts: 'OnIce_F_unblockedShotAttempts', OnIce_A_scoreAdjustedUnblockedShotAttempts: 'OnIce_A_unblockedShotAttempts',
    flurryScoreVenueAdjustedxGoalsFor: 'xGoalsFor', flurryScoreVenueAdjustedxGoalsAgainst: 'xGoalsAgainst',
    scoreAdjustedShotsAttemptsFor: 'shotAttemptsFor', scoreAdjustedShotsAttemptsAgainst: 'shotAttemptsAgainst',
    scoreAdjustedUnblockedShotAttemptsFor: 'unblockedShotAttemptsFor', scoreAdjustedUnblockedShotAttemptsAgainst: 'unblockedShotAttemptsAgainst',
  };
  // The data files are compact: their column names once, then one list of values per row.
  for (const id of ['skaters', 'goalies', 'games', 'league', 'lines', 'leagueSkaters', 'skaterGames', 'nhlTeams', 'edge', 'goalieGames', 'skatersArchive', 'goaliesArchive', 'gamesArchive', 'leagueArchive', 'linesArchive', 'leagueSkatersArchive', 'skaterGamesArchive', 'nhlTeamsArchive', 'edgeArchive', 'goalieGamesArchive', 'kValues', 'shots', 'shotsArchive', 'shotGrid', 'shotGridArchive', 'shotTeams', 'shotTeamsArchive', 'shotGames', 'shotGamesArchive', 'shotSkaters', 'shotSkatersArchive', 'devHistory', 'devPlayers', 'devNow', 'specialGames', 'specialGamesArchive', 'competition', 'competitionArchive', 'lineGames', 'lineGamesArchive']) {
    dash.loader(id, {
      description: "Turns the compact file (its column names, then one list of values per row) back into rows. A file built before the adjusted columns existed has them filled from the raw ones, with xgAdjMissing set on each row so the page can say it is showing raw numbers. No other value changes.",
      fn: ({ answer }) => {
        const fill = Object.entries(ADJ_FROM_RAW).filter(([a, r]) => answer.columns.includes(r) && !answer.columns.includes(a));
        const columns = fill.length ? [...answer.columns, ...fill.map(([a]) => a), 'xgAdjMissing'] : answer.columns;
        const data = answer.rows.map((r) => {
          const row = Object.fromEntries(answer.columns.map((c, i) => [c, r[i]]));
          if (fill.length) { for (const [a, raw] of fill) row[a] = row[raw]; row.xgAdjMissing = true; }
          return row;
        });
        return { columns, data, meta: answer.meta, truncated: false };
      },
    });
  }

  // ----- Past seasons load only when one is picked -----
  // The type loads every input of a calc that is read, so a calc listing the Archive files would download every past
  // season even while this season is shown. Each such calc is declared twice from the same code: `id`, for this season,
  // with each Archive input swapped for a stand-in with no rows, and `idPast`, with the Archive files. The page reads
  // `idPast` only while a past season is picked (window.sjSeason), so opening the dashboard downloads this season alone.
  // A calc lists each input once, so a calc with several Archive inputs gets as many stand-ins: noPastSeasons,
  // noPastSeasons2, noPastSeasons3, ...
  const standIns = [];
  const standIn = (n) => {
    while (standIns.length <= n) {
      const k = standIns.length;
      const sid = k ? `noPastSeasons${k + 1}` : 'noPastSeasons';
      dash.calc(sid, {
        title: k ? `Past seasons (not loaded) ${k + 1}` : 'Past seasons (not loaded)',
        description: "No rows. It stands in for the past seasons' files in the calcs for this season, so those files are downloaded only once a past season is picked.",
        inputs: ['games'],
        fn: (games) => [],
      });
      standIns.push(sid);
    }
    return standIns[n];
  };
  const twins = new Set();
  const seasonCalc = (id, spec) => {
    twins.add(id);
    let n = 0;
    dash.calc(id, { ...spec, inputs: spec.inputs.map((i) => (i.endsWith('Archive') ? standIn(n++) : i)) });
    dash.calc(`${id}Past`, {
      ...spec,
      title: `${spec.title}, past seasons`,
      description: `${spec.description || ''} This version reads the past seasons' files; the page uses it only while a past season is shown.`.trim(),
      inputs: spec.inputs.map((i) => (twins.has(i) ? `${i}Past` : i)),
    });
  };
  // A past season is shown when the season picked is not this season's (the season of this season's games).
  const pastShown = () => {
    const picked = String(dash.params().season || '');
    if (!picked) return false;
    const g = dash.data('games');
    if (g.status !== 'ok') return false;
    return g.data[0] ? picked !== g.data[0].season : true;
  };
  const pick = (id) => (twins.has(id) && pastShown() ? `${id}Past` : id);
  // A drawing whose own element names a twinned calc in data-source names the version it shows.
  const markSeason = (el) => {
    const src = el && el.dataset ? el.dataset.source : '';
    if (!src) return;
    const next = src.split(' ').map((t) => { const base = t.replace(/Past$/, ''); return twins.has(base) ? pick(base) : t; }).join(' ');
    if (next !== src) el.dataset.source = next;
  };
  const wrapDraw = (fn) => (el, ...rest) => { markSeason(el); return fn(el, ...rest); };
  window.sjSeason = {
    calc: seasonCalc,
    pick,
    data: (id) => dash.data(pick(id)),
    draw: (name, spec) => {
      if (spec === undefined) return dash.draw(name);
      if (typeof spec === 'function') return dash.draw(name, wrapDraw(spec));
      return dash.draw(name, { ...spec, ...(spec.mount ? { mount: wrapDraw(spec.mount) } : {}), ...(spec.update ? { update: wrapDraw(spec.update) } : {}) });
    },
  };

  dash.calc('seasons', {
    title: 'Seasons',
    description: "The seasons this dashboard holds, newest first, and which one is showing: this season's from its games, the past ones from the past seasons' goalie file, the smallest file that lists them all.",
    inputs: ['games', 'goaliesArchive'],
    fn: (gamesNow, goaliesPast) => {
      const current = gamesNow[0] ? gamesNow[0].season : '';
      const list = [...new Set(gamesNow.concat(goaliesPast).map((g) => g.season))].sort().reverse();
      const showing = String(dash.params().season || '') || current || list[0];
      return list.map((s) => ({ season: s, label: `${s}–${String(Number(s) + 1).slice(-2)}`, current: s === current, showing: s === showing }));
    },
  });

  const priorsOf = (adj, picked, skatersNow, skatersPast, leagueNow, leaguePast, gamesNow) => {
    const season = String(picked || '') || (gamesNow[0] ? gamesNow[0].season : '');
    const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
    const skaters = keep(skatersNow, skatersPast);
    // MoneyPuck publishes no adjusted off-ice numbers: scale each team's raw off-ice xG by its own adjusted/raw ratio.
    const ratio = new Map(keep(leagueNow, leaguePast).filter((t) => t.situation === '5on5').map((t) => [t.team, {
      f: adj ? t.flurryScoreVenueAdjustedxGoalsFor / t.xGoalsFor : 1,
      a: adj ? t.flurryScoreVenueAdjustedxGoalsAgainst / t.xGoalsAgainst : 1,
    }]));
    const F = adj ? 'OnIce_F_flurryScoreVenueAdjustedxGoals' : 'OnIce_F_xGoals';
    const A = adj ? 'OnIce_A_flurryScoreVenueAdjustedxGoals' : 'OnIce_A_xGoals';
    const out = [];
    for (const group of ['F', 'D']) {
      const rows = skaters.filter((r) => (r.position === 'D' ? 'D' : 'F') === group && r.icetime > 0);
      const t = { min: 0, f: 0, a: 0, p: 0, ixg: 0, rel: 0 };
      for (const r of rows) {
        const min = r.icetime / 60;
        const q = ratio.get(r.team) ?? { f: 1, a: 1 };
        const offF = r.OffIce_F_xGoals * q.f;
        const offA = r.OffIce_A_xGoals * q.a;
        const on = r[F] + r[A] > 0 ? (100 * r[F]) / (r[F] + r[A]) : null;
        const off = offF + offA > 0 ? (100 * offF) / (offF + offA) : null;
        t.min += min;
        t.f += r[F];
        t.a += r[A];
        t.p += r.I_F_points;
        t.ixg += r.I_F_xGoals;
        if (on != null && off != null) t.rel += (on - off) * min;
      }
      if (!t.min) continue;
      out.push({
        group,
        minutes: Math.round(t.min),
        xgf: (100 * t.f) / (t.f + t.a),
        relxgf: t.rel / t.min,
        xgf60: (60 * t.f) / t.min,
        xga60: (60 * t.a) / t.min,
        p60: (60 * t.p) / t.min,
        ixg60: (60 * t.ixg) / t.min,
      });
    }
    return out;
  };
  seasonCalc('priors', {
    title: 'Position averages used for shrinkage',
    description: "The NHL average for forwards and for defencemen, weighted by 5-on-5 minutes, of each stat the dashboard shrinks in Adjusted mode: the value a skater with no minutes yet is assumed to have. On-ice expected goals follow the page's Adjusted/Raw switch.",
    inputs: ['leagueSkaters', 'leagueSkatersArchive', 'league', 'leagueArchive', 'games'],
    fn: (skatersNow, skatersPast, leagueNow, leaguePast, gamesNow) => priorsOf(dash.params().xg === 'adj', dash.params().season, skatersNow, skatersPast, leagueNow, leaguePast, gamesNow),
  });

  const playersOf = (adj, picked, skatersNow, skatersPast, skaterGamesNow, skaterGamesPast, gamesNow, gamesPast, edgeNow, edgePast, kValues, priors) => {
    const season = String(picked || '') || (gamesNow[0] ? gamesNow[0].season : '');
    const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
    const skaters = keep(skatersNow, skatersPast);
    const skaterGames = keep(skaterGamesNow, skaterGamesPast);
    const games = keep(gamesNow, gamesPast);
    const lastN = 10;
    const share = (f, a) => (f + a > 0 ? Math.round((1000 * f) / (f + a)) / 10 : null);
    const pct = (f, a) => (f + a > 0 ? (100 * f) / (f + a) : null);
    const round = (x, dp) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);
    const per60 = (n, sec) => (sec > 0 ? round((n * 3600) / sec, 2) : null);
    // The team's adjusted/raw xG ratio over a set of its 5-on-5 games scales raw off-ice xG (MoneyPuck has no adjusted off-ice numbers).
    const ratioOf = (teamGames) => {
      const sum = (k) => teamGames.reduce((t, g) => t + g[k], 0);
      return { f: sum('flurryScoreVenueAdjustedxGoalsFor') / sum('xGoalsFor') || 1, a: sum('flurryScoreVenueAdjustedxGoalsAgainst') / sum('xGoalsAgainst') || 1 };
    };
    const evGames = games.filter((g) => g.situation === '5on5').sort((a, b) => a.gameDate.localeCompare(b.gameDate));
    const seasonRatio = ratioOf(evGames);
    const recentRatio = ratioOf(evGames.slice(-lastN));
    // all = all-situation totals, ev = 5-on-5 totals, gp = games in the window
    const metrics = (playerId, window, info, all, ev, gp, ratio) => {
      const secPerGame = Math.round(all.icetime / gp);
      const onRaw = pct(ev.OnIce_F_xGoals, ev.OnIce_A_xGoals);
      const onAdj = pct(ev.OnIce_F_flurryScoreVenueAdjustedxGoals, ev.OnIce_A_flurryScoreVenueAdjustedxGoals);
      const offRaw = pct(ev.OffIce_F_xGoals, ev.OffIce_A_xGoals);
      const offAdj = pct(ev.OffIce_F_xGoals * ratio.f, ev.OffIce_A_xGoals * ratio.a);
      const onX = adj ? onAdj : onRaw;
      const offX = adj ? offAdj : offRaw;
      const shooting = ev.OnIce_F_shotsOnGoal > 0 ? ev.OnIce_F_goals / ev.OnIce_F_shotsOnGoal : 0;
      const saves = ev.OnIce_A_shotsOnGoal > 0 ? 1 - ev.OnIce_A_goals / ev.OnIce_A_shotsOnGoal : 1;
      const cfRaw = share(ev.OnIce_F_shotAttempts, ev.OnIce_A_shotAttempts);
      const cfAdj = share(ev.OnIce_F_scoreAdjustedShotsAttempts, ev.OnIce_A_scoreAdjustedShotsAttempts);
      const ffRaw = share(ev.OnIce_F_unblockedShotAttempts, ev.OnIce_A_unblockedShotAttempts);
      const ffAdj = share(ev.OnIce_F_scoreAdjustedUnblockedShotAttempts, ev.OnIce_A_scoreAdjustedUnblockedShotAttempts);
      const relRaw = onRaw != null && offRaw != null ? round(onRaw - offRaw, 1) : null;
      const relAdj = onAdj != null && offAdj != null ? round(onAdj - offAdj, 1) : null;
      return {
        rowId: `${playerId}-${window}`,
        playerId,
        window,
        name: info.name,
        last: info.name.split(' ').slice(1).join(' ') || info.name,
        pos: info.position,
        group: info.position === 'D' ? 'D' : 'F',
        gp,
        toiGP: `${Math.floor(secPerGame / 60)}:${String(secPerGame % 60).padStart(2, '0')}`,
        toiSec: secPerGame,
        toi5: Math.round(ev.icetime / 60),
        g: all.I_F_goals,
        a: all.I_F_primaryAssists + all.I_F_secondaryAssists,
        p: all.I_F_points,
        ixg: round(all.I_F_xGoals, 1),
        gs: round(all.gameScore, 1),
        gsgp: round(all.gameScore / gp, 2),
        gax: round(all.I_F_goals - all.I_F_xGoals, 1),
        cf: adj ? cfAdj : cfRaw,
        cfRaw,
        cfAdj,
        ff: adj ? ffAdj : ffRaw,
        ffRaw,
        ffAdj,
        scf: share(ev.OnIce_F_mediumDangerShots + ev.OnIce_F_highDangerShots, ev.OnIce_A_mediumDangerShots + ev.OnIce_A_highDangerShots),
        hdFor: ev.OnIce_F_highDangerShots,
        hdAgainst: ev.OnIce_A_highDangerShots,
        xgf: round(onX, 1),
        xgfRaw: round(onRaw, 1),
        xgfAdj: round(onAdj, 1),
        xgfOff: round(offX, 1),
        gf: share(ev.OnIce_F_goals, ev.OnIce_A_goals),
        relxgf: adj ? relAdj : relRaw,
        relxgfRaw: relRaw,
        relxgfAdj: relAdj,
        pdo: round(shooting + saves, 3),
        sogFor: ev.OnIce_F_shotsOnGoal,
        sogAgainst: ev.OnIce_A_shotsOnGoal,
        goalsFor: ev.OnIce_F_goals,
        goalsAgainst: ev.OnIce_A_goals,
        p60: per60(ev.I_F_points, ev.icetime),
        isc60: per60(ev.I_F_mediumDangerShots + ev.I_F_highDangerShots, ev.icetime),
        ixg60: per60(ev.I_F_xGoals, ev.icetime),
        xgf60: per60(adj ? ev.OnIce_F_flurryScoreVenueAdjustedxGoals : ev.OnIce_F_xGoals, ev.icetime),
        xga60: per60(adj ? ev.OnIce_A_flurryScoreVenueAdjustedxGoals : ev.OnIce_A_xGoals, ev.icetime),
        xgf60Raw: per60(ev.OnIce_F_xGoals, ev.icetime),
        xgf60Adj: per60(ev.OnIce_F_flurryScoreVenueAdjustedxGoals, ev.icetime),
        xga60Raw: per60(ev.OnIce_A_xGoals, ev.icetime),
        xga60Adj: per60(ev.OnIce_A_flurryScoreVenueAdjustedxGoals, ev.icetime),
        oz: null,
        ozVsAvg: null,
      };
    };
    const out = [];
    // NHL EDGE has season totals only, so the last-10 rows leave OZ time blank.
    const zone = new Map(keep(edgeNow || [], edgePast || []).filter((e) => (e.ozEs ?? e.ozTimeEs) != null).map((e) => [e.playerId, e]));
    const withZone = (r) => {
      const e = zone.get(r.playerId);
      const oz = e ? e.ozEs ?? e.ozTimeEs : null;
      r.oz = oz == null ? null : round(oz * 100, 1);
      r.ozVsAvg = oz == null || e.ozEsLeague == null ? null : round((oz - e.ozEsLeague) * 100, 1);
      return r;
    };
    const totals = new Map();
    for (const row of skaters) {
      if (!totals.has(row.playerId)) totals.set(row.playerId, {});
      totals.get(row.playerId)[row.situation] = row;
    }
    for (const [playerId, s] of totals) {
      if (!s.all || !s['5on5'] || !s.all.games_played) continue;
      out.push(withZone(metrics(playerId, 'season', s.all, s.all, s['5on5'], s.all.games_played, seasonRatio)));
    }
    // The team's last 10 games, and each skater's totals in the ones they played.
    const recent = new Set(games.filter((g) => g.situation === 'all')
      .sort((a, b) => a.gameDate.localeCompare(b.gameDate)).slice(-lastN).map((g) => g.gameId));
    const sums = new Map();
    for (const row of skaterGames) {
      if (!recent.has(row.gameId)) continue;
      if (!sums.has(row.playerId)) sums.set(row.playerId, { all: {}, '5on5': {}, games: new Set() });
      const acc = sums.get(row.playerId);
      const bucket = acc[row.situation];
      for (const [k, v] of Object.entries(row)) if (typeof v === 'number') bucket[k] = (bucket[k] || 0) + v;
      if (row.situation === 'all') acc.games.add(row.gameId);
    }
    for (const [playerId, acc] of sums) {
      const info = totals.get(playerId)?.all;
      if (!info || !acc.games.size || !(acc['5on5'].icetime > 0)) continue;
      out.push(metrics(playerId, 'last10', info, acc.all, acc['5on5'], acc.games.size, recentRatio));
    }

    // Shrinkage: shrunk = (n * observed + k * prior) / (n + k), with n the 5-on-5 minutes in the window,
    // k from split-half reliability (the kValues file) and the prior the NHL average at the position.
    // 90% range: shrunk +/- 1.645 * sqrt(sigma2 / (n + k)). Adjusted mode only: Raw shows every number as it happened.
    const mode = (metric) => (['xgf', 'xgf60', 'xga60', 'cf', 'ff'].includes(metric) ? (adj ? 'adj' : 'raw') : metric === 'relxgf' ? 'raw' : '');
    const kv = new Map(kValues.map((r) => [`${r.metric}|${r.xg ?? ''}|${r.pos}`, r]));
    const kOf = (metric, group) => kv.get(`${metric}|${mode(metric)}|${group}`);
    const prior = new Map(priors.map((p) => [p.group, p]));
    const SHRUNK = { xgf: 1, relxgf: 1, xgf60: 2, xga60: 2, p60: 2, ixg60: 2 };
    for (const r of out) {
      const pr = prior.get(r.group);
      for (const [m, dp] of Object.entries(SHRUNK)) {
        const k = kOf(m, r.group);
        const obs = r[m];
        if (!adj || !k || !pr || obs == null || !(r.toi5 > 0)) { r[`${m}Shr`] = null; r[`${m}Lo`] = null; r[`${m}Hi`] = null; continue; }
        const w = r.toi5 / (r.toi5 + k.k);
        const shr = w * obs + (1 - w) * pr[m];
        const half = 1.645 * Math.sqrt(k.sigma2 / (r.toi5 + k.k));
        r[`${m}Shr`] = round(shr, dp);
        r[`${m}Lo`] = round(shr - half, dp);
        r[`${m}Hi`] = round(shr + half, dp);
      }
      const kx = kOf('xgf', r.group);
      r.reliability = kx ? round(r.toi5 / (r.toi5 + kx.k), 2) : null;
      r.halfSignalMin = kx ? Math.round(kx.k) : null;
      r.thin = kx ? r.toi5 < kx.k : false;
    }

    // Last 10 against the rest of the season: a change counts only when it is bigger than 90% of what
    // game-to-game noise alone would give. Noise per minute (per game for Game Score) is sigma2 from kValues.
    const CHANGE = ['gsgp', 'p60', 'isc60', 'cf', 'ff', 'scf', 'xgf', 'gf', 'relxgf'];
    const seasonOf = new Map(out.filter((r) => r.window === 'season').map((r) => [r.playerId, r]));
    for (const r of out.filter((x) => x.window === 'last10')) {
      const s = seasonOf.get(r.playerId);
      for (const m of CHANGE) {
        const k = kOf(m, r.group);
        const perGame = k && k.per === 'games';
        const n10 = perGame ? r.gp : r.toi5;
        const nAll = s ? (perGame ? s.gp : s.toi5) : 0;
        if (!k || !s || r[m] == null || s[m] == null || !(n10 > 0) || !(nAll - n10 > 0)) { r[`${m}Move`] = null; continue; }
        // last10 - season = (1 - w) * (last10 - rest), w = n10 / nAll
        const sd = (1 - n10 / nAll) * Math.sqrt(k.sigma2 * (1 / n10 + 1 / (nAll - n10)));
        const z = (r[m] - s[m]) / sd;
        r[`${m}Move`] = Math.abs(z) >= 1.645 ? Math.sign(z) : 0;
        r[`${m}Band`] = round(1.645 * sd, 2);
      }
    }
    return out;
  };
  seasonCalc('players', {
    title: 'Skater metrics',
    description: "Each Sharks skater's 5-on-5 on-ice shares, relative xGF%, PDO and per-60 rates, plus all-situation scoring and ice time, for the season and for the team's last 10 games. On-ice expected goals and shot attempts follow the page's Adjusted/Raw switch (both versions are kept). In Adjusted mode, six stats also get a shrunk estimate with a 90% range, pulled toward the NHL position average by the amount that stat's game-to-game noise calls for; in Raw mode nothing is shrunk. Last-10 rows say whether each change from the season is bigger than that noise. Season rows also carry NHL EDGE's even-strength offensive-zone time and its gap to the NHL average at the skater's position.",
    inputs: ['skaters', 'skatersArchive', 'skaterGames', 'skaterGamesArchive', 'games', 'gamesArchive', 'edge', 'edgeArchive', 'kValues', 'priors'],
    fn: (skatersNow, skatersPast, skaterGamesNow, skaterGamesPast, gamesNow, gamesPast, edgeNow, edgePast, kValues, priors) => playersOf(dash.params().xg === 'adj', dash.params().season, skatersNow, skatersPast, skaterGamesNow, skaterGamesPast, gamesNow, gamesPast, edgeNow, edgePast, kValues, priors),
  });

  // Game bootstrap, shared by the team summary and the Overview: 2,000 resamples of a list of games, with replacement,
  // from a seeded generator, so the same data always gives the same range. sums(list, f, a) is one resample's totals of f and a.
  const bootstrap = (seed) => {
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const sums = (list, f, a) => {
      let F = 0;
      let A = 0;
      for (let i = 0; i < list.length; i++) { const g = list[Math.floor(rand() * list.length)]; F += f(g); A += a(g); }
      return [F, A];
    };
    const q = (xs, p) => xs[Math.min(xs.length - 1, Math.max(0, Math.round(p * (xs.length - 1))))];
    return { draws: 2000, sums, q };
  };
  const summaryOf = (adj, picked, leagueNow, leaguePast, gamesNow, gamesPast, players) => {
    const season = String(picked || '') || (gamesNow[0] ? gamesNow[0].season : '');
    const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
    const allLeague = keep(leagueNow, leaguePast);
    const games = keep(gamesNow, gamesPast);
    const team = 'SJS';
    const league = allLeague.filter((t) => t.situation === '5on5');
    const lastN = 10;
    const regularMinutes = 100;
    const share = (f, a) => (f + a > 0 ? Math.round((1000 * f) / (f + a)) / 10 : null);
    const round = (x, dp) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);
    const ordinal = (n) => {
      const s = ['th', 'st', 'nd', 'rd'];
      const v = n % 100;
      return n + (s[(v - 20) % 10] || s[v] || s[0]);
    };
    const sum = (rows, get) => rows.reduce((t, r) => t + get(r), 0);
    const sj = league.find((t) => t.team === team);
    if (!sj) return [];
    const ev = games.filter((g) => g.situation === '5on5').sort((a, b) => a.gameDate.localeCompare(b.gameDate));
    const recent = ev.slice(-lastN);
    const rest = ev.slice(0, Math.max(0, ev.length - lastN));
    const raw = {
      xgf: [(t) => t.xGoalsFor, (t) => t.xGoalsAgainst],
      cf: [(t) => t.shotAttemptsFor, (t) => t.shotAttemptsAgainst],
      ff: [(t) => t.unblockedShotAttemptsFor, (t) => t.unblockedShotAttemptsAgainst],
    };
    const adjusted = {
      xgf: [(t) => t.flurryScoreVenueAdjustedxGoalsFor, (t) => t.flurryScoreVenueAdjustedxGoalsAgainst],
      cf: [(t) => t.scoreAdjustedShotsAttemptsFor, (t) => t.scoreAdjustedShotsAttemptsAgainst],
      ff: [(t) => t.scoreAdjustedUnblockedShotAttemptsFor, (t) => t.scoreAdjustedUnblockedShotAttemptsAgainst],
    };
    const metrics = {
      ...(adj ? adjusted : raw),
      scf: [(t) => t.mediumDangerShotsFor + t.highDangerShotsFor, (t) => t.mediumDangerShotsAgainst + t.highDangerShotsAgainst],
      gf: [(t) => t.goalsFor, (t) => t.goalsAgainst],
    };
    // Game bootstrap: resample games with replacement. Seeded, so the same data always gives the same range.
    const boot = bootstrap(20261209);
    const draws = boot.draws;
    const resample = (list, f, a) => {
      const [F, A] = boot.sums(list, f, a);
      return F + A > 0 ? (100 * F) / (F + A) : 50;
    };
    const q = boot.q;
    const range = (list, f, a) => {
      const xs = Array.from({ length: draws }, () => resample(list, f, a)).sort((x, y) => x - y);
      return [q(xs, 0.05), q(xs, 0.95)];
    };
    const row = {
      gp: sj.games_played,
      through: ev.length ? ev[ev.length - 1].gameDate : '',
      recentGames: recent.length,
      leagueTeams: league.length,
      xgMode: adj ? 'adjusted' : 'raw',
      xgOtherMode: adj ? 'raw' : 'adjusted',
      // A data file built by an older refresh has no adjusted columns; the loader filled them from raw.
      xgModeNote: adj && (sj.xgAdjMissing || ev.some((g) => g.xgAdjMissing))
        ? "meant to be adjusted, but today's data files have no adjusted numbers, so they are raw"
        : adj ? 'adjusted for flurries, score and venue' : 'raw, with no adjustments',
      xgOtherModeLabel: adj ? 'Raw' : 'Adjusted',
    };
    for (const [k, [f, a]] of Object.entries(metrics)) {
      const rate = (t) => f(t) / (f(t) + a(t));
      const rank = league.filter((t) => rate(t) > rate(sj)).length + 1;
      row[k] = share(f(sj), a(sj));
      row[k + 'Rank'] = rank;
      row[k + 'RankLabel'] = ordinal(rank);
      row[k + 'Recent'] = share(sum(recent, f), sum(recent, a));
      row[k + 'RecentDiff'] = row[k + 'Recent'] != null && row[k] != null ? round(row[k + 'Recent'] - row[k], 1) : null;
      if (ev.length >= 5) {
        const [lo, hi] = range(ev, f, a);
        row[k + 'Lo'] = round(lo, 1);
        row[k + 'Hi'] = round(hi, 1);
      }
      if (recent.length === lastN && rest.length >= 5) {
        const diffs = Array.from({ length: draws }, () => resample(recent, f, a) - resample(rest, f, a)).sort((x, y) => x - y);
        const [dlo, dhi] = [q(diffs, 0.05), q(diffs, 0.95)];
        row[k + 'RecentNoise'] = dlo > 0 ? 'better than the other games by more than noise' : dhi < 0 ? 'worse than the other games by more than noise' : 'within game-to-game noise';
        row[k + 'RecentMove'] = dlo > 0 ? 1 : dhi < 0 ? -1 : 0;
        row[k + 'RecentVerdict'] = dlo > 0 ? 'up by more than noise' : dhi < 0 ? 'down by more than noise' : 'within noise';
      }
    }
    // The other version of the three adjustable shares, for comparison.
    for (const [k, [f, a]] of Object.entries(adj ? raw : adjusted)) {
      const rate = (t) => f(t) / (f(t) + a(t));
      row[k + 'Other'] = share(f(sj), a(sj));
      row[k + 'OtherRankLabel'] = ordinal(league.filter((t) => rate(t) > rate(sj)).length + 1);
    }
    const xF = adj ? 'flurryScoreVenueAdjustedxGoalsFor' : 'xGoalsFor';
    row.leagueXg60 = round((sum(league, (t) => t[xF]) * 3600) / sum(league, (t) => t.iceTime), 2);
    const regulars = players.filter((p) => p.window === 'season' && p.toi5 >= regularMinutes && p.xgf != null).sort((a, b) => b.xgf - a.xgf);
    row.regularMinutes = regularMinutes;
    row.leaderName = regulars.length ? regulars[0].name : '';
    row.leaderXgf = regulars.length ? regulars[0].xgf : null;
    return [row];
  };
  seasonCalc('summary', {
    title: 'Team 5-on-5 summary',
    description: "Sharks' season and last-10-game 5-on-5 shares, their rank among NHL teams, the league-average xG rate, and the top regular skater by xGF%. Expected goals and shot attempts follow the page's Adjusted/Raw switch (the other version is kept too). Each share has a 90% range from resampling the Sharks' games (2,000 draws, fixed seed), and the last-10 figure says whether it differs from the other games by more than that game-to-game noise.",
    inputs: ['league', 'leagueArchive', 'games', 'gamesArchive', 'players'],
    fn: (leagueNow, leaguePast, gamesNow, gamesPast, players) => summaryOf(dash.params().xg === 'adj', dash.params().season, leagueNow, leaguePast, gamesNow, gamesPast, players),
  });

  const trendOf = (adj, picked, gamesNow, gamesPast) => {
    const season = String(picked || '') || (gamesNow[0] ? gamesNow[0].season : '');
    const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
    const games = keep(gamesNow, gamesPast);
    const span = 10;
    const share = (f, a) => (f + a > 0 ? Math.round((1000 * f) / (f + a)) / 10 : null);
    const XF = adj ? 'flurryScoreVenueAdjustedxGoalsFor' : 'xGoalsFor';
    const XA = adj ? 'flurryScoreVenueAdjustedxGoalsAgainst' : 'xGoalsAgainst';
    const OF = adj ? 'xGoalsFor' : 'flurryScoreVenueAdjustedxGoalsFor';
    const OA = adj ? 'xGoalsAgainst' : 'flurryScoreVenueAdjustedxGoalsAgainst';
    const CF = adj ? 'scoreAdjustedShotsAttemptsFor' : 'shotAttemptsFor';
    const CA = adj ? 'scoreAdjustedShotsAttemptsAgainst' : 'shotAttemptsAgainst';
    const FF = adj ? 'scoreAdjustedUnblockedShotAttemptsFor' : 'unblockedShotAttemptsFor';
    const FA = adj ? 'scoreAdjustedUnblockedShotAttemptsAgainst' : 'unblockedShotAttemptsAgainst';
    const ev = games.filter((g) => g.situation === '5on5').sort((a, b) => a.gameDate.localeCompare(b.gameDate));
    const finals = new Map(games.filter((g) => g.situation === 'all').map((g) => [g.gameId, g]));
    let seed = 20261209;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const band = (win) => {
      if (win.length < 5) return [null, null];
      const xs = [];
      for (let d = 0; d < 2000; d++) {
        let F = 0;
        let A = 0;
        for (let i = 0; i < win.length; i++) { const g = win[Math.floor(rand() * win.length)]; F += g[XF]; A += g[XA]; }
        xs.push(F + A > 0 ? (100 * F) / (F + A) : 50);
      }
      xs.sort((a, b) => a - b);
      return [Math.round(xs[100] * 10) / 10, Math.round(xs[1899] * 10) / 10];
    };
    return ev.map((g, i) => {
      const win = ev.slice(Math.max(0, i - span + 1), i + 1);
      const total = (k) => win.reduce((t, r) => t + r[k], 0);
      const fin = finals.get(g.gameId);
      const gf = fin ? fin.goalsFor : null;
      const ga = fin ? fin.goalsAgainst : null;
      const [lo, hi] = band(win);
      return {
        n: i + 1,
        gameId: g.gameId,
        date: g.gameDate,
        opponent: g.opponent,
        homeAway: g.homeAway,
        goalsFor: gf,
        goalsAgainst: ga,
        result: gf == null ? '' : gf > ga ? 'W' : gf < ga ? 'L' : 'SO',
        xgf: share(g[XF], g[XA]),
        xgfOther: share(g[OF], g[OA]),
        cf: share(g[CF], g[CA]),
        xgfRoll: share(total(XF), total(XA)),
        xgfRollOther: share(total(OF), total(OA)),
        xgfRollLo: lo,
        xgfRollHi: hi,
        cfRoll: share(total(CF), total(CA)),
        ffRoll: share(total(FF), total(FA)),
        scfRoll: share(total('mediumDangerShotsFor') + total('highDangerShotsFor'), total('mediumDangerShotsAgainst') + total('highDangerShotsAgainst')),
        gfRoll: share(total('goalsFor'), total('goalsAgainst')),
        gd: gf == null ? null : gf - ga,
      };
    });
  };
  seasonCalc('trend', {
    title: 'Game-by-game 5-on-5 shares',
    description: "Each game's 5-on-5 xGF% and Corsi %, 10-game rolling 5-on-5 shares with a 90% range for the rolling xGF% (from resampling the games in each 10-game window), the final score and goal differential. Expected goals and shot attempts follow the page's Adjusted/Raw switch.",
    inputs: ['games', 'gamesArchive'],
    fn: (gamesNow, gamesPast) => trendOf(dash.params().xg === 'adj', dash.params().season, gamesNow, gamesPast),
  });

  seasonCalc('units', {
    title: 'Line and pairing shares',
    description: "Each Sharks forward line and defence pairing at 5-on-5: its players, minutes together and on-ice shares. Expected goals and shot attempts follow the page's Adjusted/Raw switch. In Adjusted mode, xGF% also gets a shrunk estimate toward 50% with a 90% range (none in Raw mode), using the skater k for forwards (lines) or defencemen (pairings) and the unit's minutes together.",
    inputs: ['lines', 'linesArchive', 'games', 'kValues'],
    fn: (linesNow, linesPast, gamesNow, kValues) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
      const adj = dash.params().xg === 'adj';
      const lines = keep(linesNow, linesPast);
      const share = (f, a) => (f + a > 0 ? Math.round((1000 * f) / (f + a)) / 10 : null);
      const round1 = (x) => Math.round(x * 10) / 10;
      const kOf = (unit) => kValues.find((r) => r.metric === 'xgf' && r.xg === (adj ? 'adj' : 'raw') && r.pos === (unit === 'pairing' ? 'D' : 'F'));
      return lines.map((l) => {
        const xgf = adj ? share(l.flurryScoreVenueAdjustedxGoalsFor, l.flurryScoreVenueAdjustedxGoalsAgainst) : share(l.xGoalsFor, l.xGoalsAgainst);
        const toi = Math.round(l.icetime / 60);
        const k = kOf(l.unit);
        const w = k ? (l.icetime / 60) / (l.icetime / 60 + k.k) : null;
        const shr = adj && k && xgf != null ? w * xgf + (1 - w) * 50 : null; // Adjusted mode only
        const half = k ? 1.645 * Math.sqrt(k.sigma2 / (l.icetime / 60 + k.k)) : null;
        return {
          lineId: l.lineId,
          unit: l.unit,
          name: l.name.replace(/ (line|pairing)$/, ''),
          // MoneyPuck's line id is the members' 7-digit player ids run together.
          memberIds: (l.lineId.length % 7 === 0 ? l.lineId.match(/.{7}/g) : []).join(','),
          toi,
          cf: adj ? share(l.scoreAdjustedShotsAttemptsFor, l.scoreAdjustedShotsAttemptsAgainst) : share(l.shotAttemptsFor, l.shotAttemptsAgainst),
          xgf,
          xgfOther: adj ? share(l.xGoalsFor, l.xGoalsAgainst) : share(l.flurryScoreVenueAdjustedxGoalsFor, l.flurryScoreVenueAdjustedxGoalsAgainst),
          xgfShr: shr == null ? null : round1(shr),
          xgfLo: shr == null ? null : round1(shr - half),
          xgfHi: shr == null ? null : round1(shr + half),
          reliability: w == null ? null : Math.round(w * 100) / 100,
          scf: share(l.mediumDangerShotsFor + l.highDangerShotsFor, l.mediumDangerShotsAgainst + l.highDangerShotsAgainst),
          goalsFor: l.goalsFor,
          goalsAgainst: l.goalsAgainst,
        };
      });
    },
  });

  seasonCalc('linePlayers', {
    title: 'Players in lines and pairings',
    description: "Everyone who appears in a Sharks line or pairing this season, named from MoneyPuck's league skater list (which also covers players traded away), with the minutes each player's listed combinations played.",
    inputs: ['units', 'leagueSkaters', 'leagueSkatersArchive', 'games'],
    fn: (units, leagueNow, leaguePast, gamesNow) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const names = new Map(leagueNow.concat(leaguePast).filter((r) => r.season === season).map((r) => [r.playerId, r.name]));
      const byId = new Map();
      for (const u of units) {
        for (const id of u.memberIds ? u.memberIds.split(',') : []) {
          const p = byId.get(id) || { playerId: id, name: names.get(id) || `Player ${id}`, group: u.unit === 'pairing' ? 'D' : 'F', minutes: 0 };
          p.minutes += u.toi;
          byId.set(id, p);
        }
      }
      return [...byId.values()]
        .map((p) => ({ ...p, last: p.name.split(' ').slice(1).join(' ') || p.name }))
        .sort((a, b) => a.last.localeCompare(b.last));
    },
  });

  seasonCalc('percentiles', {
    title: 'NHL percentiles',
    description: "Where each Sharks skater's 5-on-5 numbers rank among NHL forwards or defencemen with 100+ minutes at 5-on-5. On-ice expected goals and shot attempts follow the page's Adjusted/Raw switch for every player alike (relative xGF% scales each team's raw off-ice xG by that team's adjusted/raw ratio, since MoneyPuck publishes no adjusted off-ice numbers). In Adjusted mode, for the six shrunk stats the percentile compares shrunk values with shrunk values and the observed value's percentile is kept as PctObs; in Raw mode every percentile compares values as they happened.",
    inputs: ['leagueSkaters', 'leagueSkatersArchive', 'league', 'leagueArchive', 'games', 'kValues', 'priors'],
    fn: (leagueNow, leaguePast, teamsNow, teamsPast, gamesNow, kValues, priors) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
      const adj = dash.params().xg === 'adj';
      const league = keep(leagueNow, leaguePast);
      const minMinutes = 100;
      const team = 'SJS';
      const lowerIsBetter = ['xga60'];
      const pct = (f, a) => (f + a > 0 ? (100 * f) / (f + a) : null);
      const per60 = (n, sec) => (n * 3600) / sec;
      const round = (x, dp) => Math.round(x * 10 ** dp) / 10 ** dp;
      const ratio = new Map(keep(teamsNow, teamsPast).filter((t) => t.situation === '5on5').map((t) => [t.team, {
        f: adj ? t.flurryScoreVenueAdjustedxGoalsFor / t.xGoalsFor : 1,
        a: adj ? t.flurryScoreVenueAdjustedxGoalsAgainst / t.xGoalsAgainst : 1,
      }]));
      const F = adj ? 'OnIce_F_flurryScoreVenueAdjustedxGoals' : 'OnIce_F_xGoals';
      const A = adj ? 'OnIce_A_flurryScoreVenueAdjustedxGoals' : 'OnIce_A_xGoals';
      const metricsOf = (r) => {
        const q = ratio.get(r.team) ?? { f: 1, a: 1 };
        const onX = pct(r[F], r[A]);
        const offX = pct(r.OffIce_F_xGoals * q.f, r.OffIce_A_xGoals * q.a);
        return {
          xgf: onX,
          cf: adj ? pct(r.OnIce_F_scoreAdjustedShotsAttempts, r.OnIce_A_scoreAdjustedShotsAttempts) : pct(r.OnIce_F_shotAttempts, r.OnIce_A_shotAttempts),
          ff: adj ? pct(r.OnIce_F_scoreAdjustedUnblockedShotAttempts, r.OnIce_A_scoreAdjustedUnblockedShotAttempts) : pct(r.OnIce_F_unblockedShotAttempts, r.OnIce_A_unblockedShotAttempts),
          scf: pct(r.OnIce_F_mediumDangerShots + r.OnIce_F_highDangerShots, r.OnIce_A_mediumDangerShots + r.OnIce_A_highDangerShots),
          gf: pct(r.OnIce_F_goals, r.OnIce_A_goals),
          relxgf: onX != null && offX != null ? onX - offX : null,
          xgf60: per60(r[F], r.icetime),
          xga60: per60(r[A], r.icetime),
          p60: per60(r.I_F_points, r.icetime),
          isc60: per60(r.I_F_mediumDangerShots + r.I_F_highDangerShots, r.icetime),
          ixg60: per60(r.I_F_xGoals, r.icetime),
          gsgp: r.games_played > 0 ? r.gameScore / r.games_played : null,
        };
      };
      // Shrinkage toward the position average (see the players calc): k and sigma2 from kValues, n = 5-on-5 minutes.
      const mode = (metric) => (['xgf', 'xgf60', 'xga60'].includes(metric) ? (adj ? 'adj' : 'raw') : metric === 'relxgf' ? 'raw' : '');
      const kv = new Map(kValues.map((r) => [`${r.metric}|${r.xg ?? ''}|${r.pos}`, r]));
      const prior = new Map(priors.map((p) => [p.group, p]));
      const SHRUNK = ['xgf', 'relxgf', 'xgf60', 'xga60', 'p60', 'ixg60'];
      const shrinkAll = (p) => {
        const n = p.r.icetime / 60;
        p.s = {};
        for (const m of SHRUNK) {
          const k = kv.get(`${m}|${mode(m)}|${p.group}`);
          const pr = prior.get(p.group);
          const obs = p.m[m];
          if (!adj || !k || !pr || obs == null) { p.s[m] = null; continue; }
          const w = n / (n + k.k);
          const shr = w * obs + (1 - w) * pr[m];
          const half = 1.645 * Math.sqrt(k.sigma2 / (n + k.k));
          p.s[m] = { shr, lo: shr - half, hi: shr + half };
        }
        return p;
      };
      const pool = league.filter((r) => r.icetime >= minMinutes * 60)
        .map((r) => shrinkAll({ r, group: r.position === 'D' ? 'D' : 'F', m: metricsOf(r) }));
      const rank = (k, v, vals) => {
        const better = lowerIsBetter.includes(k) ? vals.filter((x) => x > v).length : vals.filter((x) => x < v).length;
        const ties = vals.filter((x) => x === v).length;
        return Math.round((100 * (better + ties / 2)) / vals.length);
      };
      const out = [];
      for (const p of pool) {
        if (p.r.team !== team) continue;
        const peers = pool.filter((q) => q.group === p.group);
        const row = { playerId: p.r.playerId, group: p.group, poolSize: peers.length, minMinutes };
        for (const [k, v] of Object.entries(p.m)) {
          const dp = k.endsWith('60') || k === 'gsgp' ? 2 : 1;
          const vals = peers.map((q) => q.m[k]).filter((x) => x != null);
          if (v == null || !vals.length) { row[k] = null; row[k + 'Pct'] = null; continue; }
          row[k] = round(v, dp);
          const obsPct = rank(k, v, vals);
          if (p.s[k]) {
            const svals = peers.map((q) => q.s[k]?.shr).filter((x) => x != null);
            row[k + 'Shr'] = round(p.s[k].shr, dp);
            row[k + 'Lo'] = round(p.s[k].lo, dp);
            row[k + 'Hi'] = round(p.s[k].hi, dp);
            row[k + 'Pct'] = rank(k, p.s[k].shr, svals);
            row[k + 'PctObs'] = obsPct;
          } else {
            row[k + 'Pct'] = obsPct;
          }
        }
        out.push(row);
      }
      return out;
    },
  });

  seasonCalc('playerGames', {
    title: 'Skater game logs',
    description: "Each Sharks skater's games: all-situation scoring, ice time and Game Score, 5-on-5 on-ice shares, and the skater's 10-game rolling shares and Game Score average. On-ice expected goals and shot attempts follow the page's Adjusted/Raw switch.",
    inputs: ['skaterGames', 'skaterGamesArchive', 'games', 'gamesArchive'],
    fn: (rowsNow, rowsPast, gamesNow, gamesPast) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
      const adj = dash.params().xg === 'adj';
      const rows = keep(rowsNow, rowsPast);
      const games = keep(gamesNow, gamesPast);
      const span = 10;
      const share = (f, a) => (f + a > 0 ? Math.round((1000 * f) / (f + a)) / 10 : null);
      const XF = adj ? 'OnIce_F_flurryScoreVenueAdjustedxGoals' : 'OnIce_F_xGoals';
      const XA = adj ? 'OnIce_A_flurryScoreVenueAdjustedxGoals' : 'OnIce_A_xGoals';
      const OF = adj ? 'OnIce_F_xGoals' : 'OnIce_F_flurryScoreVenueAdjustedxGoals';
      const OA = adj ? 'OnIce_A_xGoals' : 'OnIce_A_flurryScoreVenueAdjustedxGoals';
      const CF = adj ? 'OnIce_F_scoreAdjustedShotsAttempts' : 'OnIce_F_shotAttempts';
      const CA = adj ? 'OnIce_A_scoreAdjustedShotsAttempts' : 'OnIce_A_shotAttempts';
      const finals = new Map(games.filter((g) => g.situation === 'all').map((g) => [g.gameId, g]));
      const byPlayer = new Map();
      for (const r of rows) {
        if (!byPlayer.has(r.playerId)) byPlayer.set(r.playerId, new Map());
        const perGame = byPlayer.get(r.playerId);
        if (!perGame.has(r.gameId)) perGame.set(r.gameId, {});
        perGame.get(r.gameId)[r.situation] = r;
      }
      const out = [];
      for (const [playerId, perGame] of byPlayer) {
        const list = [...perGame.values()].filter((s) => s.all).sort((a, b) => a.all.gameDate.localeCompare(b.all.gameDate));
        list.forEach((s, i) => {
          const win = list.slice(Math.max(0, i - span + 1), i + 1);
          const total = (k) => win.reduce((t, w) => t + (w['5on5'] ? w['5on5'][k] : 0), 0);
          const gsAvg = win.reduce((t, w) => t + w.all.gameScore, 0) / win.length;
          const all = s.all;
          const ev = s['5on5'];
          const fin = finals.get(all.gameId);
          const sec = Math.round(all.icetime);
          const outcome = !fin ? '' : fin.goalsFor > fin.goalsAgainst ? 'W' : fin.goalsFor < fin.goalsAgainst ? 'L' : 'SO';
          out.push({
            rowId: `${playerId}-${all.gameId}`,
            playerId,
            gameId: all.gameId,
            n: i + 1,
            date: all.gameDate,
            matchup: `${all.homeAway === 'home' ? 'vs' : 'at'} ${all.opponent}`,
            result: fin ? `${outcome} ${fin.goalsFor}–${fin.goalsAgainst}` : '',
            toiText: `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`,
            g: all.I_F_goals,
            a: all.I_F_primaryAssists + all.I_F_secondaryAssists,
            p: all.I_F_points,
            ixgGame: Math.round(all.I_F_xGoals * 100) / 100,
            gameScore: Math.round(all.gameScore * 100) / 100,
            gsRoll: Math.round(gsAvg * 100) / 100,
            cf: ev ? share(ev[CF], ev[CA]) : null,
            xgf: ev ? share(ev[XF], ev[XA]) : null,
            xgfOther: ev ? share(ev[OF], ev[OA]) : null,
            cfRoll: share(total(CF), total(CA)),
            xgfRoll: share(total(XF), total(XA)),
            xgfRollOther: share(total(OF), total(OA)),
          });
        });
      }
      return out;
    },
  });

  seasonCalc('standing', {
    title: 'Standings and special teams',
    description: "The Sharks' record, points percentage, power play, penalty kill and faceoffs from the NHL's official stats, their even-strength zone time from NHL EDGE, and their rank among NHL teams.",
    inputs: ['nhlTeams', 'nhlTeamsArchive', 'games'],
    fn: (teamsNow, teamsPast, gamesNow) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
      const teams = keep(teamsNow, teamsPast);
      const name = 'San Jose Sharks';
      const ordinal = (n) => {
        const s = ['th', 'st', 'nd', 'rd'];
        const v = n % 100;
        return n + (s[(v - 20) % 10] || s[v] || s[0]);
      };
      const sj = teams.find((t) => t.teamFullName === name);
      if (!sj) return [];
      const row = { record: `${sj.wins}–${sj.losses}–${sj.otLosses}`, points: sj.points, gp: sj.gamesPlayed, teams: teams.length };
      for (const [k, f] of [['pointPct', 'pointPct'], ['pp', 'powerPlayPct'], ['pk', 'penaltyKillPct'], ['fo', 'faceoffWinPct']]) {
        row[k] = Math.round(sj[f] * 1000) / 10;
        row[k + 'RankLabel'] = ordinal(teams.filter((t) => t[f] > sj[f]).length + 1);
      }
      // Even-strength zone time from NHL EDGE: the Sharks' split, their rank and the league median.
      const zoned = teams.filter((t) => t.ozEs != null);
      if (sj.ozEs != null) {
        row.oz = Math.round(sj.ozEs * 1000) / 10;
        row.nz = Math.round(sj.nzEs * 1000) / 10;
        row.dz = Math.round(sj.dzEs * 1000) / 10;
        row.ozRankLabel = ordinal(zoned.filter((t) => t.ozEs > sj.ozEs).length + 1);
        row.ozMedian = Math.round(d3.median(zoned, (t) => t.ozEs) * 1000) / 10;
      }
      return [row];
    },
  });

  // The power play and penalty kill over the season, from the NHL's per-game counts.
  seasonCalc('stTrend', {
    title: 'Power play and penalty kill by game',
    description: "The Sharks' power play and penalty kill game by game, from the NHL's official per-game counts: power-play opportunities and goals, times shorthanded and power-play goals against. For each game, the 10-game rolling PP% (goals over opportunities) and PK% (1 minus goals against over times shorthanded), season to date before game 10, with the counts behind them, and the NHL's PP% and PK% for the season (all 32 teams' counts summed), which the tiles draw as the reference line.",
    inputs: ['specialGames', 'specialGamesArchive', 'games'],
    fn: (gamesNowSt, gamesPastSt, gamesNow) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const rows = gamesNowSt.concat(gamesPastSt).filter((r) => r.season === season);
      const games = rows.filter((r) => r.team === 'SJS').sort((a, b) => a.gameDate.localeCompare(b.gameDate) || a.gameId - b.gameId);
      const nhl = rows.find((r) => r.team === 'NHL');
      const span = 10;
      const pp = (goals, opps) => (opps > 0 ? Math.round((1000 * goals) / opps) / 10 : null);
      const pk = (goals, times) => (times > 0 ? Math.round(1000 - (1000 * goals) / times) / 10 : null);
      const ppRef = nhl ? pp(nhl.ppGoalsFor, nhl.ppOpportunities) : null;
      const pkRef = nhl ? pk(nhl.ppGoalsAgainst, nhl.timesShorthanded) : null;
      const sum = (part, k) => part.reduce((t, r) => t + r[k], 0);
      return games.map((g, i) => {
        const win = games.slice(Math.max(0, i - span + 1), i + 1);
        const toDate = games.slice(0, i + 1);
        const row = {
          n: i + 1, gameId: g.gameId, date: g.gameDate, opponent: g.opponent, homeAway: g.homeAway,
          ppOpportunities: g.ppOpportunities, ppGoalsFor: g.ppGoalsFor,
          timesShorthanded: g.timesShorthanded, ppGoalsAgainst: g.ppGoalsAgainst,
          windowFrom: i + 2 - win.length,
          ppRollOpp: sum(win, 'ppOpportunities'), ppRollGoals: sum(win, 'ppGoalsFor'),
          pkRollTimes: sum(win, 'timesShorthanded'), pkRollGoals: sum(win, 'ppGoalsAgainst'),
          ppSeason: pp(sum(toDate, 'ppGoalsFor'), sum(toDate, 'ppOpportunities')),
          pkSeason: pk(sum(toDate, 'ppGoalsAgainst'), sum(toDate, 'timesShorthanded')),
          ppRef, pkRef,
        };
        row.ppRoll = pp(row.ppRollGoals, row.ppRollOpp);
        row.pkRoll = pk(row.pkRollGoals, row.pkRollTimes);
        return row;
      });
    },
  });

  const stTeamOf = (adj, picked, leagueNow, leaguePast, gamesNow) => {
    const season = String(picked || '') || (gamesNow[0] ? gamesNow[0].season : '');
    const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
    const league = keep(leagueNow, leaguePast);
    const team = 'SJS';
    const round = (x, dp) => Math.round(x * 10 ** dp) / 10 ** dp;
    const ordinal = (n) => {
      const s = ['th', 'st', 'nd', 'rd'];
      const v = n % 100;
      return n + (s[(v - 20) % 10] || s[v] || s[0]);
    };
    const rate = (t, k) => (t[k] * 3600) / t.iceTime;
    const avg = (rows, k) => (rows.reduce((s, t) => s + t[k], 0) * 3600) / rows.reduce((s, t) => s + t.iceTime, 0);
    const pp = league.filter((t) => t.situation === '5on4');
    const pk = league.filter((t) => t.situation === '4on5');
    const sjPP = pp.find((t) => t.team === team);
    const sjPK = pk.find((t) => t.team === team);
    if (!sjPP || !sjPK) return [];
    // adj: MoneyPuck's flurry-, score- and venue-adjusted xG, where the league file has it (an older file's loader fills it from raw).
    const XF = adj ? 'flurryScoreVenueAdjustedxGoalsFor' : 'xGoalsFor';
    const XA = adj ? 'flurryScoreVenueAdjustedxGoalsAgainst' : 'xGoalsAgainst';
    const ppRank = pp.filter((t) => rate(t, XF) > rate(sjPP, XF)).length + 1;
    const pkRank = pk.filter((t) => rate(t, XA) < rate(sjPK, XA)).length + 1;
    return [{
      ppXgf60: round(rate(sjPP, XF), 2),
      ppXgf60RankLabel: ordinal(ppRank),
      ppXgf60Rank: ppRank,
      ppXgf60Avg: round(avg(pp, XF), 2),
      pkXga60: round(rate(sjPK, XA), 2),
      pkXga60RankLabel: ordinal(pkRank),
      pkXga60Rank: pkRank,
      pkXga60Avg: round(avg(pk, XA), 2),
      ppTeams: pp.length,
      pkTeams: pk.length,
      xgVersion: adj && !sjPP.xgAdjMissing && !sjPK.xgAdjMissing ? 'adjusted' : 'raw',
    }];
  };
  seasonCalc('stTeam', {
    title: 'Special teams expected goals',
    description: "The Sharks' power-play xGF/60 and penalty-kill xGA/60, their NHL rank, and the league averages.",
    inputs: ['league', 'leagueArchive', 'games'],
    fn: (leagueNow, leaguePast, gamesNow) => stTeamOf(false, dash.params().season, leagueNow, leaguePast, gamesNow),
  });

  seasonCalc('roles', {
    title: 'Special teams, discipline and puck battles',
    description: "Each Sharks skater's power-play and penalty-kill usage and on-ice expected goals, penalties drawn and taken, takeaways, giveaways, hits, blocks and faceoffs this season.",
    inputs: ['skaters', 'skatersArchive', 'games'],
    fn: (skatersNow, skatersPast, gamesNow) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
      const skaters = keep(skatersNow, skatersPast);
      const round = (x, dp) => Math.round(x * 10 ** dp) / 10 ** dp;
      const mmss = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
      const minSec = 600; // 10 minutes before on-ice rates show
      const bySit = new Map();
      for (const r of skaters) {
        if (!bySit.has(r.playerId)) bySit.set(r.playerId, {});
        bySit.get(r.playerId)[r.situation] = r;
      }
      const out = [];
      for (const [playerId, s] of bySit) {
        const all = s.all;
        if (!all || !all.games_played) continue;
        const pp = s['5on4'];
        const pk = s['4on5'];
        const ppSec = pp ? pp.icetime : 0;
        const pkSec = pk ? pk.icetime : 0;
        const ppPerGame = Math.round(ppSec / all.games_played);
        const pkPerGame = Math.round(pkSec / all.games_played);
        const faceoffs = all.faceoffsWon + all.faceoffsLost;
        out.push({
          playerId,
          name: all.name,
          last: all.name.split(' ').slice(1).join(' ') || all.name,
          pos: all.position,
          gp: all.games_played,
          ppToiGP: mmss(ppPerGame),
          ppToiSec: ppPerGame,
          ppMin: Math.round(ppSec / 60),
          ppG: pp ? pp.I_F_goals : 0,
          ppP: pp ? pp.I_F_points : 0,
          ppXgf60: ppSec >= minSec ? round((pp.OnIce_F_xGoals * 3600) / ppSec, 2) : null,
          ppGf: pp ? pp.OnIce_F_goals : 0,
          pkToiGP: mmss(pkPerGame),
          pkToiSec: pkPerGame,
          pkMin: Math.round(pkSec / 60),
          pkXga60: pkSec >= minSec ? round((pk.OnIce_A_xGoals * 3600) / pkSec, 2) : null,
          pkGa: pk ? pk.OnIce_A_goals : 0,
          penDrawn: all.penaltiesDrawn,
          penTaken: all.penalties,
          penNet: all.penaltiesDrawn - all.penalties,
          takeaways: all.I_F_takeaways,
          giveaways: all.I_F_giveaways,
          possNet: all.I_F_takeaways - all.I_F_giveaways,
          hits: all.I_F_hits,
          blocks: all.shotsBlockedByPlayer,
          fow: all.faceoffsWon,
          fol: all.faceoffsLost,
          fo: faceoffs >= 50 ? round((100 * all.faceoffsWon) / faceoffs, 1) : null,
        });
      }
      return out;
    },
  });

  seasonCalc('tracking', {
    title: 'Skating and tracking',
    description: "Each Sharks skater's NHL EDGE tracking numbers, with EDGE's league percentile against players at the same position, and the skater's even-strength time in each zone against the NHL average at that position and their rank among Sharks skaters. Miles per 60 and its percentile are EDGE's. 20+ mph bursts per 60, which EDGE does not publish, is EDGE's burst count over MoneyPuck's all-situations ice time, and its percentile is worked out in the data build against every NHL skater the way EDGE ranks its own per-60 numbers.",
    inputs: ['edge', 'edgeArchive', 'skaters', 'skatersArchive', 'games'],
    fn: (edgeNow, edgePast, skatersNow, skatersPast, gamesNow) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
      const edge = keep(edgeNow, edgePast);
      const skaters = keep(skatersNow, skatersPast);
      const round = (x, dp) => (x == null ? null : Math.round(x * 10 ** dp) / 10 ** dp);
      const pct = (p) => (p == null ? null : Math.round(p * 100));
      const games = new Map(skaters.filter((s) => s.situation === 'all').map((s) => [s.playerId, s.games_played]));
      const zoned = edge.map((e) => e.ozEs ?? e.ozTimeEs).filter((v) => v != null);
      return edge.map((e) => ({
        playerId: e.playerId,
        name: e.name,
        last: e.name.split(' ').slice(1).join(' ') || e.name,
        pos: e.position,
        speedMax: round(e.speedMax, 1),
        speedMaxPct: pct(e.speedMaxPct),
        bursts20: e.bursts20,
        bursts20Pct: pct(e.bursts20Pct),
        distance: round(e.distance, 1),
        distancePct: pct(e.distancePct),
        milesPerGame: e.distance != null && games.get(e.playerId) ? round(e.distance / games.get(e.playerId), 2) : null,
        distancePer60: round(e.distancePer60, 2),
        distancePer60Pct: pct(e.distancePer60Pct),
        bursts20Per60: round(e.bursts20Per60, 1),
        bursts20Per60Pct: pct(e.bursts20Per60Pct),
        shotSpeed: round(e.shotSpeed, 1),
        shotSpeedPct: pct(e.shotSpeedPct),
        ozTime: (e.ozEs ?? e.ozTimeEs) == null ? null : round((e.ozEs ?? e.ozTimeEs) * 100, 1),
        ozTimePct: pct(e.ozEsPct ?? e.ozTimeEsPct),
        nzTime: e.nzEs == null ? null : round(e.nzEs * 100, 1),
        dzTime: e.dzEs == null ? null : round(e.dzEs * 100, 1),
        ozLeague: e.ozEsLeague == null ? null : round(e.ozEsLeague * 100, 1),
        ozVsLeague: (e.ozEs ?? e.ozTimeEs) == null || e.ozEsLeague == null ? null : round(((e.ozEs ?? e.ozTimeEs) - e.ozEsLeague) * 100, 1),
        ozStarts: e.ozStarts == null ? null : round(e.ozStarts * 100, 1),
        nzLeague: e.nzEsLeague == null ? null : round(e.nzEsLeague * 100, 1),
        dzLeague: e.dzEsLeague == null ? null : round(e.dzEsLeague * 100, 1),
        ozTeamRank: (e.ozEs ?? e.ozTimeEs) == null ? null : zoned.filter((o) => o > (e.ozEs ?? e.ozTimeEs)).length + 1,
        ozTeamCount: (e.ozEs ?? e.ozTimeEs) == null ? null : zoned.length,
      }));
    },
  });

  seasonCalc('leagueStrip', {
    title: 'Sharks among NHL teams',
    description: "Every NHL team's value on each team metric, and its rank, for the league comparison chart. 5-on-5 goal rates, 5-on-5 shares and special-teams xG rates are from MoneyPuck; points %, power play %, penalty kill % and faceoff % are the NHL's; even-strength OZ time % is NHL EDGE's. 5-on-5 xGF%, Corsi % and Fenwick % follow the page's Adjusted/Raw switch (valueOther is the other version).",
    inputs: ['league', 'leagueArchive', 'nhlTeams', 'nhlTeamsArchive', 'games'],
    fn: (leagueNow, leaguePast, nhlNow, nhlPast, gamesNow) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
      const adj = dash.params().xg === 'adj';
      const league = keep(leagueNow, leaguePast);
      const nhl = keep(nhlNow, nhlPast);
      const round = (x, dp) => Math.round(x * 10 ** dp) / 10 ** dp;
      const share = (f, a) => (100 * f) / (f + a);
      const out = [];
      const add = (metric, teams, valueOf, nameOf, isSharks, lowerIsBetter, dp, otherOf) => {
        const vals = teams.map((t) => ({ team: nameOf(t), value: valueOf(t), other: otherOf ? otherOf(t) : null, sharks: isSharks(t) })).filter((v) => Number.isFinite(v.value));
        for (const v of vals) {
          const rank = vals.filter((o) => (lowerIsBetter ? o.value < v.value : o.value > v.value)).length + 1;
          out.push({ rowId: `${metric}-${v.team}`, metric, team: v.team, value: round(v.value, dp), valueOther: v.other == null ? null : round(v.other, dp), rank, sharks: v.sharks, lowerIsBetter });
        }
      };
      const mp = (sit) => league.filter((t) => t.situation === sit);
      const abbr = (t) => t.team;
      const isSJ = (t) => t.team === 'SJS';
      const full = (t) => t.teamFullName;
      const isSJfull = (t) => t.teamFullName === 'San Jose Sharks';
      const xgAdj = (t) => share(t.flurryScoreVenueAdjustedxGoalsFor, t.flurryScoreVenueAdjustedxGoalsAgainst);
      const xgRaw = (t) => share(t.xGoalsFor, t.xGoalsAgainst);
      const cfAdj = (t) => share(t.scoreAdjustedShotsAttemptsFor, t.scoreAdjustedShotsAttemptsAgainst);
      const cfRaw = (t) => share(t.shotAttemptsFor, t.shotAttemptsAgainst);
      const ffAdj = (t) => share(t.scoreAdjustedUnblockedShotAttemptsFor, t.scoreAdjustedUnblockedShotAttemptsAgainst);
      const ffRaw = (t) => share(t.unblockedShotAttemptsFor, t.unblockedShotAttemptsAgainst);
      add('gf60', mp('5on5'), (t) => (t.goalsFor * 3600) / t.iceTime, abbr, isSJ, false, 2);
      add('ga60', mp('5on5'), (t) => (t.goalsAgainst * 3600) / t.iceTime, abbr, isSJ, true, 2);
      add('xgf', mp('5on5'), adj ? xgAdj : xgRaw, abbr, isSJ, false, 1, adj ? xgRaw : xgAdj);
      add('cf', mp('5on5'), adj ? cfAdj : cfRaw, abbr, isSJ, false, 1, adj ? cfRaw : cfAdj);
      add('ff', mp('5on5'), adj ? ffAdj : ffRaw, abbr, isSJ, false, 1, adj ? ffRaw : ffAdj);
      add('scf', mp('5on5'), (t) => share(t.mediumDangerShotsFor + t.highDangerShotsFor, t.mediumDangerShotsAgainst + t.highDangerShotsAgainst), abbr, isSJ, false, 1);
      add('gf', mp('5on5'), (t) => share(t.goalsFor, t.goalsAgainst), abbr, isSJ, false, 1);
      add('pointPct', nhl, (t) => t.pointPct * 100, full, isSJfull, false, 1);
      add('pp', nhl, (t) => t.powerPlayPct * 100, full, isSJfull, false, 1);
      add('ppXgf60', mp('5on4'), (t) => (t.xGoalsFor * 3600) / t.iceTime, abbr, isSJ, false, 2);
      add('pk', nhl, (t) => t.penaltyKillPct * 100, full, isSJfull, false, 1);
      add('pkXga60', mp('4on5'), (t) => (t.xGoalsAgainst * 3600) / t.iceTime, abbr, isSJ, true, 2);
      add('fo', nhl, (t) => t.faceoffWinPct * 100, full, isSJfull, false, 1);
      add('oz', nhl.filter((t) => t.ozEs != null), (t) => t.ozEs * 100, full, isSJfull, false, 1);
      return out;
    },
  });

  const teamRatesOf = (adj, picked, leagueNow, leaguePast, gamesNow) => {
    const season = String(picked || '') || (gamesNow[0] ? gamesNow[0].season : '');
    const league = leagueNow.concat(leaguePast).filter((r) => r.season === season);
    const r60 = (n, t) => Math.round(((n * 3600) / t.iceTime) * 100) / 100;
    return league.filter((t) => t.situation === '5on5').map((t) => ({
      team: t.team,
      xgf60: r60(adj ? t.flurryScoreVenueAdjustedxGoalsFor : t.xGoalsFor, t),
      xga60: r60(adj ? t.flurryScoreVenueAdjustedxGoalsAgainst : t.xGoalsAgainst, t),
      xgf60Other: r60(adj ? t.xGoalsFor : t.flurryScoreVenueAdjustedxGoalsFor, t),
      xga60Other: r60(adj ? t.xGoalsAgainst : t.flurryScoreVenueAdjustedxGoalsAgainst, t),
      gf60: r60(t.goalsFor, t),
      ga60: r60(t.goalsAgainst, t),
      sharks: t.team === 'SJS',
    }));
  };
  seasonCalc('teamRates', {
    title: 'NHL teams: chances for and against',
    description: "Each NHL team's 5-on-5 expected goals and actual goals, for and against, per 60 minutes. Expected goals follow the page's Adjusted/Raw switch (xgf60Other and xga60Other are the other version).",
    inputs: ['league', 'leagueArchive', 'games'],
    fn: (leagueNow, leaguePast, gamesNow) => teamRatesOf(dash.params().xg === 'adj', dash.params().season, leagueNow, leaguePast, gamesNow),
  });

  seasonCalc('goalieTrend', {
    title: 'Goalie results by game',
    description: "Each Sharks goalie's goals saved above expected in every game the goalie played, and the goalie's running season total, placed on the team's game number.",
    inputs: ['goalieGames', 'goalieGamesArchive', 'games', 'gamesArchive'],
    fn: (goalieGamesNow, goalieGamesPast, gamesNow, gamesPast) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
      const goalieGames = keep(goalieGamesNow, goalieGamesPast);
      const games = keep(gamesNow, gamesPast);
      const order = games.filter((g) => g.situation === 'all').sort((a, b) => a.gameDate.localeCompare(b.gameDate)).map((g) => g.gameId);
      const gameNo = new Map(order.map((id, i) => [id, i + 1]));
      const running = new Map();
      return [...goalieGames].sort((a, b) => a.gameDate.localeCompare(b.gameDate)).map((g) => {
        const saved = g.xGoals - g.goals;
        const total = (running.get(g.playerId) ?? 0) + saved;
        running.set(g.playerId, total);
        return {
          rowId: `${g.playerId}-${g.gameId}`,
          playerId: g.playerId,
          name: g.name,
          n: gameNo.get(g.gameId) ?? null,
          date: g.gameDate,
          opponent: g.opponent,
          gsaxGame: Math.round(saved * 100) / 100,
          gsaxTotal: Math.round(total * 10) / 10,
          shots: g.ongoal,
          goals: g.goals,
        };
      });
    },
  });

  seasonCalc('goalieStats', {
    title: 'Goalie results',
    description: "Save percentage and goals saved above expected for each Sharks goalie, in all situations. GSAx's 90% luck range is plus or minus 1.645 times the square root of xgVar, the sum of xG × (1 − xG) over every unblocked shot the goalie faced: how much goals allowed would vary for an exactly average goalie facing the same shots.",
    inputs: ['goalies', 'goaliesArchive', 'games'],
    fn: (goaliesNow, goaliesPast, gamesNow) => {
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const keep = (now, past) => now.concat(past).filter((r) => r.season === season);
      const goalies = keep(goaliesNow, goaliesPast);
      const round = (x, dp) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);
      const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
      const byGoalie = new Map();
      for (const g of goalies) {
        if (!byGoalie.has(g.playerId)) byGoalie.set(g.playerId, {});
        byGoalie.get(g.playerId)[g.situation] = g;
      }
      const out = [];
      for (const [playerId, s] of byGoalie) {
        const all = s.all;
        const ev = s['5on5'];
        if (!all) continue;
        const gsax = all.xGoals - all.goals;
        const half = all.xgVar != null ? 1.645 * Math.sqrt(all.xgVar) : null;
        out.push({
          playerId,
          name: all.name,
          gp: all.games_played,
          sv: all.ongoal > 0 ? round(1 - all.goals / all.ongoal, 3) : null,
          sv5: ev && ev.ongoal > 0 ? round(1 - ev.goals / ev.ongoal, 3) : null,
          gsax: round(gsax, 1),
          gsaxLo: half == null ? null : round(gsax - half, 1),
          gsaxHi: half == null ? null : round(gsax + half, 1),
          gsaxLuck: half == null ? null : round(half, 1),
          gsaxRange: half == null ? '' : `${signed(gsax - half)} to ${signed(gsax + half)}`,
          gsaxVerdict: half == null ? '' : gsax - half > 0 ? 'above average beyond luck' : gsax + half < 0 ? 'below average beyond luck' : 'within luck of average',
          gsax60: all.icetime > 0 ? round(((all.xGoals - all.goals) * 3600) / all.icetime, 2) : null,
          hdgsax: round(all.highDangerxGoals - all.highDangerGoals, 1),
        });
      }
      return out.sort((a, b) => b.gp - a.gp);
    },
  });

  const pdoWatchOf = (picked, players, leagueNow, leaguePast, gamesNow) => {
    const season = String(picked || '') || (gamesNow[0] ? gamesNow[0].season : '');
    const league = leagueNow.concat(leaguePast).filter((r) => r.season === season);
    const goals = league.reduce((t, r) => t + r.OnIce_F_goals, 0);
    const shots = league.reduce((t, r) => t + r.OnIce_F_shotsOnGoal, 0);
    if (!shots) return [];
    const p = goals / shots; // league 5-on-5 shooting %; league save % is 1 - p, so league PDO is 1.000
    const round = (x, dp) => Math.round(x * 10 ** dp) / 10 ** dp;
    return players.filter((r) => r.window === 'season' && r.sogFor > 0 && r.sogAgainst > 0).map((r) => {
      const sd = Math.sqrt((p * (1 - p)) / r.sogFor + (p * (1 - p)) / r.sogAgainst);
      const lo = 1 - 1.645 * sd;
      const hi = 1 + 1.645 * sd;
      return {
        rowId: r.rowId,
        playerId: r.playerId,
        name: r.name,
        last: r.last,
        pos: r.pos,
        group: r.group,
        toi5: r.toi5,
        pdo: r.pdo,
        lo: round(lo, 3),
        hi: round(hi, 3),
        shPct: round((100 * r.goalsFor) / r.sogFor, 1),
        svPct: round(100 - (100 * r.goalsAgainst) / r.sogAgainst, 1),
        leagueShPct: round(100 * p, 1),
        goalsFor: r.goalsFor,
        goalsAgainst: r.goalsAgainst,
        goalsForAtAvg: round(r.sogFor * p, 1),
        goalsAgainstAtAvg: round(r.sogAgainst * p, 1),
        verdict: r.pdo > hi ? 'hot' : r.pdo < lo ? 'cold' : 'normal',
      };
    });
  };
  seasonCalc('pdoWatch', {
    title: 'PDO regression watch',
    description: "Each Sharks skater's 5-on-5 on-ice PDO (shooting % plus save %) against the range pure luck would give an average player on the same number of shots: 1.000 plus or minus 1.645 standard deviations, treating each shot for and against as a coin flip at the league's 5-on-5 shooting %. Outside the range, expect it to drift back.",
    inputs: ['players', 'leagueSkaters', 'leagueSkatersArchive', 'games'],
    fn: (players, leagueNow, leaguePast, gamesNow) => pdoWatchOf(dash.params().season, players, leagueNow, leaguePast, gamesNow),
  });

  // ----- The Overview's twins: Adjusted unless the Overview's own switch says Raw -----
  // The Overview has its own Adjusted/Raw switch (the ovxg param, Adjusted by default); the switch on the other tabs
  // (xg, Raw by default) never changes it. Each twin runs the same code as the calc it is named after, with the mode
  // and the season from the page.
  const ovAdj = () => dash.params().ovxg !== 'raw';
  const OV = " The Overview's copy: Adjusted (flurry-, score- and venue-adjusted expected goals, small samples shrunk) by default, raw when the Overview's own switch is set to Raw; the switch on the other tabs doesn't change it.";
  seasonCalc('ovPriors', {
    title: 'Position averages used for shrinkage (Overview)',
    description: `The NHL average for forwards and for defencemen, weighted by 5-on-5 minutes, of each stat the dashboard shrinks: the value a skater with no minutes yet is assumed to have.${OV}`,
    inputs: ['leagueSkaters', 'leagueSkatersArchive', 'league', 'leagueArchive', 'games'],
    fn: (skatersNow, skatersPast, leagueNow, leaguePast, gamesNow) => priorsOf(ovAdj(), dash.params().season, skatersNow, skatersPast, leagueNow, leaguePast, gamesNow),
  });
  seasonCalc('ovPlayers', {
    title: 'Skater metrics (Overview)',
    description: `Each Sharks skater's 5-on-5 on-ice shares, relative xGF%, PDO and per-60 rates for the season and the team's last 10 games, six of them shrunk toward the NHL position average with a 90% range, and whether each last-10 change is bigger than game-to-game noise.${OV}`,
    inputs: ['skaters', 'skatersArchive', 'skaterGames', 'skaterGamesArchive', 'games', 'gamesArchive', 'edge', 'edgeArchive', 'kValues', 'ovPriors'],
    fn: (skatersNow, skatersPast, skaterGamesNow, skaterGamesPast, gamesNow, gamesPast, edgeNow, edgePast, kValues, priors) => playersOf(ovAdj(), dash.params().season, skatersNow, skatersPast, skaterGamesNow, skaterGamesPast, gamesNow, gamesPast, edgeNow, edgePast, kValues, priors),
  });
  seasonCalc('ovSummary', {
    title: 'Team 5-on-5 summary (Overview)',
    description: `Sharks' season and last-10-game 5-on-5 shares, their rank among NHL teams and a 90% range from resampling the Sharks' games (2,000 draws, fixed seed), with whether the last 10 differ from the other games by more than game-to-game noise.${OV}`,
    inputs: ['league', 'leagueArchive', 'games', 'gamesArchive', 'ovPlayers'],
    fn: (leagueNow, leaguePast, gamesNow, gamesPast, players) => summaryOf(ovAdj(), dash.params().season, leagueNow, leaguePast, gamesNow, gamesPast, players),
  });
  seasonCalc('ovTrend', {
    title: 'Game-by-game 5-on-5 rates (Overview)',
    description: `Each game's 5-on-5 xGF% and the 10-game rolling 5-on-5 xGF/60 and xGA/60 (expected goals over the window's 5-on-5 ice time), the season's NHL average of each, the final score and goal differential (all situations; MoneyPuck leaves shootout goals out), and xgMode, adjusted or raw.${OV}`,
    inputs: ['games', 'gamesArchive', 'league', 'leagueArchive'],
    fn: (gamesNow, gamesPast, leagueNow, leaguePast) => {
      const adj = ovAdj();
      const rows = trendOf(adj, dash.params().season, gamesNow, gamesPast);
      if (!rows.length) return rows;
      const season = String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
      const ev = new Map(gamesNow.concat(gamesPast).filter((g) => g.season === season && g.situation === '5on5').map((g) => [g.gameId, g]));
      const league = leagueNow.concat(leaguePast).filter((t) => t.season === season && t.situation === '5on5');
      const per60 = (n, sec) => (sec > 0 ? Math.round(((n * 3600) / sec) * 100) / 100 : null);
      const sum = (list, k) => list.reduce((t, r) => t + r[k], 0);
      const [XF, XA] = adj ? ['flurryScoreVenueAdjustedxGoalsFor', 'flurryScoreVenueAdjustedxGoalsAgainst'] : ['xGoalsFor', 'xGoalsAgainst'];
      const leagueXgf60 = per60(sum(league, XF), sum(league, 'iceTime'));
      const leagueXga60 = per60(sum(league, XA), sum(league, 'iceTime'));
      const list = rows.map((r) => ev.get(r.gameId));
      return rows.map((r, i) => {
        const g = list[i];
        const win = list.slice(Math.max(0, i - 9), i + 1).filter(Boolean);
        return {
          ...r,
          xgf60: g ? per60(g[XF], g.iceTime) : null,
          xga60: g ? per60(g[XA], g.iceTime) : null,
          xgf60Roll: per60(sum(win, XF), sum(win, 'iceTime')),
          xga60Roll: per60(sum(win, XA), sum(win, 'iceTime')),
          rollGames: win.length,
          leagueXgf60,
          leagueXga60,
          xgMode: adj ? 'adjusted' : 'raw',
        };
      });
    },
  });
  seasonCalc('ovTeamRates', {
    title: 'NHL teams: chances for and against (Overview)',
    description: `Each NHL team's 5-on-5 expected goals and actual goals, for and against, per 60 minutes (xgf60Other and xga60Other are the other version).${OV}`,
    inputs: ['league', 'leagueArchive', 'games'],
    fn: (leagueNow, leaguePast, gamesNow) => teamRatesOf(ovAdj(), dash.params().season, leagueNow, leaguePast, gamesNow),
  });
  seasonCalc('ovStTeam', {
    title: 'Special teams expected goals (Overview)',
    description: `The Sharks' power-play xGF/60 (5 on 4) and penalty-kill xGA/60 (4 on 5), their NHL rank, and the league averages.${OV}`,
    inputs: ['league', 'leagueArchive', 'games'],
    fn: (leagueNow, leaguePast, gamesNow) => stTeamOf(ovAdj(), dash.params().season, leagueNow, leaguePast, gamesNow),
  });
  seasonCalc('ovPdoWatch', {
    title: 'PDO regression watch (Overview)',
    description: `Each Sharks skater's 5-on-5 on-ice PDO against the range pure luck would give an average player on the same number of shots: 1.000 plus or minus 1.645 standard deviations at the league's 5-on-5 shooting %.${OV}`,
    inputs: ['ovPlayers', 'leagueSkaters', 'leagueSkatersArchive', 'games'],
    fn: (players, leagueNow, leaguePast, gamesNow) => pdoWatchOf(dash.params().season, players, leagueNow, leaguePast, gamesNow),
  });
  // The seeded game bootstrap, for the Overview's own calcs (overview.js).
  window.sjCalc = { bootstrap };
