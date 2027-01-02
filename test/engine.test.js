'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine, pickPipes } = require('../src/engine');

const load = (f) => JSON.parse(JSON.stringify(require('../data/' + f)));
function engine(mutate) {
  const data = { systems: load('systems.json'), rules: load('rules.json'), catalog: load('catalog.json') };
  if (mutate) mutate(data);
  return createEngine(data);
}
const base = { appliance: 'wood_stove', task: 'new_build', location: 'inside', outlet_mm: 150, height_mm: 6000, offset_pairs: 0, priority: 'budget' };
const ids = (r) => r.compatible.map((c) => c.system.id);
const rejectedIds = (r, sysId) => r.rejected.find((x) => x.system.id === sysId).reasons.map((q) => q.id);

test('pickPipes: always reaches the target and prefers few pieces inside the tolerance window', () => {
  const opts = [{ eff: 950 }, { eff: 450 }, { eff: 200 }];
  for (const required of [1, 199, 1000, 4120, 5555, 9999, 14000]) {
    const p = pickPipes(required, opts, 200);
    const covered = p.counts.reduce((s, n, i) => s + n * opts[i].eff, 0);
    assert.equal(covered, p.covered);
    assert.ok(covered >= required, `covers ${required}`);
  }
  // 4120: 4 x 950 + 450 = 4250 (5 pieces, +130) beats 4150 (7 pieces, +30)
  const p = pickPipes(4120, opts, 200);
  assert.equal(p.counts.reduce((a, b) => a + b, 0), 5);
});

test('pickPipes: falls back to the next reachable height when the window has no solution', () => {
  const ceramic = [{ eff: 500 }, { eff: 250 }];
  const p = pickPipes(4260, ceramic, 200); // multiples of 250 only: 4500 is +240
  assert.equal(p.covered, 4500);
});

test('wood stove, new build: twin and ceramic qualify, the rest are rejected with the right rules', () => {
  const r = engine().recommend(base);
  assert.deepEqual(ids(r).sort(), ['ceramic', 'twin-316']);
  assert.deepEqual(rejectedIds(r, 'twin-black'), ['R07']); // T450 covers the T400 need, but it has no soot-fire class
  assert.deepEqual(rejectedIds(r, 'liner-316'), ['R01']);
  assert.ok(rejectedIds(r, 'pp-condens').includes('R03'));
});

test('retrofit: the shaft size decides whether the liner fits', () => {
  const e = engine();
  const roomy = e.recommend({ ...base, task: 'retrofit_liner', shaft_mm: 200 });
  assert.deepEqual(ids(roomy), ['liner-316']);
  const tight = e.recommend({ ...base, task: 'retrofit_liner', shaft_mm: 155 });
  assert.deepEqual(ids(tight), []);
  assert.ok(rejectedIds(tight, 'liner-316').includes('R09'));
});

test('retrofit: insulated twin-wall systems are for new flues only, however wide the shaft', () => {
  const e = engine();
  const r = e.recommend({ ...base, task: 'retrofit_liner', shaft_mm: 600 });
  assert.ok(!ids(r).includes('twin-316'));
  assert.ok(rejectedIds(r, 'twin-316').includes('R01'));
  assert.ok(ids(e.recommend({ ...base, task: 'new_build' })).includes('twin-316'));
});

test('retrofit forces the location inside', () => {
  const r = engine().recommend({ ...base, task: 'retrofit_liner', location: 'outside', shaft_mm: 250 });
  assert.equal(r.input.location, 'inside');
});

test('condensing boiler needs an acid-resistant, positive-pressure flue and gets a condensate drain', () => {
  const e = engine();
  const r = e.recommend({ ...base, appliance: 'gas_condensing', outlet_mm: 60, height_mm: 3000 });
  assert.deepEqual(ids(r), ['pp-condens']);
  assert.deepEqual(rejectedIds(r, 'twin-316'), ['R04', 'R05']);
  assert.ok(r.compatible[0].kit.lines.some((l) => l.part_type === 'DRAIN'));
  const retro = e.recommend({ ...base, appliance: 'gas_condensing', outlet_mm: 80, task: 'retrofit_liner', shaft_mm: 150, height_mm: 4000 });
  assert.deepEqual(ids(retro).sort(), ['liner-316-p1', 'pp-condens']);
});

test('facade installation excludes inside-only systems and drops the roof flashing', () => {
  const r = engine().recommend({ ...base, appliance: 'pellet_stove', outlet_mm: 100, location: 'outside', height_mm: 5000 });
  assert.ok(ids(r).includes('twin-316'));
  assert.ok(!ids(r).includes('ceramic'));
  assert.ok(rejectedIds(r, 'ceramic').includes('R02'));
  for (const c of r.compatible) assert.ok(!c.kit.lines.some((l) => l.part_type === 'FLASH'));
});

test('offsets: the metal systems allow two, the block chimney none, and nothing allows three', () => {
  const e = engine();
  const two = e.recommend({ ...base, offset_pairs: 2 });
  assert.deepEqual(ids(two).sort(), ['twin-316']);
  assert.ok(rejectedIds(two, 'ceramic').includes('R10'));
  const three = e.recommend({ ...base, offset_pairs: 3 });
  assert.equal(three.compatible.length, 0);
  assert.ok(three.rejected.every((r) => r.reasons.some((q) => q.id === 'R10') || r.reasons.length > 0));
  assert.ok(rejectedIds(three, 'twin-316').includes('R10'));
});

test('minimum flue size: a wood stove with a 130 mm outlet still needs a 150 mm flue (LBN 231-15)', () => {
  const r = engine().recommend({ ...base, outlet_mm: 130 });
  assert.equal(r.compatible.find((c) => c.system.id === 'twin-316').diameter, 150);
  assert.ok(r.compatible.find((c) => c.system.id === 'twin-316').why.some((w) => /smallest allowed flue Ø150/.test(w.text)));
  const gas = engine().recommend({ ...base, appliance: 'gas_boiler', outlet_mm: 100 });
  assert.equal(gas.compatible.find((c) => c.system.id === 'twin-316').diameter, 100);
});

test('open fireplace: 200 mm flue minimum, ceramic and twin-wall qualify', () => {
  const r = engine().recommend({ ...base, appliance: 'open_fireplace', outlet_mm: 200 });
  assert.deepEqual(ids(r).sort(), ['ceramic', 'twin-316']);
  assert.equal(r.compatible[0].diameter, 200);
});

test('diameter: nearest size up within the step-up limit, otherwise rejected', () => {
  const r = engine().recommend({ ...base, appliance: 'pellet_stove', outlet_mm: 80, height_mm: 5000 });
  assert.ok(rejectedIds(r, 'twin-black').includes('R08')); // smallest is Ø115, more than 30 mm above 80
  const twin = r.compatible.find((c) => c.system.id === 'twin-316');
  assert.equal(twin.diameter, 80);
});

test('kit totals add up and the run reaches the requested height', () => {
  const r = engine().recommend({ ...base, height_mm: 7340, offset_pairs: 1 });
  for (const c of r.compatible) {
    const sum = Math.round(c.kit.lines.reduce((s, l) => s + l.unit_price * l.qty, 0) * 100) / 100;
    assert.equal(c.kit.total, sum);
    assert.ok(c.kit.achieved_mm >= 7340);
    assert.equal(c.kit.delta_mm, c.kit.achieved_mm - 7340);
    assert.ok(c.kit.lines.find((l) => l.part_type === 'ELBOW45').qty === 2);
  }
});

test('supports: no gap above the spacing limit and at most 1.5 m free at the top', () => {
  const e = engine();
  for (const h of [1400, 4500, 6000, 9000, 12000, 14000]) {
    const twin = e.recommend({ ...base, appliance: 'gas_boiler', outlet_mm: 100, height_mm: h }).compatible.find((c) => c.system.id === 'twin-316');
    const s = twin.kit.support;
    const pos = [0, ...s.positions_mm, h];
    for (let i = 1; i < pos.length - 1; i++) assert.ok(pos[i] - pos[i - 1] <= s.spacing_mm, `gap at ${h}`);
    const last = s.positions_mm.length ? s.positions_mm[s.positions_mm.length - 1] : 0;
    assert.ok(h - last <= s.top_unsupported_mm, `top gap at ${h}`);
    const line = twin.kit.lines.find((l) => l.part_type === 'BRACKET');
    assert.equal(line ? line.qty : 0, s.positions_mm.length);
  }
  const q = (h) => (e.recommend({ ...base, height_mm: h }).compatible.find((c) => c.system.id === 'twin-316').kit.lines.find((l) => l.part_type === 'BRACKET') || { qty: 0 }).qty;
  assert.ok(q(12000) > q(4500));
});

test('priority changes the order, not the set', () => {
  const e = engine();
  const budget = e.recommend({ ...base, priority: 'budget' });
  const durable = e.recommend({ ...base, priority: 'durability' });
  assert.equal(budget.compatible[0].system.id, 'twin-316');
  assert.equal(durable.compatible[0].system.id, 'ceramic');
  assert.deepEqual(ids(budget).sort(), ids(durable).sort());
});

test('height below the appliance minimum is flagged, not hidden', () => {
  const r = engine().recommend({ ...base, height_mm: 3000 });
  assert.equal(r.input_issues.length, 1);
  assert.ok(r.compatible.length > 0);
});

test('height above a system maximum rejects that system', () => {
  const r = engine().recommend({ ...base, height_mm: 13000 });
  assert.ok(!ids(r).includes('ceramic'));
  assert.ok(rejectedIds(r, 'ceramic').includes('R11'));
});

test('a catalog gap rejects the system and names the missing part (the validator would have caught it)', () => {
  const e = engine((d) => { d.catalog.items = d.catalog.items.filter((i) => i.sku !== 'TT-CAP-150'); });
  const r = e.recommend(base);
  assert.ok(!ids(r).includes('twin-316'));
  const reason = r.rejected.find((x) => x.system.id === 'twin-316').reasons.find((q) => q.id === 'R12');
  assert.match(reason.text, /rain cap/);
});

test('bad input throws a readable error', () => {
  const e = engine();
  assert.throws(() => e.recommend({ ...base, appliance: 'toaster' }), /Unknown appliance/);
  assert.throws(() => e.recommend({ ...base, height_mm: -5 }), /Height/);
});

// --- liner modes, lower support, cleaning access, Latvian warnings ------------------

