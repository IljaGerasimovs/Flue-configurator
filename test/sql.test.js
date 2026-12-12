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

test('defective catalog: 10 errors, 3 warnings, and the clean view leaves out the bad rows', { skip }, () => {
  const catalog = dirty();
  const db = build(catalog);
  const f = D.findings(db);
  assert.equal(f.filter((x) => x.severity === 'error').length, 10);
  assert.equal(f.filter((x) => x.severity === 'warning').length, 3);
  const kept = new Set(D.cleanRows(db).map((r) => r.sku));
  ['TT-BRACKET-150', 'LN-FLASH-100', 'TT-CAP-130-X', 'PP-BASE-90', 'TT-PIPE-200-10000'].forEach((sku) => assert.ok(!kept.has(sku), sku + ' should be left out'));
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
  let r = plant("UPDATE part_staging SET price_eur = 0 WHERE sku = 'TT-BRACKET-150'", 'E04');
  assert.ok(!D.cleanRows(r.db).some((x) => x.sku === 'TT-BRACKET-150'));
  // without that bracket the twin-316 Ø150 set is incomplete, so the whole set is held back
  assert.ok(!D.cleanRows(r.db).some((x) => x.system_id === 'twin-316' && x.diameter_mm === 150));
  r.db.close();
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
  assert.deepEqual(rows, ['BRACKET:inside', 'BRACKET:outside', 'FLASH:inside']);
  db.close();
});

test('the check list in SQL says the same as the JavaScript one', { skip }, () => {
  const db = build(clean());
  const rows = db.prepare('SELECT code, severity, description FROM check_def ORDER BY code').all();
  assert.deepEqual(rows.map((r) => r.code), Object.keys(V.CHECKS).sort());
  rows.forEach((r) => assert.equal(r.severity, r.code[0] === 'E' ? 'error' : 'warning'));
  db.close();
});
