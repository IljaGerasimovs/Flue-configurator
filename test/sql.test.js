'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../src/validate');

let sqlite = true;
try { require('node:sqlite'); } catch (e) { sqlite = false; }
const skip = sqlite ? false : 'node:sqlite needs Node 22.13 or newer';
const D = sqlite ? require('../scripts/db') : null;

const systems = () => D.readJson('data/systems.json');
const clean = () => D.readJson('data/catalog.json');
const dirty = () => D.readJson('data/catalog.dirty.json');

function build(catalog) {
  const db = D.open(':memory:');
  D.create(db, systems());
  D.load(db, catalog);
  return db;
}
const canon = (v) => JSON.stringify(Object.keys(v).sort().map((k) => [k, v[k]]));
const norm = (f) => [f.code, f.severity, f.sku === '(no SKU)' ? '' : f.sku, f.system_id, f.key, canon(f.vars)].join('|');
const sorted = (list) => list.map(norm).sort();

test('SQL finds the same defects as the JavaScript validator, including severity, template and values', { skip }, () => {
  [clean(), dirty()].forEach((catalog) => {
    const db = build(catalog);
    const js = V.validate(catalog, systems()).issues;
    const sql = D.findings(db);
    assert.deepEqual(sorted(sql), sorted(js));
    db.close();
  });
});

test('clean catalog: no findings, and the clean view returns every row unchanged', { skip }, () => {
  const catalog = clean();
  const db = build(catalog);
  assert.equal(D.findings(db).length, 0);
  assert.deepEqual(D.cleanRows(db), catalog.items);
  db.close();
});

test('defective catalog: 13 errors, 3 warnings, and the clean view leaves out the bad rows', { skip }, () => {
  const catalog = dirty();
  const db = build(catalog);
  const f = D.findings(db);
  assert.equal(f.filter((x) => x.severity === 'error').length, 13);
  assert.equal(f.filter((x) => x.severity === 'warning').length, 3);
  const kept = new Set(D.cleanRows(db).map((r) => r.sku));
  ['TT-BRACKET-150-R50', 'LN-FLASH-100-P20', 'TT-CAP-130-X', 'PP-BASE-90', 'TT-PIPE-200-10000'].forEach((sku) => assert.ok(!kept.has(sku), sku + ' should be left out'));
  // warnings alone do not remove a row
  assert.ok(kept.has('PP-CAP-100'));
  db.close();
});

test('a defect planted with one statement is found by exactly its check', { skip }, () => {
  const plant = (statement, code, extra) => {
    const db = build(clean());
    db.exec(statement);
    const found = D.findings(db);
    assert.deepEqual([...new Set(found.map((x) => x.code))].sort(), [code].concat(extra || []).sort(), statement);
    return { db, found };
  };
  // zero price: E04, and the row leaves the clean view
  let r = plant("UPDATE part_staging SET price_eur = 0 WHERE sku = 'TT-BRACKET-150-R50'", 'E04');
  assert.ok(!D.cleanRows(r.db).some((x) => x.sku === 'TT-BRACKET-150-R50'));
  // without that bracket the twin-316 Ø150 set is incomplete, so the whole set is held back
  assert.ok(!D.cleanRows(r.db).some((x) => x.system_id === 'twin-316' && x.diameter_mm === 150));
  r.db.close();
  // a price or weight written as text, a weight of zero, or a second row for the same part under another SKU
  r = plant("UPDATE part_staging SET price_eur = '12.50' WHERE sku = 'TT-BRACKET-150-R50'", 'E04');
  assert.equal(r.found[0].key, 'bad_price');
  r.db.close();
  r = plant("UPDATE part_staging SET weight_kg = 0 WHERE sku = 'TT-CAP-150'", 'E04');
  assert.equal(r.found[0].key, 'bad_weight');
  r.db.close();
  r = plant("UPDATE part_staging SET weight_kg = 'abc' WHERE sku = 'TT-CAP-150'", 'E04');
  assert.equal(r.found[0].key, 'bad_weight');
  r.db.close();
  r = plant("INSERT INTO part_staging (row_id, sku, ean, system_id, part_type, name, diameter_mm, length_mm, material, max_temp_c, weight_kg, price_eur) SELECT 9999, 'TT-CAP-150-B', '2000000009957', system_id, part_type, name, diameter_mm, length_mm, material, max_temp_c, weight_kg, price_eur FROM part_staging WHERE sku = 'TT-CAP-150'", 'E13');
  assert.equal(r.found[0].vars.other, 'TT-CAP-150');
  r.db.close();
  // a length that is text or fractional is E09, like one outside the range. A number written as text is not a number
  // in either validator: the row is E09 and does not fill the pipe slot, so E08 follows (the staging table keeps it as text)
  [["'abc'", ['E08']], ['1000.5', ['E08']], ["'1000'", ['E08']]].forEach(([v, extra]) => {
    r = plant(`UPDATE part_staging SET length_mm = ${v} WHERE sku = 'TT-PIPE-150-1000'`, 'E09', extra);
    assert.equal(r.found.find((x) => x.code === 'E09').key, 'bad_length', v);
    r.db.close();
  });
  // a missing rain cap is a coverage gap for that diameter only
  r = plant("DELETE FROM part_staging WHERE sku = 'TT-CAP-180'", 'E08');
  assert.ok(r.found[0].vars.type === 'CAP' && r.found[0].vars.d === 180);
  assert.ok(D.cleanRows(r.db).some((x) => x.system_id === 'twin-316' && x.diameter_mm === 150));
  assert.ok(!D.cleanRows(r.db).some((x) => x.system_id === 'twin-316' && x.diameter_mm === 180));
  r.db.close();
  // a wrong check digit
  r = plant("UPDATE part_staging SET ean = '2000000000328' WHERE sku = 'TT-PIPE-150-1000'", 'E03');
  r.db.close();
  // a temperature rating that disagrees with the system
  r = plant("UPDATE part_staging SET max_temp_c = 400 WHERE sku = 'TT-CAP-150'", 'E07');
  r.db.close();
  // a double space in a name is only a warning, and the row stays
  r = plant("UPDATE part_staging SET name = 'Rain cap  Ø150' WHERE sku = 'TT-CAP-150'", 'W03');
  assert.ok(D.cleanRows(r.db).some((x) => x.sku === 'TT-CAP-150'));
  r.db.close();
});

