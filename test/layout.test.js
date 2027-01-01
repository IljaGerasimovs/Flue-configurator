'use strict';
// The installation plan must make physical sense for every system, size and height, whatever its pipe lengths are.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../src/engine.js');

const data = { systems: require('../data/systems.json'), rules: require('../data/rules.json'), catalog: require('../data/catalog.json') };
const engine = createEngine(data);
const roofs = [null, { kind: 'flat', surface_height_mm: 3000 }, { kind: 'flat', surface_height_mm: 5200 }, { kind: 'pitched', ridge_distance_mm: 2500, ridge_height_mm: 6000, surface_height_mm: 4500 }];

const ways = [['inside', 'top'], ['inside', 'back'], ['outside', 'top'], ['outside', 'back']];
const runs = [null, 0, 900, 1700];

/** Calls check(kit, where, result) for every kit of a wide range of requests without offsets, and of a sample of requests with one or two. */
function everyPlan(check) {
  let plans = 0, n = 0;
  const ask = (input) => {
    const res = engine.recommend({ shaft_mm: 270, shaft_depth_mm: 270, priority: 'budget', ...input });
    res.compatible.forEach((c) => {
      assert.ok(c.kit.layout, 'no plan: ' + c.system.id);
      plans++;
      check(c.kit, `${c.system.id} ${input.appliance} Ø${input.outlet_mm} ${input.task} ${input.location} ${input.connection} run=${input.run_mm} h=${input.height_mm} floors=${input.floors} roof=${input.roof ? input.roof.surface_height_mm : '-'} offsets=${input.offset_pairs}/${input.offset_mm}`, res);
    });
  };
  for (const app of data.rules.appliances) for (const outlet of app.typical_outlets_mm) for (const task of ['new_build', 'retrofit_liner'])
    for (const [location, connection] of ways) {
      if (task === 'retrofit_liner' && location === 'outside') continue;
      const q = { appliance: app.id, task, location, connection, outlet_mm: outlet };
      for (let height = 1000; height <= 20000; height += 250) for (const floors of [null, 0, 2]) for (const roof of roofs) {
        ask({ ...q, run_mm: runs[n++ % runs.length], height_mm: height, offset_pairs: 0, floors, roof });
      }
      for (let height = 3000; height <= 20000; height += 750) for (const floors of [null, 0, 2]) for (const roof of roofs) for (const offset_pairs of [1, 2]) {
        ask({ ...q, run_mm: runs[n++ % runs.length], height_mm: height, offset_pairs, offset_mm: [200, 300, 450, 600][n % 4], floors, roof });
      }
    }
  return plans;
}

test('plan: the gas path runs without a gap from the appliance outlet to the top of the cap', () => {
  const plans = everyPlan((kit, where) => {
    const path = kit.layout.inline;
    assert.deepEqual([path[0].from_mm <= 0, path[0].from_x_mm], [true, 0], where);
    assert.equal(path[path.length - 1].part_type, 'CAP', where);
    assert.equal(path[path.length - 1].to_mm, kit.achieved_mm, where);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      assert.equal(b.from_x_mm, a.to_x_mm, 'sideways gap: ' + where);
      assert.equal(b.from_off_mm || 0, a.to_off_mm || 0, 'gap at an offset: ' + where);
      if (b.inlet_mm !== undefined) assert.equal(a.to_mm, b.inlet_mm, 'the pipe misses the inlet: ' + where);
      else assert.equal(b.from_mm, a.to_mm, 'gap: ' + where);
    }
  });
  assert.ok(plans > 5000, 'plans were checked: ' + plans);
});

test('plan: every part of the list stands somewhere, and nothing stands that is not in the list', () => {
  everyPlan((kit, where) => {
    const placed = {};
    kit.layout.inline.concat(kit.layout.fixed).filter((p) => p.sku).forEach((p) => { placed[p.sku] = (placed[p.sku] || 0) + 1; });
    const listed = {};
    kit.lines.forEach((l) => { listed[l.sku] = (listed[l.sku] || 0) + l.qty; });
    assert.deepEqual(placed, listed, where);
  });
});

test('plan: brackets stand on the flue, under the roof and clear of the cleaning door and the floors', () => {
  everyPlan((kit, where, res) => {
    const doors = kit.layout.inline.filter((p) => p.part_type === 'INSPECT');
    kit.layout.fixed.filter((p) => p.part_type === 'BRACKET').forEach((b) => {
      assert.ok(b.at_mm > 0 && b.at_mm < kit.achieved_mm, where);
      if (res.input.roof) assert.ok(b.at_mm < res.input.roof.surface_height_mm, where);
      doors.forEach((door) => assert.ok(b.at_mm <= door.from_mm || b.at_mm >= door.to_mm, 'bracket on a door: ' + where));
      // the bracket is made for the distance the flue has from the wall at that height
      const item = data.catalog.items.find((i) => i.sku === b.sku), gap = res.input.gap_mm + (b.off_mm || 0);
      assert.ok(gap >= item.range_min && gap <= item.range_max, `bracket ${b.sku} for ${gap} mm: ` + where);
      const tee = kit.layout.inline.find((p) => p.part_type === 'TEE');
      const clean = kit.layout.fixed.find((p) => p.part_type === 'CLEAN');
      if (tee) assert.ok(b.at_mm >= tee.to_mm || b.at_mm <= clean.at_mm, 'bracket on the tee or the cleaning section: ' + where);
      kit.layout.crossings.filter((c) => c.kind === 'floor' && kit.layout.passes).forEach((c) => assert.ok(Math.abs(b.at_mm - c.at_mm) >= data.rules.params.joint_clear_mm, 'bracket inside a floor passage: ' + where));
    });
  });
});

