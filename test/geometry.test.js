'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../src/engine.js');
const { build } = require('../src/geometry.js');
const data = (f) => require('../data/' + f);
const [systems, rules, catalog, geometry, environment] = ['systems.json', 'rules.json', 'catalog.json', 'geometry.json', 'environment.json'].map(data);

const engine = createEngine({ systems, rules, catalog });
const asked = { appliance: 'wood_stove', outlet_mm: 150, task: 'new_build', location: 'inside', connection: 'back', height_mm: 5000, offset_pairs: 0, priority: 'budget', run_mm: 500 };
function cases() {
  const out = [];
  for (const height_mm of [3500, 5000, 7000, 9000]) for (const run_mm of [0, 500, 2000]) for (const wall_gap_mm of [50, 75, 99, 100, 400]) {
    const r = engine.recommend({ ...asked, height_mm, run_mm, wall_gap_mm });
    const candidate = r.compatible.find((c) => c.system.id === 'twin-316');
    if (candidate && candidate.kit.ok) out.push({ where: `${height_mm} ${run_mm} ${wall_gap_mm}`, candidate, model: build({ candidate, input: r.input, rules, catalog, geometry, environment }), input: r.input });
  }
  return out;
}
const all = cases();

test('geometry: every unit of the parts list is one instance, and nothing else is', () => {
  assert.ok(all.length > 20);
  for (const { where, candidate, model } of all) {
    const count = {};
    model.instances.forEach((i) => { count[i.bom_line] = (count[i.bom_line] || 0) + 1; });
    candidate.kit.lines.forEach((l, n) => assert.equal(count[n + 1], l.qty, `${l.sku}: ${where}`));
    model.instances.forEach((i) => assert.equal(candidate.kit.lines[i.bom_line - 1].sku, i.sku, where));
    assert.equal(new Set(model.instances.map((i) => i.instance_id)).size, model.instances.length, where);
  }
});

test('geometry: each SKU of the kit has one profile, and parts of different shape do not share one', () => {
  for (const { where, candidate, model } of all) {
    const skus = [...new Set(candidate.kit.lines.map((l) => l.sku))];
    assert.deepEqual(Object.keys(model.sku_profile).sort(), skus.sort(), where);
    assert.equal(new Set(Object.values(model.sku_profile)).size, skus.length, where);
    model.instances.forEach((i) => assert.equal(model.profiles[i.geometry_profile].part_type, i.part_type, where));
  }
});

test('geometry: every figure says where it comes from, and an unknown one has no value', () => {
  for (const { where, model } of all) {
    const figures = [...Object.values(model.profiles).flatMap((p) => Object.entries(p.params)), ...Object.entries(model.room.parameters)];
    for (const [name, f] of figures) {
      assert.ok(geometry.statuses.includes(f.status), name);
      assert.equal(f.value === null, f.status === 'unknown', name + ': ' + where);
      if (f.status !== 'unknown') assert.ok(f.value !== undefined && !Number.isNaN(f.value), name + ': ' + where);
    }
  }
  assert.equal(Object.keys(geometry.profiles).sort().join(), [...new Set(catalog.items.map((i) => i.part_type))].sort().join(), 'a profile for each part type of the catalog');
});

test('geometry: the layers of the tube add up to the outer diameter the engine uses', () => {
  const p = all[0].model.profiles['twin-316:TEE:150'].params;
  const sum = p.inner_flue_diameter_mm.value + 2 * (p.inner_wall_mm.value + p.insulation_mm.value + p.casing_wall_mm.value);
  assert.equal(sum, p.outer_diameter_mm.value);
  assert.equal(p.outer_diameter_mm.value, 200);
});

test('geometry: the run enters the tee at its branch and the drain ends above the floor', () => {
  for (const { where, model } of all) {
    const tee = model.instances.find((i) => i.part_type === 'TEE');
    const rise = model.profiles[tee.geometry_profile].params.branch_axis_above_bottom_mm.value;
    assert.ok(Math.abs(tee.from[2] + rise - tee.branch.at[2]) <= 1, 'branch level: ' + where);
    const run = model.instances.filter((i) => i.part_type === 'PIPE' && i.from[0] !== i.to[0]);
    if (run.length) assert.deepEqual(run[run.length - 1].to, tee.branch.at, 'end of the run: ' + where);
    const clean = model.instances.find((i) => i.part_type === 'CLEAN');
    const c = model.profiles[clean.geometry_profile].params;
    const base = model.instances.find((i) => i.part_type === 'BASE');
    assert.equal(base.from[2], clean.from[2], 'the section stands on the base: ' + where);
    assert.ok(clean.from[2] - c.drain_length_mm.value > model.room.floor_z_mm, 'drain: ' + where);
    assert.ok(model.profiles[base.geometry_profile].params.drain_hole_diameter_mm.value > c.drain_diameter_mm.value, 'drain hole: ' + where);
  }
});

