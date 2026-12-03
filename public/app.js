import { Sim } from '../src/sim.js';
import { DIRECTIONS, PALETTE, cellOf } from '../src/geometry.js';
import { runChecks, checkRetrieval } from '../src/verify.js';

const state = {
  config: null,
  sim: null,
  timer: null,
  playing: false,
  speed: 1,
  pulls: [],
  branchRemoved: null,
  retrieved: null,
};

const el = (id) => document.getElementById(id);

async function boot() {
  const res = await fetch('/api/examples');
  const list = await res.json();
  for (const ex of list) {
    const opt = document.createElement('option');
    opt.value = ex.id;
    opt.textContent = ex.id;
    el('example').append(opt);
  }
  el('example').value = 'small-01';
  await load('small-01');
  bindControls();
  renderLegend();
  window.__sandbox = state;
}

async function load(id) {
  stop();
  const res = await fetch(`/examples/${id}.json`);
  state.config = await res.json();
  state.pulls = [];
  state.branchRemoved = null;
  state.retrieved = null;
  newSim();
  renderAll();
}

function newSim() {
  state.sim = new Sim(state.config);
  state.speed = 1;
  el('speed').value = '1';
}

function bindControls() {
  el('example').addEventListener('change', (e) => load(e.target.value));
  el('play').addEventListener('click', togglePlay);
  el('step').addEventListener('click', () => { stop(); stepOnce(); });
  el('reset').addEventListener('click', () => { stop(); newSim(); state.pulls = []; state.branchRemoved = null; state.retrieved = null; renderAll(); });
  el('rotate').addEventListener('click', () => {
    state.sim.setRotation(state.sim.rotation === 0 ? 1 : 0);
    renderAll();
  });
  el('speed').addEventListener('change', (e) => {
    state.speed = Number(e.target.value);
  });
  el('pull').addEventListener('click', () => {
    const target = state.sim.topo.junction.branchA;
    const result = state.sim.removeBelt(target);
    state.branchRemoved = result;
    state.pulls.push(result);
    renderAll();
  });
  el('retrieve').addEventListener('click', () => {
    const back = state.sim.retrieveFromRemoved();
    state.retrieved = back;
    renderAll();
  });
  el('board').addEventListener('keydown', (e) => {
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    if (e.key === 'ArrowRight') { e.preventDefault(); stop(); stepOnce(); }
  });
  el('board').addEventListener('click', (e) => {
    const rect = el('board').getBoundingClientRect();
    const cfg = state.config;
    const scaleX = el('board').width / rect.width;
    const scaleY = el('board').height / rect.height;
    const gx = Math.floor(((e.clientX - rect.left) * scaleX) / cellPx().w);
    const gy = Math.floor(((e.clientY - rect.top) * scaleY) / cellPx().h);
    if (gx === cfg.junction.x && gy === cfg.junction.y) {
      state.sim.setRotation(state.sim.rotation === 0 ? 1 : 0);
      renderAll();
    }
  });
}

function cellPx() {
  const g = state.config.grid;
  return { w: el('board').width / g.width, h: el('board').height / g.height };
}

function togglePlay() {
  if (state.playing) { stop(); return; }
  state.playing = true;
  el('play').textContent = '⏸ 暂停';
  state.timer = setInterval(() => {
    if (state.speed > 1) {
      for (let i = 0; i < state.speed - 1; i++) stepOnce(true);
    }
    stepOnce();
  }, 520);
}

function stop() {
  state.playing = false;
  el('play').textContent = '▶ 播放';
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
}

function stepOnce(silent) {
  state.sim.step();
  if (!silent) renderAll();
}

function renderAll() {
  renderBoard();
  renderHud();
  renderTicklog();
  renderGrants();
  renderVerify();
  renderLedger();
}

function renderLegend() {
  el('legend').innerHTML = Object.entries(PALETTE)
    .map(([name, color]) => `<span><i class="sw" style="background:${color}"></i>${name}</span>`)
    .join('');
}