test('liner has two modes: natural draught for solid fuel, condensing for condensing boilers', () => {
  const e = engine();
  const wood = e.recommend({ ...base, task: 'retrofit_liner', shaft_mm: 200 });
  assert.ok(ids(wood).includes('liner-316'));
  assert.ok(rejectedIds(wood, 'liner-316-p1').includes('R07')); // no soot-fire class in the condensing mode
  const cond = e.recommend({ ...base, appliance: 'gas_condensing', outlet_mm: 80, task: 'retrofit_liner', shaft_mm: 150, height_mm: 4000 });
  assert.ok(ids(cond).includes('liner-316-p1'));
  assert.deepEqual(rejectedIds(cond, 'liner-316'), ['R04', 'R05']); // dry and natural draught only
});

test('the two liner modes share one set of catalog parts', () => {
  const r = engine().recommend({ ...base, appliance: 'gas_condensing', outlet_mm: 80, task: 'retrofit_liner', shaft_mm: 150, height_mm: 4000 });
  const liner = r.compatible.find((c) => c.system.id === 'liner-316-p1');
  assert.ok(liner.kit.lines.every((l) => l.sku.startsWith('LN-')));
  assert.ok(liner.kit.lines.some((l) => l.part_type === 'DRAIN'));
});

test('liner: lower support bracket above 15 m, judged on the finished height, or when a tee stands at the base', () => {
  const e = engine();
  const kit = (appliance, outlet, h) => e.recommend({ ...base, appliance, outlet_mm: outlet, task: 'retrofit_liner', shaft_mm: 200, height_mm: h })
    .compatible.find((c) => c.system.id === 'liner-316').kit;
  const has = (k) => k.lines.some((l) => l.part_type === 'SUPPORT');
  // a straight flue has the inspection tee at its foot and a side one has the connection tee, so a liner always stands on the support
  [['gas_boiler', 100, 6000], ['gas_boiler', 100, 8000], ['wood_stove', 150, 6000], ['wood_stove', 150, 8000]].forEach((a) => assert.equal(has(kit(...a)), true));
  // the note says which of the two reasons applies
  const why = (h) => kit('gas_boiler', 100, h).lines.find((l) => l.part_type === 'SUPPORT').note;
  assert.match(why(14800), /tee stands at the base/);  // reaches about 14.8 m
  assert.doesNotMatch(why(16000), /tee stands at the base/);
});

test('liner: condensing mode has the condensate collector at the base and the lower support', () => {
  const r = engine().recommend({ ...base, appliance: 'gas_condensing', outlet_mm: 80, task: 'retrofit_liner', shaft_mm: 150, height_mm: 6000 });
  const kit = r.compatible.find((c) => c.system.id === 'liner-316-p1').kit;
  assert.ok(kit.lines.some((l) => l.part_type === 'DRAIN'));
  assert.ok(kit.lines.some((l) => l.part_type === 'SUPPORT'));
  assert.match(kit.lines.find((l) => l.part_type === 'SUPPORT').note, /tee stands at the base/);
});

test('cleaning access: above 7 m (on the finished height) or with offsets, for every fuel (LBN 231-15 point 53)', () => {
  const e = engine();
  const kit = (inp) => e.recommend({ ...base, ...inp }).compatible.find((c) => c.system.id === 'twin-316').kit;
  const has = (inp) => kit(inp).lines.some((l) => l.part_type === 'INSPECT');
  // in this project every straight kit has the door; the note says whether the norm asks for it
  const inspectNote = (inp) => kit(inp).lines.find((l) => l.part_type === 'INSPECT').note;
  assert.match(inspectNote({ height_mm: 6000 }), /does not have to have/);
  assert.doesNotMatch(inspectNote({ height_mm: 9000 }), /does not have to have/);
  assert.doesNotMatch(inspectNote({ height_mm: 6000, offset_pairs: 1 }), /does not have to have/);
  assert.equal(has({ height_mm: 6000 }), true);
  // the norm does not name the fuel: gas and oil flues get it too, and every system has the part in the catalog
  const hasI = (r) => r.compatible.every((c) => c.kit.lines.some((l) => l.part_type === 'INSPECT'));
  assert.ok(hasI(e.recommend({ ...base, appliance: 'gas_boiler', outlet_mm: 100, height_mm: 9000 })));
  assert.ok(hasI(e.recommend({ ...base, appliance: 'oil_boiler', outlet_mm: 130, height_mm: 6000, offset_pairs: 1 })));
  assert.ok(hasI(e.recommend({ ...base, appliance: 'gas_condensing', outlet_mm: 80, height_mm: 8000 })));
  assert.ok(hasI(e.recommend({ ...base, appliance: 'gas_boiler', outlet_mm: 100, height_mm: 6000 })));
  // the cleaning hatch is told its own clearance (point 54.3)
  const withHatch = e.recommend({ ...base, height_mm: 9000 }).compatible.find((c) => c.system.id === 'twin-316').kit;
  assert.ok(withHatch.notes.some((n) => /200 mm between combustible structures and cleaning hatches/.test(n) && /120 kW/.test(n)));
  assert.ok(kit({ height_mm: 6000 }).notes.some((n) => /cleaning hatches/.test(n)));
  // the inspection tee has a height of its own: it takes the place of pipe and counts in what is reached
  const k9 = kit({ height_mm: 9000 });
  const insp = k9.lines.find((l) => l.part_type === 'INSPECT');
  assert.ok(insp.length_mm > 0);
  const sys9 = e.recommend({ ...base, height_mm: 9000 }).compatible.find((c) => c.system.id === 'twin-316');
  const foot9 = ['START', 'DRAIN', 'CAP'].reduce((n, t) => n + k9.lines.find((l) => l.part_type === t).length_mm, 0);
  const pipes9 = k9.lines.filter((l) => l.part_type === 'PIPE').reduce((n, l) => n + l.qty * (l.length_mm - sys9.system.joint_overlap_mm), 0);
  assert.equal(k9.achieved_mm, foot9 + insp.length_mm + pipes9);
  assert.ok(k9.achieved_mm >= 9000 && k9.achieved_mm <= 9200, 'still within the 200 mm tolerance of the request');
});

test('Latvian clearance warning: shown for a new build, never for a liner, never a rejection', () => {
  const e = engine();
  const r = e.recommend(base);
  const twin = r.compatible.find((c) => c.system.id === 'twin-316');
  assert.deepEqual(twin.warnings.map((w) => w.id), ['R13']);
  assert.match(twin.warnings[0].text, /75 mm/);
  const liner = e.recommend({ ...base, task: 'retrofit_liner', shaft_mm: 200 }).compatible.find((c) => c.system.id === 'liner-316');
  assert.deepEqual(liner.warnings, []);
});

test('Latvian clearance reference depends on the element: chimney 100 mm, connecting pipe 300 mm, liner none', () => {
  const asElement = (element, clearance) => engine((d) => {
    const twin = d.systems.systems.find((s) => s.id === 'twin-316');
    twin.element = element; twin.clearance_mm = clearance;
  }).recommend(base).compatible.find((c) => c.system.id === 'twin-316');
  // 100 mm is enough for a chimney system, but not for a connecting flue pipe
  assert.deepEqual(asElement('chimney', 100).warnings.map((w) => w.id), []);
  const pipe = asElement('connecting_pipe', 100);
  assert.deepEqual(pipe.warnings.map((w) => w.id), ['R13']);
  assert.match(pipe.warnings[0].text, /300 mm around a connecting flue pipe/);
  // 300 mm declared satisfies the reference; the wall gap of 100 mm is then smaller than what is declared
  assert.deepEqual(asElement('connecting_pipe', 300).warnings.map((w) => w.id), ['R19']);
  // a liner takes its distance from the host chimney, so the rule does not apply
  assert.deepEqual(asElement('liner', 0).warnings.map((w) => w.id), []);
});

test('every system names its standard and its element type', () => {
  load('systems.json').systems.forEach((s) => {
    assert.match(s.standard, /^EN \d+(-\d+)?$/, s.id);
    assert.ok(['chimney', 'connecting_pipe', 'liner'].includes(s.element), s.id);
  });
});

test('pellet stove: Latvian minimum flue size is a warning, not a rejection', () => {
  const r = engine().recommend({ ...base, appliance: 'pellet_stove', outlet_mm: 80, height_mm: 5000 });
  const twin = r.compatible.find((c) => c.system.id === 'twin-316');
  assert.ok(twin, 'still offered');
  assert.ok(twin.warnings.some((w) => w.id === 'R14'));
  const wood = engine().recommend(base);
  assert.ok(wood.compatible.every((c) => !c.warnings.some((w) => w.id === 'R14')));
});

test('solid fuel: 5 m minimum height from the Latvian rule, and the ridge notice is always returned', () => {
  const r = engine().recommend({ ...base, height_mm: 4800 });
  assert.equal(r.input_issues.length, 1);
  assert.match(r.input_issues[0].message, /5000 mm/);
  assert.ok(r.notices.some((n) => n.id === 'N01'));
});

test('maximum height is checked on the finished kit, not only on the request', () => {
  const e = engine((d) => { d.systems.systems.find((s) => s.id === 'twin-316').max_height_mm = 6000; });
  const ok = e.recommend({ ...base, height_mm: 6000 });
  const kit = ok.compatible.find((c) => c.system.id === 'twin-316');
  assert.ok(!kit || kit.kit.achieved_mm <= 6000);
  if (!kit) assert.ok(rejectedIds(ok, 'twin-316').includes('R15'));
});

// ---- roof ridge rule (LBN 231-15 points 61 and 62) -------------------------------------
const { roofMinimum } = require('../src/engine');
const LVROOF = load('rules.json').lv.roof;
const pitched = (d) => ({ kind: 'pitched', ridge_distance_mm: d, ridge_height_mm: 7000, surface_height_mm: 5000 });

test('roof minimum: the three bands and their edges (ridge 7.0 m, covering 5.0 m)', () => {
  const need = (d) => roofMinimum(pitched(d), LVROOF);
  assert.deepEqual([need(0).need, need(1490).need, need(1499).need], [7500, 7500, 7500], 'closer than 1.5 m: 0.5 m above the ridge');
  assert.deepEqual([need(1500).need, need(2200).need, need(3000).need], [7000, 7000, 7000], '1.5 m to 3 m inclusive: level with the ridge');
  assert.equal(need(3010).need, 6470, 'further than 3 m: down along the 10 degree line (7000 - 3010 x tan 10)');
  assert.equal(need(12000).need, 5500, 'far away the 0.5 m above the covering takes over');
  assert.equal(need(12000).rule, 'roof_rule_cover');
  assert.equal(need(1500).rule, 'roof_rule_mid');
});

