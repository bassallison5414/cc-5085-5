import { cellOf, key } from './geometry.js';

export function traceOf(sim) {
  return sim.snapshots.map((s) => ({
    tick: s.tick,
    junction: s.junction,
    rotation: s.rotation,
    cursor: s.cursor,
    occupancy: Object.entries(s.occupancy)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([cell, v]) => ({ cell, color: v.color, itemId: v.itemId, beltId: v.beltId, index: v.index })),
    grants: s.grants.map((g) => ({ color: g.color, branchKey: g.branchKey, branch: g.branch, straight: g.straight })),
    moves: s.moves,
    sinks: s.sinks,
    arbitration: s.arbitration
      ? {
          rotation: s.arbitration.rotation,
          gateOpen: s.arbitration.gateOpen,
          junctionBusy: s.arbitration.junctionBusy,
          outRoom: s.arbitration.outRoom,
          outDue: s.arbitration.outDue,
          branches: s.arbitration.branches.map((b) => ({
            branchKey: b.branchKey,
            headColor: b.headColor,
            due: b.due,
            waitReason: b.waitReason,
            forwardReservation: b.forwardReservation,
            vacancyBehind: b.vacancyBehind,
          })),
        }
      : null,
  }));
}

export function occupancyAt(sim, tick) {
  const snap = sim.snapshotAt(tick);
  if (!snap) throw new Error(`no snapshot at tick ${tick}`);
  const cells = new Set();
  for (const belt of sim.config.belts) {
    for (let i = 0; i < belt.length; i++) {
      const c = cellOf(belt, i);
      cells.add(key(c.x, c.y));
    }
  }
  cells.add(key(sim.config.junction.x, sim.config.junction.y));
  const rows = [];
  const g = sim.config.grid;
  for (let y = 0; y < g.height; y++) {
    let row = '';
    for (let x = 0; x < g.width; x++) {
      const hit = snap.occupancy[`${x},${y}`];
      if (!hit) row += cells.has(`${x},${y}`) ? '-' : '.';
      else row += hit.stranded ? hit.color[0] : hit.color[0].toUpperCase();
    }
    rows.push(row);
  }
  return { tick, rows };
}
