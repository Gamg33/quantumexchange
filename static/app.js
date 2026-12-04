'use strict';
const $ = id => document.getElementById(id);
const fmt = n => Number(n).toLocaleString(undefined, {maximumFractionDigits: 0});
const fmt2 = n => Number(n).toLocaleString(undefined, {maximumFractionDigits: 2});
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const TRUST = {high: 'fresh', medium: 'recent', low: 'old'};
const badge = c => `<span class="badge c-${esc(c)}">${esc(TRUST[c] || c)}</span>`;

// Common cargo ships so new players don't need to know their SCU. Editable; your own fleet is listed first.
const PRESETS = [['Avenger Titan', 8], ['Cutlass Black', 46], ['Freelancer', 66], ['Freelancer MAX', 120],
  ['Constellation Taurus', 174], ['Caterpillar', 576], ['C2 Hercules', 696], ['Hull C', 4608]];

let market = [], history = [], flags = {}, moves = [], selectedRoute = null;
const isIllegal = name => !!flags[name]?.is_illegal;
const isOre = r => r.kind === 'raw' || !!flags[r.commodity]?.is_mineral;
const ctag = (name, kind) => `${esc(name)}${kind === 'raw' ? '<span class="tagsm">raw ore</span>' : ''}${isIllegal(name) ? '<span class="tagsm illegal" title="Restricted in some jurisdictions">illegal</span>' : ''}`;

// ---------- local storage (per browser) ----------
function load(k, fallback = []) { try { const v = JSON.parse(localStorage.getItem('qex:' + k)); return v ?? fallback; } catch { return fallback; } }
function save(k, v) { try { localStorage.setItem('qex:' + k, JSON.stringify(v)); } catch {} }

// ---------- navigation ----------
const SECTIONS = {dashboard: 'Dashboard', markets: 'Markets', routes: 'Routes', mining: 'Mining', trends: 'Trends', fleet: 'Fleet & ledger', alerts: 'Alerts'};
for (const [id, title] of Object.entries(SECTIONS)) {
  const b = document.createElement('button');
  b.textContent = title; b.dataset.id = id; b.type = 'button';
  b.onclick = () => { location.hash = id; };
  $('nav').append(b);
}
function show() {
  const id = SECTIONS[location.hash.slice(1)] ? location.hash.slice(1) : 'dashboard';
  document.querySelectorAll('main section').forEach(s => s.classList.toggle('active', s.id === 'view-' + id));
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.id === id));
  window.scrollTo(0, 0);
  if (id === 'trends') draw();
  if (id === 'routes') calculate();
  if (id === 'mining') renderMining();
}
window.addEventListener('hashchange', show);

// ---------- plan inputs (shared by dashboard and routes) ----------
function shipOptions() {
  const mine = load('fleet');
  const opts = [];
  if (mine.length) opts.push(`<optgroup label="My ships">${mine.map((s, i) => `<option value="m${i}">${esc(s.name)} · ${esc(s.scu)} SCU</option>`).join('')}</optgroup>`);
  opts.push(`<optgroup label="Common ships">${PRESETS.map(([n, s], i) => `<option value="p${i}">${esc(n)} · ${s} SCU</option>`).join('')}</optgroup>`);
  opts.push('<option value="custom">Other (type cargo SCU)</option>');
  const prev = load('plan', {}).ship ?? 'p1';
  $('ship').innerHTML = opts.join('');
  $('ship').value = [...$('ship').options].some(o => o.value === prev) ? prev : 'p1';
}
function shipChosen() {
  const v = $('ship').value, mine = load('fleet');
  if (v.startsWith('m') && mine[+v.slice(1)]) return {scu: +mine[+v.slice(1)].scu, expense: +mine[+v.slice(1)].expense || 0};
  if (v.startsWith('p')) return {scu: PRESETS[+v.slice(1)][1], expense: null};
  return null;
}
function planInputs() {
  return {capacity: +$('capacity').value, budget: +$('budget').value, from: $('from').value,
    minutes: +$('minutes').value, cost: +$('cost').value, crew: +$('crew').value, minConf: $('minConf').value};
}
function savePlan() {
  save('plan', {ship: $('ship').value, capacity: $('capacity').value, budget: $('budget').value, from: $('from').value,
    minutes: $('minutes').value, cost: $('cost').value, crew: $('crew').value, minConf: $('minConf').value});
}
function restorePlan() {
  const p = load('plan', {});
  for (const k of ['capacity', 'budget', 'minutes', 'cost', 'crew', 'minConf']) if (p[k] != null && p[k] !== '') $(k).value = p[k];
  $('from').dataset.want = p.from || '';
}
$('ship').onchange = () => {
  const s = shipChosen();
  if (s) { $('capacity').value = s.scu; if (s.expense != null) $('cost').value = s.expense; }
  else $('capacity').focus();
  update();
};
for (const id of ['capacity', 'budget', 'from', 'minutes', 'cost', 'crew', 'minConf']) $(id).addEventListener('input', update);
$('plan').onsubmit = e => e.preventDefault();

