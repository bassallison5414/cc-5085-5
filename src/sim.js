import {
  DIRECTIONS, PALETTE, TICK_MS, cellOf, headCell, nextFromHead, key,
} from './geometry.js';
import { validateConfig, topologyOf } from './config.js';

const OPPOSITE = { E: 'W', W: 'E', N: 'S', S: 'N' };

class SimError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = 'SimError';
    this.detail = detail;
  }
}

export class Sim {
  constructor(rawConfig) {
    const config = validateConfig(rawConfig);
    this.config = config;
    this.topo = topologyOf(config);
    this.tick = 0;
    this.itemCounter = 0;

    this.belts = new Map();
    for (const belt of config.belts) {
      this.belts.set(belt.id, { ...belt, slots: new Array(belt.length).fill(null) });
    }

    this.junction = {
      x: config.junction.x,
      y: config.junction.y,
      rotation: config.junction.rotation,
      gateEvery: config.junction.gateEvery,
      slot: null,
      fromBranch: null,
      cursor: null,
    };

    this.items = new Map();
    this.removedBelts = new Map();
    this.delivered = new Map();
    this.recycler = new Map();
    this.transfers = new Map();
    this.everCreated = new Set(config.items.map((i) => i.id));
    this.spawnCursor = new Map();
    for (const belt of config.belts) {
      if (belt.source) this.spawnCursor.set(belt.id, { colorIndex: 0, spawned: 0 });
    }

    for (const item of config.items) {
      if (this.items.has(item.id)) throw new SimError(`duplicate item ${item.id}`);
      const belt = this.belts.get(item.beltId);
      const rec = {
        id: item.id,
        color: item.color,
        beltId: item.beltId,
        index: item.index,
        bornTick: 0,
        headSince: item.index === belt.length - 1 ? 0 : null,
        removed: null,
        trail: [{
          tick: 0,
          beltId: item.beltId,
          index: item.index,
          x: cellOf(belt, item.index).x,
          y: cellOf(belt, item.index).y,
          kind: 'place',
        }],
      };
      this.items.set(rec.id, rec);
      belt.slots[rec.index] = rec.id;
    }

    this.log = {
      grants: [],
      reservations: [],
      gaps: [],
      retrievals: [],
      removals: [],
      sinks: [],
      spikes: [],
      cancels: [],
      errors: [],
    };
    this.movedThisTick = new Set();
    this.snapshots = [];
    this.ledger = [{
      tick: 0,
      kind: 'open',
      placements: config.items.map((i) => ({ itemId: i.id, beltId: i.beltId, index: i.index })),
    }];
    this.recordSnapshot();
  }

  belt(id) { return this.belts.get(id); }
  item(id) { return this.items.get(id); }
  get rotation() { return this.junction.rotation; }
  get cell() { return { x: this.junction.x, y: this.junction.y }; }

  isStraight(branchId) {
    return this.topo.straight === branchId;
  }

  branchKey(branchId) {
    return this.topo.junction.branchA === branchId ? 'A' :
      this.topo.junction.branchB === branchId ? 'B' : '?';
  }

  setRotation(next) {
    if (![0, 1].includes(next)) throw new SimError('rotation must be 0|1');
    this.junction.rotation = next;
    this.junction.cursor = null;
    this.topo.straight = next === 0 ? this.config.junction.branchA : this.config.junction.branchB;
    this.topo.turn = next === 0 ? this.config.junction.branchB : this.config.junction.branchA;
    this.log.spikes.push({ tick: this.tick, kind: 'rotation', value: next });
  }

  setInterval(beltId, interval) {
    const belt = this.belts.get(beltId);
    if (!belt) throw new SimError(`unknown belt ${beltId}`);
    if (![1, 2, 3].includes(interval)) throw new SimError('interval must be 1..3');
    belt.interval = interval;
    this.log.spikes.push({ tick: this.tick, kind: 'interval', beltId, value: interval });
  }

  setSinkEvery(next) {
    if (![0, 1, 2, 3].includes(next)) throw new SimError('sinkEvery must be 0..3');
    this.config.sinkEvery = next;
  }

  newItemId(color) {
    this.itemCounter += 1;
    return `${color}-s${this.itemCounter}`;
  }

