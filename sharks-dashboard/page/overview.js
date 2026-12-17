  // ===== Overview: the home tab. It has its own Adjusted/Raw switch (the ovxg param): Adjusted by default, and the
  // switch on the other tabs (xg, Raw by default) never changes it. =====
  // Calcs first (each declared for this season and, through sjSeason.calc, for past seasons), then the drawings.
  const SJ = window.sj;
  const S = window.sjSeason;
  const { DASH, makeTip, message, markSpan } = SJ;
  const TEAM = 'SJS';
  const TEAM_NAME = 'San Jose Sharks';
  const LAST_N = 10;
  // Adjusted unless the Overview's own switch says Raw; the expected-goals columns that go with it.
  const ovAdj = () => dash.params().ovxg !== 'raw';
  const xgCols = (adj) => (adj ? ['flurryScoreVenueAdjustedxGoalsFor', 'flurryScoreVenueAdjustedxGoalsAgainst'] : ['xGoalsFor', 'xGoalsAgainst']);
  const round = (x, dp) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);
  const ordinal = (n) => {
    if (n == null) return null;
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  };
  const seasonOf = (gamesNow) => String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
  const inSeason = (season, ...lists) => [].concat(...lists).filter((r) => r.season === season);
  const byDate = (a, b) => a.gameDate.localeCompare(b.gameDate);
  // Rank among teams: 1 + the number of teams strictly better.
  const rankOf = (list, get, mine, lowerBetter) => list.filter((t) => (lowerBetter ? get(t) < mine : get(t) > mine)).length + 1;
  const pctOfRank = (rank, n) => (n > 1 ? Math.round((100 * (n - rank)) / (n - 1)) : null);
  const signed = (v, dp = 1) => (v == null ? DASH : (v > 0 ? '+' : '') + v.toFixed(dp));
  const ADJ_NOTE = " Expected goals are flurry-, score- and venue-adjusted by default and raw when the Overview's own Adjusted/Raw switch is set to Raw (xgMode says which); the switch on the other tabs doesn't change them.";

  // ----- Status: record, points %, last game -----
  S.calc('ovStatus', {
    title: 'Overview: where the Sharks stand',
    description: "The Sharks' record, points and points % with its NHL rank (NHL official stats), and their last game: date, opponent, home or away, and the final score in all situations from MoneyPuck (which leaves shootout goals out, so a shootout shows level). current says whether the season shown is the one under way.",
    inputs: ['nhlTeams', 'nhlTeamsArchive', 'games', 'gamesArchive'],
    fn: (teamsNow, teamsPast, gamesNow, gamesPast) => {
      const season = seasonOf(gamesNow);
      const teams = inSeason(season, teamsNow, teamsPast);
      const sj = teams.find((t) => t.teamFullName === TEAM_NAME);
      const games = inSeason(season, gamesNow, gamesPast).filter((g) => g.situation === 'all').sort(byDate);
      if (!sj && !games.length) return [];
      const row = { rowId: 'status', season, current: !!gamesNow[0] && season === String(gamesNow[0].season), gp: games.length, teams: teams.length };
      if (sj) {
        row.record = `${sj.wins}–${sj.losses}–${sj.otLosses}`;
        row.points = sj.points;
        row.pointPct = round(sj.pointPct, 3);
        row.pointPctRank = rankOf(teams, (t) => t.pointPct, sj.pointPct);
        row.pointPctRankLabel = ordinal(row.pointPctRank);
      }
      const last = games[games.length - 1];
      if (last) {
        row.lastDate = last.gameDate;
        row.lastOpponent = last.opponent;
        row.lastVenue = last.homeAway === 'home' ? 'vs' : 'at';
        row.lastGf = last.goalsFor;
        row.lastGa = last.goalsAgainst;
        row.lastResult = last.goalsFor > last.goalsAgainst ? 'W' : last.goalsFor < last.goalsAgainst ? 'L' : 'SO';
      }
      return [row];
    },
  });

  // ----- Team 5-on-5 shooting and save %, and PDO against its luck range -----
  S.calc('ovLuck', {
    title: 'Overview: 5-on-5 finishing and saving',
    description: "Every NHL team's 5-on-5 shooting % (goals / shots on goal for) and save % (1 - goals / shots on goal against), from MoneyPuck's shot file, and the Sharks' PDO (the two added) against the range pure luck would give an average team on the same shots: 1.000 plus or minus 1.645 standard deviations, each shot for and against a coin flip at the league's 5-on-5 shooting % (the PDO regression watch's method). Ranks are of all teams, 1 = best.",
    inputs: ['shotTeams', 'shotTeamsArchive', 'games'],
    fn: (shotNow, shotPast, gamesNow) => {
      const season = seasonOf(gamesNow);
      const rows = inSeason(season, shotNow, shotPast).filter((r) => r.state === '5v5' && !String(r.group).startsWith('NHL'));
      const teams = new Map();
      for (const r of rows) {
        if (!teams.has(r.group)) teams.set(r.group, {});
        teams.get(r.group)[r.side] = r;
      }
      const list = [...teams.entries()].filter(([, t]) => t.for && t.against && t.for.sog > 0 && t.against.sog > 0)
        .map(([team, t]) => ({ team, sh: t.for.goals / t.for.sog, sv: 1 - t.against.goals / t.against.sog, f: t.for, a: t.against }));
      const me = list.find((t) => t.team === TEAM);
      if (!me) return [];
      const p = list.reduce((s, t) => s + t.f.goals, 0) / list.reduce((s, t) => s + t.f.sog, 0);
      const sd = Math.sqrt((p * (1 - p)) / me.f.sog + (p * (1 - p)) / me.a.sog);
      const pdo = me.sh + me.sv;
      const lo = 1 - 1.645 * sd;
      const hi = 1 + 1.645 * sd;
      const shRank = rankOf(list, (t) => t.sh, me.sh);
      const svRank = rankOf(list, (t) => t.sv, me.sv);
      return [{
        rowId: 'luck',
        shPct: round(100 * me.sh, 1),
        shRank,
        shRankLabel: ordinal(shRank),
        svPct: round(100 * me.sv, 1),
        svRank,
        svRankLabel: ordinal(svRank),
        pdo: round(pdo, 3),
        lo: round(lo, 3),
        hi: round(hi, 3),
        verdict: pdo > hi ? 'hot' : pdo < lo ? 'cold' : 'normal',
        leagueShPct: round(100 * p, 1),
        sogFor: me.f.sog,
        sogAgainst: me.a.sog,
        goalsFor: me.f.goals,
        goalsAgainst: me.a.goals,
        teams: list.length,
      }];
    },
  });

  // ----- Goal differential bridge: where the season's goal differential comes from -----
  const BRIDGE = [
    { k: 'chances', label: '5v5 chances', what: '5-on-5 xGF − xGA' },
    { k: 'finishing', label: '5v5 finishing', what: '5-on-5 goals for − xGF' },
    { k: 'goaltending', label: '5v5 goaltending', what: '5-on-5 xGA − goals against' },
    { k: 'pp', label: 'Power play', what: 'Goals for − against at 5 on 4' },
    { k: 'pk', label: 'Penalty kill', what: 'Goals for − against at 4 on 5' },
    { k: 'other', label: 'Other', what: 'Everything else: 4 on 4, 3 on 3, 5 on 3, empty nets and the rest' },
    { k: 'actual', label: '= Actual GD', what: 'Goal differential, all situations (MoneyPuck, no shootout goals)' },
  ];
  S.calc('ovBridge', {
    title: 'Overview: goal differential bridge',
    description: "The Sharks' goal differential split into parts that add up to it exactly: 5-on-5 chances (xGF - xGA), 5-on-5 finishing (goals for - xGF), 5-on-5 goaltending (xGA - goals against), power play (goals for - against at 5 on 4), penalty kill (at 4 on 5) and other (the rest), against the actual goal differential in all situations from the games file. MoneyPuck leaves shootout goals out, so the total can differ from the NHL standings. The three 5-on-5 parts are rounded to 0.1 so they add up to the 5-on-5 goal differential. Per 82 is the part over the games played times 82; rank is among all teams on the part per game played (1 = best), and the actual total's rank is the NHL standings' goal differential per game. Fails with a clear error if the parts do not add up to the actual goal differential within 0.05, or if the league and games files cover different games." + ADJ_NOTE,
    inputs: ['league', 'leagueArchive', 'games', 'gamesArchive', 'nhlTeams', 'nhlTeamsArchive'],
    fn: (...files) => bridgeOf(...files),
  });
  // The bridge rows, or an error when the files disagree. The read (below) works it out from the same files rather than
  // taking the bridge as an input, so that a morning when MoneyPuck's two files disagree blanks only the bridge.
  function bridgeOf(leagueNow, leaguePast, gamesNow, gamesPast, teamsNow, teamsPast) {
    const adj = ovAdj();
    const [XF, XA] = xgCols(adj);
    const season = seasonOf(gamesNow);
    const league = inSeason(season, leagueNow, leaguePast);
    const all = inSeason(season, gamesNow, gamesPast).filter((g) => g.situation === 'all');
    if (!all.length) return [];
    const at = (sit) => new Map(league.filter((t) => t.situation === sit).map((t) => [t.team, t]));
    const ev = at('5on5');
    const pp = at('5on4');
    const pk = at('4on5');
    const sj = { ev: ev.get(TEAM), pp: pp.get(TEAM), pk: pk.get(TEAM) };
    if (!sj.ev || !sj.pp || !sj.pk) return [];
    if (sj.ev.games_played !== all.length) {
      throw new Error(`Goal bridge: the league file covers ${sj.ev.games_played} Sharks games and the games file ${all.length}, so the parts and the total would not cover the same games.`);
    }
    const partOf = {
      chances: (t) => t.ev[XF] - t.ev[XA],
      finishing: (t) => t.ev.goalsFor - t.ev[XF],
      goaltending: (t) => t.ev[XA] - t.ev.goalsAgainst,
      pp: (t) => t.pp.goalsFor - t.pp.goalsAgainst,
      pk: (t) => t.pk.goalsFor - t.pk.goalsAgainst,
    };
    const actual = all.reduce((s, g) => s + g.goalsFor - g.goalsAgainst, 0);
    const raw = Object.fromEntries(Object.entries(partOf).map(([k, f]) => [k, f(sj)]));
    raw.other = actual - (raw.chances + raw.finishing + raw.goaltending + raw.pp + raw.pk);
    // The three 5-on-5 parts, rounded to 0.1 by largest remainder so that they add up to the 5-on-5 goal differential.
    const ev5 = sj.ev.goalsFor - sj.ev.goalsAgainst;
    const keys5 = ['chances', 'finishing', 'goaltending'];
    const tenths = keys5.map((k) => raw[k] * 10);
    const floors = tenths.map(Math.floor);
    let left = Math.round(ev5 * 10) - floors.reduce((s, v) => s + v, 0);
    const order = tenths.map((v, i) => [v - floors[i], i]).sort((a, b) => b[0] - a[0]);
    for (const [, i] of order) { if (left <= 0) break; floors[i] += 1; left -= 1; }
    const shown = Object.fromEntries(keys5.map((k, i) => [k, floors[i] / 10]));
    shown.pp = raw.pp;
    shown.pk = raw.pk;
    shown.other = round(raw.other, 1);
    shown.actual = actual;
    const sum = Object.entries(raw).reduce((s, [, v]) => s + v, 0);
    const shownSum = ['chances', 'finishing', 'goaltending', 'pp', 'pk', 'other'].reduce((s, k) => s + shown[k], 0);
    if (Math.abs(sum - actual) > 0.05 || Math.abs(shownSum - actual) > 0.05) {
      throw new Error(`Goal bridge: the parts add up to ${shownSum.toFixed(2)} but the goal differential is ${actual}.`);
    }
    // Ranks: every team on the same part, per game played.
    const teamIds = [...ev.keys()].filter((t) => pp.has(t) && pk.has(t));
    const perGame = (k, t) => partOf[k]({ ev: ev.get(t), pp: pp.get(t), pk: pk.get(t) }) / ev.get(t).games_played;
    const nhl = inSeason(season, teamsNow, teamsPast);
    const nhlGd = (t) => (t.goalsForPerGame - t.goalsAgainstPerGame) * t.gamesPlayed;
    const nhlSj = nhl.find((t) => t.teamFullName === TEAM_NAME);
    const gp = all.length;
    let run = 0;
    const xgMode = adj ? 'adjusted' : 'raw';
    return BRIDGE.map(({ k, label, what }) => {
      const v = shown[k];
      const row = { rowId: k, label, what: keys5.includes(k) ? what.replace('xG', `${xgMode} xG`) : what, xgMode, goals: round(v, 1), per82: round((v / gp) * 82, 1), gp, start: round(k === 'actual' ? 0 : run, 1) };
      if (k !== 'actual') run += v;
      row.end = round(k === 'actual' ? v : run, 1);
      if (partOf[k]) {
        const mine = perGame(k, TEAM);
        row.rank = rankOf(teamIds, (t) => perGame(k, t), mine);
        row.rankLabel = ordinal(row.rank);
        row.teams = teamIds.length;
      } else if (k === 'actual' && nhlSj) {
        row.nhlGd = round(nhlGd(nhlSj), 0);
        row.rank = rankOf(nhl, (t) => nhlGd(t) / t.gamesPlayed, nhlGd(nhlSj) / nhlSj.gamesPlayed);
        row.rankLabel = ordinal(row.rank);
        row.teams = nhl.length;
      }
      return row;
    });
  }

  // ----- Five factors: tiles with value, rank of 32 and percentile, and a last-10 check where it means something -----
  S.calc('ovFactors', {
    title: 'Overview: five factors',
    description: "Five team factors with value, NHL rank (1 = best) and percentile (100 x (teams - rank) / (teams - 1), so 100 is best whichever way the measure runs): 5-on-5 offence (xGF/60) and defence (xGA/60, lower is better) from the league file, power play (xGF/60 at 5 on 4) and penalty kill (xGA/60 at 4 on 5, lower is better) from the special-teams calc, and goaltending: the Sharks goalies' goals saved above expected in all situations (MoneyPuck's goalie xG, which has no adjusted version), with a 90% luck range of plus or minus 1.645 x the square root of their summed xgVar, ranked on every team's xGA - goals against over 5 on 5, 5 on 4 and 4 on 5, per game played. Offence, defence and goaltending also compare the last 10 games with the rest, by resampling the games (2,000 draws, fixed seed): recentMove is 1 when the last 10 are better by more than that noise, -1 when worse, 0 within it." + ADJ_NOTE,
    inputs: ['ovTeamRates', 'ovStTeam', 'goalies', 'goaliesArchive', 'league', 'leagueArchive', 'games', 'gamesArchive', 'goalieGames', 'goalieGamesArchive'],
    fn: (rates, st, goaliesNow, goaliesPast, leagueNow, leaguePast, gamesNow, gamesPast, ggNow, ggPast) => {
      const adj = ovAdj();
      const [XF, XA] = xgCols(adj);
      const xgMode = adj ? 'adjusted' : 'raw';
      const season = seasonOf(gamesNow);
      const out = [];
      const boot = window.sjCalc.bootstrap(20261209);
      // Last LAST_N games against the rest: better (1), worse (-1) or within noise (0), from resampled rates.
      const lastVsRest = (list, f, a, lowerBetter) => {
        const recent = list.slice(-LAST_N);
        const rest = list.slice(0, Math.max(0, list.length - LAST_N));
        if (recent.length < LAST_N || rest.length < 5) return null;
        const rate = ([F, A]) => (A > 0 ? F / A : 0);
        const total = (l) => [l.reduce((s, g) => s + f(g), 0), l.reduce((s, g) => s + a(g), 0)];
        const diffs = Array.from({ length: boot.draws }, () => rate(boot.sums(recent, f, a)) - rate(boot.sums(rest, f, a))).sort((x, y) => x - y);
        const [dlo, dhi] = [boot.q(diffs, 0.05), boot.q(diffs, 0.95)];
        const up = dlo > 0 ? 1 : dhi < 0 ? -1 : 0;
        const move = lowerBetter ? -up : up;
        return { recent: rate(total(recent)), rest: rate(total(rest)), restGames: rest.length, move, verdict: move > 0 ? 'better by more than noise' : move < 0 ? 'worse by more than noise' : 'within noise' };
      };
      const ev = inSeason(season, gamesNow, gamesPast).filter((g) => g.situation === '5on5').sort(byDate);
      const sjRates = rates.find((r) => r.team === TEAM);
      if (sjRates) {
        for (const [k, label, what, field, col, lower] of [
          ['off', '5v5 offence', 'xGF/60', 'xgf60', XF, false],
          ['def', '5v5 defence', 'xGA/60', 'xga60', XA, true],
        ]) {
          const rank = rankOf(rates, (t) => t[field], sjRates[field], lower);
          const row = { rowId: k, label, what, value: sjRates[field], dp: 2, rank, rankLabel: ordinal(rank), teams: rates.length, pct: pctOfRank(rank, rates.length), lowerBetter: lower, version: adj && !sjRates.xgAdjMissing ? 'adjusted' : 'raw', xgMode };
          row.leagueAvg = round(d3.mean(rates, (t) => t[field]), 2);
          const lr = lastVsRest(ev, (g) => g[col] * 3600, (g) => g.iceTime, lower);
          if (lr) Object.assign(row, { recent: round(lr.recent, 2), rest: round(lr.rest, 2), restGames: lr.restGames, recentMove: lr.move, recentVerdict: lr.verdict });
          out.push(row);
        }
      }
      const s = st[0];
      if (s) {
        out.push({ rowId: 'pp', label: 'Power play', what: 'xGF/60 at 5 on 4', value: s.ppXgf60, dp: 2, rank: s.ppXgf60Rank, rankLabel: ordinal(s.ppXgf60Rank), teams: s.ppTeams, pct: pctOfRank(s.ppXgf60Rank, s.ppTeams), lowerBetter: false, leagueAvg: s.ppXgf60Avg, version: s.xgVersion, xgMode });
        out.push({ rowId: 'pk', label: 'Penalty kill', what: 'xGA/60 at 4 on 5', value: s.pkXga60, dp: 2, rank: s.pkXga60Rank, rankLabel: ordinal(s.pkXga60Rank), teams: s.pkTeams, pct: pctOfRank(s.pkXga60Rank, s.pkTeams), lowerBetter: true, leagueAvg: s.pkXga60Avg, version: s.xgVersion, xgMode });
      }
      const goalies = inSeason(season, goaliesNow, goaliesPast).filter((g) => g.situation === 'all');
      if (goalies.length) {
        const gsax = goalies.reduce((t, g) => t + g.xGoals - g.goals, 0);
        const vars = goalies.every((g) => g.xgVar != null) ? goalies.reduce((t, g) => t + g.xgVar, 0) : null;
        const half = vars == null ? null : 1.645 * Math.sqrt(vars);
        // Rank: xGA - GA (adjusted or raw, with the switch) over 5 on 5, 5 on 4 and 4 on 5, per game, for every team.
        const league = inSeason(season, leagueNow, leaguePast).filter((t) => ['5on5', '5on4', '4on5'].includes(t.situation));
        const byTeam = new Map();
        for (const t of league) {
          if (!byTeam.has(t.team)) byTeam.set(t.team, { saved: 0, gp: 0, n: 0 });
          const b = byTeam.get(t.team);
          b.saved += t[XA] - t.goalsAgainst;
          b.n += 1;
          if (t.situation === '5on5') b.gp = t.games_played;
        }
        const teams = [...byTeam.entries()].filter(([, b]) => b.n === 3 && b.gp > 0).map(([team, b]) => ({ team, perGame: b.saved / b.gp, saved: b.saved }));
        const me = teams.find((t) => t.team === TEAM);
        const row = { rowId: 'goal', label: 'Goaltending', what: 'GSAx, all situations', value: round(gsax, 1), dp: 1, signed: true, lowerBetter: false, version: 'unadjusted goalie xG', xgMode };
        row.gsaxLo = half == null ? null : round(gsax - half, 1);
        row.gsaxHi = half == null ? null : round(gsax + half, 1);
        row.verdict = half == null ? '' : gsax - half > 0 ? 'above average beyond luck' : gsax + half < 0 ? 'below average beyond luck' : 'within luck of average';
        if (me) {
          row.rank = rankOf(teams, (t) => t.perGame, me.perGame);
          row.rankLabel = ordinal(row.rank);
          row.teams = teams.length;
          row.pct = pctOfRank(row.rank, teams.length);
          row.rankValue = round(me.saved, 1);
          row.rankPerGame = round(me.perGame, 2);
        }
        // Last 10 team games against the rest: goals saved above expected per game, all Sharks goalies together.
        const order = ev.map((g) => g.gameId);
        const perGame = new Map(order.map((id) => [id, 0]));
        for (const g of inSeason(season, ggNow, ggPast)) if (perGame.has(g.gameId)) perGame.set(g.gameId, perGame.get(g.gameId) + g.xGoals - g.goals);
        const list = order.map((id) => ({ saved: perGame.get(id) }));
        const lr = lastVsRest(list, (g) => g.saved, () => 1, false);
        if (lr) Object.assign(row, { recent: round(lr.recent * LAST_N, 1), rest: round(lr.rest, 2), restGames: lr.restGames, recentPerGame: round(lr.recent, 2), recentMove: lr.move, recentVerdict: lr.verdict });
        out.push(row);
      }
      return out;
    },
  });

  // ----- The read: three to five rule-based verdicts, biggest goal swing first -----
  S.calc('ovRead', {
    title: 'Overview: the read',
    description: "Rule-based verdicts, one per row, sorted by the goals at stake (weight, from the goal bridge and goaltending): process (5-on-5 xGF%, its rank and 90% range, and the last 10 games against noise, from the team summary), finishing and saving (5-on-5 shooting and save % and PDO against its luck range), goaltending (goals saved above expected in all situations with its luck range), and special teams (power-play xGF/60 rank against power-play % rank, penalty-kill xGA/60 rank against penalty-kill % rank; gap = ranks 10 or more apart). tone is good, bad or neutral. A verdict whose data is missing is left out." + ADJ_NOTE,
    inputs: ['ovSummary', 'ovLuck', 'ovFactors', 'ovStTeam', 'league', 'leagueArchive', 'games', 'gamesArchive', 'nhlTeams', 'nhlTeamsArchive'],
    fn: (summary, luck, factors, st, leagueNow, leaguePast, gamesNow, gamesPast, teamsNow, teamsPast) => {
      // The goal bridge's parts weigh the verdicts; if the bridge can't be drawn, the verdicts still show, unweighted.
      let bridge = [];
      try { bridge = bridgeOf(leagueNow, leaguePast, gamesNow, gamesPast, teamsNow, teamsPast); } catch { bridge = []; }
      const season = seasonOf(gamesNow);
      const part = (k) => bridge.find((r) => r.rowId === k)?.goals ?? null;
      const out = [];
      const s = summary[0];
      if (s && s.xgf != null) {
        const tone = s.xgfLo != null && s.xgfLo > 50 ? 'good' : s.xgfHi != null && s.xgfHi < 50 ? 'bad' : 'neutral';
        out.push({ rowId: 'process', label: 'Process', tone, weight: Math.abs(part('chances') ?? 0), xgf: s.xgf, xgfRank: s.xgfRank, xgfRankLabel: s.xgfRankLabel, teams: s.leagueTeams, xgfLo: s.xgfLo ?? null, xgfHi: s.xgfHi ?? null, xgfRecent: s.xgfRecent ?? null, recentGames: s.recentGames, xgfRecentVerdict: s.xgfRecentVerdict ?? null, xgfRecentMove: s.xgfRecentMove ?? null });
      }
      const l = luck[0];
      if (l) {
        const tone = l.verdict === 'hot' ? 'good' : l.verdict === 'cold' ? 'bad' : 'neutral';
        const w = (part('finishing') ?? 0) + (part('goaltending') ?? 0);
        out.push({ rowId: 'luck', label: 'Finishing and saving', tone, weight: Math.abs(w), goals: round(w, 1), shPct: l.shPct, shRankLabel: l.shRankLabel, svPct: l.svPct, svRankLabel: l.svRankLabel, teams: l.teams, pdo: l.pdo, lo: l.lo, hi: l.hi, verdict: l.verdict, leagueShPct: l.leagueShPct });
      }
      const g = factors.find((r) => r.rowId === 'goal');
      if (g && g.value != null) {
        const tone = /^above/.test(g.verdict) ? 'good' : /^below/.test(g.verdict) ? 'bad' : 'neutral';
        out.push({ rowId: 'goalie', label: 'Goaltending', tone, weight: Math.abs(g.value), gsax: g.value, gsaxLo: g.gsaxLo, gsaxHi: g.gsaxHi, verdict: g.verdict });
      }
      const t = st[0];
      const nhl = inSeason(season, teamsNow, teamsPast);
      const me = nhl.find((r) => r.teamFullName === TEAM_NAME);
      if (t && me) {
        const ppPctRank = rankOf(nhl, (r) => r.powerPlayPct, me.powerPlayPct);
        const pkPctRank = rankOf(nhl, (r) => r.penaltyKillPct, me.penaltyKillPct);
        const gap = (xgRank, pctRank) => (Math.abs(xgRank - pctRank) < 10 ? '' : pctRank < xgRank ? 'results above chances' : 'results below chances');
        const meanPct = ((pctOfRank(t.ppXgf60Rank, t.ppTeams) ?? 50) + (pctOfRank(t.pkXga60Rank, t.pkTeams) ?? 50)) / 2;
        const w = (part('pp') ?? 0) + (part('pk') ?? 0);
        out.push({
          rowId: 'special', label: 'Special teams', tone: meanPct > 67 ? 'good' : meanPct < 33 ? 'bad' : 'neutral', weight: Math.abs(w), goals: round(w, 1),
          ppXgf60: t.ppXgf60, ppXgRankLabel: ordinal(t.ppXgf60Rank), pp: round(me.powerPlayPct * 100, 1), ppPctRankLabel: ordinal(ppPctRank), ppGap: gap(t.ppXgf60Rank, ppPctRank),
          pkXga60: t.pkXga60, pkXgRankLabel: ordinal(t.pkXga60Rank), pk: round(me.penaltyKillPct * 100, 1), pkPctRankLabel: ordinal(pkPctRank), pkGap: gap(t.pkXga60Rank, pkPctRank),
          teams: t.ppTeams, xgVersion: t.xgVersion,
        });
      }
      return out.sort((a, b) => b.weight - a.weight).map((r) => ({ ...r, weight: round(r.weight, 1) }));
    },
  });

  // ----- Last 10 games -----
  S.calc('ovLast10', {
    title: 'Overview: last 10 games',
    description: "The Sharks' last 10 games, oldest first: date, opponent, home or away, final score in all situations (MoneyPuck; shootout goals left out, so a shootout shows level), the share of expected goals in all situations and at 5 on 5, and whether the result went against the xG share (won with under 50%, lost with over 50%)." + ADJ_NOTE,
    inputs: ['games', 'gamesArchive'],
    fn: (gamesNow, gamesPast) => {
      const adj = ovAdj();
      const [XF, XA] = xgCols(adj);
      const season = seasonOf(gamesNow);
      const games = inSeason(season, gamesNow, gamesPast);
      const ev = new Map(games.filter((g) => g.situation === '5on5').map((g) => [g.gameId, g]));
      const share = (f, a) => (f + a > 0 ? round((100 * f) / (f + a), 1) : null);
      return games.filter((g) => g.situation === 'all').sort(byDate).slice(-LAST_N).map((g) => {
        const e = ev.get(g.gameId);
        const result = g.goalsFor > g.goalsAgainst ? 'W' : g.goalsFor < g.goalsAgainst ? 'L' : 'SO';
        const xgShare = share(g[XF], g[XA]);
        return {
          rowId: g.gameId, gameId: g.gameId, date: g.gameDate, opponent: g.opponent, venue: g.homeAway === 'home' ? 'vs' : 'at',
          goalsFor: g.goalsFor, goalsAgainst: g.goalsAgainst, result, xgShare,
          xgfAll: round(g[XF], 2), xgaAll: round(g[XA], 2),
          xgf5: e ? round(e[XF], 2) : null, xga5: e ? round(e[XA], 2) : null, xgShare5: e ? share(e[XF], e[XA]) : null,
          against: xgShare != null && ((result === 'W' && xgShare < 50) || (result === 'L' && xgShare > 50)),
          xgMode: adj ? 'adjusted' : 'raw',
        };
      });
    },
  });

  // ----- Player pulse -----
  const MOVE_SHORT = { gsgp: 'GS/GP', p60: 'P/60', isc60: 'iSC/60', cf: 'CF%', ff: 'FF%', scf: 'SCF%', xgf: 'xGF%', gf: 'GF%', relxgf: 'Rel xGF%' };
  const PULSE_MIN = 100;
  S.calc('ovPulse', {
    title: 'Overview: player pulse',
    description: `Driving play: the three Sharks skaters with ${PULSE_MIN}+ minutes at 5-on-5 with the highest relative xGF% (on-ice minus off-ice): in Adjusted shrunk toward the NHL position average by its noise, with the 90% range, in Raw as observed (shrunk says which); dragging: the three lowest. Moved beyond noise: up to five skaters whose last 10 games moved a stat by more than game-to-game noise (most such stats first), with the stats and the direction, and every skater with ${PULSE_MIN}+ minutes whose 5-on-5 PDO is outside its luck range (hot or cold).` + ADJ_NOTE,
    inputs: ['ovPlayers', 'ovPdoWatch'],
    fn: (players, pdo) => {
      const shrunk = ovAdj();
      const rel = (p) => (shrunk ? p.relxgfShr : p.relxgf);
      const season = players.filter((p) => p.window === 'season');
      const toi = new Map(season.map((p) => [p.playerId, p.toi5]));
      const regulars = season.filter((p) => p.toi5 >= PULSE_MIN && rel(p) != null).sort((a, b) => rel(b) - rel(a) || b.toi5 - a.toi5);
      const row = (kind, rank, p) => ({ rowId: `${kind}-${p.playerId}`, kind, rank, playerId: p.playerId, name: p.name, last: p.last, pos: p.pos, toi5: p.toi5, relxgf: rel(p), relxgfLo: shrunk ? p.relxgfLo : null, relxgfHi: shrunk ? p.relxgfHi : null, relxgfObs: p.relxgf, shrunk });
      const top = regulars.slice(0, 3);
      const bottom = regulars.slice(Math.max(3, regulars.length - 3)).reverse();
      const out = [...top.map((p, i) => row('top', i + 1, p)), ...bottom.map((p, i) => row('bottom', i + 1, p))];
      const moved = new Map();
      for (const r of players.filter((p) => p.window === 'last10')) {
        // One tag per direction: "xGF%, CF% ▲ last 10".
        const up = Object.keys(MOVE_SHORT).filter((m) => r[`${m}Move`] === 1).map((m) => MOVE_SHORT[m]);
        const down = Object.keys(MOVE_SHORT).filter((m) => r[`${m}Move`] === -1).map((m) => MOVE_SHORT[m]);
        const tags = [...(up.length ? [`${up.join(', ')} ▲ last 10`] : []), ...(down.length ? [`${down.join(', ')} ▼ last 10`] : [])];
        if (tags.length) moved.set(r.playerId, { p: r, tags, n: up.length + down.length });
      }
      const movers = [...moved.values()].sort((a, b) => b.n - a.n || (toi.get(b.p.playerId) ?? 0) - (toi.get(a.p.playerId) ?? 0)).slice(0, 5);
      const list = new Map(movers.map((m) => [m.p.playerId, { p: m.p, tags: [...m.tags], n: m.n }]));
      for (const r of pdo.filter((x) => x.verdict !== 'normal' && x.toi5 >= PULSE_MIN)) {
        if (!list.has(r.playerId)) list.set(r.playerId, { p: r, tags: [], n: 0 });
        const e = list.get(r.playerId);
        e.tags.push(`PDO ${r.verdict}`);
        e.pdo = r.pdo;
        e.pdoVerdict = r.verdict;
      }
      let i = 0;
      for (const [id, e] of list) {
        i += 1;
        out.push({ rowId: `moved-${id}`, kind: 'moved', rank: i, playerId: id, name: e.p.name, last: e.p.last, pos: e.p.pos, toi5: toi.get(id) ?? null, tags: e.tags.join(' · '), moves: e.n, pdo: e.pdo ?? null, pdoVerdict: e.pdoVerdict ?? '' });
      }
      return out;
    },
  });

  // ----- Young core (this season only; the Development tab's data) -----
  dash.calc('ovYoung', {
    title: 'Overview: young core',
    description: "Each Shark 24 or under this season (the Development tab's young Sharks), with games played, the best and worst of the seven Development measures by same-age percentile (in Adjusted the shrunk estimate, in Raw the observed value, among every NHL season at the same age and position since 2008-09), and the closest finished comparable with what that player became at 23 to 27. This season only." + ADJ_NOTE,
    inputs: ['ovDevPct', 'ovDevComps'],
    fn: (pct, comps = []) => {
      const short = window.sjDev?.short ?? {};
      const keys = Object.keys(short);
      return pct.map((r) => {
        const scored = keys.filter((k) => r[`${k}Pct`] != null).map((k) => ({ k, p: r[`${k}Pct`] }));
        const best = scored.length ? scored.reduce((a, b) => (b.p > a.p ? b : a)) : null;
        const worst = scored.length ? scored.reduce((a, b) => (b.p < a.p ? b : a)) : null;
        const comp = comps.find((c) => c.sharkId === r.playerId && c.kind === 'finished' && c.rank === 1);
        return {
          rowId: r.playerId, playerId: r.playerId, name: r.name, pos: r.pos, age: r.age, gp: r.gp, t5: r.t5,
          bestShort: best ? short[best.k] : '', bestPct: best ? best.p : null,
          worstShort: worst ? short[worst.k] : '', worstPct: worst ? worst.p : null,
          compName: comp ? comp.name : '', compRole: comp ? comp.role ?? '' : '', compSim: comp ? comp.sim : null,
        };
      });
    },
  });

  // The standings and schedule files are compact like the others: column names once, then one list of values per row.
  for (const id of ['standingsNow', 'schedule']) {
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

  // ----- Playoff line and next game (this season only; today's NHL standings and the Sharks' schedule) -----
  const tzText = (iso, tz, opts) => {
    try {
      return new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts }).format(new Date(iso));
    } catch (e) {
      return null;
    }
  };
  // "6:30 PM" and "PT" in a time zone; with no usable zone name, the venue's UTC offset and "local".
  const clock = (iso, tz, offset) => {
    const time = tzText(iso, tz, { hour: 'numeric', minute: '2-digit' });
    if (time) {
      const zone = tzText(iso, tz, { timeZoneName: 'shortGeneric' }) || tzText(iso, tz, { timeZoneName: 'short' }) || '';
      return { time, zone: zone.split(' ').pop() };
    }
    const m = /^([+-])(\d\d):(\d\d)$/.exec(offset || '');
    if (!m) return { time: d3.utcFormat('%-I:%M %p')(new Date(iso)), zone: 'UTC' };
    const mins = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
    return { time: d3.utcFormat('%-I:%M %p')(new Date(new Date(iso).getTime() + mins * 60000)), zone: 'local' };
  };
  const SHARKS_TZ = 'America/Los_Angeles';
  dash.calc('ovNext', {
    title: 'Overview: playoff line and next game',
    description: "Two rows, this season only. line: the Sharks' points against the playoff line in their conference from today's NHL standings: when out, against the team in the last playoff spot (the second wild card); when in, against the first team out. marginAbs and marginSide say by how many points and which side; the NHL's own order (tie-breakers applied) decides the spots. Also the third-placed team in the Sharks' division, the other way in. next: the Sharks' next regular-season game that hasn't finished (puck drop less than 4 hours ago or later), from the NHL schedule: date, home or away, opponent, and puck drop in the venue's local time (time, zone), with the time in San Jose (sjTime) when the venue is elsewhere.",
    inputs: ['standingsNow', 'schedule', 'games'],
    fn: (standings, schedule, gamesNow) => {
      const out = [];
      const season = gamesNow[0] ? String(gamesNow[0].season) : '';
      const seasonId = season ? `${season}${Number(season) + 1}` : '';
      const table = standings.filter((t) => String(t.seasonId) === seasonId);
      const me = table.find((t) => t.team === TEAM);
      if (me) {
        const conf = table.filter((t) => t.conference === me.conference);
        const isIn = (t) => t.wildcardSequence === 1 || t.wildcardSequence === 2 || (t.wildcardSequence === 0 && t.divisionSequence <= 3);
        const inNow = isIn(me);
        const line = conf.find((t) => t.wildcardSequence === (inNow ? 3 : 2));
        const third = table.find((t) => t.division === me.division && t.divisionSequence === 3);
        if (line) {
          const margin = me.points - line.points;
          out.push({
            rowId: 'line', date: me.date, conference: me.conference, division: me.division, isIn: inNow,
            points: me.points, gamesPlayed: me.gamesPlayed, wildcardSequence: me.wildcardSequence, divisionSequence: me.divisionSequence,
            lineTeam: line.team, lineTeamName: line.teamName, linePoints: line.points, lineGamesPlayed: line.gamesPlayed,
            lineSpot: inNow ? 'first team out' : 'last playoff spot (second wild card)',
            margin, marginAbs: Math.abs(margin), marginSide: margin > 0 ? 'above' : margin < 0 ? 'below' : 'level with',
            lineGamesInHand: me.gamesPlayed - line.gamesPlayed,
            thirdTeam: third && third.team !== TEAM ? third.team : '', thirdPoints: third && third.team !== TEAM ? third.points : null,
            thirdGamesPlayed: third && third.team !== TEAM ? third.gamesPlayed : null,
          });
        }
      }
      const now = Date.now();
      const next = schedule.filter((g) => g.gameState !== 'OFF' && g.gameState !== 'FINAL' && g.startTimeUTC && Date.parse(g.startTimeUTC) + 4 * 3600e3 > now)
        .sort((a, b) => a.startTimeUTC.localeCompare(b.startTimeUTC))[0];
      if (next) {
        const local = clock(next.startTimeUTC, next.venueTimezone, next.venueUTCOffset);
        const sj = clock(next.startTimeUTC, SHARKS_TZ, '');
        out.push({
          rowId: 'next', gameId: next.gameId, date: next.gameDate, dateLabel: d3.utcFormat('%a %b %-d')(new Date(`${next.gameDate}T12:00:00Z`)),
          startTimeUTC: next.startTimeUTC, venueTimezone: next.venueTimezone, venue: next.venue,
          venueSide: next.homeAway === 'home' ? 'vs' : 'at', opponent: next.opponent, opponentName: next.opponentName,
          time: local.time, zone: local.zone, sjTime: sj.time === local.time && sj.zone === local.zone ? '' : `${sj.time} ${sj.zone}`,
          scheduleState: next.scheduleState,
        });
      }
      return out;
    },
  });

  // ===================== Drawings =====================
  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const byRow = (rowId) => `rowId=${encodeURIComponent(rowId)}`;
  const mark = (src, field, rowId, text) => markSpan(src, field, byRow(rowId), text);
  const fx = (v, dp) => (v == null ? DASH : v.toFixed(dp));
  const day = (v) => (v ? d3.utcFormat('%b %-d')(new Date(`${v}T00:00:00Z`)) : DASH);
  const rowsOf = (d) => (d && d.status === 'ok' && Array.isArray(d.data) ? d.data : null);
  // A tooltip for each item of a list drawn in host (positioned): linesFor(i) gives the lines.
  const itemTips = (host, items, linesFor) => {
    const tip = makeTip(host);
    items.forEach((n, i) => {
      const show = (ev) => {
        const box = host.getBoundingClientRect();
        tip.show(linesFor(i).filter(Boolean), ev.clientX - box.left, ev.clientY - box.top);
      };
      n.addEventListener('pointermove', show);
      n.addEventListener('pointerdown', show);
      n.addEventListener('pointerleave', () => tip.hide());
    });
  };
  // Append text and marked numbers in order: strings as text, [field, text] pairs as marked spans of src's row.
  const say = (parent, src, rowId, parts) => {
    for (const p of parts) parent.append(typeof p === 'string' ? document.createTextNode(p) : mark(src, p[0], rowId, p[1]));
    return parent;
  };
  const tierOf = (pct) => (pct == null ? 'mid' : pct > 67 ? 'good' : pct < 33 ? 'bad' : 'mid');

  // ----- Status line; also hides what only the season under way has -----
  S.draw('ovStatus', (el) => {
    const past = S.pick('ovStatus') !== 'ovStatus';
    document.querySelectorAll('#tab-overview [data-ov-current]').forEach((n) => { if (n.hidden !== past) n.hidden = past; });
    const d = SJ.loaded(el, 'ovStatus');
    if (!d) return;
    const rows = rowsOf(d);
    if (!rows || !rows.length) return message(el, rows ? 'No games yet this season.' : "Standings didn't load.");
    const r = rows[0];
    const src = 'ovStatus';
    const items = [];
    if (r.record) {
      items.push(say(node('span', 'sj-ov-stat sj-ov-stat-main'), src, r.rowId, [past ? 'Final ' : '', ['record', r.record]]));
      items.push(say(node('span', 'sj-ov-stat'), src, r.rowId, [['points', String(r.points)], ' pts']));
      items.push(say(node('span', 'sj-ov-stat'), src, r.rowId, [['pointPct', fx(r.pointPct, 3).replace(/^0/, '')], ' points %, ', ['pointPctRankLabel', r.pointPctRankLabel], ' of ', ['teams', String(r.teams)]]));
    }
    if (!past && r.lastDate) {
      const res = r.lastResult === 'SO' ? 'Shootout' : r.lastResult;
      items.push(say(node('span', 'sj-ov-stat'), src, r.rowId, ['Last game: ', ['lastResult', res], ' ', ['lastGf', String(r.lastGf)], '–', ['lastGa', String(r.lastGa)], ` ${r.lastVenue} `, ['lastOpponent', r.lastOpponent], ', ', ['lastDate', day(r.lastDate)]]));
    }
    el.replaceChildren(...items);
  });

  // ----- Playoff line and next game: the rest of the status line, this season only -----
  dash.draw('ovNext', (el) => {
    const d = dash.data('ovNext');
    if (d.status === 'loading') return;
    el.classList.remove('dash-skeleton');
    const rows = rowsOf(d) ?? [];
    const src = 'ovNext';
    const line = rows.find((r) => r.rowId === 'line');
    const next = rows.find((r) => r.rowId === 'next');
    const items = [];
    if (line) {
      items.push(say(node('span', 'sj-ov-stat'), src, 'line', line.margin === 0 ? ['Level with the playoff line']
        : [['marginAbs', String(line.marginAbs)], ` pt${line.marginAbs === 1 ? '' : 's'} `, ['marginSide', line.marginSide], ' the playoff line']));
    }
    if (next) {
      items.push(say(node('span', 'sj-ov-stat'), src, 'next', ['Next: ', ['dateLabel', next.dateLabel], ` ${next.venueSide} `, ['opponent', next.opponent], ', ', ['time', next.time], ' ', ['zone', next.zone]]));
    }
    el.replaceChildren(...items);
    if (!items.length) return;
    const yours = (iso) => {
      try {
        return new Intl.DateTimeFormat('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(iso));
      } catch (e) {
        return '';
      }
    };
    itemTips(el, items, (i) => {
      if (items[i].textContent.startsWith('Next')) {
        return [`${next.dateLabel}: ${next.venueSide === 'vs' ? `${next.opponentName} at San Jose` : `at ${next.opponentName}`}${next.venue ? ` (${next.venue})` : ''}`,
          `Puck drop ${next.time} ${next.zone}, local time${next.sjTime ? ` · ${next.sjTime} in San Jose` : ''}`,
          yours(next.startTimeUTC) ? `Your time: ${yours(next.startTimeUTC)}` : '',
          next.scheduleState && next.scheduleState !== 'OK' ? `Schedule: ${next.scheduleState}` : ''];
      }
      const gih = line.lineGamesInHand;
      return [`${line.conference} Conference, NHL standings of ${day(line.date)}`,
        `Sharks: ${line.points} pts in ${line.gamesPlayed} GP${line.wildcardSequence ? `, ${ordinal(line.wildcardSequence)} in the wild-card race` : `, ${ordinal(line.divisionSequence)} in the ${line.division}`}`,
        `${line.lineSpot[0].toUpperCase()}${line.lineSpot.slice(1)}: ${line.lineTeam} ${line.linePoints} pts in ${line.lineGamesPlayed} GP${gih > 0 ? ` (${gih} game${gih === 1 ? '' : 's'} in hand on the Sharks)` : gih < 0 ? ` (Sharks have ${-gih} in hand)` : ''}`,
        line.thirdTeam && !line.isIn ? `${line.division} 3rd, the other way in: ${line.thirdTeam} ${line.thirdPoints} pts in ${line.thirdGamesPlayed} GP` : ''];
    });
  });

  // ----- The read -----
  const READ_TEXT = {
    process: (r) => ['5v5 xGF% ', ['xgf', fx(r.xgf, 1)], ' (', ['xgfRankLabel', r.xgfRankLabel],
      ...(r.xgfLo != null ? ['; 90% ', ['xgfLo', fx(r.xgfLo, 1)], '–', ['xgfHi', fx(r.xgfHi, 1)]] : []), ').',
      ...(r.xgfRecentVerdict ? [' Last ', ['recentGames', String(r.recentGames)], ': ', ['xgfRecent', fx(r.xgfRecent, 1)], ', ', ['xgfRecentVerdict', r.xgfRecentVerdict], '.'] : [])],
    luck: (r) => ['5v5 Sh% ', ['shPct', fx(r.shPct, 1)], ' (', ['shRankLabel', r.shRankLabel], '), Sv% ', ['svPct', fx(r.svPct, 1)], ' (', ['svRankLabel', r.svRankLabel], '); PDO ',
      ['pdo', fx(r.pdo, 3)], ', ', ['verdict', r.verdict], ' (luck range ', ['lo', fx(r.lo, 3)], '–', ['hi', fx(r.hi, 3)], ').'],
    goalie: (r) => ['GSAx ', ['gsax', signed(r.gsax)], ' in all situations',
      ...(r.gsaxLo != null ? [' (90% ', ['gsaxLo', signed(r.gsaxLo)], ' to ', ['gsaxHi', signed(r.gsaxHi)], '), ', ['verdict', r.verdict]] : []), '.'],
    special: (r) => ['PP xGF/60 ', ['ppXgf60', fx(r.ppXgf60, 2)], ' (', ['ppXgRankLabel', r.ppXgRankLabel], ') vs PP% ', ['pp', fx(r.pp, 1)], ' (', ['ppPctRankLabel', r.ppPctRankLabel], ')',
      ...(r.ppGap ? [': ', ['ppGap', r.ppGap]] : []), '. PK xGA/60 ', ['pkXga60', fx(r.pkXga60, 2)], ' (', ['pkXgRankLabel', r.pkXgRankLabel], ') vs PK% ', ['pk', fx(r.pk, 1)], ' (', ['pkPctRankLabel', r.pkPctRankLabel], ')',
      ...(r.pkGap ? [': ', ['pkGap', r.pkGap]] : []), '.'],
  };
  const TONE_WORD = { good: 'Helping', bad: 'Hurting', neutral: 'Neutral' };
  S.draw('ovRead', (el) => {
    const d = SJ.loaded(el, 'ovRead');
    if (!d) return;
    const rows = rowsOf(d);
    if (!rows) return message(el, "The read didn't load.");
    if (!rows.length) return message(el, 'Not enough games yet for a read.');
    const list = node('ol', 'sj-ov-read');
    for (const r of rows) {
      const li = node('li', `sj-ov-verdict sj-ov-${r.tone}`);
      const dot = node('span', 'sj-ov-dot');
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', TONE_WORD[r.tone]);
      const body = node('span', 'sj-ov-vtext');
      body.append(node('b', 'sj-ov-vlabel', `${r.label}: `));
      say(body, 'ovRead', r.rowId, (READ_TEXT[r.rowId] || (() => []))(r));
      const w = say(node('span', 'sj-ov-weight'), 'ovRead', r.rowId, [['weight', fx(r.weight, 1)], ' goals']);
      li.append(dot, body, w);
      list.append(li);
    }
    el.replaceChildren(list);
  });

  // ----- Five factors -----
  S.draw('ovFactors', (el) => {
    const d = SJ.loaded(el, 'ovFactors');
    if (!d) return;
    const rows = rowsOf(d);
    if (!rows || !rows.length) return message(el, "Team data didn't load.");
    const src = 'ovFactors';
    const tiles = rows.map((r) => {
      const t = node('div', `sj-ov-factor sj-ov-${tierOf(r.pct)}`);
      t.setAttribute('role', 'listitem');
      t.append(node('div', 'sj-ov-factor-label', r.label), node('div', 'sj-ov-factor-what', r.what));
      t.append(say(node('div', 'sj-ov-factor-value'), src, r.rowId, [['value', r.signed ? signed(r.value, r.dp) : fx(r.value, r.dp)]]));
      t.append(say(node('div', 'sj-ov-factor-rank'), src, r.rowId, r.rank != null ? [['rankLabel', r.rankLabel], ' of ', ['teams', String(r.teams)]] : ['No rank']));
      const bar = node('div', 'sj-ov-pbar');
      bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', r.pct == null ? 'No percentile' : `Percentile ${r.pct} of 100, right is better`);
      const fill = node('span', 'sj-ov-pbar-fill');
      fill.style.width = `${r.pct ?? 0}%`;
      bar.append(fill);
      t.append(bar);
      if (r.recentMove != null) {
        const up = r.rowId === 'def' ? r.recentMove < 0 : r.recentMove > 0;
        const arrow = r.recentMove === 0 ? '' : up ? ' ▲' : ' ▼';
        const val = r.rowId === 'goal' ? signed(r.recent, 1) : fx(r.recent, 2);
        const l10 = say(node('div', 'sj-ov-factor-l10'), src, r.rowId, [`Last ${LAST_N}: `, ['recent', val]]);
        const verdict = mark(src, 'recentVerdict', r.rowId, r.recentMove === 0 ? ', within noise' : arrow);
        if (r.recentMove) verdict.classList.add(r.recentMove > 0 ? 'sj-up' : 'sj-down');
        l10.append(verdict);
        t.append(l10);
      } else {
        t.append(node('div', 'sj-ov-factor-l10'));
      }
      return t;
    });
    el.replaceChildren(...tiles);
    itemTips(el, tiles, (i) => {
      const r = rows[i];
      const v = r.signed ? signed(r.value, r.dp) : fx(r.value, r.dp);
      const lines = [`${r.label}: ${r.what} ${v}`];
      if (r.rowId === 'goal') {
        lines.push(`90% luck range ${signed(r.gsaxLo)} to ${signed(r.gsaxHi)}: ${r.verdict}`);
        lines.push("Value: MoneyPuck's goalie xG, unadjusted (the goalie file has no adjusted version)");
        if (r.rank != null) lines.push(`Rank ${r.rankLabel} of ${r.teams} on ${r.xgMode === 'raw' ? 'raw' : 'adjusted'} xGA − goals against at 5 on 5, 5 on 4 and 4 on 5, per game: Sharks ${signed(r.rankPerGame, 2)}/game (${signed(r.rankValue)} total)`);
        if (r.recentMove != null) lines.push(`Last ${LAST_N}: ${signed(r.recent)} (${signed(r.recentPerGame, 2)}/game) vs ${signed(r.rest, 2)}/game over the other ${r.restGames}: ${r.recentVerdict}`);
      } else {
        lines.push(`Rank ${r.rankLabel} of ${r.teams}${r.lowerBetter ? ' (lower is better)' : ''} · NHL average ${fx(r.leagueAvg, 2)}`);
        lines.push(r.version === 'adjusted' ? 'Flurry-, score- and venue-adjusted expected goals' : r.xgMode === 'raw' ? 'Raw expected goals, as recorded' : "Raw expected goals: today's file has no adjusted numbers");
        if (r.recentMove != null) lines.push(`Last ${LAST_N}: ${fx(r.recent, 2)} vs ${fx(r.rest, 2)} over the other ${r.restGames}: ${r.recentVerdict}`);
      }
      lines.push(`Percentile ${r.pct ?? DASH}: right is always better`);
      return lines;
    });
  });

  // ----- Goal differential bridge: a horizontal waterfall in goals -----
  S.draw('ovBridge', (el) => {
    const d = SJ.loaded(el, 'ovBridge');
    if (!d) return;
    if (d.status === 'error') return message(el, `The goal bridge can't be drawn: ${d.message || 'its parts do not add up'}`);
    const rows = rowsOf(d);
    if (!rows || !rows.length) return message(el, rows ? 'No games yet this season.' : "Team data didn't load.");
    const src = S.pick('ovBridge');
    const W = el.clientWidth || 640;
    const narrow = W < 480;
    const rowH = 32;
    const m = { top: 6, right: 12, bottom: 26, left: narrow ? 104 : 136 };
    const H = m.top + rows.length * rowH + m.bottom;
    const lo = Math.min(0, ...rows.map((r) => Math.min(r.start, r.end)));
    const hi = Math.max(0, ...rows.map((r) => Math.max(r.start, r.end)));
    const x = d3.scaleLinear().domain([lo, hi]).nice().range([m.left + 38, W - m.right - 38]);
    const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H)
      .attr('role', 'img').attr('aria-label', `Sharks goal differential by source, in goals: ${rows.map((r) => `${r.label} ${signed(r.goals)}`).join(', ')}`);
    svg.append('g').attr('class', 'sj-grid').selectAll('line').data(x.ticks(narrow ? 4 : 6)).join('line')
      .attr('x1', (v) => x(v)).attr('x2', (v) => x(v)).attr('y1', m.top).attr('y2', H - m.bottom);
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(0,${H - m.bottom})`)
      .call(d3.axisBottom(x).ticks(narrow ? 4 : 6).tickFormat((v) => (v > 0 ? `+${v}` : `${v}`)).tickSizeOuter(0));
    svg.append('line').attr('x1', x(0)).attr('x2', x(0)).attr('y1', m.top).attr('y2', H - m.bottom).style('stroke', 'var(--cds-chart-axis)');
    const yOf = (i) => m.top + i * rowH;
    const bh = 18;
    rows.forEach((r, i) => {
      const y = yOf(i) + (rowH - bh) / 2;
      const a = x(Math.min(r.start, r.end));
      const b = x(Math.max(r.start, r.end));
      const color = r.goals > 0 ? 'var(--sj-good)' : r.goals < 0 ? 'var(--sj-bad)' : 'var(--sj-mid)';
      svg.append('rect').attr('x', a).attr('y', y).attr('width', Math.max(1.5, b - a)).attr('height', bh).attr('rx', 3)
        .style('fill', color).style('fill-opacity', r.rowId === 'actual' ? 1 : 0.85);
      if (i < rows.length - 1) {
        const nextStart = rows[i + 1].rowId === 'actual' ? r.end : rows[i + 1].start;
        svg.append('line').attr('class', 'sj-ref').attr('x1', x(nextStart)).attr('x2', x(nextStart)).attr('y1', y + bh).attr('y2', yOf(i + 1) + (rowH - bh) / 2);
      }
      svg.append('text').attr('class', r.rowId === 'actual' ? 'sj-ov-blabel sj-ov-blabel-total' : 'sj-ov-blabel').attr('x', m.left - 8).attr('y', y + bh / 2).attr('dy', '0.35em')
        .attr('text-anchor', 'end').text(r.label);
      const right = r.goals >= 0;
      svg.append('text').attr('class', 'sj-endlabel').attr('x', right ? b + 5 : a - 5).attr('y', y + bh / 2).attr('dy', '0.35em')
        .attr('text-anchor', right ? 'start' : 'end')
        .attr('data-source', src).attr('data-field', 'goals').attr('data-where', byRow(r.rowId))
        .text(signed(r.goals, Number.isInteger(r.goals) ? 0 : 1));
    });
    el.replaceChildren(svg.node());
    const tip = makeTip(el);
    const band = svg.append('rect').style('fill', 'var(--color-fg)').style('fill-opacity', 0.05).attr('visibility', 'hidden');
    svg.append('g').selectAll('rect').data(rows).join('rect')
      .attr('x', 0).attr('y', (r, i) => yOf(i)).attr('width', W).attr('height', rowH).style('fill', 'transparent')
      .on('pointermove pointerdown', (ev, r) => {
        const i = rows.indexOf(r);
        band.attr('x', 0).attr('y', yOf(i)).attr('width', W).attr('height', rowH).attr('visibility', 'visible');
        const [px, py] = d3.pointer(ev, el);
        const lines = [`${r.label.replace(/^= /, '')}: ${signed(r.goals, Number.isInteger(r.goals) ? 0 : 1)} goals`, r.what, `Per 82 games: ${signed(r.per82)}`];
        if (r.rowId === 'actual') {
          if (r.nhlGd != null) lines.push(`NHL standings: ${signed(r.nhlGd, 0)}, ${r.rankLabel} of ${r.teams} per game`);
          lines.push('MoneyPuck leaves shootout goals out, so this can differ from the standings.');
        } else if (r.rank != null) lines.push(`NHL rank ${r.rankLabel} of ${r.teams}, per game played`);
        tip.show(lines, px, py);
      })
      .on('pointerleave', () => { band.attr('visibility', 'hidden'); tip.hide(); });
  });

  // ----- Trend: 10-game rolling 5v5 xGF/60 and xGA/60, with goal differential by game underneath -----
  // The same build as the Team tab's share chart (index.html shareChart): rolling lines, end labels, a guide and one tooltip.
  const barPath = (bx, w, y0, y1) => {
    const h = Math.abs(y1 - y0);
    const r = Math.min(3, w / 2, h);
    if (y1 < y0) return `M${bx},${y0}V${y1 + r}Q${bx},${y1} ${bx + r},${y1}H${bx + w - r}Q${bx + w},${y1} ${bx + w},${y1 + r}V${y0}Z`;
    return `M${bx},${y0}V${y1 - r}Q${bx},${y1} ${bx + r},${y1}H${bx + w - r}Q${bx + w},${y1} ${bx + w},${y1 - r}V${y0}Z`;
  };
  S.draw('ovTrend', (el) => {
    const d = SJ.loaded(el, 'ovTrend');
    if (!d) return;
    const rows = rowsOf(d);
    if (!rows) return message(el, "Game data didn't load.");
    if (!rows.length) return message(el, 'No games played yet this season.');
    const W = el.clientWidth || 640;
    const H1 = 230;
    const H2 = 78;
    const gapH = 14;
    const H = H1 + gapH + H2 + 6;
    const m = { top: 12, right: 62, bottom: 28, left: 42 };
    const x = d3.scaleLinear().domain([1, Math.max(2, rows.length)]).range([m.left, W - m.right]);
    const lg = rows[0];
    const vals = rows.flatMap((r) => [r.xgf60Roll, r.xga60Roll]).concat([lg.leagueXgf60, lg.leagueXga60]).filter((v) => v != null);
    const y = d3.scaleLinear().domain([Math.min(1.8, d3.min(vals)), Math.max(3.2, d3.max(vals))]).nice().range([H1 - m.bottom, m.top]);
    const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H)
      .attr('role', 'img').attr('aria-label', `Sharks 10-game rolling 5-on-5 expected goals for and against per 60, ${lg.xgMode === 'raw' ? 'raw' : 'adjusted'}, with NHL averages and goal differential by game`);
    svg.append('g').attr('class', 'sj-grid').selectAll('line').data(y.ticks(5)).join('line')
      .attr('x1', m.left).attr('x2', W - m.right).attr('y1', (v) => y(v)).attr('y2', (v) => y(v));
    const avgs = Math.abs((lg.leagueXgf60 ?? 0) - (lg.leagueXga60 ?? 0)) < 0.01 ? [lg.leagueXgf60] : [lg.leagueXgf60, lg.leagueXga60];
    for (const v of avgs.filter((a) => a != null)) svg.append('line').attr('class', 'sj-ref').attr('x1', m.left).attr('x2', W - m.right).attr('y1', y(v)).attr('y2', y(v));
    const nt = Math.min(rows.length, W < 480 ? 5 : 10);
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(0,${H1 - m.bottom})`)
      .call(d3.axisBottom(x).tickValues(x.ticks(nt).filter(Number.isInteger)).tickFormat(d3.format('d')).tickSizeOuter(0));
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(${m.left},0)`)
      .call(d3.axisLeft(y).ticks(5).tickFormat(d3.format('.1f')).tickSize(0).tickPadding(8))
      .call((g) => g.select('.domain').remove());
    // Goal differential by game.
    const top = H1 + gapH;
    const ext = Math.max(1, d3.max(rows, (r) => Math.abs(r.gd ?? 0)) ?? 1);
    const yl = d3.scaleLinear().domain([-ext, ext]).range([top + H2 - 4, top + 6]);
    const bw = Math.max(2, Math.min(14, (x(2) - x(1)) * 0.62));
    svg.append('line').attr('x1', m.left).attr('x2', W - m.right).attr('y1', yl(0)).attr('y2', yl(0)).style('stroke', 'var(--cds-chart-axis)');
    svg.append('g').selectAll('path').data(rows.filter((r) => r.gd)).join('path')
      .attr('d', (r) => barPath(x(r.n) - bw / 2, bw, yl(0), yl(r.gd)))
      .style('fill', (r) => (r.gd > 0 ? 'var(--sj-good)' : 'var(--sj-bad)'));
    svg.append('g').attr('class', 'sj-axis').selectAll('text').data([ext, -ext]).join('text')
      .attr('x', m.left - 8).attr('y', (v) => yl(v)).attr('dy', '0.35em').attr('text-anchor', 'end').text((v) => (v > 0 ? `+${v}` : `${v}`));
    const series = [
      { k: 'xga60Roll', c: 'var(--sj-bad)', w: 2.25, name: 'xGA/60' },
      { k: 'xgf60Roll', c: 'var(--sj-shark)', w: 2.5, name: 'xGF/60' },
    ];
    for (const s of series) {
      const line = d3.line().defined((r) => r[s.k] != null).x((r) => x(r.n)).y((r) => y(r[s.k]));
      svg.append('path').attr('d', line(rows)).style('fill', 'none').style('stroke', s.c).style('stroke-width', s.w).style('stroke-linejoin', 'round');
    }
    const last = rows[rows.length - 1];
    const ends = series.filter((s) => last[s.k] != null).map((s) => ({ ...s, v: last[s.k], y: y(last[s.k]) })).sort((a, b) => a.y - b.y);
    ends.forEach((e, i) => { e.ty = i && e.y - ends[i - 1].ty < 14 ? ends[i - 1].ty + 14 : e.y; });
    const src = S.pick('ovTrend');
    for (const e of ends) {
      svg.append('circle').attr('cx', x(last.n)).attr('cy', e.y).attr('r', 4).style('fill', e.c).style('stroke', 'var(--color-bg)').style('stroke-width', 2);
      svg.append('line').attr('x1', x(last.n) + 8).attr('x2', x(last.n) + 16).attr('y1', e.ty).attr('y2', e.ty).style('stroke', e.c).style('stroke-width', 2).style('stroke-linecap', 'round');
      svg.append('text').attr('class', 'sj-endlabel').attr('x', x(last.n) + 19).attr('y', e.ty).attr('dy', '0.35em')
        .attr('data-source', src).attr('data-field', e.k).attr('data-where', `gameId=${encodeURIComponent(last.gameId)}`).text(e.v.toFixed(2));
    }
    const guide = svg.append('line').attr('y1', m.top).attr('y2', H - 2).style('stroke', 'var(--cds-chart-axis)').attr('visibility', 'hidden');
    el.replaceChildren(svg.node());
    const tip = makeTip(el);
    svg.append('rect').attr('x', m.left).attr('y', m.top).attr('width', Math.max(0, W - m.left - m.right)).attr('height', H - m.top)
      .style('fill', 'transparent')
      .on('pointermove pointerdown', (ev) => {
        const [px] = d3.pointer(ev);
        const n = Math.max(1, Math.min(rows.length, Math.round(x.invert(px))));
        const r = rows[n - 1];
        guide.attr('x1', x(n)).attr('x2', x(n)).attr('visibility', 'visible');
        tip.show([
          `Game ${r.n} · ${day(r.date)} ${r.homeAway === 'home' ? 'vs' : 'at'} ${r.opponent}`,
          r.goalsFor == null ? '' : r.result === 'SO' ? `Shootout after ${r.goalsFor}–${r.goalsAgainst}` : `${r.result === 'W' ? 'Won' : 'Lost'} ${r.goalsFor}–${r.goalsAgainst}`,
          `This game at 5v5: xGF/60 ${fx(r.xgf60, 2)} · xGA/60 ${fx(r.xga60, 2)}`,
          `${r.rollGames < 10 ? `${r.rollGames}-game` : '10-game'}: xGF/60 ${fx(r.xgf60Roll, 2)} · xGA/60 ${fx(r.xga60Roll, 2)}`,
          `NHL average: ${fx(r.leagueXgf60, 2)}${avgs.length > 1 ? ` for · ${fx(r.leagueXga60, 2)} against` : ''}`,
        ].filter(Boolean), x(n), y(r.xgf60Roll ?? lg.leagueXgf60 ?? 2.5));
      })
      .on('pointerleave', () => { guide.attr('visibility', 'hidden'); tip.hide(); });
  });

  // ----- Last 10 games -----
  S.draw('ovLast10', (el) => {
    const d = SJ.loaded(el, 'ovLast10');
    if (!d) return;
    const rows = rowsOf(d);
    if (!rows) return message(el, "Game data didn't load.");
    if (!rows.length) return message(el, 'No games played yet this season.');
    const src = 'ovLast10';
    const chips = rows.map((r) => {
      const tier = r.xgShare == null ? 'mid' : r.xgShare > 55 ? 'good' : r.xgShare < 45 ? 'bad' : 'mid';
      const c = node('div', `sj-ov-chip sj-ov-${tier}`);
      c.setAttribute('role', 'listitem');
      const head = say(node('div', 'sj-ov-chip-date'), src, r.rowId, [['date', day(r.date)]]);
      if (r.against) {
        const flag = node('span', 'sj-ov-chip-flag', '≠');
        flag.setAttribute('role', 'img');
        flag.setAttribute('aria-label', 'Result went against the xG share');
        head.append(flag);
      }
      c.append(head);
      c.append(say(node('div', 'sj-ov-chip-opp'), src, r.rowId, [`${r.venue} `, ['opponent', r.opponent]]));
      c.append(say(node('div', 'sj-ov-chip-score'), src, r.rowId, [['result', r.result], ' ', ['goalsFor', String(r.goalsFor)], '–', ['goalsAgainst', String(r.goalsAgainst)]]));
      c.append(say(node('div', 'sj-ov-chip-xg'), src, r.rowId, ['xG ', ['xgShare', fx(r.xgShare, 1)], '%']));
      return c;
    });
    el.replaceChildren(...chips);
    itemTips(el, chips, (i) => {
      const r = rows[i];
      const res = r.result === 'SO' ? `Shootout after ${r.goalsFor}–${r.goalsAgainst}` : `${r.result === 'W' ? 'Won' : 'Lost'} ${r.goalsFor}–${r.goalsAgainst}`;
      return [`${day(r.date)} ${r.venue} ${r.opponent}: ${res}`,
        `All situations: xGF ${fx(r.xgfAll, 2)} · xGA ${fx(r.xgaAll, 2)} (${fx(r.xgShare, 1)}%)`,
        r.xgf5 == null ? '' : `5 on 5: xGF ${fx(r.xgf5, 2)} · xGA ${fx(r.xga5, 2)} (${fx(r.xgShare5, 1)}%)`,
        r.against ? 'The result went against the xG share.' : ''];
    });
  });

  // ----- Player pulse -----
  const pulseName = (r) => {
    const b = node('button', 'sj-linkbtn sj-ov-name', r.name);
    b.type = 'button';
    b.addEventListener('click', () => SJ.choosePlayer(r.playerId));
    return b;
  };
  S.draw('ovPulse', (el) => {
    const d = SJ.loaded(el, 'ovPulse');
    if (!d) return;
    const all = rowsOf(d);
    if (!all) return message(el, "Skater data didn't load.");
    const kind = el.dataset.kind;
    const rows = all.filter((r) => r.kind === kind);
    if (!rows.length) return message(el, kind === 'moved' ? 'Nobody beyond noise or luck.' : `No skaters with ${PULSE_MIN}+ minutes at 5-on-5 yet.`);
    const src = 'ovPulse';
    const items = rows.map((r) => {
      const li = node('li', 'sj-ov-prow');
      li.append(pulseName(r), node('span', 'sj-ov-pos', r.pos));
      if (kind === 'moved') li.append(say(node('span', 'sj-ov-tags'), src, r.rowId, [['tags', r.tags]]));
      else li.append(say(node('span', 'sj-ov-pval'), src, r.rowId, [['relxgf', signed(r.relxgf)]]));
      return li;
    });
    el.replaceChildren(...items);
    const players = rowsOf(S.data('ovPlayers')) ?? [];
    itemTips(el, items, (i) => {
      const r = rows[i];
      if (kind !== 'moved') {
        if (!r.shrunk) return [`${r.name}: Rel xGF% ${signed(r.relxgf)}, as observed`, `${r.toi5} min at 5v5 (raw expected goals, not shrunk)`];
        return [`${r.name}: Rel xGF% ${signed(r.relxgf)} shrunk`, `90% range ${signed(r.relxgfLo)} to ${signed(r.relxgfHi)}`, `Observed ${signed(r.relxgfObs)} in ${r.toi5} min at 5v5`];
      }
      const s = players.find((p) => p.playerId === r.playerId && p.window === 'season');
      const l = players.find((p) => p.playerId === r.playerId && p.window === 'last10');
      const lines = [`${r.name}${r.toi5 != null ? ` · ${r.toi5} min at 5v5` : ''}`];
      if (s && l) {
        for (const m of Object.keys(MOVE_SHORT)) {
          if (l[`${m}Move`] !== 1 && l[`${m}Move`] !== -1) continue;
          const dp = ['gsgp', 'p60', 'isc60'].includes(m) ? 2 : 1;
          lines.push(`${MOVE_SHORT[m]}: last 10 ${fx(l[m], dp)} vs season ${fx(s[m], dp)} (noise ±${fx(l[`${m}Band`], dp)})`);
        }
      }
      if (r.pdoVerdict) lines.push(`PDO ${fx(r.pdo, 3)}: ${r.pdoVerdict}, outside its luck range`);
      return lines;
    });
  });

  // ----- Young core -----
  // Its percentiles and comparables read the Development tab's history files (about 2 MB), which nothing else on the
  // Overview needs. Its list is stored hidden, so none of that downloads when the dashboard opens, and shown once the
  // reader scrolls to within 1,200px of it (or it is on screen), so it has loaded by the time they reach it.
  {
    const AHEAD = 1200;
    const near = [...document.querySelectorAll('#tab-overview [data-near][hidden]')];
    const boxOf = (n) => n.closest('section') || n.parentElement;
    const scroller = (el) => {
      for (let a = el.parentElement; a; a = a.parentElement) if (/(auto|scroll)/.test(getComputedStyle(a).overflowY)) return a;
      return null;
    };
    const root = near.length ? scroller(near[0]) : null;
    let io = null, queued = false;
    const check = (force) => {
      const bottom = root ? root.getBoundingClientRect().bottom : window.innerHeight;
      for (const n of near) {
        const box = boxOf(n);
        // A box in a hidden tab has no layout: leave it until its tab is open.
        if (!n.hidden || !box || !box.getClientRects().length) continue;
        if (force || box.getBoundingClientRect().top < bottom + AHEAD) n.hidden = false;
      }
      if (near.every((n) => !n.hidden)) { document.removeEventListener('scroll', onScroll, true); io?.disconnect(); }
    };
    const onScroll = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; check(false); });
    };
    if (near.length) {
      document.addEventListener('scroll', onScroll, { capture: true, passive: true });
      if ('IntersectionObserver' in window) {
        io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) check(true); }, { root });
        near.forEach((n) => { const box = boxOf(n); if (box) io.observe(box); });
      }
    }
  }
  const pctText = (v) => (v == null ? DASH : String(v));
  const pctSuffix = (v) => (v == null ? '' : ordinal(v).slice(String(v).length));
  dash.draw('ovYoung', (el) => {
    const d = dash.data('ovYoung');
    if (d.status === 'loading') return;
    el.classList.remove('dash-skeleton');
    const rows = rowsOf(d);
    if (!rows) return message(el, "Development data didn't load.");
    if (!rows.length) return message(el, 'No Sharks 24 or under have played this season.');
    const src = 'ovYoung';
    const items = rows.map((r) => {
      const li = node('li', 'sj-ov-yrow');
      const b = node('button', 'sj-linkbtn sj-ov-name', r.name);
      b.type = 'button';
      b.addEventListener('click', () => window.sjDev?.open(r.playerId));
      li.append(b);
      li.append(say(node('span', 'sj-ov-ymeta'), src, r.rowId, [r.pos, ' · age ', ['age', String(r.age)], ' · ', ['gp', String(r.gp)], ' GP']));
      li.append(say(node('span', 'sj-ov-ybest'), src, r.rowId, ['Best: ', ['bestShort', r.bestShort], ' ', ['bestPct', pctText(r.bestPct)], `${pctSuffix(r.bestPct)} pct`]));
      li.append(say(node('span', 'sj-ov-yworst'), src, r.rowId, ['Worst: ', ['worstShort', r.worstShort], ' ', ['worstPct', pctText(r.worstPct)], `${pctSuffix(r.worstPct)} pct`]));
      li.append(say(node('span', 'sj-ov-ycomp'), src, r.rowId, r.compName ? ['Comp: ', ['compName', r.compName], ...(r.compRole ? [' → ', ['compRole', r.compRole]] : [])] : ['No finished comparable']));
      return li;
    });
    el.replaceChildren(...items);
  });

  // ----- The Overview's own Adjusted/Raw switch: shown in the header in place of the other tabs' switch while the Overview is open -----
  // Its setting is the ovxg param ('' = Adjusted, the default; 'raw' = Raw); the other tabs' switch sets xg and never this.
  const ovPanel = document.getElementById('tab-overview');
  const xgField = document.querySelector('.sj-seg[data-group="xg"]')?.closest('.sj-field');
  const ovField = document.getElementById('ov-xg-field');
  const syncOvSeg = (mode = ovAdj() ? 'adj' : 'raw') => {
    document.querySelectorAll('.sj-seg[data-group="ovxg"] button[data-value]').forEach((b) => {
      const on = String(b.dataset.value === mode);
      if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on);
    });
    // Words in the Overview's notes for one mode only.
    document.querySelectorAll('[data-ovxg-only]').forEach((n) => { const off = n.dataset.ovxgOnly !== mode; if (n.hidden !== off) n.hidden = off; });
  };
  // The page's shared switch handler presses the button and shows the matching words; nothing to redraw by hand, as the
  // Overview's calcs re-run on the new param.
  window.sjSegDraws = Object.assign(window.sjSegDraws || {}, { ovxg: [] });
  document.querySelector('.sj-seg[data-group="ovxg"]')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-value]');
    if (!btn) return;
    const raw = btn.dataset.value === 'raw';
    dash.setParams({ ovxg: raw ? 'raw' : '' });
    syncOvSeg(raw ? 'raw' : 'adj');
  });
  const syncHead = () => {
    if (!ovPanel) return;
    const on = !ovPanel.hidden;
    if (xgField && xgField.hidden !== on) xgField.hidden = on;
    if (ovField && ovField.hidden === on) ovField.hidden = !on;
  };
  if (ovPanel) new MutationObserver(syncHead).observe(ovPanel, { attributes: true, attributeFilter: ['hidden'] });
  syncHead();
  syncOvSeg();