test('the table that holds the data has no constraints, so a bad row can be loaded and reported', { skip }, () => {
  const db = D.open(':memory:');
  D.create(db, systems());
  db.exec("INSERT INTO part_staging (row_id, sku, price_eur) VALUES (1, NULL, 'abc')");
  const codes = D.findings(db).map((x) => x.code);
  assert.ok(codes.includes('E01') && codes.includes('E04'));
  db.close();
});

test('required parts in SQL match the JavaScript definition for every system', { skip }, () => {
  const db = build(clean());
  const all = systems().systems;
  all.filter((s) => !s.catalog_system).forEach((s) => {
    const sql = db.prepare('SELECT DISTINCT part_type FROM v_required_part WHERE system_id = ?').all(s.id).map((r) => r.part_type).sort();
    assert.deepEqual(sql, V.requiredTypes(s, all).slice().sort(), s.id);
  });
  db.close();
});

test('required parts also say where they are needed: a flashing only inside, brackets where the system uses them', { skip }, () => {
  const db = build(clean());
  const rows = db.prepare("SELECT part_type, location FROM v_required_part WHERE system_id = 'twin-316' AND location IS NOT NULL ORDER BY part_type, location").all().map((r) => r.part_type + ':' + r.location);
  assert.deepEqual(rows, ['BRACE:inside', 'BRACE:outside', 'BRACKET:inside', 'BRACKET:outside', 'COLLAR:inside', 'FLASH:inside', 'JOIST:inside', 'PLATE:inside', 'PLATE:outside']);
  db.close();
});

test('the check list in SQL says the same as the JavaScript one', { skip }, () => {
  const db = build(clean());
  const rows = db.prepare('SELECT code, severity, description FROM check_def ORDER BY code').all();
  assert.deepEqual(rows.map((r) => r.code), Object.keys(V.CHECKS).sort());
  rows.forEach((r) => assert.equal(r.severity, r.code[0] === 'E' ? 'error' : 'warning'));
  db.close();
});