  move(itemId, toBeltId, toIndex, kind, meta = {}) {
    if (this.movedThisTick.has(itemId)) {
      throw new SimError('item moved twice in one tick', { itemId, tick: this.tick });
    }
    const item = this.items.get(itemId);
    const fromBelt = item.beltId ? this.belts.get(item.beltId) : null;
    if (fromBelt) fromBelt.slots[item.index] = null;
    const toBelt = this.belts.get(toBeltId);
    toBelt.slots[toIndex] = itemId;
    const c = cellOf(toBelt, toIndex);
    item.beltId = toBeltId;
    item.index = toIndex;
    item.trail.push({ tick: this.tick, beltId: toBeltId, index: toIndex, x: c.x, y: c.y, kind });
    this.movedThisTick.add(itemId);
    if (kind === 'exit' || kind === 'shift') {
      this.log.gaps.push({ tick: this.tick, beltId: toBeltId, fromIndex: meta.fromIndex ?? toIndex - 1, toIndex, itemId, color: item.color });
      this.ledger.push({ tick: this.tick, kind, itemId, beltId: toBeltId, fromIndex: meta.fromIndex ?? toIndex - 1, toIndex });
    }
    if (toIndex === toBelt.length - 1) item.headSince = this.tick;
    return item;
  }

  junctionItem() {
    return this.junction.slot ? this.items.get(this.junction.slot) : null;
  }

  outHeadItem() {
    const out = this.topo.out;
    const rec = this.belts.get(out.id);
    return rec.slots[0] ? this.items.get(rec.slots[0]) : null;
  }

  junctionGateOpen(tick) {
    return this.junction.gateEvery > 0 && tick % this.junction.gateEvery === 0;
  }

  sinkOpen(tick) {
    return this.config.sinkEvery > 0 && tick % this.config.sinkEvery === 0;
  }

  tryJunctionExit(moves) {
    const slotId = this.junction.slot;
    if (!slotId) return;
    const item = this.items.get(slotId);
    const info = item.junctionInfo;
    const t = this.tick;
    if (t - info.enteredTick < info.dwell) return;
    const out = this.topo.out;
    const outBelt = this.belts.get(out.id);
    if (!outBelt || outBelt.slots[0] !== null) return;
    if (t % outBelt.interval !== (outBelt.phase % outBelt.interval)) return;
    const cred = this.transfers.get(item.id);
    if (cred && cred.status === 'in-flight') {
      cred.status = 'completed';
      cred.completedTick = t;
    }
    this.junction.slot = null;
    item.junctionInfo = null;
    this.move(item.id, outBelt.id, 0, 'exit', { fromIndex: -1, fromJunction: true });
    moves.push({ itemId: item.id, color: item.color, kind: 'exit', to: [outBelt.id, 0] });
  }

  tryJunctionGrant(grants, moves) {
    if (!this.junctionGateOpen(this.tick)) return;
    const aId = this.topo.junction.branchA;
    const bId = this.topo.junction.branchB;
    const other = (id) => (id === aId ? bId : aId);
    const straight = this.topo.straight;
    const cursor = this.junction.cursor || straight;
    const order = [cursor, other(cursor)];
    for (const branchId of order) {
      const belt = this.belts.get(branchId);
      if (!belt) continue;
      const head = belt.slots[belt.length - 1];
      if (!head) continue;
      if (this.tick % belt.interval !== (belt.phase % belt.interval)) continue;
      const item = this.items.get(head);
      if (!item) continue;
      const isStraight = branchId === straight;
      belt.slots[belt.length - 1] = null;
      this.junction.slot = item.id;
      this.junction.fromBranch = branchId;
      item.beltId = null;
      item.index = null;
      item.junctionInfo = {
        enteredTick: this.tick,
        fromBranch: branchId,
        branchKey: this.branchKey(branchId),
        straight: isStraight,
        dwell: isStraight ? 1 : 2,
      };
      this.movedThisTick.add(item.id);
      item.trail.push({
        tick: this.tick,
        beltId: null,
        index: null,
        x: this.junction.x,
        y: this.junction.y,
        kind: 'merge',
      });
      this.transfers.set(item.id, {
        itemId: item.id,
        fromBranch: branchId,
        enteredTick: this.tick,
        dwell: item.junctionInfo.dwell,
        status: 'in-flight',
      });
      this.ledger.push({ tick: this.tick, kind: 'grant', itemId: item.id, fromBranch: branchId });
      this.junction.cursor = other(branchId);
      grants.push({
        tick: this.tick,
        itemId: item.id,
        color: item.color,
        branch: branchId,
        branchKey: this.branchKey(branchId),
        straight: isStraight,
        dwell: item.junctionInfo.dwell,
        cursorAfter: this.junction.cursor,
      });
      moves.push({ itemId: item.id, color: item.color, kind: 'merge', from: [branchId, belt.length - 1], toJunction: true });
      return;
    }
  }