function currentRoutes(minConf) {
  const p = planInputs();
  return routes(market, p.capacity, p.budget, p.minutes > 0 ? p.minutes : 45, p.cost >= 0 ? p.cost : 0, p.crew > 0 ? p.crew : 1, minConf || p.minConf, p.from);
}

// ---------- step-by-step plan ----------
function lookup(commodity, terminal) { return market.find(r => r.commodity === commodity && r.terminal === terminal) || {}; }
function planHTML(r) {
  const a = lookup(r.commodity, r.from), b = lookup(r.commodity, r.to);
  const sellTotal = r.scu * b.sell;
  return `<div class="headline"><div class="profit">+${fmt(r.profit)} <small>aUEC profit per run</small></div>
      <div class="facts"><span><b>${fmt2(r.roi)}%</b> return</span><span>Oldest price used: <b>${esc(ageLabel(r.oldest))}</b></span></div></div>
    <ol class="steps">
      <li><div>Fly to <b>${esc(r.from)}</b><span class="sub">${a.scu_buy ? `About ${fmt(a.scu_buy)} SCU reported in stock` : 'Stock not reported, check the terminal'}</span></div></li>
      <li><div>Buy <b>${fmt(r.scu)} SCU of ${esc(r.commodity)}</b>${isIllegal(r.commodity) ? ' <span class="tagsm illegal">illegal</span>' : ''} at ${fmt2(a.buy)} aUEC/SCU<span class="sub">Costs ${fmt(r.investment)} aUEC${r.scu < planInputs().capacity ? ` · your budget fills ${fmt(r.scu)} of ${fmt(planInputs().capacity)} SCU` : ''}</span></div></li>
      <li><div>Fly to <b>${esc(r.to)}</b> and sell at ${fmt2(b.sell)} aUEC/SCU<span class="sub">You get ${fmt(sellTotal)} aUEC back${r.profit < r.scu * (b.sell - a.buy) ? ', minus trip costs' : ''}</span></div></li>
    </ol>
    <p class="muted small">Prices are community reports. Check the terminal price before you buy.</p>`;
}
function emptyHTML(msg) { return `<div class="empty">${esc(msg)}</div>`; }