test('variant ranges: SQL and JavaScript report the same findings for every way of getting one wrong', { skip }, () => {
  const mutate = (fn) => { const c = clean(); fn(c.items, (sku) => c.items.find((i) => i.sku === sku)); return c; };
  const cases = [
    (it, get) => { get('TT-FLASH-150-P20').range_min = 40; },
    (it, get) => { get('TT-FLASH-150-P20').range_min = null; },
    (it, get) => { get('TT-FLASH-150-P20').range_max = ' '; },
    (it, get) => { get('TT-FLASH-150-P20').range_min = '20'; },
    (it, get) => { get('TT-BRACKET-150-R550').range_max = 900; },
    (it, get) => { get('TT-BRACKET-150-R550').range_min = -1; },
    (it) => { it.splice(it.findIndex((i) => i.sku === 'TT-FLASH-130-P5'), 1); },
    (it) => { it.splice(it.findIndex((i) => i.sku === 'TT-BRACKET-130-R50'), 1); },
    (it) => { it.splice(it.findIndex((i) => i.sku === 'TT-FLASH-130-P35'), 1); },
    (it, get) => { get('TT-FLASH-150-P5').range_min = 3; },
    (it, get) => { get('TT-FLASH-150-P20').range_min = 25; },
    (it, get) => { get('TT-FLASH-150-P20').range_min = 5; get('TT-FLASH-150-P20').range_max = 20; },
    (it, get) => { get('TT-CAP-150').range_min = 'x'; },
    (it) => { it.filter((i) => i.system_id === 'liner-316' && i.part_type === 'FLASH').forEach((i) => { i.range_min = null; }); }
  ];
  cases.forEach((fn, n) => {
    const catalog = mutate(fn);
    const db = build(catalog);
    assert.deepEqual(sorted(D.findings(db)), sorted(V.validate(catalog, systems()).issues), 'case ' + n);
    db.close();
  });
});

test('clean view: a variant that is left out or leaves a gap holds back the whole set, because some roof or wall would have no part', { skip }, () => {
  const heldBack = (db, system, d) => !D.cleanRows(db).some((x) => x.system_id === system && x.diameter_mm === d);
  // zero price on one flashing: the row goes, and the set with it, as no variant is left for those roofs
  const db = build(clean());
  db.exec("UPDATE part_staging SET price_eur = 0 WHERE sku = 'TT-FLASH-150-P35'");
  assert.deepEqual([...new Set(D.findings(db).map((x) => x.code))], ['E04']);
  assert.ok(heldBack(db, 'twin-316', 150));
  assert.ok(!heldBack(db, 'twin-316', 130), 'other diameters are not affected');
  db.close();
  // a gap between two ranges: nothing is wrong with any row, the set is still held back
  const db2 = build(clean());
  db2.exec("UPDATE part_staging SET range_min = 25 WHERE sku = 'TT-FLASH-150-P20'");
  assert.deepEqual([...new Set(D.findings(db2).map((x) => x.code))], ['E12']);
  assert.ok(heldBack(db2, 'twin-316', 150));
  db2.close();
  // the clean catalog loses nothing
  const db3 = build(clean());
  assert.equal(D.cleanRows(db3).length, clean().items.length);
  db3.close();
});

// The two validators must agree on defective values of any kind, not only on the planted defects.
test('JS and SQL agree when a field holds text, blank, zero or out-of-range values instead of a number', { skip }, () => {
  const catalog = clean();
  const fields = ['sku', 'ean', 'name', 'material', 'diameter_mm', 'length_mm', 'range_min', 'range_max', 'max_temp_c', 'price_eur', 'weight_kg', 'system_id', 'part_type'];
  const values = [['\'150\'', '150'], ['\'1000\'', '1000'], ['\' 1000\'', ' 1000'], ['1000.0', 1000], ['\'1000.0\'', '1000.0'], ['\'\'', ''], ['NULL', null],
    ['\'abc\'', 'abc'], ['1000.5', 1000.5], ['-5', -5], ['0', 0], ['3001', 3001], ['49', 49], ['\'a  b\'', 'a  b'], ['\'PIPE\'', 'PIPE'], ['\'twin-316\'', 'twin-316'], ['\'__proto__\'', '__proto__'], ['\'constructor\'', 'constructor'],
    ["'a' || char(9, 9) || 'b'", 'a\t\tb'], ['char(160)', '\u00a0'], ["'x' || char(160)", 'x\u00a0'], ["'a' || char(160, 160) || 'b'", 'a\u00a0\u00a0b'],
    ["char(160) || 'x'", '\u00a0x'], ["'a' || char(65279) || 'b'", 'a\ufeffb'], ["'a' || char(8203, 8203) || 'b'", 'a\u200b\u200bb'], ["'a' || char(9, 32) || 'b'", 'a\t b']];
  const seen = new Set();
  const targets = catalog.items.filter((i) => { const k = i.system_id + i.part_type; if (seen.has(k)) return false; seen.add(k); return true; });
  let seed = 7;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  let cases = 0;
  targets.forEach((t) => fields.forEach((f) => values.forEach(([sqlValue, jsValue]) => {
    if (rnd() > 0.08) return;
    const cat = JSON.parse(JSON.stringify(catalog));
    cat.items.find((i) => i.sku === t.sku)[f] = jsValue;
    const db = build(cat);
    db.exec(`UPDATE part_staging SET ${f} = ${sqlValue} WHERE sku = '${t.sku}'`);
    assert.deepEqual(sorted(D.findings(db)), sorted(V.validate(cat, systems()).issues), `${t.sku} ${f} = ${sqlValue}`);
    db.close();
    cases++;
  })));
  assert.ok(cases > 100, 'the sample must not be empty: ' + cases);
});

