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
        if (!slots || slots[occ.index]?.itemId !== occ.itemId) {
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
  for (let i = 1; i < grants.length; i++) {
    const g1 = grants[i - 1];
    const g2 = grants[i];
    if (branchOf(g1.branch) === branchOf(g2.branch)) {
      const other = g1.branch === aId ? bId : aId;
      const otherBelt = sim.config.belts.find((b) => b.id === other);
      const otherHeadCell = cellOf(otherBelt, otherBelt.length - 1);
      const otherKey = key(otherHeadCell.x, otherHeadCell.y);
      let readyBetween = false;
      for (const snap of sim.snapshots) {
        if (snap.tick > g1.tick && snap.tick <= g2.tick && snap.occupancy[otherKey]) readyBetween = true;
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

export function runChecks(sim) {
  return [
    checkSingleStep(sim),
    checkOwnership(sim),
    checkBlockageContiguity(sim),
    checkFairRotation(sim),
  ];
}
