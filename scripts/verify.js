import { readFileSync } from 'node:fs';
import { Sim } from '../src/sim.js';
import { runChecks, checkRetrieval, compareRuns } from '../src/verify.js';
import { occupancyAt } from '../src/trace.js';

function load(name) {
  return JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url), 'utf8'));
}

function report(name, checks) {
  const pass = checks.every((c) => c.ok);
  console.log(`\n=== ${name} ${pass ? 'PASS' : 'FAIL'} ===`);
  for (const c of checks) console.log(`  ${c.ok ? '✔' : '✘'} ${c.name}: ${c.detail}`);
  return pass;
}

let allOk = true;

for (const name of ['small-01', 'complex-01', 'full-branches-01', 'pull-out-01']) {
  const cfg = load(name);
  const sim = new Sim(cfg);
  for (let i = 0; i < cfg.maxTicks; i++) sim.step();
  const checks = runChecks(sim);
  allOk = report(name, checks) && allOk;
  console.log(`  grants: ${sim.grantColorSequence().map((g) => `t${g.tick}:${g.color}/${g.branchKey}`).join(' ')}`);
}

{
  const cfg = load('full-branches-01');
  const sim = new Sim(cfg);
  for (let i = 0; i < 4; i++) sim.step();
  const before = sim.stateDigest();
  const removal = sim.removeBelt('left');
  const retrieved = sim.retrieveFromRemoved();
  const checks = [checkRetrieval(removal, retrieved)];
  allOk = report('pull-out + retrieval (full-branches t=4)', checks) && allOk;
  console.log(`  before pull: left=${JSON.stringify(before.belts.left)} stranded=${removal.stranded.length} cancelled=${removal.cancelled?.itemId ?? '(none)'}`);
}

{
  const cfg = load('pull-out-01');
  const sim = new Sim(cfg);
  sim.step(); // t1：w1 获准进汇入口，凭据在途
  const removal = sim.removeBelt('left'); // 拆支路与在途交接并发 → 凭据取消
  const retrieved = sim.retrieveFromRemoved();
  while (sim.tick < cfg.maxTicks) sim.step();
  const checks = runChecks(sim);
  allOk = report('pull-out concurrent with in-flight handoff (pull-out-01 t=1)', checks) && allOk;
  console.log(`  在途凭据取消: ${removal.cancelled?.itemId ?? '(none)'} → 回收箱；从原带取回: ${retrieved.length} 件`);
  console.log(`  点数: 已交付 ${sim.delivered.size} + 回收箱 ${sim.recycler.size} + 在册 ${sim.items.size} = 已创建 ${sim.everCreated.size}`);
  const open = sim.ledger.find((e) => e.kind === 'open');
  console.log(`  开工记录: ${open.placements.map((p) => `${p.itemId}@${p.beltId}[${p.index}]`).join(' ')}`);
  for (const t of [1, 2, 4, 5]) {
    const expl = sim.explainOccupancy(t);
    if (!expl || (!expl.changes.length && !expl.entries.length)) continue;
    const cells = expl.changes.map((c) => `${c.cell} ${c.from ?? '·'}→${c.to ?? '·'}`).join(' ') || '(无占格变化)';
    const entries = expl.entries.map((e) => `${e.kind}${e.itemId ? ':' + e.itemId : ''}`).join(' ') || '(无账目)';
    console.log(`  t${t} 占格变化[${cells}] 账目[${entries}]`);
  }
}

{
  const cfg = load('small-01');
  const ref = new Sim(cfg);
  for (let i = 0; i < cfg.maxTicks; i++) ref.step();
  const alt = new Sim(cfg);
  alt.setRotation(1);
  while (alt.tick < cfg.maxTicks) alt.step();
  const diff = compareRuns(ref, alt);
  console.log(`\n=== divergence (same layout, rotate junction at t=0) ===`);
  if (diff.divergent) {
    console.log(`  first divergence at t${diff.tick} (reference rot=${diff.rotation.reference}, rotated rot=${diff.rotation.current})`);
    for (const c of diff.changes) console.log(`    cell ${c.cell}: reference=${c.reference ?? 'empty'} rotated=${c.current ?? 'empty'}`);
  } else {
    console.log('  no divergence');
  }
  console.log(`\n=== computed occupancy (small-01, authored) ===`);
  for (let t = 1; t <= 8; t++) {
    const o = occupancyAt(ref, t);
    console.log(`  t${t}\n${o.rows.map((r) => '    ' + r).join('\n')}`);
  }

  const golden = JSON.parse(readFileSync(new URL('../examples/small-01.golden.json', import.meta.url), 'utf8'));
  console.log(`\n=== hand-derived vs actual (small-01 golden) ===`);
  let goldenOk = true;
  for (const c of golden.comparison) {
    if (!c.match) goldenOk = false;
    console.log(`  ${c.match ? '✔' : '✘'} t${c.tick} hand[${c.hand}] actual[${c.actual}]`);
  }
  allOk = goldenOk && allOk;
}

console.log(`\n${allOk ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'}`);
process.exitCode = allOk ? 0 : 1;