test('roof minimum: flat roof is covering + 0.5 m, and the covering rule never lets a low ridge win', () => {
  assert.deepEqual(roofMinimum({ kind: 'flat', surface_height_mm: 5000 }, LVROOF), { need: 5500, rule: 'roof_rule_cover' });
  // ridge only 0.2 m above the covering: "level with the ridge" would be lower than covering + 0.5 m
  const low = roofMinimum({ kind: 'pitched', ridge_distance_mm: 2000, ridge_height_mm: 5200, surface_height_mm: 5000 }, LVROOF);
  assert.equal(low.need, 5500);
  assert.equal(low.rule, 'roof_rule_cover');
});

test('R16 warns when the flue is too low for the roof, passes when it is high enough, and is silent without a roof', () => {
  const e = engine();
  const without = e.recommend({ ...base, height_mm: 6000 });
  assert.ok(without.compatible.length > 0);
  assert.ok(without.compatible.every((c) => !c.warnings.some((w) => w.id === 'R16') && !c.why.some((w) => w.id === 'R16')));
  assert.ok(without.notices.some((n) => n.id === 'N01'));

  const low = e.recommend({ ...base, height_mm: 6000, roof: pitched(1000) });   // needs 7500
  assert.equal(low.roof_minimum.need, 7500);
  assert.ok(low.compatible.length > 0, 'a warning does not remove a system');
  low.compatible.forEach((c) => {
    const w = c.warnings.find((x) => x.id === 'R16');
    assert.ok(w, 'warned');
    assert.match(w.text, /7500 mm/);
    assert.ok(!/[{}]/.test(w.text));
  });
  assert.deepEqual(low.notices, [], 'the generic ridge notice is replaced by the real check');

  const high = e.recommend({ ...base, height_mm: 8000, roof: pitched(1000) });
  high.compatible.forEach((c) => assert.ok(c.why.some((x) => x.id === 'R16') && !c.warnings.some((x) => x.id === 'R16')));
});

test('a roof that cannot be right is left out, with a message, and does not break the answer', () => {
  const e = engine();
  const bad = [
    { kind: 'pitched', ridge_distance_mm: 2000, ridge_height_mm: 4000, surface_height_mm: 5000 },   // ridge below covering
    { kind: 'pitched', ridge_distance_mm: -5, ridge_height_mm: 7000, surface_height_mm: 5000 },
    { kind: 'pitched', ridge_distance_mm: 'x', ridge_height_mm: 7000, surface_height_mm: 5000 },
    { kind: 'flat', surface_height_mm: 0 }
  ];
  bad.forEach((roof) => {
    const r = e.recommend({ ...base, height_mm: 6000, roof });
    assert.equal(r.roof_minimum, null);
    assert.ok(r.input_issues.some((i) => i.field === 'roof'), JSON.stringify(roof));
    assert.ok(r.compatible.length > 0);
  });
  assert.equal(e.recommend({ ...base, roof: { kind: 'nonsense' } }).input_issues.length, 0, 'an unknown kind is treated as no roof');
});

// ---- variants: roof flashing by pitch, wall bracket by gap to the wall ------------------
const lineOf = (r, sysId, type) => r.compatible.find((c) => c.system.id === sysId).kit.lines.find((l) => l.part_type === type);
const flashFor = (e, pitch, extra) => lineOf(e.recommend({ ...base, roof_pitch_deg: pitch, ...extra }), 'twin-316', 'FLASH');
const bracketFor = (e, gap) => lineOf(e.recommend({ ...base, wall_gap_mm: gap }), 'twin-316', 'BRACKET');

test('flashing: the variant whose range holds the roof pitch, edges included', () => {
  const e = engine();
  const at = (p) => flashFor(e, p).variant;
  assert.deepEqual([at(0), at(4.9)], [{ min: 0, max: 5 }, { min: 0, max: 5 }]);
  assert.deepEqual([at(5), at(19.9)], [{ min: 5, max: 20 }, { min: 5, max: 20 }]);
  assert.deepEqual([at(20), at(34)], [{ min: 20, max: 35 }, { min: 20, max: 35 }]);
  assert.deepEqual([at(35), at(50)], [{ min: 35, max: 50 }, { min: 35, max: 50 }], 'the last step takes its upper end');
  assert.match(flashFor(e, 12).name, /roof 5–20°/);
});

test('bracket: the variant whose range holds the gap to the wall, edges included', () => {
  const e = engine();
  const at = (g) => bracketFor(e, g).variant;
  assert.deepEqual([at(50), at(149)], [{ min: 50, max: 150 }, { min: 50, max: 150 }]);
  assert.deepEqual([at(150), at(249)], [{ min: 150, max: 250 }, { min: 150, max: 250 }]);
  assert.deepEqual(at(800), { min: 550, max: 800 });
  const tight = e.recommend({ ...base, wall_gap_mm: 20 });
  assert.equal(tight.input_issues.length, 1, 'below 50 mm no bracket exists: the gap is ignored, with a message');
  assert.deepEqual(lineOf(tight, 'twin-316', 'BRACKET').variant, { min: 50, max: 150 });
});

test('no roof pitch or wall gap given: the usual variants, said so in the notes, and the price of the usual case', () => {
  const e = engine();
  const r = e.recommend({ ...base });
  const twin = r.compatible.find((c) => c.system.id === 'twin-316');
  assert.deepEqual(lineOf(r, 'twin-316', 'FLASH').variant, { min: 20, max: 35 });
  assert.deepEqual(lineOf(r, 'twin-316', 'BRACKET').variant, { min: 50, max: 150 });
  assert.ok(twin.kit.notes.some((n) => /usual case/.test(n)));
  const given = e.recommend({ ...base, roof_pitch_deg: 30, wall_gap_mm: 100, floors: 1 }).compatible.find((c) => c.system.id === 'twin-316');
  assert.equal(given.kit.total, twin.kit.total, 'the same kit, now chosen and not assumed');
  assert.ok(!given.kit.notes.some((n) => /usual case/.test(n)));
});

test('a steeper roof or a wider gap costs more, and a flat roof takes the 0-5 degree flashing without a pitch', () => {
  const e = engine();
  assert.ok(flashFor(e, 3).unit_price > flashFor(e, 30).unit_price);
  assert.ok(bracketFor(e, 300).unit_price > bracketFor(e, 100).unit_price);
  const flat = e.recommend({ ...base, roof: { kind: 'flat', surface_height_mm: 5000 } });
  assert.deepEqual(lineOf(flat, 'twin-316', 'FLASH').variant, { min: 0, max: 5 });
});

test('a roof or a gap outside what the catalog covers is ignored with a message, not blamed on the catalog', () => {
  const e = engine();
  [{ roof_pitch_deg: 60 }, { roof_pitch_deg: 50.5 }, { wall_gap_mm: 900 }, { wall_gap_mm: 49 }].forEach((x) => {
    const r = e.recommend({ ...base, ...x });
    assert.equal(r.input_issues.length, 1, JSON.stringify(x));
    assert.match(r.input_issues[0].message, /catalog (flashings|wall brackets) are made for/);
    assert.ok(ids(r).includes('twin-316'));
  });
});

test('a catalog that really lacks a variant rules the system out and says what is missing', () => {
  const holey = () => engine((d) => { d.catalog.items = d.catalog.items.filter((i) => !(i.system_id === 'twin-316' && i.diameter_mm === 150 && i.part_type === 'FLASH' && i.range_min === 20)); });
  const r = holey().recommend({ ...base, roof_pitch_deg: 25 });
  assert.ok(!ids(r).includes('twin-316'));
  const why = r.rejected.find((x) => x.system.id === 'twin-316').reasons.find((q) => q.id === 'R12');
  assert.match(why.text, /roof flashing for a 25° roof/);
  // the same catalog is fine for a roof the other variants cover
  assert.ok(ids(holey().recommend({ ...base, roof_pitch_deg: 10 })).includes('twin-316'));
  // a flue that needs no brackets does not care about the brackets
  assert.ok(ids(engine().recommend({ ...base, wall_gap_mm: 800, height_mm: 1000 })).includes('twin-316'));
});

test('a pitch or gap that cannot be right is ignored with a message', () => {
  const e = engine();
  [{ roof_pitch_deg: -3 }, { roof_pitch_deg: 95 }, { roof_pitch_deg: 'steep' }, { wall_gap_mm: -10 }, { wall_gap_mm: 'far' }].forEach((x) => {
    const r = e.recommend({ ...base, ...x });
    assert.equal(r.input_issues.length, 1, JSON.stringify(x));
    assert.ok(r.compatible.length > 0);
    assert.deepEqual([r.input.pitch_deg, r.input.gap_mm].length, 2);
  });
});

// ---- rigid roof brace kit, and the 1250 mm pipe ---------------------------------------------
test('rigid roof brace: added only when more than the allowed height stands free above the roof', () => {
  const e = engine();
  const braceOf = (r, id) => r.compatible.find((c) => c.system.id === id).kit.lines.find((l) => l.part_type === 'BRACE');
  // covering at 5.0 m: a 6.4 m flue stands about 1.4 m free, an 8 m flue 3 m
  const low = e.recommend({ ...base, height_mm: 6400, roof: { kind: 'flat', surface_height_mm: 5000 } });
  const high = e.recommend({ ...base, height_mm: 8000, roof: { kind: 'flat', surface_height_mm: 5000 } });
  const lowKit = low.compatible.find((c) => c.system.id === 'twin-316').kit;
  assert.ok(lowKit.achieved_mm - 5000 <= 1500, 'test set-up: the low flue is within the limit');
  assert.equal(braceOf(low, 'twin-316'), undefined);
  assert.equal(braceOf(high, 'twin-316').qty, 1);
  assert.match(braceOf(high, 'twin-316').note, /more than 1500 mm free/i);
  // the edge: exactly 1500 mm free needs none, one pipe more does
  const exact = e.recommend({ ...base, height_mm: 6400, roof: { kind: 'flat', surface_height_mm: 6400 - 1500 } });
  const k = exact.compatible.find((c) => c.system.id === 'twin-316').kit;
  assert.equal(k.lines.some((l) => l.part_type === 'BRACE'), k.achieved_mm - (6400 - 1500) > 1500);
  // the liner stands in an existing chimney and never gets one
  const retro = e.recommend({ ...base, task: 'retrofit_liner', height_mm: 9000, roof: { kind: 'flat', surface_height_mm: 5000 } });
  retro.compatible.forEach((c) => assert.ok(!c.kit.lines.some((l) => l.part_type === 'BRACE'), c.system.id));
  // a flue on the facade that stands above the roof edge gets the same brace (the maker's facade diagram shows it)
  const out = e.recommend({ ...base, location: 'outside', height_mm: 8000, roof: { kind: 'flat', surface_height_mm: 5000 } });
  assert.equal(braceOf(out, 'twin-316').qty, 1);
  const outLow = e.recommend({ ...base, location: 'outside', height_mm: 6200, roof: { kind: 'flat', surface_height_mm: 5000 } });
  assert.equal(braceOf(outLow, 'twin-316'), undefined);
});