// ---------- dashboard ----------
function renderDashboard() {
  const list = currentRoutes();
  const best = list.slice().sort((a, b) => b.profit - a.profit);
  if (!market.length) {
    $('best').innerHTML = emptyHTML('Waiting for the first price update. This takes a minute after the server starts.');
    $('bestConf').innerHTML = '';
  } else if (!best.length) {
    $('best').innerHTML = emptyHTML(planInputs().from
      ? 'No profitable trade starting here with fresh prices. Try "Anywhere" or a bigger budget.'
      : 'No profitable trade with fresh prices for this ship and budget. Try a bigger budget, or include old prices on the Routes page.');
    $('bestConf').innerHTML = '';
  } else {
    $('best').innerHTML = planHTML(best[0]);
    $('bestConf').innerHTML = badge(best[0].confidence);
  }
  $('alternatives').innerHTML = best.slice(1, 6).map((r, i) =>
    `<li data-i="${i + 1}"><div class="what"><b>${ctag(r.commodity)}</b><span>${esc(r.from)} → ${esc(r.to)}</span></div><div class="amt">+${fmt(r.profit)}<br>${badge(r.confidence)}</div></li>`
  ).join('') || '<li class="muted">Nothing else yet.</li>';
  $('alternatives').querySelectorAll('li[data-i]').forEach(li => li.onclick = () => {
    $('best').innerHTML = planHTML(best[+li.dataset.i]); $('bestConf').innerHTML = badge(best[+li.dataset.i].confidence);
    $('best').scrollIntoView({behavior: 'smooth', block: 'nearest'});
  });

  const sp = spreads(market).slice(0, 10);
  $('spreadRows').innerHTML = sp.map(s => `<tr><td><b>${ctag(s.commodity)}</b></td><td>${esc(s.buyAt)}</td><td class="num">${fmt2(s.buy)}</td><td>${esc(s.sellAt)}</td><td class="num">${fmt2(s.sell)}</td><td class="num pos">+${fmt2(s.margin)} (${fmt2(s.pct)}%)</td></tr>`).join('')
    || `<tr><td colspan="6" class="muted">No price gaps with fresh prices yet.</td></tr>`;

  const mv = moves.slice(0, 6);
  $('movers').innerHTML = mv.map(m => `<li><div class="what"><b>${ctag(m.commodity, m.kind)}</b> <span>${m.side} price · ${m.terminals} terminal${m.terminals > 1 ? 's' : ''}</span></div><span class="${m.pct >= 0 ? 'up' : 'down'}">${m.pct >= 0 ? '▲' : '▼'} ${fmt2(Math.abs(m.pct))}%</span></li>`).join('')
    || '<li class="muted">Needs a day of price history. It builds up hourly.</li>';
  const ores = bestOres(market, isOre).slice(0, 4);
  $('minerTop').innerHTML = ores.map(o => `<li><div class="what"><b>${ctag(o.commodity, o.kind)}</b> <span>at ${esc(o.terminal)}</span></div><span class="up">${fmt2(o.price)}/SCU</span></li>`).join('')
    || '<li class="muted">No fresh ore prices yet.</li>';

  const counts = market.reduce((m, r) => (m[r.confidence] = (m[r.confidence] || 0) + 1, m), {});
  $('kPrices').textContent = fmt(market.length);
  $('kPricesSub').textContent = market.length ? `${fmt(counts.high || 0)} fresh, ${fmt(counts.medium || 0)} recent, ${fmt(counts.low || 0)} old` : '';
  const ledger = load('trade').reduce((s, r) => s + (+r.sell) - (+r.buy) - (+r.expense || 0), 0);
  $('kLedger').textContent = load('trade').length ? fmt(ledger) + ' aUEC' : '—';
}

// ---------- markets ----------
function price(v, out, avg) {
  if (!v) return '<span class="muted">—</span>';
  return fmt2(v) + (out ? ` <span class="flag" title="Unusual: more than 25% away from this terminal's average (${esc(fmt2(avg))})">⚠</span>` : '');
}
function renderMarket() {
  const q = $('search').value.toLowerCase(), hide = $('hideLow').checked, kind = $('kindFilter').value;
  const rows = market.filter(r => (!hide || r.confidence !== 'low') && (!kind || (r.kind || 'trade') === kind) && (r.commodity + ' ' + r.terminal).toLowerCase().includes(q)).slice(0, 500);
  $('marketRows').innerHTML = rows.map(r => `<tr><td><b>${ctag(r.commodity, r.kind)}</b></td><td>${esc(r.terminal)}</td><td class="num">${price(r.buy, r.buy_outlier, r.buy_avg)}</td><td class="num">${price(r.sell, r.sell_outlier, r.sell_avg)}</td><td title="${esc(r.modified ? new Date(r.modified * 1000).toLocaleString() : '')}">${esc(ageLabel(r.age))}</td><td>${badge(r.confidence)}</td></tr>`).join('')
    || `<tr><td colspan="6" class="muted">${market.length ? 'No matches.' : 'No market data yet.'}</td></tr>`;
}
$('search').oninput = renderMarket;
$('hideLow').onchange = renderMarket;
$('kindFilter').onchange = renderMarket;

