import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { Sim } from '../src/sim.js';
import { runChecks, checkRetrieval, compareRuns, checkSingleStep } from '../src/verify.js';
import { occupancyAt } from '../src/trace.js';

function load(name) {
  return JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url), 'utf8'));
}

test('small example: rotation order and one-step-per-tick invariants', () => {
  const cfg = load('small-01');
  const sim = new Sim(cfg);
  for (let i = 0; i < cfg.maxTicks; i++) sim.step();
  for (const c of runChecks(sim)) {
    assert.equal(c.ok, true, `${c.name}: ${c.detail}`);
  }
  const seq = sim.grantColorSequence();
  assert.deepEqual(seq.map((g) => `${g.branchKey}:${g.color}`), ['B:orange', 'A:blue']);
});

test('complex example: throttled downstream creates blockage and grants alternate', () => {
  const cfg = load('complex-01');
  const sim = new Sim(cfg);
  for (let i = 0; i < cfg.maxTicks; i++) sim.step();
  for (const c of runChecks(sim)) assert.equal(c.ok, true, `${c.name}: ${c.detail}`);
  const seq = sim.grantColorSequence();
  assert.ok(seq.length >= 6, 'should deliver several items');
  for (let i = 1; i < seq.length; i++) {
    assert.notEqual(seq[i].branchKey, seq[i - 1].branchKey, `grants must alternate at t${seq[i].tick}`);
  }
});

test('two full branches into empty out-branch: strict A/B rotation', () => {
  const cfg = load('full-branches-01');
  const sim = new Sim(cfg);
  for (let i = 0; i < cfg.maxTicks; i++) sim.step();
  for (const c of runChecks(sim)) assert.equal(c.ok, true, `${c.name}: ${c.detail}`);
  const seq = sim.grantColorSequence();
  const first = seq.slice(0, 6).map((g) => g.branchKey);
  assert.deepEqual(first.slice(0, 4), ['A', 'B', 'A', 'B'], `got ${first}`);
});

test('pull out a branch on the same tick: un-crossed items are returned from the original belt', () => {
  const cfg = load('full-branches-01');
  const sim = new Sim(cfg);
  for (let i = 0; i < 4; i++) sim.step();
  const removal = sim.removeBelt('left');
  const retrieved = sim.retrieveFromRemoved();
  const c = checkRetrieval(removal, retrieved);
  assert.equal(c.ok, true, c.detail);
  assert.equal(removal.stranded.length, 4);
  assert.equal(retrieved.length, 4);
  for (const r of retrieved) {
    assert.equal(r.hadCrossed, false);
    assert.equal(r.beltId, 'left');
  }
});

test('one simulator step moves each item at most one cell', () => {
  const cfg = load('complex-01');
  const sim = new Sim(cfg);
  for (let i = 0; i < 5; i++) sim.step();
  const c = checkSingleStep(sim);
  assert.equal(c.ok, true, c.detail);
});

test('rotating the junction changes routing and yields a visible divergence', () => {
  const cfg = load('small-01');
  const ref = new Sim(cfg);
  while (ref.tick < cfg.maxTicks) ref.step();
  const alt = new Sim(cfg);
  alt.setRotation(1);
  while (alt.tick < cfg.maxTicks) alt.step();
  const diff = compareRuns(ref, alt);
  assert.equal(diff.divergent, true, 'rotation should produce a divergence');
  assert.equal(diff.tick, 1);
  const later = ref.snapshotAt(2).occupancyColors['6,2'];
  const rotated = alt.snapshotAt(2).occupancyColors['6,2'];
  assert.equal(later, undefined);
  assert.equal(rotated, 'orange');
});

test('changing out-belt speed changes arrival timing (divergence by tick)', () => {
  const cfg = load('small-01');
  const ref = new Sim(cfg);
  while (ref.tick < cfg.maxTicks) ref.step();
  const slow = new Sim(cfg);
  slow.setInterval('right', 3);
  while (slow.tick < cfg.maxTicks) slow.step();
  const diff = compareRuns(ref, slow);
  assert.equal(diff.divergent, true);
  assert.ok(diff.tick >= 3, `first divergence t${diff.tick}`);
});

test('occupancy map is updated by the actual play loop, matching computed cells', () => {
  const cfg = load('small-01');
  const sim = new Sim(cfg);
  sim.step();
  const snap = sim.snapshots.at(-1);
  const occ = occupancyAt(sim, 1);
  assert.deepEqual(occ.rows[2], '---B-O--');
  assert.equal(snap.occupancyColors['3,2'], 'blue');
  assert.equal(snap.occupancyColors['5,2'], 'orange');
});

test('regression: stranded items stay on the occupancy map after a same-tick pull', () => {
  const cfg = load('pull-out-01');
  const sim = new Sim(cfg);
  sim.removeBelt('left');
  sim.step();
  const snap = sim.snapshots.at(-1);
  assert.equal(snap.occupancy['0,1']?.itemId, 'w1', 'stranded item must remain visible on the pulled belt cell');
  assert.equal(snap.occupancy['0,1']?.stranded, true, 'stranded item is marked as stranded');
  for (const c of runChecks(sim)) assert.equal(c.ok, true, `${c.name}: ${c.detail}`);
});

test('no two items ever share a cell or a tick', () => {
  const cfg = load('complex-01');
  const sim = new Sim(cfg);
  for (let i = 0; i < cfg.maxTicks; i++) {
    sim.step();
    const snap = sim.snapshots.at(-1);
    const ids = Object.values(snap.occupancy).map((o) => o.itemId);
    assert.equal(new Set(ids).size, ids.length, `tick ${snap.tick} has a duplicate cell owner`);
  }
});
