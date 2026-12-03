import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { Sim } from '../src/sim.js';
import {
  runChecks, checkConservation, checkTransferCredentials, checkLedgerReplay, checkSingleStep,
} from '../src/verify.js';

function load(name) {
  return JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url), 'utf8'));
}

function assertAllGreen(sim) {
  for (const c of runChecks(sim)) assert.equal(c.ok, true, `${c.name}: ${c.detail}`);
}

test('concurrent pull and in-flight handoff: credential cancelled, recycler collects exactly once', () => {
  const cfg = load('pull-out-01');
  const sim = new Sim(cfg);
  sim.step(); // t1: w1 获准进入汇入口（在途）
  assert.equal(sim.junction.slot, 'w1');
  const removal = sim.removeBelt('left'); // 拆支路与在途交接并发
  assert.equal(removal.cancelled?.itemId, 'w1', 'in-flight transfer must be cancelled');
  assert.equal(sim.junction.slot, null);
  assert.equal(sim.recycler.has('w1'), true, 'cancelled item goes to recycler');
  assert.equal(sim.delivered.has('w1'), false);
  const retrieved = sim.retrieveFromRemoved();
  assert.equal(retrieved.some((r) => r.itemId === 'w1'), false, 'recycler must not re-collect (回收箱不重收)');
  assert.equal(sim.recycler.size, 1);
  while (sim.tick < cfg.maxTicks) sim.step();
  assert.equal(sim.delivered.has('w2'), true, 'surviving branch keeps merging');
  assert.equal(sim.recycler.size, 1, 'still exactly one recycled item');
  assertAllGreen(sim);
});

test('minimal both-think-other-received timing ends with exactly one fate', () => {
  const cfg = load('pull-out-01');
  const sim = new Sim(cfg);
  sim.step(); // t1: 支路交出 w1，汇入口签收（凭据在途）
  const removal = sim.removeBelt('left'); // 同拍拆机：支路账面“已交出”，凭据决定去向
  assert.deepEqual(removal.stranded, [], 'branch already handed w1 off');
  assert.equal(removal.cancelled?.itemId, 'w1');
  const homes = [sim.items.has('w1'), sim.delivered.has('w1'), sim.recycler.has('w1')].filter(Boolean).length;
  assert.equal(homes, 1, 'w1 has exactly one home');
  assert.equal(sim.recycler.has('w1'), true);
  for (const c of [checkConservation(sim), checkTransferCredentials(sim), checkLedgerReplay(sim)]) {
    assert.equal(c.ok, true, `${c.name}: ${c.detail}`);
  }
});

test('dismantle just as the item leaves the fork: item is delivered, counts add up', () => {
  const cfg = load('pull-out-01');
  const sim = new Sim(cfg);
  sim.step(); // t1: w1 进汇入口
  sim.step(); // t2: w1 刚离开岔口上出口带；w2 进汇入口
  assert.equal(sim.belt('right').slots[0], 'w1');
  const removal = sim.removeBelt('left');
  assert.equal(removal.cancelled, null, 'completed transfer cannot be cancelled');
  while (sim.tick < cfg.maxTicks) sim.step();
  const onBelts = Object.keys(sim.snapshots.at(-1).occupancy).length;
  assert.equal(sim.delivered.size, 2, 'both items delivered');
  assert.equal(sim.recycler.size, 0);
  assert.equal(onBelts + sim.delivered.size + sim.recycler.size, sim.everCreated.size, '点数：带上 + 回收箱 + 已交付 = 已创建');
  assertAllGreen(sim);
});

test('ledger replays from the opening record to every occupancy snapshot', () => {
  for (const name of ['small-01', 'complex-01', 'full-branches-01', 'pull-out-01']) {
    const cfg = load(name);
    const sim = new Sim(cfg);
    if (name === 'pull-out-01') {
      sim.step();
      sim.removeBelt('left');
    }
    while (sim.tick < cfg.maxTicks) sim.step();
    const open = sim.ledger.find((e) => e.kind === 'open');
    assert.ok(open, `${name}: opening record (开工记录) exists`);
    assert.equal(open.placements.length, cfg.items.length);
    const c = checkLedgerReplay(sim);
    assert.equal(c.ok, true, `${name}: ${c.detail}`);
    const expl = sim.explainOccupancy(1);
    assert.ok(expl.entries.length > 0, `${name}: tick 1 occupancy change is explained by ledger entries`);
  }
});

test('two full branches into empty out-branch: one-step-per-tick and conservation hold', () => {
  const cfg = load('full-branches-01');
  const sim = new Sim(cfg);
  while (sim.tick < cfg.maxTicks) sim.step();
  const step = checkSingleStep(sim);
  assert.equal(step.ok, true, step.detail);
  const cons = checkConservation(sim);
  assert.equal(cons.ok, true, cons.detail);
  assertAllGreen(sim);
});

test('adjacent normal input: same shortest layout without any pull runs clean', () => {
  const cfg = load('pull-out-01');
  const sim = new Sim(cfg);
  while (sim.tick < cfg.maxTicks) sim.step();
  assert.equal(sim.delivered.size, 2);
  assert.equal(sim.recycler.size, 0);
  assertAllGreen(sim);
});

test('stranded items stay countable on the pulled belt until retrieved', () => {
  const cfg = load('pull-out-01');
  const sim = new Sim(cfg);
  sim.removeBelt('left'); // t0 即拆：w1 未过交接点，滞留原带
  sim.step();
  const snap = sim.snapshots.at(-1);
  assert.equal(snap.occupancy['0,1']?.itemId, 'w1', 'stranded w1 remains visible at its cell');
  assert.equal(snap.occupancy['0,1']?.stranded, true);
  const retrieved = sim.retrieveFromRemoved();
  assert.equal(retrieved.length, 1);
  assert.equal(sim.recycler.has('w1'), true);
  sim.step();
  assert.equal(sim.snapshots.at(-1).occupancy['0,1'], undefined, 'cell cleared after retrieval');
  assertAllGreen(sim);
});
