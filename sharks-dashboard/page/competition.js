  // ===== Quality of competition: who each line, pairing and skater faced at 5-on-5 =====
  // From both teams' NHL shift charts (the competition files). Every opponent's forwards are ranked by 5-on-5 minutes
  // a game on their team: the top three make its top line, the next three its middle line, the rest its depth. A
  // stretch of play counts as against a top line when two or more of the opposing forwards on the ice are top-line
  // forwards, against depth when two or more are depth forwards, and against a middle line otherwise.
  const SJ = window.sj;
  const S = window.sjSeason;
  const { DASH, makeTip, message, markSpan } = SJ;
  // [field suffix, word, name in a list, who they are]
  const TIERS = [
    ['Top', 'top', 'Top lines', "each opponent's three most-used forwards"],
    ['Mid', 'middle', 'Middle lines', 'the next three'],
    ['Depth', 'depth', 'Depth lines', 'the rest'],
  ];
  // Fewer minutes than this against one kind of line and the xGF% there is mostly noise: it is faded.
  const THIN = 20;
  // Skaters are listed and ranked from this many 5-on-5 minutes.
  const SKATER_MIN = 100;
  Object.assign(SJ.KIND, {
    qcMin: 'int', qcOppF: 'dec2', qcPos: 'text', qcTopVsTeam: 'dec1',
    qcTopPct: 'int', qcMidPct: 'int', qcDepthPct: 'int',
    qcXgfPct: 'int', qcXgfTopPct: 'int', qcXgfMidPct: 'int', qcXgfDepthPct: 'int',
    qcTopMin: 'int', qcMidMin: 'int', qcDepthMin: 'int',
  });
  const seasonOf = (gamesNow) => String(dash.params().season || '') || (gamesNow[0] ? gamesNow[0].season : '');
  const round = (x, dp) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);
  const pctOf = (f, a) => (f + a > 0 ? (100 * f) / (f + a) : null);

  S.calc('unitComp', {
    title: 'Quality of competition',
    description: "Each Sharks forward line, defence pairing and skater, and the team, at 5-on-5 from both teams' NHL shift charts: minutes against opponents' top, middle and depth lines (and the share of the unit's minutes against each), the opposing forwards' average 5-on-5 minutes a game, and on-ice xGF% overall and against each kind of line, with the expected goals and goals behind it. An opponent's top line is its three forwards with the most 5-on-5 minutes a game, the middle line the next three, depth the rest; a stretch of play is against a top line when two or more of the opposing forwards are top-line forwards, depth when two or more are depth, middle otherwise. Expected goals follow the Adjusted/Raw switch; Adjusted here means flurry-discounted. toi is MoneyPuck's minutes together for lines and pairings (so the minimum-minutes slider picks the same units as the lists above) and the shift-chart minutes for skaters.",
    inputs: ['competition', 'competitionArchive', 'lines', 'linesArchive', 'games'],
    fn: (compNow, compPast, linesNow, linesPast, gamesNow) => {
      const season = seasonOf(gamesNow);
      const adj = dash.params().xg === 'adj';
      const F = adj ? 'xgF' : 'xgRawF';
      const A = adj ? 'xgA' : 'xgRawA';
      // Shares to one decimal for the table, and whole percents for the lists, each rounded once from the exact value.
      const one = (x) => round(x, 1);
      const pct = (x) => (x == null ? null : Math.round(x));
      const comp = compNow.concat(compPast).filter((r) => r.season === season && r.minutes > 0);
      const team = comp.find((r) => r.kind === 'team');
      const teamTop = team ? (100 * team.minTop) / team.minutes : null;
      const mp = new Map(linesNow.concat(linesPast).filter((l) => l.season === season).map((l) => [l.lineId, l.icetime / 60]));
      return comp.map((r) => {
        const unit = r.kind === 'line' || r.kind === 'pairing';
        const name = unit ? r.name.replace(/ (line|pairing)$/, '') : r.name;
        const tot = (k) => TIERS.reduce((s, [c]) => s + (r[k + c] || 0), 0);
        const row = {
          rowId: `${r.kind}:${r.id}`,
          kind: r.kind,
          unit: r.kind,
          id: r.id,
          name,
          last: r.kind === 'skater' ? name.split(' ').slice(1).join(' ') || name : name,
          qcPos: r.position == null ? null : r.position === 'D' ? 'D' : 'F',
          // MoneyPuck's line id is the members' 7-digit player ids run together.
          memberIds: unit ? (r.id.length % 7 === 0 ? r.id.match(/.{7}/g) : []).join(',') : r.kind === 'skater' ? r.id : '',
          toi: Math.round(unit && mp.has(r.id) ? mp.get(r.id) : r.minutes),
          qcMin: r.minutes,  // as in the file (two decimals), so each display rounds it once
          qcOppF: r.oppFToi,
          qcXgf: one(pctOf(tot(F), tot(A))),
          qcXgfPct: pct(pctOf(tot(F), tot(A))),
          qcTopVsTeam: teamTop == null ? null : one((100 * r.minTop) / r.minutes - teamTop),
          qcXgFor: round(tot(F), 2),
          qcXgAg: round(tot(A), 2),
          qcGFor: tot('gF'),
          qcGAg: tot('gA'),
        };
        for (const [c] of TIERS) {
          Object.assign(row, {
            [`qc${c}`]: one((100 * r[`min${c}`]) / r.minutes),
            [`qc${c}Pct`]: pct((100 * r[`min${c}`]) / r.minutes),
            [`qc${c}Min`]: r[`min${c}`],
            [`qcXgf${c}`]: one(pctOf(r[F + c], r[A + c])),
            [`qcXgf${c}Pct`]: pct(pctOf(r[F + c], r[A + c])),
            [`qcXgFor${c}`]: round(r[F + c], 2),
            [`qcXgAg${c}`]: round(r[A + c], 2),
            [`qcGFor${c}`]: r[`gF${c}`],
            [`qcGAg${c}`]: r[`gA${c}`],
          });
        }
        return row;
      });
    },
  });

  // ----- Shared pieces -----
  const compRows = () => {
    const d = S.data('unitComp');
    return d.status === 'ok' && Array.isArray(d.data) ? d.data : null;
  };
  const teamRow = (rows) => (rows || []).find((r) => r.kind === 'team') ?? null;
  const where = (r) => `rowId=${encodeURIComponent(r.rowId)}`;
  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const whole = (v) => (v == null ? DASH : String(v));
  const xgWord = () => (dash.params().xg === 'adj' ? 'expected goals (flurry-adjusted)' : 'expected goals');
  // A 100% bar of the unit's minutes against top, middle and depth lines.
  const tierBar = (r) => {
    const bar = node('span', 'sj-qc-bar');
    for (const [c] of TIERS) {
      const seg = node('i', `sj-qc-seg sj-qc-${c.toLowerCase()}`);
      seg.style.flexGrow = String(Math.max(0, r[`qc${c}Min`] || 0));
      bar.append(seg);
    }
    return bar;
  };
  const tipLines = (r, team) => [
    r.kind === 'team' ? 'Sharks team' : r.kind === 'skater' ? r.name : SJ.unitName(r),
    `${Math.round(r.qcMin)} minutes at 5-on-5${r.kind === 'line' || r.kind === 'pairing' ? ' together' : ''}`,
    ...TIERS.map(([c, word]) => {
      const m = r[`qc${c}Min`];
      const x = r[`qcXgf${c}`];
      return `vs ${word}: ${Math.round(m)} min (${whole(r[`qc${c}Pct`])}%) · xGF% ${x == null ? DASH : x.toFixed(1)}${m < THIN ? ' (few minutes)' : ''}`;
    }),
    r.qcOppF == null ? '' : `Opposing forwards average ${r.qcOppF.toFixed(1)} min a game at 5-on-5`,
    team && r.kind !== 'team' ? `Sharks overall: ${whole(team.qcTopPct)}% of 5-on-5 time vs top lines` : '',
  ].filter(Boolean);
  const wireTips = (el, items, linesOf) => {
    const tip = makeTip(el);
    items.forEach((item, i) => {
      const show = (ev) => {
        const [px, py] = d3.pointer(ev, el);
        tip.show(linesOf(i), px, py);
      };
      item.addEventListener('pointermove', show);
      item.addEventListener('pointerdown', show);
      item.addEventListener('pointerleave', () => tip.hide());
    });
  };
  // An xGF% cell: shaded teal above 50% and red below, faded when there are few minutes behind it.
  const xgCell = (r, c, label) => {
    const f = c ? `qcXgf${c}` : 'qcXgf';
    const m = c ? r[`qc${c}Min`] : r.qcMin;
    const v = r[f];
    const w = r[`${f}Pct`];
    const cell = node('span', `sj-qc-x${m < THIN ? ' sj-qc-few' : ''}`);
    if (label) cell.append(node('small', 'sj-qc-xlab', label));
    cell.append(v == null ? DASH : markSpan('unitComp', `${f}Pct`, where(r), whole(w)));
    if (v != null && m >= THIN) SJ.shade(cell, (v - 50) / 10);
    return cell;
  };

  // ----- Lines tab: every line, pairing or skater -----
  const unitNow = () => SJ.pressed('compunit', 'line');
  const sortNow = () => SJ.pressed('compsort', 'toi');
  const kindWord = (unit, plural) => ({ line: ['line', 'lines'], pairing: ['pairing', 'pairings'], skater: ['skater', 'skaters'] }[unit] ?? ['line', 'lines'])[plural ? 1 : 0];
  const shownOf = (rows, unit) => {
    const keep = unit === 'skater' ? (r) => r.kind === 'skater' && r.qcMin >= SKATER_MIN : SJ.unitFilter(unit);
    const list = rows.filter(keep);
    return sortNow() === 'top'
      ? list.sort((a, b) => (b.qcTop ?? -1) - (a.qcTop ?? -1) || b.toi - a.toi)
      : list.sort((a, b) => b.toi - a.toi);
  };
  const emptyText = (unit) => {
    if (unit === 'skater') return `No skater has ${SKATER_MIN}+ minutes at 5-on-5 in the shift charts yet.`;
    const picks = SJ.pickedFor(unit === 'pairing' ? 'D' : 'F');
    const min = SJ.unitMinMinutes();
    return picks.length
      ? `No ${kindWord(unit, true)} with ${SJ.pickedNames(picks)} together at ${min}+ minutes. Lower the slider or pick fewer players.`
      : `No ${kindWord(unit, true)} with ${min}+ minutes together. Lower the slider to see more.`;
  };
  const LINE_DRAWS = ['compWord', 'compTeam', 'compList', 'compRows'];

  S.draw('compWord', (el) => {
    el.textContent = { line: 'Line', pairing: 'Pairing', skater: 'Skater' }[unitNow()] ?? 'Line';
  });
  S.draw('compTeam', (el) => {
    const t = teamRow(compRows());
    el.replaceChildren(t ? markSpan('unitComp', 'qcTopPct', where(t), `${whole(t.qcTopPct)}%`) : DASH);
  });

  S.draw('compList', (el) => {
    const d = SJ.loaded(el, 'unitComp');
    if (!d) return;
    const rows = compRows();
    if (!rows) return message(el, "The shift-chart data didn't load.");
    const unit = unitNow();
    const list = shownOf(rows, unit);
    if (!list.length) return message(el, emptyText(unit));
    const team = teamRow(rows);
    const known = new Set((SJ.seasonRows() || []).map((p) => p.playerId));
    const items = list.map((r) => {
      const row = node('div', 'sj-qc-row');
      row.setAttribute('role', 'listitem');
      row.setAttribute('aria-label', `${r.kind === 'skater' ? r.name : SJ.unitName(r)}: ${Math.round(r.qcMin)} minutes; ${TIERS.map(([c, word]) => `${whole(r[`qc${c}Pct`])}% against ${word} lines, xGF% ${whole(r[`qcXgf${c}Pct`])}`).join('; ')}`);
      const name = node('span', 'sj-u-name');
      if (r.kind === 'skater' && known.has(r.id)) {
        const b = node('button', 'sj-linkbtn', r.name);
        b.type = 'button';
        b.addEventListener('click', () => SJ.choosePlayer(r.id));
        name.append(b);
      } else name.append(r.kind === 'skater' ? r.name : SJ.unitName(r));
      if (r.kind === 'skater' && r.qcPos) name.append(node('span', 'sj-qc-pos', ` ${r.qcPos}`));
      const min = node('span', 'sj-u-num sj-dz-min');
      min.append(markSpan('unitComp', 'qcMin', where(r), String(Math.round(r.qcMin))));
      const track = node('span', 'sj-qc-track');
      track.append(tierBar(r));
      if (team && team.qcTop != null) {
        const ref = node('i', 'sj-qc-ref');
        ref.style.left = `${team.qcTop}%`;
        track.append(ref);
      }
      const top = node('span', 'sj-u-num sj-u-strong');
      top.append(markSpan('unitComp', 'qcTopPct', where(r), `${whole(r.qcTopPct)}%`));
      const xg = node('span', 'sj-qc-xs');
      xg.append(xgCell(r, '', 'xGF% all'), ...TIERS.map(([c, word]) => xgCell(r, c, `vs ${word}`)));
      row.append(name, min, track, top, xg);
      return row;
    });
    el.replaceChildren(...items);
    wireTips(el, items, (i) => tipLines(list[i], team));
  });

  S.draw('compRows', (tbody) => {
    const d = SJ.loaded(tbody, 'unitComp');
    if (!d) return;
    const rows = compRows();
    const unit = unitNow();
    const list = rows ? shownOf(rows, unit) : [];
    const team = teamRow(rows);
    // The team's row stays last, whatever the sort, as the reference.
    const sorted = SJ.sortRows(tbody, list, 'toi').concat(team && list.length ? [{ ...team, name: 'Sharks overall' }] : []);
    SJ.fillRows(tbody, sorted, 'rowId', rows ? emptyText(unit) : "The shift-chart data didn't load.", (td, f, r) => {
      if (f === 'name') td.textContent = r.kind === 'line' || r.kind === 'pairing' ? SJ.unitName(r) : r.name;
      const m = /^qcXgf(Top|Mid|Depth)?$/.exec(f);
      if (m && r[f] != null && (m[1] ? r[`qc${m[1]}Min`] : r.qcMin) >= THIN) SJ.shade(td, (r[f] - 50) / 10);
    }, (tr, r) => { if (r.kind === 'team') tr.classList.add('sj-dz-cur'); });
  });

  window.sjLineDraws = (window.sjLineDraws || []).concat(LINE_DRAWS);
  window.sjSegDraws = Object.assign(window.sjSegDraws || {}, { compunit: LINE_DRAWS, compsort: ['compList', 'compRows'] });

  // ----- Player tab: the picked skater beside the team -----
  const ordinal = (n) => {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
  };
  const meRow = (rows) => {
    const id = SJ.selectedPlayerId();
    return id && rows ? rows.find((r) => r.kind === 'skater' && r.id === id) ?? null : null;
  };
  S.draw('pdComp', (el) => {
    const rows = compRows();
    const me = meRow(rows);
    const f = el.dataset.field;
    if (!me) { el.textContent = DASH; return; }
    if (f === 'qcTop') { el.replaceChildren(markSpan('unitComp', 'qcTopPct', where(me), whole(me.qcTopPct))); return; }
    if (f === 'qcTopVsTeam') {
      const v = me.qcTopVsTeam;
      el.textContent = v == null ? DASH : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
      return;
    }
    if (f === 'qcOppF') { el.replaceChildren(me.qcOppF == null ? DASH : markSpan('unitComp', 'qcOppF', where(me), me.qcOppF.toFixed(1))); return; }
    const pool = rows.filter((r) => r.kind === 'skater' && r.qcMin >= SKATER_MIN && r.qcTop != null);
    if (f === 'qcTopCount') { el.textContent = String(pool.length); return; }
    if (f === 'qcTopRank') {
      el.textContent = me.qcMin >= SKATER_MIN && me.qcTop != null ? ordinal(1 + pool.filter((r) => r.qcTop > me.qcTop).length) : DASH;
    }
  });
  // Stored empty and never hidden (a drawing under [hidden] never runs); CSS hides it while it is empty.
  S.draw('pdCompNote', (el) => {
    const me = meRow(compRows());
    el.textContent = me && me.qcMin < SKATER_MIN ? `Only ${Math.round(me.qcMin)} minutes at 5-on-5 so far: too few to read much into, and not ranked.` : '';
  });
  S.draw('pdCompBars', (el) => {
    const d = SJ.loaded(el, 'unitComp');
    if (!d) return;
    const rows = compRows();
    if (!rows) return message(el, "The shift-chart data didn't load.");
    const me = meRow(rows);
    if (!me) return message(el, 'No 5-on-5 shift-chart time for this skater this season.');
    const team = teamRow(rows);
    const list = [me, team].filter(Boolean);
    const items = list.map((r, i) => {
      const line = node('div', i ? 'sj-pdzone-row' : 'sj-pdzone-row sj-pdzone-me');
      const val = node('span', 'sj-pdzone-val');
      val.append(markSpan('unitComp', 'qcTopPct', where(r), whole(r.qcTopPct)), '%');
      line.append(node('span', null, i ? 'Sharks team' : me.last), tierBar(r), val);
      return line;
    });
    el.replaceChildren(...items);
    // The dashed guide carries the skater's top-line share down to the team's bar.
    const first = items[0].querySelector('.sj-qc-bar');
    if (first && me.qcTop != null) {
      const guide = node('span', 'sj-pdzone-guide');
      guide.style.left = `${first.offsetLeft + (first.offsetWidth * me.qcTop) / 100}px`;
      el.append(guide);
    }
    wireTips(el, items, (i) => tipLines(list[i], i ? null : team));
  });
  S.draw('pdCompXg', (tbody) => {
    const d = SJ.loaded(tbody, 'unitComp');
    if (!d) return;
    const rows = compRows();
    const me = meRow(rows);
    const team = teamRow(rows);
    const list = me ? [{ ...me, name: me.last }, team ? { ...team, name: 'Sharks team' } : null].filter(Boolean) : [];
    SJ.fillRows(tbody, list, 'rowId', rows ? 'No 5-on-5 shift-chart time for this skater this season.' : "The shift-chart data didn't load.", (td, f, r) => {
      const m = /^qcXgf(Top|Mid|Depth)?$/.exec(f);
      if (!m) return;
      const mins = m[1] ? r[`qc${m[1]}Min`] : r.qcMin;
      if (r[f] != null && mins >= THIN) SJ.shade(td, (r[f] - 50) / 10);
      if (mins < THIN) td.classList.add('sj-qc-few');
      td.title = `${Math.round(mins)} minutes; ${xgWord()} ${(m[1] ? r[`qcXgFor${m[1]}`] : r.qcXgFor)?.toFixed(2)} for, ${(m[1] ? r[`qcXgAg${m[1]}`] : r.qcXgAg)?.toFixed(2)} against`;
    });
  });
  window.sjPdDraws = (window.sjPdDraws || []).concat(['pdComp', 'pdCompNote', 'pdCompBars', 'pdCompXg']);
