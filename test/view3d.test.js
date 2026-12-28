'use strict';
// The scene itself is measured: where each part really ends up once three.js has placed it. No browser is needed for that.
const test = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('../docs/vendor/three.min.js');
const { buildScene } = require('../docs/view3d.js');
const { createEngine } = require('../src/engine.js');
const { build } = require('../src/geometry.js');
const data = (f) => require('../data/' + f);
const [systems, rules, catalog, geometry, environment] = ['systems.json', 'rules.json', 'catalog.json', 'geometry.json', 'environment.json'].map(data);

const engine = createEngine({ systems, rules, catalog });
const asked = { appliance: 'wood_stove', outlet_mm: 150, task: 'new_build', location: 'inside', connection: 'back', height_mm: 5000, offset_pairs: 0, priority: 'budget', run_mm: 500 };
function scene(patch) {
  const r = engine.recommend({ ...asked, ...patch });
  const model = build({ candidate: r.compatible.find((c) => c.system.id === 'twin-316'), input: r.input, rules, catalog, geometry, environment });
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
