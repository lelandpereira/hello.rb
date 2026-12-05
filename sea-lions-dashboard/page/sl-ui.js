// Sea Lions dashboard: tabs, what shows when, controls, sorting, the owner's refresh button and printing.
// Outside drawings this script only listens and sets hidden, class, value, checked, disabled and aria-*.

const root = document.getElementById('sl');

// ----- What shows when -----
// [data-when="a b !c"] shows when every named state holds; states come from the team summary.
// [data-when-player] and [data-empty-of] are read only while their tab is open, so hidden tabs load nothing.
const panelOpen = (el) => { const p = el.closest('[role="tabpanel"]'); return !p || !p.hidden; };
const applyStates = () => {
  const s = dash.data('teamSummary');
  const row = s.status === 'ok' && s.data[0] ? s.data[0] : null;
  const st = row ? {
    zero: row.gp === 0, played: row.gp > 0, fallback: !!row.fallback, next: !!row.nextText, sj: !!row.isSJ, current: !!row.current,
    small: row.gp > 0 && !!row.small, upcoming: row.remaining > 0, regressed: !!row.regressed,
  } : null;
  document.querySelectorAll('[data-when]').forEach((el) => {
    if (!st) return;
    el.hidden = !el.dataset.when.split(' ').every((k) => (k.startsWith('!') ? !st[k.slice(1)] : st[k]));
  });
  if (root) root.classList.toggle('is-regressed', !!(st && st.regressed));

  const playerEls = [...document.querySelectorAll('[data-when-player]')];
  if (playerEls.length && panelOpen(playerEls[0])) {
    const pl = dash.data('playerList');
    const who = pl.status === 'ok' ? pl.data.find((x) => x.showing) : null;
    const ps = who ? { skater: who.group !== 'G', goalie: who.group === 'G', played: !!who.played, unplayed: !who.played } : null;
    playerEls.forEach((el) => { if (ps) el.hidden = !el.dataset.whenPlayer.split(' ').every((k) => ps[k]); });
  }
  document.querySelectorAll('[data-empty-of]').forEach((el) => {
    if (!panelOpen(el)) return;
    const d = dash.data(el.dataset.emptyOf);
    el.hidden = !(d.status === 'ok' && Array.isArray(d.data) && d.data.length === 0);
  });
  const off = document.getElementById('offmap-note');
  if (off && panelOpen(off)) {
    const d = dash.data('shotSummary');
    off.hidden = !(d.status === 'ok' && d.data[0] && d.data[0].offMap > 0);
  }

  // Controls that aren't drawings follow the filters (but never while someone is using them).
  const p = dash.params();
  const setVal = (id, v) => { const el = document.getElementById(id); if (el && document.activeElement !== el) el.value = v; };
  const reg = document.getElementById('regress-toggle');
  if (reg) reg.checked = !!p.regress;
  setVal('min-line', String(Number(p.minLine) || 0));
  setVal('shot-side', p.shotSide === 'against' ? 'against' : 'for');
  setVal('shot-strength', String(p.shotStrength || 'all'));
};
dash.onData(applyStates);

// ----- Controls -----
document.getElementById('regress-toggle')?.addEventListener('change', (e) => dash.setParams({ regress: e.target.checked }));
const minLine = document.getElementById('min-line');
if (minLine) {
  minLine.addEventListener('input', () => dash.setParams({ minLine: Number(minLine.value) }));
  minLine.addEventListener('change', () => dash.setParams({ minLine: Number(minLine.value) }));
}
document.getElementById('shot-side')?.addEventListener('change', (e) => dash.setParams({ shotSide: e.target.value }));
document.getElementById('shot-strength')?.addEventListener('change', (e) => dash.setParams({ shotStrength: e.target.value }));

// ----- Sorting the skater table -----
document.querySelectorAll('.sl-sortable thead th[data-sort]').forEach((th) => {
  th.tabIndex = 0;
  const sortBy = () => {
    const key = th.dataset.field;
    const kind = th.dataset.sort;
    const dir = SL.sort.key === key ? -SL.sort.dir : (kind === 'text' ? 1 : -1);
    SL.sort = { key, dir, kind };
    th.closest('thead').querySelectorAll('th').forEach((h) => h.removeAttribute('aria-sort'));
    th.setAttribute('aria-sort', dir > 0 ? 'ascending' : 'descending');
    dash.draw('skaterBody');
  };
  th.addEventListener('click', sortBy);
  th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sortBy(); } });
});

