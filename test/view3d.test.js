'use strict';
// The scene itself is measured: where each part really ends up once three.js has placed it. No browser is needed for that.
const test = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('../docs/vendor/three.min.js');
const { buildScene, applyVisibility, applyHighlight, LAYERS, mount, cutRange, cutPlane } = require('../docs/view3d.js');
const { createEngine } = require('../src/engine.js');
const { build, covers, refusal } = require('../src/geometry.js');
const data = (f) => require('../data/' + f);
const [systems, rules, catalog, geometry, environment] = ['systems.json', 'rules.json', 'catalog.json', 'geometry.json', 'environment.json'].map(data);

const engine = createEngine({ systems, rules, catalog });
const asked = { appliance: 'wood_stove', outlet_mm: 150, task: 'new_build', location: 'inside', connection: 'back', height_mm: 5000, offset_pairs: 0, priority: 'budget', run_mm: 500 };
function scene(patch, system = 'twin-316') {
  const r = engine.recommend({ ...asked, ...patch });
  const model = build({ candidate: r.compatible.find((c) => c.system.id === system), input: r.input, rules, catalog, geometry, environment });
  const built = buildScene(THREE, model);
  built.root.updateMatrixWorld(true);
  const boxes = built.parts.children.map((g) => ({ ...g.userData, box: new THREE.Box3().setFromObject(g, true) }));
  return { model, built, boxes };
}
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
const cases = [{}, { wall_gap_mm: 50 }, { wall_gap_mm: 400, height_mm: 7000, run_mm: 2000 }, { wall_gap_mm: 800, height_mm: 2000, roof_pitch_deg: 60 }];

test('3D: one drawn object for each part of the list, under its own instance_id', () => {
  for (const patch of cases) {
    const { model, boxes } = scene(patch);
    assert.deepEqual(boxes.map((b) => b.instance_id), model.instances.map((i) => i.instance_id));
    boxes.forEach((b) => assert.ok(!b.not_drawn && !b.box.isEmpty(), b.instance_id));
  }
});

test('3D: pipes, tee and cleaning section stand where the plan puts them, 200 mm across', () => {
  for (const patch of cases) {
    const { model, boxes } = scene(patch);
    model.instances.forEach((i, n) => {
      if (!['PIPE', 'TEE'].includes(i.part_type)) return;
      const b = boxes[n].box, level = i.from[0] === i.to[0];
      if (level) {
        near(b.min.z, i.from[2], 1, i.instance_id + ' bottom');
        near(b.max.z, i.to[2], 1, i.instance_id + ' top');
        near(b.max.x - b.min.x, 203, 2, i.instance_id + ' width');
      } else {
        near(b.min.x, i.from[0], 4, i.instance_id + ' start');
        near(b.max.x, i.to[0], 4, i.instance_id + ' end');
      }
    });
  }
});

test('3D: the door and the free space are on the room side, the drain hangs below', () => {
  const { model, built, boxes } = scene({});
  const clean = boxes.find((b) => b.part_type === 'CLEAN'), i = model.instances.find((x) => x.part_type === 'CLEAN');
  near(clean.box.max.y, 103, 1, 'the door stands proud of the casing towards the room');
  near(clean.box.min.y, -101.5, 1, 'and nothing sticks out at the back');
  near(clean.box.min.z, i.from[2] - 60, 1, 'drain');
  assert.ok(new THREE.Box3().setFromObject(built.zone).min.y >= 99);
});

test('3D: nothing fixed to the building goes into the wall, and the bracket arms reach it', () => {
  for (const patch of cases) {
    const { model, boxes } = scene(patch);
    const face = model.room.wall.face_x_mm;
    model.instances.forEach((i, n) => {
      const b = boxes[n].box;
      if (['PLATE', 'JOIST'].includes(i.part_type) && i.tilt_deg === undefined) assert.ok(b.max.x <= face + 0.5, i.instance_id);
      if (i.part_type === 'BASE' || (i.part_type === 'BRACKET' && i.fixed_to === 'wall')) near(b.max.x, face, 0.5, i.instance_id);
      if (i.part_type === 'BRACKET' && i.fixed_to !== 'wall') assert.ok(b.max.x < face, i.instance_id);
    });
  }
});

test('3D: the whole group is turned so that height is up and the room is in front', () => {
  const { built } = scene({});
  built.root.rotation.x = -Math.PI / 2;
  built.root.scale.setScalar(0.001);
  built.root.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(built.parts, true);
  assert.ok(b.max.y > 4.9 && b.max.y < 6, 'the cap is about 5 m up');
  const door = new THREE.Box3().setFromObject(built.zone);
  assert.ok(door.max.z < 0, 'the room side is towards -z');
});

test('3D: the branch and the body of the tee open into each other', () => {
  const { model, built } = scene({});
  const F = model.room.flue_axis_x_mm, tee = model.instances.findIndex((i) => i.part_type === 'TEE');
  const run = model.instances.findIndex((i) => i.part_type === 'PIPE' && i.from[0] !== i.to[0] && i.to[0] === F);
  const middles = (mesh) => {
    mesh.updateMatrix();
    const at = mesh.geometry.getAttribute('position'), index = mesh.geometry.getIndex().array, out = [];
    for (let n = 0; n < index.length; n += 3) {
      const m = new THREE.Vector3();
      for (let k = 0; k < 3; k++) m.add(new THREE.Vector3().fromBufferAttribute(at, index[n + k]));
      out.push(m.divideScalar(3).applyMatrix4(mesh.matrix));
    }
    return out;
  };
  const channel = 2;   // casing, insulation, channel
  assert.ok(middles(built.parts.children[run].children[channel]).every((q) => Math.hypot(q.x - F, q.y) >= 74), 'the run does not reach into the channel');
  const body = middles(built.parts.children[tee].children[channel]);
  assert.ok(body.every((q) => !(q.x < F && Math.hypot(q.y, q.z - model.instances[tee].branch.at[2]) < 74)), 'there is an opening');
  assert.ok(body.length > 1000, 'and the rest of the body is there');
});

// Every part type has to be drawn in every request the view is offered for, not only in the few picked above
test('3D: over heights, roofs, floors and gaps every line of the list is drawn, and a roof brace stands on the roof', () => {
  const roofs = [null, { kind: 'flat', surface_height_mm: 2500 }, { kind: 'pitched', surface_height_mm: 3500, ridge_height_mm: 5000, ridge_distance_mm: 2000 }];
  const seen = new Set();
  for (const appliance of ['wood_stove', 'gas_boiler', 'oil_boiler']) for (const height_mm of [2000, 5000, 9000]) for (const roof of roofs)
    for (const roof_pitch_deg of [0, 25, 60]) for (const floors of [0, 3]) for (const wall_gap_mm of [50, 800]) {
      const r = engine.recommend({ ...asked, appliance, height_mm, roof, roof_pitch_deg, floors, wall_gap_mm });
      const candidate = r.compatible.find((c) => c.system.id === 'twin-316');
      if (!candidate || !covers(candidate, r.input, environment)) continue;
      const where = JSON.stringify({ appliance, height_mm, roof, roof_pitch_deg, floors, wall_gap_mm });
      const model = build({ candidate, input: r.input, rules, catalog, geometry, environment });
      const built = buildScene(THREE, model);
      built.root.updateMatrixWorld(true);
      candidate.kit.lines.forEach((l, n) => assert.equal(built.parts.children.filter((g) => g.userData.bom_line === n + 1).length, l.qty, `${l.sku}: ${where}`));
      built.parts.children.forEach((g, n) => {
        const i = model.instances[n];
        seen.add(i.part_type);
        assert.ok(!g.userData.not_drawn && g.children.length, `${i.instance_id} is not drawn: ${where}`);
        const box = new THREE.Box3().setFromObject(g, true);
        assert.ok(box.min.z >= model.room.floor_z_mm - 0.5, `${i.instance_id} below the floor: ${where}`);
        if (i.part_type !== 'BRACE') return;
        const roofTop = (x) => model.room.roof.mid_z_at_axis_mm + model.room.roof.dz_per_dx * (x - model.room.roof.axis_x_mm) + model.room.roof.vertical_thickness_mm / 2;
        for (const [x, y, z] of i.feet) {
          near(z, roofTop(x), 0.5, 'a foot of the brace on the roof: ' + where);
          assert.ok(z < i.from[2], 'the strut goes down: ' + where);
          assert.ok(Math.max(Math.abs(x - model.room.roof.axis_x_mm), Math.abs(y)) > model.room.roof.opening_side_mm / 2, 'and lands outside the opening: ' + where);
        }
      });
    }
  assert.ok(seen.has('BRACE') && seen.has('BRACKET') && seen.has('PLATE'), [...seen].join());
});