  moveOutBelts(moves, sinks) {
    for (const belt of this.belts.values()) {
      if (belt.role !== 'out') continue;
      const t = this.tick;
      if (t % belt.interval !== (belt.phase % belt.interval)) continue;
      const last = belt.length - 1;
      const headId = belt.slots[last];
      if (headId && this.sinkOpen(t) && !this.movedThisTick.has(headId)) {
        const item = this.items.get(headId);
        belt.slots[last] = null;
        this.movedThisTick.add(headId);
        item.trail.push({ tick: t, beltId: belt.id, index: last, x: cellOf(belt, last).x, y: cellOf(belt, last).y, kind: 'sink' });
        this.delivered.set(item.id, item);
        this.items.delete(item.id);
        sinks.push({ tick: t, itemId: item.id, color: item.color });
        this.log.sinks.push({ tick: t, itemId: item.id, color: item.color });
        this.ledger.push({ tick: t, kind: 'sink', itemId: item.id, beltId: belt.id, index: last });
      }
      for (let i = last - 1; i >= 0; i--) {
        const id = belt.slots[i];
        if (!id) continue;
        if (this.movedThisTick.has(id)) continue;
        if (belt.slots[i + 1] !== null) continue;
        this.move(id, belt.id, i + 1, 'shift', { fromIndex: i });
        moves.push({ itemId: id, color: this.items.get(id).color, kind: 'shift', from: [belt.id, i], to: [belt.id, i + 1] });
      }
    }
  }

  moveInBelts() {
    const t = this.tick;
    for (const belt of this.belts.values()) {
      if (belt.role !== 'in') continue;
      if (t % belt.interval !== (belt.phase % belt.interval)) continue;
      for (let i = belt.length - 2; i >= 0; i--) {
        const id = belt.slots[i];
        if (!id) continue;
        if (this.movedThisTick.has(id)) continue;
        if (belt.slots[i + 1] !== null) continue;
        this.move(id, belt.id, i + 1, 'shift', { fromIndex: i });
      }
    }
  }

  spawnSources() {
    const t = this.tick;
    for (const belt of this.belts.values()) {
      if (!belt.source || belt.role !== 'in') continue;
      const src = belt.source;
      if (t % belt.interval !== (belt.phase % belt.interval)) continue;
      if (belt.slots[0] !== null) continue;
      if (t < src.offset) continue;
      if ((t - src.offset) % src.every !== 0) continue;
      const cursor = this.spawnCursor.get(belt.id);
      if (!cursor) continue;
      const color = src.colors[cursor.colorIndex % src.colors.length];
      const item = this.placeNew(color, belt.id, 0);
      cursor.colorIndex += 1;
      cursor.spawned += 1;
      this.log.spikes.push({ tick: t, kind: 'spawn', beltId: belt.id, itemId: item.id, color });
    }
  }

  placeNew(color, beltId, index) {
    const id = this.newItemId(color);
    const belt = this.belts.get(beltId);
    const c = cellOf(belt, index);
    const rec = {
      id,
      color,
      beltId,
      index,
      bornTick: this.tick,
      headSince: index === belt.length - 1 ? this.tick : null,
      removed: null,
      junctionInfo: null,
      trail: [{ tick: this.tick, beltId, index, x: c.x, y: c.y, kind: 'spawn' }],
    };
    this.items.set(id, rec);
    belt.slots[index] = id;
    this.everCreated.add(id);
    this.ledger.push({ tick: this.tick, kind: 'spawn', itemId: id, beltId, index });
    return rec;
  }