// ---------- routes ----------
function calculate() {
  const list = currentRoutes();
  $('routeRows').innerHTML = list.map((r, i) => `<tr data-i="${i}"><td><b>${ctag(r.commodity)}</b></td><td>${esc(r.from)}</td><td>${esc(r.to)}</td><td class="num">${fmt(r.scu)}</td><td class="num">${fmt(r.investment)}</td><td class="num pos">+${fmt(r.profit)}</td><td class="num">${fmt(r.hour)}</td><td class="num">${fmt(r.share)}</td><td>${badge(r.confidence)}</td></tr>`).join('')
    || `<tr><td colspan="9" class="muted">No profitable routes with these settings.</td></tr>`;
  $('routeRows').querySelectorAll('tr[data-i]').forEach(tr => tr.onclick = () => {
    $('routeRows').querySelectorAll('tr').forEach(x => x.classList.remove('sel')); tr.classList.add('sel');
    selectedRoute = list[+tr.dataset.i];
    $('routePlan').innerHTML = `<div class="panel best">${planHTML(selectedRoute)}</div>`;
  });
  $('routePlan').innerHTML = '';
}

// ---------- mining ----------
function oreOptions() {
  const names = [...new Set(market.filter(r => isOre(r) && r.sell > 0).map(r => r.commodity))].sort();
  const want = $('ore').value || load('ore', '');
  $('ore').replaceChildren(...names.map(n => new Option(n, n)));
  if (names.includes(want)) $('ore').value = want;
  else if (names.length) $('ore').value = bestOres(market, isOre)[0]?.commodity || names[0];
}
function renderMining() {
  const ore = $('ore').value, scu = +$('oreScu').value, conf = $('oreConf').value;
  try { localStorage.setItem('qex:ore', JSON.stringify(ore)); } catch {}
  const spots = ore ? sellSpots(market, ore, scu, conf) : [];
  if (!ore) $('oreBest').innerHTML = emptyHTML('No ore prices yet.');
  else if (!spots.length) $('oreBest').innerHTML = emptyHTML('No place to sell this with fresh prices. Try "Include old prices".');
  else {
    const b = spots[0];
    $('oreBest').innerHTML = `<div class="ore-best"><div class="profit">${fmt(b.total)} <small>aUEC for ${fmt2(scu)} SCU</small></div>
      <div class="facts"><span>Sell at <b>${esc(b.terminal)}</b></span><span><b>${fmt2(b.price)}</b> aUEC/SCU</span><span>Reported <b>${esc(ageLabel(b.age))}</b></span>${badge(b.confidence)}</div></div>`;
  }
  $('oreSpots').innerHTML = spots.slice(1, 8).map(x => `<li><div class="what"><b>${esc(x.terminal)}</b><span>${fmt2(x.price)} aUEC/SCU · ${esc(ageLabel(x.age))}</span></div><div class="amt">${fmt(x.total)}<br><span class="vs">${fmt2((x.price / spots[0].price - 1) * 100)}% vs best</span></div></li>`).join('');
  const list = bestOres(market, isOre, conf);
  $('oreRows').innerHTML = list.map(o => `<tr data-c="${esc(o.commodity)}"><td><b>${esc(o.commodity)}</b>${isIllegal(o.commodity) ? '<span class="tagsm illegal">illegal</span>' : ''}</td><td>${o.kind === 'raw' ? 'Raw ore' : 'Refined'}</td><td class="num">${fmt2(o.price)}</td><td>${esc(o.terminal)}</td><td>${badge(o.confidence)}</td></tr>`).join('')
    || '<tr><td colspan="5" class="muted">No ore prices yet.</td></tr>';
  $('oreRows').querySelectorAll('tr[data-c]').forEach(tr => tr.onclick = () => { $('ore').value = tr.dataset.c; renderMining(); $('mineForm').scrollIntoView({behavior: 'smooth', block: 'nearest'}); });
}
for (const id of ['ore', 'oreScu', 'oreConf']) $(id).addEventListener('input', renderMining);
$('mineForm').onsubmit = e => e.preventDefault();

