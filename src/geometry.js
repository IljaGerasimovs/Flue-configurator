'use strict';
// Turns a kit of the engine into the objects a 3D view would draw: one instance for each part, its profile and the room around it.
// It works out nothing about the flue: levels and lengths come from kit.layout, and only what hangs on the thickness of a slab or
// roof (where a plate or a collar sits) is placed here. Only the first case is covered (see environment.json).

/** Figures of the tube itself, shared by the parts that the flue gas passes through. */
function tubeOf(geometry, system, diameter) {
  const sys = geometry.systems[system.id];
  if (!sys) throw new Error('no geometry for the system ' + system.id);
  const inner = sys.inner_wall_mm.value, casing = sys.casing_wall_mm.value;
  return {
    inner_flue_diameter_mm: { value: diameter, status: 'derived', note: 'the diameter in the catalog, read as the inner diameter of the flue' },
    inner_wall_mm: sys.inner_wall_mm,
    insulation_mm: { ...sys.insulation_mm, value: system.outer_extra_mm / 2 - inner - casing },
    casing_wall_mm: sys.casing_wall_mm,
    outer_diameter_mm: { ...sys.outer_diameter_mm, value: diameter + system.outer_extra_mm }
  };
}

/** What makes two parts of one type and diameter different in shape. */
function variantOf(item) {
  if (item.range_min !== undefined) return ':' + item.range_min + '-' + item.range_max;
  return item.part_type === 'PIPE' ? ':' + item.length_mm : '';
}

/** The profile of one catalog item with its figures filled in. */
function profileOf({ geometry, rules, system, item, gap }) {
  const base = geometry.profiles[item.part_type];
  const outer = item.diameter_mm + system.outer_extra_mm;
  const params = ['PIPE', 'TEE', 'CLEAN'].includes(item.part_type) ? tubeOf(geometry, system, item.diameter_mm) : {};
  const figures = {
    length_mm: item.length_mm,
    height_mm: item.part_type === 'CAP' ? item.length_mm : undefined,
    joint_overlap_mm: system.joint_overlap_mm,
    branch_axis_above_bottom_mm: item.length_mm * (1 - rules.params.branch_axis_from_top_share),
    diameter_mm: outer + (item.part_type === 'CAP' ? 100 : 80),
    side_mm: outer + 2 * system.clearance_mm + 50,
    inner_side_mm: outer + 2 * system.clearance_mm,
    arm_length_mm: gap,
    gap_range_mm: [item.range_min, item.range_max],
    pitch_range_deg: [item.range_min, item.range_max]
  };
  Object.keys(base.params).forEach((k) => {
    params[k] = { ...base.params[k] };
    if (params[k].value === undefined) params[k].value = figures[k];
  });
  return { id: system.id + ':' + item.part_type + ':' + item.diameter_mm + variantOf(item), part_type: item.part_type, shape: base.shape, params };
}

