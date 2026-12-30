'use strict';
// Every dimension must agree with where the parts stand and with what the person entered.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../src/engine.js');
const { build } = require('../src/geometry.js');
const data = (f) => require('../data/' + f);
const [systems, rules, catalog, geometry, environment] = ['systems.json', 'rules.json', 'catalog.json', 'geometry.json', 'environment.json'].map(data);

const engine = createEngine({ systems, rules, catalog });
const asked = { appliance: 'wood_stove', outlet_mm: 150, task: 'new_build', location: 'inside', connection: 'back', height_mm: 5000, offset_pairs: 0, priority: 'budget' };
function model(patch) {
  const r = engine.recommend({ ...asked, ...patch });
  const candidate = r.compatible.find((c) => c.system.id === 'twin-316');
  return { r, candidate, m: build({ candidate, input: r.input, rules, catalog, geometry, environment }) };
}
const cases = [{}, { height_mm: 2000 }, { height_mm: 9000, wall_gap_mm: 400, run_mm: 1500 }, { height_mm: 6500, wall_gap_mm: 50, floors: 2 }];
const of = (m, kind) => m.dimensions.filter((d) => d.kind === kind);

test('dimensions: the chain of supports and the piece above the last one add up to the height above the lowest support', () => {
  for (const patch of cases) {
    const { m, candidate } = model(patch);
    const chain = m.dimensions.filter((d) => d.group === 'supports');
    const top = of(m, 'outlet_to_top')[0].value_mm;
    assert.equal(top, candidate.kit.achieved_mm);
    assert.equal(chain.reduce((s, d) => s + d.value_mm, 0), top - chain[0].from[2]);
    chain.slice(1).forEach((d, n) => assert.equal(d.from[2], chain[n].to[2]));
  }
});

test('dimensions: each figure is the distance between its two points, and each part along the flue has its length', () => {
  for (const patch of cases) {
    const { m } = model(patch);
    m.dimensions.filter((d) => d.from).forEach((d) => {
      assert.ok(Math.abs(Math.hypot(...d.to.map((v, i) => v - d.from[i])) - d.value_mm) <= 1, `${d.id} is ${d.value_mm}`);
    });
    const along = m.instances.filter((i) => i.layer === 'flue' && i.from.join() !== i.to.join());
    assert.deepEqual(of(m, 'section_length').map((d) => d.parts[0]), along.map((i) => i.instance_id));
    assert.equal(new Set(m.dimensions.map((d) => d.id)).size, m.dimensions.length);
    const known = new Set(m.instances.map((i) => i.instance_id));
    m.dimensions.forEach((d) => d.parts.forEach((id) => assert.ok(known.has(id), id)));
  }
});

test('dimensions: the source is told apart: entered, assumed, worked out, not known', () => {
  const plain = model({}).m, given = model({ wall_gap_mm: 120 }).m;
  assert.equal(of(plain, 'wall_gap')[0].status, 'assumed');
  assert.deepEqual([of(given, 'wall_gap')[0].status, of(given, 'wall_gap')[0].value_mm], ['input', 120]);
  assert.equal(of(plain, 'casing_diameter')[0].value_mm, plain.outer_diameter_mm);
  assert.equal(of(plain, 'flue_diameter')[0].value_mm, 150);
  const reach = of(plain, 'branch_reach')[0];
  assert.deepEqual([reach.status, reach.value_mm, reach.from], ['unknown', null, undefined]);
  plain.dimensions.forEach((d) => {
    assert.ok(['input', 'derived', 'assumed', 'unknown'].includes(d.status), d.id);
    assert.equal(d.value_mm === null, d.status === 'unknown', d.id);
  });
});

test('dimensions: a part marked as a support in the data joins the chain without any other change', () => {
  const extra = JSON.parse(JSON.stringify(geometry));
  extra.profiles.PLATE.support = true;
  const { r, candidate, m } = model({ height_mm: 6500, floors: 2 });
  const marked = build({ candidate, input: r.input, rules, catalog, geometry: extra, environment });
  assert.ok(marked.dimensions.filter((d) => d.group === 'supports').length > m.dimensions.filter((d) => d.group === 'supports').length);
});