test('rigid roof brace: without a roof the kit says it may be needed, and does not add it', () => {
  const r = engine().recommend({ ...base, height_mm: 8000 });
  const twin = r.compatible.find((c) => c.system.id === 'twin-316').kit;
  assert.ok(!twin.lines.some((l) => l.part_type === 'BRACE'));
  assert.ok(twin.notes.some((n) => /rigid roof brace kit/.test(n)));
  const short = engine().recommend({ ...base, height_mm: 1000 }).compatible.find((c) => c.system.id === 'twin-316').kit;
  assert.ok(!short.notes.some((n) => /rigid roof brace kit/.test(n)), 'a short flue cannot stand 1.5 m above any roof');
});

test('the twin-wall pipes come in 1250 mm too, and a tall flue uses them', () => {
  const r = engine().recommend({ ...base, height_mm: 10000 });
  const pipes = r.compatible.find((c) => c.system.id === 'twin-316').kit.lines.filter((l) => l.part_type === 'PIPE');
  assert.ok(pipes.some((l) => l.length_mm === 1250));
  assert.ok(pipes.every((l) => [1250, 1000, 500, 250].includes(l.length_mm)));
  const ceramic = engine().recommend({ ...base, height_mm: 10000 }).compatible.find((c) => c.system.id === 'ceramic');
  assert.ok(ceramic.kit.lines.filter((l) => l.part_type === 'PIPE').every((l) => [500, 250].includes(l.length_mm)));
});

test('the prices the README quotes are the prices the engine gives', () => {
  const fs = require('node:fs');
  const readme = fs.readFileSync(require('node:path').join(__dirname, '..', 'README.md'), 'utf8');
  const req = { appliance: 'wood_stove', task: 'new_build', location: 'inside', outlet_mm: 150, height_mm: 6000 };
  const eur = (n) => '€' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  engine().recommend(req).compatible.forEach((c) => assert.ok(readme.includes(eur(c.kit.total)), c.system.id + ' ' + eur(c.kit.total)));
  const dirty = engine((d) => { d.catalog = load('catalog.dirty.json'); }).recommend(req);
  dirty.compatible.forEach((c) => assert.ok(readme.includes(eur(c.kit.total)), 'defective catalog: ' + eur(c.kit.total)));
});

// ---- parts where the flue crosses floors, the roof and a wall ----------------------------------
test('inside, the flue gets a plate for each floor, a support for each ceiling and the roof, and one rain collar', () => {
  const e = engine();
  const qty = (r, id, t) => r.compatible.find((c) => c.system.id === id).kit.lines.filter((l) => l.part_type === t).reduce((n, l) => n + l.qty, 0);
  const one = e.recommend({ ...base });
  assert.deepEqual(['PLATE', 'JOIST', 'COLLAR'].map((t) => qty(one, 'twin-316', t)), [1, 2, 1]);
  assert.ok(one.compatible.find((c) => c.system.id === 'twin-316').kit.notes.some((n) => /1 floor between the appliance and the roof/.test(n)));
  const three = e.recommend({ ...base, floors: 3 });
  assert.deepEqual(['PLATE', 'JOIST', 'COLLAR'].map((t) => qty(three, 'twin-316', t)), [3, 4, 1]);
  assert.ok(!three.compatible.find((c) => c.system.id === 'twin-316').kit.notes.some((n) => /between the appliance and the roof/.test(n)));
  assert.deepEqual(['PLATE', 'JOIST', 'COLLAR'].map((t) => qty(e.recommend({ ...base, floors: 0 }), 'twin-316', t)), [0, 1, 1]);
  assert.ok(three.compatible.find((c) => c.system.id === 'twin-316').kit.total > one.compatible.find((c) => c.system.id === 'twin-316').kit.total);
});

test('outside, one plate where the connection goes through the wall, and no floors, collar or roof supports', () => {
  const r = engine().recommend({ ...base, location: 'outside', floors: 4 });
  const lines = r.compatible.find((c) => c.system.id === 'twin-316').kit.lines;
  assert.deepEqual(lines.filter((l) => l.part_type === 'PLATE').map((l) => l.qty), [1]);
  assert.ok(!lines.some((l) => l.part_type === 'JOIST' || l.part_type === 'COLLAR'));
});

test('systems that stand in an existing chimney or block need none of these parts, and a bad number of floors is ignored', () => {
  const r = engine().recommend({ ...base });
  ['ceramic', 'liner-316'].forEach((id) => { const c = r.compatible.find((x) => x.system.id === id); if (c) assert.ok(!c.kit.lines.some((l) => ['PLATE', 'JOIST', 'COLLAR'].includes(l.part_type)), id); });
  [-1, 7, 'many', 2.4].forEach((f) => {
    const x = engine().recommend({ ...base, floors: f });
    assert.equal(x.input_issues.length, 1, String(f));
    assert.equal(x.input.floors, 1);
  });
});

// ---- appliance outlet at the back or side: a tee joins it to the flue -------------------------------
test('outlet at the back or side: the tee replaces the appliance adapter and counts in the height from its branch up, for every fuel', () => {
  const e = engine();
  const lines = (r, id) => r.compatible.find((c) => c.system.id === id).kit.lines;
  const count = (r, id, t) => lines(r, id).filter((l) => l.part_type === t).reduce((n, l) => n + l.qty, 0);
  const top = e.recommend({ ...base, appliance: 'gas_boiler', outlet_mm: 100 });
  const back = e.recommend({ ...base, appliance: 'gas_boiler', outlet_mm: 100, connection: 'back' });
  assert.ok(ids(back).includes('twin-316'));
  assert.equal(count(top, 'twin-316', 'TEE'), 0);
  assert.equal(count(back, 'twin-316', 'TEE'), 1, 'a flue that turns through a tee is not a short straight one');
  assert.equal(count(back, 'twin-316', 'INSPECT'), 0, 'the cleaning section is the cleaning access, not a second tee');
  assert.ok(back.compatible.find((c) => c.system.id === 'twin-316').kit.total > top.compatible.find((c) => c.system.id === 'twin-316').kit.total);
  // wood stove: one tee at the foot, and no inspection tee above it
  const wood = e.recommend({ ...base, height_mm: 9000, connection: 'back' });
  assert.equal(count(wood, 'twin-316', 'TEE'), 1);
  assert.equal(count(wood, 'twin-316', 'INSPECT'), 0, 'the cleaning section is the cleaning access');
  assert.equal(count(wood, 'twin-316', 'START'), 0, 'the tee takes the place of the appliance adapter');
  assert.equal(count(top, 'twin-316', 'START'), 1);
  assert.equal(count(back, 'twin-316', 'START'), 0);
  // the part of the tee above the branch axis is part of the flue height
  const foot = (r) => lines(r, 'twin-316').find((l) => ['START', 'TEE'].includes(l.part_type));
  const cap = lines(back, 'twin-316').find((l) => l.part_type === 'CAP').length_mm;
  const vertical = lines(back, 'twin-316').filter((l) => l.part_type === 'PIPE' && !l.horizontal);
  const sys316 = back.compatible.find((c) => c.system.id === 'twin-316');
  assert.ok(foot(back).length_mm > 0);
  // the run of 500 mm is made of 650 mm of pipe, which rises 13 mm to the tee
  assert.equal(sys316.kit.achieved_mm, 13 + foot(back).length_mm / 2 + cap + vertical.reduce((n, l) => n + l.qty * (l.length_mm - sys316.system.joint_overlap_mm), 0));
  const woodTop = e.recommend({ ...base, height_mm: 9000 });
  assert.equal(count(woodTop, 'twin-316', 'INSPECT'), 1, 'a tall solid-fuel flue needs cleaning access anyway');
  // a low flue: with a top outlet the collector and the door stand above the adapter, with a back outlet the tee and its section do both
  assert.equal(count(e.recommend({ ...base, height_mm: 6000 }), 'twin-316', 'INSPECT'), 1);
  assert.equal(count(e.recommend({ ...base, height_mm: 6000 }), 'twin-316', 'DRAIN'), 1);
  assert.equal(count(e.recommend({ ...base, height_mm: 6000, connection: 'back' }), 'twin-316', 'DRAIN'), 0);
  assert.equal(count(e.recommend({ ...base, height_mm: 6000, connection: 'back' }), 'twin-316', 'TEE'), 1);
  // offsets need cleaning access above the foot, so an inspection tee is added above
  const offs = e.recommend({ ...base, height_mm: 6000, connection: 'back', offset_pairs: 1 });
  assert.equal(count(offs, 'twin-316', 'TEE'), 1);
  assert.equal(count(offs, 'twin-316', 'INSPECT'), 1);
  // the ceramic chimney takes the connection in its base element
  const cer = e.recommend({ ...base, connection: 'back' }).compatible.find((c) => c.system.id === 'ceramic');
  assert.ok(!cer.kit.lines.some((l) => l.part_type === 'TEE'));
  assert.ok(cer.kit.notes.some((n) => /no separate tee is needed/.test(n)));
  assert.throws(() => e.recommend({ ...base, connection: 'upside down' }), /Unknown connection/);
});

test('the ceramic chimney: a drain with a plug in the base element, and every appliance joins it from the side', () => {
  const e = engine();
  const cer = (connection) => e.recommend({ ...base, connection }).compatible.find((c) => c.system.id === 'ceramic').kit;
  for (const connection of ['top', 'back']) {
    const kit = cer(connection);
    assert.ok(kit.notes.some((n) => /base element, its drain stays closed tight with the plug/.test(n)), connection);
    assert.match(kit.lines.find((l) => l.part_type === 'START').name, /door, drain and plug/);
    assert.equal(kit.below_axis_mm, 175, 'half of the 350 mm base element is under the branch: ' + connection);
  }
  assert.ok(cer('top').notes.some((n) => /takes the connection from the side/.test(n)));
  assert.ok(!cer('back').notes.some((n) => /takes the connection from the side/.test(n)));
});