  arbitrate() {
    const t = this.tick;
    const outBelt = this.belts.get(this.topo.out.id);
    const junctionBusy = this.junction.slot !== null;
    const outRoom = outBelt ? outBelt.slots[0] === null : false;
    const outDue = outBelt ? t % outBelt.interval === (outBelt.phase % outBelt.interval) : false;
    const cursor = this.junction.cursor || this.topo.straight;
    const report = {
      tick: t,
      rotation: this.junction.rotation,
      straight: this.topo.straight,
      turn: this.topo.turn,
      cursor,
      gateOpen: this.junctionGateOpen(t),
      junctionBusy,
      outRoom,
      outDue,
      outGateOpen: this.sinkOpen(t),
      branches: [],
    };
    for (const branchId of [this.topo.junction.branchA, this.topo.junction.branchB]) {
      const belt = this.belts.get(branchId);
      if (!belt) {
        report.branches.push({
          branchId,
          branchKey: this.branchKey(branchId),
          removed: true,
          headItemId: null,
          headColor: null,
          due: false,
          isStraight: branchId === this.topo.straight,
          dwell: branchId === this.topo.straight ? 1 : 2,
          waitReason: 'branch-removed',
          blockedFrom: null,
          queued: 0,
          vacancyBehind: 0,
          forwardRequest: null,
          forwardReservation: null,
          vacancyBackprop: null,
        });
        continue;
      }
      const headIndex = belt.length - 1;
      const headId = belt.slots[headIndex];
      const head = headId ? this.items.get(headId) : null;
      const due = t % belt.interval === (belt.phase % belt.interval);
      const isStraight = branchId === this.topo.straight;
      let waitReason = 'idle';
      if (head) {
        if (!due) waitReason = 'belt-interval';
        else if (junctionBusy) waitReason = 'downstream-occupied';
        else if (!this.junctionGateOpen(t)) waitReason = 'merge-gate';
        else waitReason = 'ready';
      }
      let blockedFrom = null;
      if (head && waitReason !== 'ready') {
        blockedFrom = headIndex;
        while (blockedFrom > 0 && belt.slots[blockedFrom - 1] !== null) blockedFrom -= 1;
      }
      let vacancyBehind = 0;
      const queueFront = blockedFrom !== null ? blockedFrom : (head ? headIndex : belt.length);
      for (let i = queueFront - 1; i >= 0; i--) {
        if (belt.slots[i] === null) vacancyBehind += 1; else break;
      }
      report.branches.push({
        branchId,
        branchKey: this.branchKey(branchId),
        headItemId: headId,
        headColor: head ? head.color : null,
        due,
        isStraight,
        dwell: isStraight ? 1 : 2,
        waitReason,
        blockedFrom,
        queued: blockedFrom === null ? (head ? 1 : 0) : headIndex - blockedFrom + 1,
        vacancyBehind,
        forwardRequest: head && waitReason === 'ready' ? { target: 'junction-cell', cell: { x: this.junction.x, y: this.junction.y } } : null,
        forwardReservation: head && waitReason === 'ready' ? 'junction-cell' : null,
        vacancyBackprop: blockedFrom !== null ? {
          from: blockedFrom,
          emptyBehind: vacancyBehind,
          canPullForward: vacancyBehind > 0,
        } : null,
      });
    }
    return report;
  }

  step() {
    this.tick += 1;
    this.movedThisTick = new Set();
    const stepGrants = [];
    const stepMoves = [];
    const stepSinks = [];
    const t = this.tick;
    const arbitration = this.arbitrate();

    if (this.junction.slot) this.tryJunctionExit(stepMoves);
    if (!this.junction.slot && this.junctionGateOpen(t)) this.tryJunctionGrant(stepGrants, stepMoves);
    this.moveOutBelts(stepMoves, stepSinks);
    this.moveInBelts();
    this.spawnSources();
    this.assertInvariants();
    this.recordSnapshot({ grants: stepGrants, moves: stepMoves, sinks: stepSinks, arbitration });
    return this.tick;
  }