test('JS and SQL agree on duplicates when the same value is a number in one row and text in another', { skip }, () => {
  ['sku', 'ean'].forEach((field) => {
    const cat = clean();
    cat.items[1][field] = 123456;
    cat.items[2][field] = '123456';
    let db = build(cat);
    assert.deepEqual(sorted(D.findings(db)), sorted(V.validate(cat, systems()).issues), field + ': number and text');
    // 123456 and '123456' are different values in both, so neither says "duplicate"
    assert.ok(!V.validate(cat, systems()).issues.some((i) => i.code === (field === 'sku' ? 'E02' : 'E10')), field);
    db.close();
    // the same number twice is a duplicate in both
    cat.items[2][field] = 123456;
    db = build(cat);
    assert.deepEqual(sorted(D.findings(db)), sorted(V.validate(cat, systems()).issues), field + ': number twice');
    assert.ok(V.validate(cat, systems()).issues.some((i) => i.code === (field === 'sku' ? 'E02' : 'E10')), field);
    db.close();
  });
});

test('JS and SQL agree when the first row of a duplicate has no SKU', { skip }, () => {
  [null, '', undefined, ' ', '\u00a0'].forEach((blank) => {
    // same EAN, the first row without a SKU
    let cat = clean();
    cat.items[1].sku = blank;
    cat.items[2].ean = cat.items[1].ean;
    let db = build(cat);
    assert.deepEqual(sorted(D.findings(db)), sorted(V.validate(cat, systems()).issues), 'E10 after a blank SKU: ' + JSON.stringify(blank));
    db.close();
    // the same part twice, the first row without a SKU
    cat = clean();
    const first = cat.items[1];
    first.sku = blank;
    cat.items.push(Object.assign({}, first, { sku: 'TT-COPY-1', ean: '2000000009957' }));
    db = build(cat);
    const js = V.validate(cat, systems()).issues;
    assert.deepEqual(sorted(D.findings(db)), sorted(js), 'E13 after a blank SKU: ' + JSON.stringify(blank));
    db.close();
  });
});

const codesOf = (issues) => issues.map((i) => i.code);
const sameInBoth = (cat, label) => {
  const db = build(cat);
  const js = V.validate(cat, systems()).issues;
  assert.deepEqual(sorted(D.findings(db)), sorted(js), label);
  db.close();
  return js;
};

test('E07: a rating written as text ("600") is not the number 600, in both validators', { skip }, () => {
  const cat = clean();
  const row = cat.items.find((i) => i.sku === 'TT-CAP-150');
  const rating = systems().systems.find((x) => x.id === 'twin-316').max_flue_temp_c;
  row.max_temp_c = String(rating);
  const js = sameInBoth(cat, 'text rating');
  assert.ok(js.some((i) => i.code === 'E07' && i.sku === 'TT-CAP-150'));
  row.max_temp_c = rating; // the same value as a number is fine
  assert.deepEqual(codesOf(sameInBoth(cat, 'number rating')), []);
});

test('E04: infinity is not a price or a weight; the loader refuses values SQLite cannot hold', { skip }, () => {
  const cat = clean();
  cat.items.find((i) => i.sku === 'TT-CAP-150').price_eur = Infinity;
  cat.items.find((i) => i.sku === 'TT-CAP-180').weight_kg = -Infinity;
  const js = V.validate(cat, systems()).issues;
  assert.ok(js.some((i) => i.code === 'E04' && i.sku === 'TT-CAP-150' && i.key === 'bad_price'));
  assert.ok(js.some((i) => i.code === 'E04' && i.sku === 'TT-CAP-180' && i.key === 'bad_weight'));
  // SQL: infinity can only get in by a statement, 9e999 is infinity in SQLite
  const db = build(clean());
  db.exec("UPDATE part_staging SET price_eur = 9e999 WHERE sku = 'TT-CAP-150'");
  db.exec("UPDATE part_staging SET weight_kg = 9e999 WHERE sku = 'TT-CAP-180'");
  const keys = db.prepare("SELECT sku, key FROM v_finding WHERE code = 'E04' ORDER BY sku").all().map((r) => r.sku + ':' + r.key);
  assert.deepEqual(keys, ['TT-CAP-150:bad_price', 'TT-CAP-180:bad_weight']);
  // an infinite price must not take part in the price-order warnings either
  assert.ok(!db.prepare("SELECT 1 FROM v_finding WHERE code IN ('W01', 'W02')").get());
  db.close();
});

