'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validate, eanOk } = require('../src/validate');
const systems = require('../data/systems.json');
const clean = require('../data/catalog.json');
const dirty = require('../data/catalog.dirty.json');

test('eanOk accepts valid EAN-13 and rejects bad ones', () => {
  assert.ok(eanOk('4006381333931'));
  assert.ok(!eanOk('4006381333932'));
  assert.ok(!eanOk('400638133393'));
  assert.ok(!eanOk(''));
});

test('the generated catalog is clean', () => {
  const r = validate(clean, systems);
  assert.deepEqual(r.issues, []);
  assert.equal(r.stats.items, clean.items.length);
});

test('the dirty catalog trips every check exactly once', () => {
  const r = validate(dirty, systems);
  const counts = {};
  r.issues.forEach((i) => { counts[i.code] = (counts[i.code] || 0) + 1; });
  const expected = ['E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07', 'E08', 'E09', 'E10', 'E11', 'E12', 'E13', 'W01', 'W02', 'W03'];
  assert.deepEqual(Object.keys(counts).sort(), expected);
  expected.forEach((c) => assert.equal(counts[c], 1, c + ' should be reported once'));
  assert.equal(r.stats.errors, 13);
  assert.equal(r.stats.warnings, 3);
});

test('issues name the offending SKU', () => {
  const r = validate(dirty, systems);
  const by = (code) => r.issues.find((i) => i.code === code);
  assert.equal(by('E04').sku, 'TT-BRACKET-150-R50');
  assert.equal(by('E07').sku, 'TT-PIPE-150-1000');
  assert.match(by('E08').message, /Ceramic Block Ø160: CAP/);
});

test('a row filed under a liner mode instead of the system that owns the parts is an error (E05)', () => {
  const rows = JSON.parse(JSON.stringify(clean));
  rows.items.find((i) => i.sku === 'LN-CAP-100').system_id = 'liner-316-p1';
  const r = validate(rows, systems);
  assert.ok(r.issues.some((i) => i.code === 'E05' && /mode that shares the parts of "liner-316"/.test(i.message)));
});

test('removing a liner drain tee is a coverage gap for the liner, because the condensing mode needs it (E08)', () => {
  const rows = JSON.parse(JSON.stringify(clean));
  rows.items = rows.items.filter((i) => i.sku !== 'LN-DRAIN-80');
  const r = validate(rows, systems);
  assert.ok(r.issues.some((i) => i.code === 'E08' && /DRAIN/.test(i.message)));
});

// ---- variants: ranges must be usable (E11) and tile the measurement (E12) -------------------
const mutate = (fn) => { const c = JSON.parse(JSON.stringify(clean)); fn(c.items, (sku) => c.items.find((i) => i.sku === sku)); return c; };
const codesOf = (c) => [...new Set(validate(c, systems).issues.map((i) => i.code))].sort();

test('variant ranges: every way of getting one wrong is reported by E11 or E12, and only those', () => {
  const cases = {
    'range runs backwards': [(it, get) => { get('TT-FLASH-150-P20').range_min = 40; }, ['E11', 'E12']],
    'range missing': [(it, get) => { get('TT-FLASH-150-P20').range_min = null; }, ['E11', 'E12']],
    'range blank text': [(it, get) => { get('TT-FLASH-150-P20').range_max = ' '; }, ['E11', 'E12']],
    'range written as text': [(it, get) => { get('TT-FLASH-150-P20').range_min = '20'; }, ['E11', 'E12']],
    'range outside the measurement': [(it, get) => { get('TT-BRACKET-150-R550').range_max = 900; }, ['E11', 'E12']],
    'a variant removed': [(it) => { it.splice(it.findIndex((i) => i.sku === 'TT-FLASH-130-P5'), 1); }, ['E12']],
    'the first variant removed': [(it) => { it.splice(it.findIndex((i) => i.sku === 'TT-BRACKET-130-R50'), 1); }, ['E12']],
    'the last variant removed': [(it) => { it.splice(it.findIndex((i) => i.sku === 'TT-FLASH-130-P35'), 1); }, ['E12']],
    'two variants overlap': [(it, get) => { get('TT-FLASH-150-P5').range_min = 3; }, ['E12']],
    'a hole between two variants': [(it, get) => { get('TT-FLASH-150-P20').range_min = 25; }, ['E12']],
    'a range on a part that has no variants is not checked': [(it, get) => { get('TT-CAP-150').range_min = 'x'; }, []]
  };
  Object.keys(cases).forEach((name) => {
    const [fn, expected] = cases[name];
    assert.deepEqual(codesOf(mutate(fn)), expected, name);
  });
});