  assertInvariants() {
    const seen = new Map();
    for (const belt of this.belts.values()) {
      for (let i = 0; i < belt.length; i++) {
        const id = belt.slots[i];
        if (!id) continue;
        const item = this.items.get(id);
        if (!item) throw new SimError('missing item on belt', { beltId: belt.id, index: i, itemId: id });
        if (item.beltId !== belt.id || item.index !== i) {
          throw new SimError('ownership mismatch', { beltId: belt.id, index: i, itemId: id, item: { beltId: item.beltId, index: item.index } });
        }
        if (seen.has(id)) throw new SimError('item double-owned', { itemId: id });
        seen.set(id, `${belt.id}[${i}]`);
      }
    }
    if (this.junction.slot) {
      const item = this.items.get(this.junction.slot);
      if (!item || item.beltId !== null) throw new SimError('junction ownership mismatch', { slot: this.junction.slot });
      if (seen.has(item.id)) throw new SimError('junction item double-owned', { itemId: item.id });
      seen.set(item.id, '@junction');
    }
    for (const item of this.items.values()) {
      if (seen.has(item.id)) continue;
      if (item.beltId !== null && this.removedBelts.has(item.beltId)) continue;
      throw new SimError('item has no cell', { itemId: item.id });
    }
    for (const cred of this.transfers.values()) {
      if (cred.status === 'in-flight' && this.junction.slot !== cred.itemId) {
        throw new SimError('in-flight credential not at junction', { credential: cred, tick: this.tick });
      }
    }
    const accounted = this.items.size + this.delivered.size + this.recycler.size;
    if (accounted !== this.everCreated.size) {
      throw new SimError('item conservation violated', { tick: this.tick, accounted, created: this.everCreated.size });
    }
    for (const id of this.recycler.keys()) {
      if (this.delivered.has(id)) throw new SimError('recycler re-collects a delivered item', { itemId: id, tick: this.tick });
      if (this.items.has(id)) throw new SimError('recycler item still live', { itemId: id, tick: this.tick });
    }
    for (const id of this.delivered.keys()) {
      if (this.items.has(id)) throw new SimError('delivered item still live', { itemId: id, tick: this.tick });
    }
  }

  recordSnapshot(step) {
    const belts = {};
    const occupancy = {};
    for (const belt of this.belts.values()) {
      belts[belt.id] = belt.slots.map((id) => {
        if (!id) return null;
        return { itemId: id, color: this.items.get(id).color };
      });
      belt.slots.forEach((id, index) => {
        if (!id) return;
        const c = cellOf(belt, index);
        occupancy[key(c.x, c.y)] = { itemId: id, color: this.items.get(id).color, beltId: belt.id, index };
      });
    }
    for (const [beltId, rec] of this.removedBelts) {
      rec.slots.forEach((id, index) => {
        if (!id) return;
        const item = this.items.get(id);
        if (!item) return;
        const c = cellOf(rec, index);
        occupancy[key(c.x, c.y)] = { itemId: id, color: item.color, beltId, index, stranded: true };
      });
    }
    if (this.junction.slot) {
      const item = this.items.get(this.junction.slot);
      occupancy[key(this.junction.x, this.junction.y)] = {
        itemId: item.id,
        color: item.color,
        beltId: null,
        index: null,
        junction: true,
        fromBranch: this.junction.fromBranch,
      };
    }
    const junction = this.junction.slot
      ? {
          x: this.junction.x,
          y: this.junction.y,
          itemId: this.junction.slot,
          color: this.items.get(this.junction.slot).color,
          fromBranch: this.junction.fromBranch,
          enteredTick: this.items.get(this.junction.slot).junctionInfo.enteredTick,
          dwell: this.items.get(this.junction.slot).junctionInfo.dwell,
        }
      : null;
    const criteria = step || { grants: [], moves: [], sinks: [] };
    this.snapshots.push({
      tick: this.tick,
      junction,
      rotation: this.junction.rotation,
      cursor: this.junction.cursor || (this.junction.rotation === 0 ? this.topo.junction.branchA : this.topo.junction.branchB),
      belts,
      occupancy,
      occupancyColors: Object.fromEntries(Object.entries(occupancy).map(([k, v]) => [k, v.color])),
      recycler: [...this.recycler.values()].map((i) => ({ itemId: i.id, color: i.color })),
      grants: criteria.grants,
      moves: criteria.moves,
      sinks: criteria.sinks,
      arbitration: criteria.arbitration || null,
    });
  }

  snapshotAt(tick) {
    for (let i = this.snapshots.length - 1; i >= 0; i--) {
      if (this.snapshots[i].tick === tick) return this.snapshots[i];
    }
    return null;
  }