test('3D: offered in every diameter, and where a transition is needed its place is marked without a shape of its own', () => {
  const twin = (patch) => { const r = engine.recommend({ ...asked, ...patch }); return { r, candidate: r.compatible.find((c) => c.system.id === 'twin-316') }; };
  const diameters = systems.systems.find((s) => s.id === 'twin-316').diameters_mm;
  for (const outlet_mm of diameters) {
    // a wood stove is never given a flue under 150 mm here, so the thin ones are asked for a pellet stove
    const { r, candidate } = twin({ outlet_mm, appliance: 'pellet_stove' });
    assert.equal(candidate.diameter, outlet_mm);
    assert.ok(covers(candidate, r.input, environment), 'Ø' + outlet_mm);
  }
  for (const patch of [{ outlet_mm: 130, flue_mm: 150 }, { outlet_mm: 120 }]) {
    const { r, candidate } = twin(patch);
    assert.ok(candidate.diameter > patch.outlet_mm);
    assert.ok(covers(candidate, r.input, environment));
    assert.ok(candidate.kit.notes.some((n) => n.includes(`transition from ${patch.outlet_mm} to ${candidate.diameter} mm`)));
    const model = build({ candidate, input: r.input, rules, catalog, geometry, environment }), built = buildScene(THREE, model);
    assert.deepEqual([model.room.transition.from_mm, model.room.transition.to_mm, model.room.transition.status], [patch.outlet_mm, candidate.diameter, 'unknown']);
    assert.ok(built.building.getObjectByName('transition'));
    assert.deepEqual(model.instances.map((i) => i.sku).filter((sku) => !candidate.kit.lines.some((l) => l.sku === sku)), [], 'nothing beyond the parts list');
  }
  assert.equal(scene({}).built.building.getObjectByName('transition'), undefined, 'no mark where the diameters agree');
  // every system says it, not only the one with a 3D view
  const r = engine.recommend({ ...asked, outlet_mm: 130, connection: 'top' });
  for (const c of r.compatible) assert.equal(c.kit.notes.some((n) => /transition from 130/.test(n)), c.diameter > 130, c.system.id);
});

// The sizes of a few parts follow the diameter: each has to stay in proportion at the ends of every range
test('3D: in every diameter the parts fit the casing, the wall and the roof', () => {
  for (const D of systems.systems.find((s) => s.id === 'twin-316').diameters_mm) {
    for (const patch of [{ wall_gap_mm: 50 }, { wall_gap_mm: 800, height_mm: 2000, roof_pitch_deg: 50 }, { height_mm: 9000, floors: 3, roof_pitch_deg: 0 }]) {
      const { model, built, boxes } = scene({ ...patch, outlet_mm: D, appliance: 'pellet_stove' });
      const where = `Ø${D} ${JSON.stringify(patch)}`, casing = model.outer_diameter_mm, F = model.room.flue_axis_x_mm, wall = model.room.wall.face_x_mm;
      assert.equal(built.parts.children.length, model.instances.length);
      boxes.forEach((b) => {
        assert.ok(!b.not_drawn && !b.box.isEmpty(), b.instance_id + ': ' + where);
        assert.ok(b.box.min.z >= model.room.floor_z_mm - 0.5, b.instance_id + ' below the floor: ' + where);
      });
      assert.ok(F - casing / 2 >= 0, 'the casing clears the appliance: ' + where);
      assert.ok(model.room.appliance.z_mm[1] > casing / 2, 'the appliance is drawn higher than the pipe that leaves it: ' + where);
      for (const i of model.instances) {
        const v = (k) => model.profiles[i.geometry_profile].params[k].value;
        if (i.part_type === 'CLEAN') assert.ok(v('door_width_mm') < casing, 'the door is narrower than the casing: ' + where);
        if (i.part_type === 'BASE') {
          assert.ok(v('plate_side_mm') > casing && F + v('plate_side_mm') / 2 < wall, 'the plate carries the casing and stops short of the wall: ' + where);
          near(F + v('plate_side_mm') / 2 + v('arm_length_mm'), wall, 0.5, 'the arm reaches the wall: ' + where);
          assert.ok(v('arm_length_mm') > 0, where);
        }
        if (i.part_type === 'FLASH') assert.ok(v('sheet_side_mm') * Math.cos(i.tilt_deg * Math.PI / 180) >= v('cone_bottom_diameter_mm'), 'the cone stands on the sheet: ' + where);
      }
      const figure = (kind) => model.dimensions.find((d) => d.kind === kind).value_mm;
      assert.equal(figure('flue_diameter'), D, where);
      assert.equal(figure('casing_diameter'), casing, where);
    }
  }
});

test('3D: the 150 mm sizes of the door, the plate and the flashing', () => {
  const { model } = scene({});
  const of = (type, name) => model.profiles[model.instances.find((i) => i.part_type === type).geometry_profile].params[name].value;
  assert.deepEqual([of('CLEAN', 'door_width_mm'), of('BASE', 'plate_side_mm'), of('FLASH', 'sheet_side_mm')], [130, 240, 600]);
  assert.equal(model.room.appliance.z_mm[1], 150);
});

// A top outlet: the flue stands straight on the appliance, with the collector and the capped tee above the adapter
test('3D: a top outlet, in every diameter and for every appliance that gets the system', () => {
  let drawn = 0;
  for (const appliance of rules.appliances) for (const outlet_mm of appliance.typical_outlets_mm) for (const wall_gap_mm of [50, 800]) {
    const r = engine.recommend({ ...asked, appliance: appliance.id, outlet_mm, connection: 'top', height_mm: 6000, wall_gap_mm });
    const candidate = r.compatible.find((c) => c.system.id === 'twin-316');
    if (!candidate || !covers(candidate, r.input, environment)) continue;
    drawn++;
    const model = build({ candidate, input: r.input, rules, catalog, geometry, environment }), where = `${appliance.id} Ø${outlet_mm} gap ${wall_gap_mm}`;
    const built = buildScene(THREE, model);
    built.root.updateMatrixWorld(true);
    built.parts.children.forEach((g, n) => {
      assert.ok(!g.userData.not_drawn && g.children.length, model.instances[n].instance_id + ' is drawn: ' + where);
      assert.ok(new THREE.Box3().setFromObject(g, true).min.z >= -5.5, model.instances[n].instance_id + ' stands above the outlet: ' + where);
    });
    assert.deepEqual(model.instances.map((i) => i.part_type).filter((t) => ['START', 'DRAIN', 'INSPECT', 'TEE', 'CLEAN'].includes(t)).sort(), ['DRAIN', 'INSPECT', 'START'], where);
    const room = model.room, box = room.appliance;
    assert.equal(room.flue_axis_x_mm, 0, where);
    assert.ok(box.x_mm[0] < 0 && box.x_mm[1] > 0 && box.x_mm[1] < room.wall.face_x_mm && box.z_mm[1] === 0, 'the box ends at the outlet and stops short of the wall: ' + where);
    const base = model.instances.find((i) => i.part_type === 'BASE'), v = (k) => model.profiles[base.geometry_profile].params[k];
    assert.equal(v('bore_hole_diameter_mm').value, candidate.diameter, 'the flue comes up through the plate: ' + where);
    assert.equal(v('drain_hole_diameter_mm'), undefined, where);
    assert.ok(v('arm_length_mm').value > 0, where);
    const zone = room.service_zones[0], tee = model.instances.find((i) => i.part_type === 'INSPECT'), drain = model.instances.find((i) => i.part_type === 'DRAIN');
    assert.deepEqual(zone.z_mm, [drain.from[2], tee.to[2]], where);
    assert.ok(zone.y_mm[0] > model.outer_diameter_mm / 2, 'the room to serve starts in front of the cap: ' + where);
    assert.ok(!model.dimensions.some((d) => d.kind === 'outlet_to_axis'), 'there is no run to measure: ' + where);
    assert.equal(room.floor_z_mm, appliance.outlet_kind === 'hood' ? -environment.hood_connection_above_floor_mm.value : -rules.params.min_outlet_axis_above_floor_mm, where);
  }
  assert.ok(drawn >= 20, 'drawn ' + drawn);
});