test('plan: a pipe joint stays out of floor and roof passages, or the kit says so', () => {
  const clear = data.rules.params.joint_clear_mm;
  everyPlan((kit, where) => {
    const column = kit.layout.inline.findIndex((p) => p.part_type === 'START' || p.part_type === 'TEE');
    const joints = kit.layout.inline.slice(column, -1).map((p) => p.to_mm);
    const inPassage = joints.filter((j) => (kit.layout.passes ? kit.layout.crossings.filter((c) => c.kind !== 'eave') : []).some((c) => Math.abs(j - c.at_mm) < clear));
    assert.equal(inPassage.length, kit.layout.joints_in_crossing.length, where);
    const roof = kit.layout.joints_in_crossing.find((j) => j.kind === 'roof' && !j.assumed);
    assert.equal(!!roof, kit.notes.some((n) => /joint falls inside the roof passage/.test(n)), where);
  });
});

test('plan: on the facade the pipe reaches through the wall and its joints stay out of it, or the kit says so', () => {
  everyPlan((kit, where, res) => {
    if (res.input.location !== 'outside') return;
    const w = kit.layout.wall;
    assert.ok(w.from_x_mm >= 0 && w.to_x_mm - w.from_x_mm === data.rules.params.facade_wall_mm, where);
    const run = kit.layout.inline.filter((p) => p.horizontal);
    const tee = kit.layout.inline.find((p) => p.part_type === 'TEE');
    const system = data.systems.systems.find((s) => s.id === data.catalog.items.find((i) => i.sku === tee.sku).system_id);
    const casing = data.catalog.items.find((i) => i.sku === tee.sku).diameter_mm + system.outer_extra_mm;
    assert.equal(tee.from_x_mm - casing / 2 - w.to_x_mm, res.input.gap_mm, 'the gap is from the wall to the casing: ' + where);
    assert.ok(run.length && run[run.length - 1].to_x_mm >= w.to_x_mm, 'short of the outside face: ' + where);
    const inWall = run.slice(0, -1).filter((p) => p.to_x_mm > w.from_x_mm && p.to_x_mm < w.to_x_mm);
    assert.equal(inWall.length, kit.layout.joints_in_wall.length, where);
    assert.equal(inWall.length > 0, kit.notes.some((n) => /inside the wall/.test(n)), where);
  });
});

