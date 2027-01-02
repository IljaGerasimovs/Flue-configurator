'use strict';
// The drawing must show the installation plan: every planned part once, at its place, and nothing placed by a rule of its own.
// The page script runs here against a minimal stand-in for the browser's document.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function element(tag) {
  const el = {
    tag, attrs: {}, children: [], style: {}, hidden: false, value: '', open: false, checked: false,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    hasAttribute(k) { return k in this.attrs; },
    removeAttribute(k) { delete this.attrs[k]; },
    appendChild(c) { this.children.push(c); return c; },
    addEventListener() {}, focus() {}, scrollTo() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    get textContent() { return this.children.map((c) => c.textContent).join(''); },
    set textContent(t) { this.children = t === '' ? [] : [{ textContent: String(t), children: [], attrs: {} }]; }
  };
  return el;
}

function loadPage() {
  const byName = {};
  const get = (name) => byName[name] || (byName[name] = element(name));
  const document = {
    createElement: element, createElementNS: (ns, tag) => element(tag), createTextNode: (t) => ({ textContent: t, children: [], attrs: {} }),
    querySelector: get, getElementById: (id) => get('#' + id), querySelectorAll: () => [], documentElement: element('html'), body: element('body'), activeElement: null, title: ''
  };
  const hook = {};
  const context = { document, navigator: { language: 'en' }, FLUE_TEST: hook, location: { search: '' }, innerWidth: 1200, scrollTo() {}, console };
  context.window = context;
  vm.createContext(context);
  for (const file of ['data.js', 'localize.js', 'engine.js', 'validate.js', 'geometry.js', 'app.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'docs', file), 'utf8'), context, { filename: file });
  }
  return { page: Object.assign(context.FLUE_TEST.page, { yAt: (mm) => hook.yAt(mm) }), box: get('#drawing') };
}

const all = (node, out = []) => { out.push(node); (node.children || []).forEach((c) => all(c, out)); return out; };
const shapes = (box) => all(box).filter((n) => n.attrs && n.attrs['data-plan']);
const key = (p) => p.part_type + '@' + (p.horizontal ? 'x' + p.from_x_mm : p.from_mm !== undefined ? p.from_mm : p.at_mm);

const { page, box } = loadPage();
const base = { appliance: 'wood_stove', task: 'new_build', location: 'inside', connection: 'top', outlet_mm: 150, height_mm: 6000, shaft_mm: 270, shaft_depth_mm: 270, shaft_shape: 'rect', offset_pairs: 0, priority: 'budget' };
const roofs = [null, { kind: 'flat', surface_height_mm: 4000 }, { kind: 'pitched', ridge_distance_mm: 2500, ridge_height_mm: 6000, surface_height_mm: 4500 }];

function everyDrawing(check) {
  let drawn = 0;
  for (const appliance of [['wood_stove', 150], ['gas_condensing', 80]]) for (const task of ['new_build', 'retrofit_liner'])
    for (const location of ['inside', 'outside']) for (const connection of ['top', 'back']) for (const height_mm of [5000, 9000, 14000])
      for (const roof of roofs) for (const offset_pairs of [1, 2]) {
        if (task === 'retrofit_liner' && location === 'outside') continue;
        const res = page.engine().recommend({ ...base, appliance: appliance[0], outlet_mm: appliance[1], task, location, connection, height_mm, roof, floors: null, offset_pairs, offset_mm: offset_pairs === 1 ? 600 : 300 });
        res.compatible.forEach((sel) => {
          page.draw(res, sel);
          drawn++;
          check(sel.kit, `${sel.system.id} ${appliance[0]} ${task} ${location} ${connection} h=${height_mm} roof=${roof ? roof.kind : '-'} offsets=${offset_pairs}`, res, sel);
        });
      }
  for (const appliance of [['wood_stove', 150], ['gas_boiler', 130], ['gas_condensing', 80], ['open_fireplace', 200]])
    for (const task of ['new_build', 'retrofit_liner']) for (const location of ['inside', 'outside']) for (const connection of ['top', 'back'])
      for (const height_mm of [1500, 3500, 7000, 13000]) for (const roof of roofs) for (const run_mm of [null, 1700]) {
        if (task === 'retrofit_liner' && location === 'outside') continue;
        const res = page.engine().recommend({ ...base, appliance: appliance[0], outlet_mm: appliance[1], task, location, connection, height_mm, roof, run_mm, floors: null });
        res.compatible.forEach((sel) => {
          page.draw(res, sel);
          drawn++;
          check(sel.kit, `${sel.system.id} ${appliance[0]} ${task} ${location} ${connection} h=${height_mm} run=${run_mm} roof=${roof ? roof.kind : '-'}`, res, sel);
        });
      }
  return drawn;
}

test('drawing: every part of the plan is drawn once, and no shape claims a place the plan does not have', () => {
  const drawn = everyDrawing((kit, where) => {
    // spread into arrays of this realm: the page's own arrays never compare equal to them
    const planned = [...kit.layout.inline, ...kit.layout.fixed].filter((p) => p.sku).map(key).sort();
    const shown = shapes(box).map((n) => n.attrs['data-plan']).sort();
    assert.deepEqual(shown, planned, where);
  });
  assert.ok(drawn > 400, 'drawings were checked: ' + drawn);
});

test('drawing: a part moved in the plan moves in the picture', () => {
  const res = page.engine().recommend({ ...base, height_mm: 8000 });
  const sel = res.compatible.find((c) => c.system.id === 'twin-316');
  const bracket = sel.kit.layout.fixed.find((p) => p.part_type === 'BRACKET');
  const where = () => { page.draw(res, sel); return Number(shapes(box).find((n) => n.attrs['data-plan'] === key(bracket)).attrs.y); };
  const before = where();
  bracket.at_mm += 400;
  assert.ok(where() < before - 5, 'the bracket went up');
});

// The height of a shape: its own y, or the first point of a line or path, which is where it holds the flue.
const heightOf = (n) => (n.attrs.y !== undefined ? Number(n.attrs.y) : n.attrs.y1 !== undefined ? Number(n.attrs.y1) : Number(/^M\s*-?[\d.]+,(-?[\d.]+)/.exec(n.attrs.d)[1]));

test('drawing: moving any mounted part in the plan moves its shape by the same height', () => {
  const cases = [
    { height_mm: 8000, roof: { kind: 'flat', surface_height_mm: 4500 }, floors: 2 },
    { height_mm: 8000, location: 'outside', roof: { kind: 'flat', surface_height_mm: 4000 } },
    { height_mm: 9000, location: 'outside', connection: 'back' },
    { height_mm: 7000, task: 'retrofit_liner' },
    { height_mm: 9000, offset_pairs: 2, floors: 1 },
    { height_mm: 9000, offset_pairs: 1, location: 'outside' },
    { height_mm: 7000, connection: 'back', roof: { kind: 'pitched', ridge_distance_mm: 2500, ridge_height_mm: 6000, surface_height_mm: 4500 } }
  ];
  const moved = new Set();
  for (const q of cases) {
    const res = page.engine().recommend({ ...base, ...q });
    for (const sel of res.compatible) {
      for (const part of sel.kit.layout.fixed) {
        const shapeAt = () => { page.draw(res, sel); return heightOf(shapes(box).find((n) => n.attrs['data-plan'] === key(part))); };
        const before = shapeAt(), from = part.at_mm, yBefore = page.yAt(from);
        const to = part.to_mm;                                   // a part with a length (the cleaning section) moves whole
        part.at_mm = from - 250;
        if (to !== undefined) part.to_mm = to - 250;
        const after = shapeAt(), expected = page.yAt(part.at_mm) - yBefore;
        const where = `${part.part_type} ${sel.system.id} ${JSON.stringify(q)}`;
        assert.ok(expected > 1, 'the move shows: ' + where);
        assert.ok(Math.abs(after - before - expected) < 0.01, `moved ${after - before}, expected ${expected}: ${where}`);
        part.at_mm = from;
        if (to !== undefined) part.to_mm = to;
        moved.add(part.part_type);
      }
    }
  }
  for (const type of ['BASE', 'BRACKET', 'BRACE', 'CLAMP', 'COLLAR', 'FLASH', 'JOIST', 'PLATE', 'SUPPORT', 'CLEAN']) assert.ok(moved.has(type), 'never tried: ' + type);
});

test('drawing: the pipes and the roof stand at the heights of the plan', () => {
  everyDrawing((kit, where) => {
    for (const piece of kit.layout.inline.filter((p) => p.part_type === 'PIPE' && !p.horizontal && !p.slanted)) {
      const shape = shapes(box).find((n) => n.attrs['data-plan'] === key(piece));
      assert.ok(Math.abs(Number(shape.attrs.y) - page.yAt(piece.to_mm)) < 0.01, where);
      assert.ok(Math.abs(Number(shape.attrs.y) + Number(shape.attrs.height) - page.yAt(piece.from_mm)) < 1.6, where);
    }
    // the run is drawn between the heights the plan gives its two ends
    for (const piece of kit.layout.inline.filter((p) => p.horizontal && p.sku)) {
      const pts = shapes(box).find((n) => n.attrs['data-plan'] === key(piece)).attrs.d.slice(1, -2).split(' L').map((q) => q.split(',').map(Number));
      assert.ok(Math.abs(pts[0][1] + 5 - page.yAt(piece.from_mm)) < 0.01 && Math.abs(pts[1][1] + 5 - page.yAt(piece.to_mm)) < 0.01, 'slope: ' + where);
    }
    for (const part of kit.layout.fixed.filter((p) => p.part_type === 'CLEAN')) {
      const shape = shapes(box).find((n) => n.attrs['data-plan'] === key(part));
      assert.ok(Math.abs(Number(shape.attrs.y) - page.yAt(part.to_mm)) < 0.01, where);
      assert.ok(Math.abs(Number(shape.attrs.y) + Number(shape.attrs.height) - page.yAt(part.at_mm)) < 0.01, where);
    }
  });
});

test('drawing: offsets are drawn from the plan, at 45°, and what is above them moves with them', () => {
  let checked = 0;
  everyDrawing((kit, where) => {
    if (!kit.offset) return;
    const inline = kit.layout.inline, column = inline.slice(inline.findIndex((p) => p.part_type === 'START' || p.part_type === 'TEE'));
    const shape = (p) => shapes(box).find((n) => n.attrs['data-plan'] === key(p));
    let scale = null;   // picture units per mm of sideways shift: the same everywhere in one drawing
    for (const piece of column.filter((p) => p.part_type === 'ELBOW45' || p.slanted)) {
      const pts = shape(piece).attrs.d.slice(1).split(' L').map((q) => q.split(',').map(Number));
      const [from, to] = [pts[0], pts[pts.length - 1]];
      assert.ok(Math.abs(from[1] - page.yAt(piece.from_mm)) < 0.01 && Math.abs(to[1] - page.yAt(piece.to_mm)) < 0.01, 'height: ' + where);
      const k = (to[0] - from[0]) / (piece.to_off_mm - piece.from_off_mm);
      if (scale === null) scale = k;
      assert.ok(k > 0 && Math.abs(k - scale) < 1e-6, 'shift: ' + where);
      // the slanted part of every piece is as far across as it is up
      const lean = pts.slice(1).map((q, i) => [q[0] - pts[i][0], q[1] - pts[i][1]]).filter((v) => Math.abs(v[0]) > 0.01);
      assert.equal(lean.length, 1, where);
      assert.ok(Math.abs(Math.abs(lean[0][0]) - Math.abs(lean[0][1])) < 0.2, `not 45°: ${lean} ${where}`);
    }
    const parents = new Map();
    all(box).forEach((n) => (n.children || []).forEach((c) => parents.set(c, n)));
    for (const piece of column.filter((p) => p.part_type === 'PIPE' && !p.slanted)) {
      const move = (parents.get(shape(piece)).attrs || {}).transform;
      const moved = move ? Number(/translate\((-?[\d.]+)/.exec(move)[1]) : 0;
      assert.ok(Math.abs(moved - scale * piece.from_off_mm) < 1e-6, 'a pipe left beside its axis: ' + where);
    }
    checked++;
  });
  assert.ok(checked >= 90, 'drawings with offsets were checked: ' + checked);
});

test('the run field stops at the length the engine accepts, and its hint says the same figure', () => {
  const { page: ui } = loadPage();
  const cases = [['inside', 'back', 2000], ['outside', 'back', 2000], ['outside', 'top', 1700]];
  for (const lang of ['en', 'ru']) {
    ui.setLang(lang);
    for (const [location, connection, max] of cases) {
      const nodes = all(ui.form({ task: 'new_build', location, connection }));
      const field = nodes.find((n) => n.attrs && n.attrs.id === 'f-run');
      const where = `${lang} ${location} ${connection}`;
      assert.equal(Number(field.attrs.max), max, where);
      const unit = nodes.find((n) => n.children && n.children.includes(field));
      const wrap = nodes.find((n) => n.children && n.children.includes(unit));
      assert.ok(wrap.children[wrap.children.length - 1].textContent.includes(String(max)), where + ': the hint names ' + max);
      // the figure on the field is the real edge: it is accepted, and one step more is not
      const input = { ...base, location, connection };
      assert.ok(ui.engine().recommend({ ...input, run_mm: max }).compatible.length > 0, where + ' accepts ' + max);
      const over = ui.engine().recommend({ ...input, run_mm: max + 50 });
      assert.ok(max === 2000 ? over.input.run_mm !== max + 50 : over.compatible.length === 0, where + ' refuses ' + (max + 50));
    }
  }
});

test('drawing: a block chimney shows its cladding and pedestal, and its floors keep the clearance from the cladding, as in 3D', () => {
  const systems = require('../data/systems.json').systems, sys = systems.find((x) => x.id === 'ceramic');
  const num = (n, k) => Number(n.attrs[k]);
  let seen = 0;
  for (const outlet_mm of [150, 200]) for (const connection of ['top', 'back']) {
    const res = page.engine().recommend({ ...base, outlet_mm, connection, height_mm: 9000, floors: 2 });
    const sel = res.compatible.find((c) => c.system.id === 'ceramic');
    page.draw(res, sel);
    const nodes = all(box).filter((n) => n.attrs), what = outlet_mm + ' ' + connection;
    const outer = sel.diameter + sys.outer_extra_mm;
    const block = shapes(box).find((n) => n.attrs['data-plan'].startsWith('PIPE@'));
    const width = num(block, 'width'), left = num(block, 'x'), px = width / outer;
    const bands = nodes.filter((n) => n.attrs['data-site'] === 'cladding');
    assert.equal(bands.length, 2, what);
    bands.forEach((b) => assert.ok(Math.abs(num(b, 'width') - sys.cladding_mm * px) < 0.01, what));
    assert.ok(Math.abs(num(bands[0], 'x') + num(bands[0], 'width') - left) < 0.01 && Math.abs(num(bands[1], 'x') - left - width) < 0.01, 'against the block: ' + what);
    assert.equal(nodes.filter((n) => n.attrs['data-site'] === 'pedestal').length, 1, what);
    // each floor stops the same distance short of the cladding on both sides
    const walls = nodes.filter((n) => n.attrs['data-floor'] === 'wall-side'), opens = nodes.filter((n) => n.attrs['data-floor'] === 'open-side');
    assert.ok(walls.length === 2 && opens.length === 2, what);
    walls.forEach((f) => assert.ok(Math.abs(num(bands[0], 'x') - (num(f, 'x') + num(f, 'width')) - sys.clearance_mm * px) < 0.01, what));
    opens.forEach((f) => assert.ok(Math.abs(num(f, 'x') - (num(bands[1], 'x') + num(bands[1], 'width')) - sys.clearance_mm * px) < 0.01, what));
    seen++;
  }
  assert.equal(seen, 4);
});

