import * as engine from './engine.js';
import * as botModule from './bots.js';

const $ = (id) => document.getElementById(id);
const pick = (...xs) => xs.find((x) => x !== undefined && x !== null);
const allBots = pick(botModule.builtInBots, botModule.builtinBots, botModule.BUILTIN_BOTS, botModule.bots, botModule.default) || [];
const botMap = Object.fromEntries(allBots.map((b) => [b.id, b]));
const botLabel = (bot) => bot ? `${bot.name || bot.id} · v${bot.version || '1.0'}` : 'Unknown bot';
const botId = (botOrId) => typeof botOrId === 'string' ? botOrId : botOrId?.id;
const asBot = (id) => botMap[id] || allBots.find((b) => b.id === id) || (id ? { id, name: id, version: 'imported' } : allBots[0]);

let currentLog = null;
let arenaLog = null;
let arenaCursor = 0;
let replayLog = null;
let replayCursor = 0;
let playTimer = null;
let playMode = null;
let notice = null;

function showNotice(message) {
  notice?.remove();
  notice = document.createElement('div');
  notice.className = 'notice';
  notice.textContent = message;
  const active = document.querySelector('.view.active');
  active?.prepend(notice);
  setTimeout(() => { if (notice) { notice.remove(); notice = null; } }, 4500);
}
function setStatus(message) { const el = $('global-status'); if (el) el.textContent = message; }
function safeSeed(id) { const n = Number($(id)?.value); return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0; }
function displayHash(log) { return pick(log?.hash, log?.shortHash, log?.logHash, engine.hashDuelLog?.(log)) || '—'; }
function botIdsFromLog(log) {
  const raw = pick(log?.botIds, log?.bots, log?.botPair, log?.players);
  if (Array.isArray(raw)) return raw.map((x) => botId(x));
  return [pick(log?.botA, log?.seat1, log?.firstBot), pick(log?.botB, log?.seat2, log?.secondBot)].map(botId);
}
function legsOf(log) { return pick(log?.legs, log?.rounds, []) || []; }
function recordsOf(log) {
  const legs = legsOf(log);
  const out = [];
  legs.forEach((leg, legIndex) => {
    const rows = pick(leg?.orders, leg?.records, leg?.steps, []);
    rows.forEach((row, orderIndex) => out.push(normalizeRecord(row, leg, legIndex, orderIndex, log)));
  });
  // A few compatible engines expose a flat records array.
  if (!out.length && Array.isArray(log?.records)) log.records.forEach((r, i) => out.push(normalizeRecord(r, null, Math.floor(i / 30), i % 30, log)));
  return out;
}
function normalizeBid(value) {
  if (value && typeof value === 'object') return pick(value.bid, value.value, value.raw, value.amount, 0) || 0;
  return value == null ? 0 : Number(value) || 0;
}
function normalizeRecord(row = {}, leg, legIndex, index, log) {
  const order = pick(row.order, row, {});
  const bidsRaw = pick(row.bids, row.bidResults, row.offers, []);
  const bids = Array.isArray(bidsRaw) ? bidsRaw : [bidsRaw?.seat1 ?? row.bidA ?? row.seat1Bid, bidsRaw?.seat2 ?? row.bidB ?? row.seat2Bid];
  const winnerRaw = pick(row.winnerBotId, row.winnerId, row.winningBot, row.winner, row.result?.winner, null);
  const legSeats = pick(leg?.seatOrder, leg?.bots, leg?.botIds, (leg?.seat1BotId || leg?.seat2BotId) ? [leg.seat1BotId, leg.seat2BotId] : null);
  const seats = legSeats || botIdsFromLog(log);
  const winner = winnerRaw && typeof winnerRaw === 'object' ? botId(winnerRaw) : winnerRaw;
  const after = pick(row.after, row.afterState, row.stateAfter, {});
  const capacity = pick(row.capacityAfter, after.capacity, row.capacitiesAfter, []);
  const scores = pick(row.scoresAfter, after.scores, row.scoreAfter, []);
  const cap = Array.isArray(capacity) ? capacity : [pick(capacity?.seat1, capacity?.[seats?.[0]], capacity?.a, row.capacityA), pick(capacity?.seat2, capacity?.[seats?.[1]], capacity?.b, row.capacityB)];
  const score = Array.isArray(scores) ? scores : [pick(scores?.seat1, scores?.[seats?.[0]], scores?.a, row.scoreA), pick(scores?.seat2, scores?.[seats?.[1]], scores?.b, row.scoreB)];
  return {
    ...row,
    legIndex, orderIndex: pick(row.orderIndex, row.index, index),
    size: Number(pick(order.size, row.orderSize, row.size, 0)) || 0,
    ceiling: Number(pick(order.ceiling, row.priceCeiling, row.ceiling, 0)) || 0,
    bids: bids.map(normalizeBid),
    bidDetails: bids,
    winner: winner || null,
    explanation: pick(row.explanation, row.reason, row.outcome, 'No winner — both bots passed.'),
    capacities: cap,
    scores: score,
    seats: seats.length ? seats : botIdsFromLog(log),
  };
}
function duel(seed, a, b) {
  const fn = engine.runDuel || engine.playDuel || engine.simulateDuel || engine.run_duel;
  if (typeof fn !== 'function') throw new Error('Engine does not expose runDuel');
  // The engine contract is runDuel(seed, botA, botB); support the common object form too.
  let log;
  try { log = fn(seed, a, b); } catch (firstError) {
    try { log = fn({ seed, botA: a, botB: b, bots: [a, b] }); } catch (_) { throw firstError; }
  }
  if (!log || typeof log !== 'object') throw new Error('Engine returned an invalid duel log');
  return log;
}
function setCurrentLog(log) {
  currentLog = log;
  const hash = displayHash(log);
  $('developer-log-status').textContent = `Loaded ${botIdsFromLog(log).map((id) => asBot(id)?.name || id).join(' vs ')} · seed ${log.seed ?? '—'} · ${recordsOf(log).length} reveals`;
  $('developer-hash').textContent = hash;
  $('arena-hash').textContent = `hash ${hash}`;
  $('replay-hash').textContent = `hash ${hash}`;
}
function seedAndBotsFrom(log) {
  const ids = botIdsFromLog(log); return { seed: Number(log.seed) || 0, a: asBot(ids[0]), b: asBot(ids[1]) };
}
function renderScoreboard(log, cursor, targetId = 'arena-summary') {
  const el = $(targetId); if (!el) return;
  const records = recordsOf(log); const ids = botIdsFromLog(log); const a = asBot(ids[0]); const b = asBot(ids[1]);
  const at = records[Math.max(0, cursor - 1)];
  const totalA = pick(log?.totals?.[ids[0]], log?.totalScores?.[ids[0]], log?.finalScores?.[ids[0]], 0) || 0;
  const totalB = pick(log?.totals?.[ids[1]], log?.totalScores?.[ids[1]], log?.finalScores?.[ids[1]], 0) || 0;
  const running = (id) => {
    if (!at) return 0;
    const side = at.seats?.indexOf(id) >= 0 ? at.seats.indexOf(id) : ids.indexOf(id);
    const own = Number(at.scores?.[side]);
    return Number.isFinite(own) ? own : records.slice(0, cursor).reduce((sum, r) => {
      const rowSide = r.seats?.indexOf(id) >= 0 ? r.seats.indexOf(id) : ids.indexOf(id);
      return sum + (r.winner === id ? Math.max(0, (r.bids[rowSide] || 0) - 3 * r.size) : 0);
    }, 0);
  };
  const capacityFor = (id) => {
    const side = at?.seats?.indexOf(id) >= 0 ? at.seats.indexOf(id) : ids.indexOf(id);
    return Number.isFinite(Number(at?.capacities?.[side])) ? Number(at.capacities[side]) : 24;
  };
  const done = cursor >= records.length && records.length;
  const winnerText = done ? (totalA === totalB ? 'Draw' : totalA > totalB ? `${a?.name || ids[0]} wins` : `${b?.name || ids[1]} wins`) : 'live score';
  el.className = 'scoreboard panel';
  el.innerHTML = `<div class="bot-score"><h2>${escapeHtml(a?.name || ids[0] || 'Seat 1')}</h2><div class="score">${formatNumber(done ? totalA : running(ids[0]))}</div><div class="capacity">${capacityFor(ids[0])} capacity left · ${at?.seats?.indexOf(ids[0]) === 0 ? 'seat 1' : 'seat 2'}</div></div><div class="score-divider"><strong>${escapeHtml(winnerText)}</strong><span>${done ? 'final duel result' : `leg ${at ? at.legIndex + 1 : 1} · running`}</span></div><div class="bot-score"><h2>${escapeHtml(b?.name || ids[1] || 'Seat 2')}</h2><div class="score">${formatNumber(done ? totalB : running(ids[1]))}</div><div class="capacity">${capacityFor(ids[1])} capacity left · ${at?.seats?.indexOf(ids[1]) === 0 ? 'seat 1' : 'seat 2'}</div></div>`;
}
function renderOrder(log, cursor, targetId = 'arena-order', labels = {}) {
  const el = $(targetId); if (!el) return;
  const rows = recordsOf(log); const total = rows.length; const at = rows[Math.max(0, cursor - 1)];
  const ids = botIdsFromLog(log); const seatIds = at?.seats?.length ? at.seats : ids; const names = seatIds.map((id) => asBot(id)?.name || id || 'Bot');
  if (!at) {
    el.hidden = true;
    const prefix = labels.prefix || (targetId.startsWith('replay') ? 'replay' : 'arena');
    $(`${prefix}-progress-label`).textContent = `Order 0 / ${total || 60}`;
    $(`${prefix}-leg-label`).textContent = 'Ready';
    $(`${prefix}-progress`).style.width = '0%';
    return;
  }
  el.hidden = false;
  const legLabel = `Leg ${at.legIndex + 1} · order ${Number(at.orderIndex) + 1} of 30`;
  const bid = at.bids || [0, 0];
  const winner = at.winner ? (asBot(at.winner)?.name || at.winner) : 'No winner';
  el.innerHTML = `<article class="panel order-card"><div class="order-kicker">${escapeHtml(legLabel)}</div><h2>Order reveal</h2><div class="metrics"><div class="metric"><label>Capacity units</label><strong>${at.size}</strong></div><div class="metric"><label>Price ceiling</label><strong>${at.ceiling}</strong></div><div class="metric"><label>Clearing result</label><strong>${escapeHtml(winner)}</strong></div></div></article><article class="panel bid-card"><h3>Sealed bids · revealed</h3><div class="bid-row"><div class="bid-label">${escapeHtml(names[0])}<small>seat 1 · ${at.bidDetails?.[0]?.valid === false ? 'invalid' : 'valid or pass'}</small></div><div class="bid-value ${bid[0] ? '' : 'pass'}">${bid[0] || 'PASS'}</div></div><div class="bid-row"><div class="bid-label">${escapeHtml(names[1])}<small>seat 2 · ${at.bidDetails?.[1]?.valid === false ? 'invalid' : 'valid or pass'}</small></div><div class="bid-value ${bid[1] ? '' : 'pass'}">${bid[1] || 'PASS'}</div></div><div class="explanation"><strong>Why:</strong> ${escapeHtml(at.explanation)}</div></article>`;
  const prefix = labels.prefix || (targetId.startsWith('replay') ? 'replay' : 'arena');
  $(`${prefix}-progress-label`).textContent = `Order ${Math.min(cursor, total)} / ${total || 60}`;
  $(`${prefix}-leg-label`).textContent = at ? `Leg ${at.legIndex + 1} · ${at.seats?.join(' / ') || 'seat priority'}` : 'Ready';
  $(`${prefix}-progress`).style.width = `${total ? Math.min(100, cursor / total * 100) : 0}%`;
}
function renderArena() {
  if (!arenaLog) return;
  renderScoreboard(arenaLog, arenaCursor);
  renderOrder(arenaLog, arenaCursor);
  updateButtons('arena', arenaCursor, recordsOf(arenaLog).length);
}
function renderReplay() {
  if (!replayLog) return;
  renderScoreboard(replayLog, replayCursor, 'replay-content');
  const content = $('replay-content');
  if (content) { content.className = 'replay-content'; content.innerHTML = ''; const score = document.createElement('div'); score.id = 'replay-score'; score.className = 'scoreboard panel'; content.append(score); const order = document.createElement('div'); order.id = 'replay-order'; order.className = 'order-layout'; content.append(order); renderScoreboard(replayLog, replayCursor, 'replay-score'); renderOrder(replayLog, replayCursor, 'replay-order', { prefix: 'replay' }); }
  updateButtons('replay', replayCursor, recordsOf(replayLog).length);
}
function updateButtons(prefix, cursor, total) {
  $(`${prefix}-back`).disabled = cursor <= 0;
  $(`${prefix}-forward`).disabled = cursor >= total;
  $(`${prefix}-play`).innerHTML = playTimer && playMode === prefix ? '❚❚ <span>Pause</span>' : '▶ <span>Play</span>';
}
function step(which, delta) {
  const isArena = which === 'arena'; const log = isArena ? arenaLog : replayLog;
  if (!log) return;
  if (isArena) arenaCursor = Math.max(0, Math.min(recordsOf(log).length, arenaCursor + delta));
  else replayCursor = Math.max(0, Math.min(recordsOf(log).length, replayCursor + delta));
  isArena ? renderArena() : renderReplay();
}
function togglePlay(which) {
  const log = which === 'arena' ? arenaLog : replayLog;
  if (!log) return showNotice('Open a duel before pressing Play.');
  if (playTimer && playMode === which) { clearInterval(playTimer); playTimer = null; playMode = null; updateButtons(which, which === 'arena' ? arenaCursor : replayCursor, recordsOf(log).length); return; }
  if (playTimer) clearInterval(playTimer);
  playMode = which;
  playTimer = setInterval(() => {
    const cursor = which === 'arena' ? arenaCursor : replayCursor;
    if (cursor >= recordsOf(log).length) { clearInterval(playTimer); playTimer = null; playMode = null; updateButtons(which, cursor, recordsOf(log).length); return; }
    step(which, 1);
  }, 650);
  updateButtons(which, which === 'arena' ? arenaCursor : replayCursor, recordsOf(log).length);
}
function populateBotSelects() {
  const options = allBots.map((bot) => `<option value="${escapeHtml(bot.id)}">${escapeHtml(botLabel(bot))}</option>`).join('');
  ['arena-bot-a', 'replay-bot-a'].forEach((id) => { $(id).innerHTML = options; });
  ['arena-bot-b', 'replay-bot-b'].forEach((id) => { $(id).innerHTML = options; $(id).selectedIndex = Math.min(1, allBots.length - 1); });
  const versions = allBots.filter((b) => b.id.startsWith('taktik'));
  $('compare-x').innerHTML = versions.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(botLabel(b))}</option>`).join('');
  $('compare-y').innerHTML = versions.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(botLabel(b))}</option>`).join('');
  $('compare-y').selectedIndex = Math.min(1, versions.length - 1);
  $('compare-opponents').innerHTML = allBots.filter((b) => !b.id.startsWith('taktik')).map((b) => `<option value="${escapeHtml(b.id)}" selected>${escapeHtml(botLabel(b))}</option>`).join('');
}
function stopPlayback() {
  const mode = playMode;
  if (playTimer) clearInterval(playTimer);
  playTimer = null;
  playMode = null;
  if (mode) {
    const log = mode === 'arena' ? arenaLog : replayLog;
    updateButtons(mode, mode === 'arena' ? arenaCursor : replayCursor, log ? recordsOf(log).length : 0);
  }
}
function runArena() {
  stopPlayback();
  try {
    const a = asBot($('arena-bot-a').value), b = asBot($('arena-bot-b').value), seed = safeSeed('arena-seed');
    arenaLog = duel(seed, a, b); arenaCursor = 0; setCurrentLog(arenaLog); renderArena(); setStatus(`Duel ready · ${a.name} vs ${b.name}`); showNotice('Duel generated. Use Step forward to reveal the first order.');
  } catch (error) { showNotice(`Could not run duel: ${error.message}`); }
}
function openReplay(log = null) {
  stopPlayback();
  try {
    if (!log) log = duel(safeSeed('replay-seed'), asBot($('replay-bot-a').value), asBot($('replay-bot-b').value));
    replayLog = log; replayCursor = 0; const ids = botIdsFromLog(log); if (ids[0]) $('replay-bot-a').value = ids[0]; if (ids[1]) $('replay-bot-b').value = ids[1]; if (log.seed != null) $('replay-seed').value = log.seed; setCurrentLog(log); renderReplay(); setStatus(`Replay loaded · seed ${log.seed}`);
  } catch (error) { showNotice(`Could not open replay: ${error.message}`); }
}
function statsCards(items) { return items.map(([label, value]) => `<div class="stat-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong></div>`).join(''); }
function runLeague() {
  const ids = allBots.map((b) => b.id);
  try {
    const leagueFn = engine.runLeaderboard || engine.leaderboard || engine.buildLeaderboard;
    const league = typeof leagueFn === 'function' ? leagueFn({ bots: ids.map(asBot), seeds: [7100] }) : null;
    if (!league) throw new Error('Engine does not expose a leaderboard function');
    const rows = pick(league.rows, league.standings, []);
    const games = pick(league.matches?.length, league.games?.length, rows.reduce((max, row) => Math.max(max, Number(row.duels) || 0), 0) * .5, 0);
    $('leaderboard-table').innerHTML = rows.map((s, i) => `<div class="table-row"><span class="rank">${String(s.rank ?? i + 1).padStart(2, '0')}</span><span class="bot-name"><strong>${escapeHtml(asBot(s.id)?.name || s.name || s.id)}</strong><small>${escapeHtml(asBot(s.id)?.version || s.version || '')}</small></span><span>${s.wins ?? 0}</span><span>${s.draws ?? 0}</span><span>${s.losses ?? 0}</span><span class="points">${s.points ?? 0}</span><span>${Number(s.averageDuelScore ?? s.averageScore ?? 0).toFixed(1)}</span></div>`).join('');
    $('leaderboard-summary').innerHTML = statsCards([['Bots', ids.length], ['Duels played', games], ['Scoring', '3 W · 1 D']]); setStatus(`Leaderboard complete · ${games} duels`);
  } catch (error) { showNotice(`Could not run leaderboard: ${error.message}`); }
}
function totalsFromLog(log, ids = botIdsFromLog(log)) {
  const raw = pick(log?.totals, log?.totalScores, log?.finalScores);
  if (Array.isArray(raw)) return raw.map(Number);
  if (raw && typeof raw === 'object') return ids.map((id) => Number(raw[id]) || 0);
  const recs = recordsOf(log), scores = [0, 0]; recs.forEach((r) => { r.scores?.forEach?.((x, i) => { if (Number.isFinite(Number(x))) scores[i] = Math.max(scores[i], Number(x)); }); }); return scores;
}
function runCompare() {
  const x = asBot($('compare-x').value), y = asBot($('compare-y').value); const selected = [...$('compare-opponents').selectedOptions].map((o) => asBot(o.value)).filter(Boolean); const seeds = [1407, 3281, 90210]; let xPoints = 0, yPoints = 0, xWins = 0, yWins = 0, scoreDelta = 0, changed = [];
  try {
    selected.forEach((opponent, oi) => seeds.forEach((seed) => { const lx = duel(seed, x, opponent), ly = duel(seed, y, opponent); const tx = totalsFromLog(lx), ty = totalsFromLog(ly); const sx = tx[0] || 0, sy = ty[0] || 0; scoreDelta += sx - sy; if (sx > (tx[1] || 0)) xWins++; else if ((tx[1] || 0) > sx) yWins++; if (sx > (tx[1] || 0)) xPoints += 3; else if (sx === (tx[1] || 0)) xPoints++; if (sy > (ty[1] || 0)) yPoints += 3; else if (sy === (ty[1] || 0)) yPoints++; const rx = recordsOf(lx), ry = recordsOf(ly); rx.forEach((r, i) => { const xOutcome = r.winnerSeat ?? r.winner; const yOutcome = ry[i]?.winnerSeat ?? ry[i]?.winner; if (xOutcome !== yOutcome) changed.push({ seed, opponent, recordX: r, recordY: ry[i] }); }); }));
    $('compare-summary').innerHTML = statsCards([[`${x.name} points`, xPoints], [`${y.name} points`, yPoints], ['Score delta (X − Y)', scoreDelta > 0 ? `+${scoreDelta}` : scoreDelta]]);
    $('compare-table').innerHTML = changed.length ? changed.slice(0, 80).map((c) => `<div class="changed-order"><span class="order-no">seed ${c.seed}<small>order ${Number(c.recordX.orderIndex) + 1} · leg ${c.recordX.legIndex + 1}</small></span><span>${escapeHtml(c.opponent.name)}<small>${c.recordX.size} units · ceiling ${c.recordX.ceiling}</small></span><span class="winner-change">${escapeHtml(c.recordX.winner || 'pass')} → ${escapeHtml(c.recordY.winner || 'pass')}</span><span><small>X: ${c.recordX.bids.join(' / ')} · Y: ${c.recordY.bids.join(' / ')}</small></span></div>`).join('') : '<div class="table-placeholder">No order winners changed on these seeds.</div>';
    setStatus(`Comparison complete · ${changed.length} changed orders`);
  } catch (error) { showNotice(`Could not compare versions: ${error.message}`); }
}
function exportLog() {
  if (!currentLog) return showNotice('Run or open a duel before exporting.');
  const blob = new Blob([JSON.stringify(currentLog, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `botarena-${currentLog.seed ?? 'duel'}-${displayHash(currentLog)}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function importLog(event) {
  const file = event.target.files?.[0]; if (!file) return; const reader = new FileReader(); reader.onload = () => { try { const log = JSON.parse(reader.result); if (!log || typeof log !== 'object') throw new Error('JSON root must be an object'); openReplay(log); document.querySelector('[data-view="replay"]').click(); } catch (error) { showNotice(`Import failed: ${error.message}`); } }; reader.readAsText(file); event.target.value = '';
}
function navigate(view) { document.querySelectorAll('.tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.view === view)); document.querySelectorAll('.view').forEach((section) => section.classList.toggle('active', section.id === `view-${view}`)); }
function escapeHtml(value) { return String(value ?? '').replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[c]); }
function formatNumber(value) { return Number.isFinite(Number(value)) ? Number(value).toFixed(Number(value) % 1 ? 1 : 0) : '0'; }

document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => navigate(tab.dataset.view)));
$('run-arena').addEventListener('click', runArena); $('open-replay').addEventListener('click', () => openReplay()); $('run-leaderboard').addEventListener('click', runLeague); $('run-compare').addEventListener('click', runCompare); $('export-log').addEventListener('click', exportLog); $('import-log').addEventListener('change', importLog);
$('arena-back').addEventListener('click', () => step('arena', -1)); $('arena-forward').addEventListener('click', () => step('arena', 1)); $('arena-play').addEventListener('click', () => togglePlay('arena')); $('arena-pause').addEventListener('click', stopPlayback); $('replay-back').addEventListener('click', () => step('replay', -1)); $('replay-forward').addEventListener('click', () => step('replay', 1)); $('replay-play').addEventListener('click', () => togglePlay('replay')); $('replay-pause').addEventListener('click', stopPlayback);
populateBotSelects();
setStatus('Ready for a duel');