test('every system measures the height from the appliance outlet: the ceramic chimney counts the rise to its side inlet', () => {
  const e = engine();
  const get = (input) => e.recommend({ ...base, height_mm: 6000, ...input });
  const sys = (r, id) => r.compatible.find((c) => c.system.id === id).kit;
  // one height, one starting point: both systems reach what was asked for
  const r = get({ connection: 'top' });
  for (const id of ['twin-316', 'ceramic']) assert.ok(sys(r, id).achieved_mm >= 6000 && sys(r, id).achieved_mm - 6000 <= 330, id + ' ' + sys(r, id).achieved_mm);
  assert.equal(sys(r, 'twin-316').rise_mm, 0);
  assert.equal(sys(r, 'ceramic').rise_mm, 500);
  assert.ok(sys(r, 'ceramic').notes.some((n) => /was taken as 500 mm/.test(n)));
  // a longer rise leaves less for the chimney: the pipes change, the starting point does not
  const pipes = (kit) => kit.lines.filter((l) => l.part_type === 'PIPE').reduce((n, l) => n + l.qty * l.length_mm, 0);
  const tall = sys(get({ connection: 'top', rise_mm: 1500 }), 'ceramic');
  assert.equal(tall.rise_mm, 1500);
  assert.ok(tall.achieved_mm >= 6000 && pipes(tall) < pipes(sys(r, 'ceramic')));
  assert.ok(!tall.notes.some((n) => /was taken as/.test(n)));
  // from the back or side the outlet is level with the branch
  assert.equal(sys(get({ connection: 'back', rise_mm: 1500 }), 'ceramic').rise_mm, 0);
  // a value outside the limits is reported and replaced
  const bad = get({ connection: 'top', rise_mm: 50 });
  assert.equal(bad.input.rise_mm, 500);
  assert.ok(bad.input.variant_issues.some((n) => /from 200 to 2000/.test(n)));
  // a rise that would leave no height for the chimney is cut down, not replaced
  const low = get({ height_mm: 1800, connection: 'top', rise_mm: 1900 });
  assert.equal(low.input.rise_mm, 1300);
  assert.ok(low.input.variant_issues.some((n) => /so 1300 mm was used/.test(n)));
});

// ---- the horizontal pipe from the appliance to the tee ------------------------------------------
test('horizontal run: pipes from the appliance to the tee, at most 2000 mm, not counted in the height', () => {
  const e = engine();
  const gas = { ...base, appliance: 'gas_boiler', outlet_mm: 100, connection: 'back' };
  const get = (r) => r.compatible.find((c) => c.system.id === 'twin-316');
  const horiz = (k) => k.lines.filter((l) => l.horizontal);
  const asked = e.recommend({ ...gas, run_mm: 1200 });
  const k = get(asked).kit;
  const joint = get(asked).system.joint_overlap_mm;
  assert.ok(horiz(k).length > 0);
  assert.ok(horiz(k).reduce((n, l) => n + l.qty * (l.length_mm - joint), 0) >= 1200, 'at least the run asked for');
  assert.ok(horiz(k).reduce((n, l) => n + l.qty * (l.length_mm - joint), 0) <= 1200 + 200, 'within the same 200 mm tolerance as the height');
  // few joints: a metre of horizontal pipe is one 1250 mm pipe, not a row of short ones
  assert.equal(horiz(get(e.recommend({ ...gas, run_mm: 1000 })).kit).reduce((n, l) => n + l.qty, 0), 1);
  assert.equal(horiz(get(e.recommend({ ...gas, run_mm: 500 })).kit).reduce((n, l) => n + l.qty, 0), 2);
  // the manufacturer's 2000 mm is a hard limit: asking for the limit never gives more than the limit
  [1900, 1950, 1999, 2000].forEach((run) => {
    const hk = get(e.recommend({ ...gas, run_mm: run })).kit;
    const cov = hk.lines.filter((l) => l.horizontal).reduce((n, l) => n + l.qty * (l.length_mm - joint), 0);
    assert.ok(cov >= run && cov <= 2000, `run ${run} covered by ${cov}`);
  });
  assert.match(horiz(k)[0].note, /1200 mm/);
  assert.match(horiz(k)[0].note, /by 24 mm \(20 mm per metre\)/, '20 mm per metre over 1.2 m');
  assert.equal(get(e.recommend({ ...gas, run_mm: 0 })).kit.lines.some((l) => l.horizontal), false, '0 means the appliance plugs into the tee');
  // the run takes no part in the height except for its slope: the same pipes stand up, 40 mm higher over 2000 mm of run
  assert.equal(get(e.recommend({ ...gas, run_mm: 2000 })).kit.achieved_mm - get(e.recommend({ ...gas, run_mm: 0 })).kit.achieved_mm, 40);
  // not given: 500 mm and a note
  const dflt = get(e.recommend(gas)).kit;
  assert.ok(horiz(dflt).length > 0);
  assert.ok(dflt.notes.some((n) => /taken as 500 mm/.test(n)));
  assert.ok(!k.notes.some((n) => /taken as/.test(n)));
  // above the manufacturer's 2000 mm, or not a number: ignored with a message
  const over = e.recommend({ ...gas, run_mm: 2500 });
  assert.equal(over.input.run_mm, 500);
  assert.ok(over.input_issues.some((i) => /2500/.test(i.message) && /2000/.test(i.message)));
  assert.equal(e.recommend({ ...gas, run_mm: -1 }).input.run_mm, 500);
  // a top outlet has no horizontal pipe, and neither has the ceramic chimney (its base takes the connection)
  assert.equal(get(e.recommend({ ...gas, connection: 'top', run_mm: 1000 })).kit.lines.some((l) => l.horizontal), false);
  const cer = e.recommend({ ...base, connection: 'back', run_mm: 1000 }).compatible.find((c) => c.system.id === 'ceramic');
  assert.equal(cer.kit.lines.some((l) => l.horizontal), false);
});

test('solid fuel under 5 m: point 63 is told to the person for pellet stoves too', () => {
  const e = engine();
  const issues = (r) => r.input_issues.map((i) => i.message);
  const pellet = e.recommend({ ...base, appliance: 'pellet_stove', height_mm: 4000 });
  assert.ok(issues(pellet).some((m) => /point 63/.test(m)), 'pellet stove at 4 m');
  assert.ok(!issues(e.recommend({ ...base, appliance: 'pellet_stove', height_mm: 5000 })).some((m) => /point 63/.test(m)));
  // the wood stove already has its own minimum of 5 m, and gets one message, not two
  const wood = issues(e.recommend({ ...base, height_mm: 4000 }));
  assert.equal(wood.length, 1);
  assert.ok(!issues(e.recommend({ ...base, appliance: 'gas_boiler', outlet_mm: 100, height_mm: 4000 })).some((m) => /point 63/.test(m)));
});

test('liner: the top clamp plate is in the parts list, once, and the other systems have none', () => {
  const e = engine();
  const r = e.recommend({ ...base, task: 'retrofit_liner', shaft_mm: 200 });
  const liner = r.compatible.find((c) => c.system.id === 'liner-316').kit;
  assert.equal(liner.lines.filter((l) => l.part_type === 'CLAMP').reduce((n, l) => n + l.qty, 0), 1);
  const cond = e.recommend({ ...base, appliance: 'gas_condensing', outlet_mm: 80, task: 'retrofit_liner', shaft_mm: 150, height_mm: 4000 });
  assert.equal(cond.compatible.find((c) => c.system.id === 'liner-316-p1').kit.lines.filter((l) => l.part_type === 'CLAMP').length, 1);
  assert.ok(!e.recommend(base).compatible.some((c) => c.kit.lines.some((l) => l.part_type === 'CLAMP')));
});

test('PP condensing flue: single-wall and white, so inside only; its declared clearance is the 20 mm of its designation', () => {
  const e = engine();
  const pp = (inp) => e.recommend({ appliance: 'gas_condensing', task: 'new_build', outlet_mm: 80, height_mm: 4000, offset_pairs: 0, priority: 'budget', ...inp });
  assert.deepEqual(pp({ location: 'inside' }).compatible.map((c) => c.system.id), ['pp-condens']);
  assert.deepEqual(pp({ location: 'outside' }).compatible, []);
  assert.ok(pp({ location: 'outside' }).rejected.find((x) => x.system.id === 'pp-condens').reasons.some((q) => q.id === 'R02'));
  const sys = require('../data/systems.json').systems.find((s) => s.id === 'pp-condens');
  assert.match(sys.designation, /O20/);
  assert.equal(sys.clearance_mm, 20);
});

test('shaft width: outside 80 to 600 mm is refused for a liner instead of being used', () => {
  const e = engine();
  const retro = { ...base, task: 'retrofit_liner' };
  [0, 79, 601, 999, NaN].forEach((w) => assert.throws(() => e.recommend({ ...retro, shaft_mm: w }), /shaft must be 80 to 600/));
  assert.doesNotThrow(() => e.recommend({ ...retro, shaft_mm: 80 }));
  assert.doesNotThrow(() => e.recommend({ ...retro, shaft_mm: 600 }));
  // a new build does not use the shaft at all
  assert.doesNotThrow(() => e.recommend({ ...base, shaft_mm: 999 }));
});

test('slope rise is worked out from the pipes that are really laid, not from the length asked for', () => {
  const e = engine();
  const r = e.recommend({ appliance: 'gas_boiler', task: 'new_build', location: 'inside', outlet_mm: 150, height_mm: 6000, offset_pairs: 0, priority: 'budget', connection: 'back', run_mm: 500 });
  const k = r.compatible.find((c) => c.system.id === 'twin-316').kit;
  const horiz = k.lines.filter((l) => l.horizontal);
  const covered = horiz.reduce((n, l) => n + l.qty * (l.length_mm - 50), 0);
  assert.ok(covered > 500, 'test set-up: more pipe is laid than was asked for');
  assert.match(horiz[0].note, new RegExp(`${covered} mm of pipe`));
  assert.match(horiz[0].note, new RegExp(`towards the chimney by ${Math.ceil(covered * 20 / 1000)} mm`));
});

test('ceramic chimney: the cleanout door in its base element gets the hatch clearance note even on a short straight flue', () => {
  const e = engine();
  const cer = (inp) => e.recommend({ ...base, ...inp }).compatible.find((c) => c.system.id === 'ceramic').kit;
  assert.ok(cer({ height_mm: 6000 }).notes.some((n) => /cleaning hatches/.test(n) && /120 kW/.test(n)));
  assert.ok(!cer({ height_mm: 6000 }).lines.some((l) => l.part_type === 'INSPECT'));
  // twin-wall systems without a hatch say nothing
});