function renderBoard() {
  const canvas = el('board');
  const ctx = canvas.getContext('2d');
  const cfg = state.config;
  const g = cfg.grid;
  const px = cellPx();
  const snap = state.sim.snapshots[state.sim.snapshots.length - 1];
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const beltCells = new Map();
  for (const belt of cfg.belts) {
    for (let i = 0; i < belt.length; i++) {
      const c = cellOf(belt, i);
      beltCells.set(`${c.x},${c.y}`, { belt, i });
    }
  }

  for (let y = 0; y < g.height; y++) {
    for (let x = 0; x < g.width; x++) {
      const cx = x * px.w;
      const cy = y * px.h;
      const hit = beltCells.get(`${x},${y}`);
      const isJ = x === cfg.junction.x && y === cfg.junction.y;
      ctx.fillStyle = isJ ? '#243247' : hit ? '#1a2029' : '#12161d';
      ctx.fillRect(cx + 1, cy + 1, px.w - 2, px.h - 2);
      ctx.strokeStyle = isJ ? '#e0b34c' : hit ? '#2a3543' : '#161b22';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx + 1.5, cy + 1.5, px.w - 3, px.h - 3);
      if (hit) {
        const d = DIRECTIONS[hit.belt.dir];
        ctx.strokeStyle = '#36445a';
        ctx.beginPath();
        const midX = cx + px.w / 2;
        const midY = cy + px.h / 2;
        ctx.moveTo(midX - d.dx * px.w * 0.28, midY - d.dy * px.h * 0.28);
        ctx.lineTo(midX + d.dx * px.w * 0.28, midY + d.dy * px.h * 0.28);
        ctx.stroke();
      }
      if (isJ) drawJunction(ctx, cx, cy, px);
    }
  }

  for (const [cellKey, occ] of Object.entries(snap.occupancy)) {
    const [x, y] = cellKey.split(',').map(Number);
    const cx = x * px.w;
    const cy = y * px.h;
    const r = Math.min(px.w, px.h) * 0.3;
    ctx.beginPath();
    ctx.arc(cx + px.w / 2, cy + px.h / 2, r, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE[occ.color] || '#888';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.stroke();
    if (occ.junction) {
      ctx.beginPath();
      ctx.arc(cx + px.w / 2, cy + px.h / 2, r + 5, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffd479';
      ctx.stroke();
    }
    if (occ.stranded) {
      ctx.beginPath();
      ctx.setLineDash([4, 3]);
      ctx.arc(cx + px.w / 2, cy + px.h / 2, r + 5, 0, Math.PI * 2);
      ctx.strokeStyle = '#ff6b6b';
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  ctx.fillStyle = '#8ea0b8';
  ctx.font = '11px ui-monospace, monospace';
  for (const belt of cfg.belts) {
    const cells = belt.dir === 'E' || belt.dir === 'W'
      ? [cellOf(belt, 0), cellOf(belt, belt.length - 1)]
      : [cellOf(belt, 0), cellOf(belt, belt.length - 1)];
    const c = cells[0];
    const label = belt.role === 'in' ? `${belt.id}·in` : `${belt.id}·out`;
    if (belt.role === 'in') {
      ctx.fillText(label, c.x * px.w + 4, c.y * px.h + 12);
    }
  }

  if (state.branchRemoved) {
    const removed = state.branchRemoved;
    const belt = state.config.belts.find((b) => b.id === removed.beltId);
    if (belt) {
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = '#ff6b6b';
      for (let i = 0; i < belt.length; i++) {
        const c = cellOf(belt, i);
        ctx.strokeRect(c.x * px.w + 2, c.y * px.h + 2, px.w - 4, px.h - 4);
      }
      ctx.setLineDash([]);
    }
  }
}

function drawJunction(ctx, cx, cy, px) {
  const r = state.sim.rotation;
  ctx.strokeStyle = '#e0b34c';
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (r === 0) {
    ctx.moveTo(cx + 4, cy + px.h / 2);
    ctx.lineTo(cx + px.w - 4, cy + px.h / 2);
    ctx.moveTo(cx + px.w / 2, cy + px.h - 4);
    ctx.lineTo(cx + px.w / 2, cy + px.h / 2);
  } else {
    ctx.moveTo(cx + px.w / 2, cy + 4);
    ctx.lineTo(cx + px.w / 2, cy + px.h - 4);
    ctx.moveTo(cx + 4, cy + px.h / 2);
    ctx.lineTo(cx + px.w / 2, cy + px.h / 2);
  }
  ctx.stroke();
  ctx.fillStyle = '#e0b34c';
  ctx.font = '10px monospace';
  ctx.fillText(r === 0 ? '直通A' : '直通B', cx + 4, cy + px.h - 4);
}

function renderHud() {
  const sim = state.sim;
  const snap = sim.snapshots[sim.snapshots.length - 1];
  const arb = snap.arbitration;
  el('tick').textContent = String(sim.tick);
  el('gate').textContent = arb && arb.gateOpen ? '开' : '关';
  el('cursor').textContent = sim.junction.cursor ? sim.branchKey(sim.junction.cursor) : (sim.rotation === 0 ? 'A' : 'B');
  el('room').textContent = arb && arb.outRoom ? '是' : '否';
  el('delivered').textContent = String(sim.delivered.size);
  el('recycler').textContent = String(sim.recycler.size);
  el('rot-label').textContent = sim.rotation === 0 ? '旋转：水平直通 A' : '旋转：垂直直通 B';
  el('note').textContent = state.branchRemoved
    ? `已拔带 ${state.branchRemoved.beltId}（t${state.branchRemoved.tick}）` +
      (state.branchRemoved.cancelled
        ? `；在途交接 ${state.branchRemoved.cancelled.itemId} 的凭据已取消，物料入回收箱`
        : '；未过交接点的物料留在原带，点“取回”收入回收箱') + '。'
    : '点击岔口或按“旋转岔口”切换通行方向；速度下拉即调传送间隔。';
}

function renderTicklog() {
  const tbody = el('ticklog').querySelector('tbody');
  const sim = state.sim;
  const rows = sim.snapshots.slice(-18).map((snap) => {
    const arb = snap.arbitration;
    const a = arb?.branches.find((b) => b.branchKey === 'A');
    const b = arb?.branches.find((b) => b.branchKey === 'B');
    const grant = snap.grants.map((g) => `${g.color}/${g.branchKey}`).join(',') || '—';
    const reason = arb ? arb.branches.map((x) => `${x.branchKey}:${x.waitReason}`).join(' ') : '';
    return { tick: snap.tick, a: a?.headColor ?? '—', b: b?.headColor ?? '—', grant, reason, cur: snap.tick === sim.tick };
  });
  tbody.innerHTML = rows.map((r) => `<tr class="${r.cur ? 'cur' : ''}"><td>${r.tick}</td><td>${colorDot(r.a)}</td><td>${colorDot(r.b)}</td><td>${r.grant}</td><td>${r.reason}</td></tr>`).join('');
}

function colorDot(color) {
  if (!color || color === '—') return '—';
  return `<i class="sw" style="background:${PALETTE[color]};display:inline-block;border-radius:50%"></i>${color}`;
}

function renderGrants() {
  const seq = state.sim.grantColorSequence();
  el('grants').innerHTML = seq.length
    ? seq.map((g) => `<span class="chip"><span class="dot" style="background:${PALETTE[g.color]}"></span>t${g.tick} ${g.color}·${g.branch === state.sim.topo.junction.branchA ? 'A' : 'B'}</span>`).join('')
    : '<span class="badge">尚无获准记录</span>';
  el('divergence').textContent = divergenceText(seq);
}

function divergenceText(seq) {
  if (!seq.length) return '尚无记录。逐拍观察 A/B 支路获准颜色的交替即可看出分岔。';
  const branches = seq.map((g) => (g.branch === state.sim.topo.junction.branchA ? 'A' : 'B'));
  const firstAlt = branches.findIndex((b, i) => i > 0 && b !== branches[i - 1]);
  if (firstAlt === -1) return `序列从 t${seq[0].tick} 起一直由 ${branches[0]} 支路获准，尚未交替。`;
  return `局面自 t${seq[firstAlt].tick} 起与上一拍分岔：交替 ${branches[firstAlt - 1]}→${branches[firstAlt]}（${seq[firstAlt].color}）。`;
}

function renderVerify() {
  const sim = state.sim;
  const checks = [];
  for (const c of runChecks(sim)) {
    checks.push({ ok: c.ok, label: labelFor(c.name), detail: c.detail });
  }
  checks.push({
    ok: true,
    label: `当前岔口直通支路 = ${sim.rotation === 0 ? 'A' : 'B'}`,
    detail: `${sim.rotation === 0 ? '水平直通：A 直行，B 转弯' : '垂直直通：B 直行，A 转弯'}；点击岔口或按钮可切换`,
  });
  if (state.retrieved && state.branchRemoved) {
    const c = checkRetrieval(state.branchRemoved, state.retrieved);
    checks.push({ ok: c.ok, label: '拔带同拍：未过交接点物料可由原带取回', detail: c.detail });
  }
  el('verify').innerHTML = checks.map((c) => `<div class="badge" style="display:block;margin-bottom:6px;border-color:${c.ok ? 'var(--ok)' : 'var(--bad)'}">${c.ok ? '✔' : '✘'} ${c.label}<br><span style="color:var(--muted)">${escapeHtml(String(c.detail))}</span></div>`).join('');
}

function labelFor(name) {
  return {
    'same-item-at-most-one-step-per-tick': '同一物件每拍最多前进一步',
    'one-owner-per-cell': '每格唯一持有者，与带槽位一致',
    'blockage-wave-matches-ownership': '堵塞波与所有权逐格对应',
    'fair-rotation-between-ready-branches': '两路都有头件时获准公平轮转',
    'item-conservation-no-double-collect': '物料守恒，回收箱不重收',
    'transfer-credential-exactly-one-fate': '转移凭据每件去向唯一',
    'ledger-replays-occupancy': '逐批账目重放逐拍占格图',
  }[name] || name;
}

function renderLedger() {
  const sim = state.sim;
  const open = sim.ledger.find((e) => e.kind === 'open');
  el('ledger-open').textContent = open
    ? `开工记录（t0）：${open.placements.map((p) => `${p.itemId}@${p.beltId}[${p.index}]`).join(' ') || '空载开工'}；此后每拍占格图的变化都可由下表账目解释。`
    : '';
  const ticks = [];
  for (let t = sim.tick; t >= 0 && ticks.length < 10; t--) {
    const expl = sim.explainOccupancy(t);
    if (expl && (expl.entries.length || expl.changes.length)) ticks.push(expl);
  }
  const tbody = el('ledger').querySelector('tbody');
  tbody.innerHTML = ticks.map((expl) => {
    const entries = expl.entries.map((e) => `${e.kind}${e.itemId ? `:${e.itemId}` : ''}`).join(' ') || '—';
    const changes = expl.changes.map((c) => `${c.cell} ${c.from ?? '·'}→${c.to ?? '·'}`).join('；') || '—';
    return `<tr class="${expl.tick === sim.tick ? 'cur' : ''}"><td>${expl.tick}</td><td>${entries}</td><td>${changes}</td></tr>`;
  }).join('');
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

boot().catch((err) => {
  el('err').textContent = String(err);
});