test('the SQL loader gives a clear message for a value it cannot hold, and loads nothing', { skip }, () => {
  [[NaN, /NaN/], [Infinity, /Infinity/], [true, /boolean/], [[1], /a list/], [{ a: 1 }, /an object/]].forEach(([value, pattern]) => {
    const cat = clean();
    cat.items[3].price_eur = value;
    const db = D.open(':memory:');
    D.create(db, systems());
    assert.throws(() => D.load(db, cat), (e) => pattern.test(e.message) && /item 4/.test(e.message) && /price_eur/.test(e.message));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM part_staging').get().n, 0);
    db.close();
    // the JavaScript validator still judges the same value
    assert.ok(V.validate(cat, systems()).issues.some((i) => i.code === 'E04'), String(value));
  });
});

test('E10: a missing SKU and a null SKU are the same thing in both validators', { skip }, () => {
  const rows = (a, b) => {
    const cat = clean();
    cat.items[1].ean = cat.items[2].ean;
    if (a === 'missing') delete cat.items[1].sku; else cat.items[1].sku = a;
    if (b === 'missing') delete cat.items[2].sku; else cat.items[2].sku = b;
    return cat;
  };
  assert.ok(!codesOf(sameInBoth(rows('missing', null), 'missing then null')).includes('E10'));
  assert.ok(!codesOf(sameInBoth(rows(null, 'missing'), 'null then missing')).includes('E10'));
  assert.ok(codesOf(sameInBoth(rows('missing', 'TT-OTHER-1'), 'missing then a SKU')).includes('E10'));
  assert.ok(codesOf(sameInBoth(rows('', 'TT-OTHER-2'), 'empty then a SKU')).includes('E10'));
  assert.ok(codesOf(sameInBoth(rows(' ', 'TT-OTHER-3'), 'blank then a SKU')).includes('E10'));
});

test('E13: the same part twice, for every kind of SKU pair', { skip }, () => {
  const e13 = (a, b, extra) => {
    const cat = clean();
    const first = cat.items.find((i) => i.sku === 'TT-CAP-150');
    const at = cat.items.indexOf(first);
    if (a === 'missing') delete first.sku; else first.sku = a;
    const copy = Object.assign({}, first, { ean: '2000000009957' });
    if (b === 'missing') delete copy.sku; else copy.sku = b;
    cat.items.push(copy);
    if (extra) extra(cat, at);
    return sameInBoth(cat, JSON.stringify([a, b]));
  };
  const has = (js, code) => js.some((i) => i.code === code);
  // another SKU: E13
  assert.ok(has(e13('TT-CAP-150', 'TT-CAP-150-B'), 'E13'));
  // the same SKU: that is E02, and E13 does not repeat it
  const same = e13('TT-CAP-150', 'TT-CAP-150');
  assert.ok(has(same, 'E02') && !has(same, 'E13'));
  // no SKU on either row: nothing repeats, so E13 says it (and E01 says the SKU is missing)
  [['missing', 'missing'], [null, null], ['', ''], [' ', ' '], ['', null], ['missing', '\u00a0']].forEach(([a, b]) => {
    const js = e13(a, b);
    assert.ok(has(js, 'E13'), JSON.stringify([a, b]));
    assert.ok(has(js, 'E01'), JSON.stringify([a, b]));
    assert.ok(!has(js, 'E02'), JSON.stringify([a, b]));
  });
  // the first row without a SKU, the copy with one
  assert.ok(has(e13(null, 'TT-CAP-150-B'), 'E13'));
  // the copy takes a SKU that another part already has: E02, and not E13
  const used = e13('TT-CAP-150', 'TT-CAP-180');
  assert.ok(has(used, 'E02') && !has(used, 'E13'));
  // the first row of the part is itself a repeated SKU (a different part has it earlier): a later copy is still E13
  const viaDup = e13('TT-CAP-150', 'TT-CAP-150-B', (cat) => {
    const other = cat.items.find((i) => i.sku === 'TT-CAP-180');
    const first = cat.items.find((i) => i.sku === 'TT-CAP-150' && i !== other);
    other.sku = 'TT-CAP-150'; // now the earlier row's SKU is taken twice
    return first;
  });
  assert.ok(has(viaDup, 'E02'));
});

