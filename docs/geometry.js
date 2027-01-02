// Turns a kit of the engine into the objects a 3D view would draw: one instance for each part, its profile and the room around it.
// It works out nothing about the flue: levels and lengths come from kit.layout, and only what hangs on the thickness of a slab or
// roof (where a plate or a collar sits) is placed here. Covered: a chimney inside a house or on its facade, straight or with offsets,
// a single-wall pipe let down an old masonry chimney, with the brickwork round it (see environment.json), and a block chimney
// on its own foundation, with the cladding its system asks for.

(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlueGeometry = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

// how far the drawn curve of an elbow passes inside the sharp corner of the two pipes it joins, with a little to spare
const CURVE_INSIDE_CORNER_MM = 30;
// half the thickness of a floor or a roof as it is drawn: joint_clear_mm of the rules
const HALF_SLAB_MM = 100;

/** Figures of the tube itself, shared by the parts that the flue gas passes through. */
function tubeOf(geometry, system, diameter) {
  const sys = geometry.systems[system.id];
  if (!sys) throw new Error('no geometry for the system ' + system.id);
  const bore = { value: diameter, status: 'derived', note: 'the diameter in the catalog, read as the inner diameter of the flue' };
  const around = { ...sys.outer_diameter_mm, value: diameter + system.outer_extra_mm };
  // one skin, or two with wool between them
  if (sys.single_wall) return { inner_flue_diameter_mm: bore, wall_mm: { ...sys.wall_mm, value: system.outer_extra_mm / 2 }, outer_diameter_mm: around };
  const inner = sys.inner_wall_mm.value, casing = sys.casing_wall_mm.value;
  return {
    inner_flue_diameter_mm: bore,
    inner_wall_mm: sys.inner_wall_mm,
    insulation_mm: { ...sys.insulation_mm, value: system.outer_extra_mm / 2 - inner - casing },
    casing_wall_mm: sys.casing_wall_mm,
    outer_diameter_mm: around
  };
}

/** What makes two parts of one type and diameter different in shape. */
function variantOf(item) {
  if (item.range_min !== undefined) return ':' + item.range_min + '-' + item.range_max;
  return item.part_type === 'PIPE' ? ':' + item.length_mm : '';
}

/** The profile of one catalog item with its figures filled in. */
function profileOf({ geometry, rules, system, item, gap }) {
  // a system may bring its own shape for a part type: a square block is not a steel tube
  const base = (geometry.systems[system.id].profiles || {})[item.part_type] || geometry.profiles[item.part_type];
  const outer = item.diameter_mm + system.outer_extra_mm;
  // the side of what is seen from outside: the casing, or the cladding round a block
  const dressed = outer + 2 * (system.cladding_mm || 0);
  const params = ['PIPE', 'TEE', 'CLEAN', 'START', 'DRAIN', 'INSPECT', 'ELBOW45'].includes(item.part_type) ? tubeOf(geometry, system, item.diameter_mm) : {};
  // the plate under the flue, and the figures that would not fit every diameter as one number
  const plate = outer + 40;
  const figures = {
    door_width_mm: Math.min(130, outer - 40),
    plate_side_mm: plate,
    sheet_side_mm: dressed + 400,
    through_side_mm: dressed,
    cap_side_mm: dressed + 100,
    footprint_side_mm: outer,
    length_mm: item.length_mm,
    height_mm: item.part_type === 'CAP' ? item.length_mm : undefined,
    joint_overlap_mm: system.joint_overlap_mm,
    branch_axis_above_bottom_mm: item.length_mm * (1 - rules.params.branch_axis_from_top_share),
    diameter_mm: outer + (item.part_type === 'CAP' ? 100 : 80),
    cone_bottom_diameter_mm: outer + 120,
    cone_top_diameter_mm: outer + 16,
    side_mm: outer + 2 * system.clearance_mm + 2 * rules.params.opening_rim_mm,
    bar_section_mm: rules.params.opening_rim_mm,
    inner_side_mm: outer + 2 * system.clearance_mm,
    arm_length_mm: item.part_type === 'BASE' ? outer / 2 + gap - plate / 2 : gap,
    gap_range_mm: [item.range_min, item.range_max],
    pitch_range_deg: [item.range_min, item.range_max],
    along_mm: rules.params.elbow45_along_mm,
    across_mm: rules.params.elbow45_across_mm
  };
  Object.keys(base.params).forEach((k) => {
    params[k] = { ...base.params[k] };
    if (params[k].value === undefined) params[k].value = figures[k];
  });
  return { id: system.id + ':' + item.part_type + ':' + item.diameter_mm + variantOf(item), part_type: item.part_type, layer: base.layer, support: !!base.support,
    shape: geometry.systems[system.id].single_wall ? base.shape.replace('double wall', 'single wall') : base.shape, params };
}

/**
 * The old chimney round a pipe let down it. It has no parts of the list in it, so it is given as a line that a
 * cross-section is carried along: the axis of the pipe, cornered where the pipe turns. Each ring has its point on that
 * line and `across`, the way from it to the inner face on the +x side for each mm of half the channel: a mitre at a corner,
 * so that the channel keeps its width through a slant.
 */
function ringsAlong(points) {
  const normals = points.slice(1).map((p, k) => {
    const dx = p[0] - points[k][0], dz = p[1] - points[k][1], n = Math.hypot(dx, dz);
    return [dz / n, -dx / n];
  });
  return points.map((p, k) => {
    // the two ends are upright, so that the foot and the crown are level
    if (k === 0 || k === points.length - 1) return { at: p, across: [1, 0] };
    const a = normals[k - 1], b = normals[k];
    const m = [a[0] + b[0], a[1] + b[1]], n = Math.hypot(m[0], m[1]);
    const u = [m[0] / n, m[1] / n], k2 = u[0] * b[0] + u[1] * b[1];
    return { at: p, across: [u[0] / k2, u[1] / k2] };
  });
}

/** Where the two faces of the brickwork, `half` from the axis, stand along x at height z. */
function facesAt(rings, half, z) {
  return [-1, 1].map((s) => {
    const line = rings.map((r) => [r.at[0] + s * half * r.across[0], r.at[1] + s * half * r.across[1]]);
    let i = 1;
    while (i < line.length - 1 && z > line[i][1]) i++;
    const a = line[i - 1], b = line[i];
    const t = Math.max(0, Math.min(1, (z - a[1]) / (b[1] - a[1])));
    return a[0] + (b[0] - a[0]) * t;
  });
}

/**
 * The dimensions of a placed model, taken from where the parts stand, so that a new part brings its own. Each says where
 * its figure comes from: input (the person gave it), derived (worked out from other figures), assumed (a choice of this
 * demo) or unknown (no value). No figure here is a manufacturer's. `from` and `to` are points of the model, `parts` the
 * instances it measures and `layers` what of the building it leans on; one without points is only listed.
 */
function dimensionsOf({ instances, profiles, room, input, kit, system, outer, diameter }) {
  const out = [], F = room.flue_axis_x_mm, wallX = room.wall.face_x_mm, round = (n) => Math.round(n);
  const side = room.wall.side, facade = side < 0;   // side: the way from the flue to the wall along x
  const add = (group, kind, status, value, from, to, parts, layers, more) => out.push(Object.assign(
    { id: kind + '#' + (out.filter((d) => d.kind === kind).length + 1), group, kind, status, value_mm: value === null ? null : round(value), parts: parts || [], layers: layers || [] },
    from ? { from, to } : {}, more || {}));
  const length = (i) => Math.hypot(i.to[0] - i.from[0], i.to[1] - i.from[1], i.to[2] - i.from[2]);
  const along = instances.filter((i) => i.layer === 'flue' && length(i) > 0);
  const top = Math.max(...along.map((i) => i.to[2]));
  // the vertical chains stand on one line. On a facade an offset takes the flue out towards the side they are drawn on, so the line goes out with it
  const C = facade ? Math.max(F, ...along.map((i) => i.to[0])) : F;
  const ids = (list) => list.map((i) => i.instance_id);

  // the only floor of a facade model is indoors, under the appliance
  const floorAtX = facade ? 0 : F;
  add('height', 'floor_to_outlet', 'assumed', -room.floor_z_mm, [floorAtX, 0, room.floor_z_mm], [floorAtX, 0, 0], [], ['floors']);
  add('height', 'outlet_to_top', 'derived', top, [C, 0, 0], [C, 0, top], ids(along.filter((i) => i.to[2] === top)));
  if (Math.round(top) !== input.height_mm) add('height', 'height_asked', 'input', input.height_mm);

  const supports = instances.filter((i) => profiles[i.geometry_profile].support);
  const levels = [...new Set(supports.map((i) => i.from[2]))].sort((a, b) => a - b);
  const at = (z) => supports.filter((i) => i.from[2] === z);
  levels.slice(1).forEach((z, n) => add('supports', 'between_supports', 'derived', z - levels[n], [C, 0, levels[n]], [C, 0, z], ids(at(levels[n]).concat(at(z)))));
  const last = levels[levels.length - 1];
  if (levels.length && top > last) add('supports', 'above_last_support', 'derived', top - last, [C, 0, last], [C, 0, top], ids(at(last)));

  // an elbow has no length of its own to measure: it is told by what it takes along and across
  along.filter((i) => !i.corner).forEach((i) => add('sections', 'section_length', 'derived', length(i), i.from, i.to, [i.instance_id], [], { part_type: i.part_type, bom_line: i.bom_line }));

  // how far the first offset takes the flue, from one upright part of it to the other
  const out1 = along.filter((i) => i.corner && i.offset === 1);
  if (out1.length) {
    const bends = along.filter((i) => i.offset === 1), z = bends[bends.length - 1].to[2], x = bends[bends.length - 1].to[0];
    add('sections', 'offset_shift', 'derived', Math.abs(x - F), [F, 0, z], [x, 0, z], ids(bends));
  }

  const pipes = along.filter((i) => i.part_type === 'PIPE' && i.from[0] === i.to[0]);
  const across = (i, share, d, kind) => {
    const z = i.from[2] + (i.to[2] - i.from[2]) * share;
    add('walls', kind, 'derived', d, [i.from[0] - d / 2, 0, z], [i.from[0] + d / 2, 0, z], [i.instance_id]);
  };
  if (pipes.length) {
    across(pipes[0], 0.6, outer, room.cladding ? 'block_side' : profiles[pipes[0].geometry_profile].params.wall_mm ? 'pipe_diameter' : 'casing_diameter');
    across(pipes[pipes.length > 1 ? 1 : 0], 0.3, diameter, 'flue_diameter');
  }
  const old = room.masonry;
  if (old && pipes.length) {
    // the channel as the person gave it, and the brickwork round it, which is not known
    const p = pipes[0], z = (share) => p.from[2] + (p.to[2] - p.from[2]) * share, x = p.from[0], [w, d] = old.inner_mm;
    if (old.shape === 'round') add('walls', 'channel_diameter', 'input', w, [x - w / 2, 0, z(0.85)], [x + w / 2, 0, z(0.85)], [], ['wall']);
    else {
      add('walls', 'channel_width', 'input', w, [x - w / 2, 0, z(0.85)], [x + w / 2, 0, z(0.85)], [], ['wall']);
      add('walls', 'channel_depth', 'input', d, [x, -d / 2, z(0.6)], [x, d / 2, z(0.6)], [], ['wall']);
    }
    add('walls', 'brickwork', 'assumed', old.wall_mm, [x + w / 2, 0, z(0.15)], [x + w / 2 + old.wall_mm, 0, z(0.15)], [], ['wall']);
  }
  const clad = room.cladding ? room.cladding.wall_mm : 0;
  if (room.cladding && pipes.length) {
    const p = pipes[0], z = p.from[2] + (p.to[2] - p.from[2]) * 0.15;
    add('walls', 'cladding', 'assumed', clad, [p.from[0] + outer / 2, 0, z], [p.from[0] + outer / 2 + clad, 0, z], [], ['wall']);
  }
  const onWall = instances.filter((i) => i.part_type === 'BRACKET' && i.fixed_to === 'wall' && i.from[0] === F);
  // inside an old chimney there is no gap to a wall: the pipe stands in the channel
  const gapAt = old || room.cladding ? null : onWall[0] || supports.find((i) => i.from[0] === F);
  if (gapAt) {
    const z = gapAt.from[2];
    add('walls', 'wall_gap', input.gap_assumed ? 'assumed' : 'input', side * (wallX - F) - outer / 2, [F + side * outer / 2, 0, z], [wallX, 0, z], [gapAt.instance_id], ['wall']);
    const second = onWall[1] || gapAt;
    add('walls', 'axis_to_wall', 'derived', side * (wallX - F), [F, 0, second.from[2]], [wallX, 0, second.from[2]], [second.instance_id], ['wall']);
  }
  // a top outlet stands under the flue: there is no run to measure
  if (F > 0) add('walls', 'outlet_to_axis', 'derived', F, [0, 0, 0], [F, 0, 0], [], ['appliance']);
  // the floors stand as the old chimney was built: no clearance is modelled there
  room.slabs.slice(0, old ? 0 : 1).forEach((s) => add('walls', 'clearance', 'assumed', system.clearance_mm,
    [s.axis_x_mm - outer / 2 - clad - system.clearance_mm, 0, s.mid_z_mm], [s.axis_x_mm - outer / 2 - clad, 0, s.mid_z_mm], [], ['floors']));
  const hole = room.wall.opening;
  if (hole) {
    const x = room.wall.face_x_mm + side * room.wall.thickness_mm / 2;
    add('walls', 'wall_thickness', 'assumed', room.wall.thickness_mm, [wallX + side * room.wall.thickness_mm, 0, hole.z_mm[1]], [wallX, 0, hole.z_mm[1]], [], ['wall']);
    add('walls', 'wall_clearance', 'assumed', system.clearance_mm, [x, 0, hole.z_mm[1] - system.clearance_mm], [x, 0, hole.z_mm[1]], [], ['wall']);
  }
  const zone = room.service_zones[0];
  if (zone) {
    const z = zone.z_mm[0], y = zone.y_mm, x = zone.x_mm;
    // the free space runs the way the door looks: out from the wall on a facade, towards the room inside
    const from = facade ? [x[0], 0, z] : [F, y[0], z], to = facade ? [x[1], 0, z] : [F, y[1], z];
    add('walls', 'service_depth', room.parameters.service_zone_depth_mm.status, facade ? x[1] - x[0] : y[1] - y[0], from, to, zone.parts, ['zone']);
  }

  // what is not known is said so, once for each kind of part that has such a figure
  const listed = new Set();
  instances.forEach((i) => Object.entries(profiles[i.geometry_profile].params).forEach(([name, p]) => {
    if (p.status !== 'unknown' || !name.endsWith('_mm') || listed.has(i.part_type + name)) return;
    listed.add(i.part_type + name);
    add('walls', name.slice(0, -3), 'unknown', null, null, null, [i.instance_id], [], { part_type: i.part_type, bom_line: i.bom_line });
  }));
  return out;
}

// the systems a 3D view is offered for, each in every job it does
const COVERED = ['twin-316', 'pp-condens', 'liner-316', 'liner-316-p1', 'ceramic'];

/**
 * Why there is no 3D view of a kit, or null where there is one: 'run' where the run from a back outlet is so short that
 * the appliance would stand in the brickwork of the old chimney, 'rise' where the connecting pipe of a block chimney would
 * go up through a floor or the roof, 'other' for everything else. The page and build() ask here.
 */
function refusal(candidate, input, environment) {
  const { kit, system, diameter } = candidate;
  // An outlet narrower than the flue needs a transition the catalog does not list: its place is marked and it is not drawn.
  // A piece the catalog does not have has no profile to draw. The connecting pipe is drawn as what it is: the level one of a
  // liner, and the whole of the one that joins the side inlet of a block chimney
  const connecting = (p) => p.part_type === 'SITE' && (system.element === 'liner' ? p.horizontal : !!system.start_has_hatch && !system.side_tee);
  const drawable = !!kit.ok && kit.layout.inline.every((p) => !!p.sku || connecting(p));
  if (!COVERED.includes(system.id) || input.outlet_mm > diameter || !drawable
    || !(input.location === 'inside' || input.location === 'outside') || !(input.connection === 'back' || input.connection === 'top')) return 'other';
  if (input.task === 'retrofit_liner' && input.connection === 'back') {
    const foot = kit.layout.inline.find((p) => p.part_type === 'TEE');
    if (foot.from_x_mm < input.shaft_mm / 2 + environment.masonry_wall_mm.value) return 'run';
  }
  if (system.cladding_mm) {
    const top = kit.layout.inline.find((p) => p.part_type === 'START').inlet_mm + input.outlet_mm / 2;
    if (kit.layout.crossings.some((c) => c.at_mm - HALF_SLAB_MM < top)) return 'rise';
  }
  return null;
}

/** Where a 3D view is offered, in every diameter of the system. */
function covers(candidate, input, environment) {
  return refusal(candidate, input, environment) === null;
}

/** Instances, profiles and surroundings of one kit, inside a house or on its facade, on a back or a top outlet. */
function build({ candidate, input, rules, catalog, geometry, environment }) {
  const { kit, system } = candidate;
  if (!covers(candidate, input, environment)) throw new Error('only a twin-316, PP, liner or ceramic kit on an outlet no wider than the flue is covered, and inside an old chimney the appliance has to stand outside the brickwork');
  const bySku = new Map((catalog.items || catalog).map((i) => [i.sku, i]));
  const gap = input.gap_mm, pitch = input.pitch_deg;
  const profiles = {}, skuProfile = {};
  kit.lines.forEach((l) => {
    const p = profileOf({ geometry, rules, system, item: bySku.get(l.sku), gap });
    profiles[p.id] = p;
    skuProfile[l.sku] = p.id;
  });
  // what the catalog does not have is not a part: the connecting pipe of a liner is given with the room
  const plan = kit.layout.inline.filter((p) => !!p.sku).concat(kit.layout.fixed);
  // the flue stands on the adapter straight above a top outlet, or on a tee: beside a back outlet, and on a facade whatever the outlet
  const fromTop = input.connection === 'top';
  const facade = !!kit.layout.wall;
  const foot = kit.layout.inline.find((p) => p.part_type === 'TEE' || p.part_type === 'START');
  const flueX = foot.from_x_mm;
  const outer = bySku.get(foot.sku).diameter_mm + system.outer_extra_mm;
  // A block chimney stands in masonry cladding, and its clearance is counted from the outside of that
  const block = !!geometry.systems[system.id].block;
  const clad = block ? system.cladding_mm : 0;
  const opening = outer + 2 * (clad + system.clearance_mm);
  // on a top outlet the plate is in the way of the gas: its hole is the bore of the flue, not the pass of a drain
  if (foot.part_type === 'START' && !block) kit.lines.filter((l) => l.part_type === 'BASE').forEach((l) => {
    const params = profiles[skuProfile[l.sku]].params;
    delete params.drain_hole_diameter_mm;
    params.bore_hole_diameter_mm = { value: candidate.diameter, status: 'derived', note: 'the bore of the flue, which comes up through the plate' };
  });
  // an open fireplace has no collar: the flue starts above its smoke hood, higher than the outlet of a stove
  const hood = (rules.appliances.find((a) => a.id === input.appliance) || {}).outlet_kind === 'hood';

  const slab = 2 * rules.params.joint_clear_mm;
  const roofSlope = Math.tan(pitch * Math.PI / 180);
  const atRoof = (z) => kit.layout.crossings.some((c) => c.kind === 'roof' && c.at_mm === z);
  // a part fixed to a floor or a roof is given the level it sits at, not only the level of the passage
  const seat = (p) => {
    const id = skuProfile[p.sku], fig = (k) => profiles[id].params[k].value;
    if (p.part_type === 'PLATE' && !facade) return p.at_mm - slab / 2 - fig('thickness_mm');
    if (p.part_type === 'FLASH') return p.at_mm + slab / 2;
    if (p.part_type === 'COLLAR' && atRoof(p.at_mm)) {
      const flash = kit.layout.fixed.find((f) => f.part_type === 'FLASH');
      return p.at_mm + slab / 2 + profiles[skuProfile[flash.sku]].params.cone_height_mm.value;
    }
    return p.at_mm;
  };

  const floorZ = -(hood ? environment.hood_connection_above_floor_mm.value : rules.params.min_outlet_axis_above_floor_mm);
  // side: the way from the flue to the wall along x. Inside, the wall is behind the flue; on a facade, between the appliance and the flue
  const side = facade ? -1 : 1;
  // a pipe let down an old chimney: the channel the person measured, centred on the pipe, and brickwork round it
  const old = input.task === 'retrofit_liner';
  const round = old && input.shaft_shape === 'round';
  const channel = old ? [input.shaft_mm, round ? input.shaft_mm : input.shaft_depth_mm] : null;
  const brick = old ? environment.masonry_wall_mm.value : 0;
  // the face the flue is fixed to; a block chimney is fixed to none and stands by itself, so this is the face of its cladding
  const wallX = facade ? kit.layout.wall.to_x_mm : old ? flueX + channel[0] / 2 : flueX + outer / 2 + (block ? clad : gap);
  const thickness = facade ? kit.layout.wall.to_x_mm - kit.layout.wall.from_x_mm : old ? brick : block ? 0 : environment.wall_thickness_mm.value;
  // an offset takes the flue away from the wall behind it (`_off_mm`): where its axis stands depends on the height
  const away = (x, off) => x - side * (off || 0);
  const upright = kit.layout.inline.filter((p) => !p.horizontal);
  const axisAt = (z) => {
    const p = upright.find((q) => z >= q.from_mm && z <= q.to_mm) || upright[upright.length - 1];
    return away(flueX, p.from_off_mm ? p.from_off_mm + (p.to_off_mm - p.from_off_mm) * (z - p.from_mm) / (p.to_mm - p.from_mm) : 0);
  };
  // inside, the wall stops under the roof, which falls towards it; on a facade it runs up to where the roof covering stands
  const roofCross = kit.layout.crossings.find((c) => c.kind === 'roof');
  const eave = kit.layout.crossings.find((c) => c.kind === 'eave');
  const roofX = roofCross ? axisAt(roofCross.at_mm) : flueX;
  // the crown of an old chimney is where the cap sits on it
  const crown = old || block ? kit.layout.inline.find((p) => p.part_type === 'CAP').from_mm : 0;
  const wallTop = facade ? eave.at_mm : old || block ? crown : roofCross.at_mm - (wallX - roofX) * roofSlope - slab / 2;
  const atFloor = (z) => kit.layout.crossings.some((c) => c.kind === 'floor' && c.at_mm === z);

  const seen = {};
  let bends = 0;
  const instances = plan.map((p) => {
    const line = kit.lines.findIndex((l) => l.sku === p.sku && !!l.horizontal === !!p.horizontal);
    seen[p.sku] = (seen[p.sku] || 0) + 1;
    let from, to;
    const fixedX = away(flueX, p.off_mm);
    if (p.from_x_mm !== undefined) { from = [away(p.from_x_mm, p.from_off_mm), 0, p.from_mm]; to = [away(p.to_x_mm, p.to_off_mm), 0, p.to_mm]; }
    else if (p.at_mm !== undefined && p.to_mm === undefined) {
      // on a facade the plate stands on the wall round the pipe that comes through; everything else sits on the flue
      const z = seat(p), x = facade && p.part_type === 'PLATE' ? wallX : fixedX;
      from = [x, 0, z]; to = [x, 0, z];
    }
    else { from = [fixedX, 0, p.from_mm !== undefined ? p.from_mm : p.at_mm]; to = [fixedX, 0, p.to_mm]; }
    const out = { instance_id: p.sku + '#' + seen[p.sku], bom_line: line + 1, sku: p.sku, part_type: p.part_type, layer: profiles[skuProfile[p.sku]].layer, geometry_profile: skuProfile[p.sku], from, to };
    if (p.at_mm !== undefined && p.to_mm === undefined) out.plan_z_mm = p.at_mm;
    if (p.part_type === 'TEE') out.branch = { at: [flueX, 0, p.inlet_mm], direction: [-1, 0, 0] };
    if (p.corner_mm !== undefined) out.corner = [p.corner_x_mm !== undefined ? p.corner_x_mm : away(flueX, p.corner_off_mm), 0, p.corner_mm];
    // the two elbows of an offset and the slanted length between them share its number
    if (p.slanted) out.slanted = true;
    if (p.corner_off_mm !== undefined) { out.offset = Math.floor(bends / 2) + 1; bends++; }
    else if (p.slanted) out.offset = Math.floor(bends / 2) + 1;
    // the base element of a block chimney takes the connection in its side and has its own door
    if (block && p.part_type === 'START') out.branch = { at: [flueX, 0, p.inlet_mm], direction: [-1, 0, 0], diameter_mm: input.outlet_mm };
    if (p.part_type === 'CLEAN' || p.part_type === 'INSPECT' || p.part_type === 'DRAIN' || (block && p.part_type === 'START')) out.door_faces = (facade ? environment.facade_door_faces : environment.door_faces).value;
    if (p.part_type === 'BASE' && !block) {
      out.towards_wall = [side, 0, 0];
      if (old) {
        // the plate stands on the brickwork: no wider than the channel, and in a round one no wider than its inner square
        const par = profiles[out.geometry_profile].params, half = par.plate_side_mm.value / 2;
        const fit = round ? channel[0] / 2 / Math.SQRT2 : Infinity;
        const along = round ? fit : channel[0] / 2, across = round ? fit : channel[1] / 2;
        out.plate_mm = { x_mm: [from[0] - Math.min(half, along), from[0] + Math.min(half, along)], half_y_mm: Math.min(half, across) };
      }
    }
    // the lower support of a liner reaches the two sides of the channel, its top plate closes the crown
    if (p.part_type === 'SUPPORT') out.reaches_mm = channel[0] / 2;
    if (p.part_type === 'CLAMP') out.covers_mm = [channel[0] + 2 * brick, channel[1] + 2 * brick];
    if (p.part_type === 'BRACKET') {
      // above the top of the wall there is only the roof to hold on to, and how is not modelled
      const onWall = p.at_mm + profiles[out.geometry_profile].params.wall_plate_height_mm.value / 2 <= wallTop;
      out.fixed_to = onWall ? 'wall' : 'roof structure';
      if (onWall) out.towards_wall = [side, 0, 0];
      // beyond an offset the flue stands further from the wall, and the arm that reaches back is that much longer
      if (p.off_mm) {
        const near = profiles[out.geometry_profile], id = near.id + ':arm' + (gap + p.off_mm);
        profiles[id] = { ...near, id, params: { ...near.params, arm_length_mm: { ...near.params.arm_length_mm, value: gap + p.off_mm } } };
        out.geometry_profile = id;
      }
    }
    if (p.part_type === 'PLATE' && facade) out.upright = true;
    if ((p.part_type === 'PLATE' || p.part_type === 'JOIST') && atFloor(p.at_mm)) {
      const par = profiles[out.geometry_profile].params;
      const half = p.part_type === 'PLATE' ? par.side_mm.value / 2 : par.inner_side_mm.value / 2 + par.bar_section_mm.value;
      if (from[0] + half > wallX) out.cut_at_x_mm = wallX;   // trimmed where the wall stands
    }
    if (p.part_type === 'JOIST' && !atFloor(p.at_mm)) out.tilt_deg = pitch;   // the frame lies in the slope of the roof
    if (p.part_type === 'FLASH') out.tilt_deg = pitch;
    if (p.part_type === 'BRACE' && facade) {
      // on a facade the struts go back to the top of the wall, one to each side of the flue
      const height = Math.max(0, from[2] - wallTop), reach = profiles[out.geometry_profile].params.strut_reach_max_mm.value;
      const across = Math.min(height, reach), z = Math.min(wallTop, from[2]) - 30;
      const foot = wallX + profiles[out.geometry_profile].params.strut_diameter_mm.value / 2;   // on the face, not in the wall
      out.feet = [[foot, -across, z], [foot, across, z]];
    } else if (p.part_type === 'BRACE') {
      // down from the band to the top of the roof: 45 degrees across the slope, and up the slope no further than the roof stays below the band
      const top = roofCross.at_mm + slab / 2, height = from[2] - top;
      const reach = profiles[out.geometry_profile].params.strut_reach_max_mm.value;
      const up = Math.min(height / (1 + roofSlope), reach), across = Math.min(height, reach);
      out.feet = [[from[0] - up, 0, top + up * roofSlope], [from[0], across, top]];
    }
    return out;
  });

  const filled = { floor_below_outlet_mm: -floorZ, wall_gap_mm: gap, roof_pitch_deg: pitch, slab_thickness_mm: slab, roof_thickness_mm: slab };
  const parameters = {};
  Object.keys(environment).filter((k) => k !== 'note' && k !== 'display').forEach((k) => {
    parameters[k] = { ...environment[k] };
    if (parameters[k].value === undefined) parameters[k].value = filled[k];
  });
  if (facade) {
    parameters.wall_thickness_mm = { value: thickness, status: 'assumed', note: 'facade_wall_mm of the rules: the engine counts the pipe through the wall with it' };
    parameters.door_faces = parameters.facade_door_faces;
    delete parameters.roof_falls_towards;
    delete parameters.slab_thickness_mm;
  }
  delete parameters.facade_door_faces;
  // Beside a back outlet the box of the appliance stays higher than the pipe that leaves it, also for a wide flue.
  // Under a top outlet it ends at the outlet, and stops short of the wall
  let boxX, boxTop = 0;
  const depth = (hood ? environment.hood_box_depth_mm : environment.appliance_depth_mm).value;
  const width = (hood ? environment.hood_box_width_mm : environment.appliance_width_mm).value;
  if (fromTop) {
    // under an old chimney there is no wall for the box to stop at
    const back = old || block ? depth / 2 : Math.min(depth / 2, (facade ? kit.layout.wall.from_x_mm : wallX) - 20);
    boxX = [back - depth, back];
    delete parameters.appliance_top_above_outlet_mm;
  } else {
    const applianceTop = parameters.appliance_top_above_outlet_mm;
    // what leaves the box beside a block chimney is the connecting pipe, as wide as the outlet
    applianceTop.value = boxTop = Math.max(applianceTop.value, (block ? input.outlet_mm : outer) / 2 + 50);
    boxX = [-depth, 0];
  }
  const unused = fromTop && hood ? ['appliance_depth_mm', 'appliance_width_mm'] : hood ? [] : ['hood_connection_above_floor_mm', 'hood_box_width_mm', 'hood_box_depth_mm'];
  unused.forEach((k) => delete parameters[k]);
  const room = {
    floor_z_mm: floorZ,
    flue_axis_x_mm: flueX,
    wall: { face_x_mm: wallX, side, thickness_mm: thickness, top_at_face_z_mm: wallTop, material: input.wall_material },
    slabs: kit.layout.crossings.filter((c) => c.kind === 'floor').map((c) => {
      const x = axisAt(c.at_mm);
      return { mid_z_mm: c.at_mm, thickness_mm: slab, axis_x_mm: x, opening_side_mm: opening, opening_x_mm: [x - opening / 2, block ? x + opening / 2 : Math.min(x + opening / 2, wallX)] };
    }),
    // the roof falls towards the wall: its middle drops by dz_per_dx for each mm towards +x
    roof: kit.layout.crossings.filter((c) => c.kind === 'roof').map((c) => ({ mid_z_at_axis_mm: c.at_mm, axis_x_mm: roofX, pitch_deg: pitch, dz_per_dx: -roofSlope, vertical_thickness_mm: slab, opening_side_mm: opening }))[0],
    appliance: { x_mm: boxX, y_mm: [-width / 2, width / 2], z_mm: [floorZ, boxTop], outlet: { at: [0, 0, 0], direction: fromTop ? [0, 0, 1] : [1, 0, 0], diameter_mm: input.outlet_mm } },
    parameters
  };
  // the flue is wider than the outlet: something has to join the two at the appliance, and the catalog does not have it
  if (candidate.diameter > input.outlet_mm) {
    room.transition = { at: [0, 0, 0], direction: room.appliance.outlet.direction, from_mm: input.outlet_mm, to_mm: candidate.diameter, status: 'unknown', note: 'not in the catalog: where it goes is marked, its shape and length are not modelled' };
  }
  if (facade) {
    // where the pipe goes through: as wide as the clearance asks. The sleeve that lines it is not in the catalog
    const axis = kit.layout.fixed.find((f) => f.part_type === 'PLATE').at_mm;
    room.wall.opening = { side_mm: opening, z_mm: [axis - opening / 2, axis + opening / 2] };
    room.eave = { z_mm: wallTop, pitch_deg: pitch, thickness_mm: environment.display.value.eave_thickness_mm };
  }
  if (block) {
    // no wall of the house is drawn: the chimney stands by itself on its foundation, which is site work
    room.wall.absent = true;
    const start = instances.find((i) => i.part_type === 'START'), par = profiles[start.geometry_profile].params;
    const under = instances.find((i) => i.part_type === 'BASE').from[2] - profiles[instances.find((i) => i.part_type === 'BASE').geometry_profile].params.plate_thickness_mm.value;
    room.foundation = { x_mm: [flueX - outer / 2, flueX + outer / 2], y_mm: [-outer / 2, outer / 2], z_mm: [floorZ, under], status: 'assumed', note: 'site work: the catalog does not have it' };
    // the cladding the system asks for, from the floor to where the cap sits, with an opening for the door and the drain
    room.cladding = { shape: 'rect', inner_mm: [outer, outer], wall_mm: clad, z_mm: [floorZ, crown], rings: ringsAlong([[flueX, floorZ], [flueX, crown]]),
      openings: [{ part: start.instance_id, x_mm: flueX, y_mm: outer / 2 + clad, width_mm: par.door_width_mm.value + 40,
        z_mm: [start.from[2], start.from[2] + par.door_bottom_mm.value + par.door_height_mm.value + 15] }] };
    // from the appliance to the side inlet: up first from a top outlet, then level into the block
    const inlet = start.branch.at[2];
    room.connecting_pipe = { from: [0, 0, 0], to: [flueX, 0, inlet], diameter_mm: input.outlet_mm, bore_mm: candidate.diameter, status: 'assumed', note: 'site work: the catalog does not have it' };
    if (fromTop) room.connecting_pipe.corner = [0, 0, inlet];
    parameters.cladding_mm = { value: clad, status: 'assumed', note: 'the least cladding the system asks for; where it is needed along the height is decided on site' };
    delete parameters.wall_gap_mm;
    delete parameters.wall_thickness_mm;
    parameters.roof_falls_towards = { ...parameters.roof_falls_towards, value: '+x' };
  }
  if (old) {
    // the chimney goes down to the floor where there is a cleaning section below the branch, else it starts at the outlet
    const foot_z = instances.some((i) => i.part_type === 'CLEAN') ? floorZ : 0;
    const line = [[flueX, foot_z]];
    instances.filter((i) => i.part_type === 'ELBOW45').forEach((i) => {
      // A channel with room to spare turns at the corner, like its brickwork would. The pipe is drawn as a curve inside that
      // corner, so a tight channel has to follow the curve: through its ends and its middle
      if (Math.min(...channel) > outer + 2 * CURVE_INSIDE_CORNER_MM) { line.push([i.corner[0], i.corner[2]]); return; }
      const mid = [(i.from[0] + 2 * i.corner[0] + i.to[0]) / 4, (i.from[2] + 2 * i.corner[2] + i.to[2]) / 4];
      line.push([i.from[0], i.from[2]], mid, [i.to[0], i.to[2]]);
    });
    line.push([instances.find((i) => i.part_type === 'CAP').from[0], crown]);
    const rings = ringsAlong(line), outerHalf = channel[0] / 2 + brick, deepHalf = channel[1] / 2 + brick;
    room.masonry = { shape: round ? 'round' : 'rect', inner_mm: channel, wall_mm: brick, z_mm: [foot_z, crown], rings };
    // floors and roof are open where the old chimney goes through them, as wide as it is there
    const through = (z0, z1) => {
      const faces = [z0, (z0 + z1) / 2, z1].map((z) => facesAt(rings, outerHalf, z));
      return [Math.min(...faces.map((f) => f[0])), Math.max(...faces.map((f) => f[1]))];
    };
    room.slabs.forEach((sl) => { sl.opening_side_mm = 2 * deepHalf; sl.opening_x_mm = through(sl.mid_z_mm - slab / 2, sl.mid_z_mm + slab / 2); });
    if (room.roof) {
      const rise = roofSlope * outerHalf + slab / 2;
      room.roof.opening_side_mm = 2 * deepHalf;
      room.roof.opening_x_mm = through(room.roof.mid_z_at_axis_mm - rise, room.roof.mid_z_at_axis_mm + rise);
    }
    // what has to be opened gets an opening in the front of the brickwork, with its own door: site work, not a part of the kit
    room.masonry.openings = instances.filter((i) => i.door_faces).map((i) => {
      const par = profiles[i.geometry_profile].params, mid = (i.from[2] + i.to[2]) / 2;
      const [width, height] = i.part_type === 'CLEAN' ? [par.door_width_mm.value + 40, par.door_height_mm.value + 30]
        : i.part_type === 'INSPECT' ? [outer + 40, outer + 40] : [par.drain_diameter_mm.value + 55, par.drain_diameter_mm.value + 50];
      return { part: i.instance_id, x_mm: i.from[0], y_mm: deepHalf, width_mm: width, z_mm: [mid - height / 2, mid + height / 2] };
    });
    const run = kit.layout.inline.find((p) => !p.sku);
    if (run) room.connecting_pipe = { from: [0, 0, 0], to: [flueX, 0, 0], diameter_mm: input.outlet_mm, status: 'assumed', note: 'site work: the catalog does not have it' };
    parameters.masonry_wall_mm = environment.masonry_wall_mm;
    delete parameters.wall_gap_mm;
    delete parameters.wall_thickness_mm;
    parameters.roof_falls_towards = { ...parameters.roof_falls_towards, value: '+x' };
  } else delete parameters.masonry_wall_mm;
  // where a view cuts the building off; nothing else reads these
  const d = environment.display.value;
  const reached = instances.filter((i) => i.layer === 'flue').reduce((all, i) => all.concat(i.from[0], i.to[0]), []);
  const faces = old ? room.masonry.rings.map((r) => [r.at[0] - (channel[0] / 2 + brick) * r.across[0], r.at[0] + (channel[0] / 2 + brick) * r.across[0]]) : [];
  const left = Math.min(boxX[0], Math.min(...reached) - outer / 2, ...faces.map((f) => f[0])) - d.behind_appliance_mm;
  // on a facade the floor is indoors and stops at the wall; the picture goes on to the free space in front of the door
  const right = facade ? Math.max(...reached) + outer / 2 + environment.service_zone_depth_mm.value : old ? Math.max(...faces.map((f) => f[1])) + d.past_masonry_mm : block ? wallX + d.past_masonry_mm : wallX + thickness;
  const floorRight = facade ? kit.layout.wall.from_x_mm : right;
  const across = [-d.each_side_mm, d.each_side_mm];
  room.display = {
    status: environment.display.status,
    x_mm: [left, right],
    wall: { y_mm: across, z_bottom_mm: floorZ },
    floor: { x_mm: [left, floorRight], y_mm: across, thickness_mm: d.floor_thickness_mm },
    slab: { x_mm: [left, old || block ? right : wallX], y_mm: across },
    roof: { x_mm: [left, facade ? wallX : old || block ? right : right + d.roof_past_wall_mm], y_mm: across }
  };
  // in front of what is opened: the cleaning section of a back outlet, or the collector and the capped tee above a top one.
  // A door above an offset stands on another line, so it has its own space
  const served = instances.filter((i) => i.door_faces);
  const half = environment.service_zone_width_mm.value / 2, deep = environment.service_zone_depth_mm.value;
  room.service_zones = [...new Set(served.map((i) => i.from[0]))].map((x) => {
    const here = served.filter((i) => i.from[0] === x);
    const reach = outer / 2 + Math.max(0, ...here.map((i) => { const p = profiles[i.geometry_profile].params; return p.cap_beyond_casing_mm ? p.cap_beyond_casing_mm.value + p.cap_thickness_mm.value : 0; }));
    // inside an old chimney the free space starts at the face of the brickwork
    const front = old ? Math.max(reach, channel[1] / 2 + brick) : block ? Math.max(reach, outer / 2 + clad) : reach;
    const span = [Math.min(...here.map((i) => i.from[2])), Math.max(...here.map((i) => i.to[2]))];
    const at = facade ? { x_mm: [x + front, x + front + deep], y_mm: [-half, half], z_mm: span }
      : { x_mm: [x - half, old || block ? x + half : Math.min(wallX, x + half)], y_mm: [front, front + deep], z_mm: span };
    return { ...at, parts: here.map((i) => i.instance_id) };
  });
  const dimensions = dimensionsOf({ instances, profiles, room, input, kit, system, outer, diameter: candidate.diameter });
  return { system: system.id, finish: (geometry.systems[system.id].finish || {}).value, outer_diameter_mm: outer, sku_profile: skuProfile, profiles, instances, room, dimensions };
}

return { build, covers, refusal, HALF_SLAB_MM };
});
