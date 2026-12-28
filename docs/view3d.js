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

  var COLOR = { casing: 0xb9c2d3, wool: 0xe3c875, inner: 0x6f7b93, dark: 0x3a4052, metal: 0x4a5062, frame: 0x8a93a8, door: 0x2d4b9a, stove: 0x2f3444, wall: 0xc9b9a6, slab: 0xb8bcc4, roof: 0xa8735f, floor: 0x9a9088 };

  function buildScene(THREE, model) {
    var R = model.room, F = R.flue_axis_x_mm, OD = model.outer_diameter_mm, wallX = R.wall.face_x_mm;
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
    // a group lying in the slope of the roof, round the flue axis at height z
    function sloped(group, z, deg) {
      var g = new THREE.Group();
      g.position.set(F, 0, z);
      g.rotation.y = deg * Math.PI / 180;
      group.add(g);
      return g;
    }

    var tee = model.instances.filter(function (i) { return i.part_type === 'TEE'; })[0];
    model.instances.forEach(function (i) {
      var p = model.profiles[i.geometry_profile].params;
      var v = function (k) { return p[k] ? p[k].value : undefined; };
      var g = new THREE.Group();
      g.userData = { instance_id: i.instance_id, bom_line: i.bom_line, sku: i.sku, part_type: i.part_type };
      parts.add(g);
      var z = i.from[2];
      var tube = function () {
        var inner = v('inner_flue_diameter_mm') / 2, wool = inner + v('inner_wall_mm') + v('insulation_mm') / 2;
        var level = i.from[0] !== i.to[0];
        [[OD / 2, COLOR.casing], [wool, COLOR.wool], [inner, COLOR.inner]].forEach(function (layer) {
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
      if (i.part_type === 'PIPE' || i.part_type === 'TEE') tube();
      else if (i.part_type === 'CLEAN') {
        tube();
        var zm = (i.from[2] + i.to[2]) / 2, radius = OD / 2 + 3, angle = 2 * Math.asin(Math.min(1, v('door_width_mm') / 2 / radius));
        // towards door_faces = +y: a piece of a cylinder a little wider than the casing
        var door = add(g, new THREE.CylinderGeometry(radius, radius, v('door_height_mm'), 24, 1, true, -angle / 2, angle), material(COLOR.door));
        door.rotation.x = Math.PI / 2;
        door.rotation.y = Math.PI;
        door.position.set(i.from[0], 0, zm);
        rod(g, [i.from[0], 0, z - v('drain_length_mm')], [i.from[0], 0, z], v('drain_diameter_mm') / 2, v('drain_diameter_mm') / 2, material(COLOR.inner));
      } else if (i.part_type === 'BASE') {
        var side = v('plate_side_mm') / 2, t = v('plate_thickness_mm'), arm = v('arm_section_mm');
        sheet(g, F - side, F + side, side, F, v('drain_hole_diameter_mm') / 2, v('drain_hole_diameter_mm') / 2, z - t, t, material(COLOR.metal));
        box(g, F + side, wallX, -arm / 2, arm / 2, z - arm, z, material(COLOR.metal));
      } else if (i.part_type === 'BRACKET') {
        var h = v('band_height_mm'), outer = OD / 2 + v('band_thickness_mm'), ring = new THREE.Shape();
        ring.absarc(0, 0, outer, 0, Math.PI * 2, false);
        var hole = new THREE.Path();
        hole.absarc(0, 0, OD / 2, 0, Math.PI * 2, true);
        ring.holes.push(hole);
        add(g, new THREE.ExtrudeGeometry(ring, { depth: h, bevelEnabled: false, curveSegments: 32 }), material(COLOR.metal)).position.set(F, 0, z - h / 2);
        if (i.fixed_to === 'wall') {
          var a = v('arm_section_mm') / 2, tp = v('wall_plate_thickness_mm'), w = v('wall_plate_width_mm') / 2, ph = v('wall_plate_height_mm') / 2;
          box(g, F + outer, wallX - tp, -a, a, z - a, z + a, material(COLOR.metal));
          box(g, wallX - tp, wallX, -w, w, z - ph, z + ph, material(COLOR.metal));
        }
      } else if (i.part_type === 'BRACE') {
        var band = v('band_height_mm'), r = OD / 2 + v('band_thickness_mm');
        rod(g, [F, 0, z - band / 2], [F, 0, z + band / 2], r, r, material(COLOR.metal), true);
        i.feet.forEach(function (foot) {
          var far = Math.hypot(foot[0] - F, foot[1]);
          rod(g, [F + (foot[0] - F) / far * r, foot[1] / far * r, z], foot, v('strut_diameter_mm') / 2, v('strut_diameter_mm') / 2, material(COLOR.metal));
        });
      } else if (i.part_type === 'PLATE') {
        var half = v('side_mm') / 2;
        sheet(g, F - half, i.cut_at_x_mm !== undefined ? i.cut_at_x_mm : F + half, half, F, OD / 2 + 0.5, OD / 2 + 0.5, z, v('thickness_mm'), material(COLOR.metal));
      } else if (i.part_type === 'JOIST') {
        var inn = v('inner_side_mm') / 2, bar = v('bar_section_mm'), out = inn + bar;
        if (i.tilt_deg !== undefined) {
          var k = 1 / Math.cos(i.tilt_deg * Math.PI / 180);
          frame(sloped(g, z, i.tilt_deg), [-out * k, out * k, -out, out], [-inn * k, inn * k, -inn, inn], -bar / 2, bar / 2, material(COLOR.frame));
        } else {
          var limit = i.cut_at_x_mm !== undefined ? i.cut_at_x_mm : Infinity;
          frame(g, [F - out, Math.min(F + out, limit), -out, out], [F - inn, Math.min(F + inn, limit), -inn, inn], z - bar / 2, z + bar / 2, material(COLOR.frame));
        }
      } else if (i.part_type === 'FLASH') {
        var c = Math.cos(i.tilt_deg * Math.PI / 180), s = v('sheet_side_mm') / 2;
        sheet(sloped(g, z, i.tilt_deg), -s, s, s, 0, OD / 2 / c, OD / 2, 0, 2, material(COLOR.frame));   // 2 mm is only how thick it is drawn
        var bottom = v('cone_bottom_diameter_mm') / 2;
        var drop = bottom * Math.tan(i.tilt_deg * Math.PI / 180);   // the foot of the cone reaches down to the low side of the sheet
        rod(g, [F, 0, z - drop], [F, 0, z + v('cone_height_mm')], bottom + drop / 4, v('cone_top_diameter_mm') / 2, material(COLOR.frame), true);
      } else if (i.part_type === 'COLLAR') {
        rod(g, [F, 0, z], [F, 0, z + v('height_mm')], v('diameter_mm') / 2, OD / 2 + 1, material(COLOR.dark), true);
      } else if (i.part_type === 'CAP') {
        rod(g, i.from, i.to, v('diameter_mm') / 2, v('diameter_mm') * 0.3, material(COLOR.dark));
      } else {
        g.userData.not_drawn = true;
      }
    });

    // the room and the building, cut off where environment.json says the view ends
    var shown = R.display, glass = function (color) { return material(color, { transparent: true, opacity: 0.32, depthWrite: false }); };
    var roof = R.roof, floorZ = R.floor_z_mm;
    var underside = function (x) { return roof.mid_z_at_axis_mm + roof.dz_per_dx * (x - F) - roof.vertical_thickness_mm / 2; };
    var T = R.wall.thickness_mm, y0 = shown.wall.y_mm[0], y1 = shown.wall.y_mm[1];
    var profile = new THREE.Shape([new THREE.Vector2(wallX, floorZ), new THREE.Vector2(wallX + T, floorZ), new THREE.Vector2(wallX + T, underside(wallX + T)), new THREE.Vector2(wallX, underside(wallX))]);
    var wall = add(building, new THREE.ExtrudeGeometry(profile, { depth: y1 - y0, bevelEnabled: false }), glass(COLOR.wall));
    wall.rotation.x = Math.PI / 2;
    wall.position.y = y1;
    wall.name = 'wall';
    box(building, shown.floor.x_mm[0], shown.floor.x_mm[1], shown.floor.y_mm[0], shown.floor.y_mm[1], floorZ - shown.floor.thickness_mm, floorZ, material(COLOR.floor));
    R.slabs.forEach(function (sl) {
      var h = sl.opening_side_mm / 2;
      frame(building, [shown.slab.x_mm[0], shown.slab.x_mm[1], shown.slab.y_mm[0], shown.slab.y_mm[1]], [sl.opening_x_mm[0], sl.opening_x_mm[1], -h, h],
        sl.mid_z_mm - sl.thickness_mm / 2, sl.mid_z_mm + sl.thickness_mm / 2, glass(COLOR.slab));
    });
    var cos = Math.cos(roof.pitch_deg * Math.PI / 180), o = roof.opening_side_mm / 2, rt = roof.vertical_thickness_mm * cos / 2;
    frame(sloped(building, roof.mid_z_at_axis_mm, roof.pitch_deg), [(shown.roof.x_mm[0] - F) / cos, (shown.roof.x_mm[1] - F) / cos, shown.roof.y_mm[0], shown.roof.y_mm[1]],
      [-o / cos, o / cos, -o, o], -rt, rt, glass(COLOR.roof));
    var ap = R.appliance;
    box(building, ap.x_mm[0], ap.x_mm[1], ap.y_mm[0], ap.y_mm[1], ap.z_mm[0] + 2, ap.z_mm[1], material(COLOR.stove));   // just off the floor, or the two faces flicker

    // the free space in front of the cleaning door
    var sz = R.service_zone;
    var wire = box(zone, sz.x_mm[0], sz.x_mm[1], sz.y_mm[0], sz.y_mm[1], sz.z_mm[0], sz.z_mm[1], material(COLOR.door, { transparent: true, opacity: 0.14, depthWrite: false }));
    wire.add(new THREE.LineSegments(new THREE.EdgesGeometry(wire.geometry), new THREE.LineBasicMaterial({ color: COLOR.door })));

    root.add(parts, building, zone);
    return { root: root, parts: parts, building: building, zone: zone };
  }

  /** A view inside the element `host`: drag turns it, the wheel or two fingers zoom, a click picks a part. */
  function mount(THREE, host, onPick) {
    var renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    var canvas = renderer.domElement;
    canvas.setAttribute('tabindex', '0');
    host.appendChild(canvas);
    var scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, 0.05, 100);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x666a75, 0.95));
    var sun = new THREE.DirectionalLight(0xffffff, 0.55);
    sun.position.set(-3, 6, -5);
    scene.add(sun);
    var parts = null, built = null, model = null, picked = null;
    var target = new THREE.Vector3(), angle = 0.5, lift = 0.25, distance = 8;
    var cut = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);   // keeps the half behind the flue axis
    var lid = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0.6);   // keeps what is lower than 600 mm above the outlet
    var halved = false, plan = false;
    function planes() { renderer.clippingPlanes = [halved && cut, plan && lid].filter(Boolean); }

    function draw() {
      var w = host.clientWidth, h = host.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      // angle 0 looks from the room side, which is -z in the space of three.js
      camera.position.set(target.x - Math.sin(angle) * Math.cos(lift) * distance, target.y + Math.sin(lift) * distance, target.z - Math.cos(angle) * Math.cos(lift) * distance);
      camera.lookAt(target);
      renderer.render(scene, camera);
    }
    function view(name) {
      var R = model.room, F = R.flue_axis_x_mm, top = 0, low = R.floor_z_mm;
      model.instances.forEach(function (i) { top = Math.max(top, i.to[2]); });
      var at = function (x, z) { target.set(x / 1000, z / 1000, 0); };
      var fit = function (size) { distance = size / 1000 / 2 / Math.tan(camera.fov * Math.PI / 360); };
      var aspect = (host.clientWidth || 1) / (host.clientHeight || 1);
      plan = name === 'above';
      planes();
      if (name === 'foot') { at(F - 250, -150); angle = 0.3; lift = 0.2; fit(Math.max(1500, 1700 / aspect)); }
      else if (name === 'above') { at(F - 200, 0); target.z = -0.15; angle = 0; lift = 1.54; fit(Math.max(1500, 1700 / aspect)); }
      else { at(F - 200, (top + low) / 2); target.z = 0; angle = 0.5; lift = 0.12; fit(Math.max((top - low) * 1.12, 2600 / aspect)); }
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
      picked = null;
      if (keepCamera) draw(); else view('all');
    }
    function highlight(group) {
      [[picked, 0], [group, 0x7a5200]].forEach(function (pair) {
        if (pair[0]) pair[0].traverse(function (m) { if (m.isMesh) m.material.emissive.setHex(pair[1]); });
      });
      picked = group;
    }
    function pick(ev) {
      var r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((ev.clientX - r.left) / r.width * 2 - 1, -(ev.clientY - r.top) / r.height * 2 + 1), camera);
      var hit = ray.intersectObject(parts, true).filter(function (h) { return renderer.clippingPlanes.every(function (c) { return c.distanceToPoint(h.point) >= 0; }); })[0];
      var group = hit ? hit.object : null;
      while (group && !group.userData.instance_id) group = group.parent;
      highlight(group);
      draw();
      onPick(group ? group.userData : null);
    }

    var pointers = {}, moved = 0;
    var spread = function () { var p = Object.keys(pointers).map(function (k) { return pointers[k]; }); return p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0; };
    var zoom = function (k) { distance = Math.min(40, Math.max(0.6, distance * k)); };
    var pan = function (dx, dy) {
      var k = 2 * distance * Math.tan(camera.fov * Math.PI / 360) / (host.clientHeight || 1);
      target.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0), -dx * k).addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1), dy * k);
    };
    canvas.addEventListener('pointerdown', function (ev) { canvas.setPointerCapture(ev.pointerId); pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY }; if (Object.keys(pointers).length === 1) moved = 0; });
    canvas.addEventListener('pointermove', function (ev) {
      var p = pointers[ev.pointerId];
      if (!p) return;
      var dx = ev.clientX - p.x, dy = ev.clientY - p.y, before = spread();
      pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
      moved += Math.abs(dx) + Math.abs(dy);
      if (before) { zoom(before / (spread() || before)); pan(dx / 2, dy / 2); }
      else if (ev.shiftKey || ev.buttons === 2) pan(dx, dy);
      else { angle += dx * 0.008; lift = Math.min(1.54, Math.max(-0.3, lift + dy * 0.006)); }
      draw();
    });
    var release = function (ev) { var was = pointers[ev.pointerId]; delete pointers[ev.pointerId]; if (was && ev.type === 'pointerup' && moved < 6 && !Object.keys(pointers).length) pick(ev); };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    canvas.addEventListener('wheel', function (ev) { ev.preventDefault(); zoom(Math.exp(ev.deltaY * 0.001)); draw(); }, { passive: false });
    canvas.addEventListener('keydown', function (ev) {
      var step = { ArrowLeft: [-0.12, 0, 1], ArrowRight: [0.12, 0, 1], ArrowUp: [0, 0.1, 1], ArrowDown: [0, -0.1, 1], '+': [0, 0, 0.87], '=': [0, 0, 0.87], '-': [0, 0, 1.15] }[ev.key];
      if (!step) return;
      ev.preventDefault();
      angle += step[0]; lift = Math.min(1.54, Math.max(-0.3, lift + step[1])); zoom(step[2]); draw();
    });
    window.addEventListener('resize', draw);

    return {
      show: show, view: view,
      set: function (name, on) {
        if (name === 'building') built.building.visible = on;
        if (name === 'zone') built.zone.visible = on;
        if (name === 'section') { halved = on; planes(); }
        draw();
      }
    };
  }

  return { buildScene: buildScene, mount: mount };
});
