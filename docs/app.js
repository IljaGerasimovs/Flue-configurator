/* Flue configurator UI. Plain JS, no framework. Text always goes through textContent. */
(function () {
  'use strict';

  var D = window.FLUE_DATA;
  var LANGS = ['en', 'ru'];
  var DEFAULT_INPUT = { appliance: 'wood_stove', task: 'new_build', location: 'inside', outlet_mm: 150, height_mm: 6000, shaft_mm: 200, shaft_depth_mm: 200, shaft_shape: 'rect', flue_mm: null, offset_pairs: 0, offset_mm: 300, priority: 'budget', connection: 'top' };
  var EMPTY_ROOF = { kind: '', pitch: '', distance: '', ridge: '', surface: '' };   // what the person typed, in metres
  var state = { lang: 'en', catalog: 'clean', tab: 'config', selected: null, input: Object.assign({}, DEFAULT_INPUT), roof: Object.assign({}, EMPTY_ROOF), roofOpen: false, wall: '', wallMaterial: 'unknown', floors: '', run: '', rise: '', wallOpen: false };
  var LZ = null;          // localized data for the current language
  var engine = null;
  var last = null;
  var $ = function (sel) { return document.querySelector(sel); };

  // --- storage that may be missing (private windows, file://) ---------------------
  function store(key, value) {
    try { if (value === undefined) return window.localStorage.getItem(key); window.localStorage.setItem(key, value); } catch (e) { /* ignore */ }
    return null;
  }

  // --- language -----------------------------------------------------------------
  function T(key, vars) {
    // an open fireplace has no collar: a text that speaks of one has a second form, marked _hood
    if (appliance().outlet_kind === 'hood' && LZ.ui[key + '_hood']) key += '_hood';
    var t = LZ.ui[key];
    if (t === undefined) t = D.i18n.en.ui[key];
    if (t === undefined) return key;
    return FlueLocalize.fill(t, vars);
  }
  function tList(key) { return LZ.ui[key] || D.i18n.en.ui[key] || []; }
  var rules = function () { return LZ.rules; };
  var locale = function () { return state.lang === 'ru' ? 'ru-RU' : 'en-GB'; };
  var eur = function (x) {
    var n = x.toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return state.lang === 'ru' ? n + ' €' : '€' + n;
  };
  var num = function (x) { return x.toLocaleString(locale()); };
  var cap = function (t) { return t.charAt(0).toUpperCase() + t.slice(1); };

  function pickLang() {
    var q = /[?&]lang=(\w+)/.exec(window.location.search || '');
    if (q && LANGS.indexOf(q[1]) >= 0) return q[1];
    var saved = store('flue-lang');
    if (saved && LANGS.indexOf(saved) >= 0) return saved;
    return /^ru/i.test(navigator.language || '') ? 'ru' : 'en';
  }

  function buildLocalized() {
    LZ = FlueLocalize.localize({ rules: D.rules, systems: D.systems }, D.i18n[state.lang]);
  }
  function rebuildEngine() {
    var catalog = state.catalog === 'dirty' ? D.catalogDirty : D.catalog;
    engine = FlueEngine.createEngine({ systems: LZ.systems, rules: LZ.rules, catalog: catalog });
  }

  // --- tiny DOM helpers -------------------------------------------------
  function h(tag, attrs) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === false || v === null || v === undefined) return;
      if (k === 'class') el.className = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { append(el, x); });
    else el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  var SVGNS = 'http://www.w3.org/2000/svg';
  function s(tag, attrs) {
    var el = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { if (attrs[k] !== null && attrs[k] !== undefined) el.setAttribute(k, attrs[k]); });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }

  // --- static texts ---------------------------------------------------------
  function applyStatic() {
    document.documentElement.lang = state.lang;
    document.title = T('page_title');
    var meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute('content', T('page_description'));
    Array.prototype.forEach.call(document.querySelectorAll('[data-t]'), function (el) { el.textContent = T(el.getAttribute('data-t')); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-t-title]'), function (el) { el.setAttribute('title', T(el.getAttribute('data-t-title'))); });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="lang"]'), function (r) { r.checked = r.value === state.lang; });
    $('#lang-group').setAttribute('aria-label', T('lang_label'));
    $('#form').setAttribute('aria-label', T('form_title'));
    $('#drawing').setAttribute('aria-label', T('drawing_title'));
  }

  function renderIntro() {
    var box = $('#intro');
    var saved = store('flue-intro');
    var wasOpen = box.hasAttribute('data-ready') ? box.open : saved ? saved !== 'closed' : window.innerWidth >= 860;
    box.textContent = '';
    box.setAttribute('data-ready', '1');
    box.open = wasOpen;
    box.appendChild(h('summary', null, T('intro_title')));
    box.appendChild(h('ol', { class: 'intro-steps' }, [1, 2, 3].map(function (n) {
      return h('li', null, h('span', { class: 'n' }, n), h('div', null, h('b', null, T('intro_' + n + '_t')), h('span', { class: 'd' }, T('intro_' + n + '_d'))));
    })));
  }

  function renderGlossary() {
    var box = $('#glossary');
    var wasOpen = box.open;
    box.textContent = '';
    box.appendChild(h('summary', null, T('glossary_title')));
    box.appendChild(h('div', { class: 'inner' }, h('p', null, T('glossary_intro')),
      h('dl', null, tList('glossary').map(function (g) { return h('div', null, h('dt', null, g.t), h('dd', null, g.d)); }))));
    box.open = wasOpen;
  }

  // --- form ---------------------------------------------------------------
  function byId(list, id) { return list.filter(function (x) { return x.id === id; })[0]; }
  function appliance() { return byId(rules().appliances, state.input.appliance); }

  /** Radio cards: a label and a short explanation under it. */
  function choice(name, options, value, disabledIds) {
    return h('div', { class: 'choice' }, options.map(function (o) {
      var disabled = disabledIds && disabledIds.indexOf(o.id) >= 0;
      return h('label', null,
        h('input', { type: 'radio', name: name, value: o.id, checked: o.id === value, disabled: disabled }),
        h('span', null, o.label),
        o.hint ? h('small', null, o.hint) : null);
    }));
  }
  function stepTitle(n, text) { return [h('span', { class: 'step', 'aria-label': T('step', { n: n }) }, n), h('span', null, text)]; }

  function renderForm() {
    var inp = state.input, app = appliance(), retro = inp.task === 'retrofit_liner', R = rules();
    if (app.typical_outlets_mm.indexOf(inp.outlet_mm) < 0) inp.outlet_mm = app.typical_outlets_mm[Math.min(1, app.typical_outlets_mm.length - 1)];
    // the flue diameters that can be chosen depend on the appliance and its outlet; a choice that no longer exists goes back to automatic
    var flueOpts = engine.flueOptions(inp.appliance, inp.outlet_mm);
    if (inp.flue_mm && !flueOpts.some(function (o) { return o.mm === inp.flue_mm; })) inp.flue_mm = null;
    var onFacade = inp.location === 'outside' && inp.task !== 'retrofit_liner';
    if (app.connections && app.connections.indexOf(inp.connection) < 0) inp.connection = app.connections[0];
    var form = $('#form');
    var focusId = document.activeElement && document.activeElement.id;
    form.textContent = '';
    form.appendChild(h('h2', null, T('form_title')));

    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'lbl', for: 'f-app' }, stepTitle(1, T('q_appliance'))),
      h('select', { id: 'f-app', name: 'appliance' }, R.appliances.map(function (a) { return h('option', { value: a.id, selected: a.id === inp.appliance }, a.label); })),
      h('p', { class: 'hint' }, app.hint || T('q_appliance_hint'))));

    // an open fireplace has no collar: its outlet and the side it is on are asked about in other words, or not at all
    var hood = app.outlet_kind === 'hood';
    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'lbl', for: 'f-outlet' }, stepTitle(2, T('q_outlet'))),
      h('select', { id: 'f-outlet', name: 'outlet_mm' }, app.typical_outlets_mm.map(function (d) { return h('option', { value: d, selected: d === inp.outlet_mm }, 'Ø' + d + ' ' + T('unit_mm')); })),
      h('p', { class: 'hint' }, T('q_outlet_hint')),
      hood ? h('p', { class: 'hint' }, T('q_outlet_hood_lv')) : null,
      h('label', { class: 'sub-lbl', for: 'f-flue' }, T('q_flue')),
      h('select', { id: 'f-flue', name: 'flue_mm' }, [h('option', { value: '', selected: !inp.flue_mm }, T('flue_auto'))].concat(flueOpts.map(function (o) { return h('option', { value: o.mm, selected: o.mm === inp.flue_mm }, 'Ø' + o.mm + ' ' + T('unit_mm')); }))),
      h('p', { class: 'hint' }, T('q_flue_hint', { n: D.rules.params.max_step_up_mm }))));

    form.appendChild(h('fieldset', { class: 'field' },
      h('legend', null, stepTitle(3, T('q_connection'))),
      app.connections && app.connections.length === 1 ? null : choice('connection', R.connections, inp.connection),
      h('p', { class: 'hint' }, T('q_connection_hint')),
      // on the facade the pipe goes through the wall whatever side the outlet is on
      inp.connection === 'back' || onFacade ? h('div', { class: 'run-field' },
        h('label', { class: 'lbl', for: 'f-run' }, h('span', null, T(onFacade ? (inp.connection === 'back' ? 'run_wall' : 'run_wall_top') : 'run'))),
        h('div', { class: 'unit-wrap' }, h('input', { id: 'f-run', name: 'run_mm', type: 'number', min: 0, max: engine.runLimit(onFacade && inp.connection !== 'back').max, step: 50, value: state.run, inputmode: 'numeric', placeholder: '500' }), h('span', null, T('unit_mm'))),
        h('p', { class: 'hint' }, T(onFacade ? (inp.connection === 'back' ? 'run_wall_hint' : 'run_wall_top_hint') : 'run_hint'))) : null,
      // a chimney that takes the connection only from the side needs to know how far above a top outlet that inlet stands
      // shown by update() only while such a chimney is among the answers
      inp.connection === 'top' && !onFacade ? h('div', { class: 'run-field', id: 'rise-field', hidden: true },
        h('label', { class: 'lbl', for: 'f-rise' }, h('span', null, T('rise'))),
        h('div', { class: 'unit-wrap' }, h('input', { id: 'f-rise', name: 'rise_mm', type: 'number', min: 200, max: 2000, step: 50, value: state.rise, inputmode: 'numeric', placeholder: '500' }), h('span', null, T('unit_mm'))),
        h('p', { class: 'hint' }, T('rise_hint'))) : null));

    form.appendChild(h('fieldset', { class: 'field' },
      h('legend', null, stepTitle(4, T('q_task'))),
      choice('task', R.tasks, inp.task)));

    form.appendChild(h('fieldset', { class: 'field' },
      h('legend', null, stepTitle(5, T('q_location'))),
      choice('location', R.locations, retro ? 'inside' : inp.location, retro ? ['outside'] : null),
      retro ? h('p', { class: 'hint' }, T('q_location_retro')) : null));

    if (retro) {
      // an existing channel is usually rectangular or square, sometimes round
      var round = inp.shaft_shape === 'round';
      var dim = function (id, name, label, value) {
        return h('div', { class: 'dim' },
          h('label', { for: id }, label),
          h('div', { class: 'unit-wrap' }, h('input', { id: id, name: name, type: 'number', min: 80, max: 600, step: 5, value: value, inputmode: 'numeric' }), h('span', null, T('unit_mm'))));
      };
      form.appendChild(h('fieldset', { class: 'field' },
        h('legend', null, stepTitle(6, T('q_shaft'))),
        h('select', { id: 'f-shape', name: 'shaft_shape', 'aria-label': T('shaft_shape') }, [['rect', 'shaft_shape_rect'], ['round', 'shaft_shape_round']].map(function (k) { return h('option', { value: k[0], selected: k[0] === inp.shaft_shape }, T(k[1])); })),
        h('div', { class: 'dim-row' }, round
          ? [dim('f-shaft', 'shaft_mm', T('shaft_diameter'), inp.shaft_mm)]
          : [dim('f-shaft', 'shaft_mm', T('shaft_width'), inp.shaft_mm), dim('f-shaft-d', 'shaft_depth_mm', T('shaft_depth'), inp.shaft_depth_mm)]),
        h('p', { class: 'hint' }, T('q_shaft_hint'))));
    }

    var n = retro ? 7 : 6;
    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'lbl', for: 'f-height' }, stepTitle(n, T('q_height'))),
      h('div', { class: 'unit-wrap' }, h('input', { id: 'f-height', name: 'height_m', type: 'number', min: 1, max: 20, step: 0.1, value: String(inp.height_mm / 1000), inputmode: 'decimal' }), h('span', null, T('unit_m'))),
      h('p', { class: 'hint' }, T('q_height_hint')),
      h('p', { class: 'hint' }, T('q_height_help'))));

    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'lbl', for: 'f-off' }, stepTitle(n + 1, T('q_offsets'))),
      h('select', { id: 'f-off', name: 'offset_pairs' }, [0, 1, 2].map(function (k) { return h('option', { value: k, selected: k === inp.offset_pairs }, T('offsets_' + k)); })),
      h('p', { class: 'hint' }, T('q_offsets_hint')),
      inp.offset_pairs > 0 ? [h('label', { class: 'lbl', for: 'f-offmm' }, h('span', null, T('offset_mm'))),
        h('div', { class: 'unit-wrap' }, h('input', { id: 'f-offmm', name: 'offset_mm', type: 'number', min: 200, max: 600, step: 10, value: inp.offset_mm, inputmode: 'numeric' }), h('span', null, T('unit_mm'))),
        h('p', { class: 'hint' }, T('offset_mm_hint'))] : null));

    form.appendChild(h('fieldset', { class: 'field' },
      h('legend', null, stepTitle(n + 2, T('q_priority'))),
      choice('priority', R.priorities, inp.priority)));

    form.appendChild(roofSection());
    form.appendChild(wallSection());

    if (focusId) { var f = document.getElementById(focusId); if (f) f.focus(); }
  }

  /** The optional roof block: a collapsed section, so the form stays short for people who skip it. */
  function roofSection() {
    var r = state.roof;
    function num(id, name, label, hint, value, unit, max) {
      return h('div', { class: 'field' },
        h('label', { class: 'lbl', for: id }, h('span', null, label)),
        h('div', { class: 'unit-wrap' }, h('input', { id: id, name: name, type: 'number', min: 0, max: max || 30, step: max ? 1 : 0.01, value: value, inputmode: 'decimal' }), h('span', null, unit || T('unit_m'))),
        h('p', { class: 'hint' }, hint));
    }
    var kinds = [['', 'roof_none'], ['pitched', 'roof_pitched'], ['flat', 'roof_flat']];
    var inner = [h('p', { class: 'hint' }, T('q_roof_hint')),
      h('div', { class: 'field' },
        h('label', { class: 'lbl', for: 'f-roof-kind' }, h('span', null, T('roof_kind'))),
        h('select', { id: 'f-roof-kind', name: 'roof_kind' }, kinds.map(function (k) { return h('option', { value: k[0], selected: k[0] === r.kind }, T(k[1])); })))];
    if (r.kind === 'pitched') {
      inner.push(num('f-roof-p', 'roof_pitch', T('roof_pitch'), T('roof_pitch_hint'), r.pitch, T('unit_deg'), 50));
      inner.push(num('f-roof-d', 'roof_distance', T('roof_ridge_distance'), T('roof_ridge_distance_hint'), r.distance));
      inner.push(num('f-roof-r', 'roof_ridge', T('roof_ridge_height'), T('roof_ridge_height_hint'), r.ridge));
    }
    if (r.kind) inner.push(num('f-roof-s', 'roof_surface', T('roof_surface'), T('roof_surface_hint'), r.surface));
    if (r.kind) inner.push(h('p', { class: 'hint', id: 'roof-incomplete', hidden: !!roofFromDraft() }, T('roof_incomplete')));
    var det = h('details', { class: 'roof-block', id: 'roof-block' }, h('summary', null, T('q_roof')), h('div', { class: 'inner' }, inner));
    if (state.roofOpen || r.kind) det.open = true;
    det.addEventListener('toggle', function () { state.roofOpen = det.open; });
    return det;
  }

  /** The optional wall block: the gap between the flue and the wall decides the size of the wall brackets. */
  function wallSection() {
    var det = h('details', { class: 'roof-block', id: 'wall-block' }, h('summary', null, T('q_wall')),
      h('div', { class: 'inner' }, [h('p', { class: 'hint' }, T('q_wall_hint')),
        h('div', { class: 'field' },
          h('label', { class: 'lbl', for: 'f-wall' }, h('span', null, T('wall_gap'))),
          h('div', { class: 'unit-wrap' }, h('input', { id: 'f-wall', name: 'wall_gap', type: 'number', min: 50, max: 800, step: 10, value: state.wall, inputmode: 'numeric' }), h('span', null, T('unit_mm'))),
          h('p', { class: 'hint' }, T('wall_gap_hint'))),
        h('div', { class: 'field' },
          h('label', { class: 'lbl', for: 'f-wall-material' }, h('span', null, T('wall_material'))),
          h('select', { id: 'f-wall-material', name: 'wall_material' }, ['unknown', 'combustible', 'non_combustible'].map(function (m) { return h('option', { value: m, selected: m === state.wallMaterial }, T('wall_material_' + m)); }))),
        h('div', { class: 'field' },
          h('label', { class: 'lbl', for: 'f-floors' }, h('span', null, T('floors'))),
          h('div', { class: 'unit-wrap' }, h('input', { id: 'f-floors', name: 'floors', type: 'number', min: 0, max: 6, step: 1, value: state.floors, inputmode: 'numeric' }), h('span', null, T('unit_floors'))),
          h('p', { class: 'hint' }, T('floors_hint')))]));
    if (state.wallOpen || state.wall !== '' || state.floors !== '' || state.wallMaterial !== 'unknown') det.open = true;
    det.addEventListener('toggle', function () { state.wallOpen = det.open; });
    return det;
  }

  /** What the engine gets from the roof and wall fields. Empty means "not given". */
  function syncOptional() {
    var r = state.roof;
    state.input.roof = roofFromDraft();
    state.input.roof_pitch_deg = r.kind === 'flat' ? 0 : (r.kind === 'pitched' && r.pitch !== '' ? Number(r.pitch) : null);
    state.input.wall_gap_mm = state.wall === '' ? null : Number(state.wall);
    state.input.floors = state.floors === '' ? null : Number(state.floors);
    state.input.wall_material = state.wallMaterial;
    state.input.run_mm = state.run === '' ? null : Number(state.run);
    state.input.rise_mm = state.rise === '' ? null : Number(state.rise);
  }

  /** Turns the typed metres into the engine's input. Returns null while a number is still missing. */
  function roofFromDraft() {
    var r = state.roof, out = null;
    function mm(v) { return v === '' || isNaN(Number(v)) ? null : Math.round(Number(v) * 1000); }
    if (r.kind === 'flat') out = { kind: 'flat', surface_height_mm: mm(r.surface) };
    else if (r.kind === 'pitched') out = { kind: 'pitched', ridge_distance_mm: mm(r.distance), ridge_height_mm: mm(r.ridge), surface_height_mm: mm(r.surface) };
    if (!out) return null;
    for (var k in out) if (out[k] === null) return null;
    return out;
  }

  function readForm(ev) {
    var t = ev.target, inp = state.input;
    if (!t.name || t.name === 'lang' || t.name === 'catalog') return;
    if (t.name === 'run_mm') { state.run = t.value; syncOptional(); state.selected = null; update(); return; }
    if (t.name === 'rise_mm') { state.rise = t.value; syncOptional(); state.selected = null; update(); return; }
    if (t.name === 'floors') { state.floors = t.value; syncOptional(); update(); return; }
    if (t.name === 'wall_material') { state.wallMaterial = t.value; syncOptional(); update(); return; }
    if (t.name === 'wall_gap') { state.wall = t.value; syncOptional(); state.selected = null; update(); return; }
    if (t.name.indexOf('roof_') === 0) {
      var key = { roof_kind: 'kind', roof_pitch: 'pitch', roof_distance: 'distance', roof_ridge: 'ridge', roof_surface: 'surface' }[t.name];
      state.roof[key] = t.value;
      syncOptional();
      if (t.name === 'roof_kind') renderForm();
      var note = document.getElementById('roof-incomplete');
      if (note) note.hidden = !!state.input.roof;
      update();
      return;
    }
    if (t.name === 'height_m' && (t.value === '' || isNaN(Number(t.value)))) { inp.height_mm = 0; update(); return; }
    if (t.name === 'flue_mm') { inp.flue_mm = t.value === '' ? null : Number(t.value); state.selected = null; update(); return; }
    if (t.name === 'shaft_shape') { inp.shaft_shape = t.value; renderForm(); state.selected = null; update(); return; }
    if ((t.name === 'shaft_mm' || t.name === 'shaft_depth_mm') && (t.value === '' || isNaN(Number(t.value)))) { inp[t.name] = 0; update(); return; }
    if (t.type === 'number' && (t.value === '' || isNaN(Number(t.value)))) return;
    if (t.name === 'height_m') inp.height_mm = Math.round(Number(t.value) * 1000);
    else if (['outlet_mm', 'shaft_mm', 'shaft_depth_mm', 'offset_pairs', 'offset_mm'].indexOf(t.name) >= 0) inp[t.name] = Number(t.value);
    else inp[t.name] = t.value;
    if (t.name === 'appliance' || t.name === 'task' || t.name === 'connection' || t.name === 'outlet_mm' || t.name === 'location' || t.name === 'offset_pairs') renderForm();
    state.selected = null;
    update();
  }

  // --- part names --------------------------------------------------------------
  var ORDER = ['START', 'BASE', 'TEE', 'CLEAN', 'DRAIN', 'SUPPORT', 'INSPECT', 'PIPE', 'ELBOW45', 'BRACKET', 'PLATE', 'JOIST', 'BRACE', 'FLASH', 'COLLAR', 'CLAMP', 'CAP'];
  function partTitle(type, sys) { return cap((sys.part_names && sys.part_names[type]) || LZ.rules.part_types[type] || type); }
  function lineName(l, sys, d) {
    return lineBaseName(l, sys, d) + (l.horizontal ? ' (' + T('horizontal_section') + ')' : l.slanted ? ' (' + T('slanted_section') + ')' : '');
  }
  function lineBaseName(l, sys, d) {
    if (state.lang === 'en') return l.name;
    if (l.part_type === 'PIPE') return cap(sys.pipe_label) + ' Ø' + d + ' × ' + l.length_mm + ' ' + T('unit_mm');
    var variant = l.variant ? ', ' + FlueLocalize.fill(LZ.rules.messages['variant_' + l.part_type], l.variant) : '';
    return partTitle(l.part_type, sys) + ' Ø' + d + variant;
  }

  // --- drawing ---------------------------------------------------------------
  function wrapText(text, max) {
    var words = text.split(' '), lines = [''];
    words.forEach(function (w) {
      var cur = lines[lines.length - 1];
      if (cur && (cur + ' ' + w).length > max) lines.push(w); else lines[lines.length - 1] = cur ? cur + ' ' + w : w;
    });
    return lines.slice(0, 3);
  }

  /** Spreads labels so that no two are closer than gap, keeping them inside [lo, hi]. */
  function spread(items, gap, lo, hi) {
    items.sort(function (a, b) { return a.ay - b.ay; });
    var prev = lo - gap;
    items.forEach(function (it) { it.ly = Math.max(it.ay, prev + gap); prev = it.ly; });
    var next = hi + gap;
    for (var i = items.length - 1; i >= 0; i--) { items[i].ly = Math.min(items[i].ly, next - gap); next = items[i].ly; }
  }

  function renderDrawing(rec, sel) {
    var box = $('#drawing');
    box.textContent = '';
    box.appendChild(h('h2', { class: 'drawing-title' }, T('drawing_title')));
    if (!sel) { box.appendChild(h('div', { class: 'empty' }, T('drawing_empty'))); return; }

    var sys = sel.system, kit = sel.kit, d = sel.diameter, H = rec.input.height_mm;
    var inside = rec.input.location === 'inside';
    var side = rec.input.connection === 'back' || kit.below_axis_mm > 0;   // the appliance stands beside the flue
    var bent = side && rec.input.connection !== 'back';  // a top outlet joining from the side: the pipe goes up from the appliance and turns
    var style = sys.draw || 'double_wall';
    var hasWall = style === 'double_wall' || style === 'single_wall';
    var black = sys.id === 'twin-black';
    // y0 is the foot of the flue, where its height is measured from. Beside an appliance the cleaning section and the drain go below it
    var W = 440, HH = 640, floorY = 604, y0 = side ? floorY - 72 : floorY - 48, topLimit = 64;
    var lines = kit.lines, byType = {};
    lines.forEach(function (l) { (byType[l.part_type] = byType[l.part_type] || []).push(l); });
    var below = kit.below_axis_mm || 0;                    // the part of the foot piece under the axis the height is measured from
    var rise = kit.rise_mm || 0;                          // of the height, the part between a top outlet and the branch: not drawn to scale
    var scale = (y0 - topLimit) / (Math.max(kit.achieved_mm, H) - rise + below);
    var clamp = function (v, lo, hi) { return Math.max(lo, Math.min(hi, v)); };

    // sizes (px)
    var pw = 8 + d * 0.1;                                  // drawn width of the inner pipe
    // inside of the brick channel in px: the entered width against the pipe's outer diameter
    var channelPx = Math.max(pw + 14, Math.min(96, pw * rec.input.shaft_mm / (d + (sys.outer_extra_mm || 0))));
    var ow = style === 'liner' ? channelPx + 28 : style === 'ceramic' ? 44 + d * 0.28 : style === 'single_wall' ? 16 + d * 0.12 : 24 + d * 0.15;
    // the horizontal pipe from the appliance to the tee is drawn at the scale of the height, kept inside the picture
    var runMm = rec.input.run_mm || 0;
    var runPx = runMm > 0 ? Math.max(10, runMm * scale) : 0;
    var wallL = inside ? 44 : 128, wallR = wallL + 36;
    var gapWall = side && !inside ? clamp(runPx - 28, 24, 100) : 48;   // on the facade the pipe crosses the wall, so the wall-to-flue gap carries the rest of it
    // The masonry cladding round a block chimney, and the clearance the floors keep from it, at the scale the block itself is drawn across
    var clad = sys.cladding_mm || 0;
    var acrossPx = clad ? ow / (d + sys.outer_extra_mm) : 0;
    var cladPx = clad * acrossPx, clearPx = clad ? sys.clearance_mm * acrossPx : 0;
    var girth = ow / 2 + cladPx;                           // half the width of the chimney as it is seen: with its cladding, where it has one
    var cx = hasWall ? wallR + gapWall + ow / 2 : clad ? 184 : 176;
    var fLeft = cx - ow / 2, fRight = cx + ow / 2;
    var footLine = (byType.TEE || byType.START)[0];
    var minStart = style === 'ceramic' ? 34 : side ? 22 : 14;           // room for the branch and, on ceramic, the door
    // the installation plan of the engine says where each part stands, and the drawing takes every place from it
    var plan = kit.layout;
    var planned = function (type) { return plan.inline.concat(plan.fixed).filter(function (p) { return p.part_type === type; }); };
    // every shape that stands for a part of the plan carries its name and place, so that the two can be checked against each other
    var mark = function (p) { return p ? p.part_type + '@' + (p.horizontal ? 'x' + p.from_x_mm : p.from_mm !== undefined ? p.from_mm : p.at_mm) : null; };
    var first = function (type) { return planned(type)[0]; };
    var footSeg = plan.inline.filter(function (p) { return p.part_type === 'START' || p.part_type === 'TEE'; })[0];
    var column = plan.inline.slice(plan.inline.indexOf(footSeg));                  // the flue itself, bottom to top
    var bend = plan.inline.slice(0, plan.inline.indexOf(footSeg)).filter(function (p) { return p.part_type === 'ELBOW45'; });   // on the way from the appliance
    var pipeSegs = column.filter(function (x) { return x.part_type === 'PIPE' && !x.slanted; });
    var offsetSegs = column.filter(function (x) { return x.part_type === 'ELBOW45' || x.slanted; });

    // small parts are drawn taller than they are, so that they can be made out
    var drainPart = byType.DRAIN ? byType.DRAIN[0] : null;
    var doorPart = byType.INSPECT ? byType.INSPECT[0] : null;
    // an offset is drawn at one scale up and across, so that it keeps its 45°; a small one is enlarged
    var offMm = kit.offset ? kit.offset.pairs * kit.offset.rise_mm : 0;
    var offScale = kit.offset ? Math.max(scale, 70 / kit.offset.rise_mm) : 0;
    var lift = [[footLine, minStart], [drainPart, 18]].concat(planned('INSPECT').map(function () { return [doorPart, 26]; })).reduce(function (n, p) { return n + (p[0] ? Math.max(0, p[1] - p[0].length_mm * scale) : 0); }, offMm * (offScale - scale));
    scale *= 1 - lift / (y0 - topLimit);   // a part drawn taller takes that room from the rest
    var startPx = Math.max(minStart, footLine.length_mm * scale);
    var drainPx = drainPart ? Math.max(18, drainPart.length_mm * scale) : 0;
    var doorPx = doorPart ? Math.max(26, doorPart.length_mm * scale) : 0;
    var cleanPx = byType.CLEAN ? Math.max(30, byType.CLEAN[0].length_mm * scale) : 0;
    var capPx = Math.max(16, byType.CAP[0].length_mm * scale);
    var heightPx = function (x) {
      if (x === footSeg) return startPx;
      if (x.part_type === 'ELBOW45' || x.slanted) return (x.to_mm - x.from_mm) * offScale;
      if (x.part_type === 'PIPE') return Math.max(1.5, (x.to_mm - x.from_mm) * scale);
      return x.part_type === 'DRAIN' ? drainPx : x.part_type === 'INSPECT' ? doorPx : capPx;
    };
    var pipesPx = pipeSegs.reduce(function (n, x) { return n + heightPx(x); }, 0);
    var sY = y0 - startPx;
    var pipeY = sY - drainPx - (drainPart ? doorPx : 0);    // where the pipes start
    var topY = column.reduce(function (n, x) { return n - heightPx(x); }, y0);
    var crownY = topY + capPx;
    // the zero of the flue height: its foot, or the axis of the branch when the appliance joins from the back or side
    var zeroY = sY + startPx * (1 - below / footLine.length_mm);

    // a height of the plan in the picture: it goes segment by segment
    var marks = [[footSeg.from_mm, y0]], yy = y0;
    column.forEach(function (x) { yy -= heightPx(x); marks.push([x.to_mm, yy]); });
    // the cleaning section hangs below the tee: the scale there goes by its catalog length, so that the plan alone says where it stands
    if (byType.CLEAN) marks.unshift([footSeg.from_mm - byType.CLEAN[0].length_mm, y0 + cleanPx]);
    var yAt = function (mm) {
      var i = 1;
      while (i < marks.length - 1 && mm > marks[i][0]) i++;
      var a = marks[i - 1], b = marks[i];
      return a[1] + (b[1] - a[1]) * (mm - a[0]) / (b[0] - a[0]);
    };
    // how far the axis of the flue has moved sideways, in the picture: a line through the ends of the segments and the corners of the elbows
    var sx = function (off) { return (off || 0) * offScale; };
    var axisLine = [[y0, 0]];                               // [y, shift], bottom to top
    column.forEach(function (x) {
      if (x.corner_mm !== undefined) axisLine.push([yAt(x.corner_mm), sx(x.corner_off_mm)]);
      axisLine.push([yAt(x.to_mm), sx(x.to_off_mm)]);
    });
    var shiftAt = function (y) {
      for (var i = 1; i < axisLine.length; i++) {
        var a = axisLine[i - 1], b = axisLine[i];
        if (y >= b[0]) return y >= a[0] ? a[1] : b[1] + (a[1] - b[1]) * (y - b[0]) / (a[0] - b[0]);
      }
      return axisLine[axisLine.length - 1][1];
    };
    var planAt = function (kind) { return plan.crossings.filter(function (c) { return c.kind === kind; }).map(function (c) { return yAt(c.at_mm); }); };

    var pipeW = style === 'liner' ? pw : ow;              // what the elbows and the labels of the pipe go by

    // roof (inside) and wall height
    var roofCross = inside ? planAt('roof')[0] : topY + Math.min(Math.max(1000 * scale, 34), 0.32 * (y0 - topY));
    if (window.FLUE_TEST) window.FLUE_TEST.yAt = yAt;
    // the height of a mounted part in the picture
    var yOf = function (p) { return yAt(p.at_mm); };
    var slope = Math.min(Math.tan(rec.input.pitch_deg * Math.PI / 180), 3);              // the pitch the engine used, not a fixed one
    var roofX = cx + shiftAt(roofCross);
    var roofY = function (x) { return roofCross - (x - roofX) * slope; };
    var wallTop = inside ? roofY(wallL) : planAt('eave')[0];
    var bracketMm = planned('BRACKET').map(function (p) { return p.at_mm; });
    var rx2 = clamp(roofX + (roofCross - 40) / Math.max(slope, 0.05), fRight + 44, 330);
    var appLabel = cap(rec.appliance.short.replace(/^(a|an) /, ''));
    var appW = Math.max(92, Math.max.apply(null, appLabel.split(' ').map(function (w) { return w.length; })) * 6.5 + 8);   // wide enough for the longest word
    var tyArm = zeroY;                                      // height of the tee arm, used when the appliance stands beside the flue
    // the appliance: under the flue when the outlet is on top, beside it (with the pipe between) when the outlet is at the back or side
    var outY = side && kit.slope_mm ? yAt(rise) : tyArm;    // the run rises to the tee, so the appliance outlet stands that much lower
    var aTop = bent ? outY + clamp(rise * scale, 16, 46) : side ? outY - 8 : y0 + 10, ax1, ax2, runDraw = 0;
    if (!side) { ax1 = inside ? cx - 60 : 16; ax2 = inside ? cx + 60 : wallL; }
    else if (inside) { var edge = style === 'liner' || clad ? 378 : 330;   // a brick shaft or cladding is wide, so the appliance beside it may reach further right
      runDraw = clamp(runPx, 0, Math.max(0, edge - appW - (fRight + cladPx + 8))); ax1 = fRight + cladPx + 8 + runDraw; ax2 = Math.min(ax1 + appW, edge); }
    else {
      var indoor = plan.wall ? plan.wall.from_x_mm : 0;     // the appliance stands off the wall when the pipe is longer than wall and gap
      ax1 = 40; ax2 = wallL - (indoor > 0 ? clamp(indoor * scale, 8, 36) : 0); runDraw = (fLeft - 8) - ax2;
    }
    var floorRight = side && inside ? Math.max(320, ax2 + 10) : 320;
    var free = side && inside ? -1 : 1;                      // the side of the flue foot that stays free of the appliance, where small parts are drawn

    var svg = s('svg', { viewBox: '0 0 ' + W + ' ' + HH, role: 'img', 'aria-label': T('svg_aria', { name: sys.name, d: d, mm: kit.achieved_mm }) });
    svg.appendChild(s('defs', null,
      s('pattern', { id: 'hatch', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, s('line', { x1: 0, y1: 0, x2: 0, y2: 6, style: 'stroke:var(--steel-2);stroke-width:1.4' })),
      s('pattern', { id: 'brick', width: 8, height: 6, patternUnits: 'userSpaceOnUse' },
        s('rect', { width: 8, height: 6, style: 'fill:var(--steel-1);opacity:0.55' }),
        s('path', { d: 'M0,0H8M0,3H8M4,0V3M0,3V6', style: 'stroke:var(--steel-2);stroke-width:0.8;fill:none' }))));

    var stroke = 'stroke:var(--ink);stroke-opacity:0.5;stroke-width:0.8';
    var textLabel = function (x, y, t, anchor, rot) {
      return s('text', { x: x, y: y, 'text-anchor': anchor || 'start', class: 'svg-text', transform: rot ? 'rotate(' + rot + ' ' + x + ' ' + y + ')' : null }, t);
    };

    // building: floor, wall, roof
    var slabs = [];
    svg.appendChild(s('rect', { x: 20, y: floorY, width: floorRight - 20, height: 14, fill: 'url(#hatch)', style: stroke }));
    svg.appendChild(textLabel(24, floorY + 27, T('svg_floor')));
    // inside the wall goes up to the sloping roof: its top follows the slope, with no gap for a bracket to end in
    var wallTopR = inside ? roofY(wallR) : wallTop;
    svg.appendChild(s('path', { d: 'M' + wallL + ',' + floorY + ' V' + wallTop + ' L' + wallR + ',' + wallTopR + ' V' + floorY + ' Z', fill: 'url(#hatch)', style: stroke, 'data-fix': 'wall' }));
    svg.appendChild(textLabel(wallL + 22, floorY - 12, T('svg_wall'), 'start', -90));
    if (inside) {
      var rx1 = wallL, th = 9;
      svg.appendChild(s('path', { d: 'M' + rx1 + ',' + (roofY(rx1) - th) + ' L' + rx2 + ',' + (roofY(rx2) - th) + ' L' + rx2 + ',' + roofY(rx2) + ' L' + rx1 + ',' + roofY(rx1) + ' Z', fill: 'url(#hatch)', style: stroke, 'data-fix': 'roof' }));
      svg.appendChild(textLabel(wallL + 4, roofY(wallL + 4) - th - 5, T(rec.input.pitch_assumed ? 'svg_roof_assumed' : 'svg_roof_pitch', { n: rec.input.pitch_deg }), 'start', -Math.atan(slope) * 180 / Math.PI));   // runs along the roof, not across it
      // the floors the flue passes through, one slab for each; the flue goes through an opening in each
      slabs = planAt('floor');
      slabs.forEach(function (cy) {
        var fxs = cx + shiftAt(cy), half = clad ? girth + clearPx : ow / 2 + (style === 'liner' ? 0 : 6);
        svg.appendChild(s('rect', { x: wallR, y: cy - 4, width: Math.max(0, fxs - half - wallR), height: 8, fill: 'url(#hatch)', style: stroke, 'data-floor': clad ? 'wall-side' : null }));
        svg.appendChild(s('rect', { x: fxs + half, y: cy - 4, width: Math.max(0, floorRight - (fxs + half)), height: 8, fill: 'url(#hatch)', style: stroke, 'data-floor': clad ? 'open-side' : null }));
      });
    } else {
      svg.appendChild(s('path', { d: 'M' + (wallL - 34) + ',' + (wallTop + 8) + ' L' + (wallR + 6) + ',' + (wallTop - 8) + ' L' + (wallR + 6) + ',' + (wallTop - 1) + ' L' + (wallL - 34) + ',' + (wallTop + 16) + ' Z', fill: 'url(#hatch)', style: stroke }));
    }

    // appliance
    var aH = floorY - aTop;
    svg.appendChild(s('rect', { x: ax1, y: aTop, width: ax2 - ax1, height: aH, rx: 3, style: 'fill:var(--ink);opacity:0.88' }));
    var lns = wrapText(appLabel, Math.floor((ax2 - ax1) / 7.4));
    lns.forEach(function (t, i) {
      svg.appendChild(s('text', { x: (ax1 + ax2) / 2, y: aTop + aH / 2 + 4 - (lns.length - 1) * 6 + i * 12.5, 'text-anchor': 'middle', class: 'svg-text', style: 'fill:var(--panel);font-size:10.5px' }, t));
    });
    if (!side) {
      // neck and, outside, the connector through the wall
      var neck = style === 'liner' ? pw : ow * 0.5;
      svg.appendChild(s('rect', { x: cx - neck / 2, y: y0, width: neck, height: inside ? 10 : 24, style: 'fill:var(--steel-2);' + stroke }));
      if (!inside) svg.appendChild(s('rect', { x: ax2, y: y0 + 10, width: cx + ow * 0.25 - ax2, height: 14, style: 'fill:var(--steel-2);' + stroke }));
    }

    // the existing brick chimney is drawn once, behind the tube: always for a liner, and for a single-wall pipe fitted in an existing chimney
    var inShaft = style === 'liner' || (rec.input.task === 'retrofit_liner' && style === 'single_wall');
    if (inShaft) {
      var shaftFoot = byType.CLEAN ? floorY : y0;   // the brickwork goes down past the cleaning section to the floor
      var mw = style === 'liner' ? ow : ow + 32;
      var labelY = Math.min(y0 - 30, sY - drainPx - doorPx - 40);   // above the drain and the opening in the brickwork
      // a band between two distances from the axis; a liner has offsets only where its chimney bends, so the brickwork goes with it
      var band = function (from, to, style_) {
        if (!kit.offset) return s('rect', { x: cx + from, y: crownY, width: to - from, height: shaftFoot - crownY, fill: style_.fill, style: style_.style });
        var line = [[shaftFoot, 0]].concat(axisLine.filter(function (p) { return p[0] < shaftFoot && p[0] > crownY; }), [[crownY, shiftAt(crownY)]]);
        var side_ = function (dx) { return function (p) { return (cx + p[1] + dx) + ',' + p[0]; }; };
        return s('path', { d: 'M' + line.map(side_(from)).concat(line.slice().reverse().map(side_(to))).join(' L') + ' Z', fill: style_.fill, style: style_.style });
      };
      svg.appendChild(band(-mw / 2, mw / 2, { fill: 'url(#brick)', style: stroke }));
      svg.appendChild(band(-mw / 2 + 14, mw / 2 - 14, { style: 'fill:var(--bg)' }));
      if (shaftFoot === floorY) svg.appendChild(s('rect', { x: cx - mw / 2 + 14, y: floorY - 5, width: mw - 28, height: 5, fill: 'url(#brick)', style: stroke }));
      var labelX = cx + shiftAt(labelY) - mw / 2 + 10.5;
      svg.appendChild(s('text', { x: labelX, y: labelY, class: 'svg-text', style: 'font-size:9.5px', transform: 'rotate(-90 ' + labelX + ' ' + labelY + ')' }, style === 'liner' ? T('svg_masonry_channel', { size: rec.input.shaft_shape === 'round' ? 'Ø' + rec.input.shaft_mm : rec.input.shaft_mm + ' × ' + rec.input.shaft_depth_mm }) : T('svg_masonry')));
    }

    // a block chimney: cut through its cladding, which goes from the floor to where the cap sits, and the pedestal it stands on.
    // Both are site work, so they are edged as such
    if (clad) {
      var crown = yAt(first('CAP').from_mm), under = yOf(first('BASE')) + 4;
      [cx - girth, cx + ow / 2].forEach(function (x) {
        svg.appendChild(s('rect', { x: x, y: crown, width: cladPx, height: floorY - crown, style: 'fill:var(--bg)' }));
        svg.appendChild(s('rect', { x: x, y: crown, width: cladPx, height: floorY - crown, fill: 'url(#brick)', style: 'stroke:var(--ink);stroke-width:1.1;stroke-dasharray:4 2.5;stroke-opacity:0.75', 'data-site': 'cladding' }));
      });
      svg.appendChild(s('rect', { x: fLeft, y: under, width: ow, height: floorY - under, style: 'fill:var(--steel-1);opacity:0.55;stroke:var(--ink);stroke-width:1.1;stroke-dasharray:4 2.5', 'data-site': 'pedestal' }));
      var cladX = cx - ow / 2 - cladPx / 2 + 3, cladY = (roofY(cladX) + floorY) / 2;
      svg.appendChild(s('text', { x: cladX, y: cladY, 'text-anchor': 'middle', class: 'svg-text', style: 'font-size:9.5px', transform: 'rotate(-90 ' + cladX + ' ' + cladY + ')' }, T('svg_cladding', { n: clad })));
    }

    // the flue itself: its straight parts upright, then the offsets
    function marked(el, p) { if (p) el.setAttribute('data-plan', mark(p)); return el; }
    function capShape(y) {
      // round a block the cap covers the cladding as well
      return s('path', { d: 'M' + (cx - girth - 6) + ',' + (y) + ' L' + (cx - girth + 2) + ',' + (y - capPx) + ' L' + (cx + girth - 2) + ',' + (y - capPx) + ' L' + (cx + girth + 6) + ',' + (y) + ' Z', style: 'fill:var(--ink);opacity:0.88' });
    }
    // a cleaning door seen face-on: it opens towards the viewer, into the room, not towards the wall
    function door(g, x, y, w, hh) {
      g.appendChild(s('rect', { x: x - w / 2, y: y, width: w, height: hh, rx: 2.5, style: 'fill:var(--panel);stroke:var(--ink);stroke-width:1.4' }));
      g.appendChild(s('circle', { cx: x + w / 2 - 3.2, cy: y + hh / 2, r: 1.4, style: 'fill:var(--ink)' }));
    }
    // a group for a straight part that stands at a distance from the first axis
    function at(g, off) {
      if (!off) return g;
      var moved = s('g', { transform: 'translate(' + sx(off) + ' 0)' });
      g.appendChild(moved);
      return moved;
    }
    function drawStack(g) {
      var fw = 8 + d * 0.1;
      // start piece
      if (style === 'ceramic') {
        g.appendChild(s('rect', { x: cx - ow / 2, y: sY, width: ow, height: startPx, style: 'fill:var(--steel-1);' + stroke, 'data-plan': mark(footSeg) }));
        door(g, cx, sY + startPx * (side ? 0.55 : 0.3), 16, startPx * (side ? 0.4 : 0.55));
        // the drain at the foot of the base element, closed with its plug
        var nx = cx + free * ow / 2;
        g.appendChild(s('rect', { x: Math.min(nx, nx + free * 9), y: y0 - 11, width: 9, height: 5, style: 'fill:var(--steel-2);' + stroke }));
        g.appendChild(s('rect', { x: Math.min(nx + free * 9, nx + free * 12), y: y0 - 12.5, width: 3, height: 8, style: 'fill:var(--ink)' }));
      } else if (style === 'liner') {
        g.appendChild(s('rect', { x: cx - fw / 2 - 2, y: sY, width: fw + 4, height: startPx, style: 'fill:var(--steel-2);' + stroke, 'data-plan': mark(footSeg) }));
      } else {
        var sw = style === 'single_wall' ? ow : ow * 0.9;
        g.appendChild(s('rect', { x: cx - sw / 2, y: sY, width: sw, height: startPx, style: 'fill:var(--steel-2);' + stroke, 'data-plan': mark(footSeg) }));
      }
      pipeSegs.forEach(function (seg, i) {
        var ph = heightPx(seg), y = yAt(seg.to_mm), group = g;
        g = at(group, seg.from_off_mm);
        g.appendChild(s('rect', { x: cx - ow / 2, y: y, width: ow, height: ph, style: 'fill:none', 'data-plan': mark(seg) }));
        if (style === 'double_wall') {
          g.appendChild(s('rect', { x: cx - ow / 2, y: y, width: ow, height: ph, style: 'fill:' + (black ? '#2a2d37' : 'var(--steel-1)') + ';stroke:' + (black ? 'var(--steel-2)' : 'var(--ink)') + ';stroke-opacity:0.6;stroke-width:0.8' }));
          g.appendChild(s('rect', { x: cx - ow / 2 + 3.5, y: y, width: ow - 7, height: ph, style: 'fill:var(--insul)' }));
          g.appendChild(s('rect', { x: cx - fw / 2, y: y, width: fw, height: ph, style: 'fill:var(--steel-2);' + stroke }));
        } else if (style === 'liner') {
          g.appendChild(s('rect', { x: cx - fw / 2, y: y, width: fw, height: ph, style: 'fill:var(--steel-1);' + stroke }));
          // the socket on top of each section, and inside it (dashed) the end of the piece above that is pushed in
          var l = cx - fw / 2, r = cx + fw / 2;
          g.appendChild(s('path', { d: 'M' + l + ',' + (y + 8) + ' L' + (l - 3) + ',' + (y + 5) + ' V' + y + ' H' + (r + 3) + ' V' + (y + 5) + ' L' + r + ',' + (y + 8) + ' Z', style: 'fill:var(--steel-2);' + stroke }));
          g.appendChild(s('path', { d: 'M' + (l + 1.5) + ',' + y + ' v5 H' + (r - 1.5) + ' v-5', style: 'fill:none;stroke:var(--ink);stroke-width:0.8;stroke-dasharray:2 1.5;opacity:0.7' }));
        } else if (style === 'ceramic') {
          g.appendChild(s('rect', { x: cx - ow / 2, y: y, width: ow, height: ph, style: 'fill:var(--steel-1);' + stroke }));
          g.appendChild(s('rect', { x: cx - ow / 2 + 11, y: y, width: ow - 22, height: ph, style: 'fill:var(--insul);' + stroke }));
          g.appendChild(s('rect', { x: cx - fw / 2, y: y, width: fw, height: ph, style: 'fill:var(--bg);' + stroke }));
        } else {
          g.appendChild(s('rect', { x: cx - ow / 2, y: y, width: ow, height: ph, style: 'fill:var(--panel);' + stroke }));
          g.appendChild(s('rect', { x: cx - ow / 2 - 1.5, y: y - 1.5, width: ow + 3, height: 3, style: 'fill:var(--steel-2)' }));
        }
        if (i > 0 && style !== 'single_wall' && style !== 'liner') g.appendChild(s('line', { x1: cx - ow / 2, y1: y + ph, x2: cx + ow / 2, y2: y + ph, style: 'stroke:var(--ink);stroke-opacity:0.35;stroke-width:0.8' }));
        g = group;
      });
      // cap: a wider hat (a liner's sits on the chimney and is drawn separately)
      if (style !== 'liner') at(g, column[column.length - 1].from_off_mm).appendChild(marked(capShape(crownY), first('CAP')));
    }
    drawStack(svg);
    if (style === 'liner') at(svg, column[column.length - 1].from_off_mm).appendChild(marked(capShape(crownY), first('CAP')));
    // the offsets: each segment along its own axis, layer by layer, so that the layers run on through the joints
    var axisOf = function (x) {
      var pts = [[x.from_off_mm, x.from_mm]];
      if (x.corner_mm !== undefined) pts.push([x.corner_off_mm, x.corner_mm]);
      pts.push([x.to_off_mm, x.to_mm]);
      return pts.map(function (p) { return [cx + sx(p[0]), yAt(p[1])]; });
    };
    if (offsetSegs.length) {
      var layers = style === 'double_wall' ? [[ow + 1.6, 'var(--ink)', 0.6], [ow, black ? '#2a2d37' : 'var(--steel-1)'], [ow - 7, 'var(--insul)'], [pw, 'var(--steel-2)']]
        : style === 'liner' ? [[pw + 1.6, 'var(--ink)', 0.5], [pw, 'var(--steel-1)']]
          : [[ow + 1.6, 'var(--ink)', 0.5], [ow, 'var(--panel)']];
      layers.forEach(function (layer, li) {
        offsetSegs.forEach(function (x) {
          svg.appendChild(s('path', { d: 'M' + axisOf(x).map(function (p) { return p.join(','); }).join(' L'), style: 'fill:none;stroke:' + layer[1] + ';stroke-width:' + layer[0] + ';stroke-linejoin:miter' + (layer[2] ? ';stroke-opacity:' + layer[2] : ''), 'data-plan': li === 1 ? mark(x) : null }));
        });
      });
      // the joints, each square to the axis
      offsetSegs.forEach(function (x) {
        var pts = axisOf(x), half = (style === 'liner' ? pw : ow) / 2;
        [[pts[0], pts[1]], [pts[pts.length - 1], pts[pts.length - 2]]].forEach(function (end) {
          var dx = end[1][0] - end[0][0], dy = end[1][1] - end[0][1], len = Math.sqrt(dx * dx + dy * dy) || 1, nx = -dy / len * half, ny = dx / len * half;
          svg.appendChild(s('line', { x1: end[0][0] - nx, y1: end[0][1] - ny, x2: end[0][0] + nx, y2: end[0][1] + ny, style: 'stroke:var(--ink);stroke-opacity:0.6;stroke-width:0.9' }));
        });
      });
    }

    // base cluster (pixel positions, not to scale)
    var right = fRight;
    var anchors = [];
    var has = function (t) { return !!byType[t]; };
    // small parts at the foot stick out on the free side of the flue: the right, or the left when the appliance stands on the right
    // a liner's collector and inspection tee sit on the pipe inside the shaft, not on the masonry
    var pipeHalf = style === 'liner' ? (8 + d * 0.1) / 2 : ow / 2;
    var footSide = free > 0 ? 'r' : 'l';
    if (has('BASE')) {
      var bx1 = hasWall ? wallR : fLeft - 12, by = yOf(first('BASE')) - (style === 'ceramic' ? 2 : side ? 0 : 3);
      var bx2 = right + 10;
      if (clad) { bx1 = fLeft; bx2 = right; }                    // a foundation plate is as wide as the block
      if (inShaft) { bx1 = fLeft - 2; bx2 = fRight + 2; }        // inside brickwork the base stands on the masonry, not on the house wall
      svg.appendChild(s('rect', { x: bx1, y: by, width: bx2 - bx1, height: 6, style: 'fill:var(--ink);opacity:0.85', 'data-plan': mark(first('BASE')) }));
      anchors.push(free > 0 ? { type: 'BASE', ax: bx2, ay: by + 3, side: 'r' } : { type: 'BASE', ax: bx1 + 6, ay: by + 3, side: 'l' });
    }
    var bodyW = style === 'liner' ? 2 * pipeHalf + 10 : style === 'single_wall' ? ow + 4 : ow;   // width of the cleaning section and of a tee with a door
    var bodyFill = style === 'single_wall' ? 'var(--panel)' : black ? '#2a2d37' : 'var(--steel-1)';
    var dashed = 'fill:none;stroke:var(--ink);stroke-width:1.1;stroke-dasharray:4 2.5;opacity:0.75';   // dashed = done on site, not in the kit
    var siteWork = !!clad;
    // inside brickwork a door or a drain needs an opening in the masonry, wider than what is behind it
    var opening = function (y, hh) {
      if (!inShaft) return;
      siteWork = true;
      svg.appendChild(s('rect', { x: cx - bodyW / 2 - 7, y: y, width: bodyW + 14, height: hh, rx: 3, style: dashed }));
    };
    // a water trap in the condensate hose: a U-bend, then down to the floor drain
    var siphon = function (path, x, y, dir) {
      siteWork = true;
      svg.appendChild(s('path', { d: path + ' V' + (y - 12) + ' q0,6 ' + (5 * dir) + ',6 q' + (5 * dir) + ',0 ' + (5 * dir) + ',-6 q0,-5 ' + (4 * dir) + ',-5 q' + (4 * dir) + ',0 ' + (4 * dir) + ',6 V' + y, style: dashed }));
    };
    // the opening in the cladding for the door and the drain of the base element
    if (clad) {
      var from_ = cx + free * (ow / 2 + 14), top_ = sY + startPx * 0.55 - 4;
      svg.appendChild(s('rect', { x: Math.min(from_, cx - free * 12), y: top_, width: Math.abs(from_ - (cx - free * 12)), height: y0 - 1 - top_, rx: 3, style: dashed, 'data-site': 'opening' }));
    }
    var condensing = !!rec.appliance.condensing;
    if (has('CLEAN')) {
      var door0 = first('CLEAN'), cyTop = door0 ? yAt(door0.to_mm) : y0, sh = 0, cleanH = door0 ? yAt(door0.at_mm) - cyTop : cleanPx;
      svg.appendChild(s('rect', { x: cx - bodyW / 2, y: cyTop, width: bodyW, height: cleanH, style: 'fill:' + bodyFill + ';' + stroke, 'data-plan': mark(first('CLEAN')) }));
      door(svg, cx, cyTop + 5, Math.max(11, bodyW - 8), cleanH - 10);
      opening(cyTop + 1, cleanH - 1);
      // the outlet at the lowest point; the base plate or the support arms sit at the same level
      var nipY = cyTop + cleanH;
      svg.appendChild(s('rect', { x: cx - 3, y: nipY, width: 6, height: has('BASE') || has('SUPPORT') ? 10 : 7, style: 'fill:var(--steel-2);' + stroke }));
      var trapX = cx + free * ((style === 'liner' ? ow / 2 : bodyW / 2) + 12);   // the trap is outside the flue and the brickwork, where it can be reached
      if (condensing) siphon('M' + cx + ',' + (nipY + 10) + ' v3 H' + trapX, trapX, floorY, free);
      else svg.appendChild(s('rect', { x: cx - 4.5, y: nipY + (has('BASE') || has('SUPPORT') ? 9 : 6), width: 9, height: 3, style: 'fill:var(--ink)' }));   // closed with a plug
      anchors.push({ type: 'CLEAN', ax: free > 0 ? cx + bodyW / 2 : cx - bodyW / 2, ay: cyTop + cleanH / 2, side: footSide });
    }
    if (has('DRAIN')) {
      var dy = sY - drainPx, dw = bodyW + 6, bore = style === 'liner' || style === 'single_wall' ? pw : 8 + d * 0.1;
      if (inShaft) { siteWork = true; svg.appendChild(s('rect', { x: cx - bodyW / 2 - 9, y: sY - drainPx - doorPx - 3, width: bodyW + 18, height: drainPx + doorPx + 2, rx: 3, style: dashed })); }
      // the collector in section: the bore stays open, a gutter runs round it between the bore and the outer wall
      svg.appendChild(s('rect', { x: cx - dw / 2, y: dy, width: dw, height: drainPx, style: 'fill:' + bodyFill + ';' + stroke, 'data-plan': mark(first('DRAIN')) }));
      svg.appendChild(s('rect', { x: cx - bore / 2, y: dy, width: bore, height: drainPx, style: 'fill:var(--bg);' + stroke }));
      [-1, 1].forEach(function (k) {
        var inner = cx + k * bore / 2, outer = cx + k * (dw / 2 - 1.5);
        svg.appendChild(s('path', { d: 'M' + inner + ',' + (sY - drainPx * 0.55) + ' L' + inner + ',' + (sY - 2) + ' L' + outer + ',' + (sY - 2) + ' Z', style: black ? 'fill:var(--steel-2)' : 'fill:var(--ink);opacity:0.75' }));
      });
      // the side outlet at the bottom of the gutter
      var ex = cx + free * dw / 2, outY = sY - 7;
      svg.appendChild(s('rect', { x: Math.min(ex, ex + free * 8), y: outY, width: 8, height: 5, style: 'fill:var(--steel-2);' + stroke }));
      // the hose passes the appliance, which stands under the flue, and ends in a trap at the floor
      var trap = cx + free * Math.max(68, ow / 2 + 12);
      if (condensing) siphon('M' + (ex + free * 8) + ',' + (outY + 2.5) + ' H' + trap, trap, floorY, free);
      else svg.appendChild(s('rect', { x: free > 0 ? ex + 8 : ex - 11, y: outY - 1.5, width: 3, height: 8, style: 'fill:var(--ink)' }));   // closed with a plug
      anchors.push({ type: 'DRAIN', ax: ex, ay: dy + 4, side: footSide });
    }
    if (has('SUPPORT') && style === 'liner') {
      // two arms fixed to the brickwork, each with a brace: under a tee they carry it, on a straight flue they hold a clamp round the pipe
      var underTee = has('TEE'), ay0 = yOf(first('SUPPORT')) - (underTee ? 0 : 2), wl = cx - ow / 2 + 14, wr = cx + ow / 2 - 14;   // else right under the collector
      var reach = underTee ? 3 : (bodyW + 6) / 2;                            // where the arm ends, measured from the middle of the pipe
      [[wl, cx - reach, 1], [wr, cx + reach, -1]].forEach(function (a, side2) {
        var brace = Math.min(9, Math.abs(a[1] - a[0]));
        svg.appendChild(s('rect', { x: Math.min(a[0], a[1]), y: ay0, width: Math.abs(a[1] - a[0]), height: 4, style: 'fill:var(--ink);opacity:0.85', 'data-plan': side2 ? null : mark(first('SUPPORT')) }));
        svg.appendChild(s('rect', { x: a[2] > 0 ? a[0] - 3 : a[0], y: ay0 - 3, width: 3, height: 18, style: 'fill:var(--ink);opacity:0.85' }));
        svg.appendChild(s('path', { d: 'M' + a[0] + ',' + (ay0 + 14) + ' L' + (a[0] + a[2] * brace) + ',' + (ay0 + 4), style: 'stroke:var(--ink);stroke-width:2;opacity:0.85;fill:none' }));
      });
      anchors.push({ type: 'SUPPORT', ax: free > 0 ? wr - 2 : wl + 2, ay: ay0 + 2, side: footSide });
    } else if (has('SUPPORT')) {
      var sup = yOf(first('SUPPORT'));
      svg.appendChild(s('rect', { x: fLeft - 6, y: sup - 2, width: ow + 12, height: 5, style: 'fill:var(--ink);opacity:0.85', 'data-plan': mark(first('SUPPORT')) }));
      anchors.push({ type: 'SUPPORT', ax: free > 0 ? right + 6 : fLeft - 6, ay: sY + 1, side: footSide });
    }
    if (has('INSPECT')) {
      // in line above the collector; on a flue that has its door at the foot, a second one higher up for the offsets
      planned('INSPECT').forEach(function (part, k) {
        var ih = doorPx, iy = yAt(part.to_mm), ix = cx + sx(part.from_off_mm);
        svg.appendChild(s('rect', { x: ix - bodyW / 2, y: iy, width: bodyW, height: ih, style: 'fill:' + bodyFill + ';' + stroke, 'data-plan': mark(part) }));
        door(svg, ix, iy + 4, Math.max(11, bodyW - 8), ih - 8);
        // inside brickwork every door needs its opening; the one over the collector shares the opening drawn at the foot
        if (inShaft && !(drainPart && !k)) { siteWork = true; svg.appendChild(s('rect', { x: ix - bodyW / 2 - 7, y: iy - 5, width: bodyW + 14, height: ih + 10, rx: 3, style: dashed })); }
        if (!k) anchors.push({ type: 'INSPECT', ax: ix + free * bodyW / 2, ay: iy + ih / 2, side: footSide });
      });
    }
    // appliance outlet at the back or side: a tee at the foot of the flue and a horizontal pipe, as long as the run asked for, to the appliance
    if (side) {
      var dir = inside ? 1 : -1;                                       // inside the appliance stands to the right of the flue, outside it stands behind the wall, to the left
      var tw = style === 'liner' ? (8 + d * 0.1) / 2 + 5 : ow / 2 + 3;  // half width of the tee body
      var armStart = dir > 0 ? cx + tw : cx - tw, armEnd = dir > 0 ? fRight + cladPx + 8 : fLeft - 8;   // through the cladding, where there is one
      var riser = (ax1 + ax2) / 2;                                     // where a bent pipe comes up from the appliance
      var runFrom = dir > 0 ? armEnd : bent ? riser : ax2, runTo = dir > 0 ? (bent ? riser : ax1) : armEnd;
      var inCatalog = lines.some(function (l) { return l.horizontal; });
      var armLo = Math.min(armStart, armEnd), armHi = Math.max(armStart, armEnd);
      if (has('TEE')) {
        svg.appendChild(s('rect', { x: cx - tw, y: tyArm - 9, width: 2 * tw, height: 18, rx: 2, style: 'fill:var(--steel-1);' + stroke }));
        svg.appendChild(s('rect', { x: armLo, y: tyArm - 5, width: armHi - armLo, height: 10, style: 'fill:var(--steel-2);' + stroke }));
      } else {
        svg.appendChild(s('rect', { x: armLo, y: tyArm - 5, width: armHi - armLo, height: 10, style: 'fill:none;stroke:var(--ink);stroke-opacity:0.5;stroke-width:0.8;stroke-dasharray:3 2' }));
      }
      var xAt = null;
      var runSegs = plan.inline.filter(function (p) { return p.horizontal && p.sku; });
      // the label gives the length of the pipes drawn, which can be more than was asked for
      var runShown = runSegs.length ? runSegs[runSegs.length - 1].to_x_mm - runSegs[0].from_x_mm : runMm;
      if (runSegs.length) {
        // each piece of the run where the plan has it. On the facade the wall is drawn wider or narrower than it is, so the pieces are placed by its two faces
        var startX = dir > 0 ? ax1 : bent ? riser : ax2, endX = armEnd, total = runSegs[runSegs.length - 1].to_x_mm;
        var stops = plan.wall ? [[0, startX], [plan.wall.from_x_mm, wallL], [plan.wall.to_x_mm, wallR], [total, endX]] : [[0, startX], [total, endX]];
        xAt = function (mm) {
          var i = 1;
          while (i < stops.length - 1 && mm > stops[i][0]) i++;
          var p = stops[i - 1], q = stops[i];
          return q[0] === p[0] ? q[1] : p[1] + (q[1] - p[1]) * (mm - p[0]) / (q[0] - p[0]);
        };
        runSegs.forEach(function (p) {
          var u = xAt(p.from_x_mm), v = xAt(p.to_x_mm);
          var yu = yAt(p.from_mm), yv = yAt(p.to_mm);
          svg.appendChild(s('path', { d: 'M' + u + ',' + (yu - 5) + ' L' + v + ',' + (yv - 5) + ' L' + v + ',' + (yv + 5) + ' L' + u + ',' + (yu + 5) + ' Z', style: 'fill:var(--steel-2);' + stroke, 'data-plan': mark(p) }));
        });
      }
      // the length of the run and, when it slopes, under it how far it rises; the last line stands at y
      var runText = [num(runShown) + ' ' + T('unit_mm')].concat(kit.slope_mm ? [T('svg_run_rise', { rise: num(kit.slope_mm) })] : []);
      var runLabel = function (x, y, anchor) {
        runText.forEach(function (t, i) { svg.appendChild(s('text', { x: x, y: y - 11 * (runText.length - 1 - i), 'text-anchor': anchor, class: 'svg-text', style: 'font-size:9.5px' }, t)); });
      };
      if (runTo > runFrom) {
        if (!inCatalog && runMm > 0) {
          // a connecting pipe, which the catalog does not have: drawn dashed and not counted
          svg.appendChild(s('rect', { x: runFrom, y: tyArm - 5, width: runTo - runFrom, height: 10, style: 'fill:none;stroke:var(--ink);stroke-opacity:0.5;stroke-width:0.8;stroke-dasharray:3 2' }));
        }
        if (!bent && runMm > 0 && runTo - runFrom >= 26) {
          if (!inside) runLabel((wallR + runTo) / 2, tyArm - 18, 'middle');
          else if (kit.slope_mm) runLabel(runFrom + 6, tyArm - 14, 'start');   // above the run: under it the lines would cross the cleaning section
          else runLabel((runFrom + runTo) / 2, tyArm + 19, 'middle');
        }
      }
      if (bent && !inside) {
        // the two elbows of the kit turn the top outlet towards the wall
        // their axis as the plan has it: up from the appliance, a piece at 45°, then across. The height between the appliance and the tee is not to scale
        var rise_ = function (mm) { return aTop + (outY - aTop) * mm / rise; };
        var elbowPath = function (p) { return 'M' + [[p.from_x_mm, p.from_mm], [p.corner_x_mm, p.corner_mm], [p.to_x_mm, p.to_mm]].map(function (q) { return xAt(q[0]) + ',' + rise_(q[1]); }).join(' L'); };
        [[11.6, 'var(--ink)', 0.5], [10, 'var(--steel-2)', 1]].forEach(function (layer, li) {
          bend.forEach(function (p) {
            svg.appendChild(s('path', { d: elbowPath(p), style: 'fill:none;stroke:' + layer[1] + ';stroke-opacity:' + layer[2] + ';stroke-width:' + layer[0] + ';stroke-linejoin:miter', 'data-plan': li ? mark(p) : null }));
          });
        });
        runLabel((wallR + runTo) / 2, tyArm - 18, 'middle');
        if (!offsetSegs.length) anchors.push({ type: 'ELBOW45', ax: riser, ay: tyArm + 6, side: 'l' });
      } else if (bent) {
        svg.appendChild(s('rect', { x: riser - 5, y: tyArm - 5, width: 10, height: aTop - tyArm + 5, style: 'fill:none;stroke:var(--ink);stroke-opacity:0.5;stroke-width:0.8;stroke-dasharray:3 2' }));
        svg.appendChild(s('text', { x: riser + 9, y: (tyArm + aTop) / 2 + 6, class: 'svg-text', style: 'font-size:9.5px' }, num(rise) + ' ' + T('unit_mm')));
      }
      // the outlet collar of the appliance
      svg.appendChild(s('rect', bent ? { x: riser - 7, y: aTop - 4, width: 14, height: 4, style: 'fill:var(--ink);opacity:0.88' } : { x: dir > 0 ? ax1 - 4 : ax2, y: outY - 7, width: 4, height: 14, style: 'fill:var(--ink);opacity:0.88' }));
      if (has('TEE')) anchors.push(free > 0 ? { type: 'TEE', ax: cx + tw, ay: tyArm - 4, side: 'r' } : { type: 'TEE', ax: cx - tw, ay: tyArm - 4, side: 'l' });
    }
    if (has('START')) anchors.push({ type: 'START', ax: free > 0 ? (style === 'liner' ? cx + 8 : right) : (style === 'liner' ? cx - 8 : fLeft), ay: sY + startPx * (drainPx ? 0.75 : 0.5), side: footSide });

    // wall brackets, at the positions of the plan
    if (kit.support && hasWall) {
      var pos = bracketMm;
      // The engine counts brackets by the spacing rule along the whole flue. It does not know where the walls and the roof are, so the drawing mounts each one on
      // what is there: on the wall below the top of the wall, on a rafter under the sloping roof, and none above the roof, where the flue stands free
      var mounted = [];
      pos.forEach(function (mm, bi) {
        var by2 = yAt(mm);
        var sh = shiftAt(by2), pipeL = cx + sh - ow / 2, armL = null;
        if (by2 >= wallTopR + 3) armL = wallR;
        else if (inside && by2 > roofCross && slope > 0.05) armL = Math.min(pipeL - 6, Math.max(wallR, roofX - (by2 - roofCross) / slope));
        if (armL === null) armL = wallR;
        mounted.push({ y: by2, x: armL === wallR ? wallL + 8 : armL });
        if (pipeL - armL > 1) svg.appendChild(s('rect', { x: armL, y: by2 - 2.5, width: pipeL - armL, height: 5, style: 'fill:var(--ink);opacity:0.8', 'data-fix': 'arm' }));
        svg.appendChild(s('rect', { x: pipeL - 2, y: by2 - 5, width: ow + 4, height: 10, rx: 1.5, style: 'fill:none;stroke:var(--ink);stroke-width:1.6;opacity:0.8', 'data-plan': mark(planned('BRACKET')[bi]) }));
      });
      if (mounted.length) {
        var mid = mounted[Math.floor(mounted.length / 2)];
        anchors.push({ type: 'BRACKET', ax: mid.x, ay: mid.y, side: 'l' });
      }
    }

    // flashing where the flue leaves the roof
    var flashY = first('FLASH') ? yOf(first('FLASH')) : roofCross, lifted = flashY - roofCross;
    if (inside && has('FLASH')) {
      var fx = roofX, fwid = girth + 14;
      // a flange that lies along the roof and a sleeve around the flue
      var tk = 4, sl = girth + 3, sTop = roofY(fx + sl) - 14;
      svg.appendChild(s('path', { d: 'M' + (fx - fwid) + ',' + (roofY(fx - fwid) + lifted + 1) + ' L' + (fx + fwid) + ',' + (roofY(fx + fwid) + lifted + 1) + ' L' + (fx + fwid) + ',' + (roofY(fx + fwid) + lifted + 1 - tk) + ' L' + (fx - fwid) + ',' + (roofY(fx - fwid) + lifted + 1 - tk) + ' Z', style: 'fill:var(--accent);opacity:0.9', 'data-plan': mark(first('FLASH')) }));
      var boot = 'stroke:var(--accent);stroke-width:3;fill:none;opacity:0.9';
      svg.appendChild(s('path', { d: 'M' + (fx - sl) + ',' + (roofY(fx - sl) + 1) + ' V' + sTop + ' H' + (fx + sl) + ' V' + (roofY(fx + sl) + 1), style: boot }));
      anchors.push({ type: 'FLASH', ax: fx + fwid - 3, ay: roofY(fx + fwid - 3) - 3, side: 'r' });
    }
    // rigid roof brace: two struts from the flue down to the roof, drawn above the flashing
    if (has('BRACE')) {
      // it grips the flue where the plan says and goes down to the roof, or on a facade to the roof edge of the wall
      var by3 = first('BRACE') ? yOf(first('BRACE')) : inside ? flashY - 36 : wallTop - 34, bx = cx + shiftAt(by3);
      var feet = inside ? [[bx - 34, roofY(bx - 34) - 2], [bx + 34, roofY(bx + 34) - 2]] : [[wallR, wallTop - 6], [wallL + 6, wallTop - 1]];
      svg.appendChild(s('path', { d: feet.map(function (f) { return 'M' + bx + ',' + by3 + ' L' + f[0] + ',' + f[1]; }).join(' '), style: 'stroke:var(--ink);stroke-width:2;fill:none;opacity:0.8', 'data-plan': mark(first('BRACE')) }));
      anchors.push({ type: 'BRACE', ax: inside ? bx + 24 : cx + ow / 2 + 4, ay: inside ? by3 + 18 : by3 + 10, side: 'r' });
    }
    // rain collar above the flashing, plates and supports where the flue crosses a ceiling or a wall
    if (inside && has('COLLAR')) {
      var ky = (first('COLLAR') ? yOf(first('COLLAR')) : flashY) - 22, kx = cx + shiftAt(ky);
      svg.appendChild(s('rect', { x: kx - ow / 2 - 4, y: ky, width: ow + 8, height: 5, rx: 1, style: 'fill:var(--ink);opacity:0.85', 'data-plan': mark(first('COLLAR')) }));
      anchors.push({ type: 'COLLAR', ax: kx + ow / 2 + 4, ay: ky + 2.5, side: 'r' });
    }
    if (inside && has('PLATE')) {
      // one plate in the opening of every floor the flue passes through, as many as in the parts list
      planned('PLATE').map(yOf).forEach(function (qy, pi) {
        var qx = cx + shiftAt(qy);
        svg.appendChild(s('rect', { x: qx - ow / 2 - 16, y: qy - 2.5, width: ow + 32, height: 5, style: 'fill:var(--ink);opacity:0.6', 'data-plan': mark(planned('PLATE')[pi]) }));
      });
      if (slabs.length) { var qm = slabs[Math.floor((slabs.length - 1) / 2)]; anchors.push({ type: 'PLATE', ax: cx + shiftAt(qm) + ow / 2 + 16, ay: qm, side: 'r' }); }
    } else if (has('PLATE') && hasWall) {
      // round the pipe where it comes through the wall
      var py2 = first('PLATE') ? yOf(first('PLATE')) : tyArm;
      svg.appendChild(s('rect', { x: wallR - 3, y: py2 - 13, width: 6, height: 26, style: 'fill:var(--ink);opacity:0.55', 'data-plan': mark(first('PLATE')) }));
      anchors.push({ type: 'PLATE', ax: wallL + 8, ay: tyArm - 12, side: 'l' });
    }
    if (inside && has('JOIST')) {
      // a support under every ceiling the flue passes and one at the roof: one more than the floors
      var support = function (x1, y1, x2, y2, p) {
        svg.appendChild(s('path', { d: 'M' + x1 + ',' + y1 + ' L' + x2 + ',' + y2, style: 'stroke:var(--ink);stroke-width:3;stroke-dasharray:6 3;opacity:0.7', 'data-plan': mark(p) }));
      };
      var joists = planned('JOIST');      // one under each floor, the last one at the roof
      var levels = joists.slice(0, -1).map(yOf);
      levels.forEach(function (cy, ji) { var sx = cx + shiftAt(cy); support(sx - ow / 2 - 14, cy + 5.5, sx + ow / 2 + 14, cy + 5.5, joists[ji]); });
      var atRoof = joists[joists.length - 1], drop = (atRoof ? yOf(atRoof) : flashY) - roofCross;
      var jlx = cx + shiftAt(roofCross + 14), jx1 = jlx - ow / 2 - 14, jx2 = jlx + ow / 2 + 14;
      support(jx1, roofY(jx1) + drop + 2.5, jx2, roofY(jx2) + drop + 2.5, atRoof);
      anchors.push({ type: 'JOIST', ax: jx1, ay: roofY(jx1) + 2.5, side: 'l' });
    }
    if (has('CLAMP')) {
      var cpy = yOf(first('CLAMP')) + 3;
      svg.appendChild(s('rect', { x: cx + shiftAt(cpy) - ow / 2 - 7, y: cpy, width: ow + 14, height: 4, rx: 1, style: 'fill:var(--ink);opacity:0.85', 'data-plan': mark(first('CLAMP')) }));
      anchors.push({ type: 'CLAMP', ax: cx + shiftAt(cpy) + ow / 2 + 7, ay: cpy + 2, side: 'r' });
    }
    if (has('CAP')) anchors.push({ type: 'CAP', ax: cx + shiftAt(topY) + girth + 5, ay: topY + capPx / 2, side: 'r' });
    if (has('PIPE')) {
      var py = pipeY - pipesPx * 0.55;
      // with offsets that height may fall on an elbow, which has a number of its own: point to the middle of an upright pipe instead
      if (kit.offset && pipeSegs.length) {
        var middles = pipeSegs.map(function (x) { return (yAt(x.from_mm) + yAt(x.to_mm)) / 2; });
        var clear = middles.filter(function (y) { return !planned('BRACKET').some(function (b) { return Math.abs(yAt(b.at_mm) - y) < 16; }); });
        var from_ = clear.length ? clear : middles;
        py = from_[Math.floor(from_.length / 2)];
      }
      anchors.push({ type: 'PIPE', ax: cx + shiftAt(py) + pipeW / 2, ay: py, side: 'r' });
    }
    if (offsetSegs.length) {
      var corner = axisOf(offsetSegs[0])[1];        // of the lowest elbow
      anchors.push({ type: 'ELBOW45', ax: corner[0] + pipeW / 2, ay: corner[1], side: 'r' });
    }

    // numbers follow the legend order
    var present = ORDER.filter(function (t) { return has(t); });
    var numberOf = {};
    present.forEach(function (t, i) { numberOf[t] = i + 1; });
    var items = anchors.filter(function (a) { return numberOf[a.type]; });
    var R = items.filter(function (a) { return a.side === 'r'; }), Lf = items.filter(function (a) { return a.side === 'l'; });
    spread(R, 27, 58, y0 + 44); spread(Lf, 27, 58, y0 + 44);
    items.forEach(function (it) {
      var lx = it.side === 'r' ? 362 : 20;
      var ex = it.side === 'r' ? lx - 11 : lx + 11;
      svg.appendChild(s('path', { d: 'M' + it.ax + ',' + it.ay + ' L' + ex + ',' + it.ly, style: 'stroke:var(--accent);stroke-width:1;fill:none' }));
      svg.appendChild(s('circle', { cx: it.ax, cy: it.ay, r: 2.4, style: 'fill:var(--accent)' }));
    });
    items.forEach(function (it) {
      var lx = it.side === 'r' ? 362 : 20;
      svg.appendChild(s('circle', { cx: lx, cy: it.ly, r: 11, style: 'fill:var(--accent)' }));
      svg.appendChild(s('text', { x: lx, y: it.ly + 4.5, 'text-anchor': 'middle', class: 'svg-num' }, String(numberOf[it.type])));
    });

    // total reach
    var footY = bent ? aTop : outY;   // where the height starts: the outlet of the appliance
    var dx = 418;
    svg.appendChild(s('path', { d: 'M' + (dx - 5) + ',' + footY + ' H' + (dx + 5) + ' M' + dx + ',' + footY + ' V' + topY + ' M' + (dx - 5) + ',' + topY + ' H' + (dx + 5), style: 'stroke:var(--muted);stroke-width:1;fill:none' }));
    var midY = (footY + topY) / 2;
    svg.appendChild(s('text', { x: dx - 7, y: midY, 'text-anchor': 'middle', transform: 'rotate(-90 ' + (dx - 7) + ' ' + midY + ')', class: 'svg-text strong' }, T(bent ? 'dim_reach_outlet' : below ? 'dim_reach_axis' : 'dim_reach', { n: num(kit.achieved_mm) })));

    // header
    svg.appendChild(s('text', { x: 20, y: 20, class: 'svg-text strong' }, T('svg_title', { name: sys.name })));
    svg.appendChild(s('text', { x: 20, y: 36, class: 'svg-text' }, T('svg_sub', { d: d, n: kit.pieces })));

    // legend
    var legend = h('div', null,
      h('div', { class: 'legend-head' }, h('h3', null, T('legend_title')), h('p', { class: 'hint' }, T('legend_hint'))),
      h('ol', { class: 'legend-list' }, present.map(function (t) {
        var ls = byType[t], qty = ls.reduce(function (a, l) { return a + l.qty; }, 0);
        var detail = t === 'PIPE' ? ls.slice().sort(function (a, b) { return (a.horizontal ? 1 : 0) - (b.horizontal ? 1 : 0) || b.length_mm - a.length_mm; }).map(function (l) { return l.length_mm + ' ' + T('unit_mm') + ' × ' + l.qty + (l.horizontal ? ' (' + T('horizontal_section') + ')' : l.slanted ? ' (' + T('slanted_section') + ')' : ''); }).join(', ') : null;
        var note = t === 'PIPE' ? null : ls[0].note;
        return h('li', null,
          h('span', { class: 'n' }, numberOf[t]),
          h('span', null, h('b', null, partTitle(t, sys)), ' ', h('span', { class: 'q' }, T('legend_qty', { n: qty }))),
          h('span', { class: 'd' }, (appliance().outlet_kind === 'hood' && (LZ.ui.part_plain_hood || D.i18n.en.ui.part_plain_hood)[t]) || (LZ.ui.part_plain && LZ.ui.part_plain[t]) || D.i18n.en.ui.part_plain[t]),
          detail || note ? h('span', { class: 'x' }, detail || note) : null);
      })));

    box.appendChild(h('div', { class: 'drawing-body' }, h('div', null, svg, h('figcaption', null, T(inside ? 'drawing_caption_inside' : 'drawing_caption_outside') + (siteWork ? ' ' + T(clad ? 'drawing_dashed_block' : 'drawing_dashed') : ''))), legend));
  }

  // --- 3D view -------------------------------------------------------------
  // one case so far (see data/environment.json); three.js is loaded only when the view is first asked for
  var view3d = { open: false, viewer: null, stage: null, shown: {}, layers: {}, cut: { on: false, axis: 'y', at: {} }, dims: false, dimGroups: {}, dimList: false, showList: true, panel: true, panelHeight: 0, mode: 'turn', setFull: null, render: 0 };
  function leaveFull() { if (view3d.setFull) view3d.setFull(false); }
  if (document.addEventListener) {
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') leaveFull(); });
    document.addEventListener('fullscreenchange', function () { if (!document.fullscreenElement) leaveFull(); });
  }
  // one request however many times the view is asked for while it is on its way; after a failure the next ask tries again
  var threeWaiting = null;
  function loadThree(done, failed) {
    if (window.THREE) { done(); return; }
    if (threeWaiting) { threeWaiting.push([done, failed]); return; }
    threeWaiting = [[done, failed]];
    var s = h('script', { src: 'vendor/three.min.js' });
    var settle = function (which) { var waiting = threeWaiting; threeWaiting = null; waiting.forEach(function (w) { w[which](); }); };
    s.addEventListener('load', function () { settle(0); });
    s.addEventListener('error', function () { s.remove(); settle(1); });
    document.head.appendChild(s);
  }
  function renderView3d(rec, sel) {
    var box = $('#view3d');
    // what is still loading for an earlier answer must not draw over this one
    var render = ++view3d.render;
    leaveFull();
    view3d.setFull = null;
    box.hidden = !sel;
    box.textContent = '';
    if (!sel) return;
    box.appendChild(h('h2', { class: 'drawing-title' }, T('view3d_title')));
    var refused = FlueGeometry.refusal(sel, rec.input, D.environment);
    if (refused) { box.appendChild(h('p', { class: 'hint' }, T(refused === 'run' ? 'view3d_run_short' : refused === 'rise' ? 'view3d_rise_high' : 'view3d_only', { n: D.environment.masonry_wall_mm.value }))); return; }
    var toggle = h('button', { type: 'button', class: 'btn', 'aria-expanded': view3d.open ? 'true' : 'false' }, T(view3d.open ? 'view3d_close' : 'view3d_open'));
    toggle.addEventListener('click', function () { view3d.open = !view3d.open; renderView3d(rec, sel); });
    box.appendChild(toggle);
    if (!view3d.open) {
      Array.prototype.forEach.call(document.querySelectorAll('article.card tbody tr'), function (tr) { tr.onclick = null; tr.classList.remove('pickable', 'picked'); });
      return;
    }

    var status = h('p', { class: 'view3d-picked', 'aria-live': 'polite' }, T('view3d_pick'));
    var button = function (label, act) { var b = h('button', { type: 'button', class: 'btn' }, label); b.addEventListener('click', act); return b; };
    var checkbox = function (label, checked, change) {
      var input = h('input', { type: 'checkbox', checked: checked });
      input.addEventListener('change', function () { change(input.checked); });
      return { input: input, label: h('label', null, input, ' ', label) };
    };
    var use = function (act) { return function () { if (view3d.viewer) act(view3d.viewer); }; };
    var faceNames = {}, pickView = h('select', { 'aria-label': T('view3d_select') }, h('option', { value: '' }, T('view3d_select')));
    ['iso', 'front', 'back', 'left', 'right', 'top', 'bottom'].forEach(function (n) {
      faceNames[n] = T('view3d_' + n);
      pickView.appendChild(h('option', { value: n }, faceNames[n]));
    });
    pickView.addEventListener('change', function () { var n = pickView.value; pickView.value = ''; if (n && view3d.viewer) view3d.viewer.view(n); });

    var shell = h('div', { class: 'view3d-shell' });
    var isFull = function () { return shell.classList.contains('is-full'); };
    var fullButton = button(T('view3d_full'), function () { view3d.setFull(!isFull()); });
    fullButton.classList.add('view3d-exit');
    // everything under the picture, which can be put away to give the picture the room
    var panel = h('div', { class: 'view3d-panel' });
    var panelButton = button('', function () { showPanel(!view3d.panel); });
    var showPanel = function (on) {
      view3d.panel = on;
      panel.hidden = !on;
      panelButton.textContent = T(on ? 'view3d_panel_hide' : 'view3d_panel_show');
      panelButton.setAttribute('aria-expanded', String(on));
    };
    showPanel(view3d.panel);
    if (view3d.panelHeight) panel.style.setProperty('--panel-height', view3d.panelHeight + 'px');
    // the browser's own full screen where it has one; where it has none (a phone's Safari) the panel covers the page instead
    view3d.setFull = function (on) {
      if (on === isFull()) return;
      shell.classList.toggle('is-full', on);
      document.body.classList.toggle('view3d-full', on);
      fullButton.textContent = T(on ? 'view3d_full_exit' : 'view3d_full');
      var refused = function () {};
      if (on && shell.requestFullscreen) shell.requestFullscreen().catch(refused);
      else if (!on && document.fullscreenElement) document.exitFullscreen().catch(refused);
    };

    // the section plane and the dimensions; both need the model, which arrives with the viewer
    var model = null;
    var cutAxis = h('select', { 'aria-label': T('view3d_cut_axis') }, ['y', 'x', 'z'].map(function (n) { return h('option', { value: n }, T('view3d_cut_' + n)); }));
    var cutAt = h('input', { type: 'range', step: '10', 'aria-label': T('view3d_cut_pos') }), cutText = h('output', { class: 'view3d-cut-text' });
    var cutRow = h('div', { class: 'view3d-cutrow' }, cutAxis, cutAt, cutText);
    cutAxis.value = view3d.cut.axis;
    var applyCut = function () {
      var axis = view3d.cut.axis;
      cutRow.hidden = !view3d.cut.on;
      cutAxis.disabled = cutAt.disabled = !model;
      if (!model) return;
      var range = window.FlueView3D.cutRange(model, axis), rel = view3d.cut.at[axis];
      rel = rel === undefined ? range.home : Math.min(range.max, Math.max(range.min, rel));
      cutAt.min = String(range.min);
      cutAt.max = String(range.max);
      cutAt.value = String(rel);
      cutText.textContent = T(axis === 'z' ? 'view3d_cut_at_z' : 'view3d_cut_at_axis', { mm: rel });
      view3d.viewer.section({ on: view3d.cut.on, axis: axis, at: range.zero + rel });
    };
    cutAxis.addEventListener('change', function () { view3d.cut.axis = cutAxis.value; applyCut(); });
    cutAt.addEventListener('input', function () { view3d.cut.at[view3d.cut.axis] = Number(cutAt.value); applyCut(); });

    var dimCrowded = h('p', { class: 'hint view3d-dim-crowded' }), dimRows = h('tbody');
    var dimList = h('details', { class: 'view3d-dim-list', open: view3d.dimList }, h('summary', null, T('view3d_dim_list')), h('div', { class: 'view3d-dim-scroll' }, h('table', null, dimRows)));
    dimList.addEventListener('toggle', function () { view3d.dimList = dimList.open; });
    var dimBox = h('fieldset', { class: 'view3d-dim-box' }, h('legend', null, T('view3d_dims')),
      h('div', { class: 'view3d-dim-groups' }, ['height', 'supports', 'walls', 'sections'].map(function (n) {
        return checkbox(T('view3d_dims_' + n), view3d.dimGroups[n] !== false, function (on) { view3d.dimGroups[n] = on; applyDims(); }).label;
      })),
      h('p', { class: 'hint view3d-dim-legend' }, T('view3d_dim_legend')), dimCrowded, dimList);
    var applyDims = function () {
      dimBox.hidden = !view3d.dims;
      if (!model) return;
      var groups = null;
      if (view3d.dims) {
        groups = {};
        ['height', 'supports', 'walls', 'sections'].forEach(function (n) { groups[n] = view3d.dimGroups[n] !== false; });
      }
      view3d.viewer.dimensions(groups, function (n) {
        var text = n ? T('view3d_dim_crowded', { n: n }) : '';
        if (dimCrowded.textContent !== text) dimCrowded.textContent = text;
      });
    };
    var listDims = function () {
      append(dimRows, (model.dimensions || []).map(function (d) {
        var name = T('view3d_dim_' + d.kind, d.part_type ? { part: partTitle(d.part_type, sel.system), n: d.bom_line } : {});
        return h('tr', { class: 'view3d-dim-' + d.status }, h('th', { scope: 'row' }, name),
          h('td', { class: 'num' }, d.value_mm === null ? '\u2014' : d.value_mm + ' ' + T('view3d_mm')), h('td', null, T('view3d_src_' + d.status)));
      }));
    };
    var bar = h('div', { class: 'view3d-bar' }, ['all', 'foot', 'above'].map(function (n) { return button(T('view3d_view_' + n), use(function (v) { showAll(); v.view(n); })); }),
      pickView, panelButton, fullButton,
      checkbox(T('view3d_section'), view3d.cut.on, function (on) { view3d.cut.on = on; applyCut(); }).label,
      checkbox(T('view3d_dims'), view3d.dims, function (on) { view3d.dims = on; if (on && !view3d.panel) showPanel(true); applyDims(); }).label);
    applyCut();
    applyDims();
    if (!view3d.stage) view3d.stage = h('div', { class: 'view3d-stage' });

    // dragging the bar under the picture: on the page it makes the picture taller or lower,
    // in full screen it divides the screen between the picture and the panel, and at the very bottom puts the panel away
    var grip = h('div', { class: 'view3d-grip', role: 'separator', tabindex: '0', 'aria-orientation': 'horizontal', 'aria-label': T('view3d_resize'), title: T('view3d_resize') });
    var size = function () { return !isFull() ? view3d.stage.clientHeight : view3d.panel ? panel.clientHeight : 0; };
    var resize = function (was, down) {
      if (!isFull()) { view3d.stage.style.height = Math.min(1400, Math.max(240, was + down)) + 'px'; return; }
      var height = was - down;
      showPanel(height >= 32);
      if (height < 32) return;
      view3d.panelHeight = height;
      panel.style.setProperty('--panel-height', height + 'px');
    };
    grip.addEventListener('pointerdown', function (ev) {
      var from = ev.clientY, was = size();
      grip.setPointerCapture(ev.pointerId);
      grip.onpointermove = function (e) { resize(was, e.clientY - from); };
      grip.onpointerup = grip.onpointercancel = function () { grip.onpointermove = null; };
    });
    grip.addEventListener('keydown', function (ev) {
      var down = { ArrowUp: -40, ArrowDown: 40 }[ev.key];
      if (down) { ev.preventDefault(); resize(size(), down); }
    });

    var modes = ['turn', 'move'].map(function (n) {
      var b = button(T('view3d_mode_' + n), function () {
        view3d.mode = n;
        modes.forEach(function (other, k) { other.setAttribute('aria-pressed', String(['turn', 'move'][k] === n)); });
        if (view3d.viewer) view3d.viewer.mode(n);
      });
      b.setAttribute('aria-pressed', String(view3d.mode === n));
      return b;
    });
    var key = function (sign, name, act) {
      var b = button(sign, use(act));
      b.setAttribute('aria-label', T(name));
      b.title = T(name);
      return b;
    };
    var group = function () { return h('span', { class: 'view3d-group' }, Array.prototype.slice.call(arguments)); };
    var controls = h('div', { class: 'view3d-controls' },
      group(modes),
      group([['\u2190', 'left'], ['\u2191', 'up'], ['\u2193', 'down'], ['\u2192', 'right']].map(function (k) { return key(k[0], 'view3d_step_' + k[1], function (v) { v.step(k[1]); }); })),
      group(key('+', 'view3d_zoom_in', function (v) { v.zoom(0.8); }), key('\u2212', 'view3d_zoom_out', function (v) { v.zoom(1.25); })),
      group(button(T('view3d_fit'), use(function (v) { v.view('fit'); })), button(T('view3d_reset'), use(function (v) { showAll(); v.view('all'); }))));
    var axes = h('details', { class: 'view3d-axes-move' }, h('summary', null, T('view3d_axes')),
      h('div', { class: 'view3d-controls' }, ['x', 'y', 'z'].map(function (a) {
        return group([-1, 1].map(function (sign) { return button(a.toUpperCase() + (sign < 0 ? '\u2212' : '+'), use(function (v) { v.along(a, sign); })); }));
      })),
      h('p', { class: 'hint' }, T('view3d_axes_legend')));

    // the selection: one for the picture, the list under it and the parts list of the card
    // ready: the picture of this kit is there. Until then the lists can choose, but nothing can be done to a picture that is not there.
    var selection = null, alone = false, ready = false, failed = false;
    var layerOf = function (line) { return D.geometry.profiles[line.part_type].layer; };
    var tool = function (label, act) { var b = button(label, act); b.disabled = true; return b; };
    var zoomTo = tool(T('view3d_focus'), use(function (v) { v.focus(); }));
    var only = tool(T('view3d_isolate'), function () { alone = !alone; if (view3d.viewer) view3d.viewer.isolate(alone); mark(); });
    var clear = tool(T('view3d_clear'), function () { choose(null); });
    var tools = h('div', { class: 'view3d-tools' }, zoomTo, clear, only);
    var layers = {};
    var layerRow = h('fieldset', { class: 'view3d-layers' }, h('legend', null, T('view3d_layers')), window.FlueView3D.LAYERS.map(function (n) {
      // inside an old chimney the walls of the picture are its brickwork
      var c = layers[n] = checkbox(T('view3d_layer_' + (n !== 'wall' ? n : rec.input.task === 'retrofit_liner' ? 'masonry' : sel.system.cladding_mm ? 'cladding' : n)), view3d.layers[n] !== false, function (on) {
        view3d.layers[n] = on;
        if (!on && selection && layerOf(sel.kit.lines[selection.line - 1]) === n) choose(null);
        if (view3d.viewer) view3d.viewer.layer(n, on);
      });
      return c.label;
    }));
    var rows = sel.kit.lines.map(function (l, k) {
      var b = h('button', { type: 'button', class: 'view3d-line', 'aria-pressed': 'false' },
        h('span', { class: 'n' }, k + 1), h('span', null, lineName(l, sel.system, sel.diameter)), h('span', { class: 'q' }, '\u00d7' + l.qty));
      b.addEventListener('click', function () {
        toggleLine(k + 1);
        // on a small screen the picture may be scrolled away; bring it back, or nothing seems to happen
        if (selection && view3d.stage.scrollIntoView) view3d.stage.scrollIntoView({ block: 'nearest' });
      });
      return b;
    });
    var list = h('details', { class: 'view3d-parts', open: view3d.showList }, h('summary', null, T('view3d_parts')), h('ol', null, rows.map(function (b) { return h('li', null, b); })));
    list.addEventListener('toggle', function () { view3d.showList = list.open; });
    var cardRows = document.querySelectorAll('article.card[data-id="' + sel.system.id + '"] tbody tr');
    function mark() {
      rows.forEach(function (b, k) { b.setAttribute('aria-pressed', String(!!selection && selection.line === k + 1)); });
      Array.prototype.forEach.call(cardRows, function (tr, k) { tr.classList.toggle('picked', !!selection && selection.line === k + 1); });
      only.setAttribute('aria-pressed', String(alone));
      zoomTo.disabled = only.disabled = !selection || !ready;
      clear.disabled = !selection;
      if (failed) return;   // the message that there is no picture stays
      var line = selection && sel.kit.lines[selection.line - 1];
      status.textContent = !line ? T('view3d_pick') : selection.instance
        ? T('view3d_picked', { part: partTitle(line.part_type, sel.system), n: selection.line, sku: line.sku })
        : T('view3d_picked_line', { part: partTitle(line.part_type, sel.system), n: selection.line, sku: line.sku, q: line.qty });
    }
    function choose(next) {
      selection = next;
      if (!next) alone = false;
      else {
        // a part picked in a list may be on a layer that is switched off
        var name = layerOf(sel.kit.lines[next.line - 1]);
        if (view3d.layers[name] === false) { view3d.layers[name] = true; layers[name].input.checked = true; if (view3d.viewer) view3d.viewer.layer(name, true); }
      }
      if (view3d.viewer) view3d.viewer.select(next);
      mark();
    }
    function showAll() { if (!alone) return; alone = false; view3d.viewer.isolate(false); mark(); }
    function toggleLine(n) { choose(selection && selection.line === n && !selection.instance ? null : { line: n }); }
    // the rows of the card's own parts list choose too (with a keyboard, the list under the picture does the same)
    Array.prototype.forEach.call(cardRows, function (tr, k) { tr.onclick = function () { toggleLine(k + 1); }; tr.classList.add('pickable'); });

    append(panel, [status, tools, list, dimBox, layerRow, controls, axes, h('p', { class: 'hint view3d-help view3d-help-mouse' }, T('view3d_help')), h('p', { class: 'hint view3d-help view3d-help-touch' }, T('view3d_help_touch'))]);
    append(shell, [bar, cutRow, view3d.stage, grip, panel]);
    box.appendChild(shell);
    box.appendChild(h('p', { class: 'hint' }, T('view3d_note')));
    if (sel.diameter > rec.input.outlet_mm) box.appendChild(h('p', { class: 'hint' }, T('view3d_note_transition', { a: rec.input.outlet_mm, b: sel.diameter })));
    if (rec.input.task === 'retrofit_liner') {
      box.appendChild(h('p', { class: 'hint' }, T('view3d_note_masonry', { n: D.environment.masonry_wall_mm.value })));
      if (sel.kit.layout.inline.some(function (p) { return !p.sku; })) box.appendChild(h('p', { class: 'hint' }, T('view3d_note_connecting')));
    }
    if (sel.system.cladding_mm) box.appendChild(h('p', { class: 'hint' }, T('view3d_note_cladding', { n: sel.system.cladding_mm })));
    if (rec.input.location === 'outside') box.appendChild(h('p', { class: 'hint' }, T('view3d_note_outside')));
    if (sel.kit.lines.some(function (l) { return l.part_type === 'ELBOW45'; })) box.appendChild(h('p', { class: 'hint' }, T('view3d_note_elbows')));

    var fail = function () { failed = true; ready = false; status.textContent = T('view3d_failed'); mark(); };
    // a click in the picture; while one part is shown alone, a click beside it does not throw the choice away
    view3d.onPick = function (part) { if (part) choose({ line: part.bom_line, instance: part.instance_id }); else if (!alone) choose(null); };
    loadThree(function () {
      if (render !== view3d.render) return;
      try {
        model = window.FlueGeometry.build({ candidate: sel, input: rec.input, rules: D.rules, catalog: state.catalog === 'dirty' ? D.catalogDirty : D.catalog, geometry: D.geometry, environment: D.environment });
        if (!view3d.viewer) view3d.viewer = window.FlueView3D.mount(window.THREE, view3d.stage, function (part) { view3d.onPick(part); });
        view3d.viewer.labels(faceNames);
        view3d.viewer.mode(view3d.mode);
        view3d.viewer.show(model, !!view3d.shown.once);
        view3d.shown.once = true;
        window.FlueView3D.LAYERS.forEach(function (n) { view3d.viewer.layer(n, view3d.layers[n] !== false); });
        applyCut();
        listDims();
        applyDims();
        if (selection) view3d.viewer.select(selection);   // chosen while the picture was still loading
        ready = true;
        mark();
      } catch (e) { fail(); if (window.console) window.console.error(e); }
    }, function () { if (render === view3d.render) fail(); });
  }

  // --- results --------------------------------------------------------------
  function csvCell(v) { var t = String(v); return /[",\n;]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; }
  function download(name, text, type) {
    var url = URL.createObjectURL(new Blob([text], { type: type }));
    var a = h('a', { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function kitCsv(c) {
    var rows = [[T('col_sku'), T('col_part'), T('col_qty'), T('col_unit') + ' EUR', T('col_total') + ' EUR']].concat(c.kit.lines.map(function (l) {
      return [l.sku, lineName(l, c.system, c.diameter), l.qty, l.unit_price.toFixed(2), l.line_total.toFixed(2)];
    }));
    rows.push(['', T('csv_total'), '', '', c.kit.total.toFixed(2)]);
    return String.fromCharCode(0xFEFF) + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\n') + '\n';
  }

  function installNotes(sys, kit) {
    var n = [];
    if (sys.clearance_mm === 0) n.push(T('clear_none'));
    else if (sys.clearance_mm) n.push(T('clear_mm', { n: sys.clearance_mm }));
    if (kit.support) n.push(T('support_every', { n: num(kit.support.spacing_mm), top: num(kit.support.top_unsupported_mm) }));
    else if (sys.support_note) n.push(sys.support_note);
    return n;
  }

  /** Turns "T600 N1 D V3 L50050 G75" into one plain line per code. */
  function decodeDesignation(code) {
    return code.split(' ').map(function (tok) {
      var m;
      if ((m = /^T(\d+)$/.exec(tok))) return [tok, T('dec_T', { n: m[1] })];
      if ((m = /^N\d$/.exec(tok))) return [tok, T('dec_N', { code: tok })];
      if ((m = /^[PH]\d$/.exec(tok))) return [tok, T('dec_P', { code: tok })];
      if ((m = /^W\d?$/.exec(tok))) return [tok, T('dec_W', { code: tok })];
      if (tok === 'D') return [tok, T('dec_D', { code: tok })];
      if ((m = /^V(\d|m)$/.exec(tok))) return [tok, T('dec_V', { code: tok })];
      if ((m = /^L(\d{2})(\d{3})$/.exec(tok))) return [tok, T('dec_L', { code: tok, a: m[1], t: (Number(m[2]) / 100).toFixed(2) })];
      if ((m = /^G(\d+)?$/.exec(tok))) return [tok, m[1] ? T('dec_G_mm', { code: tok, n: m[1] }) : T('dec_G')];
      if ((m = /^O(\d+)?$/.exec(tok))) return [tok, m[1] ? T('dec_O_mm', { code: tok, n: m[1] }) : T('dec_O')];
      return [tok, T('dec_unknown', { code: tok })];
    });
  }

  function renderCard(c, rec, isSel) {
    var sys = c.system, kit = c.kit;
    var scoreBar = h('div', { class: 'score' }, h('span', null, T('match')), h('div', { class: 'bar', role: 'presentation' }, h('i', { style: 'width:' + c.score + '%' })), h('span', null, T('of_100', { n: c.score })));
    var table = h('div', { class: 'table-wrap' }, h('table', null,
      h('thead', null, h('tr', null, h('th', null, T('col_sku')), h('th', null, T('col_part')), h('th', { class: 'num' }, T('col_qty')), h('th', { class: 'num' }, T('col_unit')), h('th', { class: 'num' }, T('col_total')))),
      h('tbody', null, kit.lines.map(function (l) {
        return h('tr', null, h('td', { class: 'sku' }, l.sku), h('td', null, lineName(l, sys, c.diameter), l.note ? h('div', { class: 'hint' }, l.note) : null), h('td', { class: 'num' }, l.qty), h('td', { class: 'num' }, eur(l.unit_price)), h('td', { class: 'num' }, eur(l.line_total)));
      })),
      h('tfoot', null, h('tr', null, h('td', { colspan: 4 }, T('kit_total', { kg: kit.weight_kg.toFixed(1) })), h('td', { class: 'num' }, eur(kit.total))))));

    return h('article', { class: 'card' + (isSel ? ' selected' : ''), 'data-id': sys.id },
      h('div', { class: 'card-head' },
        h('div', null, h('h3', null, sys.name), h('div', { class: 'family' }, sys.family + ', ' + sys.designation)),
        h('div', { class: 'price' }, h('strong', null, eur(kit.total)), h('span', null, T('diam_parts', { d: c.diameter, n: kit.pieces })))),
      h('div', { class: 'badges' },
        c.rank === 1 ? h('span', { class: 'badge best' }, T('best')) : null,
        h('span', { class: 'badge' }, c.priority_note),
        h('span', { class: 'badge' }, T('reaches', { n: num(kit.achieved_mm) }))),
      scoreBar,
      h('div', { class: 'card-body' },
        sys.plain ? h('p', { class: 'plain' }, sys.plain) : null,
        h('div', null, h('h4', null, T('why_fits')),
          h('ul', { class: 'why' }, c.why.map(function (w) { return h('li', null, w.text); }))),
        c.warnings && c.warnings.length ? h('div', null, h('h4', null, T('check_before')),
          h('ul', { class: 'cons warn-list' }, c.warnings.map(function (w) { return h('li', null, h('b', null, w.label + '. '), w.text); }))) : null,
        kit.notes.map(function (n) { return h('p', { class: 'note-line' }, n); }),
        h('div', null, h('h4', null, T('install')), h('ul', { class: 'cons' }, installNotes(sys, kit).map(function (t) { return h('li', null, t); }))),
        h('div', null, h('h4', null, T('trade_offs')), h('ul', { class: 'cons' }, sys.cons.map(function (t) { return h('li', null, t); }))),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn', 'aria-pressed': isSel ? 'true' : 'false', 'data-act': 'show', 'data-id': sys.id }, isSel ? T('shown_drawing') : T('show_drawing')),
          h('button', { type: 'button', class: 'btn', 'data-act': 'csv', 'data-id': sys.id }, T('dl_csv')),
          h('button', { type: 'button', class: 'btn', 'data-act': 'json', 'data-id': sys.id }, T('dl_json')))),
      h('details', null, h('summary', null, T('decode_title', { code: sys.designation })),
        h('div', { class: 'inner' }, h('p', { class: 'decode-intro' }, T('decode_intro')),
          h('ul', { class: 'decode' }, decodeDesignation(sys.designation).map(function (p) { return h('li', null, h('code', null, p[0]), h('span', null, p[1])); })))),
      h('details', null, h('summary', null, T('parts_list')), h('div', { class: 'inner' }, table)));
  }

  function renderResults(rec) {
    var box = $('#results');
    box.textContent = '';
    if (state.catalog === 'dirty') box.appendChild(h('p', { class: 'alert', role: 'status' }, T('dirty_banner')));
    rec.input_issues.forEach(function (i) { box.appendChild(h('p', { class: 'alert', role: 'status' }, i.message)); });
    (rec.notices || []).forEach(function (nt) { box.appendChild(h('p', { class: 'info-note' }, h('b', null, nt.label + '. '), nt.text)); });

    var n = rec.compatible.length;
    var prio = byId(rules().priorities, rec.input.priority).label.toLowerCase();
    box.appendChild(h('p', { class: 'summary' },
      h('b', null, n === 0 ? T('summary_none') : n === 1 ? T('summary_one') : T('summary_many', { n: n })),
      ' ' + (n === 0 ? T('summary_none_d') : T('summary_tail', { short: rec.appliance.short, priority: prio, out: rec.rejected.length }))));

    if (n === 0) {
      box.appendChild(h('div', { class: 'panel empty-state' }, h('h3', null, T('empty_title')), h('p', null, T('empty_text'))));
    }
    rec.compatible.forEach(function (c) { box.appendChild(renderCard(c, rec, state.selected === c.system.id)); });

    if (rec.rejected.length) {
      box.appendChild(h('details', { class: 'rejected', open: n === 0 },
        h('summary', null, T('ruled_out', { n: rec.rejected.length })),
        h('div', null, h('p', { class: 'sub' }, T('ruled_out_hint')), rec.rejected.map(function (r) {
          return h('div', { class: 'rej' }, h('h4', null, r.system.name),
            h('ul', null, r.reasons.map(function (q) { return h('li', null, h('span', null, q.text)); })));
        }))));
    }
  }

  // --- catalog check -----------------------------------------------------------
  function renderQa() {
    var catalog = state.catalog === 'dirty' ? D.catalogDirty : D.catalog;
    var res = FlueValidate.validate(catalog, LZ.systems);
    var view = $('#view-qa');
    view.textContent = '';
    $('#qa-count').textContent = res.stats.errors + res.stats.warnings ? String(res.stats.errors + res.stats.warnings) : '';
    var finding = function (i) {
      if (!LZ.findings[i.key]) return i.message;
      var vars = i.vars;
      if (state.lang === 'ru' && vars && vars.unit === ' mm') vars = Object.assign({}, vars, { unit: ' мм' });
      return FlueLocalize.fill(LZ.findings[i.key], vars);
    };
    var checkText = function (code) { return LZ.checks[code] || FlueValidate.CHECKS[code]; };

    var hit = {};
    res.issues.forEach(function (i) { hit[i.code] = (hit[i.code] || 0) + 1; });

    var seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': T('qa_switch_label') },
      h('span', { class: 'seg-label' }, T('qa_switch_label')),
      [['clean', 'qa_switch_clean'], ['dirty', 'qa_switch_dirty']].map(function (o) {
        return h('label', null, h('input', { type: 'radio', name: 'catalog', value: o[0], checked: state.catalog === o[0] }), h('span', null, T(o[1])));
      }));
    view.appendChild(h('div', { class: 'panel qa-intro' },
      h('h2', null, T('qa_title')),
      h('p', null, T('qa_intro')),
      seg,
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('strong', null, num(res.stats.items)), T('qa_items')),
        h('div', { class: 'stat' }, h('strong', null, res.stats.systems), T('qa_systems')),
        h('div', { class: 'stat ' + (res.stats.errors ? 'err' : '') }, h('strong', null, res.stats.errors), T('qa_errors')),
        h('div', { class: 'stat' }, h('strong', null, res.stats.warnings), T('qa_warnings')))));

    var table;
    if (!res.issues.length) {
      table = h('div', { class: 'panel clean-msg' }, T('qa_clean', { n: num(res.stats.items) }));
    } else {
      table = h('div', { class: 'panel qa-table table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, T('col_level')), h('th', null, T('col_check')), h('th', null, T('col_sku')), h('th', null, T('col_finding')))),
        h('tbody', null, res.issues.slice().sort(function (a, b) { return a.code < b.code ? -1 : 1; }).map(function (i) {
          return h('tr', null, h('td', null, h('span', { class: 'sev ' + i.severity }, T('sev_' + i.severity))), h('td', null, i.code), h('td', { class: 'sku' }, (i.sku && i.sku !== '(no SKU)' ? i.sku : i.system_id) || ''), h('td', null, finding(i)));
        }))));
    }

    var legend = h('aside', { class: 'panel legend' }, h('h3', null, T('qa_checks')),
      h('dl', null, Object.keys(FlueValidate.CHECKS).map(function (code) {
        return h('div', { class: hit[code] ? 'hit' : '' }, h('dt', null, code), h('dd', null, checkText(code)));
      })));
    view.appendChild(h('div', { class: 'qa-body' }, table, legend));
  }

  // --- orchestration -------------------------------------------------------------
  /** The rise to a side inlet matters only while a chimney joined from the side alone is offered, or is ruled out by the height of its own parts. */
  function riseMatters(rec) {
    var sideOnly = function (x) { return x.system.start_has_hatch && !x.system.side_tee; };
    var byHeight = D.rules.rules.filter(function (r) { return r.kind === 'height_max_kit'; }).map(function (r) { return r.id; });
    return rec.compatible.some(sideOnly) || rec.rejected.some(function (x) {
      return sideOnly(x) && x.reasons.every(function (why) { return byHeight.indexOf(why.id) >= 0; });
    });
  }

  function update() {
    var rec;
    if (!(state.input.height_mm >= 1000)) { $('#results').textContent = T('height_needed'); return; }
    if (state.input.task === 'retrofit_liner') {
      var si = state.input, inRange = function (v) { return v >= 80 && v <= 600; };
      if (!inRange(si.shaft_mm) || (si.shaft_shape !== 'round' && !inRange(si.shaft_depth_mm))) { $('#results').textContent = T('shaft_needed'); return; }
    }
    try { rec = engine.recommend(state.input); }
    catch (e) { $('#results').textContent = T('error_generic', { message: e.message }); return; }
    last = rec;
    var riseField = $('#rise-field');
    if (riseField) riseField.hidden = !riseMatters(rec);
    if (!state.selected || !rec.compatible.some(function (c) { return c.system.id === state.selected; })) {
      state.selected = rec.compatible.length ? rec.compatible[0].system.id : null;
    }
    var sel = rec.compatible.filter(function (c) { return c.system.id === state.selected; })[0] || null;
    renderResults(rec);
    renderDrawing(rec, sel);
    renderView3d(rec, sel);
  }

  function renderAll() {
    applyStatic();
    renderIntro();
    renderGlossary();
    renderForm();
    renderQa();
    update();
  }

  function setLang(lang) {
    state.lang = lang;
    store('flue-lang', lang);
    buildLocalized();
    rebuildEngine();
    renderAll();
  }

  function reset() {
    state.input = Object.assign({}, DEFAULT_INPUT);
    state.roof = Object.assign({}, EMPTY_ROOF);
    state.roofOpen = false;
    state.wall = '';
    state.floors = '';
    state.run = '';
    state.rise = '';
    state.wallOpen = false;
    state.wallMaterial = 'unknown';
    state.catalog = 'clean';
    state.selected = null;
    rebuildEngine();
    setTab('config');
    renderAll();
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }

  function setTab(tab) {
    state.tab = tab;
    $('#view-config').hidden = tab !== 'config';
    $('#view-qa').hidden = tab !== 'qa';
    [['config', '#tab-config'], ['qa', '#tab-qa']].forEach(function (p) {
      var b = $(p[1]);
      b.setAttribute('aria-selected', String(p[0] === tab));
      b.tabIndex = p[0] === tab ? 0 : -1;
    });
  }

  function init() {
    state.lang = pickLang();
    buildLocalized();
    rebuildEngine();
    renderAll();

    var form = $('#form');
    form.addEventListener('change', readForm);
    form.addEventListener('input', function (ev) { if (ev.target.type === 'number') readForm(ev); });
    form.addEventListener('submit', function (ev) { ev.preventDefault(); });

    $('#intro').addEventListener('toggle', function () { store('flue-intro', $('#intro').open ? 'open' : 'closed'); });

    $('#results').addEventListener('click', function (ev) {
      var btn = ev.target.closest('button[data-act]');
      if (!btn || !last) return;
      var c = last.compatible.filter(function (x) { return x.system.id === btn.getAttribute('data-id'); })[0];
      if (!c) return;
      var act = btn.getAttribute('data-act');
      if (act === 'show') {
        state.selected = c.system.id;
        var open = Array.prototype.map.call(document.querySelectorAll('#results details'), function (d) { return d.open; });
        update();
        Array.prototype.forEach.call(document.querySelectorAll('#results details'), function (d, i) { d.open = open[i]; });
      } else if (act === 'csv') {
        download('flue-parts-' + c.system.id + '.csv', kitCsv(c), 'text/csv;charset=utf-8');
      } else if (act === 'json') {
        download('flue-request-' + c.system.id + '.json', JSON.stringify({
          created: new Date().toISOString(), catalog: state.catalog, input: last.input,
          system: c.system.id, diameter_mm: c.diameter, reaches_mm: c.kit.achieved_mm, total_eur: c.kit.total, lines: c.kit.lines
        }, null, 2), 'application/json');
      }
    });

    $('#view-qa').addEventListener('change', function (ev) {
      if (ev.target.name !== 'catalog') return;
      state.catalog = ev.target.value;
      rebuildEngine();
      renderQa();
      update();
    });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="lang"]'), function (r) {
      r.addEventListener('change', function () { setLang(r.value); });
    });
    $('#reset').addEventListener('click', reset);
    $('#tab-config').addEventListener('click', function () { setTab('config'); });
    $('#tab-qa').addEventListener('click', function () { setTab('qa'); });
    $('.tabs').addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
        var next = state.tab === 'config' ? 'qa' : 'config';
        setTab(next); $('#tab-' + next).focus();
      }
    });
  }

  // for the checks in test/, which load this script without a browser
  if (window.FLUE_TEST) window.FLUE_TEST.page = {
    draw: renderDrawing, view3d: renderView3d, engine: function () { return engine; }, setLang: setLang,
    form: function (patch) { Object.assign(state.input, patch); renderForm(); return $('#form'); }
  };
  init();
})();