/** Instances, profiles and surroundings of one straight kit inside a house with a back outlet. */
function build({ candidate, input, rules, catalog, geometry, environment }) {
  const { kit, system } = candidate;
  if (!kit.ok || kit.offset || kit.layout.wall || input.location !== 'inside' || input.connection !== 'back') {
    throw new Error('only a straight kit inside a house with a back outlet is covered yet');
  }
  const bySku = new Map((catalog.items || catalog).map((i) => [i.sku, i]));
  const gap = input.gap_mm, pitch = input.pitch_deg;
  const profiles = {}, skuProfile = {};
  kit.lines.forEach((l) => {
    const p = profileOf({ geometry, rules, system, item: bySku.get(l.sku), gap });
    profiles[p.id] = p;
    skuProfile[l.sku] = p.id;
  });
  const plan = kit.layout.inline.concat(kit.layout.fixed);
  const tee = kit.layout.inline.find((p) => p.part_type === 'TEE');
  const flueX = tee.from_x_mm;
  const outer = bySku.get(tee.sku).diameter_mm + system.outer_extra_mm;
  const opening = outer + 2 * system.clearance_mm;

  const slab = 2 * rules.params.joint_clear_mm;
  const roofSlope = Math.tan(pitch * Math.PI / 180);
  const atRoof = (z) => kit.layout.crossings.some((c) => c.kind === 'roof' && c.at_mm === z);
  // a part fixed to a floor or a roof is given the level it sits at, not only the level of the passage
  const seat = (p) => {
    const id = skuProfile[p.sku], fig = (k) => profiles[id].params[k].value;
    if (p.part_type === 'PLATE') return p.at_mm - slab / 2 - fig('thickness_mm');
    if (p.part_type === 'FLASH') return p.at_mm + slab / 2;
    if (p.part_type === 'COLLAR' && atRoof(p.at_mm)) {
      const flash = kit.layout.fixed.find((f) => f.part_type === 'FLASH');
      return p.at_mm + slab / 2 + profiles[skuProfile[flash.sku]].params.cone_height_mm.value;
    }
    return p.at_mm;
  };

  const seen = {};
  const instances = plan.map((p) => {
    const line = kit.lines.findIndex((l) => l.sku === p.sku && !!l.horizontal === !!p.horizontal);
    seen[p.sku] = (seen[p.sku] || 0) + 1;
    let from, to;
    if (p.from_x_mm !== undefined) { from = [p.from_x_mm, 0, p.from_mm]; to = [p.to_x_mm, 0, p.to_mm]; }
    else if (p.at_mm !== undefined && p.to_mm === undefined) { const z = seat(p); from = [flueX, 0, z]; to = [flueX, 0, z]; }
    else { from = [flueX, 0, p.from_mm !== undefined ? p.from_mm : p.at_mm]; to = [flueX, 0, p.to_mm]; }
    const out = { instance_id: p.sku + '#' + seen[p.sku], bom_line: line + 1, sku: p.sku, part_type: p.part_type, geometry_profile: skuProfile[p.sku], from, to };
    if (p.at_mm !== undefined && p.to_mm === undefined) out.plan_z_mm = p.at_mm;
    if (p.part_type === 'TEE') out.branch = { at: [flueX, 0, p.inlet_mm], direction: [-1, 0, 0] };
    if (p.part_type === 'CLEAN') out.door_faces = environment.door_faces.value;
    if (p.part_type === 'BRACKET' || p.part_type === 'BASE') out.towards_wall = [1, 0, 0];
    if (p.part_type === 'FLASH') out.tilt_deg = pitch;
    return out;
  });

  const floorZ = -rules.params.min_outlet_axis_above_floor_mm;
  const wallX = flueX + outer / 2 + gap;
  const filled = { floor_below_outlet_mm: -floorZ, wall_gap_mm: gap, roof_pitch_deg: pitch, slab_thickness_mm: slab, roof_thickness_mm: slab };
  const parameters = {};
  Object.keys(environment).filter((k) => k !== 'note').forEach((k) => {
    parameters[k] = { ...environment[k] };
    if (parameters[k].value === undefined) parameters[k].value = filled[k];
  });
  const room = {
    floor_z_mm: floorZ,
    flue_axis_x_mm: flueX,
    wall: { face_x_mm: wallX, thickness_mm: environment.wall_thickness_mm.value },
    slabs: kit.layout.crossings.filter((c) => c.kind === 'floor').map((c) => ({ mid_z_mm: c.at_mm, thickness_mm: slab, opening_side_mm: opening })),
    // the roof falls towards the wall: its middle drops by dz_per_dx for each mm towards +x
    roof: kit.layout.crossings.filter((c) => c.kind === 'roof').map((c) => ({ mid_z_at_axis_mm: c.at_mm, pitch_deg: pitch, dz_per_dx: -roofSlope, vertical_thickness_mm: slab, opening_side_mm: opening }))[0],
    appliance: { x_mm: [-environment.appliance_depth_mm.value, 0], y_mm: [-environment.appliance_width_mm.value / 2, environment.appliance_width_mm.value / 2], z_mm: [floorZ, environment.appliance_top_above_outlet_mm.value], outlet: [0, 0, 0] },
    parameters
  };
  const clean = instances.find((i) => i.part_type === 'CLEAN');
  const half = environment.service_zone_width_mm.value / 2;
  room.service_zone = { x_mm: [flueX - half, Math.min(wallX, flueX + half)], y_mm: [outer / 2, outer / 2 + environment.service_zone_depth_mm.value], z_mm: [clean.from[2], clean.to[2]] };
  return { system: system.id, outer_diameter_mm: outer, sku_profile: skuProfile, profiles, instances, room };
}

module.exports = { build };