test('a liner has no horizontal pipe, and a ceramic chimney neither: the person is told that the connecting pipe is not in the catalog', () => {
  const e = engine();
  const retro = { ...base, task: 'retrofit_liner', shaft_mm: 200, connection: 'back', run_mm: 1000 };
  const liner = e.recommend(retro).compatible.find((c) => c.system.id === 'liner-316').kit;
  assert.equal(liner.lines.some((l) => l.horizontal), false);
  assert.ok(liner.lines.some((l) => l.part_type === 'TEE'), 'the tee at the foot stays');
  assert.ok(liner.notes.some((n) => /no connecting pipe for this system/.test(n)));
  const cer = e.recommend({ ...base, connection: 'back', run_mm: 1000 }).compatible.find((c) => c.system.id === 'ceramic').kit;
  assert.ok(cer.notes.some((n) => /no connecting pipe for this system/.test(n)));
  // without a length from the person, the ceramic chimney says nothing more than that its base takes the connection
  const dflt = e.recommend({ ...base, connection: 'back' }).compatible.find((c) => c.system.id === 'ceramic').kit;
  assert.ok(!dflt.notes.some((n) => /no connecting pipe for this system/.test(n)));
});

test('offset pairs must be a whole number from 0', () => {
  const e = engine();
  [-1, 1.5, 'x'].forEach((v) => assert.throws(() => e.recommend({ ...base, offset_pairs: v }), /Offset pairs/));
  assert.doesNotThrow(() => e.recommend({ ...base, offset_pairs: 0 }));
});

test('the 200 mm tolerance of the height holds, or the shortest pipe sets the limit: the ceramic chimney at 5300 mm', () => {
  const k = engine().recommend({ ...base, height_mm: 5300, appliance: 'gas_boiler', outlet_mm: 150 }).compatible.find((c) => c.system.id === 'ceramic');
  assert.ok(k, 'the ceramic chimney must be offered at 5300 mm');
  assert.equal(k.kit.achieved_mm, 5545, 'the nearest combination of ceramic pipes above 5300 mm, counted from the branch of the base element');
});

test('offset pairs and the numbers of the form must be finite: Infinity is refused like any other bad value', () => {
  const e = engine();
  [Infinity, -Infinity, NaN].forEach((v) => assert.throws(() => e.recommend({ ...base, offset_pairs: v }), /Offset pairs/));
  assert.throws(() => e.recommend({ ...base, height_mm: Infinity }), /Height/);
  assert.throws(() => e.recommend({ ...base, outlet_mm: Infinity }), /Outlet/);
});

test('no "no connecting pipe" note for a liner when the person asked for no horizontal run (0 mm)', () => {
  const e = engine();
  const note = (run) => {
    const r = e.recommend({ ...base, task: 'retrofit_liner', shaft_mm: 250, connection: 'back', run_mm: run });
    return r.compatible.find((c) => c.system.id === 'liner-316').kit.notes.some((n) => /connecting pipe/.test(n));
  };
  assert.equal(note(0), false);
  assert.equal(note(500), true);
});

test('the ceramic base element has a cleanout door: a tall straight chimney needs no second access', () => {
  const e = engine();
  const cer = (extra) => e.recommend({ ...base, appliance: 'gas_boiler', outlet_mm: 150, height_mm: 8000, ...extra }).compatible.find((c) => c.system.id === 'ceramic');
  const hasInspect = (k) => k.kit.lines.some((l) => l.part_type === 'INSPECT');
  assert.equal(hasInspect(cer({})), false);
  // the twin-wall chimney of the same height has no hatch at its foot and gets the inspection tee
  const twin = e.recommend({ ...base, appliance: 'gas_boiler', outlet_mm: 150, height_mm: 8000 }).compatible.find((c) => c.system.id === 'twin-316');
  assert.equal(hasInspect(twin), true);
});

test('a catalog row whose part_type or system_id is a built-in property name does not break the engine', () => {
  const cat = JSON.parse(JSON.stringify(require('../data/catalog.json')));
  ['constructor', '__proto__', 'toString'].forEach((name) => {
    cat.items[5].part_type = name;
    cat.items[6].system_id = name;
    const e = createEngine({ systems: require('../data/systems.json'), rules: require('../data/rules.json'), catalog: cat });
    assert.doesNotThrow(() => e.recommend(base), name);
  });
});

// ---- the flue diameter can be chosen ----------------------------------------------------------------

test('without a choice the smallest allowed flue diameter is used, as before', () => {
  const r = engine().recommend(base);
  assert.equal(r.input.flue_mm, null);
  assert.equal(r.compatible.find((c) => c.system.id === 'twin-316').diameter, 150);
  assert.ok(r.compatible.find((c) => c.system.id === 'twin-316').why.some((w) => /Ø150 mm fits/.test(w.text)));
});

test('a chosen diameter is used exactly, and a system that is not made in it is ruled out with the sizes it has', () => {
  const e = engine();
  const r = e.recommend({ ...base, flue_mm: 180 });
  assert.equal(r.input.flue_mm, 180);
  r.compatible.forEach((c) => assert.equal(c.diameter, 180));
  assert.ok(ids(r).includes('twin-316'));
  assert.ok(r.compatible.find((c) => c.system.id === 'twin-316').why.some((w) => /Ø180 mm, the size you chose/.test(w.text)));
  // the ceramic system has a Ø160 and a Ø180: a choice of Ø160 leaves out twin-316, which has no Ø160
  const r160 = e.recommend({ ...base, flue_mm: 160 });
  assert.deepEqual(ids(r160), ['ceramic']);
  const why = r160.rejected.find((x) => x.system.id === 'twin-316').reasons.find((q) => q.id === 'R08');
  assert.match(why.text, /Not made in Ø160 mm/);
  assert.match(why.text, /Ø150 mm, Ø180 mm/);
});

test('a chosen diameter outside what the form allows is ignored with a note, and the automatic choice is used', () => {
  const e = engine();
  [140, 190, 0, -150, 'wide'].forEach((v) => {
    const r = e.recommend({ ...base, flue_mm: v });
    assert.equal(r.input.flue_mm, null, String(v));
    assert.ok(r.input_issues.some((i) => /not possible here/.test(i.message)), String(v));
    assert.equal(r.compatible.find((c) => c.system.id === 'twin-316').diameter, 150);
  });
  // empty values mean "no choice" and say nothing
  [undefined, null, ''].forEach((v) => assert.equal(e.recommend({ ...base, flue_mm: v }).input_issues.length, 0));
});

test('the sizes offered for choice are the sizes of all systems inside the allowed range', () => {
  const e = engine();
  assert.deepEqual(e.flueOptions('wood_stove', 150).map((o) => o.mm), [150, 155, 160, 180]);
  assert.deepEqual(e.flueOptions('wood_stove', 150).find((o) => o.mm === 160).systems, ['ceramic']);
  // never narrower than the legal minimum of the appliance, never more than 30 mm wider than the outlet
  assert.deepEqual(e.flueOptions('open_fireplace', 200).map((o) => o.mm).filter((d) => d < 200 || d > 230), []);
  assert.deepEqual(e.flueOptions('nothing', 150), []);
  assert.deepEqual(e.flueOptions('wood_stove', 'x'), []);
});

test('a chosen diameter decides the fit in the existing shaft', () => {
  const e = engine();
  const retro = { ...base, task: 'retrofit_liner', shaft_mm: 185 };
  assert.ok(ids(e.recommend(retro)).includes('liner-316'));
  const wide = e.recommend({ ...retro, flue_mm: 180 });
  assert.ok(!ids(wide).includes('liner-316'));
  assert.ok(rejectedIds(wide, 'liner-316').includes('R09'));
});

// ---- the existing channel: rectangular, square or round ---------------------------------------------

test('a rectangular channel is judged by its narrower side, in either order', () => {
  const e = engine();
  const retro = { ...base, task: 'retrofit_liner' };
  assert.ok(ids(e.recommend({ ...retro, shaft_mm: 300, shaft_depth_mm: 260 })).includes('liner-316'));
  const narrow = e.recommend({ ...retro, shaft_mm: 400, shaft_depth_mm: 150 });
  assert.ok(!ids(narrow).includes('liner-316'));
  assert.ok(rejectedIds(narrow, 'liner-316').includes('R09'));
  assert.deepEqual(ids(e.recommend({ ...retro, shaft_mm: 150, shaft_depth_mm: 400 })), ids(narrow));
  const text = narrow.rejected.find((x) => x.system.id === 'liner-316').reasons.find((q) => q.id === 'R09').text;
  assert.match(text, /400 × 150 mm/);
  assert.match(text, /narrowest inside size is 150 mm/);
});

test('no depth means a square channel, and a round one takes its diameter and ignores any depth', () => {
  const e = engine();
  const retro = { ...base, task: 'retrofit_liner' };
  const square = e.recommend({ ...retro, shaft_mm: 200 });
  assert.equal(square.input.shaft_depth_mm, 200);
  assert.match(square.compatible.find((c) => c.system.id === 'liner-316').why.find((w) => w.id === 'R09').text, /square, 200 mm/);
  const round = e.recommend({ ...retro, shaft_mm: 200, shaft_shape: 'round', shaft_depth_mm: 100 });
  assert.equal(round.input.shaft_depth_mm, 200);
  assert.deepEqual(ids(round), ids(square));
  assert.match(round.compatible.find((c) => c.system.id === 'liner-316').why.find((w) => w.id === 'R09').text, /round, Ø200 mm/);
});

test('the depth of the channel is checked like its width, for a liner only', () => {
  const e = engine();
  const retro = { ...base, task: 'retrofit_liner', shaft_mm: 200 };
  [0, 79, 601, NaN, 'deep'].forEach((v) => assert.throws(() => e.recommend({ ...retro, shaft_depth_mm: v }), /shaft depth must be 80 to 600/, String(v)));
  assert.doesNotThrow(() => e.recommend({ ...retro, shaft_depth_mm: 80 }));
  assert.doesNotThrow(() => e.recommend({ ...retro, shaft_depth_mm: 600 }));
  // a round channel has no depth, and a new build does not use the channel
  assert.doesNotThrow(() => e.recommend({ ...retro, shaft_shape: 'round', shaft_depth_mm: 5 }));
  assert.doesNotThrow(() => e.recommend({ ...base, shaft_depth_mm: 5 }));
  assert.throws(() => e.recommend({ ...retro, shaft_shape: 'oval' }), /Unknown shaft shape: oval/);
  assert.doesNotThrow(() => e.recommend({ ...base, shaft_shape: 'oval' }));
});

// ---- offsets are counted in offsets, and each is two elbows -------------------------------------------

