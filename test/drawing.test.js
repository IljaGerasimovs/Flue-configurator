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
  for (const file of ['data.js', 'localize.js', 'engine.js', 'validate.js', 'app.js']) {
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
    for (const piece of kit.layout.inline.filter((p) => p.part_type === 'PIPE' && !p.horizontal)) {
      const shape = shapes(box).find((n) => n.attrs['data-plan'] === key(piece));
      assert.ok(Math.abs(Number(shape.attrs.y) - page.yAt(piece.to_mm)) < 0.01, where);
      assert.ok(Math.abs(Number(shape.attrs.y) + Number(shape.attrs.height) - page.yAt(piece.from_mm)) < 1.6, where);
    }
    for (const part of kit.layout.fixed.filter((p) => p.part_type === 'CLEAN')) {
      const shape = shapes(box).find((n) => n.attrs['data-plan'] === key(part));
      assert.ok(Math.abs(Number(shape.attrs.y) - page.yAt(part.to_mm)) < 0.01, where);
      assert.ok(Math.abs(Number(shape.attrs.y) + Number(shape.attrs.height) - page.yAt(part.at_mm)) < 0.01, where);
    }
  });
});