test('plan: an offset is elbow, slanted pipe, elbow at 45°, and the flue ends where the number of offsets says', () => {
  const { elbow45_along_mm: along, elbow45_across_mm: across, joint_clear_mm: clear } = data.rules.params;
  const seen = { 1: 0, 2: 0 };
  everyPlan((kit, where, res) => {
    const pairs = res.input.offset_pairs;
    if (!pairs) { assert.equal(kit.offset, null, where); return; }
    seen[pairs]++;
    const { rise_mm: rise, shift_mm: shift } = kit.offset;
    assert.equal(rise - 2 * along, shift - 2 * across, 'not 45°: ' + where);
    const column = kit.layout.inline.slice(kit.layout.inline.findIndex((p) => p.part_type === 'START' || p.part_type === 'TEE'));
    const parts = column.filter((p) => p.part_type === 'ELBOW45' || p.slanted);
    // nothing but elbows and slanted pipes moves the flue sideways
    column.filter((p) => !parts.includes(p)).forEach((p) => assert.equal(p.from_off_mm, p.to_off_mm, p.part_type + ' leans: ' + where));
    const elbows = parts.map((p, i) => (p.part_type === 'ELBOW45' ? i : -1)).filter((i) => i >= 0);
    assert.equal(elbows.length, 2 * pairs, where);
    const through = kit.layout.passes ? kit.layout.crossings.filter((c) => c.kind === 'floor') : [];
    const below = kit.layout.crossings.find((c) => c.kind === 'roof' || c.kind === 'eave').at_mm;
    for (let k = 0; k < pairs; k++) {
      const unit = parts.slice(elbows[2 * k], elbows[2 * k + 1] + 1), side = k ? -1 : 1;
      const bottom = unit[0], top = unit[unit.length - 1];
      unit.forEach((p, i) => { if (i) assert.equal(p.from_mm, unit[i - 1].to_mm, 'the offset is broken: ' + where); });
      assert.equal(top.to_mm - bottom.from_mm, rise, 'height of the offset: ' + where);
      assert.equal(top.to_off_mm - bottom.from_off_mm, side * shift, 'shift of the offset: ' + where);
      unit.slice(1, -1).forEach((p) => assert.equal(p.to_mm - p.from_mm, Math.abs(p.to_off_mm - p.from_off_mm), 'slanted pipe not at 45°: ' + where));
      assert.ok(top.to_mm <= below - clear, 'an offset at or above the roof: ' + where);
      through.forEach((c) => assert.ok(top.to_mm <= c.at_mm - clear || bottom.from_mm >= c.at_mm + clear, 'an offset in a floor passage: ' + where));
      kit.layout.fixed.filter((p) => p.part_type === 'BRACKET').forEach((b) => assert.ok(b.at_mm <= bottom.from_mm - clear || b.at_mm >= top.to_mm + clear, 'bracket on an offset: ' + where));
    }
    assert.equal(column[column.length - 1].to_off_mm, pairs === 1 ? shift : 0, where);
    // whatever the foot has, a door stands right above the first offset
    const doors = column.filter((p) => p.part_type === 'INSPECT');
    assert.equal(doors.length, column[0].part_type === 'TEE' ? 1 : 2, 'cleaning doors: ' + where);
    assert.equal(doors[doors.length - 1].from_mm, parts[elbows[1]].to_mm, where);
    const listed = (test) => kit.lines.filter(test).reduce((s, l) => s + l.qty, 0);
    const bend = res.input.location === 'outside' && res.input.connection === 'top' ? 2 : 0;
    assert.equal(listed((l) => l.part_type === 'ELBOW45'), 2 * pairs + bend, where);
    assert.equal(listed((l) => l.slanted), column.filter((p) => p.slanted).length, where);
    // whatever is mounted stands on the axis where it has got to
    kit.layout.fixed.forEach((f) => {
      const on = column.find((p) => f.at_mm >= p.from_mm && f.at_mm <= p.to_mm);
      if (on && on.from_off_mm === on.to_off_mm) assert.equal(f.off_mm, on.from_off_mm, f.part_type + ' beside the flue: ' + where);
    });
  });
  assert.ok(seen[1] > 500 && seen[2] > 500, 'offsets were checked: ' + JSON.stringify(seen));
});

test('plan: offsets that cannot be placed are refused with a reason, never dropped', () => {
  const res = engine.recommend({ appliance: 'wood_stove', task: 'new_build', location: 'inside', outlet_mm: 150, height_mm: 6000, offset_pairs: 2, floors: 2, priority: 'budget' });
  for (const c of res.compatible) assert.equal(c.kit.layout.inline.filter((p) => p.part_type === 'ELBOW45').length, 4);
  const why = res.rejected.find((r) => r.system.id === 'twin-316');
  assert.ok(!res.compatible.some((c) => c.system.id === 'twin-316') ? why.reasons.some((q) => /offset/i.test(q.text)) : true);
});

test('a cleaning door above an offset that is out of reach is said to need a ladder, measured from the floor under it where there is one', () => {
  const said = (patch) => {
    const res = engine.recommend({ appliance: 'wood_stove', outlet_mm: 150, task: 'new_build', priority: 'budget', location: 'inside', connection: 'top', height_mm: 7000, offset_pairs: 1, ...patch });
    const kit = res.compatible.find((c) => c.system.id === 'twin-316').kit;
    const door = kit.layout.inline.find((s) => s.part_type === 'INSPECT' && s.from_off_mm);
    return { notes: kit.notes.filter((n) => /ladder/.test(n)), door, kit };
  };
  const facade = said({ location: 'outside' });
  assert.equal(facade.notes.length, 1);
  assert.ok(facade.notes[0].includes(String(Math.round((facade.door.from_mm + facade.door.to_mm) / 2))), facade.notes[0]);
  assert.match(facade.notes[0], /above the appliance outlet/);
  // indoors a floor under the door is what one stands on
  assert.deepEqual(said({}).notes, []);
  const open = said({ floors: 0 });
  assert.equal(open.notes.length, 1);
  assert.match(open.notes[0], /no floor under it/);
  assert.match(said({ floors: 0, appliance: 'open_fireplace' }).notes[0], /above the smoke hood/);
  // under the door stands a floor, but far below it
  const tall = said({ height_mm: 9000, floors: 2 });
  assert.equal(tall.notes.length, 1);
  assert.match(tall.notes[0], /above the floor under it/);
  assert.ok(tall.notes[0].includes(String(Math.round((tall.door.from_mm + tall.door.to_mm) / 2) - tall.kit.layout.crossings[0].at_mm)), tall.notes[0]);
  assert.deepEqual(said({ offset_pairs: 0, location: 'outside' }).notes, []);
});
