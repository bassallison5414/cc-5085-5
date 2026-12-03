import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

function makeCtx() {
  const noop = () => {};
  return {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
    clearRect: noop, fillRect: noop, strokeRect: noop, beginPath: noop,
    arc: noop, fill: noop, stroke: noop, moveTo: noop, lineTo: noop,
    setLineDash: noop, fillText: noop,
  };
}

function makeEl(id) {
  const el = {
    id,
    textContent: '',
    innerHTML: '',
    value: '',
    width: 720,
    height: 360,
    _handlers: {},
    _tbody: null,
    addEventListener(type, fn) { (this._handlers[type] ??= []).push(fn); },
    append(child) { (this.children ??= []).push(child); },
    querySelector(sel) {
      if (sel === 'tbody') {
        if (!this._tbody) this._tbody = makeEl(`${id}-tbody`);
        return this._tbody;
      }
      return null;
    },
    getBoundingClientRect() { return { left: 0, top: 0, width: 720, height: 360 }; },
    getContext() { return makeCtx(); },
    click() { for (const fn of this._handlers.click ?? []) fn({ preventDefault() {} }); },
  };
  return el;
}

test('UI wiring: pull/retrieve/recycler/ledger panels update through the real controls', async () => {
  const ids = [
    'example', 'play', 'step', 'reset', 'rotate', 'speed', 'pull', 'retrieve',
    'board', 'ticklog', 'grants', 'divergence', 'verify', 'err', 'tick', 'gate',
    'cursor', 'room', 'delivered', 'recycler', 'rot-label', 'note', 'legend',
    'ledger', 'ledger-open',
  ];
  const registry = new Map(ids.map((id) => [id, makeEl(id)]));
  globalThis.document = {
    getElementById: (id) => registry.get(id) ?? null,
    createElement: () => makeEl('option'),
  };
  globalThis.window = {};
  globalThis.fetch = async (url) => ({
    json: async () => {
      if (url === '/api/examples') {
        return [
          { id: 'small-01' }, { id: 'complex-01' }, { id: 'full-branches-01' }, { id: 'pull-out-01' },
        ];
      }
      const m = url.match(/^\/examples\/(.+)\.json$/);
      if (m) return JSON.parse(readFileSync(new URL(`../examples/${m[1]}.json`, import.meta.url), 'utf8'));
      throw new Error(`unexpected fetch ${url}`);
    },
  });

  await import('../public/app.js');
  for (let i = 0; i < 20 && !globalThis.window.__sandbox?.sim; i++) {
    await new Promise((r) => setImmediate(r));
  }
  const state = globalThis.window.__sandbox;
  assert.ok(state.sim, 'sandbox booted with a sim');
  assert.equal(registry.get('example').children.length, 4, 'four examples listed incl. pull-out-01');
  assert.equal(registry.get('err').textContent, '');

  registry.get('example').value = 'pull-out-01';
  for (const fn of registry.get('example')._handlers.change ?? []) await fn({ target: registry.get('example') });
  assert.equal(state.config.id, 'pull-out-01');

  registry.get('step').click(); // t1：w1 在途
  assert.equal(state.sim.tick, 1);
  registry.get('pull').click(); // 拆支路，凭据取消
  assert.equal(state.branchRemoved.cancelled?.itemId, 'w1');
  assert.equal(registry.get('recycler').textContent, '1', 'recycler badge shows the cancelled item');
  assert.match(registry.get('note').textContent, /凭据已取消/);
  assert.match(registry.get('verify').innerHTML, /回收箱不重收/);
  assert.match(registry.get('verify').innerHTML, /转移凭据/);
  assert.match(registry.get('ledger-open').textContent, /开工记录/);
  assert.ok(registry.get('ledger')._tbody.innerHTML.length > 0, 'ledger rows rendered');

  registry.get('retrieve').click();
  registry.get('step').click();
  assert.equal(registry.get('err').textContent, '', 'no render errors after pull+retrieve+step');
  assert.match(registry.get('verify').innerHTML, /✔/);
});
