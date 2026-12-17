// Render a copy of the page against a folder of data files and save what it shows, tab by tab:
// every drawing's text and every marked figure (data-field), plus errors, stray writes and drawings
// with no code. Two such files compare with figdiff.py.
//
// node run.js PAGE_DIR DATA_DIR OUT.json [options]
//   --params '{"season":"2024","xg":"adj"}'  the page's filters (default: this season, Raw)
//   --tabs skaters,player                   only these tabs (default: all)
//   --width 1200                            window width in px (try 400 for a narrow window)
//   --clicks '[{"sel":"#tab-skaters button[data-value=\"last10\"]","name":"l10"}]'
//                                           click each, in order, and save the page after each
//   --each '{"tab":"tabbtn-player","sel":"#player-pick","panel":"tab-player"}'
//                                           pick every option of a select (every skater) and save
//                                           the drawings in panel after each
//   --hover '{"tab":"tabbtn-player","sel":"[data-draw=pdShotMap] circle.sj-shot-dot","n":3}'
//                                           point at the last n matches and save the tooltip text
//   --dump players,summary                  also save these calcs' rows
//   --shots PREFIX                          also save a full-page screenshot of each tab
const fs = require('fs');
const { openPage, opt } = require('./open');

const argv = process.argv.slice(2);
const [pageDir, dataDir, outFile] = argv;
const width = Number(opt(argv, '--width', '1200'));
const params = JSON.parse(opt(argv, '--params', '{}'));
const onlyTabs = opt(argv, '--tabs', '');
const clicks = JSON.parse(opt(argv, '--clicks', '[]'));
const each = JSON.parse(opt(argv, '--each', 'null'));
const hover = JSON.parse(opt(argv, '--hover', 'null'));
const dumpIds = opt(argv, '--dump', '');
const shots = opt(argv, '--shots', '');

(async () => {
  const { browser, page, settle, consoleErrors, tabIds } = await openPage({ pageDir, dataDir, params, width });
  const snap = async () => page.evaluate(() => {
    const vis = (el) => { for (let n = el; n && n !== document.body; n = n.parentElement) if (n.hidden) return false; return true; };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const draws = [], marks = [], seen = {};
    document.querySelectorAll('[data-draw]').forEach((el) => {
      if (!vis(el)) return;
      const name = el.dataset.draw;
      seen[name] = (seen[name] || 0) + 1;
      let text;
      if (el.tagName === 'SELECT') text = `[value=${el.value}] ` + [...el.options].map((o) => o.textContent).join(' | ');
      else if (el.tagName === 'TBODY' || el.tagName === 'TABLE') text = [...el.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => norm(c.textContent)).join(' ; ')).join('\n');
      else text = norm(el.textContent);
      draws.push({ name, i: seen[name], id: el.id || el.closest('[id]')?.id || '', text: text.slice(0, 20000) });
    });
    document.querySelectorAll('[data-field]').forEach((el) => {
      if (!vis(el) || el.tagName === 'TH' || el.tagName === 'TABLE') return;
      marks.push({ src: el.dataset.source || el.closest('[data-source]')?.dataset.source || '', field: el.dataset.field, where: el.dataset.where || '', row: el.dataset.row || '', text: norm(el.textContent).slice(0, 200) });
    });
    return { draws, marks };
  });

  // Scroll to the bottom and back, as a reader who reads the whole tab does: parts that load only once they come near
  // the screen (data-near) are then shown and drawn.
  const readDown = async () => {
    for (let i = 0; i < 3; i++) {
      const more = await page.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); return document.querySelectorAll('[data-near][hidden]').length; });
      await settle();
      if (!more) break;
    }
    await page.evaluate(() => window.scrollTo(0, 0));
  };
  const out = { width, params, errors: [], tabs: {} };
  await readDown();
  out.tabs._initial = await snap();
  for (const tid of tabIds) {
    if (onlyTabs && !onlyTabs.split(',').some((t) => tid.endsWith(t))) continue;
    await page.click('#' + tid);
    await settle();
    await readDown();
    out.tabs[tid] = await snap();
    if (shots) await page.screenshot({ path: `${shots}-${tid}.png`, fullPage: true });
  }
  if (each) {
    await page.click('#' + each.tab); await settle();
    const vals = await page.evaluate((sel) => [...document.querySelector(sel).options].map((o) => o.value), each.sel);
    const inPanel = new Set(await page.evaluate((panel) => [...document.getElementById(panel).querySelectorAll('[data-draw]')].map((n) => n.dataset.draw), each.panel));
    for (const v of vals) {
      await page.selectOption(each.sel, v); await settle();
      const sn = await snap();
      out.tabs[each.tab + '@' + v] = { draws: sn.draws.filter((d) => inPanel.has(d.name)), marks: [] };
    }
  }
  for (const [i, c] of clicks.entries()) {
    try {
      await page.click(c.sel); await settle();
      out.tabs['click' + i + ':' + c.name] = await snap();
      if (shots) await page.screenshot({ path: `${shots}-click${i}.png`, fullPage: true });
    } catch (e) { out.errors.push('click ' + c.sel + ': ' + e.message.slice(0, 200)); }
  }
  if (hover) {
    await page.click('#' + hover.tab); await settle();
    const count = await page.locator(hover.sel).count();
    out.hover = [];
    for (let k = 1; k <= Math.min(hover.n || 3, count); k++) {
      await page.locator(hover.sel).nth(count - k).hover({ force: true });
      await page.waitForTimeout(120);
      out.hover.push(await page.evaluate(() => [...document.querySelectorAll('.sj-tip')].filter((t) => !t.hidden).map((t) => [...t.children].map((c) => c.textContent).join(' | ')).join(' || ')));
    }
  }
  out.errors.push(...(await page.evaluate(() => window.__harness.errors)), ...consoleErrors);
  out.marksBad = await page.evaluate(() => window.__harness.marksBad.slice(0, 50));
  out.stray = await page.evaluate(() => window.__harness.stray.slice(0, 50));
  if (dumpIds) out.calcs = await page.evaluate((ids) => Object.fromEntries(ids.split(',').map((id) => { const d = dash.data(id); return [id, d.status === 'ok' ? d.data : d.status]; })), dumpIds);
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  console.log(`views ${Object.keys(out.tabs).length}, errors ${out.errors.length}, stray writes ${out.stray.length}`);
  for (const e of out.errors.slice(0, 15)) console.log('  ERR', e);
  for (const s of out.stray.slice(0, 15)) console.log('  STRAY', s);
  await browser.close();
})();
