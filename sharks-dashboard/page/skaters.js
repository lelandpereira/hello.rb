  // ===== Skaters tab: 5v5 offensive-zone time (moved out of index.html, which is near the size limit for one file) =====
  const { DASH, fmt, loaded, makeTip, markSpan, message, pressed, seasonRows, byPlayer, minToi, node, ordinal, placeLabels, rowTips } = window.sj;

  // ===== 5v5 offensive-zone time =====
  // The Sharks' even-strength split across the three zones, with the league median OZ share as a tick.
  sjSeason.draw('zoneSplit', (el) => {
    const d = sjSeason.data('standing');
    if (d.status === 'loading') return;
    const r = d.status === 'ok' && Array.isArray(d.data) ? d.data[0] : null;
    if (!r || r.oz == null) return message(el, 'No zone-time data for this season.');
    const one = (field, text) => {
      const s = node('span', null, text);
      s.dataset.source = sjSeason.pick('standing');
      s.dataset.field = field;
      s.dataset.row = '0';
      return s;
    };
    const bar = node('div', 'sj-zs-bar');
    for (const [k, cls] of [['oz', 'sj-zone-oz'], ['nz', 'sj-zone-nz'], ['dz', 'sj-zone-dz']]) {
      const seg = node('span', `sj-zs-seg ${cls}`);
      seg.style.width = `${r[k]}%`;
      bar.append(seg);
    }
    const parts = [bar];
    if (r.ozMedian != null) {
      const tick = node('span', 'sj-zs-tick');
      tick.style.left = `${r.ozMedian}%`;
      const label = node('span', 'sj-zs-tick-label', 'League median');
      label.style.left = `${Math.min(85, Math.max(15, r.ozMedian))}%`;
      parts.push(tick, label);
    }
    const legend = node('div', 'sj-zs-legend');
    for (const [k, cls, name] of [['oz', 'sj-zone-oz', 'Offensive zone'], ['nz', 'sj-zone-nz', 'Neutral zone'], ['dz', 'sj-zone-dz', 'Defensive zone']]) {
      const item = node('span');
      const sw = node('i', `sj-sw ${cls}`);
      sw.style.width = '12px';
      sw.style.height = '10px';
      const b = node('b');
      b.append(one(k, fmt(k, r[k])), '%');
      item.append(sw, `${name} `, b);
      legend.append(item);
    }
    parts.push(legend);
    el.replaceChildren(...parts);
  });
  sjSeason.draw('ozAvg', (el) => {
    const d = sjSeason.data('tracking');
    const rows = d.status === 'ok' && Array.isArray(d.data) ? d.data : [];
    const g = el.dataset.group;
    const r = rows.find((t) => t.ozLeague != null && (t.pos === 'D' ? 'D' : 'F') === g);
    el.replaceChildren(r ? markSpan('tracking', 'ozLeague', byPlayer(r.playerId), fmt('ozLeague', r.ozLeague)) : DASH);
  });
  const zoneTip = (t, toi5) => {
    const grp = t.pos === 'D' ? 'defencemen' : 'forwards';
    return [
      t.name,
      `Offensive zone ${fmt('ozTime', t.ozTime)}%${t.ozTimePct != null ? ` · ${ordinal(t.ozTimePct)} percentile` : ''}`,
      `Neutral ${fmt('nzTime', t.nzTime)}% · Defensive ${fmt('dzTime', t.dzTime)}%`,
      `NHL average for ${grp}: ${fmt('ozLeague', t.ozLeague)}% (${fmt('ozVsLeague', t.ozVsLeague)} pts)`,
      t.ozStarts != null ? `${fmt('ozStarts', t.ozStarts)}% of their faceoff starts in the offensive zone` : '',
      `${toi5} min at 5v5`,
    ].filter(Boolean);
  };
  // Least-squares line of OZ time on OZ start share, weighted by 5v5 minutes so short samples pull less.
  const zoneTrend = (pts) => {
    const use = pts.filter((p) => Number.isFinite(p.ozStarts) && Number.isFinite(p.ozTime) && p.toi5 > 0);
    if (use.length < 3) return null;
    const sw = d3.sum(use, (p) => p.toi5);
    const xm = d3.sum(use, (p) => p.toi5 * p.ozStarts) / sw;
    const ym = d3.sum(use, (p) => p.toi5 * p.ozTime) / sw;
    const sxx = d3.sum(use, (p) => p.toi5 * (p.ozStarts - xm) ** 2);
    if (!(sxx > 0)) return null;
    const slope = d3.sum(use, (p) => p.toi5 * (p.ozStarts - xm) * (p.ozTime - ym)) / sxx;
    const intercept = ym - slope * xm;
    return { slope, intercept, at: (v) => intercept + slope * v };
  };
  // OZ time against OZ start share, one dot per skater; dashed lines at the medians of those shown.
  const zoneStarts = (el, shown, keep) => {
    const pts = shown.filter((t) => t.ozStarts != null)
      .map((t) => ({ ...t, toi5: keep.get(t.playerId).toi5, group: keep.get(t.playerId).group }));
    if (!pts.length) return message(el, shown.length ? 'No zone-start data for these skaters.' : 'No skaters match these filters.');
    const W = el.clientWidth || 600;
    const H = Math.round(Math.max(300, Math.min(440, W * 0.7)));
    const m = { top: 14, right: 16, bottom: 30, left: 44 };
    const pad = ([a, b], p) => [a - p, b + p];
    const x = d3.scaleLinear().domain(pad(d3.extent(pts, (p) => p.ozStarts), 2)).nice().range([m.left, W - m.right]);
    const y = d3.scaleLinear().domain(pad(d3.extent(pts, (p) => p.ozTime), 0.5)).nice().range([H - m.bottom, m.top]);
    const r = d3.scaleSqrt().domain([0, d3.max(pts, (p) => p.toi5) || 1]).range([3, 10]);
    const tick = (v) => `${v}%`;
    const mx = d3.median(pts, (p) => p.ozStarts);
    const my = d3.median(pts, (p) => p.ozTime);
    const trend = zoneTrend(pts);
    const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H).attr('role', 'img')
      .attr('aria-label', `Sharks skaters by share of faceoff starts in the offensive zone and 5v5 offensive-zone time${trend ? ', with a trend line' : ''}`);
    svg.append('g').attr('class', 'sj-grid').selectAll('line').data(x.ticks(5)).join('line')
      .attr('x1', (v) => x(v)).attr('x2', (v) => x(v)).attr('y1', m.top).attr('y2', H - m.bottom);
    svg.append('g').attr('class', 'sj-grid').selectAll('line').data(y.ticks(5)).join('line')
      .attr('x1', m.left).attr('x2', W - m.right).attr('y1', (v) => y(v)).attr('y2', (v) => y(v));
    svg.append('line').attr('class', 'sj-ref').attr('x1', x(mx)).attr('x2', x(mx)).attr('y1', m.top).attr('y2', H - m.bottom);
    svg.append('line').attr('class', 'sj-ref').attr('x1', m.left).attr('x2', W - m.right).attr('y1', y(my)).attr('y2', y(my));
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(0,${H - m.bottom})`)
      .call(d3.axisBottom(x).ticks(W < 480 ? 4 : 6).tickFormat(tick).tickSizeOuter(0));
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(${m.left},0)`)
      .call(d3.axisLeft(y).ticks(5).tickFormat(tick).tickSize(0).tickPadding(8))
      .call((g) => g.select('.domain').remove());
    if (trend) {
      // Draw the fit only across the skaters shown (no extrapolation), and keep the fitted y inside the plot.
      const [xa, xb] = x.domain();
      const [ya, yb] = y.domain();
      const [pa, pb] = d3.extent(pts, (p) => p.ozStarts);
      let lo = Math.max(xa, pa), hi = Math.min(xb, pb);
      if (trend.slope !== 0) {
        const [u, v] = [(ya - trend.intercept) / trend.slope, (yb - trend.intercept) / trend.slope].sort((a, b) => a - b);
        lo = Math.max(lo, u);
        hi = Math.min(hi, v);
      }
      if (hi > lo) {
        svg.append('line').attr('class', 'sj-trend')
          .attr('x1', x(lo)).attr('y1', y(trend.at(lo))).attr('x2', x(hi)).attr('y2', y(trend.at(hi)));
      }
    }
    const order = [...pts].sort((a, b) => b.toi5 - a.toi5);
    const color = (p) => (p.group === 'D' ? 'var(--sj-orange)' : 'var(--sj-ink)');
    svg.append('g').selectAll('circle').data(order).join('circle')
      .attr('cx', (p) => x(p.ozStarts)).attr('cy', (p) => y(p.ozTime)).attr('r', (p) => r(p.toi5))
      .style('fill', color).style('fill-opacity', 0.85).style('stroke', 'var(--color-bg)').style('stroke-width', 1);
    el.replaceChildren(svg.node());

    placeLabels(el, svg, order, (p) => x(p.ozStarts), (p) => y(p.ozTime), (p) => r(p.toi5), { x0: m.left, x1: W - m.right, y0: m.top, y1: H - m.bottom });

    const ring = svg.append('circle').style('fill', 'none').style('stroke', 'var(--color-fg)').style('stroke-width', 1.5).attr('visibility', 'hidden');
    const tip = makeTip(el);
    const delaunay = d3.Delaunay.from(order, (p) => x(p.ozStarts), (p) => y(p.ozTime));
    svg.append('rect').attr('x', m.left).attr('y', m.top).attr('width', Math.max(0, W - m.left - m.right)).attr('height', H - m.top - m.bottom)
      .style('fill', 'transparent')
      .on('pointermove pointerdown', (ev) => {
        const [px, py] = d3.pointer(ev);
        const p = order[delaunay.find(px, py)];
        const cx = x(p.ozStarts);
        const cy = y(p.ozTime);
        if (Math.hypot(px - cx, py - cy) > 40) { ring.attr('visibility', 'hidden'); tip.hide(); return; }
        ring.attr('cx', cx).attr('cy', cy).attr('r', r(p.toi5) + 3).attr('visibility', 'visible');
        const lines = zoneTip(p, p.toi5);
        if (trend) {
          const off = p.ozTime - trend.at(p.ozStarts);
          lines.push(Math.abs(off) < 0.05 ? 'Right on the trend for their starts' : `${Math.abs(off).toFixed(1)} pts ${off > 0 ? 'above' : 'below'} the trend for their starts`);
        }
        tip.show(lines, cx, cy);
      })
      .on('pointerleave', () => { ring.attr('visibility', 'hidden'); tip.hide(); });
  };
  // Every skater's OZ share, ranked: a dot for the skater and a line back to the NHL average at the skater's position.
  sjSeason.draw('zoneBars', (el) => {
    const d = loaded(el, 'tracking');
    if (!d) return;
    if (d.status !== 'ok' || !Array.isArray(d.data)) return message(el, "Tracking data didn't load.");
    const season = seasonRows();
    if (!season) return message(el, "Skater data didn't load.");
    if (!d.data.some((t) => t.ozTime != null)) return message(el, 'No zone-time data for this season.');
    const pos = pressed('pos', 'all');
    const min = minToi();
    const keep = new Map(season.filter((p) => (pos === 'all' || p.group === pos) && p.toi5 >= min).map((p) => [p.playerId, p]));
    const shown = d.data.filter((t) => keep.has(t.playerId) && t.ozTime != null);
    if (pressed('zoneview', 'rank') === 'starts') return zoneStarts(el, shown, keep);
    if (!shown.length) return message(el, 'No skaters match these filters.');
    const list = [...shown].sort((a, b) => b.ozTime - a.ozTime || a.last.localeCompare(b.last));
    const vals = list.flatMap((t) => [t.ozTime, t.ozLeague]).filter((v) => v != null);
    const lo = Math.floor(d3.min(vals)) - 0.5;
    const hi = Math.ceil(d3.max(vals)) + 0.5;
    const at = (v) => `${((v - lo) / (hi - lo)) * 100}%`;
    const ticks = d3.ticks(lo, hi, (el.clientWidth || 600) < 520 ? 3 : 5);
    const axis = node('div', 'sj-bar-row sj-oz-axisrow');
    axis.setAttribute('aria-hidden', 'true');
    const scale = node('span', 'sj-oz-track');
    scale.append(...ticks.map((v) => {
      const s = node('span', 'sj-oz-tick', `${v}%`);
      s.style.left = at(v);
      return s;
    }));
    axis.append(node('span'), scale, node('span', 'sj-zone-val', 'OZ% · pctl'));
    const items = list.map((t, i) => {
      const row = node('div', 'sj-bar-row');
      row.setAttribute('role', 'listitem');
      const name = node('span', 'sj-bar-name');
      const btn = node('button', 'sj-linkbtn', t.last);
      btn.type = 'button';
      btn.dataset.player = t.playerId;
      name.append(node('span', 'sj-oz-rank', String(i + 1)), btn, node('span', 'sj-bar-pos', t.pos));
      const track = node('span', 'sj-oz-track');
      track.append(...ticks.map((v) => {
        const g = node('span', 'sj-oz-grid');
        g.style.left = at(v);
        return g;
      }));
      const diff = t.ozVsLeague;
      const color = diff == null || Math.abs(diff) < 0.05 ? 'var(--sj-mid)' : diff > 0 ? 'var(--sj-good)' : 'var(--sj-bad)';
      if (t.ozLeague != null) {
        const stem = node('span', 'sj-oz-stem');
        stem.style.left = at(Math.min(t.ozLeague, t.ozTime));
        stem.style.width = `${(Math.abs(t.ozTime - t.ozLeague) / (hi - lo)) * 100}%`;
        stem.style.background = color;
        const avg = node('span', 'sj-oz-avg');
        avg.style.left = at(t.ozLeague);
        track.append(stem, avg);
      }
      const dot = node('span', 'sj-oz-dot');
      dot.style.left = at(t.ozTime);
      dot.style.background = color;
      track.append(dot);
      const val = node('span', 'sj-zone-val');
      const b = node('b');
      b.append(markSpan('tracking', 'ozTime', byPlayer(t.playerId), fmt('ozTime', t.ozTime)), '%');
      val.append(b);
      if (t.ozTimePct != null) val.append(markSpan('tracking', 'ozTimePct', byPlayer(t.playerId), ordinal(t.ozTimePct)));
      row.append(name, track, val);
      return row;
    });
    const listEl = node('div', 'sj-bars sj-zonebars');
    listEl.setAttribute('role', 'list');
    listEl.setAttribute('aria-label', 'Sharks skaters ranked by 5v5 offensive-zone time');
    listEl.append(...items);
    el.replaceChildren(axis, listEl);
    rowTips(el, items, (i) => zoneTip(list[i], keep.get(list[i].playerId).toi5));
  });