// a flat camera looking at the model from the front: 1 mm is k pixels, x runs to the left, z up
const { layoutDimensions, cutRange, cutPlane } = require('../docs/view3d.js');
const front = (k) => ([x, y, z]) => ({ x: 800 - x * k, y: 900 - z * k, perMm: k });
const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const lay = (m, k, taken) => layoutDimensions(m.dimensions.filter((d) => d.from), front(k), { width: 1600, height: 1000 }, m.outer_diameter_mm / 2, taken);

test('dimensions on screen: labels never lie on each other, and small ones wait for a closer look', () => {
  for (const patch of cases) {
    const { m } = model(patch);
    const corner = { x: 300, y: 200, w: 200, h: 200 };
    for (const k of [0.05, 0.1, 0.4]) {
      const { items } = lay(m, k, [corner]);
      items.forEach((a, n) => {
        assert.ok(!meet(a.label, corner), a.id);
        items.slice(n + 1).forEach((b) => assert.ok(!meet(a.label, b.label), `${a.id} and ${b.id} at ${k}`));
      });
    }
    const far = lay(m, 0.1), close = lay(m, 0.4);
    assert.ok(!far.items.some((i) => i.id.startsWith('flue_diameter')), '15 px of pipe');
    assert.ok(far.crowded > 0);
    assert.ok(close.items.some((i) => i.id.startsWith('flue_diameter')));
  }
});

test('dimensions on screen: one seen end on is left out, and the mark of the source leads the figure', () => {
  const { m } = model({ wall_gap_mm: 120, height_mm: 3000 });
  const gap = m.dimensions.filter((d) => d.kind === 'wall_gap');
  const side = ([x, y, z]) => ({ x: 800 + y * 0.4, y: 900 - z * 0.4, perMm: 0.4 });
  assert.deepEqual(layoutDimensions(gap, side, { width: 1600, height: 1000 }, 100).items, []);
  assert.equal(layoutDimensions(gap, front(0.4), { width: 1600, height: 1000 }, 100).items[0].text, '\u270e 120');
});

test('section plane: each direction keeps the side it says, over the whole of the range', () => {
  const { m } = model({ height_mm: 5000 });
  // three.js takes a point with x, y (the model's z) and z (minus the model's y), in metres, and keeps what is not below zero
  const kept = (plane, [x, y, z]) => plane.normal[0] * x / 1000 + plane.normal[1] * z / 1000 + plane.normal[2] * -y / 1000 + plane.constant >= 0;
  assert.deepEqual([kept(cutPlane('y', 100), [0, 90, 0]), kept(cutPlane('y', 100), [0, 110, 0])], [true, false]);
  assert.deepEqual([kept(cutPlane('x', 100), [110, 0, 0]), kept(cutPlane('x', 100), [90, 0, 0])], [true, false]);
  assert.deepEqual([kept(cutPlane('z', 100), [0, 0, 90]), kept(cutPlane('z', 100), [0, 0, 110])], [true, false]);
  for (const axis of ['x', 'y', 'z']) {
    const r = cutRange(m, axis);
    assert.ok(r.min <= r.home && r.home <= r.max, axis);
    [r.min, r.max, r.home].forEach((v) => assert.equal(Math.abs(v % 10), 0, axis));
  }
});

test('dimensions on screen: in a narrow picture the whole height is still labelled, and diameters say they are diameters', () => {
  const { m } = model({ height_mm: 6000 });
  const narrow = ([x, y, z]) => ({ x: 185 - (x - m.room.flue_axis_x_mm) * 0.04, y: 330 - z * 0.045, perMm: 0.043 });
  const { items } = layoutDimensions(m.dimensions.filter((d) => d.from), narrow, { width: 370, height: 370 }, 100, [{ x: 280, y: 0, w: 90, h: 140 }]);
  assert.ok(items.some((i) => i.id === 'outlet_to_top#1'));
  items.forEach((i) => assert.ok(i.label.x >= 0 && i.label.x + i.label.w <= 370, i.id));
  const close = lay(m, 0.4).items.find((i) => i.id === 'flue_diameter#1');
  assert.equal(close.text, '\u2211 \u00d8150');
});