test('geometry: a part with a length takes that much of the flue, less the joint where the next one goes over it', () => {
  for (const { where, model } of all) {
    model.instances.filter((i) => ['PIPE', 'TEE', 'CLEAN', 'CAP'].includes(i.part_type)).forEach((i) => {
      const p = model.profiles[i.geometry_profile].params;
      const long = i.part_type === 'PIPE' ? p.length_mm.value - p.joint_overlap_mm.value : (p.length_mm || p.height_mm).value;
      const taken = i.from[0] !== i.to[0] ? i.to[0] - i.from[0] : i.to[2] - i.from[2];
      assert.equal(taken, long, i.instance_id + ': ' + where);
    });
  }
});

const reachOf = (model, i) => {
  const p = model.profiles[i.geometry_profile].params;
  return i.part_type === 'PLATE' ? p.side_mm.value / 2 : p.inner_side_mm.value / 2 + p.bar_section_mm.value;
};

test('geometry: no plate or frame goes into the wall, and one is trimmed only when the wall is in its way', () => {
  for (const { where, model, input } of all) {
    const { wall, roof } = model.room;
    model.instances.filter((i) => i.part_type === 'PLATE' || i.part_type === 'JOIST').forEach((i) => {
      const reach = i.from[0] + reachOf(model, i);
      if (i.tilt_deg !== undefined) {   // the frame in the roof lies above the top of the wall
        const under = roof.mid_z_at_axis_mm + roof.dz_per_dx * (wall.face_x_mm - roof.axis_x_mm) - roof.vertical_thickness_mm / 2;
        assert.ok(under <= wall.top_at_face_z_mm, where);
        return;
      }
      assert.ok(Math.min(reach, i.cut_at_x_mm || Infinity) <= wall.face_x_mm, i.instance_id + ': ' + where);
      assert.equal(i.cut_at_x_mm !== undefined, input.gap_mm < 100, i.instance_id + ': ' + where);
    });
    model.room.slabs.forEach((sl) => assert.ok(sl.opening_x_mm[1] <= wall.face_x_mm, where));
    const trimmed = all.find((c) => c.where === where).candidate.kit.notes.some((t) => /has to be cut to fit/.test(t));
    assert.equal(trimmed, model.instances.some((i) => i.cut_at_x_mm !== undefined), 'the kit says it: ' + where);
  }
});

test('geometry: a bracket is fixed to the wall only where the wall reaches it', () => {
  const steep = [];
  for (const height_mm of [2000, 2250, 5000]) for (const wall_gap_mm of [100, 800]) for (const roof_pitch_deg of [30, 45, 60]) {
    const r = engine.recommend({ ...asked, height_mm, wall_gap_mm, roof_pitch_deg });
    const candidate = r.compatible.find((c) => c.system.id === 'twin-316');
    if (!candidate || !candidate.kit.ok) continue;
    const model = build({ candidate, input: r.input, rules, catalog, geometry, environment });
    model.instances.filter((i) => i.part_type === 'BRACKET').forEach((i) => {
      steep.push(i.fixed_to);
      if (i.fixed_to === 'wall') assert.ok(i.from[2] < model.room.wall.top_at_face_z_mm, i.instance_id);
      else assert.equal(i.towards_wall, undefined);
    });
  }
  assert.ok(steep.includes('wall') && steep.includes('roof structure'));
});

test('geometry: the material of each system names the insulation its layers leave', () => {
  const walls = geometry.systems['twin-316'];
  const found = systems.systems.filter((s) => /mm mineral wool/.test(s.material));
  assert.equal(found.length, 2);
  for (const s of found) {
    assert.equal(Number(s.material.match(/(\d+) mm mineral wool/)[1]), s.outer_extra_mm / 2 - walls.inner_wall_mm.value - walls.casing_wall_mm.value, s.id);
  }
});

test('geometry: the limits of what is displayed change no part and no check', () => {
  const { candidate, input, model } = all[0];
  const wider = JSON.parse(JSON.stringify(environment));
  wider.display.value.each_side_mm *= 3;
  const other = build({ candidate, input, rules, catalog, geometry, environment: wider });
  assert.deepEqual(other.instances, model.instances);
  assert.notDeepEqual(other.room.display, model.room.display);
});

test('geometry: the wall stands the asked gap from the casing and the door can be reached', () => {
  const crosses = (a, b) => ['x_mm', 'y_mm', 'z_mm'].every((k) => a[k][0] < b[k][1] && b[k][0] < a[k][1]);
  for (const { where, model, input } of all) {
    const { room } = model;
    assert.equal(room.wall.face_x_mm - (room.flue_axis_x_mm + model.outer_diameter_mm / 2), input.gap_mm, where);
    const door = model.instances.find((i) => i.part_type === 'CLEAN').door_faces;
    assert.notDeepEqual(door, [1, 0, 0], 'not into the wall: ' + where);
    const wall = { x_mm: [room.wall.face_x_mm, room.wall.face_x_mm + room.wall.thickness_mm], y_mm: [-1e6, 1e6], z_mm: [-1e6, 1e6] };
    assert.ok(!crosses(room.service_zones[0], wall), 'wall in the way: ' + where);
    if (room.appliance.x_mm[1] <= room.service_zones[0].x_mm[0]) assert.ok(!crosses(room.service_zones[0], room.appliance), 'appliance in the way: ' + where);
    assert.ok(room.service_zones[0].z_mm[0] > room.floor_z_mm, 'above the floor: ' + where);
  }
});
