'use strict';
// The installation plan must make physical sense for every system, size and height, whatever its pipe lengths are.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../src/engine.js');

const data = { systems: require('../data/systems.json'), rules: require('../data/rules.json'), catalog: require('../data/catalog.json') };
const engine = createEngine(data);
const roofs = [null, { kind: 'flat', surface_height_mm: 3000 }, { kind: 'flat', surface_height_mm: 5200 }, { kind: 'pitched', ridge_distance_mm: 2500, ridge_height_mm: 6000, surface_height_mm: 4500 }];

/** Calls check(kit, where, result) for every planned kit of a wide range of requests. */
function everyPlan(check) {
  let plans = 0;
  for (const app of data.rules.appliances) for (const outlet of app.typical_outlets_mm) for (const task of ['new_build', 'retrofit_liner'])
    for (let height = 1000; height <= 20000; height += 250) for (const floors of [null, 0, 2]) for (const roof of roofs) {
      const res = engine.recommend({ appliance: app.id, task, location: 'inside', connection: 'top', outlet_mm: outlet, height_mm: height, offset_pairs: 0, floors, roof, shaft_mm: 270, shaft_depth_mm: 270, priority: 'budget' });
      res.compatible.forEach((c) => {
        if (!c.kit.layout) return;
        plans++;
        check(c.kit, `${c.system.id} ${app.id} Ø${outlet} ${task} h=${height} floors=${floors} roof=${roof ? roof.surface_height_mm : '-'}`, res);
      });
    }
  return plans;
}

test('plan: the gas path runs without a gap from the appliance outlet to the top of the cap', () => {
  const plans = everyPlan((kit, where) => {
    const path = kit.layout.inline;
    assert.equal(path[0].from_mm, 0, where);
    assert.equal(path[0].part_type, 'START', where);
    assert.equal(path[path.length - 1].part_type, 'CAP', where);
    assert.equal(path[path.length - 1].to_mm, kit.achieved_mm, where);
    for (let i = 1; i < path.length; i++) assert.equal(path[i].from_mm, path[i - 1].to_mm, where);
  });
  assert.ok(plans > 1000, 'plans were checked: ' + plans);
});

test('plan: every part of the list stands somewhere, and nothing stands that is not in the list', () => {
  everyPlan((kit, where) => {
    const placed = {};
    kit.layout.inline.concat(kit.layout.fixed).forEach((p) => { placed[p.sku] = (placed[p.sku] || 0) + 1; });
    const listed = {};
    kit.lines.forEach((l) => { listed[l.sku] = (listed[l.sku] || 0) + l.qty; });
    assert.deepEqual(placed, listed, where);
  });
});

test('plan: brackets stand on the flue, under the roof and clear of the cleaning door and the floors', () => {
  everyPlan((kit, where, res) => {
    const door = kit.layout.inline.find((p) => p.part_type === 'INSPECT');
    kit.layout.fixed.filter((p) => p.part_type === 'BRACKET').forEach((b) => {
      assert.ok(b.at_mm > 0 && b.at_mm < kit.achieved_mm, where);
      if (res.input.roof) assert.ok(b.at_mm < res.input.roof.surface_height_mm, where);
      if (door) assert.ok(b.at_mm <= door.from_mm || b.at_mm >= door.to_mm, 'bracket on the door: ' + where);
      kit.layout.crossings.filter((c) => c.kind === 'floor').forEach((c) => assert.ok(Math.abs(b.at_mm - c.at_mm) >= data.rules.params.joint_clear_mm, 'bracket inside a floor passage: ' + where));
    });
  });
});

test('plan: a pipe joint stays out of floor and roof passages, or the kit says so', () => {
  const clear = data.rules.params.joint_clear_mm;
  everyPlan((kit, where) => {
    const joints = kit.layout.inline.slice(0, -1).map((p) => p.to_mm);
    const inPassage = joints.filter((j) => kit.layout.crossings.some((c) => Math.abs(j - c.at_mm) < clear));
    assert.equal(inPassage.length, kit.layout.joints_in_crossing.length, where);
    const roof = kit.layout.joints_in_crossing.find((j) => j.kind === 'roof' && !j.assumed);
    assert.equal(!!roof, kit.notes.some((n) => /joint falls inside the roof passage/.test(n)), where);
  });
});
