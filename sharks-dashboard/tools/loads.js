// What opening the dashboard, then each tab in turn, downloads, and how long its calcs and drawings
// take. Prints one JSON line per step: the data files fetched for the first time, their size in KB as
// stored (before compression on the wire), and the calc and drawing time in ms with the slowest ones.
//
// node loads.js PAGE_DIR DATA_DIR [--params '{"season":"2024"}'] [--width 1200]
const fs = require('fs');
const path = require('path');
const { openPage, opt } = require('./open');

const argv = process.argv.slice(2);
const [pageDir, dataDir] = argv;
const params = JSON.parse(opt(argv, '--params', '{}'));
const width = Number(opt(argv, '--width', '1200'));

// Time every calc and drawing the page declares.
const TIMER = `<script>(() => { const T = window.__T = { calc: {}, draw: {} };
const oc = dash.calc; dash.calc = (id, spec) => { const fn = spec.fn; oc(id, { ...spec, fn: (...a) => { const t = performance.now(); try { return fn(...a); } finally { T.calc[id] = (T.calc[id] || 0) + performance.now() - t; } } }); };
const od = dash.draw; dash.draw = (name, fn) => { if (fn === undefined) return od(name); const spec = typeof fn === 'function' ? { update: fn } : fn; const w = { ...spec }; for (const k of ['mount', 'update']) if (spec[k]) { const f = spec[k]; w[k] = (...a) => { const t = performance.now(); try { return f(...a); } finally { T.draw[name] = (T.draw[name] || 0) + performance.now() - t; } }; } return od(name, w); };
})();</script>`;

(async () => {
  const { browser, page, settle, dataIds, tabIds } = await openPage({ pageDir, dataDir, params, width, head: TIMER });
  const sizes = Object.fromEntries(dataIds.map((id) => [id, fs.statSync(path.join(dataDir, id + '.json')).size]));
  const state = async () => page.evaluate(() => ({ loaded: Object.keys(window.__harness.sources), T: JSON.parse(JSON.stringify(window.__T)) }));
  let prev = { loaded: [], T: { calc: {}, draw: {} } };
  const record = async (label) => {
    const s = await state();
    const fresh = s.loaded.filter((x) => !prev.loaded.includes(x));
    const sum = (o, p) => Object.entries(o).reduce((a, [k, v]) => a + v - (p[k] || 0), 0);
    const top = (o, p) => Object.entries(o).map(([k, v]) => [k, Math.round(v - (p[k] || 0))]).filter((x) => x[1] >= 15).sort((a, b) => b[1] - a[1]).slice(0, 6);
    console.log(JSON.stringify({ label, fresh, kb: Math.round(fresh.reduce((a, x) => a + (sizes[x] || 0), 0) / 1024), calcMs: Math.round(sum(s.T.calc, prev.T.calc)), drawMs: Math.round(sum(s.T.draw, prev.T.draw)), topCalc: top(s.T.calc, prev.T.calc), topDraw: top(s.T.draw, prev.T.draw) }));
    prev = s;
  };
  await record('open (Team tab)');
  for (const tid of tabIds.slice(1)) { await page.click('#' + tid); await settle(); await record(tid); }
  await browser.close();
})();
