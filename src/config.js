import { DIRECTIONS, PALETTE, clone, cellOf, nextFromHead, key } from './geometry.js';

export const ACTIVE_INTERVALS = new Set([1, 2, 3]);
export const GATE_INTERVALS = new Set([1, 2, 3]);
export const SINK_INTERVALS = new Set([0, 1, 2, 3]);

export function normalizeConfig(raw) {
  const cfg = clone(raw);
  if (!cfg || typeof cfg !== 'object') throw new Error('config: object required');
  if (!cfg.id) throw new Error('config: id required');
  const junction = cfg.junction || {};
  cfg.junction = {
    x: junction.x,
    y: junction.y,
    branchA: junction.branchA,
    branchB: junction.branchB,
    out: junction.out,
    outDir: junction.outDir,
    rotation: junction.rotation ?? 0,
    gateEvery: junction.gateEvery ?? 1,
  };
  cfg.belts = (cfg.belts || []).map((belt) => ({
    ...belt,
    interval: belt.interval ?? 1,
    phase: belt.phase ?? 0,
    source: belt.source
      ? {
          every: belt.source.every ?? 2,
          offset: belt.source.offset ?? 0,
          colors: [...belt.source.colors],
        }
      : null,
  }));
  cfg.items = (cfg.items || []).map((item) => ({ ...item }));
  cfg.sinkEvery = cfg.sinkEvery ?? 1;
  cfg.maxTicks = cfg.maxTicks ?? 40;
  return cfg;
}

export function validateConfig(raw) {
  const cfg = normalizeConfig(raw);
  const grid = cfg.grid;
  if (!grid || !Number.isInteger(grid.width) || !Number.isInteger(grid.height)) {
    throw new Error('config: grid { width, height } required');
  }
  if (grid.width < 4 || grid.height < 3) throw new Error('config: grid too small');
  const j = cfg.junction;
  if (!Number.isInteger(j.x) || !Number.isInteger(j.y)) throw new Error('config: junction x/y required');
  if (![0, 1].includes(j.rotation)) throw new Error('config: rotation must be 0|1');
  if (!GATE_INTERVALS.has(j.gateEvery)) throw new Error('config: gateEvery must be 1..3');
  if (!SINK_INTERVALS.has(cfg.sinkEvery)) throw new Error('config: sinkEvery must be 0..3');
  if (!DIRECTIONS[j.outDir]) throw new Error('config: outDir invalid');
  if (!Number.isInteger(cfg.maxTicks) || cfg.maxTicks < 1) throw new Error('config: maxTicks must be positive');

  const beltById = new Map();
  const occupied = new Map();
  for (const belt of cfg.belts) {
    if (!belt.id) throw new Error('config: belt id required');
    if (beltById.has(belt.id)) throw new Error(`config: duplicate belt ${belt.id}`);
    if (!DIRECTIONS[belt.dir]) throw new Error(`config: belt ${belt.id} bad dir`);
    if (!Number.isInteger(belt.length) || belt.length < 1) throw new Error(`config: belt ${belt.id} bad length`);
    if (!ACTIVE_INTERVALS.has(belt.interval)) throw new Error(`config: belt ${belt.id} interval 1..3`);
    if (!Number.isInteger(belt.phase) || belt.phase < 0 || belt.phase >= belt.interval) {
      throw new Error(`config: belt ${belt.id} phase 0..interval-1`);
    }
    if (belt.role !== 'in' && belt.role !== 'out') throw new Error(`config: belt ${belt.id} role in|out`);
    for (let i = 0; i < belt.length; i++) {
      const c = cellOf(belt, i);
      if (c.x < 0 || c.y < 0 || c.x >= grid.width || c.y >= grid.height) {
        throw new Error(`config: belt ${belt.id} cell (${c.x},${c.y}) outside grid`);
      }
      const k = key(c.x, c.y);
      if (occupied.has(k)) throw new Error(`config: cell (${c.x},${c.y}) used twice`);
      occupied.set(k, belt.id);
    }
    if (belt.source) validateSource(belt);
    beltById.set(belt.id, belt);
  }
  const a = beltById.get(j.branchA);
  const b = beltById.get(j.branchB);
  const out = beltById.get(j.out);
  if (!a || !b || !out) throw new Error('config: junction references unknown belt');
  if (a.role !== 'in' || b.role !== 'in') throw new Error('config: branches must be in');
  if (out.role !== 'out') throw new Error('config: merge.out must be out');
  if (a.id === b.id) throw new Error('config: branches must differ');
  if (a.dir === b.dir) throw new Error('config: branches must approach differently');
  requireAdjacent(a, j);
  requireAdjacent(b, j);
  const outStart = cellOf(out, 0);
  const expect = { x: j.x + DIRECTIONS[j.outDir].dx, y: j.y + DIRECTIONS[j.outDir].dy };
  if (outStart.x !== expect.x || outStart.y !== expect.y || out.dir !== j.outDir) {
    throw new Error('config: out belt must start one cell from junction in outDir');
  }
  if (occupied.has(key(j.x, j.y))) throw new Error('config: junction overlaps a belt');
  if (j.branchA === j.out || j.branchB === j.out) throw new Error('config: out cannot be a branch');

  const itemCells = new Set();
  for (const item of cfg.items) {
    if (!item.id || !item.color || !item.beltId) throw new Error('config: item needs id/color/beltId');
    if (!PALETTE[item.color]) throw new Error(`config: item ${item.id} unknown color`);
    const belt = beltById.get(item.beltId);
    if (!belt) throw new Error(`config: item ${item.id} unknown belt`);
    if (!Number.isInteger(item.index) || item.index < 0 || item.index >= belt.length) {
      throw new Error(`config: item ${item.id} index out of range`);
    }
    const c = cellOf(belt, item.index);
    const k = key(c.x, c.y);
    if (itemCells.has(k)) throw new Error(`config: two items share (${c.x},${c.y})`);
    itemCells.add(k);
  }
  return cfg;
}

function validateSource(belt) {
  const s = belt.source;
  if (!Number.isInteger(s.every) || s.every < 1 || s.every > 10) throw new Error(`config: ${belt.id} source.every 1..10`);
  if (!Number.isInteger(s.offset) || s.offset < 0 || s.offset >= s.every) throw new Error(`config: ${belt.id} source.offset invalid`);
  if (belt.role !== 'in') throw new Error(`config: source only on in belts (${belt.id})`);
  if (!Array.isArray(s.colors) || s.colors.length === 0) throw new Error(`config: ${belt.id} source.colors required`);
  for (const c of s.colors) if (!PALETTE[c]) throw new Error(`config: ${belt.id} source color ${c}`);
}

function requireAdjacent(belt, j) {
  const next = nextFromHead(belt);
  if (next.x !== j.x || next.y !== j.y) throw new Error(`config: belt ${belt.id} head not adjacent to junction`);
}

export function topologyOf(config) {
  const beltById = new Map(config.belts.map((b) => [b.id, b]));
  const j = config.junction;
  const straight = j.rotation === 0 ? j.branchA : j.branchB;
  return {
    beltById,
    junction: j,
    branchA: beltById.get(j.branchA),
    branchB: beltById.get(j.branchB),
    out: beltById.get(j.out),
    straight,
    turn: j.rotation === 0 ? j.branchB : j.branchA,
  };
}