// ---------- trends ----------
function draw() {
  const c = $('chart'), ctx = c.getContext('2d'), rows = history.filter(r => r.commodity === $('commodity').value);
  const W = c.width, H = c.height, L = 70, R = 16, T = 16, B = 30;
  ctx.clearRect(0, 0, W, H);
  $('historyNote').textContent = rows.length < 2
    ? 'History builds up hourly from when the server started. At least two hours of data are needed.'
    : 'Average of fresh reports across all terminals each hour. Changes in which terminals report can move the line.';
  if (rows.length < 2) return;
  const vals = rows.flatMap(r => [r.buy, r.sell]).filter(v => v != null), min = Math.min(...vals), max = Math.max(...vals);
  const x = i => L + i / (rows.length - 1) * (W - L - R), y = v => H - B - (v - min) / (max - min || 1) * (H - T - B);
  ctx.strokeStyle = 'rgba(138,164,189,.15)'; ctx.lineWidth = 1; ctx.fillStyle = '#8aa4bd'; ctx.font = '12px system-ui';
  for (let g = 0; g <= 4; g++) { const v = min + (max - min) * g / 4, yy = y(v); ctx.beginPath(); ctx.moveTo(L, yy); ctx.lineTo(W - R, yy); ctx.stroke(); ctx.fillText(fmt(v), 4, yy + 4); }
  ctx.fillText(new Date(rows[0].bucket * 1000).toLocaleDateString(), L, H - 8);
  const end = new Date(rows.at(-1).bucket * 1000).toLocaleDateString(); ctx.fillText(end, W - R - ctx.measureText(end).width, H - 8);
  for (const [key, color] of [['buy', '#4fe3e0'], ['sell', '#f5b54a']]) {
    ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.beginPath(); let started = false;
    rows.forEach((r, i) => { if (r[key] == null) { started = false; return; } started ? ctx.lineTo(x(i), y(r[key])) : ctx.moveTo(x(i), y(r[key])); started = true; });
    ctx.stroke();
  }
}
$('commodity').onchange = draw;

// ---------- fleet & ledger ----------
function cardList(k, render) {
  const root = $(k + 'Rows'); root.replaceChildren();
  load(k).forEach((r, i) => {
    const d = document.createElement('div'); d.className = 'card';
    const info = document.createElement('div'); info.innerHTML = render(r);
    const b = document.createElement('button'); b.className = 'ghost small'; b.type = 'button'; b.textContent = 'Remove';
    b.onclick = () => { const v = load(k); v.splice(i, 1); save(k, v); localRender(); update(); };
    d.append(info, b); root.append(d);
  });
  if (!root.children.length) root.innerHTML = '<div class="muted small">Nothing here yet.</div>';
}
function localRender() {
  cardList('fleet', r => `<b>${esc(r.name)}</b><div class="meta">${esc(r.scu)} SCU · ${fmt(r.expense || 0)} aUEC costs per trip</div>`);
  cardList('trade', r => { const net = (+r.sell) - (+r.buy) - (+r.expense || 0); return `<b>${esc(r.name)}</b><div class="meta">Paid ${fmt(r.buy)} · sold ${fmt(r.sell)} · <span class="${net >= 0 ? 'pos' : ''}">net ${fmt(net)} aUEC</span></div>`; });
  const total = load('trade').reduce((s, r) => s + (+r.sell) - (+r.buy) - (+r.expense || 0), 0);
  $('total').textContent = load('trade').length ? `Total net profit: ${fmt(total)} aUEC` : '';
  cardList('alert', r => {
    const hits = priceHits(r);
    return `<b>${esc(r.name)}</b> · ${r.kind === 'buy' ? 'buy at or below' : 'sell at or above'} ${fmt2(r.threshold)}<div class="meta">${hits.length ? `<span class="pos">Now at ${hits.length} terminal${hits.length > 1 ? 's' : ''}: ${esc(hits.slice(0, 3).map(x => x.terminal).join(', '))}</span>` : 'Not right now'}</div>`;
  });
  shipOptions();
}
for (const k of ['fleet', 'trade', 'alert']) {
  $(k + 'Form').onsubmit = e => { e.preventDefault(); save(k, [...load(k), Object.fromEntries(new FormData(e.target))]); e.target.reset(); localRender(); update(); };
}

