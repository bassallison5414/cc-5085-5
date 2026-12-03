import { cellOf, key } from './geometry.js';

export function checkSingleStep(sim) {
  const problems = [];
  for (const item of sim.items.values()) {
    const byTick = new Map();
    for (const ev of item.trail) {
      const n = byTick.get(ev.tick) || 0;
      byTick.set(ev.tick, n + 1);
    }
    for (const [tick, n] of byTick) {
      if (tick === 0) continue;
      if (n > 1) problems.push(`item ${item.id} has ${n} events at tick ${tick}`);
    }
  }
  for (const snap of sim.snapshots) {
    const seen = new Set();
    for (const mv of snap.moves) {
      if (seen.has(mv.itemId)) problems.push(`item ${mv.itemId} moved twice at tick ${snap.tick}`);
      seen.add(mv.itemId);
    }
  }
  return {
    ok: problems.length === 0,
    name: 'same-item-at-most-one-step-per-tick',
    detail: problems.length === 0 ? '每件每拍至多一次位移' : problems.join('; '),
  };
}

export function checkOwnership(sim) {
  const problems = [];
  for (const snap of sim.snapshots) {
    const owners = new Map();
    for (const [cell, occ] of Object.entries(snap.occupancy)) {
      if (owners.has(occ.itemId)) {
        problems.push(`tick ${snap.tick}: item ${occ.itemId} occupies ${owners.get(occ.itemId)} and ${cell}`);
      }
      owners.set(occ.itemId, cell);
      if (occ.junction) {
        if (occ.beltId !== null) problems.push(`tick ${snap.tick}: junction item has beltId`);
      } else {
        const slots = snap.belts[occ.beltId];
        if (occ.stranded) {
          const rec = sim.removedBelts.get(occ.beltId);
          if (!rec || rec.slots[occ.index] !== occ.itemId) {
            problems.push(`tick ${snap.tick}: stranded cell ${cell} mismatch on ${occ.beltId}[${occ.index}]`);
          }
        } else if (!slots || slots[occ.index]?.itemId !== occ.itemId) {
          problems.push(`tick ${snap.tick}: cell ${cell} ownership mismatch on ${occ.beltId}[${occ.index}]`);
        }
      }
    }
  }
  return {
    ok: problems.length === 0,
    name: 'one-owner-per-cell',
    detail: problems.length === 0 ? '每格唯一持有者，与带槽位一致' : problems.slice(0, 4).join('; '),
  };
}

export function checkBlockageContiguity(sim) {
  const problems = [];
  for (const snap of sim.snapshots) {
    for (const branchId of [sim.topo.junction.branchA, sim.topo.junction.branchB]) {
      const belt = sim.config.belts.find((b) => b.id === branchId);
      if (!belt) continue;
      const slots = snap.belts[belt.id];
      if (!slots) continue;
      let head = -1;
      for (let i = slots.length - 1; i >= 0; i--) {
        if (slots[i]) { head = i; break; }
      }
      if (head === -1) continue;
      let start = head;
      while (start > 0 && slots[start - 1]) start -= 1;
      for (let i = start; i <= head; i++) {
        if (!slots[i]) problems.push(`tick ${snap.tick}: ${belt.id} wave has gap at ${i}`);
      }
      if (start > 0 && slots[start - 1]) {
        problems.push(`tick ${snap.tick}: ${belt.id} wave start ${start} not after an empty cell`);
      }
      if (start === head) {
        const c = cellOf(belt, head);
        const nextKey = key(c.x + (belt.dir === 'E' ? 1 : belt.dir === 'W' ? -1 : 0), c.y + (belt.dir === 'S' ? 1 : belt.dir === 'N' ? -1 : 0));
        if (snap.occupancy[nextKey] && snap.occupancy[nextKey].itemId === slots[head]) {
          problems.push(`tick ${snap.tick}: ${belt.id} head item also downstream`);
        }
      }
    }
  }
  return {
    ok: problems.length === 0,
    name: 'blockage-wave-matches-ownership',
    detail: problems.length === 0 ? '堵塞波连续，波头与格点所有权对应' : problems.slice(0, 4).join('; '),
  };
}