test('an offset is two 45 degree elbows: the parts list, the rule text and the note say so', () => {
  const e = engine();
  [1, 2].forEach((n) => {
    const r = e.recommend({ ...base, offset_pairs: n });
    const k = r.compatible.find((c) => c.system.id === 'twin-316');
    const elbows = k.kit.lines.find((l) => l.part_type === 'ELBOW45');
    assert.equal(elbows.qty, 2 * n);
    assert.match(elbows.note, new RegExp(`^${n} offset\\(s\\), two 45° elbows each`));
    assert.match(k.why.find((w) => w.id === 'R10').text, new RegExp(`fine: ${n} \\(${2 * n} elbows at 45°\\)`));
  });
  const three = e.recommend({ ...base, offset_pairs: 3 });
  assert.match(three.rejected.find((x) => x.system.id === 'twin-316').reasons.find((q) => q.id === 'R10').text, /3 offset\(s\) \(6 elbows at 45°\).*at most 2/);
});

// ---- a single-wall pipe in an existing masonry chimney is carried by the masonry ---------------------------

test('PP condensing pipe in an existing chimney: no free-standing fixings, and it says why', () => {
  const e = engine();
  const gas = { ...base, appliance: 'gas_condensing', outlet_mm: 80, shaft_mm: 150, height_mm: 4000 };
  const kit = (input) => e.recommend(input).compatible.find((c) => c.system.id === 'pp-condens').kit;
  const types = (k) => k.lines.map((l) => l.part_type);
  const retro = kit({ ...gas, task: 'retrofit_liner' });
  ['BRACKET', 'PLATE', 'JOIST', 'COLLAR', 'BRACE', 'FLASH'].forEach((t) => assert.ok(!types(retro).includes(t), t));
  ['START', 'PIPE', 'DRAIN', 'BASE', 'CAP'].forEach((t) => assert.ok(types(retro).includes(t), t));
  assert.ok(retro.notes.some((n) => /existing masonry chimney.*no wall brackets/.test(n)));
  // a new build keeps the free-standing set
  const fresh = kit({ ...gas, task: 'new_build' });
  ['BRACKET', 'PLATE', 'JOIST', 'COLLAR', 'FLASH'].forEach((t) => assert.ok(types(fresh).includes(t), t));
  assert.ok(!fresh.notes.some((n) => /existing masonry chimney/.test(n)));
  assert.ok(retro.total < fresh.total);
});

const catalogHas = (system, type) => load('catalog.json').items.some((i) => i.system_id === system && i.part_type === type);

test('a liner keeps its own kit in an existing chimney, with no masonry note', () => {
  const r = engine().recommend({ ...base, appliance: 'gas_condensing', outlet_mm: 80, task: 'retrofit_liner', shaft_mm: 150, height_mm: 4000 });
  const liner = r.compatible.find((c) => c.system.id === 'liner-316-p1').kit;
  const types = liner.lines.map((l) => l.part_type);
  ['SUPPORT', 'CLAMP', 'CAP'].forEach((t) => assert.ok(types.includes(t), t));
  // the existing chimney has its own roof passage, so a liner has no roof flashing, and the catalog has none for it
  assert.ok(!types.includes('FLASH'));
  assert.ok(!catalogHas('liner-316', 'FLASH') && catalogHas('twin-316', 'FLASH'));
  assert.ok(!liner.notes.some((n) => /existing masonry chimney.*no wall brackets/.test(n)));
});

// ---- the liner is rigid and sectional ----------------------------------------------------------------------

test('a liner is a set of rigid sections with no base support; other systems keep theirs', () => {
  const e = engine();
  const gas = { ...base, appliance: 'gas_condensing', outlet_mm: 80 };
  const liners = load('systems.json').systems.filter((s) => s.element === 'liner');
  assert.strictEqual(liners.length, 2);
  // the wall thickness in the designation is that of a rigid pipe (0.4 mm and up), not of a flexible foil
  liners.forEach((s) => assert.ok(s.designation.includes(' L50040 '), s.id));   // 316L, 0.4 mm: the declared wall for these diameters
  liners.forEach((s) => assert.doesNotMatch(s.family, /flexible/i));
  assert.ok(!catalogHas('liner-316', 'BASE'));
  let seen = 0;
  ['top', 'back'].forEach((connection) => {
    [base, gas].forEach((input) => {
      const r = e.recommend({ ...input, task: 'retrofit_liner', shaft_mm: 270, height_mm: 6000, connection });
      r.compatible.filter((c) => c.system.element === 'liner').forEach((c) => {
        seen++;
        const types = c.kit.lines.map((l) => l.part_type);
        assert.ok(!types.includes('BASE'), c.system.id);
        assert.ok(types.includes('CLAMP') && types.includes('PIPE'), c.system.id);
      });
    });
  });
  assert.ok(seen >= 4, 'liner kits checked: ' + seen);
  const fresh = e.recommend({ ...base, height_mm: 6000 }).compatible;
  assert.ok(fresh.length && fresh.every((c) => c.kit.lines.some((l) => l.part_type === 'BASE')));
});

// ---- cleaning and condensate: there has to be a way in and a way out ----------------------------------------
test('side connection: a cleaning section under the tee is the door and the drain, and adds no height', () => {
  const e = engine();
  const kitOf = (input, id) => e.recommend(input).compatible.find((c) => c.system.id === id).kit;
  const types = (k) => k.lines.map((l) => l.part_type);
  const gas = { ...base, appliance: 'gas_condensing', outlet_mm: 80, task: 'retrofit_liner', shaft_mm: 270 };
  const side = kitOf({ ...gas, connection: 'back' }, 'liner-316-p1');
  assert.ok(types(side).includes('CLEAN') && !types(side).includes('DRAIN'), 'condensate leaves from below the tee, not from a tee above it');
  const straight = kitOf(gas, 'liner-316-p1');
  assert.ok(types(straight).includes('DRAIN') && !types(straight).includes('CLEAN'));
  // the section hangs below the connection: the reported height is that of the tee, the cap and the pipes
  const pipe = side.lines.filter((l) => l.part_type === 'PIPE').reduce((n, l) => n + l.qty * (l.length_mm - 40), 0);
  const len = (t) => side.lines.find((l) => l.part_type === t).length_mm;
  assert.equal(side.achieved_mm, len('TEE') / 2 + len('CAP') + pipe);
  assert.ok(len('CLEAN') > 0);
});

test('a back or side outlet: the height is measured from the axis of the branch', () => {
  const e = engine();
  const kit = (connection) => e.recommend({ ...base, height_mm: 6000, connection }).compatible.find((c) => c.system.id === 'twin-316').kit;
  const side = kit('back'), top = kit('top');
  assert.equal(side.below_axis_mm, 175, 'half of the 350 mm tee is under the axis');
  assert.equal(top.below_axis_mm, 0);
  assert.ok(Math.abs(side.delta_mm) <= 200, 'the height asked for is reached from the axis, not from the bottom of the tee');
  // brackets: counted from the lower support, which is under the tee stub and the cleaning section
  const clean = side.lines.find((l) => l.part_type === 'CLEAN').length_mm;
  const p = side.support.positions_mm;
  assert.ok(p.length && p[0] + side.below_axis_mm + clean <= side.support.spacing_mm);
});

test('the plug of the bottom outlet is mentioned in every kit that burns dry, with a cleaning section or with a collector', () => {
  const e = engine();
  for (const connection of ['top', 'back']) {
    const r = e.recommend({ ...base, connection }).compatible.find((c) => c.system.id === 'twin-316');
    assert.ok(r.kit.notes.some((n) => /closed tight with the plug/.test(n)), connection);
  }
  const wet = e.recommend({ ...base, appliance: 'gas_condensing', outlet_mm: 80, task: 'retrofit_liner', shaft_mm: 270, connection: 'back' }).compatible[0];
  assert.ok(!wet.kit.notes.some((n) => /closed tight with the plug/.test(n)), 'a condensing appliance drains through a trap');
});

test('the notes say what is done on site', () => {
  const e = engine();
  const notes = (input, id) => e.recommend(input).compatible.find((c) => c.system.id === id).kit.notes.join(' | ');
  const wood = { ...base, task: 'retrofit_liner', shaft_mm: 270 };
  const side = notes({ ...wood, connection: 'back' }, 'liner-316');
  assert.match(side, /600 mm above the floor/);
  assert.match(side, /soot door/);
  assert.match(side, /closed tight with the plug/, 'the cleaning section has an outlet too');
  assert.doesNotMatch(side, /siphon|damper/);
  const straight = notes(wood, 'liner-316');
  assert.match(straight, /soot door/);
  assert.match(straight, /closed tight with the plug/);
  assert.match(straight, /damper/);
  assert.match(straight, /does not hold soot/);
  assert.doesNotMatch(straight, /siphon|overpressure/);
  const condensing = notes({ ...base, appliance: 'gas_condensing', outlet_mm: 80 }, 'pp-condens');
  assert.match(condensing, /siphon/);
  assert.match(condensing, /overpressure is an assumption/);
  assert.doesNotMatch(condensing, /closed tight with the plug|damper/);
  assert.doesNotMatch(notes({ ...base, connection: 'back' }, 'twin-316'), /soot door|collector/);
});

test('straight connection: a condensate collector and above it a cleaning door in every kit, in both liner modes', () => {
  const e = engine();
  const types = (input, id) => e.recommend(input).compatible.find((c) => c.system.id === id).kit.lines.map((l) => l.part_type);
  const dry = { ...base, task: 'retrofit_liner', shaft_mm: 270, height_mm: 6000 };
  const wet = { ...dry, appliance: 'gas_condensing', outlet_mm: 80 };
  [[dry, 'liner-316'], [wet, 'liner-316-p1'], [{ ...base, height_mm: 6000 }, 'twin-316'], [{ ...wet, task: 'new_build' }, 'pp-condens']].forEach(([input, id]) => {
    const straight = types(input, id);
    assert.ok(straight.includes('DRAIN') && straight.includes('INSPECT') && !straight.includes('CLEAN'), id);
    assert.ok(straight.indexOf('DRAIN') < straight.indexOf('INSPECT'), 'the collector is below the door: ' + id);
    const side = types({ ...input, connection: 'back' }, id);
    assert.ok(side.includes('CLEAN') && !side.includes('DRAIN') && !side.includes('INSPECT'), 'under the tee one section does both: ' + id);
  });
  // the ceramic chimney has its own door and drain in the base element
  const cer = types({ ...base, height_mm: 6000 }, 'ceramic');
  assert.ok(!cer.includes('DRAIN') && !cer.includes('INSPECT'));
  // both parts have a height and take the place of pipe
  const k = e.recommend(dry).compatible.find((c) => c.system.id === 'liner-316').kit;
  assert.ok(k.lines.find((l) => l.part_type === 'DRAIN').length_mm > 0);
  assert.ok(Math.abs(k.achieved_mm - 6000) <= 200, String(k.achieved_mm));
});

