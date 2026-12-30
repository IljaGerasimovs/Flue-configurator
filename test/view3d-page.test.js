'use strict';
// The page around the 3D view while the drawing library is still on its way, or does not arrive. The page script runs
// against a minimal stand-in for the browser's document, with a viewer that only remembers what it is asked to do.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function element(tag) {
  const classes = new Set();
  return {
    tag, attrs: {}, on: {}, children: [], style: {}, hidden: false, disabled: false, value: '', open: false, checked: false,
    classList: { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)), contains: (c) => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    hasAttribute(k) { return k in this.attrs; }, removeAttribute(k) { delete this.attrs[k]; },
    appendChild(c) { this.children.push(c); return c; },
    addEventListener(type, handler) { this.on[type] = handler; },
    remove() {}, focus() {}, scrollTo() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    get textContent() { return this.children.map((c) => c.textContent).join(''); },
    set textContent(t) { this.children = t === '' ? [] : [{ textContent: String(t), children: [], attrs: {} }]; }
  };
}

function loadPage() {
  const byName = {}, scripts = [], viewer = { mounts: 0, calls: [] };
  const get = (name) => byName[name] || (byName[name] = element(name));
  const head = element('head');
  head.appendChild = (s) => { scripts.push(s); return s; };
  const document = {
    head, createElement: element, createElementNS: (ns, tag) => element(tag), createTextNode: (t) => ({ textContent: t, children: [], attrs: {} }),
    querySelector: get, getElementById: (id) => get('#' + id), querySelectorAll: () => [], documentElement: element('html'), body: element('body'), activeElement: null, title: ''
  };
  const context = { document, navigator: { language: 'en' }, FLUE_TEST: {}, location: { search: '' }, innerWidth: 1200, scrollTo() {}, console };
  context.window = context;
  vm.createContext(context);
  for (const file of ['data.js', 'localize.js', 'engine.js', 'validate.js', 'geometry.js', 'app.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'docs', file), 'utf8'), context, { filename: file });
  }
  context.FlueView3D = {
    LAYERS: require('../docs/view3d.js').LAYERS,
    cutRange: require('../docs/view3d.js').cutRange,
    mount: () => {
      viewer.mounts++;
      return new Proxy({}, { get: (_, name) => (...args) => viewer.calls.push([name, ...args]) });
    }
  };
  const page = context.FLUE_TEST.page, box = get('#view3d');
  const answer = (height_mm) => {
    const rec = page.engine().recommend({ appliance: 'wood_stove', task: 'new_build', location: 'inside', connection: 'back', outlet_mm: 150, height_mm, offset_pairs: 0, priority: 'budget' });
    return [rec, rec.compatible.find((c) => c.system.id === 'twin-316')];
  };
  const all = (node = box, out = []) => { out.push(node); (node.children || []).forEach((c) => all(c, out)); return out; };
  const button = (label) => all().find((n) => n.tag === 'button' && n.textContent === label);
  const row = (n) => all().filter((x) => x.className === 'view3d-line')[n];
  const click = (node) => node.on.click();
  const status = () => all().find((n) => n.className === 'view3d-picked').textContent;
  const arrives = () => { context.THREE = {}; scripts.at(-1).on.load(); };
  const fails = () => scripts.at(-1).on.error();
  const tools = () => ['Zoom to part', 'Show only selection', 'Clear selection'].map((l) => !button(l).disabled);
  const named = (name) => viewer.calls.filter((c) => c[0] === name);
  return { page, answer, button, row, click, status, arrives, fails, tools, named, viewer, scripts, box };
}

function open(p, height_mm = 6000) {
  p.page.view3d(...p.answer(height_mm));
  p.click(p.button('Show the 3D view'));
}

test('3D page: before the library arrives a part can be chosen, but not zoomed to or shown alone', () => {
  const p = loadPage();
  open(p);
  p.click(p.row(1));
  assert.deepEqual(p.tools(), [false, false, true]);
  assert.match(p.status(), /line 2 of the parts list/);

  p.arrives();
  assert.deepEqual(p.tools(), [true, true, true]);
  assert.equal(p.button('Show only selection').getAttribute('aria-pressed'), 'false');
  assert.equal(JSON.stringify(p.named('select').at(-1)[1]), '{"line":2}', 'the picture takes up the choice');
  assert.equal(p.named('isolate').length, 0);

  p.click(p.button('Show only selection'));
  assert.equal(p.button('Show only selection').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(p.named('isolate').at(-1), ['isolate', true]);
});

test('3D page: asked again while loading, the library is fetched once and only the latest kit is drawn', () => {
  const p = loadPage();
  open(p, 6000);
  p.page.view3d(...p.answer(9000));
  assert.equal(p.scripts.length, 1);
  p.arrives();
  assert.equal(p.viewer.mounts, 1);
  assert.equal(p.named('show').length, 1);
  const pieces = (h) => p.answer(h)[1].kit.pieces;
  assert.ok(pieces(9000) > pieces(6000));
  assert.equal(p.named('show')[0][1].instances.length, pieces(9000));
});

test('3D page: closed while loading, nothing is drawn', () => {
  const p = loadPage();
  open(p);
  p.click(p.button('Hide the 3D view'));
  p.arrives();
  assert.equal(p.viewer.mounts, 0);
});

test('3D page: without the library the message stays, and opening again tries again', () => {
  const p = loadPage();
  open(p);
  p.click(p.row(0));
  p.fails();
  const message = p.status();
  assert.deepEqual(p.tools(), [false, false, true]);
  p.click(p.row(1));
  assert.equal(p.status(), message);
  assert.deepEqual(p.tools(), [false, false, true]);

  p.click(p.button('Hide the 3D view'));
  p.click(p.button('Show the 3D view'));
  assert.equal(p.scripts.length, 2);
  p.arrives();
  assert.equal(p.viewer.mounts, 1);
});

test('3D page: the panel under the picture can be put away, and stays so when the kit changes', () => {
  const p = loadPage();
  const panel = () => { const found = []; (function walk(n) { if (n.className === 'view3d-panel') found.push(n); (n.children || []).forEach(walk); })(p.box); return found[0]; };
  open(p, 6000);
  p.arrives();
  assert.equal(panel().hidden, false);
  p.click(p.button('Hide the panel'));
  assert.equal(panel().hidden, true);

  p.page.view3d(...p.answer(9000));
  assert.equal(panel().hidden, true);
  assert.equal(p.button('Show the panel').getAttribute('aria-expanded'), 'false');
  p.click(p.button('Show the panel'));
  assert.equal(panel().hidden, false);
});
