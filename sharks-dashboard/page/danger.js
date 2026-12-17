  // ===== Lines tab: chance quality by line and pairing =====
  // MoneyPuck's danger tiers for each unit's 5-on-5 unblocked attempts, for and against: high (20%+ chance of a goal),
  // medium (8-20%) and low (under 8%, the rest of the unblocked attempts). One unit in detail (per 60 against the NHL
  // average), and every unit of its kind side by side (its share of the chances at one level, with a 90% range).
  const SJ = window.sj;
  const S = window.sjSeason;
  const { DASH, makeTip, message, markSpan } = SJ;
  const TIERS = [
    ['hi', 'High danger', '20%+ chance of a goal', 2],
    ['md', 'Medium danger', '8–20% chance of a goal', 1],
    ['lo', 'Low danger', 'under 8% chance of a goal', 1],
  ];
  const TIER_WORD = { hi: 'high-danger', md: 'medium-danger', lo: 'low-danger' };
  // Fewer chances than this at a level (for and against together) and the share is mostly noise.
  const FEW = 10;
  Object.assign(SJ.KIND, {
    hiFor: 'int', hiAgainst: 'int', mdFor: 'int', mdAgainst: 'int', loFor: 'int', loAgainst: 'int',
    hiShare: 'int', mdShare: 'int', loShare: 'int',
    tierName: 'text', dzFor: 'int', dzAgainst: 'int', dzShare: 'int', dzFor60: 'dec2', dzAgainst60: 'dec2', dzNhl60: 'dec2',
  });
  const seasonOf = (gamesNow) => String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
  const round = (x, dp) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);
  // Wilson score interval for a share of f out of f + a, 90% (z = 1.645), in percent.
  const wilson = (f, a) => {
    const n = f + a;
    if (!(n > 0)) return [null, null];
    const z2 = 1.645 * 1.645;
    const p = f / n;
    const mid = (p + z2 / (2 * n)) / (1 + z2 / n);
    const half = (1.645 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
    return [100 * Math.max(0, mid - half), 100 * Math.min(1, mid + half)];
  };

  S.calc('unitDanger', {
    title: 'Line and pairing chances by danger',
    description: "Each Sharks forward line and defence pairing at 5-on-5 (MoneyPuck, 10+ minutes together): its unblocked shot attempts for and against at each of MoneyPuck's danger levels (high: 20%+ chance of a goal; medium: 8-20%; low: under 8%, the unblocked attempts left over), as counts, per 60 minutes together, and as the unit's share of the chances at that level (whole percents) with a 90% Wilson score range from the counts. Counts are as recorded; MoneyPuck publishes no adjusted danger counts, so the Adjusted/Raw switch doesn't change them.",
    inputs: ['lines', 'linesArchive', 'games'],
    fn: (linesNow, linesPast, gamesNow) => {
      const season = seasonOf(gamesNow);
      return linesNow.concat(linesPast).filter((l) => l.season === season && l.icetime > 0).map((l) => {
        const min = l.icetime / 60;
        const name = l.name.replace(/ (line|pairing)$/, '');
        const counts = {
          hi: [l.highDangerShotsFor, l.highDangerShotsAgainst],
          md: [l.mediumDangerShotsFor, l.mediumDangerShotsAgainst],
          lo: [l.unblockedShotAttemptsFor - l.mediumDangerShotsFor - l.highDangerShotsFor, l.unblockedShotAttemptsAgainst - l.mediumDangerShotsAgainst - l.highDangerShotsAgainst],
        };
        const row = {
          lineId: l.lineId,
          unit: l.unit,
          name,
          last: name,
          // MoneyPuck's line id is the members' 7-digit player ids run together.
          memberIds: (l.lineId.length % 7 === 0 ? l.lineId.match(/.{7}/g) : []).join(','),
          toi: Math.round(min),
          minutes: round(min, 2),
        };
        for (const [k, [f, a]] of Object.entries(counts)) {
          const [lo, hi] = wilson(f, a);
          Object.assign(row, {
            [`${k}For`]: f,
            [`${k}Against`]: a,
            // Whole percents: the counts are too small for tenths to mean anything.
            [`${k}Share`]: f + a > 0 ? round((100 * f) / (f + a), 0) : null,
            [`${k}Lo`]: round(lo, 0),
            [`${k}Hi`]: round(hi, 0),
            [`${k}For60`]: round((f / min) * 60, 2),
            [`${k}Against60`]: round((a / min) * 60, 2),
          });
        }
        return row;
      });
    },
  });

  S.calc('dangerNhl', {
    title: 'NHL 5-on-5 chances per 60 by danger',
    description: "The NHL average at 5-on-5 for the season shown: every team's unblocked shot attempts at each of MoneyPuck's danger levels (high, medium, low), over every team's 5-on-5 minutes, per 60. It is the same for chances for and against.",
    inputs: ['league', 'leagueArchive', 'games'],
    fn: (leagueNow, leaguePast, gamesNow) => {
      const season = seasonOf(gamesNow);
      const teams = leagueNow.concat(leaguePast).filter((t) => t.season === season && t.situation === '5on5');
      const sum = (f) => teams.reduce((s, t) => s + (t[f] || 0), 0);
      const sec = sum('iceTime');
      if (!(sec > 0)) return [];
      const hi = sum('highDangerShotsFor');
      const md = sum('mediumDangerShotsFor');
      const lo = sum('unblockedShotAttemptsFor') - md - hi;
      return [['hi', hi], ['md', md], ['lo', lo]].map(([tier, n]) => ({ rowId: tier, tier, per60: round((n / sec) * 3600, 2), teams: teams.length }));
    },
  });

  // ----- Which unit is shown -----
  let picked = null; // lineId, kept across redraws; falls back to the most-used unit shown.
  const unitRows = () => {
    const d = S.data('unitDanger');
    return d.status === 'ok' && Array.isArray(d.data) ? d.data : null;
  };
  const shownOf = (rows, unit) => rows.filter(SJ.unitFilter(unit)).sort((a, b) => b.toi - a.toi);
  const current = () => {
    const rows = unitRows();
    if (!rows) return null;
    const p = rows.find((u) => u.lineId === picked);
    if (p && SJ.unitFilter(p.unit)(p)) return p;
    return shownOf(rows, 'line')[0] ?? shownOf(rows, 'pairing')[0] ?? null;
  };
  const nhlOf = () => {
    const d = S.data('dangerNhl');
    return d.status === 'ok' && Array.isArray(d.data) ? Object.fromEntries(d.data.map((r) => [r.tier, r.per60])) : {};
  };
  const kindWord = (unit, plural) => (unit === 'pairing' ? (plural ? 'pairings' : 'pairing') : (plural ? 'lines' : 'line'));
  const emptyText = (unit) => {
    const picks = SJ.pickedFor(unit === 'pairing' ? 'D' : 'F');
    const min = SJ.unitMinMinutes();
    return picks.length
      ? `No ${kindWord(unit, true)} with ${SJ.pickedNames(picks)} together at ${min}+ minutes. Lower the slider or pick fewer players.`
      : `No ${kindWord(unit, true)} with ${min}+ minutes together. Lower the slider to see more.`;
  };
  const where = (u) => `lineId=${encodeURIComponent(u.lineId)}`;
  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const pct = (v) => (v == null ? DASH : `${Math.round(v)}%`);
  const DRAWS = ['dangerPick', 'dangerTitle', 'dangerMinutes', 'dangerDetail', 'dangerDetailRows', 'dangerListTitle', 'dangerListWord', 'dangerScale', 'dangerList', 'dangerListRows'];
  // The game-by-game chart (linegames.js) shows the same unit and adds its drawings to window.sjDangerDraws.
  const redraw = () => DRAWS.concat(window.sjDangerDraws || []).forEach((n) => S.draw(n));
  window.sjDangerUnit = () => current();
  const choose = (id) => {
    picked = id;
    redraw();
  };

  S.draw('dangerPick', (sel) => {
    const rows = unitRows();
    if (!rows) {
      sel.replaceChildren(new Option(S.data('unitDanger').status === 'loading' ? 'Loading…' : "Data didn't load", ''));
      return;
    }
    const groups = [['line', 'Forward lines'], ['pairing', 'Defence pairings']].map(([unit, label]) => {
      const og = document.createElement('optgroup');
      og.label = label;
      const list = shownOf(rows, unit);
      if (list.length) og.append(...list.map((u) => new Option(`${SJ.unitName(u)} · ${u.toi} min`, u.lineId)));
      else {
        const none = new Option(`None at ${SJ.unitMinMinutes()}+ minutes`, '');
        none.disabled = true;
        og.append(none);
      }
      return og;
    });
    sel.replaceChildren(...groups);
    sel.value = current()?.lineId ?? '';
    sel.onchange = () => { if (sel.value) choose(sel.value); };
  });

  S.draw('dangerTitle', (el) => {
    const rows = unitRows();
    const u = current();
    el.textContent = u ? SJ.unitName(u) : rows ? 'No line or pairing to show' : '—';
  });
  S.draw('dangerMinutes', (el) => {
    const u = current();
    el.textContent = u ? `· ${u.toi} minutes together` : '';
  });

  // ----- One unit: per 60 at each level against the NHL average -----
  S.draw('dangerDetail', (el) => {
    const d = SJ.loaded(el, 'unitDanger');
    if (!d) return;
    const rows = unitRows();
    if (!rows) return message(el, "The lines and pairings didn't load.");
    const u = current();
    if (!u) return message(el, emptyText('line'));
    const nhl = nhlOf();
    const peers = shownOf(rows, u.unit);
    const panels = TIERS.map(([k, name, def, dp]) => {
      const f = u[`${k}For`];
      const a = u[`${k}Against`];
      const n = f + a;
      const avg = nhl[k];
      // One scale per level for every unit of this kind, so switching units keeps the bars comparable;
      // it reaches at least twice the NHL average so the dashed line sits in the left half.
      const top = 1.05 * Math.max(avg ? 2 * avg : 0, ...peers.map((p) => Math.max(p[`${k}For60`] || 0, p[`${k}Against60`] || 0))) || 1;
      const x = (v) => Math.max(0, Math.min(100, (v / top) * 100));
      const few = n < FEW;
      const panel = node('div', `sj-dz-tier${few ? ' sj-dz-few' : ''}`);
      panel.setAttribute('role', 'group');
      panel.setAttribute('aria-label', `${name}: ${f} for, ${a} against${n ? `, ${Math.round(u[`${k}Share`])}% share` : ''}`);
      const head = node('div', 'sj-dz-head');
      const title = node('div', 'sj-dz-name');
      title.append(node('strong', null, name), node('span', null, def));
      const share = node('div', 'sj-dz-share');
      const big = node('b');
      big.append(n ? markSpan('unitDanger', `${k}Share`, where(u), pct(u[`${k}Share`])) : DASH);
      const counts = node('span');
      counts.append(markSpan('unitDanger', `${k}For`, where(u), String(f)), ' for, ', markSpan('unitDanger', `${k}Against`, where(u), String(a)), ' against');
      share.append(big, ' share · ', counts);
      head.append(title, share);
      const bars = node('div', 'sj-dz-bars');
      const barRow = (side, label, cls) => {
        const v = u[`${k}${side}60`];
        const track = node('span', 'sj-dz-track');
        const bar = node('i', `sj-dz-bar ${cls}`);
        bar.style.width = `${x(v ?? 0)}%`;
        track.append(bar);
        if (avg) {
          const ref = node('i', 'sj-dz-ref');
          ref.style.left = `${x(avg)}%`;
          track.append(ref);
        }
        const val = node('span', 'sj-dz-val');
        val.append(markSpan('unitDanger', `${k}${side}60`, where(u), v == null ? DASH : v.toFixed(dp)));
        const row = [node('span', 'sj-dz-lab', label), track, val];
        const tipLines = () => [
          `${name}, ${side === 'For' ? 'for' : 'against'}`,
          `${v == null ? DASH : v.toFixed(2)} per 60 minutes`,
          `${side === 'For' ? f : a} in ${u.toi} minutes together`,
          avg ? `NHL average ${avg.toFixed(2)} per 60` : '',
        ].filter(Boolean);
        row.forEach((c) => { c.dataset.tip = '1'; c._tip = tipLines; });
        return row;
      };
      bars.append(...barRow('For', 'For', 'sj-dz-for'), ...barRow('Against', 'Against', 'sj-dz-against'));
      if (avg) {
        const axis = node('span', 'sj-dz-axis');
        const zero = node('span', null, '0');
        zero.style.left = '0%';
        const mark = node('span', 'sj-dz-axis-avg');
        mark.style.left = `${x(avg)}%`;
        mark.append('NHL ', markSpan('dangerNhl', 'per60', `rowId=${k}`, avg.toFixed(dp)));
        axis.append(zero, mark);
        bars.append(node('span'), axis, node('span'));
      }
      panel.append(head, bars);
      if (few) panel.append(node('p', 'sj-dz-note', n ? `Only ${n} chance${n === 1 ? '' : 's'} at this level, for and against together: too few to read much into.` : 'No chances at this level yet.'));
      return panel;
    });
    el.replaceChildren(...panels);
    const tip = makeTip(el);
    el.onpointermove = el.onpointerdown = (ev) => {
      const t = ev.target.closest('[data-tip]');
      if (!t || !t._tip) { tip.hide(); return; }
      const [px, py] = d3.pointer(ev, el);
      tip.show(t._tip(), px, py);
    };
    el.onpointerleave = () => tip.hide();
  });

  S.draw('dangerDetailRows', (tbody) => {
    const d = SJ.loaded(tbody, 'unitDanger');
    if (!d) return;
    const u = current();
    const nhl = nhlOf();
    const rows = u ? TIERS.map(([k, name]) => ({
      rowId: k,
      tierName: name,
      dzFor: u[`${k}For`],
      dzAgainst: u[`${k}Against`],
      dzShare: u[`${k}Share`],
      dzRange: u[`${k}Lo`] == null ? null : `${Math.round(u[`${k}Lo`])}–${Math.round(u[`${k}Hi`])}`,
      dzFor60: u[`${k}For60`],
      dzAgainst60: u[`${k}Against60`],
      dzNhl60: nhl[k] ?? null,
    })) : [];
    SJ.fillRows(tbody, rows, 'rowId', unitRows() ? emptyText('line') : "The lines and pairings didn't load.");
  });

  // ----- Every unit of the same kind: share of the chances at one level -----
  const tierNow = () => SJ.pressed('dangertier', 'hi');
  S.draw('dangerListTitle', (el) => {
    const u = current();
    const kind = u?.unit === 'pairing' ? 'Defence pairings' : 'Forward lines';
    el.textContent = `${kind}: share of ${TIER_WORD[tierNow()]} chances`;
  });
  S.draw('dangerListWord', (el) => {
    el.textContent = current()?.unit === 'pairing' ? 'Pairing' : 'Line';
  });
  S.draw('dangerScale', (el) => {
    if (!unitRows()) { el.replaceChildren(); return; }
    el.replaceChildren(...[0, 50, 100].map((v) => {
      const t = node('span', 'sj-u-tick', `${v}%`);
      t.style.left = `${v}%`;
      return t;
    }));
  });

  S.draw('dangerList', (el) => {
    const d = SJ.loaded(el, 'unitDanger');
    if (!d) return;
    const rows = unitRows();
    if (!rows) return message(el, "The lines and pairings didn't load.");
    const u = current();
    if (!u) return message(el, emptyText('line'));
    const k = tierNow();
    const list = shownOf(rows, u.unit);
    const word = TIER_WORD[k];
    const items = list.map((r) => {
      const f = r[`${k}For`];
      const a = r[`${k}Against`];
      const n = f + a;
      const s = r[`${k}Share`];
      const row = node('button', `sj-dz-row${n < FEW ? ' sj-thin' : ''}`);
      row.type = 'button';
      row.setAttribute('aria-pressed', String(r.lineId === u.lineId));
      row.setAttribute('aria-label', `${SJ.unitName(r)}: ${n ? `${Math.round(s)}% of ${word} chances, ${f} for and ${a} against` : `no ${word} chances`}, ${r.toi} minutes`);
      const track = node('span', 'sj-u-track');
      if (r[`${k}Lo`] != null) {
        const wh = node('span', 'sj-u-whisker');
        wh.style.left = `${r[`${k}Lo`]}%`;
        wh.style.width = `${r[`${k}Hi`] - r[`${k}Lo`]}%`;
        track.append(wh);
      }
      if (s != null) {
        const dot = node('span', 'sj-u-xg');
        dot.style.left = `${s}%`;
        dot.style.background = 'var(--sj-shark)';
        track.append(dot);
      }
      const share = node('span', 'sj-u-num sj-u-strong');
      share.append(n ? markSpan('unitDanger', `${k}Share`, where(r), pct(s)) : DASH);
      const fa = node('span', 'sj-u-num sj-dz-fa');
      fa.append(markSpan('unitDanger', `${k}For`, where(r), String(f)), '–', markSpan('unitDanger', `${k}Against`, where(r), String(a)));
      const min = node('span', 'sj-u-num sj-dz-min');
      min.append(markSpan('unitDanger', 'toi', where(r), String(r.toi)));
      row.append(node('span', 'sj-u-name', SJ.unitName(r)), min, track, share, fa);
      row.addEventListener('click', () => choose(r.lineId));
      return row;
    });
    el.replaceChildren(...items);
    const nhl = nhlOf();
    const tip = makeTip(el);
    items.forEach((row, i) => {
      const r = list[i];
      const f = r[`${k}For`];
      const a = r[`${k}Against`];
      const show = (ev) => {
        const [px, py] = d3.pointer(ev, el);
        tip.show([
          SJ.unitName(r),
          f + a ? `${pct(r[`${k}Share`])} of ${word} chances (90% range ${pct(r[`${k}Lo`])} to ${pct(r[`${k}Hi`])})` : `No ${word} chances yet`,
          `${f} for, ${a} against in ${r.toi} minutes together`,
          `Per 60: ${r[`${k}For60`].toFixed(2)} for, ${r[`${k}Against60`].toFixed(2)} against${nhl[k] ? ` (NHL average ${nhl[k].toFixed(2)})` : ''}`,
          f + a < FEW ? 'Few chances: read with care' : '',
          r.lineId === current()?.lineId ? 'Shown on the left' : 'Select to see it in detail',
        ].filter(Boolean), px, py);
      };
      row.addEventListener('pointermove', show);
      row.addEventListener('pointerleave', () => tip.hide());
    });
  });

  S.draw('dangerListRows', (tbody) => {
    const d = SJ.loaded(tbody, 'unitDanger');
    if (!d) return;
    const rows = unitRows();
    const u = current();
    const list = rows && u ? shownOf(rows, u.unit) : [];
    SJ.fillRows(tbody, SJ.sortRows(tbody, list, 'toi'), 'lineId', rows ? emptyText(u?.unit ?? 'line') : "The lines and pairings didn't load.", (td, f, r) => {
      if (f === 'name') td.textContent = SJ.unitName(r);
      const m = /^(hi|md|lo)Share$/.exec(f);
      if (m && r[f] != null && r[`${m[1]}For`] + r[`${m[1]}Against`] >= FEW) SJ.shade(td, (r[f] - 50) / 20);
    }, (tr, r) => { if (u && r.lineId === u.lineId) tr.classList.add('sj-dz-cur'); });
  });

  window.sjLineDraws = DRAWS;
  window.sjSegDraws = Object.assign(window.sjSegDraws || {}, { dangertier: ['dangerListTitle', 'dangerList'] });