// ---------- alerts ----------
function priceHits(r) {
  return market.filter(x => x.confidence !== 'low' && x.commodity.toLowerCase() === String(r.name).toLowerCase() && x[r.kind] > 0 && (r.kind === 'buy' ? x.buy <= +r.threshold : x.sell >= +r.threshold));
}
let notified = new Set();
function checkAlerts() {
  const big = +load('big', 0), best = currentRoutes('medium').sort((a, b) => b.profit - a.profit)[0];
  const bigHit = big > 0 && best && best.profit >= big;
  $('bigThreshold').value = big || '';
  $('bigStatus').innerHTML = !big ? '<span class="muted">No threshold set.</span>'
    : bigHit ? `<span class="pos">Firing: ${esc(best.commodity)} ${esc(best.from)} → ${esc(best.to)} makes ${fmt(best.profit)} aUEC.</span>`
    : `<span class="muted">Best run right now makes ${best ? fmt(best.profit) : 0} aUEC, below your ${fmt(big)}.</span>`;
  const priceFiring = load('alert').filter(r => priceHits(r).length);
  const firing = priceFiring.length + (bigHit ? 1 : 0);
  $('kAlerts').textContent = load('alert').length || big ? fmt(firing) : '—';
  $('kAlertsSub').textContent = load('alert').length || big ? (bigHit ? 'Big money run available!' : firing ? 'See the Alerts tab' : 'Nothing right now') : 'Set one up on the Alerts tab';
  if (bigHit && 'Notification' in window && Notification.permission === 'granted') {
    const key = `${best.commodity}|${best.from}|${best.to}`;
    if (!notified.has(key)) { notified.add(key); new Notification('Quantum Exchange: big money run', {body: `${best.commodity}: ${best.from} → ${best.to}, +${fmt(best.profit)} aUEC`}); }
  }
}
$('bigForm').onsubmit = e => { e.preventDefault(); save('big', +$('bigThreshold').value || 0); checkAlerts(); };
$('notifyBtn').onclick = () => { if ('Notification' in window) Notification.requestPermission().then(checkAlerts); };
if (!('Notification' in window)) $('notifyBtn').hidden = true;

// ---------- data ----------
function update() { savePlan(); renderDashboard(); renderMarket(); if ($('view-routes').classList.contains('active')) calculate(); checkAlerts(); }
function setStatus(m) {
  const pill = $('status');
  pill.className = 'pill ' + (m.sync === 'ok' ? 'ok' : m.sync === 'stale' ? 'stale' : 'down');
  pill.textContent = m.updated ? `Prices updated ${ageLabel(Math.floor(Date.now() / 1000) - m.updated)}` : 'Waiting for first update';
  pill.title = m.updated ? 'Last pulled from UEX: ' + new Date(m.updated * 1000).toLocaleString() : '';
  $('kFresh').textContent = m.sync === 'ok' ? 'Live' : m.sync === 'stale' ? 'Behind' : 'Waiting';
  $('kFreshSub').textContent = m.updated ? 'Synced ' + ageLabel(Math.floor(Date.now() / 1000) - m.updated) + ' · hourly' : '';
  const c = m.confidence || {};
  $('quality').textContent = m.rows.length ? `${fmt(m.rows.length)} prices · ${fmt(c.high || 0)} fresh, ${fmt(c.medium || 0)} recent, ${fmt(c.low || 0)} old` + (m.rejected ? ` · ${m.rejected} bad reports ignored` : '') : '';
  const warn = m.sync === 'stale' ? 'Price updates are behind, so prices may be older than they look' + (m.last_error ? ` (last error: ${m.last_error})` : '') + '.' : '';
  $('banner').textContent = warn; $('banner').classList.toggle('show', !!warn);
}
async function refresh() {
  try {
    const [m, h] = await Promise.all(['/api/market', '/api/history'].map(async url => { const r = await fetch(url); if (!r.ok) throw Error('API error'); return r.json(); }));
    market = m.rows; history = h; flags = m.commodities || {}; moves = m.movers || []; setStatus(m); oreOptions();
    const commodities = [...new Set(market.map(r => r.commodity))].sort();
    const old = $('commodity').value;
    $('commodity').replaceChildren(...commodities.map(x => new Option(x, x))); if (old) $('commodity').value = old;
    $('commodityList').replaceChildren(...commodities.map(x => new Option(x)));
    const terminals = [...new Set(market.filter(r => r.buy > 0).map(r => r.terminal))].sort();
    const want = $('from').value || $('from').dataset.want || '';
    $('from').replaceChildren(new Option('Anywhere', ''), ...terminals.map(t => new Option(t, t)));
    $('from').value = terminals.includes(want) ? want : '';
    update(); draw(); localRender(); renderMining();
  } catch (e) {
    $('status').className = 'pill down'; $('status').textContent = 'Can\'t reach server · retrying';
  }
}

restorePlan(); localRender(); show(); refresh(); setInterval(refresh, 60000);
