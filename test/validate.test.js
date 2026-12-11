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
  const expected = ['E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07', 'E08', 'E09', 'E10', 'W01', 'W02', 'W03'];
  assert.deepEqual(Object.keys(counts).sort(), expected);
  expected.forEach((c) => assert.equal(counts[c], 1, c + ' should be reported once'));
  assert.equal(r.stats.errors, 10);
  assert.equal(r.stats.warnings, 3);
});

test('issues name the offending SKU', () => {
  const r = validate(dirty, systems);
  const by = (code) => r.issues.find((i) => i.code === code);
  assert.equal(by('E04').sku, 'TT-BRACKET-150');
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
