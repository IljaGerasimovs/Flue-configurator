/*
 * Flue configurator engine.
 * Plain JS, no dependencies. Runs in Node (CommonJS) and in the browser (window.FlueEngine).
 *
 * Data in, recommendation out:
 *   createEngine({ systems, rules, catalog }).recommend(input)
 *
 * Rule parameters and explanation texts live in data/rules.json.
 * Rule kinds (the checks themselves) live here.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlueEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function fill(template, vars) {
    return String(template || '').replace(/\{(\w+)\}/g, function (m, key) {
      return vars && vars[key] !== undefined ? vars[key] : m;
    });
  }

  function money(x) { return Math.round(x * 100) / 100; }

  /**
   * Choose pipe pieces so the run is at least `required` mm tall.
   * Pieces cannot be cut, so we look for the fewest pieces within `tol` mm above the target.
   * If nothing lands inside the window, take the smallest reachable height above it.
   * options: [{ eff }]  effective length of each piece (length minus joint overlap)
   * returns { counts: number[], covered: number } or null
   */
  function pickPipes(required, options, tol, strict) {
    if (required <= 0) return { counts: options.map(function () { return 0; }), covered: 0 };
    var maxEff = Math.max.apply(null, options.map(function (o) { return o.eff; }));
    var maxT = required + 2 * maxEff + tol;
    var best = new Array(maxT + 1).fill(Infinity);
    var from = new Array(maxT + 1).fill(-1);
    best[0] = 0;
    var t, k;
    for (t = 1; t <= maxT; t++) {
      for (k = 0; k < options.length; k++) {
        var p = t - options[k].eff;
        if (p >= 0 && best[p] + 1 < best[t]) { best[t] = best[p] + 1; from[t] = k; }
      }
    }
    var pick = -1;
    for (t = required; t <= required + tol && t <= maxT; t++) {
      if (best[t] < Infinity && (pick < 0 || best[t] < best[pick])) pick = t;
    }
    if (pick < 0 && !strict) {
      for (t = required + tol + 1; t <= maxT; t++) {
        if (best[t] < Infinity) { pick = t; break; }
      }
    }
    if (pick < 0) return null;
    var counts = options.map(function () { return 0; });
    for (t = pick; t > 0; t -= options[from[t]].eff) counts[from[t]]++;
    return { counts: counts, covered: pick };
  }

  /**
   * Lowest allowed top of a chimney above the roof, by the Latvian rule (LBN 231-15 points 61 and 62).
   * All heights are millimetres above the same zero, the appliance outlet.
   * roof = { kind: 'pitched', ridge_distance_mm, ridge_height_mm, surface_height_mm } or { kind: 'flat', surface_height_mm }
   * returns { need, rule } where rule names the message that explains which point decides.
   */
  function roofMinimum(roof, lvRoof) {
    var cover = roof.surface_height_mm + lvRoof.min_above_covering_mm;
    if (roof.kind === 'flat') return { need: cover, rule: 'roof_rule_cover' };
    var d = roof.ridge_distance_mm, ridge = roof.ridge_height_mm, byRidge, rule;
    if (d < lvRoof.near_ridge_mm) { byRidge = ridge + lvRoof.above_ridge_near_mm; rule = 'roof_rule_near'; }
    else if (d <= lvRoof.far_ridge_mm) { byRidge = ridge; rule = 'roof_rule_mid'; }
    else { byRidge = ridge - d * Math.tan(lvRoof.line_angle_deg * Math.PI / 180); rule = 'roof_rule_far'; }
    byRidge = Math.ceil(byRidge - 1e-9);
    return byRidge >= cover ? { need: byRidge, rule: rule } : { need: cover, rule: 'roof_rule_cover' };
  }

  function createEngine(data) {
    var systems = data.systems.systems;
    var rules = data.rules;
    var params = rules.params;
    var axes = data.systems.variant_axes || {};
    var byId = function (list, id) { return list.filter(function (x) { return x.id === id; })[0]; };

    // index catalog: system -> part type -> items
    var idx = Object.create(null); // no prototype: a part_type or system_id like "constructor" is only a name
    data.catalog.items.forEach(function (it) {
      var s = idx[it.system_id] || (idx[it.system_id] = Object.create(null));
      (s[it.part_type] || (s[it.part_type] = [])).push(it);
    });
    // A system can be a mode of another system's parts (the liner has a natural-draught and a condensing mode).
    function findParts(sys, type, diameter) {
      var key = sys.catalog_system || sys.id;
      return ((idx[key] || {})[type] || []).filter(function (i) { return i.diameter_mm === diameter; });
    }
    var lv = rules.lv || {};
    var M = rules.messages;
    function msg(key, vars) { return fill(M[key], vars); }

    /**
     * The flue diameters the form allows for an appliance and its outlet: never narrower than the outlet or the
     * legal minimum, and at most `max_step_up_mm` wider than the outlet (a design choice, not a standard).
     */
    function flueRange(app, outletMm) {
      var lower = Math.max(outletMm, app.min_flue_diameter_mm || 0);
      return { lower: lower, max: Math.max(lower, outletMm + params.max_step_up_mm) };
    }

    /** The sizes a person can choose for the flue: every size of every system inside the allowed range. */
    function flueOptions(applianceId, outletMm) {
      var app = byId(rules.appliances, applianceId);
      var outlet = Math.round(Number(outletMm));
      if (!app || !(isFinite(outlet) && outlet > 0)) return [];
      var range = flueRange(app, outlet);
      var found = new Map();
      systems.forEach(function (s) {
        s.diameters_mm.forEach(function (d) {
          if (d < range.lower || d > range.max) return;
          if (!found.has(d)) found.set(d, []);
          found.get(d).push(s.id);
        });
      });
      return Array.from(found.keys()).sort(function (a, b) { return a - b; }).map(function (d) { return { mm: d, systems: found.get(d) }; });
    }
    /**
     * The variant of a part that covers a value, or undefined. A value belongs to the step where
     * from <= value < up to, and the last step also takes its upper end.
     */
    function findVariant(sys, type, diameter, value) {
      var axis = axes[type];
      return findParts(sys, type, diameter).filter(function (i) {
        if (typeof i.range_min !== 'number' || typeof i.range_max !== 'number') return false;
        return value >= i.range_min && (value < i.range_max || (value === i.range_max && value === axis.max));
      })[0];
    }

    function describeMissing(m) {
      if (m.variant) return msg('missing_variant_' + m.type, { value: m.variant.value });
      if (m.combo) return msg('missing_combo', { height: m.height });
      if (m.len) return msg('missing_pipe', { len: m.len });
      return (rules.part_types || {})[m.type] || m.type;
    }

    /** Cleaning access (LBN 231-15 point 53): every flue except a short straight one. Judged on the finished height. */
    function needsInspection(achievedMm, offsetPairs) {
      return achievedMm > (lv.cleaning_hatch_exempt_max_height_mm || 7000) || offsetPairs > 0;
    }

    /** Bill of materials for one system at one diameter and height. */
    function buildKit(sys, diameter, heightMm, opts) {
      var o = Object.assign({ location: 'inside', offset_pairs: 0, condensing: false, solid: false,
        pitch_deg: params.default_roof_pitch_deg, pitch_assumed: true, gap_mm: params.default_wall_gap_mm, gap_assumed: true, roof_surface_mm: null, floors: params.default_floors, floors_assumed: true, connection: 'top', run_mm: params.default_run_mm, run_assumed: true, rise_mm: params.default_rise_mm, rise_assumed: true }, opts);
      var missing = [];
      var one = function (type) {
        var found = findParts(sys, type, diameter)[0];
        if (!found) missing.push({ type: type });
        return found;
      };
      // parts with variants: the one whose range holds the roof pitch or the gap to the wall
      var oneVariant = function (type, value) {
        var found = findVariant(sys, type, diameter, value);
        if (!found) missing.push({ type: type, variant: { value: value } });
        return found;
      };

      // an appliance outlet at the back or side joins the flue through a tee; the tee takes the place of the appliance adapter.
      // Under the tee goes a cleaning section with a door and a drain, for every fuel: a flue that turns through a tee is not a short straight one (point 53).
      // It is a part of its own so that its door can be turned to face whoever cleans, and so that condensate runs out of the lowest point
      // On the facade the appliance is indoors and the flue outdoors, so whatever side the outlet is on, the way goes through the wall into a tee
      var viaWall = o.location === 'outside' && !!sys.side_tee;
      var sideTee = (o.connection === 'back' || viaWall) && sys.side_tee;
      var wallBend = viaWall && o.connection !== 'back';   // a top outlet needs two 45° elbows to turn towards the wall
      var connectTee = sideTee ? one('TEE') : null;
      var start = connectTee || one('START');
      var clean = sideTee ? one('CLEAN') : null;   // below the connection, so it adds nothing to the flue height
      var cap = one('CAP');
      var base = sys.element === 'liner' ? null : one('BASE');
      // a single-wall pipe inside an existing masonry chimney (not a liner, which has its own kit) is carried by the masonry: the brick passes the
      // floors and the roof and holds the pipe, so there are no wall brackets, plates, joist supports, rain collar, roof brace or flashing
      var inMasonry = !!o.in_existing_chimney && sys.element !== 'liner';
      // a liner has no flashing either: the existing chimney has its own roof passage, and the top clamp and plate hold the liner
      var flash = o.location === 'inside' && !inMasonry && sys.element !== 'liner' ? oneVariant('FLASH', o.pitch_deg) : null;
      var elbow = o.offset_pairs > 0 || wallBend ? one('ELBOW45') : null;
      // A door at the foot (the cleaning section under the tee, or the ceramic base element with its cleanout door) already is the cleaning access.
      // Without one, as on a straight connection, two parts stand in line above the adapter: a condensate collector (a gutter round an open bore,
      // because the flue gas comes up through it) and above it an inspection tee with a door. A short straight flue does not have to have the door
      // (LBN 231-15 point 53); having it in every kit is a decision of this project
      var footHatch = !!sideTee || !!sys.start_has_hatch;
      var drain = footHatch ? null : one('DRAIN');
      var inspect = !footHatch || o.offset_pairs > 0 ? one('INSPECT') : null;   // with a door at the foot, only offsets need a second one above it
      var clamp = sys.top_clamp ? one('CLAMP') : null;
      var bracketSpacing = sys.bracket_spacing_mm && !inMasonry ? sys.bracket_spacing_mm[o.location] : null;
      var bracket = null;

      var pipeItems = sys.pipe_lengths_mm.map(function (len) {
        var it = findParts(sys, 'PIPE', diameter).filter(function (i) { return i.length_mm === len; })[0];
        if (!it) missing.push({ type: 'PIPE', len: len });
        return it;
      });
      if (missing.length) return { ok: false, missing: missing };

      // With a back or side outlet the height is measured from the axis of the branch the appliance joins, so only the part of the foot piece above
      // that axis counts. What is below it (and the cleaning section) still stands on the lower support
      // A chimney with a built-in tee stands on its own foundation: nothing can sit under it, so a top outlet joins it from the side as well
      var fromSide = o.connection === 'back' || viaWall || !!(sys.start_has_hatch && !sys.side_tee);
      var belowAxis = fromSide ? Math.round(start.length_mm * (1 - params.branch_axis_from_top_share)) : 0;
      var footAbove = start.length_mm - belowAxis;
      // Every height starts at the appliance outlet. A top outlet that joins from the side gets up to the branch through a connecting pipe,
      // so that rise is part of the height and the chimney itself has to make up only the rest
      var bent = fromSide && o.connection !== 'back' && !viaWall;
      var inletRise = bent ? o.rise_mm : wallBend ? params.facade_bend_rise_mm : 0;
      // the parts in line have a height of their own and take the place of pipe
      var inLine = (drain ? drain.length_mm : 0) + (inspect ? inspect.length_mm : 0);
      var required = heightMm - inletRise - footAbove - cap.length_mm - inLine;
      var options = pipeItems.map(function (it) { return { eff: it.length_mm - sys.joint_overlap_mm }; });
      var pick = pickPipes(required, options, params.height_tolerance_mm);
      if (!pick) return { ok: false, missing: [{ combo: true, height: heightMm }] };
      // the horizontal pipe from the appliance to the tee: at least the length asked for, with the tolerance of the vertical part but never above the manufacturer's maximum
      var runPick = null;
      // a liner hangs inside an existing chimney: the pipe from the appliance to it is a connecting pipe, which the catalog does not have
      var runPossible = sideTee && sys.element !== 'liner';
      if (runPossible && o.run_mm > 0) {
        runPick = pickPipes(o.run_mm, options, Math.min(params.height_tolerance_mm, params.max_run_mm - o.run_mm), true);
        if (!runPick) {
          // not a hole in the catalog: these lengths cannot make the run without going past the maximum
          var longest = params.max_run_mm;
          while (longest > 0 && !pickPipes(longest, options, 0, true)) longest -= 5;
          return { ok: false, missing: [{ combo: true, height: o.run_mm, run: o.run_mm, longest: longest }] };
        }
      }

      // Decisions that depend on the finished height are taken here, after the pipes are chosen.
      var achieved = inletRise + footAbove + cap.length_mm + inLine + pick.covered;
      var lowerSupport = null, lowerWhy = '';
      if (sys.lower_support_above_mm) {
        var tallLiner = achieved > sys.lower_support_above_mm;
        var teeAtBase = !!inspect || !!connectTee; // an inspection tee or the connection tee stands on the base
        if (tallLiner || teeAtBase) {
          lowerSupport = one('SUPPORT');
          lowerWhy = tallLiner ? msg('lower_why_tall', { mm: sys.lower_support_above_mm }) : msg('lower_why_tee', {});
        }
      }
      if (missing.length) return { ok: false, missing: missing };

      var lines = [];
      var add = function (it, qty, note) {
        lines.push({
          sku: it.sku, name: it.name, part_type: it.part_type, qty: qty,
          unit_price: it.price_eur, line_total: money(it.price_eur * qty),
          weight_kg: money(it.weight_kg * qty), length_mm: it.length_mm, note: note || ''
        });
        if (typeof it.range_min === 'number') lines[lines.length - 1].variant = { min: it.range_min, max: it.range_max };
      };
      add(start, 1, connectTee ? msg(wallBend ? 'tee_wall_note' : 'tee_note', {}) : '');
      if (clean) add(clean, 1, msg(viaWall ? 'clean_note_outside' : 'clean_note', {}));
      pipeItems.forEach(function (it, i) { if (pick.counts[i] > 0) add(it, pick.counts[i]); });
      if (runPick) {
        var rise = Math.ceil(runPick.covered * params.min_run_slope_mm_per_m / 1000);
        pipeItems.forEach(function (it, i) {
          if (runPick.counts[i] > 0) {
            add(it, runPick.counts[i], lines.some(function (l) { return l.horizontal; }) ? '' : msg('run_note', { run: o.run_mm, covered: runPick.covered, max: params.max_run_mm, slope: params.min_run_slope_mm_per_m, rise: rise }));
            lines[lines.length - 1].horizontal = true;
          }
        });
      }
      if (elbow) {
        var elbowNotes = [];
        if (wallBend) elbowNotes.push(msg('wall_bend_note', {}));
        if (o.offset_pairs > 0) elbowNotes.push(msg('offset_note', { pairs: o.offset_pairs }));
        add(elbow, 2 * o.offset_pairs + (wallBend ? 2 : 0), elbowNotes.join('. '));
      }
      if (drain) add(drain, 1, msg('drain_note', {}));
      if (base) add(base, 1);
      if (lowerSupport) add(lowerSupport, 1, msg('lower_support_note', { why: lowerWhy }));
      if (inspect) add(inspect, 1, msg(sideTee ? 'inspect_offsets_note' : needsInspection(achieved, o.offset_pairs) ? 'inspect_note' : 'inspect_standard_note', {}));
      // where the roof covering stands: as entered, or taken about 1 m below the top
      var roofZ = o.roof_surface_mm !== null && o.roof_surface_mm !== undefined ? o.roof_surface_mm : achieved - Math.min(1000, Math.round(0.32 * achieved));
      // a flue too short to reach a ceiling gets no plate for one, unless the person says there is one
      var floors = o.floors_assumed && roofZ < params.min_storey_mm ? 0 : o.floors;
      var support = null;
      if (bracketSpacing) {
        // Last bracket at most `top` mm below the top; no gap between supports above `spacing`.
        var top = sys.max_unsupported_top_mm || 0;
        // Positions are heights above the zero of the flue height; the lowest support is under everything that hangs below that zero.
        var foot = belowAxis + (clean ? clean.length_mm : 0) - (viaWall ? inletRise : 0);
        // nothing above the roof can take a bracket: there the flue is held by the roof passage and, when it stands high, by the brace kit
        var highest = achieved - top, underRoof = false;
        if (o.roof_surface_mm !== null && o.roof_surface_mm !== undefined && o.roof_surface_mm - params.bracket_below_roof_mm < highest) {
          highest = o.roof_surface_mm - params.bracket_below_roof_mm;
          underRoof = true;
        }
        var n = achieved > top && highest + foot > 0 ? Math.ceil((highest + foot) / bracketSpacing) : 0;
        // where no bracket can go: on a cleaning door and inside a floor or roof passage
        var taken = [];
        if (sideTee) taken.push([-foot, inletRise + footAbove]);   // the cleaning section and the tee above it, where the pipe from the appliance comes in
        if (inspect) {
          var doorFrom = footAbove + inletRise + (drain ? drain.length_mm : 0);
          taken.push([doorFrom, doorFrom + inspect.length_mm]);
        }
        if (o.location === 'inside' && sys.crossings && !inMasonry) {
          for (var f = 1; f <= floors; f++) { var level = Math.round(roofZ * f / (floors + 1)); taken.push([level - params.joint_clear_mm, level + params.joint_clear_mm]); }
        }
        var positions = placeBrackets(n, -foot, highest, underRoof ? highest : achieved - 1, bracketSpacing, underRoof ? Infinity : achieved - top, taken);
        n = positions.length;
        support = { spacing_mm: bracketSpacing, top_unsupported_mm: top, positions_mm: positions, under_roof: underRoof };
        if (n > 0) {
          bracket = oneVariant('BRACKET', o.gap_mm);   // only needed when the flue is tall enough to want brackets
          if (!bracket) return { ok: false, missing: missing };
          add(bracket, n, msg(underRoof ? 'bracket_roof_note' : 'bracket_note', { spacing: bracketSpacing, top: top }));
        }
      }
      // a rigid roof brace kit when too much of the flue stands free above the roof
      var braceNote = null, assumedFloors = false;
      if (sys.max_free_above_roof_mm && !inMasonry) {
        if (o.roof_surface_mm !== null && o.roof_surface_mm !== undefined) {
          var free = achieved - o.roof_surface_mm;
          if (free > sys.max_free_above_roof_mm) {
            var brace = one('BRACE');
            if (!brace) return { ok: false, missing: missing };
            add(brace, 1, msg('brace_note', { free: free, limit: sys.max_free_above_roof_mm }));
          }
        } else if (achieved > sys.max_free_above_roof_mm) {
          braceNote = msg('brace_maybe', { limit: sys.max_free_above_roof_mm });
        }
      }
      // where the flue crosses floors, the roof or a wall
      if (sys.crossings && !inMasonry) {
        var plate = one('PLATE');
        if (o.location === 'inside') {
          var joist = one('JOIST'), collar = one('COLLAR');
          if (!plate || !joist || !collar) return { ok: false, missing: missing };
          add(collar, 1, msg('collar_note'));
          if (floors > 0) add(plate, floors, msg('plate_note_inside', { n: floors }));
          add(joist, floors + 1, msg('joist_note', { n: floors + 1 }));
          if (o.floors_assumed) assumedFloors = true;
        } else {
          if (!plate) return { ok: false, missing: missing };
          add(plate, 1, msg('plate_note_outside'));
        }
      }
      if (flash) add(flash, 1);
      if (clamp) add(clamp, 1, msg('clamp_note', {}));
      add(cap, 1);

      var notes = [];
      // what has to be done or looked at on site, because the catalog does not have it
      if (clean) notes.push(msg(viaWall ? 'clean_space_note_outside' : 'clean_space_note', { mm: params.min_outlet_axis_above_floor_mm }));
      if (viaWall) notes.push(msg('through_wall_note', { wall: params.facade_wall_mm, gap: o.gap_mm }));
      if (wallBend) notes.push(msg('wall_bend_rise_note', { rise: inletRise }));
      if ((clean || inspect || drain) && (sys.element === 'liner' || inMasonry)) notes.push(msg('masonry_door_note', {}));
      if (o.condensing && (drain || clean)) notes.push(msg('siphon_note', {}));
      if (o.condensing && (drain || clean)) notes.push(msg('condensing_bottom_note', {}));
      if ((drain || clean) && !o.condensing) notes.push(msg(clean ? 'plug_clean_note' : 'plug_note', {}));
      if (drain && o.solid) notes.push(msg('damper_note', {}));
      if (drain) notes.push(msg('soot_note', {}));
      // the 200 mm of point 54.3 for hatches and other elements is not the declared clearance of the pipe, so it is told, not calculated
      if (inspect || clean || sys.start_has_hatch) notes.push(msg('hatch_clearance_note', { mm: lv.clearance_reference_mm.hatch_or_element }));
      // when the person did not give the roof or the wall gap, say which variant was assumed
      if (flash && o.pitch_assumed) notes.push(msg('assumed_FLASH', { min: flash.range_min, max: flash.range_max }));
      if (bracket && o.gap_assumed) notes.push(msg('assumed_BRACKET', { min: bracket.range_min, max: bracket.range_max }));
      if (o.connection === 'back' && !sys.side_tee) notes.push(msg('tee_built_in_note', {}));
      if (bent) notes.push(msg('base_from_side_note', { rise: inletRise }));
      if (bent && o.rise_assumed) notes.push(msg('assumed_rise', { rise: inletRise }));
      if (sys.start_has_hatch && !o.condensing) notes.push(msg('plug_base_note', {}));
      if (o.connection === 'back' && sideTee && !runPossible && o.run_mm > 0) notes.push(msg('run_not_in_catalog', {}));
      if (o.connection === 'back' && !sys.side_tee && !o.run_assumed && o.run_mm > 0) notes.push(msg('run_not_in_catalog', {}));
      if (assumedFloors) notes.push(msg(floors ? 'assumed_floors' : 'assumed_no_floor', { n: floors }));
      if (runPick && o.run_assumed) notes.push(msg('assumed_run', { run: o.run_mm }));
      if (braceNote) notes.push(braceNote);
      if (achieved > heightMm) {
        notes.push(msg('reach_note', { achieved: achieved, over: achieved - heightMm, height: heightMm }));
      }
      if (inMasonry) notes.push(msg('in_masonry_note', {}));
      if (o.offset_pairs > 0) {
        notes.push(msg('elbow_note', {}));
      }
      // the installation plan: where every part of the list stands. Not yet made for a flue with offsets
      var layout = null;
      if (!o.offset_pairs) {
        var crossings = [];
        if (o.location === 'inside') {   // the building has its floors and roof whatever the flue is
          for (var f = 1; f <= floors; f++) crossings.push({ kind: 'floor', at_mm: Math.round(roofZ * f / (floors + 1)), assumed: true });
          crossings.push({ kind: 'roof', at_mm: roofZ, assumed: o.roof_surface_mm === null || o.roof_surface_mm === undefined });
        }
        if (o.location === 'outside') crossings.push({ kind: 'eave', at_mm: roofZ, assumed: o.roof_surface_mm === null || o.roof_surface_mm === undefined });
        layout = planFlue({
          sys: sys, start: start, footAbove: footAbove, belowAxis: belowAxis, fromSide: fromSide, sideTee: sideTee, wallBend: wallBend, inletRise: inletRise,
          runPick: runPick, runMm: o.run_mm, gap: o.gap_mm, facade: o.location === 'outside', elbow: elbow, clean: clean, drain: drain, inspect: inspect, cap: cap,
          pipes: pipeItems, counts: pick.counts, crossings: crossings, passes: !!sys.crossings && !inMasonry, lines: lines, brackets: support ? support.positions_mm : [], roofZ: roofZ, achieved: achieved
        });
        // a joint that no order of these pipes keeps out of the roof or the wall is for the installer to know about
        var roofHit = layout.joints_in_crossing.filter(function (j) { return j.kind === 'roof' && !j.assumed; })[0];
        if (roofHit) notes.push(msg('joint_in_roof', { at: roofHit.at_mm }));
        if (layout.joints_in_wall.length) notes.push(msg('joint_in_wall', {}));
      }
      return {
        ok: true,
        layout: layout,
        lines: lines,
        total: money(lines.reduce(function (s, l) { return s + l.line_total; }, 0)),
        weight_kg: money(lines.reduce(function (s, l) { return s + l.weight_kg; }, 0)),
        achieved_mm: achieved,
        below_axis_mm: belowAxis,
        rise_mm: inletRise,
        delta_mm: achieved - heightMm,
        pieces: lines.reduce(function (s, l) { return s + l.qty; }, 0),
        support: support,
        notes: notes
      };
    }

    /** How high the flue has to turn and cross floors: the whole height, or up to the roof covering when the roof is known. */
    function roomBelowRoof(inp) {
      return inp.roof ? Math.min(inp.height_mm, inp.roof.surface_height_mm) : inp.height_mm;
    }

    /**
     * Bracket heights: n of them spread evenly from `bottom` to `highest`, moved off the places in `taken`. A move must keep the spacing and
     * leave the last bracket at `reach` or higher; where it cannot, one more bracket is used.
     */
    function placeBrackets(n, bottom, highest, ceiling, spacing, reach, taken) {
      var zones = [];
      taken.slice().sort(function (a, b) { return a[0] - b[0]; }).forEach(function (z) {
        var last = zones[zones.length - 1];
        if (last && z[0] <= last[1]) last[1] = Math.max(last[1], z[1]); else zones.push([z[0], z[1]]);
      });
      var even = function (count) {
        var out = [];
        for (var i = 1; i <= count; i++) out.push(Math.round(((highest - bottom) * i) / count + bottom));
        return out;
      };
      if (!n) return [];
      for (var count = n; count <= n + 3; count++) {
        var positions = even(count);
        for (var k = 0; k < positions.length; k++) {
          var q = positions[k], previous = k ? positions[k - 1] : bottom;
          zones.forEach(function (z) {
            if (q > z[0] && q < z[1]) q = z[1] - previous <= spacing && z[1] <= ceiling ? z[1] : z[0];
          });
          positions[k] = q;
        }
        var good = positions.every(function (p, i) { var gap = p - (i ? positions[i - 1] : bottom); return gap > 0 && gap <= spacing; });
        if (good && positions[positions.length - 1] >= Math.min(reach, highest)) return positions;
      }
      return even(n);
    }

    /**
     * An order of the pipes, bottom to top, in which no joint falls inside a floor or roof passage. Longest first where that already works.
     * pieces: [{ item, eff, count }]; returns a list of items, or null when every order has such a joint.
     */
    function orderPipes(pieces, from, blocked) {
      var left = pieces.map(function (p) { return p.count; }), order = [], dead = Object.create(null);
      function step(z) {
        if (!left.some(function (n) { return n > 0; })) return true;
        var key = left.join(',');
        if (dead[key]) return false;
        for (var i = 0; i < pieces.length; i++) {
          if (!left[i] || blocked(z + pieces[i].eff)) continue;
          left[i]--; order.push(pieces[i]);
          if (step(z + pieces[i].eff)) return true;
          left[i]++; order.pop();
        }
        dead[key] = true;
        return false;
      }
      return step(from) ? order : null;
    }

    /**
     * The installation plan of a flue without offsets. Heights (`_mm`) are millimetres above the appliance outlet, distances (`_x_mm`)
     * are millimetres from the outlet towards the flue.
     * inline: the pieces the flue gas passes through, in that order; one with no sku is made on site and is not in the list.
     * fixed: the parts mounted on or around them.
     */
    function planFlue(p) {
      var inline = [];
      var add = function (it, fromMm, toMm, fromX, toX, more) {
        inline.push(Object.assign({ sku: it ? it.sku : null, part_type: it ? it.part_type : 'SITE', from_mm: fromMm, to_mm: toMm, from_x_mm: fromX, to_x_mm: toX }, more || {}));
      };
      var clear = params.joint_clear_mm, axis = p.inletRise;
      var pieces = p.pipes.map(function (it) { return { item: it, eff: it.length_mm - p.sys.joint_overlap_mm }; });
      var stock = function (counts) {
        return pieces.map(function (x, i) { return { item: x.item, eff: x.eff, count: counts[i] }; })
          .filter(function (x) { return x.count > 0; }).sort(function (a, b) { return b.eff - a.eff; });
      };
      var ordered = function (list, from, blocked) {
        return orderPipes(list, from, blocked) || list.reduce(function (all, x) { for (var q = 0; q < x.count; q++) all.push(x); return all; }, []);
      };

      // from the appliance to the flue: up to the branch axis, then across
      var x = 0, wall = null, wallHits = [];
      if (p.wallBend) {
        var half = Math.round(axis / 2);
        add(p.elbow, 0, half, 0, 0);
        add(p.elbow, half, axis, 0, 0);
      } else if (axis > 0) add(null, 0, axis, 0, 0);
      if (p.fromSide) {
        var across = p.runPick ? p.runPick.covered : Math.max(0, p.runMm || 0);
        if (p.facade) wall = { from_x_mm: across - p.gap - params.facade_wall_mm, to_x_mm: across - p.gap };
        if (p.runPick) {
          var inWall = function (at) { return !!wall && at > wall.from_x_mm && at < wall.to_x_mm; };
          var runOrder = ordered(stock(p.runPick.counts), 0, inWall);
          runOrder.forEach(function (piece, i) {
            add(piece.item, axis, axis, x, x + piece.eff, { horizontal: true });
            x += piece.eff;
            if (i < runOrder.length - 1 && inWall(x)) wallHits.push(x);
          });
        } else if (across > 0) {
          add(null, axis, axis, 0, across, { horizontal: true });
          x = across;
        }
      }

      // the flue itself, from the piece it stands on to the cap
      var z = p.fromSide ? axis - p.belowAxis : 0;
      var stack = function (it, height, more) { add(it, z, z + height, x, x, more); z += height; };
      stack(p.start, p.footAbove + (p.fromSide ? p.belowAxis : 0), p.fromSide ? { inlet_mm: axis } : null);
      var foot = inline[inline.length - 1], column = inline.length - 1;
      if (p.drain) stack(p.drain, p.drain.length_mm);
      if (p.inspect) stack(p.inspect, p.inspect.length_mm);
      // joints matter where the pipe itself goes through; inside brickwork or a block chimney it does not
      var through = p.passes ? p.crossings.filter(function (c) { return c.kind !== 'eave'; }) : [];   // the flue passes beside the eaves
      var blocked = function (at) { return through.some(function (c) { return Math.abs(at - c.at_mm) < clear; }); };
      ordered(stock(p.counts), z, blocked).forEach(function (piece) { stack(piece.item, piece.eff); });
      stack(p.cap, p.cap.length_mm);

      var hits = [];
      inline.slice(column, -1).forEach(function (seg) {
        through.forEach(function (c) { if (Math.abs(seg.to_mm - c.at_mm) < clear) hits.push({ kind: c.kind, at_mm: seg.to_mm, assumed: c.assumed }); });
      });

      // everything else in the list is mounted somewhere along that way
      var fixed = [];
      var put = function (type, heights, more) {
        var line = p.lines.filter(function (l) { return l.part_type === type; })[0];
        if (line) heights.slice(0, line.qty).forEach(function (h) { fixed.push(Object.assign({ sku: line.sku, part_type: type, at_mm: h }, more || {})); });
      };
      var bottom = foot.from_mm;
      if (p.clean) {
        bottom = foot.from_mm - p.clean.length_mm;
        put('CLEAN', [bottom], { to_mm: foot.from_mm });
      }
      var floorAt = p.crossings.filter(function (c) { return c.kind === 'floor'; }).map(function (c) { return c.at_mm; });
      var roofAt = p.crossings.filter(function (c) { return c.kind === 'roof'; }).map(function (c) { return c.at_mm; });
      put('BASE', [p.fromSide ? bottom : foot.to_mm]);
      put('SUPPORT', [p.sideTee && p.sys.element === 'liner' ? bottom : foot.to_mm]);
      put('BRACKET', p.brackets);
      put('PLATE', p.facade ? [axis] : floorAt);
      put('JOIST', floorAt.concat(roofAt));
      put('COLLAR', roofAt);
      put('FLASH', roofAt);
      put('BRACE', [Math.min(p.roofZ + Math.round((p.achieved - p.roofZ) * 2 / 3), p.achieved - p.cap.length_mm)]);
      put('CLAMP', [p.achieved - p.cap.length_mm]);
      return { inline: inline, fixed: fixed, crossings: p.crossings, passes: p.passes, wall: wall, joints_in_crossing: hits, joints_in_wall: wallHits };
    }

    // --- rule kinds -------------------------------------------------------
    // Each returns { ok, vars } or { na: true } when the rule does not apply to this case.
    var KINDS = {
      task: function (c) {
        return { ok: c.sys.tasks.indexOf(c.input.task) >= 0, vars: { task: byId(rules.tasks, c.input.task).short } };
      },
      location: function (c) {
        return { ok: c.sys.locations.indexOf(c.input.location) >= 0, vars: { location: byId(rules.locations, c.input.location).short } };
      },
      fuel: function (c) {
        return { ok: c.sys.fuels.indexOf(c.app.fuel) >= 0, vars: { fuel: c.app.fuel_label, fuels: c.sys.fuels.map(function (f) { return (rules.fuel_labels || {})[f] || f; }).join(', ') } };
      },
      wet_operation: function (c) {
        if (!c.app.condensing) return { na: true };
        return { ok: c.sys.condensing_ok, vars: {} };
      },
      positive_pressure: function (c) {
        if (!c.app.positive_pressure) return { na: true };
        return { ok: c.sys.positive_pressure_ok, vars: {} };
      },
      temperature: function (c) {
        var need = c.app.required_temp_class_c;
        return { ok: c.sys.max_flue_temp_c >= need, vars: { rated: c.sys.max_flue_temp_c, need: need, appliance: cap(c.app.short) } };
      },
      soot_fire: function (c) {
        if (!c.app.soot_fire_required) return { na: true };
        return { ok: c.sys.soot_fire_resistant, vars: { appliance: c.app.short } };
      },
      diameter: function (c) {
        var outlet = c.input.outlet_mm;
        var range = flueRange(c.app, outlet);
        var minimum = range.lower, max = range.max;
        var sizes = c.sys.diameters_mm.slice().sort(function (a, b) { return a - b; });
        var fits = sizes.filter(function (d) { return d >= minimum && d <= max; });
        var above = sizes.filter(function (d) { return d >= minimum; });
        // Without a choice the smallest allowed size is taken. With a choice, that exact size or nothing.
        var chosen = c.input.flue_mm || null;
        var pool = chosen ? fits.filter(function (d) { return d === chosen; }) : fits;
        if (pool.length) c.diameter = pool[0];
        return {
          ok: pool.length > 0,
          variant: chosen && fits.length ? 'chosen' : undefined,
          vars: {
            diameter: pool[0], outlet: outlet, lower: minimum, max: max, chosen: chosen,
            minimum: c.app.min_flue_diameter_mm || outlet,
            nearest: above.length ? msg('size', { d: above[0] }) : msg('none', {}),
            available: fits.length ? fits.map(function (d) { return msg('size', { d: d }); }).join(', ') : msg('none', {})
          }
        };
      },
      shaft_fit: function (c) {
        if (c.input.task !== 'retrofit_liner' || !c.diameter) return { na: true };
        var inp = c.input;
        var need = c.diameter + c.sys.outer_extra_mm + params.shaft_clearance_mm;
        // a round pipe goes through the narrowest side; fitting it across the diagonal of a square channel is not counted on
        var round = inp.shaft_shape === 'round';
        var side = round ? inp.shaft_mm : Math.min(inp.shaft_mm, inp.shaft_depth_mm);
        var channel = round ? msg('channel_round', { d: inp.shaft_mm })
          : inp.shaft_mm === inp.shaft_depth_mm ? msg('channel_square', { w: inp.shaft_mm })
            : msg('channel_rect', { w: inp.shaft_mm, d: inp.shaft_depth_mm });
        return {
          ok: need <= side,
          vars: { channel: channel, side: side, need: need, diameter: c.diameter, extra: c.sys.outer_extra_mm, clearance: params.shaft_clearance_mm }
        };
      },
      offsets: function (c) {
        var pairs = c.input.offset_pairs, max = c.sys.max_offset_pairs;
        if (!pairs) return { na: true };
        // each offset needs height for its two elbows, the slanted piece and straight pipe either side, all below the roof
        var need = (pairs + 1) * params.offset_room_mm, avail = roomBelowRoof(c.input);
        return {
          ok: pairs <= max && avail >= need,
          variant: max === 0 ? 'none' : pairs > max ? undefined : avail < need ? 'short' : undefined,
          vars: { pairs: pairs, elbows: 2 * pairs, max: max, need: need, avail: avail }
        };
      },
      floors_fit: function (c) {
        var inp = c.input;
        // for a new flue inside the building, and only when the person gave the number; an existing chimney already passes its floors
        if (inp.location !== 'inside' || inp.task === 'retrofit_liner' || inp.floors_assumed || !inp.floors) return { na: true };
        var need = inp.floors * params.min_storey_mm, avail = roomBelowRoof(inp);
        return { ok: avail >= need, vars: { floors: inp.floors, need: need, avail: avail } };
      },
      roof_fit: function (c) {
        var roof = c.input.roof;
        if (!roof || !c.kit || !c.kit.ok) return { na: true };
        var surface = roof.surface_height_mm, need = roofMinimum(roof, lv.roof).need, top = c.kit.achieved_mm;
        // never refuse the height the Latvian rule itself asks for
        var limit = Math.max(surface + params.max_free_above_roof_mm, need + params.height_tolerance_mm);
        var below = c.input.location === 'inside' && top <= surface, tall = c.input.height_mm > limit;
        return {
          ok: !below && !tall,
          variant: below ? 'below' : tall ? 'tall' : undefined,
          vars: { surface: surface, need: need, top: top, height: c.input.height_mm, free: c.input.height_mm - surface, max: limit - surface, limit: limit }
        };
      },
      height_max: function (c) {
        return { ok: c.input.height_mm <= c.sys.max_height_mm, vars: { max_h: c.sys.max_height_mm, height: c.input.height_mm } };
      },
      lv_clearance: function (c) {
        var ref = lv.clearance_reference_mm || {};
        if (c.input.task !== 'new_build' || c.sys.clearance_mm === null || c.sys.clearance_mm === undefined) return { na: true };
        // A liner sits inside a host chimney, so the distance to combustibles belongs to that chimney, not to the liner.
        if (c.sys.element === 'liner') return { na: true };
        var needed = c.sys.element === 'connecting_pipe' ? ref.flue_pipe : ref.chimney;
        return {
          ok: c.sys.clearance_mm >= needed,
          vars: {
            declared: c.sys.clearance_mm, kw: ref.applies_up_to_kw, chimney: ref.chimney, pipe: ref.flue_pipe,
            reference: needed, element: (rules.element_labels || {})[c.sys.element || 'chimney']
          }
        };
      },
      lv_roof: function (c) {
        if (!c.input.roof || !c.kit || !c.kit.ok) return { na: true };
        var m = roofMinimum(c.input.roof, lv.roof);
        var top = c.kit.achieved_mm;
        return { ok: top >= m.need, vars: { top: top, need: m.need, short: Math.max(0, m.need - top), rule: msg(m.rule, {}) } };
      },
      lv_flue_size: function (c) {
        if (!c.app.lv_min_flue_diameter_mm || !c.diameter) return { na: true };
        return { ok: c.diameter >= c.app.lv_min_flue_diameter_mm, vars: { lv_min: c.app.lv_min_flue_diameter_mm, diameter: c.diameter } };
      },
      height_max_kit: function (c) {
        if (!c.kit || !c.kit.ok) return { na: true };
        var own = c.kit.achieved_mm - c.kit.rise_mm;   // the connecting pipe below the chimney is not part of the system
        return { ok: own <= c.sys.max_height_mm, vars: { achieved: own, max_h: c.sys.max_height_mm, height: c.input.height_mm } };
      },
      catalog_coverage: function (c) {
        if (c.failed > 0 || !c.diameter) return { na: true };
        c.kit = buildKit(c.sys, c.diameter, c.input.height_mm, {
          location: c.input.location, offset_pairs: c.input.offset_pairs, condensing: c.app.condensing,
          solid: c.app.fuel === 'solid',
          pitch_deg: c.input.pitch_deg, pitch_assumed: c.input.pitch_assumed, gap_mm: c.input.gap_mm, gap_assumed: c.input.gap_assumed,
          roof_surface_mm: c.input.roof ? c.input.roof.surface_height_mm : null,
          floors: c.input.floors, floors_assumed: c.input.floors_assumed, connection: c.input.connection, run_mm: c.input.run_mm, run_assumed: c.input.run_assumed, rise_mm: c.input.rise_mm, rise_assumed: c.input.rise_assumed,
          in_existing_chimney: c.input.task === 'retrofit_liner'
        });
        var run = c.kit.missing && c.kit.missing.filter(function (m) { return m.run; })[0];
        return {
          ok: c.kit.ok,
          variant: run ? 'run' : undefined,
          vars: {
            diameter: c.diameter, missing: c.kit.missing ? c.kit.missing.map(describeMissing).join(', ') : '',
            run: run ? run.run : '', longest: run ? run.longest : '', max: params.max_run_mm
          }
        };
      }
    };

    function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

    /** Returns a clean roof object, or null (and a note on the input) when the roof is absent or unusable. */
    function normalizeRoof(roof, inp) {
      if (!roof || (roof.kind !== 'pitched' && roof.kind !== 'flat')) return null;
      var keys = roof.kind === 'flat' ? ['surface_height_mm'] : ['ridge_distance_mm', 'ridge_height_mm', 'surface_height_mm'];
      var out = { kind: roof.kind };
      for (var i = 0; i < keys.length; i++) {
        var n = Math.round(Number(roof[keys[i]]));
        if (roof[keys[i]] === null || roof[keys[i]] === '' || !isFinite(n) || n < 0) { inp.roof_issue = 'roof_invalid_number'; return null; }
        out[keys[i]] = n;
      }
      if (out.surface_height_mm <= 0) { inp.roof_issue = 'roof_invalid_number'; return null; }
      if (roof.kind === 'pitched' && out.ridge_height_mm < out.surface_height_mm) { inp.roof_issue = 'roof_invalid_order'; return null; }
      return out;
    }

    function normalize(raw) {
      var inp = Object.assign({ offset_pairs: 0, shaft_mm: 200, priority: 'budget' }, raw);
      var pairs = Number(inp.offset_pairs);
      if (!(Number.isInteger(pairs) && pairs >= 0)) throw new Error('Offset pairs must be a whole number from 0');
      ['outlet_mm', 'height_mm', 'offset_pairs', 'shaft_mm'].forEach(function (k) { inp[k] = Math.round(Number(inp[k])); });
      var given = function (v) { return v !== undefined && v !== null && v !== ''; };
      // the existing channel: rectangular or square (width and depth; no depth means square) or round (one diameter)
      inp.shaft_shape = given(inp.shaft_shape) ? inp.shaft_shape : 'rect';
      var depth = Math.round(Number(inp.shaft_depth_mm));
      inp.shaft_depth_mm = inp.shaft_shape === 'round' || !given(inp.shaft_depth_mm) ? inp.shaft_mm : depth;
      if (!byId(rules.appliances, inp.appliance)) throw new Error('Unknown appliance: ' + inp.appliance);
      if (!byId(rules.tasks, inp.task)) throw new Error('Unknown task: ' + inp.task);
      if (inp.task === 'retrofit_liner') inp.location = 'inside'; // a liner always sits in the existing chimney
      inp.connection = inp.connection || 'top';
      if (!byId(rules.connections, inp.connection)) throw new Error('Unknown connection: ' + inp.connection);
      if (!byId(rules.locations, inp.location)) throw new Error('Unknown location: ' + inp.location);
      if (!(isFinite(inp.outlet_mm) && inp.outlet_mm > 0)) throw new Error('Outlet diameter must be a positive number');
      if (inp.task === 'retrofit_liner') {
        if (inp.shaft_shape !== 'rect' && inp.shaft_shape !== 'round') throw new Error('Unknown shaft shape: ' + inp.shaft_shape);
        if (!(inp.shaft_mm >= params.min_shaft_mm && inp.shaft_mm <= params.max_shaft_mm)) throw new Error('The shaft must be ' + params.min_shaft_mm + ' to ' + params.max_shaft_mm + ' mm wide');
        if (!(inp.shaft_depth_mm >= params.min_shaft_mm && inp.shaft_depth_mm <= params.max_shaft_mm)) throw new Error('The shaft depth must be ' + params.min_shaft_mm + ' to ' + params.max_shaft_mm + ' mm');
      }
      if (!(isFinite(inp.height_mm) && inp.height_mm >= params.min_height_floor_mm)) throw new Error('Height must be at least ' + params.min_height_floor_mm + ' mm');
      inp.roof_issue = null;
      inp.roof = normalizeRoof(inp.roof, inp);
      // roof pitch for the flashing, gap to the wall for the brackets; a usual value when not given
      inp.variant_issues = [];
      var pitch = inp.roof_pitch_deg;
      if (inp.roof && inp.roof.kind === 'flat' && (pitch === undefined || pitch === null || pitch === '')) pitch = 0;
      var gap = inp.wall_gap_mm;
      inp.pitch_assumed = !given(pitch);
      inp.pitch_deg = params.default_roof_pitch_deg;
      if (given(pitch)) {
        var pa = axes.FLASH || { min: 0, max: 89 };
        if (given(pitch) && isFinite(Number(pitch)) && Number(pitch) >= pa.min && Number(pitch) <= pa.max) inp.pitch_deg = Number(pitch);
        else { inp.pitch_assumed = true; inp.variant_issues.push(msg('pitch_invalid', { value: pitch, min: pa.min, max: pa.max })); }
      }
      var floors = inp.floors;
      inp.floors_assumed = !given(floors);
      inp.floors = params.default_floors;
      if (given(floors)) {
        var fl = Number(floors);
        if (isFinite(fl) && fl === Math.floor(fl) && fl >= 0 && fl <= params.max_floors) inp.floors = fl;
        else { inp.floors_assumed = true; inp.variant_issues.push(msg('floors_invalid', { value: floors, max: params.max_floors })); }
      }
      var run = inp.run_mm;
      inp.run_assumed = !given(run);
      inp.run_mm = params.default_run_mm;
      if (given(run)) {
        var rn = Number(run);
        if (isFinite(rn) && Math.round(rn) >= 0 && Math.round(rn) <= params.max_run_mm) inp.run_mm = Math.round(rn);
        else { inp.run_assumed = true; if (inp.connection === 'back' || inp.location === 'outside') inp.variant_issues.push(msg('run_invalid', { value: run, max: params.max_run_mm, run: params.default_run_mm })); }
      }
      var rise = inp.rise_mm;
      inp.rise_assumed = !given(rise);
      inp.rise_mm = params.default_rise_mm;
      if (given(rise)) {
        var rs = Number(rise);
        if (isFinite(rs) && Math.round(rs) >= params.min_rise_mm && Math.round(rs) <= params.max_rise_mm) inp.rise_mm = Math.round(rs);
        else { inp.rise_assumed = true; if (inp.connection === 'top') inp.variant_issues.push(msg('rise_invalid', { value: rise, min: params.min_rise_mm, max: params.max_rise_mm, rise: params.default_rise_mm })); }
      }
      // the rise is part of the height, so it has to leave some of the height for the chimney above the inlet. It is cut down rather than replaced,
      // so that a taller request never gets a shorter chimney
      var most = inp.height_mm - params.default_rise_mm;
      if (inp.rise_mm > most) {
        inp.rise_mm = most;
        if (inp.connection === 'top' && !inp.rise_assumed) inp.variant_issues.push(msg('rise_limited', { value: Math.round(Number(rise)), rise: most }));
      }
      // the flue diameter is chosen by the person or, without a choice, the smallest allowed size is taken
      var flue = inp.flue_mm;
      inp.flue_mm = null;
      if (given(flue)) {
        var fr = flueRange(byId(rules.appliances, inp.appliance), inp.outlet_mm);
        var fn = Math.round(Number(flue));
        if (isFinite(Number(flue)) && fn >= fr.lower && fn <= fr.max) inp.flue_mm = fn;
        else inp.variant_issues.push(msg('flue_invalid', { value: flue, outlet: inp.outlet_mm, lower: fr.lower, max: fr.max }));
      }
      inp.gap_assumed = !given(gap);
      inp.gap_mm = params.default_wall_gap_mm;
      if (given(gap)) {
        var ga = axes.BRACKET || { min: 0, max: 100000 };
        if (isFinite(Number(gap)) && Math.round(Number(gap)) >= ga.min && Math.round(Number(gap)) <= ga.max) inp.gap_mm = Math.round(Number(gap));
        else { inp.gap_assumed = true; inp.variant_issues.push(msg('gap_invalid', { value: gap, min: ga.min, max: ga.max })); }
      }
      // on the facade the horizontal pipe goes through the wall, so it cannot be shorter than the wall and the gap behind it
      if (inp.location === 'outside') {
        var through = params.facade_wall_mm + inp.gap_mm;
        if (inp.run_mm < through) {
          if (!inp.run_assumed) inp.variant_issues.push(msg('run_raised', { value: inp.run_mm, run: through }));
          inp.run_mm = through;
        }
      }
      return inp;
    }

    function evaluate(sys, input, app) {
      var ctx = { sys: sys, input: input, app: app, diameter: null, kit: null, failed: 0 };
      var passed = [], failed = [], warnings = [];
      rules.rules.forEach(function (rule) {
        var res = KINDS[rule.kind](ctx);
        if (res.na) return;
        // a rule can have a text of its own for a variant of the case, such as pass_chosen
        var key = (res.ok ? 'pass' : 'fail') + (res.variant ? '_' + res.variant : '');
        var text = fill(rule[key] !== undefined ? rule[key] : (res.ok ? rule.pass : rule.fail), res.vars);
        if (!res.ok && rule.level) { warnings.push({ id: rule.id, label: rule.label, text: text, level: rule.level, status: rule.status }); return; }
        if (res.ok) { if (text) passed.push({ id: rule.id, label: rule.label, text: text }); }
        else { ctx.failed++; failed.push({ id: rule.id, label: rule.label, text: text }); }
      });
      return { system: sys, ok: failed.length === 0, passed: passed, failed: failed, warnings: warnings, diameter: ctx.diameter, kit: ctx.kit };
    }

    function recommend(raw) {
      var input = normalize(raw);
      var app = byId(rules.appliances, input.appliance);
      var results = systems.map(function (s) { return evaluate(s, input, app); });

      var compatible = results.filter(function (r) { return r.ok; });
      var rejected = results.filter(function (r) { return !r.ok; }).map(function (r) {
        return { system: r.system, reasons: r.failed };
      });

      var input_issues = [];
      if (input.height_mm < app.min_height_mm) {
        input_issues.push({
          field: 'height_mm',
          message: msg('min_height', { short: app.short, min: app.min_height_mm }) + (app.fuel === 'solid' && app.min_height_mm >= lv.min_total_height_solid_mm ? ' ' + msg('min_height_grate_note', {}) : '')
        });
      }

      // point 63 measures from the ash-pit grate and does not name the fuel; the appliance minimum is lower for pellet stoves
      if (app.fuel === 'solid' && input.height_mm < lv.min_total_height_solid_mm && app.min_height_mm < lv.min_total_height_solid_mm) {
        input_issues.push({ field: 'height_mm', message: msg('min_height_solid_lv', { short: app.short, min: lv.min_total_height_solid_mm }) });
      }

      input.variant_issues.forEach(function (m) { input_issues.push({ field: 'variant', message: m }); });
      if (input.roof_issue) input_issues.push({ field: 'roof', message: msg(input.roof_issue, {}) });
      var roofMin = input.roof ? roofMinimum(input.roof, lv.roof) : null;

      var cheapest = compatible.length ? Math.min.apply(null, compatible.map(function (r) { return r.kit.total; })) : 0;
      compatible.forEach(function (r) {
        var s = r.system;
        var budget = cheapest / r.kit.total;
        var primary = { budget: budget, durability: s.durability / 5, design: s.design / 5 }[input.priority];
        r.score = Math.round(100 * (input.priority === 'budget' ? budget : 0.85 * primary + 0.15 * budget));
        r.priority_note = input.priority === 'budget'
          ? (r.kit.total === cheapest ? msg('price_lowest', {}) : msg('price_more', { amount: money(r.kit.total - cheapest).toFixed(2) }))
          : input.priority === 'durability'
            ? msg('durability', { n: s.durability })
            : msg('design', { n: s.design, finish: s.finish.toLowerCase() });
      });
      compatible.sort(function (a, b) { return b.score - a.score || a.kit.total - b.kit.total; });

      return {
        input: input,
        appliance: app,
        input_issues: input_issues,
        notices: input.roof ? [] : (rules.notices || []),
        roof_minimum: roofMin,
        compatible: compatible.map(function (r, i) {
          return {
            rank: i + 1, system: r.system, diameter: r.diameter, kit: r.kit, score: r.score,
            why: r.passed, warnings: r.warnings, priority_note: r.priority_note
          };
        }),
        rejected: rejected
      };
    }

    return {
      recommend: recommend,
      buildKit: buildKit,
      flueOptions: flueOptions,
      flueRange: flueRange,
      systems: systems,
      rules: rules,
      appliances: rules.appliances
    };
  }

  return { createEngine: createEngine, pickPipes: pickPipes, roofMinimum: roofMinimum, fill: fill };
});