test('an open fireplace has its flue on top only, and its smoke hood is said not to be in the kit', () => {
  const ask = (patch) => engine.recommend({ ...asked, appliance: 'open_fireplace', outlet_mm: 200, height_mm: 6000, ...patch });
  for (const connection of ['back', 'top']) {
    const r = ask({ connection });
    assert.equal(r.input.connection, 'top');
    for (const c of r.compatible) assert.ok(c.kit.notes.some((n) => /smoke hood/.test(n) && /condensate collector/.test(n)), c.system.id);
  }
  const stove = engine.recommend({ ...asked, connection: 'back' });
  assert.equal(stove.input.connection, 'back');
  assert.ok(!stove.compatible.some((c) => c.kit.notes.some((n) => /smoke hood/.test(n))));
});

test('3D: the ready views look the way their names say', () => {
  const { VIEWS, basis } = require('../docs/view3d.js');
  const at = (name) => basis(...VIEWS[name]);
  const same = (got, want, label) => want.forEach((v, i) => near(got[i], v, 0.05, label));
  // the model's x (towards the wall) is three.js x, its y (into the room) is three.js -z, its z (up) is three.js y
  same(at('front').forward, [0, 0, 1], 'from the room, looking against the model y');
  same(at('front').right, [-1, 0, 0], 'the wall is on the left');
  same(at('back').forward, [0, 0, -1], 'back');
  same(at('left').forward, [-1, 0, 0], 'from the wall side');
  same(at('right').forward, [1, 0, 0], 'from the appliance side');
  same(at('top').forward, [0, -1, 0], 'down');
  same(at('bottom').forward, [0, 1, 0], 'up');
  for (const name of Object.keys(VIEWS)) {
    const b = at(name), dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    near(dot(b.right, b.up), 0, 1e-9, name);
    near(dot(b.right, b.forward), 0, 1e-9, name);
    near(dot(b.up, b.up), 1, 1e-9, name);
  }
});

test('3D: the fit keeps every point in the picture and leaves no more room than that needs', () => {
  const { VIEWS, basis, fitDistance } = require('../docs/view3d.js');
  const points = [], fov = 35, t = Math.tan(fov * Math.PI / 360);
  for (const x of [-0.4, 1.1]) for (const y of [-0.5, 6]) for (const z of [-0.3, 0.3]) points.push([x, y, z]);
  const center = [0.35, 2.75, 0];
  for (const [name, [angle, lift]] of Object.entries(VIEWS)) for (const aspect of [0.6, 1, 2.2]) {
    const b = basis(angle, lift), d = fitDistance(points, center, b, fov, aspect);
    const share = points.map((p) => {
      const q = p.map((v, i) => v - center[i]), dot = (a) => q[0] * a[0] + q[1] * a[1] + q[2] * a[2];
      const depth = d + dot(b.forward);
      assert.ok(depth > 0, name);
      return Math.max(Math.abs(dot(b.up)) / (depth * t), Math.abs(dot(b.right)) / (depth * t * aspect));
    });
    near(Math.max(...share), 1, 1e-6, `${name} at ${aspect}`);
  }
});

test('3D: every part type says which layer it belongs to, and the scene carries it to each part and each piece of the building', () => {
  for (const [type, profile] of Object.entries(geometry.profiles)) assert.ok(['flue', 'fixings'].includes(profile.layer), type);
  const { model, built } = scene({});
  built.parts.children.forEach((g, n) => assert.equal(g.userData.layer, geometry.profiles[model.instances[n].part_type].layer, g.userData.instance_id));
  assert.deepEqual([...new Set(built.building.children.map((g) => g.userData.layer))].sort(), ['appliance', 'floors', 'roof', 'wall']);
  const meshes = (o) => { let n = 0; o.traverse((m) => { if (m.isMesh) n++; }); return n; };
  built.building.children.forEach((g) => assert.ok(meshes(g) > 0, g.userData.layer));
});

test('3D: a layer switched off hides its own things and no others', () => {
  const { built } = scene({});
  const all = [...built.parts.children, ...built.building.children];
  for (const name of LAYERS) {
    applyVisibility(built, { layers: { [name]: false } });
    all.forEach((g) => assert.equal(g.visible, g.userData.layer !== name, `${name}: ${g.userData.instance_id || g.userData.layer}`));
    assert.equal(built.zone.visible, name !== 'zone', name);
  }
  applyVisibility(built, {});
  assert.ok(all.every((g) => g.visible) && built.zone.visible);
});

test('3D: a line of the list chooses all its pieces, a click in the picture one of them; alone leaves only the chosen', () => {
  const { model, built } = scene({ height_mm: 7000 });
  const pieces = built.parts.children;
  const line = pieces.map((g) => g.userData.bom_line).find((n) => pieces.filter((g) => g.userData.bom_line === n).length > 1);
  const same = pieces.filter((g) => g.userData.bom_line === line);
  const colours = (g) => { const out = []; g.traverse((m) => { if (m.isMesh) out.push(m.material.color.getHex()); }); return out.join(); };
  const own = pieces.map(colours);
  assert.ok(same.length > 1 && model.instances.length > same.length);

  applyHighlight(built, { line });
  const bright = colours(same[0]);
  pieces.forEach((g, n) => assert.equal(colours(g) !== own[n], g.userData.bom_line === line, g.userData.instance_id));

  const one = { line, instance: same[1].userData.instance_id };
  applyHighlight(built, one);
  assert.equal(colours(same[1]), bright);
  assert.ok(colours(same[0]) !== bright && colours(same[0]) !== own[pieces.indexOf(same[0])], 'the others of the line, more faintly');
  // shown alone there is nothing to tell the part from: its own colours, to look at it
  applyHighlight(built, one, true);
  assert.deepEqual(pieces.map(colours), own);
  applyHighlight(built, one);

  applyVisibility(built, { selection: { line }, alone: true });
  pieces.forEach((g) => assert.equal(g.visible, g.userData.bom_line === line, g.userData.instance_id));
  assert.ok(built.building.children.every((g) => !g.visible) && !built.zone.visible);
  applyVisibility(built, { selection: one, alone: true });
  assert.deepEqual(pieces.filter((g) => g.visible), [same[1]]);
  // with nothing chosen there is nothing to show alone
  applyVisibility(built, { selection: null, alone: true });
  assert.ok(pieces.every((g) => g.visible));

  applyHighlight(built, null);
  assert.deepEqual(pieces.map(colours), own);
});

// the viewer itself, with a page and a renderer that only remember what they are told: the camera is read from what is drawn
function viewer(t) {
  const element = () => ({ on: {}, style: {}, clientWidth: 800, clientHeight: 600, setAttribute() {}, appendChild(c) { return c; }, setPointerCapture() {},
    addEventListener(type, handler) { this.on[type] = handler; }, getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; } });
  const canvas = element(), drawn = {}, picks = [];
  const before = { window: global.window, document: global.document };
  global.window = { devicePixelRatio: 1, addEventListener() {} };
  global.document = { createElement: element, createElementNS: element };
  t.after(() => Object.assign(global, before));
  const renderer = function () {
    this.domElement = canvas; this.setPixelRatio = () => {}; this.setSize = () => {};
    this.render = (scene, camera) => Object.assign(drawn, { camera: [...camera.position.toArray(), ...camera.quaternion.toArray()].map((n) => n.toFixed(6)).join(), fov: camera.fov, planes: this.clippingPlanes.length });
  };
  const view = mount({ ...THREE, WebGLRenderer: renderer }, element(), (part) => picks.push(part));
  view.show(scene({}).model);
  const seen = () => ({ ...drawn });
  return { view, seen, canvas, picks };
}

