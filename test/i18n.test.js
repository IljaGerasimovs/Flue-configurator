'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../src/engine');
const V = require('../src/validate');
const L = require('../src/localize');

const load = (f) => JSON.parse(JSON.stringify(require('../data/' + f)));
const base = { systems: load('systems.json'), rules: load('rules.json') };
const catalog = load('catalog.json');
const dirty = load('catalog.dirty.json');
const overlays = { en: load('i18n/en.json'), ru: load('i18n/ru.json') };
const loc = (lang) => L.localize(base, overlays[lang]);
const engineFor = (lang, cat) => { const l = loc(lang); return createEngine({ systems: l.systems, rules: l.rules, catalog: cat || catalog }); };

const apps = base.rules.appliances;
const grid = [];
apps.forEach((a) => ['new_build', 'retrofit_liner'].forEach((task) => ['inside', 'outside'].forEach((location) => [2500, 6000, 9000, 16000].forEach((h) => [0, 1].forEach((o) => {
  a.typical_outlets_mm.forEach((outlet) => grid.push({ appliance: a.id, task, location, outlet_mm: outlet, height_mm: h, shaft_mm: 200, offset_pairs: o, priority: 'durability' }));
})))));

// a chosen flue diameter and the shapes of the existing channel go through the same texts
['wood_stove', 'gas_boiler', 'gas_condensing'].forEach((id) => {
  const a = apps.find((x) => x.id === id);
  const opts = createEngine({ systems: base.systems, rules: base.rules, catalog }).flueOptions(id, a.typical_outlets_mm[0]);
  opts.forEach((o) => [
    { task: 'new_build', location: 'inside' },
    { task: 'retrofit_liner', location: 'inside', shaft_mm: 300, shaft_depth_mm: 160 },
    { task: 'retrofit_liner', location: 'inside', shaft_mm: 190, shaft_shape: 'round' }
  ].forEach((v) => grid.push({ appliance: id, outlet_mm: a.typical_outlets_mm[0], height_mm: 6000, offset_pairs: 3, priority: 'budget', flue_mm: o.mm, shaft_mm: 200, ...v })));
  grid.push({ appliance: id, task: 'new_build', location: 'inside', outlet_mm: a.typical_outlets_mm[0], height_mm: 6000, offset_pairs: 1, priority: 'budget', flue_mm: 999 });
});

// The decisions that matter, without any text.
function decisions(r) {
  return {
    ok: r.compatible.map((c) => [c.system.id, c.diameter, c.kit.total, c.kit.achieved_mm, c.score, c.kit.lines.map((l) => l.sku + 'x' + l.qty).join(',')]),
    out: r.rejected.map((x) => [x.system.id, x.reasons.map((q) => q.id).join(',')]),
    warn: r.compatible.map((c) => c.warnings.map((w) => w.id).join(',')),
    issues: r.input_issues.length
  };
}

test('Russian and English give the same decisions for %d inputs'.replace('%d', grid.length), () => {
  const en = engineFor('en'), ru = engineFor('ru');
  grid.forEach((inp) => assert.deepEqual(decisions(ru.recommend(inp)), decisions(en.recommend(inp)), JSON.stringify(inp)));
});

test('no placeholder is left unfilled in any engine text, in either language', () => {
  ['en', 'ru'].forEach((lang) => {
    const e = engineFor(lang);
    grid.forEach((inp) => {
      const r = e.recommend(inp);
      const texts = [];
      r.input_issues.forEach((i) => texts.push(i.message));
      r.notices.forEach((n) => texts.push(n.label, n.text));
      r.compatible.forEach((c) => { c.why.forEach((w) => texts.push(w.text)); c.warnings.forEach((w) => texts.push(w.text)); c.kit.notes.forEach((n) => texts.push(n)); c.kit.lines.forEach((l) => texts.push(l.note || '')); texts.push(c.priority_note); });
      r.rejected.forEach((x) => x.reasons.forEach((q) => texts.push(q.text)));
      texts.forEach((t) => assert.ok(!/[{}]/.test(t), lang + ': ' + t));
    });
  });
});

test('Russian texts are really translated, not copied', () => {
  const ru = loc('ru'), en = loc('en');
  const cyr = /[Ѐ-ӿ]/;
  ru.rules.rules.forEach((r, i) => { assert.ok(cyr.test(r.label), r.id); assert.notEqual(r.fail, en.rules.rules[i].fail, r.id); });
  ru.rules.appliances.forEach((a) => { assert.ok(cyr.test(a.label) && cyr.test(a.short) && cyr.test(a.fuel_label), a.id); });
  const r = engineFor('ru').recommend({ appliance: 'wood_stove', task: 'new_build', location: 'inside', outlet_mm: 150, height_mm: 6000, offset_pairs: 0, priority: 'budget' });
  assert.match(r.compatible[0].why[0].text, /Подходит/);
});

