  // ===== Development tab: are the young Sharks on track, against every NHL skater at the same age since 2008-09? =====
  // The history (devHistory, devPlayers) is fixed, built once by build_dev.py; the current season (devNow) comes each
  // morning from build_data.py. Everything else is worked out here, in calcs, from those counts.
  const SJ = window.sj;
  const POOL_MIN = 200; // 5-on-5 minutes for a season to join the comparison pool
  const YOUNG_MAX = 24; // a young Shark is 24 or under on February 1 of this season
  const AGES = d3.range(18, 31);
  const BAND_MIN = 15; // fewer pool seasons than this at an age: no band there
  const LAST = '2025'; // the last season in the fixed history (2025-26)
  const SEASON_GAMES = { 2012: 48, 2019: 70, 2020: 56 }; // as in build_dev.py; 82 otherwise
  const adj = () => dash.params().xg === 'adj';
  const groupOf = (pos) => (pos === 'D' ? 'D' : 'F');
  const ageOn = (birth, season) => {
    const [y, m, d] = birth.split('-').map(Number);
    return Number(season) + 1 - y - (m > 2 || (m === 2 && d > 1) ? 1 : 0);
  };
  const seasonLabel = (s) => `${s}–${String(Number(s) + 1).slice(-2)}`;
  const currentSeason = (games) => (games[0] ? String(games[0].season) : '');
  const mmss = (min) => `${Math.floor(min)}:${String(Math.round((min % 1) * 60)).padStart(2, '0')}`;
  const ord = (n) => `${n}${['th', 'st', 'nd', 'rd'][((n % 100) - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th'}`;
  const credit = () => {
    const p = document.createElement('p');
    p.className = 'sj-credit';
    p.textContent = 'Data: MoneyPuck.com · birth dates and draft: NHL';
    return p;
  };

  // The seven measures. Rates are compared across eras as an index: 100 = that season's NHL average for the position.
  // On-ice and relative xGF% are shares, the same in every era, so they stay in percentage points.
  const M = [
    { k: 'prim60', label: '5-on-5 primary points per 60', short: '5v5 primary pts/60', index: true, kv: 'pp60', unit: 't5',
      raw: (r) => (r.t5 > 0 ? (60 * r.p1) / r.t5 : null) },
    { k: 'pts60', label: 'Points per 60, all situations', short: 'Points/60', index: true, kv: 'p60all', unit: 'tA',
      raw: (r) => (r.tA > 0 ? (60 * r.pA) / r.tA : null) },
    { k: 'ixg60', label: '5-on-5 individual expected goals per 60', short: '5v5 ixG/60', index: true, kv: 'ixg60', unit: 't5',
      raw: (r) => (r.t5 > 0 ? (60 * r.ix) / r.t5 : null) },
    { k: 'onxgf', label: '5-on-5 on-ice xGF%', short: '5v5 xGF%', index: false, center: 50, kv: 'xgf', unit: 't5',
      raw: (r, adj) => {
        const f = adj ? r.xf : r.rf;
        const a = adj ? r.xa : r.ra;
        return f + a > 0 ? (100 * f) / (f + a) : null;
      } },
    { k: 'relx', label: '5-on-5 relative xGF% (on-ice minus off-ice, raw)', short: 'Rel. xGF%', index: false, center: 0, kv: 'relxgf', unit: 't5',
      raw: (r) => (r.rf + r.ra > 0 && r.of + r.oa > 0 ? (100 * r.rf) / (r.rf + r.ra) - (100 * r.of) / (r.of + r.oa) : null) },
    { k: 'toipg', label: 'Time on ice per game, all situations', short: 'TOI/GP', index: true, kv: null, unit: 'gp',
      raw: (r) => (r.gp > 0 ? r.tA / r.gp : null) },
    { k: 'gsgp', label: 'Game Score per game', short: 'Game Score/GP', index: true, kv: 'gsgp', unit: 'gp',
      raw: (r) => (r.gp > 0 ? r.gs / r.gp : null) },
  ];
  const MK = Object.fromEntries(M.map((m) => [m.k, m]));
  const PROD = ['prim60', 'pts60', 'ixg60', 'onxgf', 'relx', 'gsgp']; // production, for comparables
  // The helpers and calcs below take adj (Adjusted mode) as an argument: the Development tab's calcs pass the page's
  // Adjusted/Raw switch, and the Overview's twins pass true. A measure's raw(r, adj) reads it only for on-ice xGF%.
  const kvMode = (m, adj) => (m.k === 'onxgf' ? (adj ? 'adj' : 'raw') : m.k === 'relx' ? 'raw' : '');
  const dv = (m, x, norm) => (x == null || !Number.isFinite(x) ? null : m.index ? (100 * x) / norm[m.k] : x);
  const fmtRaw = (m, x) => (x == null ? '—' : m.k === 'toipg' ? mmss(x) : m.k === 'onxgf' ? `${x.toFixed(1)}%` : m.k === 'relx' ? `${x > 0 ? '+' : ''}${x.toFixed(1)}` : x.toFixed(2));
  const fmtDv = (m, x) => (x == null ? '—' : m.index ? String(Math.round(x)) : m.k === 'relx' ? `${x > 0 ? '+' : ''}${x.toFixed(1)}` : x.toFixed(1));
  const add = {
    age: 'int', t5: 'int', careerT5: 'int', sim: 'int', careerGp: 'int', gp2327: 'int', p82: 'dec1', xgf2327: 'pct', gsIdx2327: 'int',
    draft: 'text', role: 'text', peak: 'text', ages: 'text', kind: 'text',
    prim60: 'dec2', pts60: 'dec2', onxgf: 'pct', relx: 'signed', toipg: 'dec1',
  };
  for (const m of M) {
    add[`${m.k}Idx`] = m.index ? 'int' : m.k === 'relx' ? 'signed' : 'pct';
    add[`${m.k}Pct`] = 'int';
    add[`${m.k}N`] = 'int';
    add[`${m.k}Above`] = 'text';
    add[`${m.k}Below`] = 'text';
  }
  for (const [f, k] of Object.entries(add)) if (!(f in SJ.KIND)) SJ.KIND[f] = k;

  const normMap = (norms) => new Map(norms.map((n) => [n.rowId, n]));
  // Raw mode pulls nothing in: with no k, shrinkOf returns the value as it happened, with no range.
  const kRow = (kv, m, group, adj) => (adj && m.kv ? kv.find((r) => r.metric === m.kv && r.xg === kvMode(m, adj) && r.pos === group) ?? null : null);
  // Pull a season's rate toward the season's NHL average for the position by that stat's noise (k and sigma2 from
  // kValues), with a 90% range: shrunk = (n x observed + k x average) / (n + k), +/- 1.645 x sqrt(sigma2 / (n + k)).
  const shrinkOf = (m, r, norm, kr, adj) => {
    const obs = m.raw(r, adj);
    if (obs == null || !Number.isFinite(obs)) return null;
    const n = r[m.unit] || 0;
    if (!kr) return { obs, shr: obs, lo: null, hi: null };
    const prior = m.index ? norm[m.k] : m.center;
    const shr = (n * obs + kr.k * prior) / (n + kr.k);
    const half = 1.645 * Math.sqrt(kr.sigma2 / (n + kr.k));
    return { obs, shr, lo: shr - half, hi: shr + half };
  };
  // Every history season on the display scale, observed (not shrunk): kept between calcs while the inputs stay the same
  // (by fingerprint: each calc gets its own copy of its inputs), one copy for each mode.
  const seasonMemo = new Map();
  const seasonsOf = (hist, norms, adj) => {
    const mode = !!adj;
    const memo = seasonMemo.get(mode);
    const fp = `${SJ.fingerprint(hist)}|${SJ.fingerprint(norms)}`;
    if (memo && memo.fp === fp) return memo.rows;
    const N = normMap(norms);
    const rows = [];
    for (const r of hist) {
      const season = String(r.season);
      const group = groupOf(r.position);
      const norm = N.get(`${season}|${group}`);
      if (!norm) continue;
      const v = {};
      for (const m of M) v[m.k] = dv(m, m.raw(r, mode), norm);
      rows.push({ playerId: r.playerId, season, age: r.age, group, gp: r.gp, t5: r.t5, pool: r.t5 >= POOL_MIN, src: r, norm, v });
    }
    seasonMemo.set(mode, { fp, rows });
    return rows;
  };

  // ----- League averages -----
  dash.calc('devNorms', {
    title: 'NHL averages by season and position, for the era index',
    description: "For every season from 2008-09 to now, the NHL average for forwards and for defencemen of each rate the Development tab indexes: 5-on-5 primary points and individual expected goals per 60 of 5-on-5 time, points per 60 of all-situation time, time on ice per game and Game Score per game. Each average is a league total over every skater of the position, so each skater counts by their ice time or games. An era index is 100 x a skater's value / this average. Games is the season's length (48 in 2012-13, 70 in 2019-20, 56 in 2020-21, 82 otherwise; this season, the Sharks' games so far).",
    inputs: ['devHistory', 'devNow', 'games'],
    fn: (hist, now, games) => {
      const cur = currentSeason(games);
      const sharksGames = new Set(games.filter((g) => String(g.season) === cur).map((g) => g.gameId)).size;
      const tot = new Map();
      const addRow = (r, season) => {
        const key = `${season}|${groupOf(r.position)}`;
        let t = tot.get(key);
        if (!t) tot.set(key, (t = { season, group: groupOf(r.position), skaters: 0, gp: 0, t5: 0, tA: 0, p1: 0, pA: 0, ix: 0, gs: 0 }));
        t.skaters += 1;
        for (const f of ['gp', 't5', 'tA', 'p1', 'pA', 'ix', 'gs']) t[f] += r[f] || 0;
      };
      for (const r of hist) addRow(r, String(r.season));
      for (const r of now) if (String(r.season) === cur) addRow(r, cur);
      return [...tot.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, t]) => ({
        rowId: key, season: t.season, group: t.group, skaters: t.skaters,
        prim60: (60 * t.p1) / t.t5, pts60: (60 * t.pA) / t.tA, ixg60: (60 * t.ix) / t.t5, toipg: t.tA / t.gp, gsgp: t.gs / t.gp,
        games: t.season === cur ? sharksGames : SEASON_GAMES[t.season] ?? 82,
      }));
    },
  });

  // ----- Percentile bands by age -----
  dash.calc('devBands', {
    title: 'Age bands: the 10th to 90th percentile of every NHL season at each age, 2008-09 to 2025-26',
    description: "For each measure, position (forwards, defencemen) and age from 18 to 30: the 10th, 25th, 50th, 75th and 90th percentiles of every NHL skater-season at that age with 200+ minutes at 5-on-5, from 2008-09 to 2025-26. Rates are era indexes (100 = that season's NHL average for the position); on-ice xGF% (following the Adjusted/Raw switch) and relative xGF% are in percentage points. History only: the current season is not in the bands.",
    inputs: ['devHistory', 'devNorms'],
    fn: (hist, norms) => {
      const buckets = new Map();
      for (const s of seasonsOf(hist, norms, adj())) {
        if (!s.pool || s.age < AGES[0] || s.age > AGES[AGES.length - 1]) continue;
        const key = `${s.group}|${s.age}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(s);
      }
      const out = [];
      for (const m of M) {
        for (const g of ['F', 'D']) {
          for (const age of AGES) {
            const vals = (buckets.get(`${g}|${age}`) ?? []).map((s) => s.v[m.k]).filter((x) => x != null).sort(d3.ascending);
            const q = (p) => (vals.length ? d3.quantileSorted(vals, p) : null);
            out.push({ rowId: `${m.k}|${g}|${age}`, metric: m.k, group: g, age, n: vals.length, p10: q(0.1), p25: q(0.25), p50: q(0.5), p75: q(0.75), p90: q(0.9) });
          }
        }
      }
      return out;
    },
  });

  // ----- The young Sharks, this season -----
  const devYoungOf = (adj, now, players, hist, norms, kv, games) => {
    const cur = currentSeason(games);
    const N = normMap(norms);
    const P = new Map(players.map((p) => [p.playerId, p]));
    const pastGp = new Map();
    const pastT5 = new Map();
    for (const r of hist) {
      pastGp.set(r.playerId, (pastGp.get(r.playerId) || 0) + r.gp);
      pastT5.set(r.playerId, (pastT5.get(r.playerId) || 0) + r.t5);
    }
    const rows = [];
    for (const r of now) {
      if (String(r.season) !== cur || r.team !== 'SJS' || !r.birthDate || !(r.gp > 0)) continue;
      const age = ageOn(r.birthDate, cur);
      if (age > YOUNG_MAX) continue;
      const group = groupOf(r.position);
      const norm = N.get(`${cur}|${group}`);
      const p = P.get(r.playerId);
      const row = {
        rowId: r.playerId, playerId: r.playerId, name: r.name, pos: r.position, group, age, birthDate: r.birthDate,
        gp: r.gp, t5: Math.round(r.t5), tA: r.tA, teamGames: norm.games, careerGp: (pastGp.get(r.playerId) || 0) + r.gp,
        careerT5: Math.round((pastT5.get(r.playerId) || 0) + r.t5),
        draft: !p ? '' : p.draftYear ? `drafted ${p.draftYear}, round ${p.draftRound}, #${p.draftPick}` : 'undrafted',
      };
      for (const m of M) {
        const s = shrinkOf(m, r, norm, kRow(kv, m, group, adj), adj);
        row[m.k] = s ? s.obs : null;
        row[`${m.k}Shr`] = s ? s.shr : null;
        row[`${m.k}Lo`] = s ? s.lo : null;
        row[`${m.k}Hi`] = s ? s.hi : null;
        row[`${m.k}Idx`] = s ? dv(m, s.shr, norm) : null;
        row[`${m.k}IdxLo`] = s && s.lo != null ? dv(m, s.lo, norm) : null;
        row[`${m.k}IdxHi`] = s && s.hi != null ? dv(m, s.hi, norm) : null;
        row[`${m.k}IdxObs`] = s ? dv(m, s.obs, norm) : null;
      }
      rows.push(row);
    }
    return rows.sort((a, b) => b.t5 - a.t5);
  };
  dash.calc('devYoung', {
    title: 'Young Sharks this season, with estimates',
    description: "Every skater who has played for the Sharks this season and is still with them (MoneyPuck's team for the season), aged 24 or under on February 1 of the season. For each Development measure: the season's observed value, an estimate (in Adjusted mode, shrunk with a 90% range: pulled toward this season's NHL average for the position by the stat's noise, from kValues; time on ice per game is a choice, not a noisy outcome, so it is not shrunk; in Raw mode, the observed value with no range), and the same on the display scale: an era index (100 = this season's NHL average for the position) for rates, percentage points for on-ice xGF% (Adjusted/Raw switch) and relative xGF% (raw: the off-ice side has no adjusted version).",
    inputs: ['devNow', 'devPlayers', 'devHistory', 'devNorms', 'kValues', 'games'],
    fn: (now, players, hist, norms, kv, games) => devYoungOf(adj(), now, players, hist, norms, kv, games),
  });

  // ----- Same-age percentiles -----
  const pctOf = (sorted, v) => {
    if (v == null || !sorted.length) return null;
    const below = d3.bisectLeft(sorted, v);
    const upto = d3.bisectRight(sorted, v);
    // shown from the 1st to the 99th: a season beyond every pool season prints as the 1st or the 99th
    return Math.min(99, Math.max(1, (100 * (below + 0.5 * (upto - below))) / sorted.length));
  };
  const devPctOf = (adj, young, hist, norms, players) => {
    const names = new Map(players.map((p) => [p.playerId, p.name]));
    const buckets = new Map();
    for (const s of seasonsOf(hist, norms, adj)) {
      if (!s.pool) continue;
      const key = `${s.group}|${s.age}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(s);
    }
    return young.map((y) => {
      const row = { rowId: y.rowId, playerId: y.playerId, name: y.name, pos: y.pos, group: y.group, age: y.age, gp: y.gp, t5: y.t5 };
      const pool = buckets.get(`${y.group}|${y.age}`) ?? [];
      for (const m of M) {
        const list = pool.filter((s) => s.v[m.k] != null).sort((a, b) => a.v[m.k] - b.v[m.k]);
        const vals = list.map((s) => s.v[m.k]);
        const v = y[`${m.k}Idx`];
        const p = pctOf(vals, v);
        row[`${m.k}Idx`] = v;
        row[`${m.k}Pct`] = p == null ? null : Math.round(p);
        row[`${m.k}PctLo`] = y[`${m.k}IdxLo`] == null ? row[`${m.k}Pct`] : Math.round(pctOf(vals, y[`${m.k}IdxLo`]));
        row[`${m.k}PctHi`] = y[`${m.k}IdxHi`] == null ? row[`${m.k}Pct`] : Math.round(pctOf(vals, y[`${m.k}IdxHi`]));
        row[`${m.k}N`] = vals.length;
        row[`${m.k}Rank`] = v == null ? null : 1 + vals.length - d3.bisectRight(vals, v);
        const up = v == null ? null : list[d3.bisectRight(vals, v)];
        const down = v == null ? null : list[d3.bisectRight(vals, v) - 1];
        const say = (s) => (s ? `${names.get(s.playerId) ?? s.playerId}, ${seasonLabel(s.season)} (${fmtDv(m, s.v[m.k])})` : 'none');
        row[`${m.k}Above`] = say(up);
        row[`${m.k}Below`] = say(down);
      }
      return row;
    });
  };
  dash.calc('devPct', {
    title: "Young Sharks' percentiles among every NHL season at the same age",
    description: "For each young Shark and measure: where this season's estimate (display scale; shrunk in Adjusted mode, as it happened in Raw) falls among every NHL skater-season at the same age and position with 200+ minutes at 5-on-5, 2008-09 to 2025-26: percentile (share of those seasons below, ties counting half), the percentiles of the two ends of the 90% range, rank (1 = highest), the number of seasons, and the seasons just above and just below.",
    inputs: ['devYoung', 'devHistory', 'devNorms', 'devPlayers'],
    fn: (young, hist, norms, players) => devPctOf(adj(), young, hist, norms, players),
  });

  // ----- Comparables -----
  const THIN = 300; // under this many NHL minutes at 5-on-5, comparables rest mostly on games played
  const GAMES_SD = 0.3; // a difference of 30% of a season's games counts like one standard deviation
  const MIN_HALF = 250; // 5-on-5 minutes at which a season's production counts half
  const devCompsOf = (adj, young, hist, norms, players, kv) => {
    if (!young.length) return [];
    const N = normMap(norms);
    const kr = {};
    for (const g of ['F', 'D']) for (const m of M) kr[g + m.k] = kRow(kv, m, g, adj);
    const byPlayer = new Map();
    const pool = { F: {}, D: {} };
    for (const r of hist) {
      const season = String(r.season);
      const group = groupOf(r.position);
      const norm = N.get(`${season}|${group}`);
      if (!norm) continue;
      const z = {};
      for (const m of M) {
        const s = shrinkOf(m, r, norm, kr[group + m.k], adj);
        z[m.k] = s ? dv(m, s.shr, norm) : null;
      }
      const h = { age: r.age, gp: r.gp, t5: r.t5, share: Math.min(1, r.gp / norm.games), z };
      if (!byPlayer.has(r.playerId)) byPlayer.set(r.playerId, new Map());
      byPlayer.get(r.playerId).set(r.age, h);
      if (r.t5 >= POOL_MIN && r.age >= 18 && r.age <= 24) for (const k of [...PROD, 'toipg']) if (z[k] != null) (pool[group][k] ??= []).push(z[k]);
    }
    const sd = { F: {}, D: {} };
    for (const g of ['F', 'D']) for (const k of [...PROD, 'toipg']) sd[g][k] = d3.deviation(pool[g][k] ?? []) || null;
    const out = [];
    for (const y of young) {
      const S = new Map(byPlayer.get(y.playerId) ?? []);
      S.set(y.age, { age: y.age, gp: y.gp, t5: y.t5, share: Math.min(1, y.gp / Math.max(1, y.teamGames)), z: Object.fromEntries(M.map((m) => [m.k, y[`${m.k}Idx`]])) });
      const first = Math.max(18, Math.min(...S.keys()));
      const scored = [];
      for (const p of players) {
        if (!p.full || p.playerId === y.playerId || groupOf(p.position) !== y.group) continue;
        if (ageOn(p.birthDate, LAST) < y.age) continue; // their season at this age is not complete yet
        const C = byPlayer.get(p.playerId);
        if (!C) continue;
        let sum = 0;
        let ages = 0;
        for (let a = Math.min(first, ...C.keys()); a <= y.age; a++) {
          const s = S.get(a);
          const h = C.get(a);
          if (!s && !h) continue;
          let d = (((s ? s.share : 0) - (h ? h.share : 0)) / GAMES_SD) ** 2;
          if (s && h) {
            if (s.z.toipg != null && h.z.toipg != null && sd[y.group].toipg) d += ((s.z.toipg - h.z.toipg) / sd[y.group].toipg) ** 2;
            let prod = 0;
            let np = 0;
            for (const k of PROD) {
              if (s.z[k] == null || h.z[k] == null || !sd[y.group][k]) continue;
              prod += ((s.z[k] - h.z[k]) / sd[y.group][k]) ** 2;
              np += 1;
            }
            const both = Math.min(s.t5, h.t5);
            if (np) d += (both / (both + MIN_HALF)) * (prod / np);
          }
          sum += d;
          ages += 1;
        }
        if (ages) scored.push({ p, dist: sum / ages });
      }
      scored.sort((a, b) => a.dist - b.dist);
      const pick = (finished, n) => scored.filter((x) => !!x.p.finished === finished).slice(0, n);
      for (const [finished, n] of [[true, 8], [false, 3]]) {
        pick(finished, n).forEach(({ p, dist }, i) => {
          out.push({
            rowId: `${y.playerId}|${p.playerId}`, sharkId: y.playerId, compId: p.playerId, kind: finished ? 'finished' : 'developing',
            rank: i + 1, name: p.name, pos: p.position, sim: Math.round(100 * Math.exp(-dist / 4)), dist: Math.round(dist * 100) / 100,
            ages: `${first}–${y.age}`, ageNow: ageOn(p.birthDate, LAST),
            draft: p.draftYear ? `${p.draftYear}, #${p.draftPick}` : 'Undrafted', careerGp: p.careerGp,
            gp2327: p.gp2327 ?? null, p82: p.p82 ?? null, xgf2327: p.xgf2327 ?? null, gsIdx2327: p.gsIdx2327 ?? null,
            role: p.role ?? null, topLine: p.topLine ?? null,
            peak: p.peakSeason != null ? `${seasonLabel(p.peakSeason)}, age ${p.peakAge}: ${p.peakPts} pts in ${p.peakGp} GP` : null,
          });
        });
      }
    }
    return out;
  };
  dash.calc('devComps', {
    title: 'Comparables for each young Shark',
    description: "For each young Shark, the NHL skaters of the same position (forward or defence) whose careers through the same age were most alike, among players whose whole careers are in the data (18 or younger in 2008-09). For each age from 18 to the Shark's age this season, it compares games played (share of the season), time on ice per game (index), and six production measures (5-on-5 primary points/60, all-situation points/60, 5-on-5 ixG/60 and Game Score/GP as era indexes, on-ice and relative xGF%), each season shrunk toward its NHL average in Adjusted mode (as it happened in Raw) and each difference in standard deviations of the seasons at 18 to 24. Production counts in proportion to the smaller of the two players' 5-on-5 minutes that season (half at 250 minutes); games and ice time count in full. The distance is the mean over the ages either played; similarity = 100 x e^(-distance / 4). Finished: 27 or older in 2025-26, with what they became at 23 to 27 from devPlayers. Developing: the closest younger players, whose careers through this age are in the data.",
    inputs: ['devYoung', 'devHistory', 'devNorms', 'devPlayers', 'kValues'],
    fn: (young, hist, norms, players, kv) => devCompsOf(adj(), young, hist, norms, players, kv),
  });

  // ----- The Overview's twins: Adjusted unless the Overview's own switch (ovxg) says Raw -----
  const ovAdj = () => dash.params().ovxg !== 'raw';
  const OV = " The Overview's copy: Adjusted (shrunk, adjusted on-ice xGF%) by default, observed when the Overview's own switch is set to Raw; the switch on the other tabs doesn't change it.";
  dash.calc('ovDevYoung', {
    title: 'Young Sharks this season, with estimates (Overview)',
    description: `Every skater 24 or under on February 1 of the season who has played for the Sharks this season, with each Development measure shrunk toward this season's NHL average for the position, a 90% range, and the same on the display scale.${OV}`,
    inputs: ['devNow', 'devPlayers', 'devHistory', 'devNorms', 'kValues', 'games'],
    fn: (now, players, hist, norms, kv, games) => devYoungOf(ovAdj(), now, players, hist, norms, kv, games),
  });
  dash.calc('ovDevPct', {
    title: "Young Sharks' percentiles among every NHL season at the same age (Overview)",
    description: `For each young Shark and measure: where this season's shrunk estimate falls among every NHL skater-season at the same age and position with 200+ minutes at 5-on-5, 2008-09 to 2025-26.${OV}`,
    inputs: ['ovDevYoung', 'devHistory', 'devNorms', 'devPlayers'],
    fn: (young, hist, norms, players) => devPctOf(ovAdj(), young, hist, norms, players),
  });
  dash.calc('ovDevComps', {
    title: 'Comparables for each young Shark (Overview)',
    description: `For each young Shark, the NHL skaters of the same position whose careers through the same age were most alike, and what the finished ones became at 23 to 27.${OV}`,
    inputs: ['ovDevYoung', 'devHistory', 'devNorms', 'devPlayers', 'kValues'],
    fn: (young, hist, norms, players, kv) => devCompsOf(ovAdj(), young, hist, norms, players, kv),
  });

  // ----- Shared state: the young Shark and measure the age curves show -----
  let chosen = null;
  const youngRows = () => {
    const d = dash.data('devYoung');
    return d.status === 'ok' && Array.isArray(d.data) ? d.data : null;
  };
  const chosenRow = () => {
    const rows = youngRows();
    if (!rows || !rows.length) return null;
    return rows.find((r) => r.playerId === chosen) ?? rows[0];
  };
  const metricOf = () => MK[document.getElementById('dev-metric')?.value] ?? M[1];
  const PICK_DRAWS = ['devPick', 'devCurve', 'devCurveNote', 'devCompRows', 'devCompNote'];
  const redrawPick = () => PICK_DRAWS.forEach((n) => dash.draw(n));
  const choose = (id, scroll) => {
    chosen = id;
    redrawPick();
    if (scroll) document.getElementById('dev-curves')?.scrollIntoView({ block: 'start' });
  };
  const devTab = () => SJ.tabs.find((t) => t.getAttribute('aria-controls') === 'tab-dev');
  // From the Player tab: open this skater's Development view.
  window.sjDev = { open: (id) => { SJ.openTab(devTab(), { scroll: false }); choose(id, true); }, short: Object.fromEntries(M.map((m) => [m.k, m.short])) };

  dash.draw('devPick', (sel) => {
    const rows = youngRows();
    if (!rows) {
      sel.replaceChildren(new Option(dash.data('devYoung').status === 'loading' ? 'Loading…' : "Data didn't load", ''));
      return;
    }
    const keep = chosenRow()?.playerId ?? '';
    sel.replaceChildren(...[['F', 'Forwards'], ['D', 'Defence']].map(([g, label]) => {
      const og = document.createElement('optgroup');
      og.label = label;
      og.append(...rows.filter((r) => r.group === g).map((r) => new Option(`${r.name} (${r.age})`, r.playerId)));
      return og;
    }));
    sel.value = keep;
    sel.onchange = () => choose(sel.value, false);
  });
  document.getElementById('dev-metric')?.addEventListener('change', () => ['devCurve', 'devCurveNote'].forEach((n) => dash.draw(n)));
  document.getElementById('dev-to-player')?.addEventListener('click', () => {
    const y = chosenRow();
    if (y && SJ.choosePlayer) SJ.choosePlayer(y.playerId);
  });

  // ----- Age curves -----
  const COMP_COLORS = ['--sj-orange', '--sj-slate', '--sj-sand'];
  dash.draw('devCurve', (el) => {
    const bandsD = SJ.loaded(el, 'devBands');
    if (!bandsD) return;
    const y = chosenRow();
    const histD = dash.data('devHistory');
    const normsD = dash.data('devNorms');
    const compsD = dash.data('devComps');
    if (bandsD.status !== 'ok' || histD.status !== 'ok' || normsD.status !== 'ok' || !y) {
      return SJ.message(el, [bandsD, histD, normsD].some((d) => d.status === 'loading') ? 'Loading…' : y ? "History didn't load." : 'No young Sharks this season.');
    }
    const m = metricOf();
    const bands = bandsD.data.filter((b) => b.metric === m.k && b.group === y.group && b.n >= BAND_MIN);
    const seasons = seasonsOf(histD.data, normsD.data, adj());
    const mine = seasons.filter((s) => s.playerId === y.playerId && s.v[m.k] != null).sort((a, b) => a.age - b.age);
    const showComps = SJ.pressed('devcomps', 'on') === 'on';
    const comps = showComps && compsD.status === 'ok'
      ? compsD.data.filter((c) => c.sharkId === y.playerId && c.kind === 'finished').slice(0, 3).map((c, i) => ({
        ...c, color: COMP_COLORS[i],
        pts: seasons.filter((s) => s.playerId === c.compId && s.pool && s.v[m.k] != null && s.age >= AGES[0] && s.age <= AGES[AGES.length - 1]).sort((a, b) => a.age - b.age),
      }))
      : [];
    const cur = { v: y[`${m.k}Idx`], lo: y[`${m.k}IdxLo`], hi: y[`${m.k}IdxHi`], obs: y[`${m.k}IdxObs`] };
    const W = el.clientWidth || 600;
    const narrow = W < 460;
    const H = narrow ? 260 : 320;
    const mg = { top: 24, right: narrow ? 12 : 24, bottom: 30, left: narrow ? 34 : 42 };
    const all = [
      ...bands.flatMap((b) => [b.p10, b.p90]), ...mine.map((s) => s.v[m.k]),
      cur.v, cur.lo, cur.hi, cur.obs, ...comps.flatMap((c) => c.pts.map((s) => s.v[m.k])), m.index ? 100 : m.center,
    ].filter((v) => v != null && Number.isFinite(v));
    const [lo, hi] = d3.extent(all);
    const pad = (hi - lo) * 0.06 || 1;
    const x = d3.scaleLinear().domain([AGES[0] - 0.4, AGES[AGES.length - 1] + 0.4]).range([mg.left, W - mg.right]);
    const yS = d3.scaleLinear().domain([lo - pad, hi + pad]).nice().range([H - mg.bottom, mg.top]);
    const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H).attr('role', 'img')
      .attr('aria-label', `${m.label} by age: percentile bands of NHL ${y.group === 'D' ? 'defencemen' : 'forwards'} since 2008-09, with ${y.name}'s seasons`);
    svg.append('g').attr('class', 'sj-grid').selectAll('line').data(yS.ticks(5)).join('line')
      .attr('x1', mg.left).attr('x2', W - mg.right).attr('y1', (v) => yS(v)).attr('y2', (v) => yS(v));
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(0,${H - mg.bottom})`)
      .call(d3.axisBottom(x).tickValues(narrow ? AGES.filter((a) => a % 2 === 0) : AGES).tickFormat(d3.format('d')).tickSizeOuter(0));
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(${mg.left},0)`)
      .call(d3.axisLeft(yS).ticks(5).tickSize(0).tickPadding(6).tickFormat((v) => (m.k === 'relx' && v > 0 ? `+${v}` : String(v))))
      .call((g) => g.select('.domain').remove());
    svg.append('text').attr('x', 4).attr('y', 12).attr('class', 'sj-dev-ycap')
      .text(m.index ? 'Era index (100 = NHL average for the position that season)' : m.k === 'onxgf' ? `On-ice xGF%, ${adj() ? 'adjusted' : 'raw'}` : 'On-ice minus off-ice xGF%, percentage points (raw)');
    const area = (a, b) => d3.area().x((d) => x(d.age)).y0((d) => yS(d[a])).y1((d) => yS(d[b])).curve(d3.curveMonotoneX);
    svg.append('path').attr('d', area('p10', 'p90')(bands)).attr('class', 'sj-dev-band1');
    svg.append('path').attr('d', area('p25', 'p75')(bands)).attr('class', 'sj-dev-band2');
    svg.append('path').attr('d', d3.line().x((d) => x(d.age)).y((d) => yS(d.p50)).curve(d3.curveMonotoneX)(bands)).attr('class', 'sj-dev-median');
    const ref = m.index ? 100 : m.center;
    svg.append('line').attr('x1', mg.left).attr('x2', W - mg.right).attr('y1', yS(ref)).attr('y2', yS(ref)).attr('class', 'sj-dev-ref');
    for (const c of comps) {
      svg.append('path').attr('d', d3.line().x((s) => x(s.age)).y((s) => yS(s.v[m.k]))(c.pts))
        .style('fill', 'none').style('stroke', `var(${c.color})`).style('stroke-width', 1.75);
      svg.append('g').selectAll('circle').data(c.pts).join('circle').attr('cx', (s) => x(s.age)).attr('cy', (s) => yS(s.v[m.k])).attr('r', 2.5)
        .style('fill', `var(${c.color})`);
    }
    const line = [...mine.map((s) => ({ age: s.age, v: s.v[m.k] })), ...(cur.v != null ? [{ age: y.age, v: cur.v }] : [])];
    svg.append('path').attr('d', d3.line().x((d) => x(d.age)).y((d) => yS(d.v))(line)).attr('class', 'sj-dev-mine');
    svg.append('g').selectAll('circle').data(mine).join('circle').attr('cx', (s) => x(s.age)).attr('cy', (s) => yS(s.v[m.k]))
      .attr('r', (s) => (s.pool ? 4 : 3)).attr('class', (s) => (s.pool ? 'sj-dev-dot' : 'sj-dev-dot sj-dev-dot-small'));
    if (cur.v != null) {
      if (cur.lo != null) svg.append('line').attr('x1', x(y.age)).attr('x2', x(y.age)).attr('y1', yS(cur.lo)).attr('y2', yS(cur.hi)).attr('class', 'sj-dev-whisker');
      if (cur.obs != null && Math.abs(yS(cur.obs) - yS(cur.v)) > 2) svg.append('circle').attr('cx', x(y.age)).attr('cy', yS(cur.obs)).attr('r', 3.5).attr('class', 'sj-dev-obs');
      svg.append('circle').attr('cx', x(y.age)).attr('cy', yS(cur.v)).attr('r', 5.5).attr('class', 'sj-dev-now');
    }
    const guide = svg.append('line').attr('y1', mg.top).attr('y2', H - mg.bottom).style('stroke', 'var(--cds-chart-axis)').attr('visibility', 'hidden');
    const key = document.createElement('div');
    key.className = 'sj-legend';
    const item = (cls, style, text) => {
      const s = document.createElement('span');
      const i = document.createElement('i');
      i.className = `sj-sw ${cls}`;
      if (style) i.style.cssText = style;
      s.append(i, text);
      return s;
    };
    key.append(
      item('sj-dev-key-mine', '', adj() ? `${y.name}: past seasons, this season with its 90% range` : `${y.name}: past seasons and this season`),
      item('sj-dev-key-band', '', `NHL ${y.group === 'D' ? 'defencemen' : 'forwards'}, 10th–90th and 25th–75th percentile, median dashed`),
      ...comps.map((c) => item('', `background: var(${c.color}); height: 3px`, c.name)),
    );
    el.replaceChildren(key, svg.node(), credit());
    const tip = SJ.makeTip(el);
    const byAge = new Map(bandsD.data.filter((b) => b.metric === m.k && b.group === y.group).map((b) => [b.age, b]));
    svg.append('rect').attr('x', mg.left).attr('y', mg.top).attr('width', Math.max(0, W - mg.left - mg.right)).attr('height', H - mg.top - mg.bottom)
      .style('fill', 'transparent')
      .on('pointermove pointerdown', (ev) => {
        const [px, py] = d3.pointer(ev);
        const age = Math.max(AGES[0], Math.min(AGES[AGES.length - 1], Math.round(x.invert(px))));
        guide.attr('x1', x(age)).attr('x2', x(age)).attr('visibility', 'visible');
        const b = byAge.get(age);
        const lines = [`Age ${age} · ${m.short}, ${m.index ? 'index' : m.k === 'onxgf' ? 'xGF%' : 'points'}`];
        lines.push(b && b.n ? `NHL, ${b.n} seasons${b.n < BAND_MIN ? ' (too few for a band)' : ''}: 10th ${fmtDv(m, b.p10)} · 25th ${fmtDv(m, b.p25)} · median ${fmtDv(m, b.p50)} · 75th ${fmtDv(m, b.p75)} · 90th ${fmtDv(m, b.p90)}` : 'No NHL seasons at this age with 200+ minutes');
        const s = mine.find((r) => r.age === age);
        if (s) lines.push(`${y.name}, ${seasonLabel(s.season)}: ${fmtDv(m, s.v[m.k])}${m.index ? ` (raw ${fmtRaw(m, m.raw(s.src, adj()))})` : ''} in ${s.gp} GP, ${Math.round(s.t5)} 5v5 min${s.pool ? '' : ' (under 200 min: not in the bands)'}`);
        if (age === y.age && cur.v != null) lines.push(`${y.name}, this season: ${adj() ? `${fmtDv(m, cur.v)} shrunk${cur.lo != null ? `, 90% range ${fmtDv(m, cur.lo)} to ${fmtDv(m, cur.hi)}` : ''}; observed ${fmtDv(m, cur.obs)}` : fmtDv(m, cur.v)}${m.index ? ` (raw ${fmtRaw(m, y[m.k])})` : ''}`);
        for (const c of comps) {
          const cs = c.pts.find((r) => r.age === age);
          if (cs) lines.push(`${c.name}, ${seasonLabel(cs.season)}: ${fmtDv(m, cs.v[m.k])}${m.index ? ` (raw ${fmtRaw(m, m.raw(cs.src, adj()))})` : ''}`);
        }
        tip.show(lines, x(age), py);
      })
      .on('pointerleave', () => { guide.attr('visibility', 'hidden'); tip.hide(); });
  });

  dash.draw('devCurveNote', (el) => {
    const d = SJ.loaded(el, 'devPct');
    if (!d) return;
    const y = chosenRow();
    const r = d.status === 'ok' && y ? d.data.find((p) => p.playerId === y.playerId) : null;
    if (!r) { el.textContent = ''; return; }
    const m = metricOf();
    const span = (field, src, text) => SJ.markSpan(src, field, `rowId=${encodeURIComponent(r.rowId)}`, text);
    const parts = [
      `This season, at ${r.age}: `, span(`${m.k}Idx`, 'devPct', SJ.fmt(`${m.k}Idx`, r[`${m.k}Idx`])),
      m.index ? ' on the index' : m.k === 'onxgf' ? '%' : ' points',
    ];
    if (y[`${m.k}IdxLo`] != null) {
      parts.push(' (90% range ', span(`${m.k}IdxLo`, 'devYoung', SJ.fmt(`${m.k}IdxLo`, y[`${m.k}IdxLo`])), ' to ',
        span(`${m.k}IdxHi`, 'devYoung', SJ.fmt(`${m.k}IdxHi`, y[`${m.k}IdxHi`])), ')');
    }
    parts.push(', the ', span(`${m.k}Pct`, 'devPct', ord(r[`${m.k}Pct`] ?? 0)), ' percentile of ', span(`${m.k}N`, 'devPct', String(r[`${m.k}N`])),
      ` ${y.group === 'D' ? 'defence' : 'forward'} seasons at ${r.age} since 2008-09`);
    if (r[`${m.k}PctLo`] !== r[`${m.k}Pct`] || r[`${m.k}PctHi`] !== r[`${m.k}Pct`]) parts.push(` (${ord(r[`${m.k}PctLo`])} to ${ord(r[`${m.k}PctHi`])} across the range)`);
    parts.push('.');
    el.replaceChildren(...parts);
  });

  // ----- Comparables table -----
  dash.draw('devCompRows', (tbody) => {
    const d = SJ.loaded(tbody, 'devComps');
    if (!d) return;
    const y = chosenRow();
    const rows = d.status === 'ok' && y ? d.data.filter((c) => c.sharkId === y.playerId && c.kind === 'finished') : [];
    SJ.fillRows(tbody, rows, 'rowId', d.status === 'ok' ? 'No comparables.' : "Comparables didn't compute.", (td, f, r) => {
      if (f === 'gsIdx2327' && r[f] != null) SJ.shade(td, (r[f] - 100) / 100);
      if (f === 'xgf2327' && r[f] != null) SJ.shade(td, (r[f] - 50) / 8);
    });
  });
  dash.draw('devCompNote', (el) => {
    const d = SJ.loaded(el, 'devComps');
    if (!d) return;
    const y = chosenRow();
    if (d.status !== 'ok' || !y) { el.textContent = ''; return; }
    const dev = d.data.filter((c) => c.sharkId === y.playerId && c.kind === 'developing');
    const fin = d.data.find((c) => c.sharkId === y.playerId && c.kind === 'finished');
    const parts = [`Comparables for ${y.name}, matched on ages ${fin ? fin.ages : `${y.age}`}. `];
    if (y.careerT5 < THIN) parts.push(`With ${y.careerT5} NHL minutes at 5-on-5 so far, the matches rest mostly on games played: they are players who also had a few games by this age, and they say little yet. `);
    if (dev.length) {
      parts.push('Closest players still developing (no outcome yet): ');
      dev.forEach((c, i) => {
        parts.push(`${i ? ', ' : ''}${c.name} (${c.ageNow} in 2025–26, similarity `, SJ.markSpan('devComps', 'sim', `rowId=${encodeURIComponent(c.rowId)}`, String(c.sim)), ')');
      });
      parts.push('.');
    }
    el.replaceChildren(...parts);
  });

  // ----- Same-age percentile table -----
  const PCT_COLS = M.map((m) => `${m.k}Pct`);
  dash.draw('devPctRows', (tbody) => {
    const d = SJ.loaded(tbody, 'devPct');
    if (!d) return;
    const rows = d.status === 'ok' && Array.isArray(d.data) ? d.data : [];
    SJ.fillRows(tbody, rows, 'rowId', d.status === 'ok' ? 'No young Sharks this season.' : "Percentiles didn't compute.", (td, f, r) => {
      if (PCT_COLS.includes(f) && r[f] != null) SJ.shade(td, (r[f] - 50) / 45);
      if (f === 'name') {
        td.replaceChildren();
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sj-linkbtn';
        b.dataset.dev = r.playerId;
        b.textContent = r.name;
        td.append(b);
      }
    });
  });
  // The table's tooltip and name clicks: an empty element laid over the figure, so the table's own drawing writes only its rows.
  dash.draw('devPctTip', {
    mount: (host) => {
      const ac = new AbortController();
      const fig = host.closest('figure');
      if (!fig) return { ac };
      const tip = SJ.makeTip(host);
      const on = { signal: ac.signal };
      fig.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-dev]');
        if (b) choose(b.dataset.dev, true);
      }, on);
      const show = (e) => {
        const td = e.target.closest('td');
        const tr = td?.closest('tr');
        const dd = dash.data('devPct');
        const yd = youngRows();
        if (!td || !tr || dd.status !== 'ok' || !yd) return tip.hide();
        const th = fig.querySelectorAll('thead th[data-field]')[td.cellIndex];
        const f = th?.dataset.field;
        if (!PCT_COLS.includes(f)) return tip.hide();
        const m = MK[f.slice(0, -3)];
        const r = dd.data.find((p) => p.rowId === tr.dataset.key);
        const y = yd.find((p) => p.rowId === tr.dataset.key);
        if (!r || !y) return tip.hide();
        const [px, py] = d3.pointer(e, host);
        tip.show([
          `${r.name} · ${m.label}`,
          `This season: ${adj() ? `${fmtDv(m, y[`${m.k}Idx`])} shrunk${y[`${m.k}IdxLo`] != null ? ` (90% range ${fmtDv(m, y[`${m.k}IdxLo`])} to ${fmtDv(m, y[`${m.k}IdxHi`])})` : ''}, observed ${fmtDv(m, y[`${m.k}IdxObs`])}` : fmtDv(m, y[`${m.k}Idx`])}${m.index ? `, raw ${fmtRaw(m, y[m.k])}` : ''}`,
          `${ord(r[f])} percentile${r[`${m.k}PctLo`] !== r[f] || r[`${m.k}PctHi`] !== r[f] ? ` (${ord(r[`${m.k}PctLo`])} to ${ord(r[`${m.k}PctHi`])} across the range)` : ''} · rank ${r[`${m.k}Rank`]} of ${r[`${m.k}N`]} ${r.group === 'D' ? 'defence' : 'forward'} seasons at ${r.age}`,
          `Just above: ${r[`${m.k}Above`]}`,
          `Just below: ${r[`${m.k}Below`]}`,
        ], px, py);
      };
      fig.addEventListener('pointermove', show, on);
      fig.addEventListener('pointerdown', show, on);
      fig.addEventListener('pointerleave', () => tip.hide(), on);
      return { ac };
    },
    update: () => {},
    unmount: (host, made) => { if (made && made.ac) made.ac.abort(); },
  });

  // ----- Young-core cards -----
  dash.draw('devCards', (el) => {
    const d = SJ.loaded(el, 'devPct');
    if (!d) return;
    const yd = youngRows();
    const comps = dash.data('devComps');
    if (d.status !== 'ok' || !yd) return SJ.message(el, d.status === 'ok' ? 'Loading…' : "Percentiles didn't compute.");
    if (!d.data.length) return SJ.message(el, 'No young Sharks this season.');
    el.replaceChildren(...d.data.map((r) => {
      const y = yd.find((p) => p.rowId === r.rowId);
      const card = document.createElement('article');
      card.className = 'sj-dev-card';
      const head = document.createElement('div');
      head.className = 'sj-dev-card-head';
      const name = document.createElement('button');
      name.type = 'button';
      name.className = 'sj-linkbtn sj-dev-card-name';
      name.dataset.dev = r.playerId;
      name.append(SJ.markSpan('devPct', 'name', `rowId=${encodeURIComponent(r.rowId)}`, r.name));
      const meta = document.createElement('p');
      meta.className = 'sj-dev-card-meta';
      meta.append(`${r.pos} · age `, SJ.markSpan('devPct', 'age', `rowId=${encodeURIComponent(r.rowId)}`, String(r.age)), y && y.draft ? ` · ${y.draft}` : '');
      const meta2 = document.createElement('p');
      meta2.className = 'sj-dev-card-meta';
      meta2.append(SJ.markSpan('devPct', 'gp', `rowId=${encodeURIComponent(r.rowId)}`, String(r.gp)), ' games this season, ',
        y ? SJ.markSpan('devYoung', 'careerGp', `rowId=${encodeURIComponent(r.rowId)}`, String(y.careerGp)) : '—', ' in the NHL');
      head.append(name, meta, meta2);
      const list = document.createElement('ul');
      list.className = 'sj-dev-card-list';
      const ranked = M.filter((m) => r[`${m.k}Pct`] != null).sort((a, b) => Math.abs(r[`${b.k}Pct`] - 50) - Math.abs(r[`${a.k}Pct`] - 50)).slice(0, 3);
      for (const m of ranked) {
        const li = document.createElement('li');
        const p = r[`${m.k}Pct`];
        li.className = p >= 50 ? 'sj-dev-up' : 'sj-dev-down';
        const lo = r[`${m.k}PctLo`];
        const hi = r[`${m.k}PctHi`];
        li.append(`${p >= 50 ? '▲' : '▼'} ${m.short}: `, SJ.markSpan('devPct', `${m.k}Pct`, `rowId=${encodeURIComponent(r.rowId)}`, ord(p)),
          lo !== p || hi !== p ? ` percentile (range ${ord(lo)}–${ord(hi)})` : ' percentile');
        list.append(li);
      }
      const top = comps.status === 'ok' ? comps.data.find((c) => c.sharkId === r.playerId && c.kind === 'finished' && c.rank === 1) : null;
      const comp = document.createElement('p');
      comp.className = 'sj-dev-card-comp';
      if (y && y.careerT5 < THIN) {
        comp.append('Comparables: too few NHL minutes so far (', SJ.markSpan('devYoung', 'careerT5', `rowId=${encodeURIComponent(r.rowId)}`, String(y.careerT5)),
          ' at 5-on-5) for them to say much.');
      } else if (top) {
        comp.append('Closest comparable: ', SJ.markSpan('devComps', 'name', `rowId=${encodeURIComponent(top.rowId)}`, top.name), ' (similarity ',
          SJ.markSpan('devComps', 'sim', `rowId=${encodeURIComponent(top.rowId)}`, String(top.sim)), `; became: ${top.role ?? '—'})`);
      } else comp.textContent = comps.status === 'loading' ? 'Comparables loading…' : 'No comparable.';
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'sj-btn sj-dev-card-go';
      go.dataset.dev = r.playerId;
      go.textContent = 'Age curves and comparables';
      card.append(head, list, comp, go);
      return card;
    }), credit());
    if (!el.dataset.clickReady) {
      el.dataset.clickReady = '1';
      el.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-dev]');
        if (b) choose(b.dataset.dev, true);
      });
    }
  });

  // ----- Player tab: a link to this skater's Development view -----
  // Who is young needs only this season's file (devNow, ~100 KB), not the history behind devYoung (~1.8 MB), so the
  // Player tab stays light. The same test as devYoung: with the Sharks this season, played, and 24 or under on Feb 1.
  dash.calc('devYoungAges', {
    title: 'Young Sharks this season: who, and their age',
    description: "The playerId and age (on February 1 of the season) of every skater who has played for the Sharks this season and is still with them (MoneyPuck's team for the season), aged 24 or under: the same skaters as devYoung, without the estimates.",
    inputs: ['devNow', 'games'],
    fn: (now, games) => {
      const cur = currentSeason(games);
      const out = [];
      for (const r of now) {
        if (String(r.season) !== cur || r.team !== 'SJS' || !r.birthDate || !(r.gp > 0)) continue;
        const age = ageOn(r.birthDate, cur);
        if (age <= YOUNG_MAX) out.push({ playerId: r.playerId, age });
      }
      return out;
    },
  });
  // Stored empty and never hidden (a drawing under [hidden] never runs); CSS hides it while it is empty.
  dash.draw('pdDevLink', (el) => {
    const d = dash.data('devYoungAges');
    if (d.status === 'loading' || SJ.playerPending()) return; // keep what is shown while either reloads
    const id = SJ.selectedPlayerId();
    const y = d.status === 'ok' && Array.isArray(d.data) ? d.data.find((r) => r.playerId === id) : null;
    if (!y) { if (el.childNodes.length) el.replaceChildren(); return; }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sj-linkbtn';
    b.textContent = `Development: how this skater compares with every NHL skater at ${y.age} since 2008-09 →`;
    b.addEventListener('click', () => window.sjDev.open(y.playerId));
    el.replaceChildren(b);
  });

  window.sjSegDraws = Object.assign(window.sjSegDraws || {}, { devcomps: ['devCurve'] });