test('3D: after "show only selection" the camera is as it was before, however it was moved meanwhile', (t) => {
  const { view, seen } = viewer(t);
  view.view('front');   // a long lens, so that the lens has to come back too
  const front = seen();
  view.select({ line: 1 });
  view.isolate(true);
  assert.notEqual(seen().camera, front.camera);
  view.step('left'); view.step('up'); view.zoom(0.5); view.view('top');
  view.view('fit');
  view.isolate(false);
  assert.deepEqual(seen(), front);
  // clearing the selection ends it the same way
  view.select({ line: 1 }); view.isolate(true); view.step('right'); view.select(null);
  assert.deepEqual(seen(), front);
});

test('3D: the plan of the bottom unit comes back after "show only selection", and the cut stays as the user set it', (t) => {
  const { view, seen } = viewer(t);
  view.view('above');
  const plan = seen();
  assert.equal(plan.planes, 1);
  view.select({ line: 2 });
  view.isolate(true);
  assert.equal(seen().planes, 0, 'the lid would cut the part shown alone');
  view.isolate(false);
  assert.deepEqual(seen(), plan);
  // cut while one part is shown: it is still cut afterwards
  view.isolate(true); view.section({ on: true, axis: 'y', at: 0 }); view.isolate(false);
  assert.deepEqual(seen(), { ...plan, planes: 2 });
});

test('3D: a tap picks, a drag and two fingers do not', (t) => {
  const { canvas, picks } = viewer(t);
  const send = (type, pointerId, x, y) => canvas.on[type]({ type, pointerId, clientX: x, clientY: y, buttons: 1 });
  send('pointerdown', 1, 400, 300); send('pointerup', 1, 400, 300);
  assert.equal(picks.length, 1);
  send('pointerdown', 1, 400, 300); send('pointermove', 1, 460, 300); send('pointerup', 1, 460, 300);
  send('pointerdown', 1, 300, 300); send('pointerdown', 2, 500, 300); send('pointerup', 1, 300, 300); send('pointerup', 2, 500, 300);
  assert.equal(picks.length, 1);
  send('pointerdown', 1, 400, 300); send('pointerup', 1, 400, 300);
  assert.equal(picks.length, 2, 'the next tap picks again');
});

// On a facade the wall stands between the appliance and the flue, so everything fixed to the building turns round
const outdoors = (patch) => scene({ location: 'outside', ...patch });

test('3D facade: offered on a back and a top outlet, every line of the list drawn, the flue outside the wall', () => {
  const seen = new Set();
  for (const patch of [{}, { connection: 'top' }, { appliance: 'open_fireplace', outlet_mm: 200, connection: 'top' }, { appliance: 'gas_boiler', outlet_mm: 130 },
    { wall_gap_mm: 800, run_mm: 100 }, { height_mm: 2000 }, { connection: 'top', height_mm: 9000, roof_pitch_deg: 60, wall_gap_mm: 50 },
    { height_mm: 5000, roof: { kind: 'flat', surface_height_mm: 2500 } }, { roof: { kind: 'pitched', surface_height_mm: 3500, ridge_height_mm: 5000, ridge_distance_mm: 2000 } }]) {
    const { model, boxes } = outdoors(patch), R = model.room, F = R.flue_axis_x_mm, OD = model.outer_diameter_mm, face = R.wall.face_x_mm, what = JSON.stringify(patch);
    near(F - OD / 2 - (patch.wall_gap_mm || 100), face, 1, 'the asked gap: ' + what);
    assert.equal(R.wall.side, -1);
    assert.equal(R.slabs.length, 0);
    assert.ok(R.appliance.x_mm[1] <= face - R.wall.thickness_mm, 'the appliance is indoors: ' + what);
    assert.ok(R.display.floor.x_mm[1] <= face - R.wall.thickness_mm, 'and so is the floor: ' + what);
    model.instances.forEach((i, n) => {
      const b = boxes[n].box;
      seen.add(i.part_type);
      assert.ok(!boxes[n].not_drawn && !b.isEmpty(), i.instance_id + ' ' + what);
      assert.ok(b.min.z >= R.floor_z_mm, i.instance_id + ' ' + what);
      if (i.part_type === 'BASE' || i.part_type === 'BRACKET') {
        near(b.min.x, face, 0.6, i.instance_id + ' is fixed to the outer face: ' + what);
        if (i.part_type === 'BRACKET') assert.equal(i.fixed_to, 'wall', what);
      }
      if (i.part_type === 'CLEAN' || i.part_type === 'CAP') assert.ok(b.min.x >= face, i.instance_id + ' ' + what);
      if (i.part_type === 'BRACE') { assert.ok(b.min.x >= face - 0.5, what); i.feet.forEach((f) => assert.ok(f[2] < R.wall.top_at_face_z_mm, 'a foot on the wall: ' + what)); }
      if (i.part_type === 'PLATE') {
        near(b.min.x, face, 0.5, 'the plate lies on the wall');
        assert.ok(b.min.z <= R.wall.opening.z_mm[0] && b.max.z >= R.wall.opening.z_mm[1], 'and covers the opening: ' + what);
      }
    });
    assert.ok(model.instances.filter((i) => i.door_faces).every((i) => i.door_faces[0] === 1), 'the door looks away from the wall');
    assert.ok(R.service_zones[0].x_mm[0] >= F + OD / 2, what);
    for (const d of model.dimensions) if (d.from) near(Math.hypot(...d.to.map((v, k) => v - d.from[k])), Math.abs(d.value_mm), 1.5, d.id + ' ' + what);
    assert.ok(model.dimensions.every((d) => d.value_mm === null || d.value_mm >= 0 || d.kind === 'floor_to_outlet'));
    for (const kind of ['wall_thickness', 'wall_clearance']) assert.ok(model.dimensions.some((d) => d.kind === kind && d.status === 'assumed'), kind);
  }
  assert.ok(['ELBOW45', 'BRACE', 'PLATE', 'BRACKET'].every((t) => seen.has(t)), [...seen].join());
});

test('3D facade: the two elbows meet, and lead from the outlet upwards into the level pipe', () => {
  const { model, boxes } = outdoors({ connection: 'top' });
  const [a, b] = model.instances.filter((i) => i.part_type === 'ELBOW45');
  assert.deepEqual([a.from, a.to], [[0, 0, 0], b.from]);
  assert.equal(a.corner[0], a.from[0], 'it leaves the outlet straight up');
  near(b.corner[2], b.to[2], 0.5, 'and arrives level');
  near(a.to[2] - a.corner[2], a.to[0] - a.corner[0], 1, 'at 45 degrees between them');
  near(b.corner[2] - b.from[2], b.corner[0] - b.from[0], 1, 'at 45 degrees between them');
  const first = boxes[model.instances.indexOf(a)].box;
  near(first.min.z, 0, 6, 'from the outlet');
  near(first.max.y - first.min.y, model.outer_diameter_mm + 3, 2, 'as thick as the pipe');
  assert.ok(!model.dimensions.some((d) => d.kind === 'section_length' && d.parts.includes(a.instance_id)), 'an elbow is given no straight length');
});

test('3D facade: the cut from the side keeps the wall, whichever side of the flue it is on', () => {
  const { model } = outdoors({}), range = cutRange(model, 'x');
  assert.equal(range.side, -1);
  const plane = cutPlane('x', range.zero, range.side), kept = (x) => plane.normal[0] * x / 1000 + plane.constant >= 0;
  assert.ok(kept(model.room.wall.face_x_mm) && !kept(model.room.flue_axis_x_mm + 50));
  assert.ok(cutRange(model, 'x').max + model.room.flue_axis_x_mm >= model.room.service_zones[0].x_mm[1]);
});