test('every English text has a Russian counterpart, and Russian invents no placeholders', () => {
  const en = loc('en'), ru = loc('ru');
  const need = (path, e, r) => {
    assert.equal(typeof r, 'string', 'missing Russian text: ' + path);
    const known = L.placeholders(e);
    L.placeholders(r).forEach((p) => assert.ok(known.includes(p), path + ' uses {' + p + '} which the English text does not have'));
  };
  // rules.json texts
  base.rules.appliances.forEach((a) => ['label', 'short', 'fuel_label'].forEach((k) => need('appliances.' + a.id + '.' + k, a[k], overlays.ru.appliances[a.id][k])));
  [['tasks'], ['locations'], ['connections'], ['priorities']].forEach(([k]) => base.rules[k].forEach((x) => ['label', 'short'].forEach((f) => { if (x[f] !== undefined) need(k + '.' + x.id + '.' + f, x[f], overlays.ru[k][x.id][f]); })));
  base.rules.rules.forEach((x) => ['label', 'pass', 'fail', 'pass_chosen', 'fail_chosen', 'fail_unknown', 'fail_noncombustible'].filter((f) => x[f] !== undefined).forEach((f) => need('rules.' + x.id + '.' + f, x[f], overlays.ru.rules[x.id][f])));
  base.rules.notices.forEach((x) => ['label', 'text'].forEach((f) => need('notices.' + x.id + '.' + f, x[f], overlays.ru.notices[x.id][f])));
  Object.keys(base.rules.messages).forEach((k) => need('messages.' + k, base.rules.messages[k], overlays.ru.messages[k]));
  Object.keys(base.rules.fuel_labels).forEach((k) => need('fuel_labels.' + k, base.rules.fuel_labels[k], overlays.ru.fuel_labels[k]));
  Object.keys(base.rules.element_labels).forEach((k) => need('element_labels.' + k, base.rules.element_labels[k], overlays.ru.element_labels[k]));
  Object.keys(base.rules.part_types).forEach((k) => need('part_types.' + k, base.rules.part_types[k], overlays.ru.part_types[k]));
  // systems.json texts
  base.systems.systems.forEach((s) => {
    const o = overlays.ru.systems[s.id];
    assert.ok(o, 'no Russian entry for system ' + s.id);
    ['family', 'finish', 'pipe_label'].forEach((f) => need('systems.' + s.id + '.' + f, s[f], o[f]));
    if (s.support_note) need('systems.' + s.id + '.support_note', s.support_note, o.support_note);
    assert.equal((o.cons || []).length, s.cons.length, 'cons of ' + s.id);
    s.cons.forEach((c, i) => need('systems.' + s.id + '.cons[' + i + ']', c, o.cons[i]));
    assert.equal(typeof o.plain, 'string', 'plain of ' + s.id);
  });
  // validator texts
  Object.keys(V.CHECKS).forEach((k) => need('checks.' + k, V.CHECKS[k], overlays.ru.checks[k]));
  Object.keys(V.FINDINGS).forEach((k) => need('findings.' + k, V.FINDINGS[k], overlays.ru.findings[k]));
  assert.deepEqual(Object.keys(overlays.ru.checks).sort(), Object.keys(V.CHECKS).sort());
  assert.deepEqual(Object.keys(overlays.ru.findings).sort(), Object.keys(V.FINDINGS).sort());
  // interface texts: same keys, same shape
  const a = L.leaves(overlays.en.ui), b = L.leaves(overlays.ru.ui);
  assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort());
  Object.keys(a).forEach((k) => need('ui.' + k, a[k], b[k]));
  // extras (hints, plain texts) exist in both
  const ea = L.leaves({ appliances: overlays.en.appliances, tasks: overlays.en.tasks, locations: overlays.en.locations, connections: overlays.en.connections, priorities: overlays.en.priorities, systems: overlays.en.systems });
  const rb = L.leaves({ appliances: overlays.ru.appliances, tasks: overlays.ru.tasks, locations: overlays.ru.locations, connections: overlays.ru.connections, priorities: overlays.ru.priorities, systems: overlays.ru.systems });
  Object.keys(ea).forEach((k) => assert.ok(k in rb, 'missing in ru.json: ' + k));
  assert.ok(en && ru);
});

test('every part type of every system has a plain explanation and a name in both languages', () => {
  const types = [...new Set((catalog.items || catalog).map((i) => i.part_type))];
  types.forEach((t) => {
    assert.ok(overlays.en.ui.part_plain[t], 'en plain ' + t);
    assert.ok(overlays.ru.ui.part_plain[t], 'ru plain ' + t);
    assert.ok(base.rules.part_types[t], 'part type label ' + t);
    assert.ok(overlays.ru.part_types[t], 'ru part type label ' + t);
  });
});

test('catalog findings read the same in Russian, with every value filled in', () => {
  const l = loc('ru');
  const res = V.validate(dirty, l.systems);
  assert.equal(res.stats.errors, 13);
  assert.equal(res.stats.warnings, 3);
  res.issues.forEach((i) => {
    assert.ok(i.key && V.FINDINGS[i.key], 'issue has no template key: ' + i.code);
    const ruText = L.fill(overlays.ru.findings[i.key], i.vars);
    assert.ok(!/[{}]/.test(ruText), ruText);
    assert.match(ruText, /[Ѐ-ӿ]/);
  });
});

test('the designation codes in the catalog can all be decoded by the page', () => {
  // The page understands these token shapes. An unknown one would fall back to a generic line, so list them here.
  const known = [/^T\d+$/, /^[NPH]\d$/, /^W\d?$/, /^D$/, /^V(\d|m)$/, /^L\d{5}$/, /^G\d*$/, /^O\d*$/];
  base.systems.systems.forEach((s) => s.designation.split(' ').forEach((tok) => assert.ok(known.some((re) => re.test(tok)), s.id + ': ' + tok)));
});

test('every designation quoted in the README is one the catalog really has', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const known = JSON.parse(fs.readFileSync(path.join(root, 'data/systems.json'), 'utf8')).systems.map((s) => s.designation);
  const quoted = fs.readFileSync(path.join(root, 'README.md'), 'utf8').match(/`T\d{3} [NPH]\d [WD] V\d L\d{5} [GO]\d*`/g) || [];
  assert.ok(quoted.length >= 4, 'designations found: ' + quoted.length);
  quoted.forEach((q) => assert.ok(known.includes(q.slice(1, -1)), q + ' is in the README but in no system'));
});
