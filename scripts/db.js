'use strict';
/*
 * Builds the SQLite database from data/ and runs the catalog checks in SQL.
 * Needs Node 22.13 or newer (node:sqlite). The rest of the project runs on Node 18.
 *
 *   node scripts/db.js                 build dist/flue.sqlite from data/catalog.json and print the findings
 *   node scripts/db.js --dirty         the same, from data/catalog.dirty.json
 *   node scripts/db.js --export FILE   also write the rows of v_clean_catalog to FILE as JSON
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const readSql = (f) => fs.readFileSync(path.join(ROOT, 'db', f), 'utf8');
const COLUMNS = ['sku', 'ean', 'system_id', 'part_type', 'name', 'diameter_mm', 'length_mm', 'material', 'max_temp_c', 'weight_kg', 'price_eur', 'range_min', 'range_max'];

function open(file) {
  const { DatabaseSync } = require('node:sqlite');
  return new DatabaseSync(file || ':memory:');
}

/** Creates the tables and the views, and loads the product model from data/systems.json. */
function create(db, systemsFile) {
  db.exec(readSql('schema.sql'));
  const put = {
    system: db.prepare('INSERT INTO system (id, catalog_system, name, max_flue_temp_c, max_offset_pairs, lower_support_above_mm, max_free_above_roof_mm, crossings, side_tee, top_clamp, is_liner, condensing_ok, start_has_hatch) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    fuel: db.prepare('INSERT INTO system_fuel (system_id, fuel) VALUES (?, ?)'),
    location: db.prepare('INSERT INTO system_location (system_id, location, bracket_spacing_mm) VALUES (?, ?, ?)'),
    diameter: db.prepare('INSERT INTO system_diameter (system_id, diameter_mm) VALUES (?, ?)'),
    length: db.prepare('INSERT INTO system_pipe_length (system_id, length_mm) VALUES (?, ?)'),
    axis: db.prepare('INSERT INTO variant_axis (part_type, param, unit, min_value, max_value) VALUES (?, ?, ?, ?, ?)')
  };
  Object.keys(systemsFile.variant_axes || {}).forEach((type) => {
    const a = systemsFile.variant_axes[type];
    put.axis.run(type, a.param, a.unit, a.min, a.max);
  });
  const systems = systemsFile.systems;
  // owners first, so that a mode can point at its owner
  const ordered = systems.filter((s) => !s.catalog_system).concat(systems.filter((s) => s.catalog_system));
  ordered.forEach((s) => {
    put.system.run(s.id, s.catalog_system || null, s.name, s.max_flue_temp_c, s.max_offset_pairs || 0, s.lower_support_above_mm || null, s.max_free_above_roof_mm || null, s.crossings ? 1 : 0, s.side_tee ? 1 : 0, s.top_clamp ? 1 : 0, s.element === 'liner' ? 1 : 0, s.condensing_ok ? 1 : 0, s.start_has_hatch ? 1 : 0);
    s.fuels.forEach((f) => put.fuel.run(s.id, f));
    s.locations.forEach((loc) => put.location.run(s.id, loc, s.bracket_spacing_mm && s.bracket_spacing_mm[loc] ? s.bracket_spacing_mm[loc] : null));
    if (!s.catalog_system) {
      s.diameters_mm.forEach((d) => put.diameter.run(s.id, d));
      s.pipe_lengths_mm.forEach((l) => put.length.run(s.id, l));
    }
  });
  db.exec(readSql('checks.sql'));
}

/** Loads catalog rows into part_staging exactly as they are. */
/**
 * What the loader accepts: a string, a finite number or null (a missing field is null). The staging table keeps these as they
 * are, with no column types, so the checks can see "1000" written as text. Anything else is refused with a message
 * that names the row and the field, because SQLite has no way to hold it (NaN would silently become NULL, a list or an
 * object cannot be bound at all). The JavaScript validator still judges such values: it reports them as wrong types.
 */
function bindable(value, row, column) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const kind = typeof value === 'number' ? String(value) : Array.isArray(value) ? 'a list' : typeof value === 'object' ? 'an object' : 'a ' + typeof value;
  throw new Error('Catalog item ' + row + ', field "' + column + '": ' + kind + ' cannot be loaded into SQLite. Allowed: text, a finite number or null.');
}

function load(db, catalog) {
  const ins = db.prepare('INSERT INTO part_staging (row_id, ' + COLUMNS.join(', ') + ') VALUES (?, ' + COLUMNS.map(() => '?').join(', ') + ')');
  // convert everything first, so that a refused value leaves the table untouched
  const rows = catalog.items.map((it, i) => COLUMNS.map((c) => bindable(it[c], i + 1, c)));
  db.exec('BEGIN');
  rows.forEach((values, i) => ins.run(i + 1, ...values));
  db.exec('COMMIT');
}

function findings(db) {
  return db.prepare('SELECT code, severity, row_id, sku, system_id, key, vars FROM v_finding ORDER BY code, COALESCE(row_id, 0), system_id').all()
    .map((r) => Object.assign({}, r, { vars: JSON.parse(r.vars) }));
}

function cleanRows(db) {
  // range_min and range_max exist only on parts with variants, as in data/catalog.json
  return db.prepare('SELECT ' + COLUMNS.join(', ') + ' FROM v_clean_catalog ORDER BY row_id').all().map((r) => {
    const row = Object.assign({}, r);
    if (row.range_min === null && row.range_max === null) { delete row.range_min; delete row.range_max; }
    return row;
  });
}

module.exports = { open, create, load, findings, cleanRows, readJson, COLUMNS };

if (require.main === module) {
  const args = process.argv.slice(2);
  const dirty = args.includes('--dirty');
  const exportAt = args.indexOf('--export');
  const exportFile = exportAt >= 0 ? args[exportAt + 1] : null;
  const catalog = readJson(dirty ? 'data/catalog.dirty.json' : 'data/catalog.json');
  fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
  const file = path.join(ROOT, 'dist', 'flue.sqlite');
  if (fs.existsSync(file)) fs.unlinkSync(file);
  const db = open(file);
  create(db, readJson('data/systems.json'));
  load(db, catalog);
  const found = findings(db);
  const errors = found.filter((f) => f.severity === 'error').length;
  console.log(path.relative(process.cwd(), file) + ': ' + catalog.items.length + ' rows, ' + errors + ' errors, ' + (found.length - errors) + ' warnings');
  db.prepare('SELECT code, severity, findings FROM v_check_summary WHERE findings > 0').all().forEach((r) => console.log('  ' + r.code + ' ' + r.severity.padEnd(7) + ' ' + r.findings));
  const clean = cleanRows(db);
  console.log('v_clean_catalog: ' + clean.length + ' of ' + catalog.items.length + ' rows');
  if (exportFile) { fs.writeFileSync(exportFile, JSON.stringify({ items: clean }, null, 2) + '\n'); console.log('exported to ' + exportFile); }
  db.close();
}