test('E12: a range inside an earlier one hides nothing and reports no gap that does not exist', { skip }, () => {
  const set = (ranges) => {
    const cat = clean();
    ['P0', 'P5', 'P20', 'P35'].forEach((tag, i) => {
      const row = cat.items.find((x) => x.sku === 'TT-FLASH-150-' + tag);
      row.range_min = ranges[i][0];
      row.range_max = ranges[i][1];
    });
    return sameInBoth(cat, JSON.stringify(ranges)).filter((i) => i.code === 'E12').map((i) => i.key + ' ' + i.vars.from + '-' + i.vars.to);
  };
  // 5-45 holds 10-20 and 30-40; 45-50 follows it
  assert.deepEqual(set([[5, 45], [10, 20], [30, 40], [45, 50]]), ['range_gap 0-5', 'range_overlap 10-20', 'range_overlap 30-40']);
  // 0-50 holds everything: only the overlaps, no gap at the end
  assert.deepEqual(set([[0, 50], [10, 20], [20, 30], [30, 40]]), ['range_overlap 10-20', 'range_overlap 20-30', 'range_overlap 30-40']);
  // adjacent ranges, a real gap, a real overlap, and a gap at the start and the end
  assert.deepEqual(set([[0, 5], [5, 20], [20, 35], [35, 50]]), []);
  assert.deepEqual(set([[0, 5], [10, 20], [20, 35], [35, 50]]), ['range_gap 5-10']);
  assert.deepEqual(set([[0, 5], [5, 25], [20, 35], [35, 50]]), ['range_overlap 20-25']);
  assert.deepEqual(set([[5, 10], [10, 20], [20, 35], [35, 45]]), ['range_gap 0-5', 'range_gap 45-50']);
});

test('every one of the 16 checks is found by both validators on the defective catalog', { skip }, () => {
  const cat = dirty();
  const db = build(cat);
  const sqlCodes = [...new Set(D.findings(db).map((f) => f.code))].sort();
  const jsCodes = [...new Set(V.validate(cat, systems()).issues.map((f) => f.code))].sort();
  const all = ['E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07', 'E08', 'E09', 'E10', 'E11', 'E12', 'E13', 'W01', 'W02', 'W03'];
  assert.deepEqual(sqlCodes, all);
  assert.deepEqual(jsCodes, all);
  db.close();
});

// Rows that interact: the same SKU, EAN or part in two rows, each field in a normal or a defective form.
test('JS and SQL agree on pairs of rows that share a SKU, an EAN or the description of a part', { skip }, () => {
  const kinds = [(v) => v, () => null, () => undefined, () => '', () => ' ', () => '\u00a0', (v) => (typeof v === 'string' ? v + ' ' : v), (v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v)];
  let seed = 11;
  const rnd = (n) => { seed = (seed * 1664525 + 1013904223) % 4294967296; return Math.floor((seed / 4294967296) * n); };
  const shared = [['sku'], ['ean'], ['system_id', 'part_type', 'diameter_mm', 'length_mm', 'range_min', 'range_max'], ['sku', 'ean'], ['sku', 'system_id', 'part_type', 'diameter_mm', 'length_mm', 'range_min', 'range_max']];
  for (let n = 0; n < 300; n++) {
    const cat = clean();
    const a = rnd(cat.items.length);
    let b = rnd(cat.items.length);
    if (b === a) b = (b + 1) % cat.items.length;
    const [first, second] = a < b ? [a, b] : [b, a];
    const fields = shared[rnd(shared.length)];
    const form = kinds[rnd(kinds.length)];
    const exact = rnd(2) === 0; // half of the pairs copy the value exactly, the others a different form of it
    fields.forEach((f) => {
      const value = form(cat.items[first][f]);
      if (value === undefined) delete cat.items[first][f]; else cat.items[first][f] = value;
      const other = exact ? cat.items[first][f] : kinds[rnd(kinds.length)](cat.items[first][f]);
      if (other === undefined) delete cat.items[second][f]; else cat.items[second][f] = other;
    });
    sameInBoth(cat, 'pair ' + n + ' ' + JSON.stringify([cat.items[first], cat.items[second]]));
  }
});