test('E12 says where the gap is, in the unit of the measurement', () => {
  const r = validate(mutate((it) => { it.splice(it.findIndex((i) => i.sku === 'TT-FLASH-130-P5'), 1); }), systems);
  assert.equal(r.issues.length, 1);
  assert.deepEqual(r.issues[0].vars, { system: 'Fluewise Twin 316L', d: 130, type: 'FLASH', from: 5, to: 20, unit: '°' });
  assert.match(r.issues[0].message, /Ø130: FLASH has no variant for 5–20°/);
  const g = validate(mutate((it) => { it.splice(it.findIndex((i) => i.sku === 'TT-BRACKET-130-R150'), 1); }), systems);
  assert.match(g.issues[0].message, /BRACKET has no variant for 150–250 mm/);
});

test('price and weight must be real positive numbers: text, zero, negative and infinity are errors (E04)', () => {
  const cap = () => clean.items.find((i) => i.sku === 'TT-CAP-150');
  const run = (patch) => validate({ ...clean, items: clean.items.map((i) => (i === cap() ? { ...i, ...patch } : i)) }, systems).issues.filter((x) => x.code === 'E04');
  assert.equal(run({}).length, 0);
  [['price_eur', '12.50', 'bad_price'], ['price_eur', -1, 'bad_price'], ['price_eur', Infinity, 'bad_price'], ['price_eur', 'abc', 'bad_price'],
   ['weight_kg', 0, 'bad_weight'], ['weight_kg', -1, 'bad_weight'], ['weight_kg', 'abc', 'bad_weight'], ['weight_kg', '1.2', 'bad_weight']].forEach(([f, v, key]) => {
    const found = run({ [f]: v });
    assert.equal(found.length, 1, f + ' ' + v);
    assert.equal(found[0].key, key);
  });
});

test('two rows for the same part under different SKUs are an error, and the order of the rows must not decide the price (E13)', () => {
  const orig = clean.items.find((i) => i.sku === 'TT-PIPE-150-1000');
  const twin = { ...orig, sku: 'TT-PIPE-150-1000-B', ean: '2000000009957', price_eur: orig.price_eur + 5 };
  const r = validate({ ...clean, items: clean.items.concat([twin]) }, systems);
  const e13 = r.issues.filter((x) => x.code === 'E13');
  assert.equal(e13.length, 1);
  assert.equal(e13[0].sku, 'TT-PIPE-150-1000-B');
  assert.match(e13[0].message, /TT-PIPE-150-1000/);
  // a different length, or another variant range, is another part
  const longer = { ...orig, sku: 'TT-PIPE-150-7', ean: '2000000009940', length_mm: orig.length_mm + 1 };
  assert.equal(validate({ ...clean, items: clean.items.concat([longer]) }, systems).issues.filter((x) => x.code === 'E13').length, 0);
  // a row pasted twice is the duplicate SKU (E02) and nothing more
  const pasted = validate({ ...clean, items: clean.items.concat([{ ...orig }]) }, systems).issues;
  assert.equal(pasted.filter((x) => x.code === 'E13').length, 0);
  assert.equal(pasted.filter((x) => x.code === 'E02').length, 1);
});

test('a length must be a whole number of millimetres: text, fractions and the wrong type are errors (E09), for every part with a length', () => {
  const run = (sku, v) => validate({ ...clean, items: clean.items.map((i) => (i.sku === sku ? { ...i, length_mm: v } : i)) }, systems).issues.filter((x) => x.code === 'E09');
  ['TT-PIPE-150-1000', 'TT-START-150', 'TT-CAP-150', 'TT-TEEH-150', 'TT-INSPECT-150'].forEach((sku) => {
    assert.ok(clean.items.some((i) => i.sku === sku), 'catalog has ' + sku);
    assert.equal(run(sku, clean.items.find((i) => i.sku === sku).length_mm).length, 0, sku);
    ['abc', '1000', 1000.5, NaN, Infinity, 0, -5, 100000].forEach((v) => assert.equal(run(sku, v).length, 1, sku + ' ' + v));
  });
});

test('ids that are also built-in property names (__proto__, constructor, toString) are ordinary unknown values', () => {
  ['__proto__', 'constructor', 'toString', 'hasOwnProperty'].forEach((name) => {
    const cat = JSON.parse(JSON.stringify(clean));
    cat.items[5].system_id = name;
    cat.items[6].part_type = name;
    cat.items[0].sku = name; // the first row with this SKU is not a duplicate
    cat.items[1].ean = name;
    const r = validate(cat, systems);
    assert.ok(r.issues.some((i) => i.code === 'E05' && i.vars.system === name), name + ' as a system');
    assert.ok(!r.issues.some((i) => i.code === 'E02'), name + ' as a first SKU');
    assert.ok(!r.issues.some((i) => i.code === 'E10'), name + ' as a first EAN');
    assert.ok(!r.issues.some((i) => i.code === 'E11' && i.sku === cat.items[6].sku), name + ' as a part type has no variant axis');
  });
});
