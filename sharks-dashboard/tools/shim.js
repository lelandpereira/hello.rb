// A small stand-in for the dashboard type's `dash` API, enough to run the page's own
// scripts locally against data files and read back what they print. Not the real runtime:
// it copies the rules that have bitten this page (each calc input listed once; no writes
// outside a drawing but class, style, hidden, open, disabled, checked, selected, value,
// tabindex and aria-*; a list or object in a cell arrives as JSON text) and no others.
(() => {
  const loaders = {}, calcs = {}, draws = {}, onDatas = [], sources = {}, errors = [];
  let params = {}, calcCache = {}, scheduled = false, running = false;
  window.__harness = { errors, sources, calcs, draws, links: [], marksBad: [] };
  const wanted = window.__HARNESS_DATA || {};
  const recordErr = (where, e) => { errors.push(`${where}: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}`); };

  async function loadSource(id) {
    if (sources[id]) return;
    sources[id] = { status: 'loading', data: [], columns: [] };
    if (!wanted[id]) { sources[id] = { status: 'missing', data: [], columns: [] }; return; }
    try {
      const r = await fetch(wanted[id]);
      const answer = await r.json();
      let out;
      if (loaders[id]) out = loaders[id].fn({ answer });
      else out = { data: answer.rows || answer, columns: answer.columns };
      // As in the real runtime: a list or object inside a cell reaches the page as JSON text.
      let data = out.data;
      if (Array.isArray(data)) data = data.map((r) => { if (!r || typeof r !== 'object') return r; let c = null; for (const [k, v] of Object.entries(r)) if (v && typeof v === 'object') (c || (c = { ...r }))[k] = JSON.stringify(v); return c || r; });
      sources[id] = { status: 'ok', data, columns: out.columns || [], meta: out.meta, truncated: !!out.truncated };
    } catch (e) { recordErr('load ' + id, e); sources[id] = { status: 'error', data: [], message: String(e) }; }
    calcCache = {};
    schedule();
  }

  const dash = {
    loader(id, spec) { loaders[id] = spec; },
    calc(id, spec) {
      // As in the real runtime: each input listed once.
      if (!spec || !Array.isArray(spec.inputs) || new Set(spec.inputs).size !== spec.inputs.length || typeof spec.fn !== 'function') {
        recordErr('calc ' + id, new Error('dash.calc takes an id and {inputs, fn, description}, with each source that fn reads in inputs, once.'));
        return;
      }
      calcs[id] = spec;
    },
    data(id) {
      if (calcs[id]) {
        if (id in calcCache) return calcCache[id];
        const ins = calcs[id].inputs.map((i) => dash.data(i));
        const bad = ins.find((d) => d.status !== 'ok');
        if (bad) return { status: bad.status === 'missing' ? 'error' : bad.status, data: null, refreshing: false, truncated: false };
        let res;
        try { res = { status: 'ok', data: calcs[id].fn(...ins.map((d) => d.data)), refreshing: false, truncated: false }; }
        catch (e) { recordErr('calc ' + id, e); res = { status: 'error', data: null, message: String(e) }; }
        calcCache[id] = res;
        return res;
      }
      if (!sources[id]) { loadSource(id); }
      const s = sources[id];
      return { status: s.status, data: s.data, columns: s.columns, meta: s.meta, truncated: !!s.truncated, refreshing: false, message: s.message };
    },
    draw(name, fn) {
      if (fn === undefined) { runDraw(name); return; }
      draws[name] = typeof fn === 'function' ? { update: fn } : fn;
    },
    onData(fn) { onDatas.push(fn); try { fn(); } catch (e) { recordErr('onData', e); } },
    params() { return { ...params }; },
    setParams(p) { for (const [k, v] of Object.entries(p)) { if (v === null || v === undefined) delete params[k]; else params[k] = v; } calcCache = {}; schedule(); },
    resetParams() { params = {}; calcCache = {}; schedule(); },
    setLink(name) { window.__harness.links.push(name); },
    refresh() {},
    colors: ['#2a78d6', '#e07b39', '#3a9e6f', '#9a5bd6', '#c94a6b', '#7a8a99', '#b59a2a', '#3aa6b8'],
  };
  window.dash = dash;
  window.claude = { use: async (n) => (n === 'user' ? { isOwner: async () => true, name: 'Harness' } : null) };

  const visible = (el) => { for (let n = el; n && n !== document.body; n = n.parentElement) if (n.hidden) return false; return true; };
  const nested = (el) => { for (let n = el.parentElement; n; n = n.parentElement) if (n.hasAttribute && n.hasAttribute('data-draw')) return true; return false; };
  const made = new WeakMap();
  function runDraw(name) {
    const spec = draws[name];
    if (!spec) return;
    document.querySelectorAll(`[data-draw="${CSS.escape(name)}"]`).forEach((el) => {
      if (!visible(el) || nested(el)) return;
      try {
        if (spec.mount && !made.has(el)) { el.replaceChildren(); made.set(el, spec.mount(el)); }
        if (spec.update) spec.update(el, made.get(el));
      } catch (e) { recordErr('draw ' + name, e); }
    });
  }
  // Writes outside a drawing while scripts, onData or drawings run: the real check reports them as stray_write.
  const ALLOWED = new Set(['class', 'style', 'hidden', 'open', 'disabled', 'checked', 'selected', 'value', 'tabindex']);
  const strayObs = new MutationObserver(() => {});
  strayObs.observe(document.documentElement, { childList: true, attributes: true, characterData: true, subtree: true });
  window.__harness.stray = [];
  const inDraw = (n) => { for (let e = n && n.nodeType === 1 ? n : n && n.parentElement; e; e = e.parentElement) if (e.hasAttribute('data-draw')) return true; return false; };
  const checkStray = (where) => {
    const root = document.getElementById('dash-root');
    for (const m of strayObs.takeRecords()) {
      if (!root || !root.contains(m.target) || m.target === root) continue;
      if (m.type === 'attributes' && (ALLOWED.has(m.attributeName) || m.attributeName.startsWith('aria-'))) continue;
      if (inDraw(m.target)) continue;
      const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      const near = el && (el.id || el.closest('[id]')?.id) || (el && el.tagName);
      const what = `${where}: ${m.type}${m.attributeName ? ' ' + m.attributeName : ''} at #${near}`;
      if (!window.__harness.stray.includes(what)) window.__harness.stray.push(what);
    }
  };
  window.__harnessCheckStray = checkStray;
  function runAll() {
    if (running) return; running = true;
    strayObs.takeRecords();
    try {
      for (const fn of onDatas) { try { fn(); } catch (e) { recordErr('onData', e); } }
      const names = new Set([...document.querySelectorAll('[data-draw]')].map((n) => n.dataset.draw));
      for (const n of names) runDraw(n);
      if (window.__harnessBooted) for (const n of names) if (!draws[n]) window.__harness.marksBad.push('no drawing for ' + n);
    } finally { checkStray('run'); running = false; }
  }
  function schedule() { if (scheduled) return; scheduled = true; setTimeout(() => { scheduled = false; runAll(); }, 30); }
  window.__harnessRunAll = runAll;
  window.__harnessSchedule = schedule;
  window.addEventListener('error', (e) => recordErr('window', e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => recordErr('promise', e.reason));
  // Draw again when something holding a drawing is shown or hidden (a tab, a section). Not for other
  // elements, such as a tooltip, and not when hidden is set to the value it already had: a drawing that
  // does either would otherwise start a redraw that never ends.
  const holdsDrawing = (el) => el.nodeType === 1 && (el.matches('[data-draw]') || !!el.querySelector('[data-draw]'));
  const flipped = (m) => (m.oldValue !== null) !== m.target.hasAttribute('hidden');
  new MutationObserver((ms) => { if (ms.some((m) => flipped(m) && holdsDrawing(m.target))) schedule(); })
    .observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['hidden'], attributeOldValue: true });
  window.addEventListener('resize', schedule);

  // Mount the stored page: styles, markup, then each script in its own scope, in order.
  window.__harnessBoot = async (pageBase) => {
    const html = await (await fetch(pageBase + 'index.html')).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const root = document.getElementById('dash-root');
    const scripts = [];
    const take = (parent) => {
      for (const n of [...parent.childNodes]) {
        if (n.nodeType === 1 && n.tagName === 'SCRIPT') { scripts.push(n); n.remove(); }
        else if (n.nodeType === 1) take(n);
      }
    };
    take(doc.head); take(doc.body);
    for (const n of [...doc.head.children]) {
      if (n.tagName === 'STYLE') document.head.appendChild(n.cloneNode(true));
      if (n.tagName === 'LINK' && n.rel === 'stylesheet') { const s = document.createElement('style'); s.textContent = await (await fetch(pageBase + n.getAttribute('href'))).text(); document.head.appendChild(s); }
    }
    for (const n of [...doc.body.querySelectorAll('link[rel=stylesheet], style')]) {
      if (n.tagName === 'STYLE') document.head.appendChild(n.cloneNode(true));
      else { const s = document.createElement('style'); s.textContent = await (await fetch(pageBase + n.getAttribute('href'))).text(); document.head.appendChild(s); }
      n.remove();
    }
    root.replaceChildren(...[...doc.body.childNodes].map((n) => document.importNode(n, true)));
    strayObs.takeRecords();
    for (const s of scripts) {
      let code = s.getAttribute('src') ? await (await fetch(pageBase + s.getAttribute('src'))).text() : s.textContent;
      const el = document.createElement('script');
      el.textContent = `try { (() => {\n${code}\n})(); } catch (e) { window.__harness.errors.push('script: ' + (e.stack || e)); }`;
      document.body.appendChild(el);
      checkStray('script ' + (s.getAttribute('src') || 'inline'));
    }
    window.__harnessBooted = true;
    runAll();
  };
})();
