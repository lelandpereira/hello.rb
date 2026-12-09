// Serve a copy of the page and a folder of data files to headless Chromium, with shim.js standing
// in for the dashboard type's runtime, and wait until the page has drawn. Used by run.js and loads.js.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

// The viewer's design tokens that the page's CSS reads, so it lays out as it does there.
const TOKENS = ':root{--color-bg:#fff;--color-fg:#1f1f1f;--color-fg-muted:#6b6b6b;--color-panel:#f7f7f5;'
  + '--color-border-line:#d9d9d6;--color-text:#1f1f1f;--color-muted:#6b6b6b;--color-border:#ddd;--color-good:#11a394;'
  + '--color-bad:#d04a3a;--cds-chart-diverging-7:#c8553d;--cds-chart-muted:#9a9a96;--cds-gap-xs:4px;--cds-gap-sm:8px;'
  + '--cds-gap-md:12px;--cds-gap-lg:16px;--cds-gap-xl:24px;--cds-pad-sm:6px;--cds-pad-md:10px;--cds-pad-lg:16px;'
  + '--cds-radius:6px;--cds-font-size-caption:12px;--cds-font-weight-medium:500;--cds-surface-popover:#fff;'
  + '--cds-border:#ddd;--cds-shadow-popover:0 2px 8px rgba(0,0,0,.15);--cds-text-secondary:#555;'
  + 'font-family:system-ui,sans-serif;color:#1f1f1f}body{margin:0;padding:16px}';

// pageDir holds index.html and the files it loads; dataDir holds one <dataset id>.json per data file.
// params are the page's filters (e.g. {season: "2024", xg: "adj"}); head is extra markup for <head>.
async function openPage({ pageDir, dataDir, params = {}, width = 1200, head = '' }) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 400)); });
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + String(e.stack || e).slice(0, 600)));
  const dataIds = fs.readdirSync(dataDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  const dataMap = Object.fromEntries(dataIds.map((id) => [id, `/data/${id}.json`]));
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${TOKENS}</style>
<script src="/d3.js"></script><script>window.__HARNESS_DATA=${JSON.stringify(dataMap)};</script><script src="/shim.js"></script>${head}</head>
<body><div id="dash-root"></div><script>dash.setParams(${JSON.stringify(params)});__harnessBoot('/page/');</script></body></html>`;
  const file = (dir, rel) => { const f = path.join(dir, rel); return f.startsWith(path.resolve(dir)) && fs.existsSync(f) ? fs.readFileSync(f) : null; };
  await page.route('http://h.local/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    let body = null, type = 'text/plain';
    if (p === '/harness.html') { body = html; type = 'text/html'; }
    else if (p === '/d3.js') { body = fs.readFileSync(path.join(__dirname, 'node_modules/d3/dist/d3.min.js')); type = 'application/javascript'; }
    else if (p === '/shim.js') { body = fs.readFileSync(path.join(__dirname, 'shim.js')); type = 'application/javascript'; }
    else if (p.startsWith('/page/')) body = file(path.resolve(pageDir), p.slice(6));
    else if (p.startsWith('/data/')) { body = file(path.resolve(dataDir), p.slice(6)); type = 'application/json'; }
    if (body === null) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, body, contentType: type });
  });
  await page.goto('http://h.local/harness.html');
  // Wait for every file being read to arrive, then draw everything once more.
  const settle = async () => {
    for (let i = 0; i < 60; i++) {
      await page.waitForTimeout(250);
      const busy = await page.evaluate(() => Object.values(window.__harness.sources).some((s) => s.status === 'loading'));
      if (!busy) break;
    }
    await page.evaluate(() => window.__harnessRunAll());
    await page.waitForTimeout(400);
  };
  await settle();
  // The tabs along the top, in order.
  const tabIds = await page.evaluate(() => [...document.querySelectorAll('.sj-nav [role="tab"]')].map((t) => t.id));
  return { browser, page, settle, consoleErrors, dataIds, tabIds };
}

// A flag's value from the command line: opt(argv, '--width', '1200').
const opt = (argv, k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };

module.exports = { openPage, opt };