// ----- Tabs: one view at a time; the open tab is kept in the link -----
const tabs = [...document.querySelectorAll('.sl-nav [role="tab"]')];
const panelOf = (tab) => document.getElementById(tab.getAttribute('aria-controls'));
const openTab = (tab, opts = {}) => {
  if (!tab) return;
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    const p = panelOf(t);
    if (p) p.hidden = !on;
  }
  const panel = panelOf(tab);
  if (!panel) return;
  applyStates();
  [...new Set([...panel.querySelectorAll('[data-draw]')].map((n) => n.dataset.draw))].forEach((n) => dash.draw(n));
  if (opts.link !== false) { try { dash.setLink(panel.id); } catch (err) { /* links are optional */ } }
  if (opts.focus) tab.focus();
};
SL.openTab = (id) => openTab(tabs.find((t) => t.getAttribute('aria-controls') === id));
tabs.forEach((t, i) => {
  t.addEventListener('click', () => openTab(t));
  t.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const next = e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs[tabs.length - 1] : tabs[(i + step + tabs.length) % tabs.length];
    openTab(next, { focus: true });
  });
});
if (location.hash.length > 1) {
  const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
  const tab = target ? tabs.find((t) => panelOf(t)?.contains(target)) : null;
  if (tab) openTab(tab, { link: false });
}

// ----- Printing: every tab on a page of its own, and the definitions open -----
let printState = null;
window.addEventListener('beforeprint', () => {
  if (printState) return;
  const defs = document.getElementById('definitions');
  printState = { hidden: tabs.map((t) => panelOf(t)?.hidden), defs: defs ? defs.open : false };
  tabs.forEach((t) => { const p = panelOf(t); if (p) p.hidden = false; });
  if (defs) defs.open = true;
  applyStates();
});
window.addEventListener('afterprint', () => {
  if (!printState) return;
  tabs.forEach((t, i) => { const p = panelOf(t); if (p) p.hidden = printState.hidden[i]; });
  const defs = document.getElementById('definitions');
  if (defs) defs.open = printState.defs;
  printState = null;
});

// ----- Refresh data: starts the owner's "Sea Lions dashboard daily refresh" scheduled task -----
// The trigger id is filled in once the owner approves the task; until then the button stays hidden.
const REFRESH = { server: 'Claude Code Remote', tool: 'fire_trigger', input: { trigger_id: '' } };
const REFRESH_LOCK_MS = 5 * 60 * 1000; // one press per 5 minutes, so a run isn't started twice
const refreshMsg = (which, detail) => {
  document.querySelectorAll('[data-refresh-msg]').forEach((m) => { m.hidden = m.dataset.refreshMsg !== which; });
  SL.refreshDetail = detail || '';
  document.querySelectorAll('[data-refresh-detail]').forEach((d) => { d.hidden = !SL.refreshDetail; });
  dash.draw('refreshDetail');
};
const refreshToolMissing = async (mcp) => {
  try {
    const { servers } = await mcp.listTools(REFRESH.server);
    const s = (servers || []).find((x) => x.server === REFRESH.server);
    return !!s && s.tools.length > 0 && !s.tools.some((t) => t.name === REFRESH.tool);
  } catch (e) { return false; }
};
const lastRefresh = () => { try { return Number(localStorage.getItem('sl-refresh-at')) || 0; } catch (e) { return 0; } };
const lockRefresh = (btn, at) => {
  const wait = at + REFRESH_LOCK_MS - Date.now();
  if (wait <= 0) return;
  btn.disabled = true;
  setTimeout(() => { btn.disabled = false; }, wait);
};
(async () => {
  const btn = document.getElementById('refresh-btn');
  if (!btn || !REFRESH.input.trigger_id) return;
  const [user, mcp] = await Promise.all([claude.use('user'), claude.use('mcp')]);
  const owner = user ? await user.isOwner().catch(() => false) : false;
  if (!owner || !mcp) return;
  btn.hidden = false;
  lockRefresh(btn, lastRefresh());
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    refreshMsg('starting');
    try {
      await mcp.callTool(REFRESH.server, REFRESH.tool, REFRESH.input, { cache: false });
      const now = Date.now();
      try { localStorage.setItem('sl-refresh-at', String(now)); } catch (e) { /* only a convenience */ }
      refreshMsg('running');
      lockRefresh(btn, now);
    } catch (err) {
      const code = (err && err.code) || '';
      const detail = [code || 'no error code', err && err.message ? String(err.message).slice(0, 300) : ''].filter(Boolean).join(': ');
      if (code === 'not_in_manifest' || code === 'consent_required') refreshMsg('consent', detail);
      else if (code === 'needs_reauth') refreshMsg('reauth', detail);
      else if (['server_not_connected', 'selection_required', 'server_not_found', 'not_granted', 'capability_disabled', 'capability_removed', 'blocked_by_policy', 'approval_required'].includes(code)) refreshMsg('missing', detail);
      else if (code === 'tool_error' || code === 'bad_request' || code === 'transform_error') refreshMsg((await refreshToolMissing(mcp)) ? 'notool' : 'failed', detail);
      else refreshMsg('unsure', detail);
      if (code === 'server_unavailable' || code === 'upstream_error' || !code) lockRefresh(btn, Date.now());
      else btn.disabled = false;
    }
  });
})();