test('3D facade: the notes under the view own up to what is assumed, in both languages', () => {
  const app = require('node:fs').readFileSync(require.resolve('../docs/app.js'), 'utf8');
  assert.match(app, /ELBOW45'; \}\)\) box\.appendChild\(h\('p', \{ class: 'hint' \}, T\('view3d_note_elbows'\)\)\)/);
  for (const [lang, assumed, elbows] of [['en', /clearance at the wall opening is an assumption.*does not confirm/, /radius.*not known/], ['ru', /Зазор в проёме стены — допущение.*не подтверждает/, /радиус.*неизвестны/]]) {
    const ui = require(`../data/i18n/${lang}.json`).ui;
    assert.match(ui.view3d_note_outside, assumed);
    assert.match(ui.view3d_note_elbows, elbows);
    for (const key of ['view3d_only', 'view3d_only_hood']) assert.match(ui[key], /45°/, `${lang}.${key}`);
  }
});

const shifted = [{ offset_pairs: 1, height_mm: 7000 }, { offset_pairs: 2, floors: 2, height_mm: 9000 }, { offset_pairs: 1, height_mm: 7000, connection: 'top' },
  { offset_pairs: 1, height_mm: 7000, location: 'outside' }, { offset_pairs: 2, height_mm: 9000, location: 'outside', connection: 'top' }];

test('3D: with offsets the pieces still meet end to end and go away from the wall and, after a second one, back', () => {
  for (const patch of shifted) {
    const { model, boxes } = scene(patch), R = model.room, what = JSON.stringify(patch);
    assert.ok(boxes.every((b) => !b.not_drawn && !b.box.isEmpty()), what);
    const foot = model.instances.findIndex((i) => i.part_type === 'TEE' || i.part_type === 'START');
    const last = model.instances.findIndex((i) => i.part_type === 'CAP');
    const flue = model.instances.slice(foot, last + 1);
    flue.slice(1).forEach((b, n) => {
      near(b.from[0], flue[n].to[0], 0.5, 'x of the joint under ' + b.instance_id + ' ' + what);
      near(b.from[2], flue[n].to[2], 0.5, 'height of the joint under ' + b.instance_id + ' ' + what);
    });
    assert.equal(flue.filter((i) => i.part_type === 'ELBOW45').length, 2 * patch.offset_pairs, what);
    const top = flue[flue.length - 1].from[0], out = -R.wall.side * (top - R.flue_axis_x_mm);
    assert.ok(patch.offset_pairs === 1 ? out > 200 : Math.abs(out) < 1, what);
    // a slanted length runs at 45 degrees
    flue.filter((i) => i.slanted).forEach((i) => near(Math.abs(i.to[0] - i.from[0]), i.to[2] - i.from[2], 1.5, i.instance_id + ' ' + what));
  }
});

test('3D: with offsets the brackets reach the wall, the openings follow the flue and each door has its own space', () => {
  for (const patch of shifted) {
    const { model, built, boxes } = scene(patch), R = model.room, what = JSON.stringify(patch), radius = model.outer_diameter_mm / 2, face = R.wall.face_x_mm;
    model.instances.forEach((i, n) => {
      if (i.part_type !== 'BRACKET' || i.fixed_to !== 'wall') return;
      near(R.wall.side > 0 ? boxes[n].box.max.x : boxes[n].box.min.x, face, 0.5, i.instance_id + ' ' + what);
      near(model.profiles[i.geometry_profile].params.arm_length_mm.value, R.wall.side * (face - i.from[0]) - radius, 1, 'arm ' + i.instance_id + ' ' + what);
    });
    const at = (z) => model.instances.find((i) => i.layer === 'flue' && i.from[0] === i.to[0] && i.from[2] <= z && i.to[2] >= z).from[0];
    R.slabs.forEach((s) => near(s.axis_x_mm, at(s.mid_z_mm), 0.5, 'floor opening ' + what));
    if (R.roof) near(R.roof.axis_x_mm, at(R.roof.mid_z_at_axis_mm), 0.5, 'roof opening ' + what);
    assert.equal(R.service_zones.length, 2, what);
    assert.equal(built.zone.children.length, 2, what);
    R.service_zones.forEach((z) => assert.ok(z.z_mm[1] - z.z_mm[0] <= 800, 'no tall box through the floors: ' + what));
    const d = model.dimensions.find((x) => x.kind === 'offset_shift');
    near(d.value_mm, Math.abs(d.to[0] - d.from[0]), 0.5, what);
  }
});

test('3D: the views of an offered offset are named in both languages', () => {
  for (const lang of ['en', 'ru']) {
    const ui = require(`../data/i18n/${lang}.json`).ui;
    assert.ok(ui.view3d_dim_offset_shift, lang);
    for (const key of ['view3d_only', 'view3d_only_hood', 'view3d_note']) assert.doesNotMatch(ui[key], /without offsets|без смещений/, `${lang}.${key}`);
  }
});

// every mounting and outlet, with no offset, one and two
const served = [];
for (const location of ['inside', 'outside']) for (const connection of ['top', 'back']) for (const offset_pairs of [0, 1, 2]) served.push({ location, connection, offset_pairs, height_mm: 9000 });

test('3D: the drain spout, the inspection branch, its opening and the free space are all on the side the door faces', () => {
  for (const patch of served) {
    const { model, built } = scene(patch), what = JSON.stringify(patch), radius = model.outer_diameter_mm / 2;
    const way = patch.location === 'inside' ? [0, 1, 0] : [1, 0, 0];
    const parts = model.instances.filter((i) => i.part_type === 'DRAIN' || i.part_type === 'INSPECT');
    // only a flue standing on a top outlet indoors collects condensate at a spout: on a facade it stands on a tee with a cleaning section
    const standing = patch.location === 'inside' && patch.connection === 'top';
    assert.equal(parts.filter((i) => i.part_type === 'DRAIN').length, standing ? 1 : 0, what);
    assert.equal(parts.filter((i) => i.part_type === 'INSPECT').length, (standing ? 1 : 0) + (patch.offset_pairs ? 1 : 0), what);
    for (const i of parts) {
      const who = `${i.instance_id} ${what}`, params = model.profiles[i.geometry_profile].params;
      assert.deepEqual(i.door_faces, way, who);
      const group = built.parts.children.find((g) => g.userData.instance_id === i.instance_id);
      // how far the real mesh reaches from the axis in each direction
      const box = new THREE.Box3().setFromObject(group, true), x = i.from[0];
      const reach = { '1,0': box.max.x - x, '-1,0': x - box.min.x, '0,1': box.max.y, '0,-1': -box.min.y };
      const front = reach[way[0] + ',' + way[1]];
      const out = i.part_type === 'DRAIN' ? radius + params.drain_length_mm.value : radius + params.cap_beyond_casing_mm.value + params.cap_thickness_mm.value + 2;
      near(front, out, 1, 'reaches out: ' + who);
      Object.entries(reach).filter(([k]) => k !== way[0] + ',' + way[1]).forEach(([k, r]) => assert.ok(r < radius + 5, `nothing sticks out towards ${k}: ${r} ${who}`));
      const zone = model.room.service_zones.find((z) => z.parts.includes(i.instance_id));
      const centre = [(zone.x_mm[0] + zone.x_mm[1]) / 2 - x, (zone.y_mm[0] + zone.y_mm[1]) / 2];
      assert.ok(centre[0] * way[0] + centre[1] * way[1] > front, 'the free space is in front of it: ' + who);
    }
  }
});

test('3D: the inspection body is open towards its branch only, and the two close without a gap', () => {
  const ray = new THREE.Raycaster();
  for (const patch of served) {
    const { model, built } = scene(patch), what = JSON.stringify(patch);
    for (const i of model.instances.filter((p) => p.part_type === 'INSPECT')) {
      const who = `${i.instance_id} ${what}`, params = model.profiles[i.geometry_profile].params;
      const group = built.parts.children.find((g) => g.userData.instance_id === i.instance_id);
      const d = new THREE.Vector3(i.door_faces[0], i.door_faces[1], 0), across = new THREE.Vector3(-d.y, d.x, 0), up = new THREE.Vector3(0, 0, 1);
      const centre = new THREE.Vector3(i.from[0], 0, (i.from[2] + i.to[2]) / 2);
      const first = (dir) => { ray.set(centre, dir); const hit = ray.intersectObject(group, true)[0]; return hit ? hit.distance : Infinity; };
      const bore = params.inner_flue_diameter_mm.value / 2, radius = model.outer_diameter_mm / 2;
      // from the middle: along the branch the first thing met is its cap, every other way the wall of the flue
      near(first(d), radius + params.cap_beyond_casing_mm.value, 1, 'open to the cap: ' + who);
      for (const dir of [d.clone().negate(), across, across.clone().negate()]) near(first(dir), bore, 1, 'closed: ' + who);
      // round the joint, in every direction short of the open ends of the pipe, something is in the way
      const open = [];
      // the angles are off the round figures, so that no ray runs exactly along an edge between two faces
      for (let turn = 1.3; turn < 360; turn += 5) for (let lift = -39.3; lift <= 40; lift += 5) {
        const t = turn * Math.PI / 180, l = lift * Math.PI / 180;
        const dir = d.clone().multiplyScalar(Math.cos(t) * Math.cos(l)).addScaledVector(across, Math.sin(t) * Math.cos(l)).addScaledVector(up, Math.sin(l));
        if (first(dir) === Infinity) open.push(turn + '/' + lift);
      }
      assert.deepEqual(open, [], 'gap at the joint: ' + who);
    }
  }
});

const polypropylene = { appliance: 'gas_condensing', outlet_mm: 80 };
const pp = (patch) => scene({ ...polypropylene, ...patch }, 'pp-condens');
const candidateOf = (patch, id) => { const r = engine.recommend({ ...asked, ...patch }); return { input: r.input, candidate: r.compatible.find((c) => c.system.id === id) }; };

test('3D: a PP chimney is covered in every diameter, new or inside a masonry chimney', () => {
  for (const outlet_mm of systems.systems.find((s) => s.id === 'pp-condens').diameters_mm) {
    for (const connection of ['top', 'back']) for (const job of [{}, { task: 'retrofit_liner', shaft_mm: 250, shaft_depth_mm: 250 }]) {
      const { candidate, input } = candidateOf({ ...polypropylene, ...job, outlet_mm, connection }, 'pp-condens');
      assert.equal(candidate.diameter, outlet_mm);
      assert.ok(covers(candidate, input, environment), `Ø${outlet_mm} ${connection} ${input.task}`);
    }
  }
});

test('3D: a PP pipe has one white wall and its bore, with no wool, and every part of the list is drawn', () => {
  for (const connection of ['top', 'back']) for (const offset_pairs of [0, 1, 2]) {
    const patch = { connection, offset_pairs, height_mm: 9000 };
    const { model, built, boxes } = pp(patch), what = JSON.stringify(patch);
    assert.ok(boxes.every((b) => !b.not_drawn && !b.box.isEmpty()), what);
    assert.equal(model.outer_diameter_mm, 90);
    for (const g of built.parts.children) {
      const meshes = [];
      g.traverse((m) => { if (m.isMesh) meshes.push(m.material.color.getHex()); });
      assert.ok(!meshes.includes(0xe3c875), 'wool in ' + g.userData.instance_id);
      if (g.userData.part_type !== 'PIPE') continue;
      assert.equal(meshes.filter((c) => c === 0xe4e7ee).length, 1, 'one white skin: ' + g.userData.instance_id);
      assert.equal(meshes.length, 3, 'skin, bore and the ring of the joint: ' + g.userData.instance_id);
    }
    const kinds = model.dimensions.map((d) => d.kind);
    assert.ok(kinds.includes('pipe_diameter') && !kinds.includes('casing_diameter'), what);
  }
  const twin = scene({}).model.dimensions.map((d) => d.kind);
  assert.ok(twin.includes('casing_diameter') && !twin.includes('pipe_diameter'));
});

test('3D: the PP inspection tee opens to its cap only, without a gap at the joint', () => {
  const ray = new THREE.Raycaster();
  const { model, built } = pp({ connection: 'top', offset_pairs: 1, height_mm: 9000 });
  const inspects = model.instances.filter((p) => p.part_type === 'INSPECT');
  assert.equal(inspects.length, 2);
  for (const i of inspects) {
    const params = model.profiles[i.geometry_profile].params, radius = model.outer_diameter_mm / 2;
    const group = built.parts.children.find((g) => g.userData.instance_id === i.instance_id);
    const centre = new THREE.Vector3(i.from[0], 0, (i.from[2] + i.to[2]) / 2);
    const first = (dir) => { ray.set(centre, dir); const hit = ray.intersectObject(group, true)[0]; return hit ? hit.distance : Infinity; };
    near(first(new THREE.Vector3(0, 1, 0)), radius + params.cap_beyond_casing_mm.value, 1, 'open to the cap: ' + i.instance_id);
    for (const dir of [[0, -1, 0], [1, 0, 0], [-1, 0, 0]]) near(first(new THREE.Vector3(...dir)), params.inner_flue_diameter_mm.value / 2, 1, 'closed: ' + i.instance_id);
  }
});

test('3D: the text that says where there is a 3D view does not deny what it offers', () => {
  const ru = require('../data/i18n/ru.json').ui, en = require('../data/i18n/en.json').ui;
  for (const key of ['view3d_only', 'view3d_only_hood']) {
    assert.doesNotMatch(ru[key], /Для смещений/, key);
    assert.doesNotMatch(en[key], /no 3D view yet for offsets/, key);
  }
  assert.match(ru.view3d_only, /PP Condens/);
  assert.match(en.view3d_only, /PP Condens/);
});

// a pipe let down an old masonry chimney: the appliance, the system and the channel
const old = (patch, system = 'liner-316') => scene({ task: 'retrofit_liner', appliance: 'pellet_stove', outlet_mm: 80, shaft_mm: 200, shaft_depth_mm: 250, height_mm: 7000, ...patch }, system);
const oldCases = [['liner-316', {}], ['liner-316-p1', { appliance: 'gas_condensing' }], ['pp-condens', { appliance: 'gas_condensing' }]];

test('3D masonry: every part of the list is drawn, in brickwork that stands where the channel is', () => {
  for (const [system, patch] of oldCases) for (const connection of ['top', 'back']) for (const offset_pairs of [0, 1]) for (const shaft_shape of ['rect', 'round']) {
    const { model, built, boxes } = old({ ...patch, connection, offset_pairs, shaft_shape }, system), what = [system, connection, offset_pairs, shaft_shape].join(' ');
    assert.deepEqual(boxes.map((b) => b.instance_id), model.instances.map((i) => i.instance_id), what);
    assert.ok(boxes.every((b) => !b.not_drawn && !b.box.isEmpty()), what);
    const mas = model.room.masonry, F = model.room.flue_axis_x_mm, deep = shaft_shape === 'round' ? 200 : 250;
    assert.deepEqual(mas.inner_mm, [200, deep], what);
    const stack = built.building.getObjectByName('wall'), box = new THREE.Box3().setFromObject(stack, true);
    near(box.max.y, deep / 2 + mas.wall_mm, 1, what + ' front of the brickwork');
    near(box.min.x, F - 100 - mas.wall_mm - 0, offset_pairs ? 400 : 1, what + ' side of the brickwork');
    // the crown is where the cap sits, and the foot is on the floor only where something hangs below the branch
    near(box.max.z, model.instances.find((i) => i.part_type === 'CAP').from[2], 1, what + ' crown');
    near(box.min.z, connection === 'back' ? model.room.floor_z_mm : 0, 3, what + ' foot');
    // no house wall is drawn beside it, and no gap to a wall is measured
    const kinds = model.dimensions.map((d) => d.kind);
    assert.ok(!kinds.includes('wall_gap') && !kinds.includes('axis_to_wall') && !kinds.includes('clearance'), what);
    assert.ok(kinds.includes(shaft_shape === 'round' ? 'channel_diameter' : 'channel_width') && kinds.includes('brickwork'), what);
    assert.equal(model.dimensions.find((d) => d.kind === 'brickwork').status, 'assumed');
  }
});

test('3D masonry: the pipe stays inside the channel all the way up, also through offsets in a tight one', () => {
  for (const [system, patch] of oldCases) for (const shaft_mm of [100, 130, 250, 600]) for (const offset_pairs of [1, 2]) {
    const { model, built } = old({ ...patch, shaft_mm, shaft_depth_mm: shaft_mm, offset_pairs, height_mm: 11000, connection: 'top' }, system);
    const rings = model.room.masonry.rings, half = shaft_mm / 2;
    const face = (s, z) => {
      const line = rings.map((r) => [r.at[0] + s * half * r.across[0], r.at[1] + s * half * r.across[1]]);
      let k = 1;
      while (k < line.length - 1 && z > line[k][1]) k++;
      const a = line[k - 1], b = line[k];
      return a[0] + (b[0] - a[0]) * Math.max(0, Math.min(1, (z - a[1]) / (b[1] - a[1])));
    };
    let worst = 0;
    built.parts.children.filter((g) => ['PIPE', 'ELBOW45'].includes(g.userData.part_type)).forEach((g) => g.traverse((mesh) => {
      if (!mesh.isMesh) return;
      const at = mesh.geometry.getAttribute('position'), q = new THREE.Vector3();
      for (let n = 0; n < at.count; n++) {
        q.fromBufferAttribute(at, n).applyMatrix4(mesh.matrixWorld);
        if (q.z > rings[0].at[1] && q.z < rings[rings.length - 1].at[1]) worst = Math.max(worst, q.x - face(1, q.z), face(-1, q.z) - q.x, Math.abs(q.y) - half);
      }
    }));
    assert.ok(worst <= 4, `${system} ${shaft_mm} ${offset_pairs}: ${worst.toFixed(1)} mm into the brickwork`);
  }
});

test('3D masonry: floors and roof are open round the brickwork, and each thing to open has its own opening in front', () => {
  for (const [system, patch] of oldCases) for (const connection of ['top', 'back']) {
    const { model, boxes } = old({ ...patch, connection, offset_pairs: 1 }, system), R = model.room, mas = R.masonry, what = system + ' ' + connection;
    const outer = mas.inner_mm[0] + 2 * mas.wall_mm;
    for (const sl of R.slabs) {
      assert.equal(sl.opening_side_mm, mas.inner_mm[1] + 2 * mas.wall_mm, what);
      assert.ok(sl.opening_x_mm[1] - sl.opening_x_mm[0] >= outer - 1, what);
    }
    assert.ok(R.roof.opening_x_mm[1] - R.roof.opening_x_mm[0] >= outer - 1, what);
    const served = model.instances.filter((i) => i.door_faces);
    assert.deepEqual(mas.openings.map((o) => o.part), served.map((i) => i.instance_id), what);
    for (const o of mas.openings) {
      const b = boxes.find((x) => x.instance_id === o.part).box;
      assert.ok(o.z_mm[0] < b.max.z && o.z_mm[1] > b.min.z && o.y_mm === mas.inner_mm[1] / 2 + mas.wall_mm, what + ' ' + o.part);
    }
    for (const zone of R.service_zones) assert.ok(zone.y_mm[0] >= mas.inner_mm[1] / 2 + mas.wall_mm, what + ': the free space starts at the face of the brickwork');
    if (connection === 'back') assert.ok(R.appliance.x_mm[1] <= R.flue_axis_x_mm - mas.inner_mm[0] / 2 - mas.wall_mm, what + ': the appliance is outside the brickwork');
  }
});

test('3D masonry: the connecting pipe of a liner is shown but is not a part, and the supports reach the channel', () => {
  const { model, built, boxes } = old({ connection: 'back' });
  assert.ok(built.building.getObjectByName('connecting pipe'));
  assert.equal(model.room.connecting_pipe.diameter_mm, 80);
  assert.ok(model.instances.every((i) => i.sku));
  assert.equal(old({ connection: 'top' }).built.building.getObjectByName('connecting pipe'), undefined);
  assert.equal(old({ connection: 'back', appliance: 'gas_condensing' }, 'pp-condens').built.building.getObjectByName('connecting pipe'), undefined, 'a PP run is in the list');
  const F = model.room.flue_axis_x_mm, support = boxes.find((b) => b.part_type === 'SUPPORT').box, clamp = boxes.find((b) => b.part_type === 'CLAMP').box;
  near(support.min.x, F - 100, 1, 'one arm');
  near(support.max.x, F + 100, 1, 'the other arm');
  near(clamp.max.x - clamp.min.x, 200 + 2 * model.room.masonry.wall_mm, 1, 'the top plate closes the crown');
});

test('3D masonry: a PP plate under the flue is no wider than the channel', () => {
  for (const [shaft_mm, shaft_shape] of [[100, 'rect'], [100, 'round'], [300, 'rect']]) {
    const { model, boxes } = old({ appliance: 'gas_condensing', shaft_mm, shaft_depth_mm: shaft_mm, shaft_shape }, 'pp-condens');
    const F = model.room.flue_axis_x_mm, b = boxes.find((x) => x.part_type === 'BASE').box;
    assert.ok(b.min.x >= F - shaft_mm / 2 - 1 && b.max.x <= F + shaft_mm / 2 + 1 && b.max.y <= shaft_mm / 2 + 1, shaft_mm + ' ' + shaft_shape);
    near(b.max.x, F + shaft_mm / 2, shaft_shape === 'round' ? 20 : 1, 'it still reaches the brickwork');
  }
});

test('3D masonry: a run so short that the appliance would stand in the brickwork is refused and said so', () => {
  const short = candidateOf({ task: 'retrofit_liner', appliance: 'pellet_stove', outlet_mm: 80, shaft_mm: 600, shaft_depth_mm: 600, run_mm: 300 }, 'liner-316');
  assert.equal(refusal(short.candidate, short.input, environment), 'run');
  assert.throws(() => build({ candidate: short.candidate, input: short.input, rules, catalog, geometry, environment }), /outside the brickwork/);
  const long = candidateOf({ task: 'retrofit_liner', appliance: 'pellet_stove', outlet_mm: 80, shaft_mm: 600, shaft_depth_mm: 600, run_mm: 1500 }, 'liner-316');
  assert.equal(refusal(long.candidate, long.input, environment), null);
  for (const lang of ['en', 'ru']) {
    const ui = require(`../data/i18n/${lang}.json`).ui;
    for (const key of ['view3d_run_short', 'view3d_note_masonry']) assert.match(ui[key], /\{n\}/, lang + ' ' + key);
    for (const key of ['view3d_layer_masonry', 'view3d_note_connecting', 'view3d_dim_channel_width', 'view3d_dim_channel_depth', 'view3d_dim_channel_diameter', 'view3d_dim_brickwork']) assert.ok(ui[key], lang + ' ' + key);
    assert.doesNotMatch(ui.view3d_only, /no 3D view yet for a pipe|Для трубы внутри кирпичного/, lang);
  }
});

test('3D: the most common liner case, a 150 mm stove under a 155 mm liner, is drawn with the place of its transition', () => {
  for (const connection of ['top', 'back']) {
    const { model, built, boxes } = scene({ task: 'retrofit_liner', shaft_mm: 250, shaft_depth_mm: 250, connection }, 'liner-316');
    assert.deepEqual([model.room.transition.from_mm, model.room.transition.to_mm], [150, 155]);
    assert.ok(boxes.every((b) => !b.not_drawn && !b.box.isEmpty()), connection);
    const band = new THREE.Box3().setFromObject(built.building.getObjectByName('transition'), true);
    near(connection === 'top' ? band.min.z : band.min.x, 0, 1, 'at the outlet');
    // it stands round the pipe that starts there
    assert.ok(band.max.y > (connection === 'top' ? model.outer_diameter_mm : 150) / 2, connection);
  }
  for (const lang of ['en', 'ru']) {
    const ui = require(`../data/i18n/${lang}.json`).ui;
    for (const key of ['view3d_note_transition', 'view3d_note_transition_hood']) assert.match(ui[key], /\{a\}.*\{b\}/, lang + ' ' + key);
  }
});

// the ceramic block chimney: square blocks on their own foundation, in the cladding the system asks for
const ceramic = systems.systems.find((s) => s.id === 'ceramic');
const block = (patch = {}) => scene({ appliance: 'wood_stove', outlet_mm: 150, height_mm: 6000, ...patch }, 'ceramic');
const blockCases = [];
for (const outlet_mm of [150, 180, 200]) for (const connection of ['top', 'back']) blockCases.push({ outlet_mm, connection });

test('3D ceramic: every part of the list is drawn, in every diameter and on both outlets, with square blocks', () => {
  for (const patch of blockCases) {
    const { model, boxes } = block(patch), what = JSON.stringify(patch), side = model.outer_diameter_mm;
    assert.deepEqual(boxes.map((b) => b.instance_id), model.instances.map((i) => i.instance_id), what);
    assert.ok(boxes.every((b) => !b.not_drawn && !b.box.isEmpty() && Number.isFinite(b.box.min.z + b.box.max.z)), what);
    assert.equal(side, Math.max(160, patch.outlet_mm) + ceramic.outer_extra_mm, what);
    const pipe = boxes.find((b) => b.part_type === 'PIPE');
    near(pipe.box.max.x - pipe.box.min.x, side + 3, 1, what + ' across, with the joint');
    const p = model.profiles['ceramic:PIPE:' + (side - ceramic.outer_extra_mm) + ':500'].params;
    assert.equal(p.inner_flue_diameter_mm.value + 2 * (p.inner_wall_mm.value + p.insulation_mm.value + p.casing_wall_mm.value), side, what);
    assert.ok(model.dimensions.some((d) => d.kind === 'block_side') && !model.dimensions.some((d) => /casing|pipe_diameter/.test(d.kind)), what);
  }
  for (const profile of Object.values(geometry.systems.ceramic.profiles)) assert.ok(['flue', 'fixings'].includes(profile.layer));
});

test('3D ceramic: the block stands on a foundation, in cladding as thick as the system asks, and no house wall is drawn', () => {
  assert.ok(ceramic.support_note.includes(ceramic.cladding_mm + ' mm of masonry cladding'), 'the figure and the note say the same');
  for (const patch of blockCases) {
    const { model, built } = block(patch), what = JSON.stringify(patch), R = model.room, side = model.outer_diameter_mm, F = R.flue_axis_x_mm;
    const plate = model.instances.find((i) => i.part_type === 'BASE'), cap = model.instances.find((i) => i.part_type === 'CAP');
    assert.deepEqual(R.foundation.z_mm, [R.floor_z_mm, plate.from[2] - 50], what);
    assert.ok(built.building.getObjectByName('foundation'), what);
    assert.equal(R.cladding.wall_mm, ceramic.cladding_mm, what);
    assert.deepEqual([R.cladding.inner_mm, R.cladding.z_mm], [[side, side], [R.floor_z_mm, cap.from[2]]], what);
    const box = new THREE.Box3().setFromObject(built.building.getObjectByName('cladding'), true);
    near(box.max.y, side / 2 + ceramic.cladding_mm, 1, what + ' front of the cladding');
    assert.ok(R.appliance.x_mm[1] < F - side / 2 - ceramic.cladding_mm, 'the appliance stands outside the cladding: ' + what);
    assert.ok(!built.building.getObjectByName('wall'), what);
    const kinds = model.dimensions.map((d) => d.kind);
    assert.ok(kinds.includes('cladding') && !kinds.includes('wall_gap') && !kinds.includes('axis_to_wall'), what);
    // floors and roof are open round the cladding, and the clearance is counted from its outer face
    const opening = side + 2 * (ceramic.cladding_mm + ceramic.clearance_mm);
    R.slabs.forEach((sl) => assert.deepEqual([sl.opening_side_mm, sl.opening_x_mm], [opening, [F - opening / 2, F + opening / 2]], what));
    assert.equal(R.roof.opening_side_mm, opening, what);
    const gap = model.dimensions.find((d) => d.kind === 'clearance');
    assert.deepEqual([gap.value_mm, gap.to[0]], [ceramic.clearance_mm, F - side / 2 - ceramic.cladding_mm], what);
  }
});

test('3D ceramic: the connecting pipe goes into the side of the base element, which is opened for it', () => {
  const ray = new THREE.Raycaster();
  for (const patch of blockCases) {
    const { model, built } = block(patch), what = JSON.stringify(patch), R = model.room;
    const start = model.instances.find((i) => i.part_type === 'START'), pipe = R.connecting_pipe;
    assert.equal(pipe.diameter_mm, patch.outlet_mm, what);
    assert.equal(!!pipe.corner, patch.connection === 'top', what);
    assert.deepEqual(pipe.to, start.branch.at, what);
    assert.ok(start.branch.at[2] - patch.outlet_mm / 2 >= start.from[2] && start.branch.at[2] + patch.outlet_mm / 2 <= start.to[2], 'the inlet fits into the element: ' + what);
    assert.ok(built.building.getObjectByName('connecting pipe'), what);
    const group = built.parts.children.find((g) => g.userData.instance_id === start.instance_id);
    const centre = new THREE.Vector3(start.from[0], 0, start.branch.at[2]);
    const first = (dir) => { ray.set(centre, dir); const hit = ray.intersectObject(group, true)[0]; return hit ? hit.distance : Infinity; };
    assert.equal(first(new THREE.Vector3(-1, 0, 0)), Infinity, 'open towards the appliance: ' + what);
    near(first(new THREE.Vector3(1, 0, 0)), pipe.bore_mm / 2, 1, 'closed on the far side: ' + what);
  }
});

test('3D ceramic: the door and the drain with its plug are on the front, with an opening in the cladding', () => {
  for (const connection of ['top', 'back']) {
    const { model, boxes } = block({ connection }), R = model.room, start = model.instances.find((i) => i.part_type === 'START');
    assert.deepEqual(start.door_faces, environment.door_faces.value);
    const drawn = boxes.find((b) => b.part_type === 'START');
    assert.ok(drawn.box.max.y > model.outer_diameter_mm / 2 + 60, 'the drain stands out of the front');
    assert.ok(drawn.box.max.y < R.cladding.openings[0].y_mm, 'and stays inside the opening');
    assert.equal(R.cladding.openings.length, 1);
    assert.ok(R.cladding.openings[0].z_mm[0] >= start.from[2] && R.cladding.openings[0].z_mm[1] <= start.to[2]);
    assert.ok(R.service_zones[0].y_mm[0] >= model.outer_diameter_mm / 2 + ceramic.cladding_mm, 'the free space is in front of the cladding');
  }
});

test('3D ceramic: a narrower outlet gets the mark of its transition round the connecting pipe', () => {
  for (const connection of ['top', 'back']) {
    const { model, built } = block({ appliance: 'oil_boiler', outlet_mm: 130, connection });
    assert.deepEqual([model.room.transition.from_mm, model.room.transition.to_mm], [130, 160]);
    const box = new THREE.Box3().setFromObject(built.building.getObjectByName('transition'), true);
    near(box.max.y - box.min.y, 130 + (connection === 'top' ? 52 : 20), 2, connection);
  }
});

test('3D ceramic: where the connecting pipe would go through a floor or the roof there is no view, and it says why', () => {
  assert.equal(require('../src/geometry.js').HALF_SLAB_MM, rules.params.joint_clear_mm);
  const at = (patch) => {
    const r = engine.recommend({ ...asked, connection: 'top', outlet_mm: 150, ...patch });
    return refusal(r.compatible.find((c) => c.system.id === 'ceramic'), r.input, environment);
  };
  assert.equal(at({ height_mm: 6000, rise_mm: 500 }), null);
  assert.equal(at({ height_mm: 5000, rise_mm: 2000 }), 'rise');
  assert.equal(at({ height_mm: 3000, rise_mm: 2000, floors: 0 }), 'rise');
});