export function checkFairRotation(sim) {
  const problems = [];
  const aId = sim.topo.junction.branchA;
  const bId = sim.topo.junction.branchB;
  const branchOf = (id) => (id === aId ? 'A' : 'B');
  const grants = sim.grantColorSequence();
  const rotationTicks = sim.log.spikes.filter((s) => s.kind === 'rotation').map((s) => s.tick);
  for (let i = 1; i < grants.length; i++) {
    const g1 = grants[i - 1];
    const g2 = grants[i];
    if (branchOf(g1.branch) === branchOf(g2.branch)) {
      if (rotationTicks.some((t) => t > g1.tick && t <= g2.tick)) continue;
      const other = g1.branch === aId ? bId : aId;
      let readyBetween = false;
      for (const snap of sim.snapshots) {
        if (snap.tick <= g1.tick || snap.tick > g2.tick) continue;
        const rep = snap.arbitration?.branches.find((b) => b.branchId === other);
        if (rep && !rep.removed && rep.waitReason === 'ready') readyBetween = true;
      }
      if (readyBetween) {
        problems.push(`tick ${g2.tick}: ${branchOf(g1.branch)} granted twice while ${branchOf(other)} had a head`);
      }
    }
  }
  for (const snap of sim.snapshots) {
    for (const g of snap.grants) {
      const expected = g.branch === aId ? bId : aId;
      const got = g.cursorAfter ?? null;
      if (got !== expected) {
        problems.push(`tick ${snap.tick}: cursor ${got} not flipped to ${expected} after grant`);
      }
    }
  }
  return {
    ok: problems.length === 0,
    name: 'fair-rotation-between-ready-branches',
    detail: problems.length === 0 ? '两路都有头件时获准严格轮转' : problems.slice(0, 4).join('; '),
  };
}

export function checkRetrieval(removal, retrieved) {
  const problems = [];
  const strandedIds = new Set(removal.stranded.map((s) => s.itemId));
  for (const r of retrieved) {
    if (!strandedIds.has(r.itemId)) problems.push(`retrieved ${r.itemId} was not stranded on ${r.beltId}`);
    if (r.hadCrossed) problems.push(`retrieved ${r.itemId} had already crossed the handover cell`);
    if (r.beltId !== removal.beltId) problems.push(`retrieved ${r.itemId} from wrong belt ${r.beltId}`);
  }
  const missed = removal.stranded.filter((s) => !s.hadCrossed && !retrieved.some((r) => r.itemId === s.itemId));
  for (const m of missed) problems.push(`un-crossed ${m.itemId} not retrievable`);
  return {
    ok: problems.length === 0,
    name: 'un-crossed-items-returnable-from-pulled-belt',
    detail: problems.length === 0
      ? `拔带 ${removal.beltId}：${retrieved.length} 件未过交接点，全部由原带取回`
      : problems.join('; '),
  };
}

export function compareRuns(runA, runB) {
  const len = Math.min(runA.snapshots.length, runB.snapshots.length);
  for (let i = 0; i < len; i++) {
    const sa = runA.snapshots[i];
    const sb = runB.snapshots[i];
    if (!sameCells(sa.occupancyColors, sb.occupancyColors) || sa.rotation !== sb.rotation) {
      const cells = new Set([...Object.keys(sa.occupancyColors), ...Object.keys(sb.occupancyColors)]);
      const changes = [];
      for (const cell of cells) {
        const ref = sa.occupancyColors[cell] ?? null;
        const cur = sb.occupancyColors[cell] ?? null;
        if (ref !== cur) changes.push({ cell, reference: ref, current: cur });
      }
      return {
        divergent: true,
        tick: sa.tick,
        changes,
        reference: describe(sa),
        current: describe(sb),
        rotation: { reference: sa.rotation, current: sb.rotation },
      };
    }
  }
  return { divergent: false, tick: null, changes: [], reference: null, current: null };
}

function sameCells(a, b) {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i] || a[ka[i]] !== b[ka[i]]) return false;
  }
  return true;
}

function describe(snap) {
  const parts = Object.entries(snap.occupancyColors).map(([cell, color]) => `${cell}:${color}`);
  return `${parts.length ? parts.join(' ') : '(empty)'} rot=${snap.rotation}`;
}

export function checkConservation(sim) {
  const problems = [];
  const seen = new Map();
  const claim = (id, where) => {
    if (seen.has(id)) problems.push(`item ${id} counted twice (${seen.get(id)} + ${where})`);
    seen.set(id, where);
  };
  for (const id of sim.items.keys()) claim(id, 'live');
  for (const id of sim.delivered.keys()) claim(id, 'delivered');
  for (const id of sim.recycler.keys()) claim(id, 'recycler');
  for (const id of sim.delivered.keys()) {
    if (sim.recycler.has(id)) problems.push(`item ${id} delivered yet re-collected by recycler (回收箱重收)`);
  }
  for (const id of sim.everCreated) {
    if (!seen.has(id)) problems.push(`item ${id} vanished: neither live, delivered, nor in recycler`);
  }
  return {
    ok: problems.length === 0,
    name: 'item-conservation-no-double-collect',
    detail: problems.length === 0
      ? `物料守恒：在册 ${sim.items.size} + 已交付 ${sim.delivered.size} + 回收箱 ${sim.recycler.size} = 已创建 ${sim.everCreated.size}，回收箱不重收`
      : problems.slice(0, 4).join('; '),
  };
}

