'use strict';
/*
 * Tests on generated inputs. The numbers are fixed by a seed, so a failure can be repeated.
 * They do not check one answer. They check things that must be true for every answer.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine, pickPipes } = require('../src/engine');

const load = (f) => JSON.parse(JSON.stringify(require('../data/' + f)));
const data = { systems: load('systems.json'), rules: load('rules.json'), catalog: load('catalog.json') };
const engine = createEngine(data);

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, list) => list[Math.floor(r() * list.length)];
const between = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));

const R = data.rules;
function randomInput(r) {
  const app = pick(r, R.appliances);
  return {
    appliance: app.id,
    task: pick(r, R.tasks).id,
    location: pick(r, R.locations).id,
    outlet_mm: r() < 0.8 ? pick(r, app.typical_outlets_mm) : between(r, 60, 300),
    height_mm: between(r, 1000, 20000),
    shaft_mm: between(r, 100, 400),
    offset_pairs: between(r, 0, 3),
    offset_mm: r() < 0.5 ? null : (r() < 0.9 ? between(r, 200, 600) : pick(r, [10, 5000, 'far'])),
    priority: pick(r, R.priorities).id,
    roof: randomRoof(r),
    roof_pitch_deg: r() < 0.5 ? null : (r() < 0.9 ? between(r, 0, 520) / 10 : pick(r, [-5, 95, 'steep'])),
    connection: r() < 0.5 ? 'top' : 'back',
    rise_mm: r() < 0.5 ? null : (r() < 0.9 ? between(r, 200, 2000) : pick(r, [50, 9000, 'high'])),
    floors: r() < 0.5 ? null : (r() < 0.9 ? between(r, 0, 6) : pick(r, [-1, 7, 'many'])),
    wall_gap_mm: r() < 0.5 ? null : (r() < 0.9 ? between(r, 0, 900) : pick(r, [-20, 'far'])),
    shaft_shape: r() < 0.75 ? 'rect' : 'round',
    shaft_depth_mm: r() < 0.4 ? null : between(r, 100, 400)
  };
}

// a chosen flue diameter: usually one the form offers for this appliance and outlet, sometimes nonsense
function withFlueChoice(r, inp) {
  const k = r();
  if (k < 0.5) return inp;
  const opts = engine.flueOptions(inp.appliance, inp.outlet_mm).map((o) => o.mm);
  inp.flue_mm = k < 0.9 && opts.length ? pick(r, opts) : pick(r, [0, 40, 99999, -150, 'wide', 155.4]);
  return inp;
}

// about half of the requests carry a roof, some of them nonsense (a ridge below the covering, a negative distance)
function randomRoof(r) {
  const k = r();
  if (k < 0.5) return null;
  if (k < 0.65) return { kind: 'flat', surface_height_mm: between(r, 500, 15000) };
  return { kind: 'pitched', ridge_distance_mm: between(r, -200, 15000), ridge_height_mm: between(r, 500, 16000), surface_height_mm: between(r, 300, 15000) };
}

const N = 10000;

test(`${N} generated requests: the invariants hold for every kit`, () => {
  const r = rng(20261213);
  const skus = new Set(data.catalog.items.map((i) => i.sku));
  const systemIds = data.systems.systems.map((s) => s.id).sort();
  let kits = 0;
  for (let n = 0; n < N; n++) {
    const inp = withFlueChoice(r, randomInput(r));
    const where = JSON.stringify(inp);
    const res = engine.recommend(inp);

    // every system is either offered or ruled out, once
    const seen = res.compatible.map((c) => c.system.id).concat(res.rejected.map((x) => x.system.id)).sort();
    assert.deepEqual(seen, systemIds, where);
    res.rejected.forEach((x) => assert.ok(x.reasons.length >= 1, 'a rejection says why: ' + where));

    res.compatible.forEach((c, i) => {
      const sys = c.system, kit = c.kit;
      kits++;
      assert.equal(c.rank, i + 1, 'ranks follow the order: ' + where);
      assert.ok(c.score >= 0 && c.score <= 100, 'score in range: ' + where);
      assert.ok(sys.diameters_mm.includes(c.diameter), 'diameter belongs to the system: ' + where);
      // the diameter is the one chosen, or the smallest the form allows; a choice the form does not allow was ignored with a note
      const range = engine.flueRange(res.appliance, res.input.outlet_mm);
      assert.ok(c.diameter >= range.lower && c.diameter <= range.max, 'diameter inside the allowed range: ' + where);
      if (res.input.flue_mm) assert.equal(c.diameter, res.input.flue_mm, 'the chosen diameter is the one used: ' + where);
      else assert.equal(c.diameter, Math.min(...sys.diameters_mm.filter((d) => d >= range.lower && d <= range.max)), 'without a choice, the smallest allowed: ' + where);
      if (inp.flue_mm !== undefined && !res.input.flue_mm && inp.flue_mm !== null) assert.ok(res.input_issues.some((i) => i.field === 'variant'), 'an impossible choice is reported: ' + where);
      // a liner or a pipe in an existing shaft must fit through its narrowest side
      if (res.input.task === 'retrofit_liner') {
        const side = res.input.shaft_shape === 'round' ? res.input.shaft_mm : Math.min(res.input.shaft_mm, res.input.shaft_depth_mm);
        assert.ok(c.diameter + sys.outer_extra_mm + R.params.shaft_clearance_mm <= side, 'fits the narrowest side of the shaft: ' + where);
      }
      assert.ok(kit.achieved_mm >= inp.height_mm, `the parts reach the requested height (${kit.achieved_mm} < ${inp.height_mm}): ` + where);
      assert.ok(kit.achieved_mm - kit.rise_mm <= sys.max_height_mm, 'and not more than the system allows: ' + where);
      // above the request by the 200 mm tolerance, or, where the pipes cannot make that, by less than the shortest pipe of the system
      const shortest = Math.min(...sys.pipe_lengths_mm) - sys.joint_overlap_mm;
      assert.ok(kit.achieved_mm - inp.height_mm <= Math.max(200, shortest - 1), `overshoot ${kit.achieved_mm - inp.height_mm} mm: ` + where);

      // the arithmetic of the parts list
      let sum = 0, pieces = 0;
      kit.lines.forEach((l) => {
        assert.ok(skus.has(l.sku), 'the SKU exists in the catalog: ' + l.sku);
        assert.ok(Number.isInteger(l.qty) && l.qty > 0, 'quantity is a positive whole number: ' + where);
        assert.ok(Number.isFinite(l.unit_price) && l.unit_price > 0, 'price is a positive number: ' + where);
        assert.ok(Math.abs(l.line_total - l.qty * l.unit_price) < 0.006, 'line total = qty x price: ' + where);
        sum += l.line_total; pieces += l.qty;
      });
      assert.ok(Math.abs(kit.total - sum) < 0.006, `kit total is the sum of the lines (${kit.total} vs ${sum}): ` + where);
      assert.equal(kit.pieces, pieces, 'piece count: ' + where);
      assert.ok(Number.isFinite(kit.weight_kg) && kit.weight_kg > 0, 'weight: ' + where);

      // wall brackets stand where the engine says, and are not further apart than allowed
      const brackets = kit.lines.filter((l) => l.part_type === 'BRACKET').reduce((a, l) => a + l.qty, 0);
      if (kit.support) {
        const p = kit.support.positions_mm;
        assert.equal(p.length, brackets, 'one position per bracket: ' + where);
        for (let k = 1; k < p.length; k++) assert.ok(p[k] > p[k - 1] && p[k] - p[k - 1] <= kit.support.spacing_mm, 'bracket spacing: ' + where);
        // below the roof: either the last bracket is close to the top, or it is the last place under the roof covering
        if (p.length && !kit.support.under_roof) assert.ok(kit.achieved_mm - p[p.length - 1] <= kit.support.top_unsupported_mm, 'free height at the top: ' + where);
        if (res.input.roof) p.forEach((q) => assert.ok(q <= res.input.roof.surface_height_mm - 100, 'no bracket above the roof: ' + where));
      } else {
        assert.equal(brackets, 0, 'no support plan, no brackets: ' + where);
      }

      // the roof rule is a warning that appears exactly when the parts stop below the Latvian minimum
      const roofWarn = c.warnings.some((w) => w.id === 'R16'), roofOk = c.why.some((w) => w.id === 'R16');
      if (res.roof_minimum) {
        assert.equal(roofWarn, kit.achieved_mm < res.roof_minimum.need, 'R16 warns exactly below the minimum: ' + where);
        assert.equal(roofOk, !roofWarn, 'R16 passes or warns, never both and never neither: ' + where);
        assert.deepEqual(res.notices, [], 'the ridge notice goes away once the roof is given: ' + where);
      } else {
        assert.ok(!roofWarn && !roofOk, 'no roof, no R16: ' + where);
      }

      // a part with variants is the one whose range holds the roof pitch or the gap to the wall
      const inRange = (l, v) => l.variant.min <= v && (v < l.variant.max || v === l.variant.max);
      kit.lines.filter((l) => l.part_type === 'FLASH').forEach((l) => assert.ok(inRange(l, res.input.pitch_deg), `flashing ${JSON.stringify(l.variant)} holds the pitch ${res.input.pitch_deg}: ` + where));
      // above an offset the flue stands further from the wall by the shift
      const gaps = [res.input.gap_mm].concat(kit.offset ? [res.input.gap_mm + kit.offset.shift_mm] : []);
      kit.lines.filter((l) => l.part_type === 'BRACKET').forEach((l) => assert.ok(gaps.some((g) => inRange(l, g)), 'bracket holds the gap: ' + where));
      kit.lines.filter((l) => l.part_type !== 'FLASH' && l.part_type !== 'BRACKET').forEach((l) => assert.equal(l.variant, undefined, 'only flashings and brackets have variants: ' + where));

      // a single-wall pipe in an existing masonry chimney is carried by the masonry: no brackets, plates, supports, collar, brace or flashing
      const inMasonry = res.input.task === 'retrofit_liner' && sys.element !== 'liner';
      if (inMasonry) ['BRACKET', 'PLATE', 'JOIST', 'COLLAR', 'BRACE', 'FLASH'].forEach((t) => assert.ok(!kit.lines.some((l) => l.part_type === t), `no ${t} in an existing chimney: ` + where));

      // the rigid roof brace kit is in the list exactly when the flue stands too far above a known roof
      const hasBrace = kit.lines.some((l) => l.part_type === 'BRACE');
      const mustBrace = !inMasonry && !!(res.input.roof && sys.max_free_above_roof_mm && kit.achieved_mm - res.input.roof.surface_height_mm > sys.max_free_above_roof_mm);
      assert.equal(hasBrace, mustBrace, 'roof brace: ' + where);

      // an outlet at the back or side is joined by exactly one tee, and for solid fuel that tee is the cleaning access
      const joined = (res.input.connection === 'back' || res.input.location === 'outside') && sys.side_tee;
      const solidFuel = R.appliances.find((x) => x.id === res.input.appliance).fuel === 'solid';
      const nOf = (t) => kit.lines.filter((l) => l.part_type === t).reduce((n, l) => n + l.qty, 0);
      // the tee takes the place of the appliance adapter: one foot piece
      assert.equal(nOf('START') + nOf('TEE'), 1, 'exactly one foot piece: ' + where);
      assert.equal(nOf('START'), joined ? 0 : 1, 'adapter only with a top outlet: ' + where);
      assert.equal(nOf('TEE'), joined ? 1 : 0, 'tee: ' + where);
      assert.equal(nOf('CLEAN'), joined ? 1 : 0, 'a cleaning section under every tee: ' + where);
      if (joined) assert.equal(nOf('INSPECT'), res.input.offset_pairs > 0 ? 1 : 0, 'second door only for offsets: ' + where);
      // a straight flue has a condensate collector and a door above it, unless the start piece has its own
      const inLine = !joined && !sys.start_has_hatch;
      assert.equal(nOf('DRAIN'), inLine ? 1 : 0, 'condensate collector: ' + where);
      if (!joined) assert.equal(nOf('INSPECT'), (inLine ? 1 : 0) + (res.input.offset_pairs > 0 ? 1 : 0), 'cleaning door, and one more above an offset: ' + where);
      // the height reached counts every part with a height, the collector and the inspection tee too
      let heightOf = kit.lines.filter((l) => !l.horizontal && ['START', 'TEE', 'CAP', 'INSPECT', 'DRAIN'].includes(l.part_type)).reduce((n, l) => n + l.qty * l.length_mm, 0)
        + kit.lines.filter((l) => !l.horizontal && !l.slanted && l.part_type === 'PIPE').reduce((n, l) => n + l.qty * (l.length_mm - sys.joint_overlap_mm), 0);
      // an offset rises by its two elbows and by its slanted pipes, which stand at 45°
      if (res.input.offset_pairs) {
        const slanted = kit.lines.filter((l) => l.slanted).reduce((n, l) => n + l.qty * (l.length_mm - sys.joint_overlap_mm), 0) / res.input.offset_pairs;
        heightOf += res.input.offset_pairs * (2 * R.params.elbow45_along_mm + Math.round(slanted * Math.SQRT1_2));
      }
      // from the back or side the height starts at the axis of the branch, half way up the foot piece
      const footLen = kit.lines.find((l) => l.part_type === 'START' || l.part_type === 'TEE').length_mm;
      const facade = res.input.location === 'outside';
      assert.equal(kit.below_axis_mm, res.input.connection === 'back' || facade || c.system.id === 'ceramic' ? footLen / 2 : 0, 'below the axis: ' + where);
      assert.equal(kit.rise_mm, res.input.connection !== 'top' ? 0 : c.system.id === 'ceramic' ? res.input.rise_mm : facade ? 300 : 0, 'rise to a side inlet: ' + where);
      // on the facade the horizontal pipe reaches through the wall
      if (facade) assert.ok(res.input.run_mm >= 300 + res.input.gap_mm, 'run through the wall: ' + where);
      // where the system has a slope rule, the straight run rises to the tee: 20 mm per metre of the pipe laid
      const laid = kit.lines.filter((l) => l.horizontal).reduce((n, l) => n + l.qty * (l.length_mm - sys.joint_overlap_mm), 0);
      const slope = c.system.id === 'twin-316' || c.system.id === 'twin-black' ? Math.ceil(laid * 20 / 1000) : 0;
      assert.equal(kit.slope_mm, slope, 'slope of the run: ' + where);
      assert.equal(kit.achieved_mm, heightOf - kit.below_axis_mm + kit.rise_mm + slope, 'achieved height adds up from the parts: ' + where);
      // a SKU appears once per section: the same pipe in the vertical and the horizontal part is told apart, never a silent duplicate
      const keys = kit.lines.map((l) => l.sku + (l.horizontal ? '|horizontal' : l.slanted ? '|slanted' : ''));
      assert.equal(new Set(keys).size, keys.length, 'one line per SKU and section: ' + where);
      // the horizontal pipe exists only with a joined back outlet, is at least the run, and is outside the height
      const horiz = kit.lines.filter((l) => l.horizontal);
      const runPossible = !!joined && sys.element !== 'liner';
      assert.equal(horiz.length > 0, runPossible && res.input.run_mm > 0, 'horizontal run: ' + where);
      assert.ok(res.input.run_mm >= 0 && res.input.run_mm <= 2000, 'run in range: ' + where);
      if (runPossible && res.input.run_mm > 0) {
        const cov = horiz.reduce((n, l) => n + l.qty * (l.length_mm - sys.joint_overlap_mm), 0);
        assert.ok(cov >= res.input.run_mm && cov <= res.input.run_mm + 200 && cov <= 2000, 'run covered within the tolerance and the 2000 mm maximum: ' + where);
      }

      // plates and supports where the flue crosses floors and walls
      const qty = (t) => kit.lines.filter((l) => l.part_type === t).reduce((n, l) => n + l.qty, 0);
      if (inMasonry) {
        assert.deepEqual([qty('PLATE'), qty('JOIST'), qty('COLLAR')], [0, 0, 0], 'existing chimney, no crossings: ' + where);
      } else if (sys.crossings && res.input.location === 'inside') {
        // a flue too short to reach a ceiling counts none, unless the person gave the number
        const roofAt = res.input.roof ? res.input.roof.surface_height_mm : kit.achieved_mm - Math.min(1000, Math.round(0.32 * kit.achieved_mm));
        const floors = res.input.floors_assumed && roofAt < 2000 ? 0 : res.input.floors;
        assert.deepEqual([qty('PLATE'), qty('JOIST'), qty('COLLAR')], [floors, floors + 1, 1], 'inside crossings: ' + where);
      } else if (sys.crossings) {
        assert.deepEqual([qty('PLATE'), qty('JOIST'), qty('COLLAR')], [1, 0, 0], 'outside crossings: ' + where);
      } else {
        assert.deepEqual([qty('PLATE'), qty('JOIST'), qty('COLLAR')], [0, 0, 0], 'no crossings: ' + where);
      }

      // every text is filled in
      c.why.forEach((w) => assert.ok(!/[{}]/.test(w.text), w.text));
      c.warnings.forEach((w) => assert.ok(!/[{}]/.test(w.text), w.text));
      kit.notes.forEach((t) => assert.ok(!/[{}]/.test(t), t));
    });
  }
  assert.ok(kits > N / 4, 'enough kits were generated to mean something: ' + kits);
});

test('the same request always gives the same answer', () => {
  const r = rng(7);
  for (let n = 0; n < 300; n++) {
    const inp = randomInput(r);
    assert.deepEqual(engine.recommend(inp), engine.recommend(inp), JSON.stringify(inp));
  }
});

test('a taller flue never costs less for the same system and diameter, once the window of choice is allowed for', () => {
  // The pipe choice may overshoot by the tolerance, so compare a request with one that is a full tolerance taller.
  const tol = data.rules.params.height_tolerance_mm;
  const r = rng(99);
  let compared = 0;
  for (let n = 0; n < 1500; n++) {
    const inp = randomInput(r);
    inp.height_mm = between(r, 1000, 12000);
    const low = engine.recommend(inp), high = engine.recommend({ ...inp, height_mm: inp.height_mm + tol + 1000 });
    low.compatible.forEach((c) => {
      const h = high.compatible.find((x) => x.system.id === c.system.id && x.diameter === c.diameter);
      if (!h) return;
      compared++;
      assert.ok(h.kit.total >= c.kit.total - 0.006, `${c.system.id} Ø${c.diameter}: ${h.kit.total} < ${c.kit.total} at ${JSON.stringify(inp)}`);
    });
  }
  assert.ok(compared > 500, 'compared ' + compared);
});

// ---------------------------------------------------------------- pickPipes against brute force

/** Tries every combination of pieces. Slow, but obviously right. */
function bruteForce(required, effs, tol) {
  const limit = required + 2 * Math.max(...effs) + tol;
  const fewest = new Map(); // total -> fewest pieces
  const walk = (i, total, count) => {
    if (i === effs.length) { if (!fewest.has(total) || count < fewest.get(total)) fewest.set(total, count); return; }
    for (let n = 0; total + n * effs[i] <= limit; n++) walk(i + 1, total + n * effs[i], count + n);
  };
  walk(0, 0, 0);
  let best = null;
  for (let t = required; t <= required + tol; t++) if (fewest.has(t) && (best === null || fewest.get(t) < fewest.get(best))) best = t;
  if (best === null) for (let t = required + tol + 1; t <= limit; t++) if (fewest.has(t)) { best = t; break; }
  return best === null ? null : { covered: best, pieces: fewest.get(best) };
}

test('pickPipes finds the fewest pieces, checked against trying every combination', () => {
  const r = rng(424242);
  for (let n = 0; n < 400; n++) {
    const effs = Array.from({ length: between(r, 1, 3) }, () => between(r, 150, 1000));
    const required = between(r, 1, 3000), tol = between(r, 0, 300);
    const got = pickPipes(required, effs.map((e) => ({ eff: e })), tol);
    const want = bruteForce(required, effs, tol);
    const where = JSON.stringify({ effs, required, tol });
    if (want === null) { assert.equal(got, null, where); continue; }
    assert.ok(got, where);
    assert.equal(got.covered, want.covered, 'same height: ' + where);
    assert.equal(got.counts.reduce((a, b) => a + b, 0), want.pieces, 'same number of pieces: ' + where);
    assert.equal(got.counts.reduce((s, c, i) => s + c * effs[i], 0), got.covered, 'the pieces add up to the height: ' + where);
  }
});