  ledgerAt(tick) {
    return this.ledger.filter((e) => e.tick === tick);
  }

  explainOccupancy(tick) {
    const cur = this.snapshotAt(tick);
    if (!cur) return null;
    const prev = this.snapshotAt(tick - 1);
    const before = prev ? prev.occupancy : {};
    const cells = new Set([...Object.keys(before), ...Object.keys(cur.occupancy)]);
    const changes = [];
    for (const cell of cells) {
      const from = before[cell]?.itemId ?? null;
      const to = cur.occupancy[cell]?.itemId ?? null;
      if (from !== to) changes.push({ cell, from, to });
    }
    return { tick, changes, entries: this.ledgerAt(tick) };
  }

  runUntil(targetTick) {
    while (this.tick < targetTick) this.step();
    return this.snapshots[this.snapshots.length - 1];
  }

  removeBelt(beltId) {
    const belt = this.belts.get(beltId);
    if (!belt) throw new SimError(`unknown belt ${beltId}`);
    if (belt.role !== 'in') throw new SimError('only in-branch belts can be pulled out');

    let cancelled = null;
    const inFlightId = this.junction.slot;
    if (inFlightId) {
      const cred = this.transfers.get(inFlightId);
      if (cred && cred.status === 'in-flight' && cred.fromBranch === beltId) {
        cred.status = 'cancelled';
        cred.cancelledTick = this.tick;
        const item = this.items.get(inFlightId);
        this.junction.slot = null;
        this.junction.fromBranch = null;
        item.junctionInfo = null;
        this.items.delete(item.id);
        this.recycler.set(item.id, item);
        cancelled = { itemId: item.id, color: item.color, fromBranch: beltId, tick: this.tick };
        this.log.cancels.push(cancelled);
        this.ledger.push({ tick: this.tick, kind: 'cancel', itemId: item.id, fromBranch: beltId });
      }
    }

    const record = { ...belt, slots: [...belt.slots], removedTick: this.tick };
    this.belts.delete(beltId);
    this.removedBelts.set(beltId, record);
    const stranded = [];
    belt.slots.forEach((id, index) => {
      if (!id) return;
      const item = this.items.get(id);
      stranded.push({ itemId: id, color: item.color, index, hadCrossed: item.trail.some((e) => e.kind === 'merge') });
    });
    this.log.removals.push({ tick: this.tick, beltId, stranded });
    this.ledger.push({ tick: this.tick, kind: 'remove', beltId, stranded: stranded.map((s) => s.itemId) });
    if (this.junction.cursor === beltId) {
      const alt = this.topo.straight === beltId ? this.topo.turn : this.topo.straight;
      this.junction.cursor = this.belts.has(alt) ? alt : null;
    }
    this.recordSnapshot();
    return { tick: this.tick, beltId, stranded, cancelled };
  }

  retrieveFromRemoved() {
    const returned = [];
    for (const [beltId, belt] of this.removedBelts) {
      belt.slots.forEach((id, index) => {
        if (!id) return;
        const item = this.items.get(id);
        if (!item) return;
        const hadCrossed = item.trail.some((e) => e.kind === 'merge');
        returned.push({ itemId: id, color: item.color, beltId, index, hadCrossed, retrievedTick: this.tick });
        this.items.delete(id);
        this.recycler.set(id, item);
        this.ledger.push({ tick: this.tick, kind: 'retrieve', itemId: id, beltId, index });
      });
    }
    this.log.retrievals.push(...returned);
    if (returned.length) this.recordSnapshot();
    return returned;
  }

  grantColorSequence() {
    return this.snapshots.flatMap((s) => s.grants.map((g) => ({
      tick: g.tick,
      color: g.color,
      branch: g.branch,
      branchKey: g.branchKey,
      straight: g.straight,
    })));
  }

  stateDigest() {
    const snap = this.snapshots[this.snapshots.length - 1];
    return {
      tick: this.tick,
      rotation: this.junction.rotation,
      junction: snap.junction,
      occupancyColors: snap.occupancyColors,
      belts: Object.fromEntries(Object.entries(snap.belts).map(([id, slots]) => [id, slots.map((s) => (s ? s.color : null))])),
    };
  }
}

export { SimError };
