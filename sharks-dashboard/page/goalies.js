  // ===== Goalies tab (moved out of index.html, which is near the size limit for one file) =====
  const { DASH, KIND, fmt, loaded, makeTip, markSpan, message, fillRows, node } = window.sj;

  // ===== Goalies: running goals saved above expected =====
  // Goalies are told apart, not judged, so no teal or red: most games first.
  const GOALIE_COLORS = ['var(--sj-ink)', 'var(--sj-orange)', 'var(--sj-slate)', 'var(--sj-sand)', 'var(--sj-mid)'];
  const goalieOrder = (rows) => {
    const counts = d3.rollups(rows, (v) => ({ n: v.length, name: v[0].name }), (r) => r.playerId);
    return counts.sort((a, b) => b[1].n - a[1].n || a[1].name.localeCompare(b[1].name)).map(([id, v], i) => ({ id, name: v.name, color: GOALIE_COLORS[i % GOALIE_COLORS.length] }));
  };
  sjSeason.draw('goalieLegend', (el) => {
    const d = sjSeason.data('goalieTrend');
    if (d.status !== 'ok' || !Array.isArray(d.data)) { el.replaceChildren(); return; }
    el.replaceChildren(...goalieOrder(d.data).map((g) => {
      const s = node('span');
      const key = node('i', 'sj-sw');
      key.style.background = g.color;
      s.append(key, g.name);
      return s;
    }));
  });
  sjSeason.draw('goalieChart', (el) => {
    const d = loaded(el, 'goalieTrend');
    if (!d) return;
    if (d.status !== 'ok' || !Array.isArray(d.data)) return message(el, "Goalie game logs didn't load.");
    const rows = d.data.filter((r) => r.n != null);
    if (!rows.length) return message(el, 'No goalie games yet.');
    const order = goalieOrder(rows);
    const W = el.clientWidth || 640;
    const H = 260;
    const m = { top: 12, right: 120, bottom: 28, left: 42 };
    const maxN = d3.max(rows, (r) => r.n);
    const x = d3.scaleLinear().domain([1, Math.max(2, maxN)]).range([m.left, W - m.right]);
    // Each goalie's 90% luck range (goalieStats) hangs off the end of the running line.
    const gs = sjSeason.data('goalieStats');
    const luck = new Map(gs.status === 'ok' && Array.isArray(gs.data) ? gs.data.filter((g) => g.gsaxLuck != null).map((g) => [g.playerId, g]) : []);
    const lastOf = (id) => rows.filter((r) => r.playerId === id).sort((a, b) => b.n - a.n)[0];
    const ends0 = [...luck.keys()].map(lastOf).filter(Boolean);
    const [ylo, yhi] = d3.extent([...rows.map((r) => r.gsaxTotal), ...ends0.flatMap((r) => [r.gsaxTotal - luck.get(r.playerId).gsaxLuck, r.gsaxTotal + luck.get(r.playerId).gsaxLuck])]);
    const y = d3.scaleLinear().domain([Math.min(-2, ylo), Math.max(2, yhi)]).nice().range([H - m.bottom, m.top]);
    const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H)
      .attr('role', 'img').attr('aria-label', 'Running goals saved above expected for each Sharks goalie by team game');
    svg.append('g').attr('class', 'sj-grid').selectAll('line').data(y.ticks(5)).join('line')
      .attr('x1', m.left).attr('x2', W - m.right).attr('y1', (v) => y(v)).attr('y2', (v) => y(v));
    svg.append('line').attr('x1', m.left).attr('x2', W - m.right).attr('y1', y(0)).attr('y2', y(0)).style('stroke', 'var(--cds-chart-reference)').style('stroke-width', 1.5);
    const nt = Math.min(maxN, W < 480 ? 5 : 10);
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(0,${H - m.bottom})`)
      .call(d3.axisBottom(x).tickValues(x.ticks(nt).filter(Number.isInteger)).tickFormat(d3.format('d')).tickSizeOuter(0));
    svg.append('g').attr('class', 'sj-axis').attr('transform', `translate(${m.left},0)`)
      .call(d3.axisLeft(y).ticks(5).tickFormat((v) => (v > 0 ? `+${v}` : `${v}`)).tickSize(0).tickPadding(8))
      .call((g) => g.select('.domain').remove());
    const ends = [];
    for (const g of order) {
      const pts = rows.filter((r) => r.playerId === g.id).sort((a, b) => a.n - b.n);
      svg.append('path').attr('d', d3.line().x((r) => x(r.n)).y((r) => y(r.gsaxTotal))(pts))
        .style('fill', 'none').style('stroke', g.color).style('stroke-width', 2).style('stroke-linejoin', 'round');
      svg.append('g').selectAll('circle').data(pts).join('circle')
        .attr('cx', (r) => x(r.n)).attr('cy', (r) => y(r.gsaxTotal)).attr('r', 4)
        .style('fill', g.color).style('stroke', 'var(--color-bg)').style('stroke-width', 2);
      const last = pts[pts.length - 1];
      const lk = luck.get(g.id);
      if (lk) {
        svg.append('line').attr('x1', x(last.n)).attr('x2', x(last.n)).attr('y1', y(last.gsaxTotal - lk.gsaxLuck)).attr('y2', y(last.gsaxTotal + lk.gsaxLuck))
          .style('stroke', g.color).style('stroke-width', 6).style('stroke-opacity', 0.25).style('stroke-linecap', 'round');
      }
      ends.push({ g, last, y: y(last.gsaxTotal) });
    }
    ends.sort((a, b) => a.y - b.y).forEach((e, i, arr) => { e.ty = i && e.y - arr[i - 1].ty < 15 ? arr[i - 1].ty + 15 : e.y; });
    const lx = x(maxN) + 10;
    for (const e of ends) {
      svg.append('line').attr('x1', lx).attr('x2', lx + 8).attr('y1', e.ty).attr('y2', e.ty).style('stroke', e.g.color).style('stroke-width', 2).style('stroke-linecap', 'round');
      const t = svg.append('text').attr('class', 'sj-endlabel').attr('x', lx + 12).attr('y', e.ty).attr('dy', '0.35em');
      t.append('tspan').text(`${e.g.name.split(' ').slice(-1)[0]} `);
      t.append('tspan').attr('data-source', sjSeason.pick('goalieTrend')).attr('data-field', 'gsaxTotal')
        .attr('data-where', `rowId=${encodeURIComponent(e.last.rowId)}`).text(fmt('gsaxTotal', e.last.gsaxTotal));
    }
    const guide = svg.append('line').attr('y1', m.top).attr('y2', H - m.bottom).style('stroke', 'var(--cds-chart-axis)').attr('visibility', 'hidden');
    el.replaceChildren(svg.node());
    const tip = makeTip(el);
    svg.append('rect').attr('x', m.left).attr('y', m.top).attr('width', Math.max(0, x(maxN) - m.left + 6)).attr('height', H - m.top - m.bottom)
      .style('fill', 'transparent')
      .on('pointermove pointerdown', (ev) => {
        const [px] = d3.pointer(ev);
        const n = Math.max(1, Math.min(maxN, Math.round(x.invert(px))));
        guide.attr('x1', x(n)).attr('x2', x(n)).attr('visibility', 'visible');
        const lines = [`Game ${n}`];
        for (const g of order) {
          const upto = rows.filter((r) => r.playerId === g.id && r.n <= n);
          if (!upto.length) continue;
          const cur = upto[upto.length - 1];
          const played = cur.n === n ? ` · this game ${fmt('gsaxGame', cur.gsaxGame)} (${cur.shots - cur.goals}/${cur.shots} saves)` : '';
          lines.push(`${g.name.split(' ').slice(-1)[0]}: ${fmt('gsaxTotal', cur.gsaxTotal)}${played}`);
          const lk = luck.get(g.id);
          if (lk && cur.n === lastOf(g.id).n) lines.push(`  season luck range ±${lk.gsaxLuck.toFixed(1)}: ${lk.gsaxVerdict}`);
        }
        const at = rows.find((r) => r.n === n);
        tip.show(lines, x(n), at ? y(at.gsaxTotal) : y(0));
      })
      .on('pointerleave', () => { guide.attr('visibility', 'hidden'); tip.hide(); });
  });

  sjSeason.draw('goalieRows', (tbody) => {
    const d = loaded(tbody, 'goalieStats');
    if (!d) return;
    if (d.status !== 'ok' || !Array.isArray(d.data)) return fillRows(tbody, [], 'playerId', "Goalie data didn't load.");
    fillRows(tbody, d.data, 'playerId', 'No goalie appearances yet.', (td, f, r) => {
      if (f === 'gsaxVerdict') td.classList.toggle('sj-up', /^above/.test(r.gsaxVerdict)) || td.classList.toggle('sj-down', /^below/.test(r.gsaxVerdict));
    });
  });