export function checkTransferCredentials(sim) {
  const problems = [];
  for (const cred of sim.transfers.values()) {
    if (cred.status === 'in-flight') {
      if (sim.junction.slot !== cred.itemId) problems.push(`in-flight ${cred.itemId} not at junction`);
    } else if (cred.status === 'cancelled') {
      if (!sim.recycler.has(cred.itemId)) problems.push(`cancelled ${cred.itemId} not in recycler`);
      if (sim.delivered.has(cred.itemId)) problems.push(`cancelled ${cred.itemId} also delivered`);
    } else if (cred.status === 'completed') {
      const onOut = sim.items.get(cred.itemId)?.beltId === sim.topo.out.id;
      if (!onOut && !sim.delivered.has(cred.itemId)) {
        problems.push(`completed ${cred.itemId} neither on out belt nor delivered`);
      }
    }
  }
  return {
    ok: problems.length === 0,
    name: 'transfer-credential-exactly-one-fate',
    detail: problems.length === 0
      ? '转移凭据：在途驻汇入口、取消入回收箱、完成上出口带，每件去向唯一'
      : problems.slice(0, 4).join('; '),
  };
}

export function checkLedgerReplay(sim) {
  const problems = [];
  const beltById = new Map(sim.config.belts.map((b) => [b.id, b]));
  const open = sim.ledger.find((e) => e.kind === 'open');
  if (!open) return { ok: false, name: 'ledger-replays-occupancy', detail: '缺少开工记录' };
  const pos = new Map();
  for (const p of open.placements) {
    const c = cellOf(beltById.get(p.beltId), p.index);
    pos.set(p.itemId, { type: 'cell', key: key(c.x, c.y) });
  }
  const byTick = new Map();
  for (const e of sim.ledger) {
    if (e.kind === 'open') continue;
    if (!byTick.has(e.tick)) byTick.set(e.tick, []);
    byTick.get(e.tick).push(e);
  }
  const lastSnapByTick = new Map();
  for (const snap of sim.snapshots) lastSnapByTick.set(snap.tick, snap);
  const ticks = [...lastSnapByTick.keys()].sort((a, b) => a - b);
  for (const tick of ticks) {
    for (const e of byTick.get(tick) || []) {
      if (e.kind === 'spawn' || e.kind === 'shift' || e.kind === 'exit') {
        const idx = e.kind === 'spawn' ? e.index : e.toIndex;
        const c = cellOf(beltById.get(e.beltId), idx);
        pos.set(e.itemId, { type: 'cell', key: key(c.x, c.y) });
      } else if (e.kind === 'grant') {
        pos.set(e.itemId, { type: 'junction' });
      } else if (e.kind === 'sink') {
        pos.set(e.itemId, { type: 'sink' });
      } else if (e.kind === 'retrieve' || e.kind === 'cancel') {
        pos.set(e.itemId, { type: 'recycler' });
      }
    }
    const expected = new Map();
    for (const [itemId, p] of pos) {
      if (p.type === 'cell') expected.set(p.key, itemId);
      else if (p.type === 'junction') expected.set(key(sim.junction.x, sim.junction.y), itemId);
    }
    const snap = lastSnapByTick.get(tick);
    const actual = new Map(Object.entries(snap.occupancy).map(([cell, occ]) => [cell, occ.itemId]));
    if (expected.size !== actual.size) {
      problems.push(`tick ${snap.tick}: ledger predicts ${expected.size} occupied cells, snapshot has ${actual.size}`);
      continue;
    }
    for (const [cell, itemId] of expected) {
      if (actual.get(cell) !== itemId) {
        problems.push(`tick ${snap.tick}: cell ${cell} ledger=${itemId} snapshot=${actual.get(cell) ?? 'empty'}`);
      }
    }
  }
  return {
    ok: problems.length === 0,
    name: 'ledger-replays-occupancy',
    detail: problems.length === 0
      ? '逐批账目自开工记录重放，逐拍占格图完全吻合'
      : problems.slice(0, 4).join('; '),
  };
}

export function runChecks(sim) {
  return [
    checkSingleStep(sim),
    checkOwnership(sim),
    checkBlockageContiguity(sim),
    checkFairRotation(sim),
    checkConservation(sim),
    checkTransferCredentials(sim),
    checkLedgerReplay(sim),
  ];
}
