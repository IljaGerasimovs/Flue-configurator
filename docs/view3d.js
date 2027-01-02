/*
 * 3D view of one kit. It draws what src/geometry.js hands over and works out nothing about the flue itself.
 * Everything is built in the model's own axes (x towards the flue, y towards the room, z up, in mm); one rotation
 * of the whole group turns that into the y-up space of three.js. Three.js is passed in, so tests can use it without a browser.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlueView3D = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var COLOR = { white: 0xe4e7ee, casing: 0xb9c2d3, wool: 0xe3c875, inner: 0x6f7b93, dark: 0x3a4052, metal: 0x4a5062, frame: 0x8a93a8, door: 0x2d4b9a, stove: 0x2f3444, wall: 0xc9b9a6, brick: 0xb5654a, concrete: 0xcdc9c0, ceramic: 0x9c5a44, transition: 0x2f9e6b, slab: 0xb8bcc4, roof: 0xa8735f, floor: 0x9a9088 };

  // where the camera looks from in the ready views: the angle round the flue (0 is from the room) and the lift above the horizon
  var VIEWS = { iso: [0.62, 0.5], front: [0, 0], back: [Math.PI, 0], left: [-Math.PI / 2, 0], right: [Math.PI / 2, 0], top: [0, 1.54], bottom: [0, -1.54] };
  var FACES = ['front', 'back', 'left', 'right', 'top', 'bottom'];
  // what can be switched off; a part says which of the first two it is (data/geometry.json), the rest is the building around it
  var LAYERS = ['flue', 'fixings', 'appliance', 'wall', 'floors', 'roof', 'zone'];
  var TINT = 0xf0860f;
  // the axes of the model in the space of three.js
  var AXES = { x: [1, 0, 0], y: [0, 0, -1], z: [0, 1, 0] };

  // the camera's own right, up and forward directions in the space of three.js
  function basis(angle, lift) {
    var f = [Math.sin(angle) * Math.cos(lift), -Math.sin(lift), Math.cos(angle) * Math.cos(lift)];
    var r = [-Math.cos(angle), 0, Math.sin(angle)];
    return { right: r, up: [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]], forward: f };
  }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  // how far from `center` the camera has to stand so that every point is inside the picture
  function fitDistance(points, center, b, fov, aspect) {
    var t = Math.tan(fov * Math.PI / 360);
    return points.reduce(function (d, p) {
      var q = [p[0] - center[0], p[1] - center[1], p[2] - center[2]];
      return Math.max(d, Math.abs(dot(q, b.up)) / t - dot(q, b.forward), Math.abs(dot(q, b.right)) / (t * aspect) - dot(q, b.forward));
    }, 0);
  }

  // is a drawn part one of those selected: { line } takes every piece of a line of the parts list, { line, instance } one of them
  function chosen(part, selection) {
    return !!selection && part.bom_line === selection.line && (!selection.instance || part.instance_id === selection.instance);
  }
  // what is visible: state is { layers: { name: false to hide }, selection, alone: show nothing but the selection }
  function applyVisibility(built, state) {
    var off = state.layers || {}, alone = !!(state.alone && state.selection);
    built.parts.children.forEach(function (g) { g.visible = off[g.userData.layer] !== false && (!alone || chosen(g.userData, state.selection)); });
    built.building.children.forEach(function (g) { g.visible = !alone && off[g.userData.layer] !== false; });
    built.zone.visible = !alone && off.zone !== false;
  }
  // tints the selected parts, so that their shape stays readable; with one piece picked, the others of its line are tinted less.
  // Shown alone there is nothing to tell them from, and they keep their own colours.
  function applyHighlight(built, selection, alone) {
    built.parts.children.forEach(function (g) {
      var share = !selection || alone ? 0 : chosen(g.userData, selection) ? 0.75 : g.userData.bom_line === selection.line ? 0.35 : 0;
      g.traverse(function (m) {
        if (!m.isMesh) return;
        var color = m.material.color;
        if (m.userData.own === undefined) m.userData.own = color.getHex();
        color.setHex(m.userData.own);
        var r = color.r, gr = color.g, b = color.b;
        color.setHex(TINT);
        color.setRGB(r + (color.r - r) * share, gr + (color.g - gr) * share, b + (color.b - b) * share);
      });
    });
  }

  // where a section plane can stand, in mm from the flue axis (x and y) or from the appliance outlet (z)
  function cutRange(model, axis) {
    var R = model.room, F = R.flue_axis_x_mm, tens = function (n) { return Math.round(n / 10) * 10; };
    if (axis === 'x') return { zero: F, min: tens(R.display.x_mm[0] - F), max: tens(R.display.x_mm[1] - F), home: 0, side: R.wall.side };
    if (axis === 'y') return { zero: 0, min: -600, max: 600, home: 0 };
    var top = model.instances.reduce(function (t, i) { return Math.max(t, i.to[2]); }, 0);
    return { zero: 0, min: tens(R.floor_z_mm), max: tens(top) + 100, home: tens((R.floor_z_mm + top) / 2) };
  }
  // the plane for three.js (in metres, y up) that cuts the model at `at` mm of its own axis: across y the half behind stays,
  // across x the half with the wall, across z the part below
  function cutPlane(axis, at, side) {
    if (axis === 'x') return { normal: [side || 1, 0, 0], constant: -(side || 1) * at / 1000 };
    if (axis === 'z') return { normal: [0, -1, 0], constant: at / 1000 };
    return { normal: [0, 0, 1], constant: at / 1000 };
  }

  var MARK = { input: '\u270e', derived: '\u2211', assumed: '\u2248' };
  var ORDER = ['height', 'supports', 'walls', 'sections'];
  var SHORTEST = 24;   // pixels a measured distance needs in the picture to be labelled
  // how far from what it measures a dimension across the picture is drawn, in pixels; below zero is upwards
  var ACROSS = { wall_gap: -24, axis_to_wall: -52, clearance: -24, casing_diameter: 22, pipe_diameter: 22, flue_diameter: 22, service_depth: 22, wall_thickness: -24, wall_clearance: 22, offset_shift: -24, section_length: 26, outlet_to_axis: 56 };

  /**
   * Lays dimensions out over the picture. `project` gives the pixel of a point of the model and the pixels one mm takes
   * there, `box` the size of the picture, `radius` that of the chimney in mm, `taken` rectangles to keep clear of.
   * Returns what can be read, and how many had no room for their label.
   */
  function layoutDimensions(dims, project, box, radius, taken) {
    var used = (taken || []).slice(), items = [], crowded = 0;
    var free = function (r) { return used.every(function (u) { return r.x + r.w <= u.x || u.x + u.w <= r.x || r.y + r.h <= u.y || u.y + u.h <= r.y; }); };
    dims.slice().sort(function (a, b) { return ORDER.indexOf(a.group) - ORDER.indexOf(b.group); }).forEach(function (d) {
      var p = project(d.from), q = project(d.to);
      if (!p || !q) return;
      var dx = q.x - p.x, dy = q.y - p.y, length = Math.hypot(dx, dy), perMm = (p.perMm + q.perMm) / 2;
      if (length < 1 || length < 0.35 * d.value_mm * perMm) return;   // seen end on, it says nothing
      if (length < SHORTEST) { crowded++; return; }   // too small a thing at this zoom to say which it is
      var ux = dx / length, uy = dy / length, upright = Math.abs(dy) > Math.abs(dx), nx = -uy, ny = ux, off;
      if (upright) {
        var side = d.group === 'sections' ? 1 : -1;
        if (nx * side < 0) { nx = -nx; ny = -ny; }
        off = radius * perMm + (d.group === 'height' ? 122 : 26);
      } else {
        off = ACROSS[d.kind] || 22;
        if (ny * off < 0) { nx = -nx; ny = -ny; }
        off = Math.abs(off);
      }
      var a = [p.x + nx * off, p.y + ny * off], b = [q.x + nx * off, q.y + ny * off];
      var text = MARK[d.status] + ' ' + (/_diameter$/.test(d.kind) ? '\u00d8' : '') + d.value_mm, w = text.length * 7.5 + 10, h = 19;
      var out = upright ? w / 2 + 3 : h / 2 + 2, slide = upright ? h + 3 : w + 4;
      // beside its line, or, where the picture has no room there, on it
      var spot = null;
      [out, 0].some(function (beside) {
        return [0, 1, -1, 2, -2].some(function (k) {
          var cx = (a[0] + b[0]) / 2 + nx * beside + ux * slide * k, cy = (a[1] + b[1]) / 2 + ny * beside + uy * slide * k;
          var r = { x: cx - w / 2, y: cy - h / 2, w: w, h: h };
          if (r.x < 0 || r.y < 0 || r.x + w > box.width || r.y + h > box.height || !free(r)) return false;
          spot = r;
          return true;
        });
      });
      if (!spot) {   // counted only if what it measures is in the picture: the rest is simply out of view
        var mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
        if (mx >= 0 && my >= 0 && mx <= box.width && my <= box.height) crowded++;
        return;
      }
      used.push(spot);
      items.push({ id: d.id, status: d.status, text: text, line: [a, b], ext: [[[p.x, p.y], a], [[q.x, q.y], b]], label: spot });
    });
    return { items: items, crowded: crowded };
  }

  function buildScene(THREE, model) {
    var R = model.room, F = R.flue_axis_x_mm, OD = model.outer_diameter_mm, wallX = R.wall.face_x_mm, toWall = R.wall.side;
    var root = new THREE.Group(), parts = new THREE.Group(), building = new THREE.Group(), zone = new THREE.Group();
    var up = new THREE.Vector3(0, 1, 0);

    function material(color, extra) {
      var o = { color: color, side: THREE.DoubleSide, metalness: 0.1, roughness: 0.65 };
      Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; });
      return new THREE.MeshStandardMaterial(o);
    }
    function add(group, geometry, mat) { var m = new THREE.Mesh(geometry, mat); group.add(m); return m; }
    // a cylinder or cone from point a to point b
    function rod(group, a, b, r1, r2, mat, open, rings) {
      var from = new THREE.Vector3().fromArray(a), dir = new THREE.Vector3().fromArray(b).sub(from), length = dir.length();
      var m = add(group, new THREE.CylinderGeometry(r2, r1, length, rings ? 96 : 48, rings || 1, !!open), mat);
      m.position.copy(from).addScaledVector(dir, 0.5);
      m.quaternion.setFromUnitVectors(up, dir.normalize());
      return m;
    }
    // leaves out the triangles of a mesh whose middle is inside another tube, so that two tubes open into each other
    function trim(mesh, inside) {
      mesh.updateMatrix();
      var at = mesh.geometry.getAttribute('position'), index = mesh.geometry.getIndex().array, kept = [];
      var a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
      for (var n = 0; n < index.length; n += 3) {
        a.fromBufferAttribute(at, index[n]); b.fromBufferAttribute(at, index[n + 1]); c.fromBufferAttribute(at, index[n + 2]);
        if (!inside(a.add(b).add(c).divideScalar(3).applyMatrix4(mesh.matrix))) kept.push(index[n], index[n + 1], index[n + 2]);
      }
      mesh.geometry.setIndex(kept);
    }
    function box(group, x0, x1, y0, y1, z0, z1, mat) {
      if (x1 - x0 <= 0 || y1 - y0 <= 0 || z1 - z0 <= 0) return null;
      var m = add(group, new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat);
      m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      return m;
    }
    // a rectangle with a rectangular opening, as up to four bars; the opening may reach an edge
    function frame(group, o, i, z0, z1, mat) {
      box(group, o[0], i[0], o[2], o[3], z0, z1, mat);
      box(group, i[1], o[1], o[2], o[3], z0, z1, mat);
      box(group, i[0], i[1], o[2], i[2], z0, z1, mat);
      box(group, i[0], i[1], i[3], o[3], z0, z1, mat);
    }
    // a flat sheet [x0, x1] x [y0, y1] with a round (on a slope: oval) hole round the point (cx, 0)
    function sheet(group, x0, x1, half, cx, rx, ry, z0, thickness, mat) {
      var s = new THREE.Shape([new THREE.Vector2(x0, -half), new THREE.Vector2(x1, -half), new THREE.Vector2(x1, half), new THREE.Vector2(x0, half)]);
      var hole = new THREE.Path();
      hole.absellipse(cx, 0, rx, ry, 0, Math.PI * 2, true);
      s.holes.push(hole);
      var m = add(group, new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false, curveSegments: 32 }), mat);
      m.position.z = z0;
      return m;
    }
    // a group lying in the slope of the roof, round the flue axis where it stands (x) at height z
    function sloped(group, x, z, deg) {
      var g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = deg * Math.PI / 180;
      group.add(g);
      return g;
    }

    // a flat ring, from height z upwards
    function annulus(group, cx, z, inner, outer, height) {
      var ring = new THREE.Shape();
      ring.absarc(0, 0, outer, 0, Math.PI * 2, false);
      var hole = new THREE.Path();
      hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
      ring.holes.push(hole);
      add(group, new THREE.ExtrudeGeometry(ring, { depth: height, bevelEnabled: false, curveSegments: 32 }), material(COLOR.metal)).position.set(cx, 0, z);
    }
    // the brickwork of an old chimney: its two faces carried along the rings, with the crown and the foot closed between them
    function stack(group, m, mat, hair) {   // hair: how far the inner faces are drawn off what stands inside them, or the two flicker
      var N = 48, w = m.inner_mm[0] / 2 + (hair || 0), d = m.inner_mm[1] / 2 + (hair || 0);
      var foot = m.rings[0];   // drawn a hair above what it stands on, or the two faces flicker
      var point = function (ring, k, hw, hd, square) {
        var a = k / N * Math.PI * 2, px = Math.cos(a), py = Math.sin(a);
        if (square) { var far = Math.max(Math.abs(px), Math.abs(py)); px /= far; py /= far; }
        return [ring.at[0] + ring.across[0] * hw * px, hd * py, ring.at[1] + ring.across[1] * hw * px + (ring === foot ? 2 : 0)];
      };
      var inside = function (ring, k) { return point(ring, k, w, d, m.shape !== 'round'); };
      var outside = function (ring, k) { return point(ring, k, w - (hair || 0) + m.wall_mm, d - (hair || 0) + m.wall_mm, true); };
      var at = [], quad = function (a, b, c, e) { [a, b, c, a, c, e].forEach(function (q) { at.push(q[0], q[1], q[2]); }); };
      for (var k = 0; k < N; k++) {
        m.rings.slice(1).forEach(function (next, n) {
          var ring = m.rings[n];
          [inside, outside].forEach(function (face) { quad(face(ring, k), face(ring, k + 1), face(next, k + 1), face(next, k)); });
        });
        [m.rings[0], m.rings[m.rings.length - 1]].forEach(function (ring) { quad(inside(ring, k), inside(ring, k + 1), outside(ring, k + 1), outside(ring, k)); });
      }
      var shape = new THREE.BufferGeometry();
      shape.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
      shape.computeVertexNormals();
      return add(group, shape, mat);
    }

    // an opening with its door, marked on the front face of what it is cut in
    function openings(group, list) {
      list.forEach(function (o) {
        var hw = o.width_mm / 2, rim = 14, x0 = o.x_mm - hw, x1 = o.x_mm + hw, y0_ = o.y_mm, y1_ = o.y_mm + 6, z0 = o.z_mm[0], z1 = o.z_mm[1];
        var iron = material(COLOR.dark), marked = new THREE.Group();
        marked.name = 'opening';
        group.add(marked);
        box(marked, x0, x1, y0_, y1_, z0, z0 + rim, iron);
        box(marked, x0, x1, y0_, y1_, z1 - rim, z1, iron);
        box(marked, x0, x0 + rim, y0_, y1_, z0 + rim, z1 - rim, iron);
        box(marked, x1 - rim, x1, y0_, y1_, z0 + rim, z1 - rim, iron);
      });
    }
    // the four faces of a square tube round (cx, 0), each a fine grid so that an inlet can be cut out of it
    function square(group, cx, z0, z1, side, mat) {
      var h = z1 - z0, half = side / 2, step = 5;
      return [[[0, 1, 0], [0, 0, 1], [1, 0, 0], [half, 0]], [[0, -1, 0], [0, 0, 1], [-1, 0, 0], [-half, 0]],
        [[-1, 0, 0], [0, 0, 1], [0, 1, 0], [0, half]], [[1, 0, 0], [0, 0, 1], [0, -1, 0], [0, -half]]].map(function (f) {
        var m = add(group, new THREE.PlaneGeometry(side, h, Math.ceil(side / step), Math.ceil(h / step)), mat);
        var axis = function (a) { return new THREE.Vector3().fromArray(a); };
        m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(axis(f[0]), axis(f[1]), axis(f[2])));
        m.position.set(cx + f[3][0], f[3][1], (z0 + z1) / 2);
        return m;
      });
    }
    // a square frustum standing on (cx, 0, z0)
    function pyramid(group, cx, z0, z1, bottom, top, mat) {
      var m = add(group, new THREE.CylinderGeometry(top / Math.SQRT2, bottom / Math.SQRT2, z1 - z0, 4, 1, false, Math.PI / 4), mat);
      m.rotation.x = Math.PI / 2;
      m.position.set(cx, 0, (z0 + z1) / 2);
      return m;
    }

    var tee = model.instances.filter(function (i) { return i.part_type === 'TEE'; })[0];
    model.instances.forEach(function (i) {
      var p = model.profiles[i.geometry_profile].params;
      var v = function (k) { return p[k] ? p[k].value : undefined; };
      var g = new THREE.Group();
      g.userData = { instance_id: i.instance_id, bom_line: i.bom_line, sku: i.sku, part_type: i.part_type, layer: i.layer };
      parts.add(g);
      var z = i.from[2], x = i.from[0];   // x: where the axis of the flue stands at the foot of this part
      var skin = model.finish === 'white' ? COLOR.white : COLOR.casing;
      // what a pipe is made of, from outside in: one skin and its bore, or a casing, the wool and the flue
      var shells = function () {
        var inner = v('inner_flue_diameter_mm') / 2;
        if (v('wall_mm') !== undefined) return [[OD / 2, skin], [inner, COLOR.inner]];
        return [[OD / 2, skin], [inner + v('inner_wall_mm') + v('insulation_mm') / 2, COLOR.wool], [inner, COLOR.inner]];
      };
      var tube = function () {
        var level = !i.slanted && i.from[0] !== i.to[0];
        shells().forEach(function (layer) {
          var r = layer[0], join = tee && (i.part_type === 'TEE' || (level && i.to[0] > F - OD / 2));
          var mesh = rod(g, i.from, i.to, r, r, material(layer[1]), true, join ? Math.ceil((level ? i.to[0] - i.from[0] : i.to[2] - i.from[2]) / 4) : 0);
          if (!join) return;
          // where the branch meets the body the two open into each other: a conditional joint, its reach is not known
          trim(mesh, level ? function (q) { return Math.hypot(q.x - F, q.y) < r - 0.5; }
            : function (q) { return q.x < F && Math.hypot(q.y, q.z - tee.branch.at[2]) < r - 0.5; });
        });
        // the joint where the part starts
        var from = new THREE.Vector3().fromArray(i.from), dir = new THREE.Vector3().fromArray(i.to).sub(from).normalize();
        rod(g, i.from, from.clone().addScaledVector(dir, 8).toArray(), OD / 2 + 1.5, OD / 2 + 1.5, material(COLOR.metal), true);
      };
      // One length of a block chimney: the shell of concrete, the face of the insulation inside it and the round liner.
      // Where the connecting pipe comes in, all of them are opened
      var blockLength = function () {
        var bore = v('inner_flue_diameter_mm') / 2, liner = bore + v('inner_wall_mm'), side = OD - 2 * v('casing_wall_mm');
        var hole = i.branch;
        var cut = function (mesh) {
          if (hole) trim(mesh, function (q) { return q.x < x && Math.hypot(q.y, q.z - hole.at[2]) < hole.diameter_mm / 2 - 0.5; });
        };
        square(g, x, z, i.to[2], OD, material(COLOR.concrete, { flatShading: true })).forEach(cut);
        square(g, x, z, i.to[2], side, material(COLOR.wool)).forEach(cut);
        var rings = Math.ceil((i.to[2] - z) / 5);
        cut(rod(g, i.from, i.to, liner, liner, material(COLOR.ceramic), true, rings));
        cut(rod(g, i.from, i.to, bore, bore, material(COLOR.inner), true, rings));
        // the joint where the element starts
        frame(g, [x - OD / 2 - 1.5, x + OD / 2 + 1.5, -OD / 2 - 1.5, OD / 2 + 1.5], [x - OD / 2, x + OD / 2, -OD / 2, OD / 2], z, z + 6, material(COLOR.frame));
      };
      // s mm from the axis towards the side the chimney is serviced from (door_faces), at height h
      var served = function (s, h) { return [x + i.door_faces[0] * s, i.door_faces[1] * s, h]; };
      var spout = function (at) {
        rod(g, served(OD / 2 - 2, at), served(OD / 2 + v('drain_length_mm'), at), v('drain_diameter_mm') / 2, v('drain_diameter_mm') / 2, material(COLOR.inner));
      };
      // a turn between two ends: each layer follows one curve that leaves and arrives along the pipes it joins
      var bend = function () {
        var from = new THREE.Vector3().fromArray(i.from), corner = new THREE.Vector3().fromArray(i.corner);
        var curve = new THREE.QuadraticBezierCurve3(from, corner, new THREE.Vector3().fromArray(i.to));
        shells().forEach(function (layer) {
          add(g, new THREE.TubeGeometry(curve, 24, layer[0], 48, false), material(layer[1]));
        });
        rod(g, i.from, from.clone().addScaledVector(corner.clone().sub(from).normalize(), 8).toArray(), OD / 2 + 1.5, OD / 2 + 1.5, material(COLOR.metal), true);
      };
      var block = !!R.cladding;   // a block chimney: its parts are square, and it stands in cladding
      if (block && i.part_type === 'PIPE') blockLength();
      else if (block && i.part_type === 'START') {
        blockLength();
        // the door and, under it, the drain with its plug, both on the side the chimney is serviced from
        var served0 = new THREE.Group();
        served0.position.set(x, 0, z);
        served0.rotation.z = Math.atan2(i.door_faces[1], i.door_faces[0]) - Math.PI / 2;
        g.add(served0);
        var dw = v('door_width_mm') / 2;
        box(served0, -dw, dw, OD / 2, OD / 2 + 4, v('door_bottom_mm'), v('door_bottom_mm') + v('door_height_mm'), material(COLOR.door));
        var at = z + v('drain_axis_mm'), dr = v('drain_diameter_mm') / 2;
        rod(g, served(OD / 2, at), served(OD / 2 + v('drain_length_mm'), at), dr, dr, material(COLOR.inner));
        rod(g, served(OD / 2 + v('drain_length_mm'), at), served(OD / 2 + v('drain_length_mm') + 10, at), dr + 3, dr + 3, material(COLOR.dark));
      } else if (block && i.part_type === 'BASE') {
        var fs = v('footprint_side_mm') / 2;
        box(g, x - fs, x + fs, -fs, fs, z - v('plate_thickness_mm'), z, material(COLOR.dark));
      } else if (block && i.part_type === 'CAP') {
        pyramid(g, x, i.from[2], i.to[2], v('cap_side_mm'), v('cap_side_mm') * 0.7, material(COLOR.dark, { flatShading: true }));
      } else if (block && i.part_type === 'FLASH') {
        var cs = Math.cos(i.tilt_deg * Math.PI / 180), out2 = v('sheet_side_mm') / 2, thr = v('through_side_mm') / 2 + 2;
        frame(sloped(g, x, z, i.tilt_deg), [-out2, out2, -out2, out2], [-thr / cs, thr / cs, -thr, thr], 0, 2, material(COLOR.frame));
        // the collar stands upright round the cladding, down to the low side of the sheet
        var low = thr * Math.tan(i.tilt_deg * Math.PI / 180);
        square(g, x, z - low, z + v('cone_height_mm'), 2 * thr, material(COLOR.frame));
      } else if (i.part_type === 'ELBOW45') bend();
      else if (i.part_type === 'PIPE' || i.part_type === 'TEE') tube();
      else if (i.part_type === 'DRAIN') { tube(); spout((i.from[2] + i.to[2]) / 2); }
      else if (i.part_type === 'START') {
        // from the single wall of the outlet out to the casing: a plain cone, the real shape is not known
        var bore = v('inner_flue_diameter_mm') / 2;
        rod(g, i.from, i.to, bore + (v('wall_mm') !== undefined ? v('wall_mm') : v('inner_wall_mm')) + 6, OD / 2, material(skin), true);
        rod(g, i.from, i.to, bore, bore, material(COLOR.inner), true);
      } else if (i.part_type === 'INSPECT') {
        // a tee with a cap: the body, and a short branch of the same diameter towards the side it is serviced from
        var mid = (i.from[2] + i.to[2]) / 2, end = OD / 2 + v('cap_beyond_casing_mm'), core = v('inner_flue_diameter_mm') / 2;
        shells().forEach(function (layer) {
          var r = layer[0], steps = Math.ceil((i.to[2] - z) / 4);
          // the body is opened on the served side only: q is measured along door_faces and across it
          trim(rod(g, i.from, i.to, r, r, material(layer[1]), true, steps), function (q) {
            var along = (q.x - x) * i.door_faces[0] + q.y * i.door_faces[1], across = q.y * i.door_faces[0] - (q.x - x) * i.door_faces[1];
            return along > 0 && Math.hypot(across, q.z - mid) < r - 0.5;
          });
          trim(rod(g, served(0, mid), served(end, mid), r, r, material(layer[1]), true, Math.ceil(end / 4)), function (q) { return Math.hypot(q.x - x, q.y) < r - 0.5; });
        });
        rod(g, i.from, [x, 0, z + 8], OD / 2 + 1.5, OD / 2 + 1.5, material(COLOR.metal), true);
        rod(g, served(end, mid), served(end + v('cap_thickness_mm'), mid), OD / 2 + 3, OD / 2 + 3, material(COLOR.metal));
        rod(g, served(end + v('cap_thickness_mm'), mid), served(end + v('cap_thickness_mm') + 2, mid), core, core, material(COLOR.door));   // marks what is opened
      } else if (i.part_type === 'CLEAN') {
        tube();
        var zm = (i.from[2] + i.to[2]) / 2, radius = OD / 2 + 3, angle = 2 * Math.asin(Math.min(1, v('door_width_mm') / 2 / radius));
        // a piece of a cylinder a little wider than the casing, turned to where door_faces points
        var turned = new THREE.Group();
        turned.position.set(i.from[0], 0, zm);
        turned.rotation.z = Math.atan2(i.door_faces[1], i.door_faces[0]) - Math.PI / 2;
        g.add(turned);
        var door = add(turned, new THREE.CylinderGeometry(radius, radius, v('door_height_mm'), 24, 1, true, -angle / 2, angle), material(COLOR.door));
        door.rotation.x = Math.PI / 2;
        door.rotation.y = Math.PI;
        rod(g, [i.from[0], 0, z - v('drain_length_mm')], [i.from[0], 0, z], v('drain_diameter_mm') / 2, v('drain_diameter_mm') / 2, material(COLOR.inner));
      } else if (i.part_type === 'BASE') {
        var side = v('plate_side_mm') / 2, t = v('plate_thickness_mm'), arm = v('arm_section_mm');
        var pass = v('bore_hole_diameter_mm') ? v('bore_hole_diameter_mm') / 2 + 1 : v('drain_hole_diameter_mm') / 2;   // a hair wider than the inner tube, or the two faces flicker
        var plate = i.plate_mm || { x_mm: [x - side, x + side], half_y_mm: side };   // in an old chimney, as far as the channel lets it
        sheet(g, plate.x_mm[0], plate.x_mm[1], plate.half_y_mm, x, pass, pass, z - t, t, material(COLOR.metal));
        var end = toWall > 0 ? plate.x_mm[1] : plate.x_mm[0];
        box(g, Math.min(end, wallX), Math.max(end, wallX), -arm / 2, arm / 2, z - arm, z, material(COLOR.metal));
      } else if (i.part_type === 'BRACKET') {
        var h = v('band_height_mm'), outer = OD / 2 + v('band_thickness_mm');
        annulus(g, x, z - h / 2, OD / 2, outer, h);
        if (i.fixed_to === 'wall') {
          var a = v('arm_section_mm') / 2, tp = v('wall_plate_thickness_mm'), w = v('wall_plate_width_mm') / 2, ph = v('wall_plate_height_mm') / 2;
          var band = x + toWall * outer, foot = wallX - toWall * tp;
          box(g, Math.min(band, foot), Math.max(band, foot), -a, a, z - a, z + a, material(COLOR.metal));
          box(g, Math.min(foot, wallX), Math.max(foot, wallX), -w, w, z - ph, z + ph, material(COLOR.metal));
        }
      } else if (i.part_type === 'BRACE') {
        var band = v('band_height_mm'), r = OD / 2 + v('band_thickness_mm');
        rod(g, [x, 0, z - band / 2], [x, 0, z + band / 2], r, r, material(COLOR.metal), true);
        i.feet.forEach(function (foot) {
          var far = Math.hypot(foot[0] - x, foot[1]);
          rod(g, [x + (foot[0] - x) / far * r, foot[1] / far * r, z], foot, v('strut_diameter_mm') / 2, v('strut_diameter_mm') / 2, material(COLOR.metal));
        });
      } else if (i.part_type === 'PLATE') {
        var half = v('side_mm') / 2;
        if (i.upright) {   // flat on the outer face of the wall, its hole round the pipe that comes through
          var stood = new THREE.Group();
          stood.position.set(i.from[0], 0, z);
          stood.rotation.y = Math.PI / 2;
          g.add(stood);
          sheet(stood, -half, half, half, 0, OD / 2 + 0.5, OD / 2 + 0.5, 0, v('thickness_mm'), material(COLOR.metal));
        } else sheet(g, x - half, i.cut_at_x_mm !== undefined ? i.cut_at_x_mm : x + half, half, x, OD / 2 + 0.5, OD / 2 + 0.5, z, v('thickness_mm'), material(COLOR.metal));
      } else if (i.part_type === 'JOIST') {
        var inn = v('inner_side_mm') / 2, bar = v('bar_section_mm'), out = inn + bar;
        if (i.tilt_deg !== undefined) {
          var k = 1 / Math.cos(i.tilt_deg * Math.PI / 180);
          frame(sloped(g, x, z, i.tilt_deg), [-out * k, out * k, -out, out], [-inn * k, inn * k, -inn, inn], -bar / 2, bar / 2, material(COLOR.frame));
        } else {
          var limit = i.cut_at_x_mm !== undefined ? i.cut_at_x_mm : Infinity;
          frame(g, [x - out, Math.min(x + out, limit), -out, out], [x - inn, Math.min(x + inn, limit), -inn, inn], z - bar / 2, z + bar / 2, material(COLOR.frame));
        }
      } else if (i.part_type === 'FLASH') {
        var c = Math.cos(i.tilt_deg * Math.PI / 180), s = v('sheet_side_mm') / 2;
        sheet(sloped(g, x, z, i.tilt_deg), -s, s, s, 0, OD / 2 / c, OD / 2, 0, 2, material(COLOR.frame));   // 2 mm is only how thick it is drawn
        var bottom = v('cone_bottom_diameter_mm') / 2;
        var drop = bottom * Math.tan(i.tilt_deg * Math.PI / 180);   // the foot of the cone reaches down to the low side of the sheet
        rod(g, [x, 0, z - drop], [x, 0, z + v('cone_height_mm')], bottom + drop / 4, v('cone_top_diameter_mm') / 2, material(COLOR.frame), true);
      } else if (i.part_type === 'COLLAR') {
        rod(g, [x, 0, z], [x, 0, z + v('height_mm')], v('diameter_mm') / 2, OD / 2 + 1, material(COLOR.dark), true);
      } else if (i.part_type === 'CAP') {
        rod(g, i.from, i.to, v('diameter_mm') / 2, v('diameter_mm') * 0.3, material(COLOR.dark));
      } else if (i.part_type === 'SUPPORT') {
        var bh = v('band_height_mm'), out1 = OD / 2 + v('band_thickness_mm'), half = v('arm_section_mm') / 2;
        annulus(g, x, z, OD / 2, out1, bh);
        box(g, x + out1, x + i.reaches_mm, -half, half, z, z + half * 2, material(COLOR.metal));
        box(g, x - i.reaches_mm, x - out1, -half, half, z, z + half * 2, material(COLOR.metal));
      } else if (i.part_type === 'CLAMP') {
        var th = v('plate_thickness_mm');
        sheet(g, x - i.covers_mm[0] / 2, x + i.covers_mm[0] / 2, i.covers_mm[1] / 2, x, OD / 2 + 0.5, OD / 2 + 0.5, z, th, material(COLOR.metal));
        annulus(g, x, z + th, OD / 2, OD / 2 + v('band_thickness_mm'), v('band_height_mm'));
      } else {
        g.userData.not_drawn = true;
      }
    });

    // the room and the building, cut off where environment.json says the view ends
    var shown = R.display, glass = function (color) { return material(color, { transparent: true, opacity: 0.32, depthWrite: false }); };
    var layer = function (name) { var g = new THREE.Group(); g.userData.layer = name; building.add(g); return g; };
    var walls = layer('wall'), floors = layer('floors'), roofs = layer('roof'), appliances = layer('appliance');
    var roof = R.roof, floorZ = R.floor_z_mm;
    var y0 = shown.wall.y_mm[0], y1 = shown.wall.y_mm[1];
    if (R.masonry) {
      stack(walls, R.masonry, glass(COLOR.brick)).name = 'wall';
      openings(walls, R.masonry.openings);
    }
    // a block chimney: the cladding round it and the foundation under it, both site work and drawn see-through
    if (R.cladding) {
      stack(walls, R.cladding, glass(COLOR.brick), 1).name = 'cladding';
      openings(walls, R.cladding.openings);
    }
    if (R.foundation) {
      var fd = R.foundation;
      var under = box(floors, fd.x_mm[0], fd.x_mm[1], fd.y_mm[0], fd.y_mm[1], fd.z_mm[0] + 2, fd.z_mm[1], glass(COLOR.concrete));
      if (under) under.name = 'foundation';
    }
    if (roof && !R.masonry && !R.wall.absent) {
      var underside = function (x) { return roof.mid_z_at_axis_mm + roof.dz_per_dx * (x - roof.axis_x_mm) - roof.vertical_thickness_mm / 2; };
      var T = R.wall.thickness_mm;
      var profile = new THREE.Shape([new THREE.Vector2(wallX, floorZ), new THREE.Vector2(wallX + T, floorZ), new THREE.Vector2(wallX + T, underside(wallX + T)), new THREE.Vector2(wallX, underside(wallX))]);
      var wall = add(walls, new THREE.ExtrudeGeometry(profile, { depth: y1 - y0, bevelEnabled: false }), glass(COLOR.wall));
      wall.rotation.x = Math.PI / 2;
      wall.position.y = y1;
      wall.name = 'wall';
    } else if (!roof) {
      // a facade: the wall between the appliance and the flue, with the opening the pipe goes through, and the roof edge it carries
      // one solid drawn across the wall (y, z) and given its thickness along x, so that no seam shows inside it
      var hole = R.wall.opening, hh = hole.side_mm / 2, topZ = R.wall.top_at_face_z_mm;
      var face = new THREE.Shape([new THREE.Vector2(y0, floorZ), new THREE.Vector2(y1, floorZ), new THREE.Vector2(y1, topZ), new THREE.Vector2(y0, topZ)]);
      var through = new THREE.Path();
      through.moveTo(-hh, hole.z_mm[0]); through.lineTo(-hh, hole.z_mm[1]); through.lineTo(hh, hole.z_mm[1]); through.lineTo(hh, hole.z_mm[0]);
      face.holes.push(through);
      var facade = add(walls, new THREE.ExtrudeGeometry(face, { depth: R.wall.thickness_mm, bevelEnabled: false }), glass(COLOR.wall));
      facade.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
      facade.position.x = wallX - R.wall.thickness_mm;
      facade.name = 'wall';
      var eave = R.eave, rise = Math.cos(eave.pitch_deg * Math.PI / 180);
      var edge = new THREE.Group();
      edge.position.set(wallX, 0, eave.z_mm);
      edge.rotation.y = eave.pitch_deg * Math.PI / 180;
      roofs.add(edge);
      box(edge, (shown.roof.x_mm[0] - wallX) / rise, 0, shown.roof.y_mm[0], shown.roof.y_mm[1], 0, eave.thickness_mm, glass(COLOR.roof));
    }
    box(floors, shown.floor.x_mm[0], shown.floor.x_mm[1], shown.floor.y_mm[0], shown.floor.y_mm[1], floorZ - shown.floor.thickness_mm, floorZ, material(COLOR.floor)).name = 'floor';
    R.slabs.forEach(function (sl) {
      var h = sl.opening_side_mm / 2;
      frame(floors, [shown.slab.x_mm[0], shown.slab.x_mm[1], shown.slab.y_mm[0], shown.slab.y_mm[1]], [sl.opening_x_mm[0], sl.opening_x_mm[1], -h, h],
        sl.mid_z_mm - sl.thickness_mm / 2, sl.mid_z_mm + sl.thickness_mm / 2, glass(COLOR.slab));
    });
    if (roof) {
      var cos = Math.cos(roof.pitch_deg * Math.PI / 180), o = roof.opening_side_mm / 2, rt = roof.vertical_thickness_mm * cos / 2;
      var opening = roof.opening_x_mm ? [(roof.opening_x_mm[0] - roof.axis_x_mm) / cos, (roof.opening_x_mm[1] - roof.axis_x_mm) / cos] : [-o / cos, o / cos];
      frame(sloped(roofs, roof.axis_x_mm, roof.mid_z_at_axis_mm, roof.pitch_deg), [(shown.roof.x_mm[0] - roof.axis_x_mm) / cos, (shown.roof.x_mm[1] - roof.axis_x_mm) / cos, shown.roof.y_mm[0], shown.roof.y_mm[1]],
        [opening[0], opening[1], -o, o], -rt, rt, glass(COLOR.roof));
    }
    var ap = R.appliance;
    box(appliances, ap.x_mm[0], ap.x_mm[1], ap.y_mm[0], ap.y_mm[1], ap.z_mm[0] + 2, ap.z_mm[1], material(COLOR.stove)).name = 'appliance';   // just off the floor, or the two faces flicker
    // the connecting pipe of a liner is not in the kit: drawn see-through, as far as the branch of the tee
    var run = R.connecting_pipe;
    if (run) {
      var rr = run.diameter_mm / 2, inner = (run.bore_mm || OD) / 2, from = run.from, line = new THREE.Group();
      line.name = 'connecting pipe';
      appliances.add(line);
      if (run.corner) {   // up from a top outlet, and round a bend to the level
        var turn = Math.min(run.diameter_mm, run.corner[2] - 20);
        rod(line, run.from, [0, 0, run.corner[2] - turn], rr, rr, glass(COLOR.metal), true);
        var curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, run.corner[2] - turn), new THREE.Vector3().fromArray(run.corner), new THREE.Vector3(turn, 0, run.corner[2]));
        add(line, new THREE.TubeGeometry(curve, 24, rr, 48, false), glass(COLOR.metal));
        from = [turn, 0, run.corner[2]];
      }
      var pipe = rod(line, from, run.to, rr, rr, glass(COLOR.metal), true, Math.ceil((run.to[0] - from[0]) / 4));
      trim(pipe, function (q) { return Math.hypot(q.x - run.to[0], q.y) < inner - 0.5; });
    }

    // a transition the catalog does not have: a band round the joint at the appliance, no shape of its own
    var join = R.transition;
    if (join) {
      // round whatever starts there: a connecting pipe has the size of the outlet, every other part that of the flue
      var reach = (run ? join.from_mm : OD) / 2 + (join.direction[2] ? 26 : 10);
      var along = join.direction[2] ? 30 : 90;   // beside the appliance it has to clear the edge of the box to be seen
      var end = join.direction.map(function (k, n) { return join.at[n] + k * along; });
      rod(appliances, join.at, end, reach, reach, material(COLOR.transition, { transparent: true, opacity: 0.6, depthWrite: false }), true).name = 'transition';
    }

    // the free space in front of each cleaning door
    R.service_zones.forEach(function (sz) {
      var wire = box(zone, sz.x_mm[0], sz.x_mm[1], sz.y_mm[0], sz.y_mm[1], sz.z_mm[0], sz.z_mm[1], material(COLOR.door, { transparent: true, opacity: 0.14, depthWrite: false }));
      wire.add(new THREE.LineSegments(new THREE.EdgesGeometry(wire.geometry), new THREE.LineBasicMaterial({ color: COLOR.door })));
    });

    root.add(parts, building, zone);
    return { root: root, parts: parts, building: building, zone: zone };
  }

  /** A view inside the element `host`: it turns or moves the camera, never the parts; a click picks a part. */
  function mount(THREE, host, onPick) {
    var renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    var canvas = renderer.domElement;
    canvas.setAttribute('tabindex', '0');
    host.appendChild(canvas);
    var scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, 0.1, 300);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x666a75, 0.95));
    var sun = new THREE.DirectionalLight(0xffffff, 0.55);
    sun.position.set(-3, 6, -5);
    scene.add(sun);
    var parts = null, built = null, model = null, mode = 'turn', before = null;
    var state = { layers: {}, selection: null, alone: false };
    var target = new THREE.Vector3(), angle = 0.5, lift = 0.25, distance = 8;
    var cut = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);   // the section the person moves
    var lid = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0.6);   // keeps what is lower than 600 mm above the outlet
    var halved = false, plan = false;
    function planes() { renderer.clippingPlanes = [halved && cut, plan && lid].filter(Boolean); }

    // the orientation cube and the three axes, over the picture
    var element = function (parent, tag, name, ns) {
      var el = ns ? document.createElementNS(ns, tag) : document.createElement(tag);
      if (name) el.setAttribute('class', name);
      parent.appendChild(el);
      return el;
    };
    var SVG = 'http://www.w3.org/2000/svg';
    var sheetOfDims = element(host, 'svg', 'view3d-dims', SVG), groups = null, report = null;
    sheetOfDims.setAttribute('aria-hidden', 'true');
    var gizmo = element(host, 'div', 'view3d-gizmo'), cube = element(element(gizmo, 'div', 'view3d-cube-box'), 'div', 'view3d-cube');
    var faces = {};
    FACES.forEach(function (name) {
      var face = faces[name] = element(cube, 'button', 'view3d-face view3d-face-' + name);
      face.type = 'button';
      face.setAttribute('data-view', name);
      face.addEventListener('click', function () { view(name); });
    });
    var svg = element(gizmo, 'svg', 'view3d-axes', SVG);
    svg.setAttribute('viewBox', '-32 -32 64 64');
    svg.setAttribute('aria-hidden', 'true');
    var axes = Object.keys(AXES).map(function (k) {
      var line = element(svg, 'line', 'view3d-axis-' + k, SVG), text = element(svg, 'text', 'view3d-axis-' + k, SVG);
      text.textContent = k.toUpperCase();
      return { dir: AXES[k], line: line, text: text };
    });
    function drawGizmo() {
      cube.style.transform = 'translateZ(calc(var(--cube) / -2)) rotateX(' + -lift + 'rad) rotateY(' + -angle + 'rad)';
      var b = basis(angle, lift);
      axes.forEach(function (a) {
        var x = dot(a.dir, b.right), y = -dot(a.dir, b.up);
        a.line.setAttribute('x2', (x * 21).toFixed(1));
        a.line.setAttribute('y2', (y * 21).toFixed(1));
        a.text.setAttribute('x', (x * 27).toFixed(1));
        a.text.setAttribute('y', (y * 27).toFixed(1));
      });
    }

    // the dimensions of what is in the picture, over it and at a readable size whatever the zoom
    function drawDims(w, h) {
      while (sheetOfDims.firstChild) sheetOfDims.removeChild(sheetOfDims.firstChild);
      var result = { items: [], crowded: 0 };
      if (groups && built && model.dimensions) {
        var here = {};
        parts.children.forEach(function (g) { if (g.visible) here[g.userData.instance_id] = true; });
        var cutAway = function (mm) {
          var at = new THREE.Vector3(mm[0] / 1000, mm[2] / 1000, -mm[1] / 1000);
          return renderer.clippingPlanes.some(function (c) { return c.distanceToPoint(at) < -1e-6; });
        };
        var list = model.dimensions.filter(function (d) {
          if (!d.from || !groups[d.group]) return false;
          if (cutAway(d.from) && cutAway(d.to)) return false;   // nothing left of what it measures
          if (state.alone && (d.layers.length || !d.parts.length)) return false;
          return d.layers.every(function (l) { return state.layers[l] !== false; }) && (!d.parts.length || d.parts.some(function (id) { return here[id]; }));
        });
        camera.updateMatrixWorld();
        var right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        var pixel = function (v) { var s = v.clone().project(camera); return s.z > 1 ? null : { x: (s.x + 1) / 2 * w, y: (1 - s.y) / 2 * h }; };
        var project = function (mm) {
          var at = new THREE.Vector3(mm[0] / 1000, mm[2] / 1000, -mm[1] / 1000), a = pixel(at), b = pixel(at.clone().addScaledVector(right, 0.1));
          return a && b ? { x: a.x, y: a.y, perMm: Math.hypot(b.x - a.x, b.y - a.y) / 100 } : null;
        };
        var corner = host.getBoundingClientRect(), g = gizmo.getBoundingClientRect();
        result = layoutDimensions(list, project, { width: w, height: h }, model.outer_diameter_mm / 2, [{ x: g.left - corner.left, y: g.top - corner.top, w: g.width, h: g.height }]);
      }
      var put = function (parent, tag, attrs) {
        var el = element(parent, tag, '', SVG);
        Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
        return el;
      };
      var join = function (parent, name, a, b) { put(parent, 'line', { 'class': name, x1: a[0].toFixed(1), y1: a[1].toFixed(1), x2: b[0].toFixed(1), y2: b[1].toFixed(1) }); };
      result.items.forEach(function (it) {
        var g = put(sheetOfDims, 'g', { 'class': 'view3d-dim view3d-dim-' + it.status });
        it.ext.forEach(function (e) { join(g, 'view3d-dim-ext', e[0], e[1]); });
        join(g, 'view3d-dim-line', it.line[0], it.line[1]);
        it.line.forEach(function (end) { put(g, 'circle', { cx: end[0].toFixed(1), cy: end[1].toFixed(1), r: 2.5 }); });
        var r = it.label;
        put(g, 'rect', { x: r.x.toFixed(1), y: r.y.toFixed(1), width: r.w.toFixed(1), height: r.h, rx: 3 });
        put(g, 'text', { x: (r.x + r.w / 2).toFixed(1), y: (r.y + r.h / 2).toFixed(1) }).textContent = it.text;
      });
      if (report) report(result.crowded);
    }

    function draw() {
      var w = host.clientWidth, h = host.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      // angle 0 looks from the room side, which is -z in the space of three.js
      camera.position.set(target.x - Math.sin(angle) * Math.cos(lift) * distance, target.y + Math.sin(lift) * distance, target.z - Math.cos(angle) * Math.cos(lift) * distance);
      camera.lookAt(target);
      // seen from under the floor, the floor would hide everything
      if (built) built.building.getObjectByName('floor').visible = camera.position.y > model.room.floor_z_mm / 1000;
      drawGizmo();
      renderer.render(scene, camera);
      drawDims(w, h);
    }
    // stands the camera so that the whole chimney and the appliance are in the picture, looking the way it already looks
    function fit() {
      var appliance = built.building.getObjectByName('appliance');
      var objects = parts.children.filter(function (g) { return g.visible; });
      if (appliance.parent.visible) objects.push(appliance);
      frameObjects(objects.length ? objects : parts.children, 1.08, 0.6);
    }
    function frameObjects(objects, margin, closest) {
      built.root.updateMatrixWorld(true);
      var points = [], all = new THREE.Box3();
      objects.forEach(function (o) {
        var box = new THREE.Box3().setFromObject(o);
        all.union(box);
        [box.min.x, box.max.x].forEach(function (x) { [box.min.y, box.max.y].forEach(function (y) { [box.min.z, box.max.z].forEach(function (z) { points.push([x, y, z]); }); }); });
      });
      all.getCenter(target);
      distance = Math.max(closest, fitDistance(points, target.toArray(), basis(angle, lift), camera.fov, (host.clientWidth || 1) / (host.clientHeight || 1)) * margin);
    }
    // comes close to the selected parts, looking the way it already looks
    function focus() {
      var objects = built ? parts.children.filter(function (g) { return chosen(g.userData, state.selection); }) : [];
      if (!objects.length) return;
      plan = false;
      planes();
      frameObjects(objects, state.alone ? 1.25 : 1.9, 0.9);
      draw();
    }
    function refresh() {
      if (!built) return;
      applyVisibility(built, state);
      applyHighlight(built, state.selection, state.alone);
      draw();
    }
    function select(selection) {
      state.selection = selection;
      if (!selection && state.alone) isolate(false);
      else if (state.alone) { refresh(); focus(); }
      else refresh();
    }
    // the whole of what the camera shows: where it looks, from where, through what lens, and whether the plan lid is on
    var cameraState = function () { return { target: target.clone(), distance: distance, angle: angle, lift: lift, fov: camera.fov, plan: plan }; };
    var restoreCamera = function (s) {
      target.copy(s.target);
      distance = s.distance; angle = s.angle; lift = s.lift; camera.fov = s.fov; plan = s.plan;
      planes();
    };
    // nothing but the selected parts; when the rest returns, the camera is as it was before (the cut stays as the user has it)
    function isolate(on) {
      on = !!(on && state.selection);
      if (on === state.alone) return;
      state.alone = on;
      if (on) before = cameraState();
      refresh();
      if (on) focus();
      else if (before) { restoreCamera(before); before = null; draw(); }
    }
    function view(name) {
      var R = model.room, F = R.flue_axis_x_mm, top = 0, low = R.floor_z_mm;
      model.instances.forEach(function (i) { top = Math.max(top, i.to[2]); });
      var at = function (x, z) { target.set(x / 1000, z / 1000, 0); };
      var frame = function (size) { distance = size / 1000 / 2 / Math.tan(camera.fov * Math.PI / 360); };
      var aspect = (host.clientWidth || 1) / (host.clientHeight || 1);
      plan = name === 'above';
      planes();
      // the six sides are seen through a long lens, close to a drawing; the camera stands farther for it
      if (name !== 'fit') camera.fov = FACES.indexOf(name) >= 0 ? 14 : 35;
      if (name === 'fit') fit();
      // on a facade the flue is outdoors, on the far side of the wall: the views that look past it are mirrored
      else if (VIEWS[name]) { angle = name === 'iso' ? VIEWS[name][0] * R.wall.side : VIEWS[name][0]; lift = VIEWS[name][1]; fit(); }
      // a back outlet has its appliance beside the flue, a top one straight under it
      else if (name === 'foot') { if (F > 0) at(F - 250, -150); else at(0, 100); angle = 0.3 * R.wall.side; lift = 0.2; frame(Math.max(1500, 1700 / aspect)); }
      else if (name === 'above') { at(F > 0 ? F - 200 * R.wall.side : 0, 0); target.z = -0.15; angle = 0; lift = 1.54; frame(Math.max(1500, 1700 / aspect)); }
      else { at(F - 200 * R.wall.side, (top + low) / 2); target.z = 0; angle = 0.5 * R.wall.side; lift = 0.12; frame(Math.max((top - low) * 1.12, 2600 / aspect)); }
      draw();
    }
    function show(next, keepCamera) {
      if (parts) scene.remove(built.root);
      model = next;
      built = buildScene(THREE, model);
      parts = built.parts;
      built.root.rotation.x = -Math.PI / 2;
      built.root.scale.setScalar(0.001);
      scene.add(built.root);
      state.selection = null;
      state.alone = false;
      before = null;
      applyVisibility(built, state);
      if (keepCamera) draw(); else view('all');
    }
    function pick(ev) {
      var r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((ev.clientX - r.left) / r.width * 2 - 1, -(ev.clientY - r.top) / r.height * 2 + 1), camera);
      var partOf = function (o) { while (o && !o.userData.instance_id) o = o.parent; return o; };
      // the ray goes through hidden objects too, so those have to be passed over
      var hit = ray.intersectObject(parts, true).filter(function (h) { return partOf(h.object).visible && renderer.clippingPlanes.every(function (c) { return c.distanceToPoint(h.point) >= 0; }); })[0];
      onPick(hit ? partOf(hit.object).userData : null);
    }

    var pointers = {}, moved = 0, several = false;
    var spread = function () { var p = Object.keys(pointers).map(function (k) { return pointers[k]; }); return p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0; };
    var zoom = function (k) { distance = Math.min(120, Math.max(0.6, distance * k)); };
    var turn = function (a, l) { angle += a; lift = Math.min(1.54, Math.max(-1.54, lift + l)); };
    var pan = function (dx, dy) {
      var k = 2 * distance * Math.tan(camera.fov * Math.PI / 360) / (host.clientHeight || 1), b = basis(angle, lift);
      target.addScaledVector(new THREE.Vector3().fromArray(b.right), -dx * k).addScaledVector(new THREE.Vector3().fromArray(b.up), dy * k);
    };
    // one press of an arrow: the camera goes that way, round the chimney or across it
    var step = function (way, how) {
      var x = way === 'left' ? -1 : way === 'right' ? 1 : 0, y = way === 'up' ? 1 : way === 'down' ? -1 : 0;
      if (how === 'turn') turn(x * 0.2, y * 0.15);
      else { var far = (host.clientHeight || 1) * 0.1; pan(-x * far, y * far); }
      draw();
    };
    var other = function () { return mode === 'turn' ? 'move' : 'turn'; };
    canvas.addEventListener('pointerdown', function (ev) { canvas.setPointerCapture(ev.pointerId); pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY }; if (Object.keys(pointers).length === 1) { moved = 0; several = false; } else several = true; });
    canvas.addEventListener('pointermove', function (ev) {
      var p = pointers[ev.pointerId];
      if (!p) return;
      var dx = ev.clientX - p.x, dy = ev.clientY - p.y, before = spread();
      pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
      moved += Math.abs(dx) + Math.abs(dy);
      if (before) { zoom(before / (spread() || before)); pan(dx / 2, dy / 2); }
      else if ((ev.shiftKey || ev.buttons === 2 ? other() : mode) === 'move') pan(dx, dy);
      else turn(dx * 0.008, dy * 0.006);
      draw();
    });
    var release = function (ev) { var was = pointers[ev.pointerId]; delete pointers[ev.pointerId]; if (was && ev.type === 'pointerup' && moved < 6 && !several && !Object.keys(pointers).length) pick(ev); };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    canvas.addEventListener('wheel', function (ev) { ev.preventDefault(); zoom(Math.exp(ev.deltaY * 0.001)); draw(); }, { passive: false });
    canvas.addEventListener('keydown', function (ev) {
      var way = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[ev.key];
      var k = { '+': 0.87, '=': 0.87, '-': 1.15 }[ev.key];
      if (way) step(way, ev.shiftKey ? other() : mode);
      else if (k) { zoom(k); draw(); }
      else if (ev.key === '0') view(state.alone ? 'fit' : 'all');
      else return;
      ev.preventDefault();
    });
    window.addEventListener('resize', draw);
    if (window.ResizeObserver) new window.ResizeObserver(draw).observe(host);

    return {
      show: show, view: view, select: select, isolate: isolate, focus: focus,
      step: function (way) { step(way, mode); },
      zoom: function (k) { zoom(k); draw(); },
      // along one axis of the model, by a tenth of what is in the picture
      along: function (axis, sign) {
        target.addScaledVector(new THREE.Vector3().fromArray(AXES[axis]), sign * 0.2 * distance * Math.tan(camera.fov * Math.PI / 360));
        draw();
      },
      mode: function (name) { mode = name; canvas.style.cursor = name === 'move' ? 'move' : ''; },
      labels: function (names) { FACES.forEach(function (n) { faces[n].textContent = names[n]; faces[n].title = names[n]; }); },
      layer: function (name, on) { state.layers[name] = on; refresh(); },
      section: function (s) {
        halved = !!(s && s.on);
        if (halved) { var p = cutPlane(s.axis, s.at, model && model.room.wall.side); cut.normal.fromArray(p.normal); cut.constant = p.constant; }
        planes();
        draw();
      },
      // which groups of dimensions to draw ({ name: true }), or null for none; told how many found no room
      dimensions: function (names, crowded) { groups = names; report = crowded || null; draw(); }
    };
  }

  return { LAYERS: LAYERS, cutRange: cutRange, cutPlane: cutPlane, layoutDimensions: layoutDimensions, chosen: chosen, applyVisibility: applyVisibility, applyHighlight: applyHighlight, buildScene: buildScene, mount: mount, VIEWS: VIEWS, basis: basis, fitDistance: fitDistance };
});