// --- physical sense: cases that were once accepted although they could not be built ---

test('facade: the appliance is indoors, so every kit goes through the wall into a tee', () => {
  const e = engine();
  const top = e.recommend({ ...base, location: 'outside' }).compatible.find((c) => c.system.id === 'twin-316').kit;
  const n = (k, t) => k.lines.filter((l) => l.part_type === t).reduce((a, l) => a + l.qty, 0);
  assert.equal(n(top, 'TEE'), 1);
  assert.equal(n(top, 'CLEAN'), 1);
  assert.equal(n(top, 'ELBOW45'), 2);
  assert.equal(n(top, 'START'), 0);
  assert.ok(top.lines.some((l) => l.horizontal), 'a pipe goes through the wall');
  assert.equal(top.rise_mm, 300);
  const back = e.recommend({ ...base, location: 'outside', connection: 'back', run_mm: 0, wall_gap_mm: 800 });
  assert.equal(back.input.run_mm, 1200, 'the wall, the gap and half of the 200 mm casing');
  assert.ok(back.input_issues.some((i) => /cannot reach through the wall/.test(i.message)));
  assert.ok(back.compatible[0].kit.lines.some((l) => l.horizontal));
});

test('roof: a flue ending under the covering or towering far above it is refused', () => {
  const e = engine();
  const roof = { kind: 'flat', surface_height_mm: 2500 };
  assert.ok(rejectedIds(e.recommend({ ...base, height_mm: 14000, roof }), 'twin-316').includes('R18'));
  assert.ok(rejectedIds(e.recommend({ ...base, height_mm: 5000, roof: { kind: 'flat', surface_height_mm: 8000 } }), 'twin-316').includes('R18'));
  const ok = e.recommend({ ...base, height_mm: 5500, roof }).compatible.find((c) => c.system.id === 'twin-316').kit;
  assert.ok(ok.support.positions_mm.every((p) => p <= 2400), 'brackets only under the roof');
});

test('offsets and floors need height', () => {
  const e = engine();
  assert.ok(rejectedIds(e.recommend({ ...base, appliance: 'gas_boiler', outlet_mm: 100, height_mm: 1500, offset_pairs: 2 }), 'twin-316').includes('R10'));
  assert.ok(ids(e.recommend({ ...base, offset_pairs: 1, height_mm: 5000 })).includes('twin-316'));
  const six = e.recommend({ ...base, height_mm: 5000, floors: 6 });
  assert.equal(six.compatible.length, 0);
  assert.ok(rejectedIds(six, 'twin-316').includes('R17') && rejectedIds(six, 'ceramic').includes('R17'));
  assert.ok(ids(e.recommend({ ...base, height_mm: 6000, floors: 3 })).includes('twin-316'));
});

test('a horizontal run the pipes cannot make is reported as that, not as a catalog gap', () => {
  const r = engine().recommend({ ...base, appliance: 'gas_condensing', outlet_mm: 80, task: 'retrofit_liner', connection: 'back', run_mm: 2000 });
  const pp = r.rejected.find((x) => x.system.id === 'pp-condens');
  assert.ok(pp.reasons.some((q) => /cannot be made from these pipe lengths/.test(q.text)));
  assert.ok(!pp.reasons.some((q) => /Catalog gap/.test(q.text)));
});

test('facade with a top outlet: the elbows are shown apart, added to the horizontal total and counted in the 2000 mm', () => {
  const e = engine();
  const top = { ...base, location: 'outside', connection: 'top' };
  const get = (r) => r.compatible.find((c) => c.system.id === 'twin-316') || r.compatible[0];
  const r = e.recommend({ ...top, run_mm: 500 });
  const kit = get(r).kit;
  const run = kit.layout.inline.filter((p) => p.horizontal);
  assert.equal(run[0].from_x_mm, 300, 'the straight pipe starts where the elbows end');
  assert.equal(run[run.length - 1].to_x_mm, 950, '300 of elbows and 650 of pipe');
  const note = kit.lines.find((l) => l.horizontal).note;
  ['950 mm in all', '300 mm of it', 'straight pipe after them is 650 mm', 'taken for the calculation: 500 mm'].forEach((t) => assert.ok(note.includes(t), t + ' in: ' + note));
  // the elbows count in the limit, whatever length is asked for
  for (let asked = 400; asked <= 1700; asked += 50) {
    const k = get(e.recommend({ ...top, run_mm: asked })).kit;
    if (!k.ok) continue;
    const h = k.layout.inline.filter((p) => p.horizontal);
    assert.ok(h[h.length - 1].to_x_mm <= 2000, `run ${asked} ends at ${h[h.length - 1].to_x_mm}`);
  }
  const over = e.recommend({ ...top, run_mm: 1800 });
  assert.equal(over.compatible.length, 0, '1800 and the elbows are over 2000');
  const why = over.rejected.flatMap((x) => x.reasons).find((q) => q.id === 'R12').text;
  assert.match(why, /elbows already take 300 mm/);
  // a back outlet has no elbows: the same 1800 mm is allowed, and its note has no elbow figures
  const back = get(e.recommend({ ...top, connection: 'back', run_mm: 1800 })).kit;
  assert.ok(back.ok);
  assert.ok(!back.lines.find((l) => l.horizontal).note.includes('elbows'));
});

test('slope: the run rises to the tee where the system has a rule, and the rise is part of the height', () => {
  const e = engine();
  const back = { ...base, connection: 'back' };
  const of = (r, id) => r.compatible.find((c) => c.system.id === id).kit;
  const column = (k) => k.layout.inline.filter((p) => !p.horizontal);
  const top = (k) => column(k)[column(k).length - 1].to_mm;
  // 1000 mm asked for is one pipe of 1200 mm, which cannot be cut
  for (const [run, rise] of [[1000, 24], [2000, 40]]) {
    const k = of(e.recommend({ ...back, run_mm: run }), 'twin-316');
    const pieces = k.layout.inline.filter((p) => p.horizontal);
    assert.equal(k.slope_mm, rise);
    assert.equal(pieces[0].from_mm, 0, 'it leaves the appliance at the outlet');
    assert.equal(pieces[pieces.length - 1].to_mm, rise, 'and meets the tee higher');
    pieces.forEach((p, i) => {
      assert.ok(Math.abs((p.to_mm - p.from_mm) - (p.to_x_mm - p.from_x_mm) * 0.02) <= 1, 'one slope all along');
      if (i) assert.equal(p.from_mm, pieces[i - 1].to_mm, 'no step at a joint');
    });
    assert.equal(column(k)[0].inlet_mm, rise, 'the tee axis is where the pipe ends');
    // the appliance outlet stays the zero: the reach still covers the height asked for and the plan ends at it
    assert.ok(k.achieved_mm >= back.height_mm);
    assert.equal(top(k), k.achieved_mm);
  }
  // no straight pipe, no rise
  assert.equal(of(e.recommend({ ...back, run_mm: 0 }), 'twin-316').slope_mm, 0);
  // facade, top outlet: the elbows stay as they are and only the straight pipe after them rises
  const f = of(e.recommend({ ...base, location: 'outside', run_mm: 500 }), 'twin-316');
  const elbows = f.layout.inline.filter((p) => p.part_type === 'ELBOW45');
  assert.equal(elbows[1].to_mm, 300);
  assert.equal(f.rise_mm, 300);
  assert.equal(f.slope_mm, 13);
  assert.equal(column(f).find((p) => p.part_type === 'TEE').inlet_mm, 313);
  // the direction is an assumption for the insulated systems and the note says so; the pipe falls towards the appliance, so no condensate claim about the tee
  const note = f.lines.find((l) => l.horizontal).note;
  assert.match(note, /direction is this project's assumption/);
  assert.doesNotMatch(note, /condensate/);
  // a system the manuals say nothing about is drawn level and says so
  const pp = of(e.recommend({ appliance: 'gas_condensing', task: 'new_build', location: 'inside', connection: 'back', outlet_mm: 80, height_mm: 6000, offset_pairs: 0, priority: 'budget', run_mm: 1000 }), 'pp-condens');
  assert.equal(pp.slope_mm, 0);
  assert.ok(pp.layout.inline.filter((p) => p.horizontal).every((p) => p.from_mm === 0 && p.to_mm === 0));
  assert.match(pp.lines.find((l) => l.horizontal).note, /appliance's instructions/);
});

test('a small gap to the wall is warned about according to what the wall is, and changes no part', () => {
  const e = engine();
  const ask = (wall_gap_mm, wall_material) => e.recommend({ ...base, connection: 'back', height_mm: 5000, wall_gap_mm, wall_material }).compatible.find((c) => c.system.id === 'twin-316');
  const gapWarning = (c) => c.warnings.find((w) => w.id === 'R19');
  assert.match(gapWarning(ask(50, 'combustible')).text, /wall is combustible/);
  assert.match(gapWarning(ask(74)).text, /depends on what the wall is made of/);
  assert.match(gapWarning(ask(50, 'brickish')).text, /depends on what the wall is made of/);
  assert.match(gapWarning(ask(50, 'non_combustible')).text, /does not show that the arrangement is safe/);
  assert.equal(gapWarning(ask(75, 'combustible')), undefined);
  assert.equal(gapWarning(ask(100)), undefined);
  assert.deepEqual(ask(50, 'combustible').kit.lines, ask(50, 'non_combustible').kit.lines);
  const trimmed = (c) => c.kit.notes.some((n) => /has to be cut to fit/.test(n));
  assert.deepEqual([50, 75, 99, 100].map((gap) => trimmed(ask(gap))), [true, true, true, false]);
});

test('a base element that takes the connection in its side is tall enough for an inlet as wide as its flue', () => {
  const systems = load('systems.json').systems.filter((s) => s.start_has_hatch && !s.side_tee);
  assert.ok(systems.length);
  const items = load('catalog.json').items;
  systems.forEach((s) => s.diameters_mm.forEach((d) => {
    const start = items.find((i) => i.system_id === s.id && i.part_type === 'START' && i.diameter_mm === d);
    assert.ok(start.length_mm / 2 > d / 2, start.sku + ': the inlet reaches ' + d / 2 + ' mm from the middle, the element ' + start.length_mm / 2);
  }));
});
