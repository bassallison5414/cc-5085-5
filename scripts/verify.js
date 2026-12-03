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

for (const name of ['small-01', 'complex-01', 'full-branches-01']) {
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
  console.log(`  before pull: left=${JSON.stringify(before.belts.left)} stranded=${removal.stranded.length}`);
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
