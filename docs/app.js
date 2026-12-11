/* Flue configurator UI. Plain JS, no framework. Text always goes through textContent. */
(function () {
  'use strict';

  var D = window.FLUE_DATA;
  var rules = D.rules;
  var state = {
    catalog: 'clean',
    tab: 'config',
    selected: null,
    input: { appliance: 'wood_stove', task: 'new_build', location: 'inside', outlet_mm: 150, height_mm: 6000, shaft_mm: 200, offset_pairs: 0, priority: 'budget' }
  };
  var engine = null;
  var $ = function (sel) { return document.querySelector(sel); };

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
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  var eur = function (x) { return '€' + x.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var num = function (x) { return x.toLocaleString('en-GB'); };

  function rebuildEngine() {
    var catalog = state.catalog === 'dirty' ? D.catalogDirty : D.catalog;
    engine = FlueEngine.createEngine({ systems: D.systems, rules: D.rules, catalog: catalog });
  }

  // --- form ---------------------------------------------------------------
  function appliance() { return rules.appliances.filter(function (a) { return a.id === state.input.appliance; })[0]; }

  function choice(name, options, value, cls, disabledIds) {
    return h('div', { class: 'choice ' + (cls || '') }, options.map(function (o) {
      var disabled = disabledIds && disabledIds.indexOf(o.id) >= 0;
      return h('label', null,
        h('input', { type: 'radio', name: name, value: o.id, checked: o.id === value, disabled: disabled }),
        h('span', null, o.label));
    }));
  }

  function renderForm() {
    var inp = state.input, app = appliance(), retro = inp.task === 'retrofit_liner';
    if (app.typical_outlets_mm.indexOf(inp.outlet_mm) < 0) inp.outlet_mm = app.typical_outlets_mm[Math.min(1, app.typical_outlets_mm.length - 1)];
    var form = $('#form');
    var focusId = document.activeElement && document.activeElement.id;
    form.textContent = '';

    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'lbl', for: 'f-app' }, 'What are you connecting?'),
      h('select', { id: 'f-app', name: 'appliance' }, rules.appliances.map(function (a) {
        return h('option', { value: a.id, selected: a.id === inp.appliance }, a.label);
      }))));

    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'lbl', for: 'f-outlet' }, 'Appliance outlet diameter'),
      h('select', { id: 'f-outlet', name: 'outlet_mm' }, app.typical_outlets_mm.map(function (d) {
        return h('option', { value: d, selected: d === inp.outlet_mm }, 'Ø' + d + ' mm');
      }))));

    form.appendChild(h('fieldset', { class: 'field' },
      h('legend', null, 'Job'),
      choice('task', rules.tasks, inp.task)));

    form.appendChild(h('fieldset', { class: 'field' },
      h('legend', null, 'Where does the flue run?'),
      choice('location', rules.locations, retro ? 'inside' : inp.location, '', retro ? ['outside'] : null),
      retro ? h('p', { class: 'hint' }, 'A liner always sits inside the existing chimney.') : null));

    if (retro) {
      form.appendChild(h('div', { class: 'field' },
        h('label', { class: 'lbl', for: 'f-shaft' }, 'Existing chimney, inner size'),
        h('div', { class: 'unit-wrap' }, h('input', { id: 'f-shaft', name: 'shaft_mm', type: 'number', min: 80, max: 600, step: 5, value: inp.shaft_mm }), h('span', null, 'mm')),
        h('p', { class: 'hint' }, 'Smallest inside width of the shaft.')));
    }

    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'lbl', for: 'f-height' }, 'Flue height'),
      h('div', { class: 'unit-wrap' }, h('input', { id: 'f-height', name: 'height_mm', type: 'number', min: 1000, max: 20000, step: 50, value: inp.height_mm }), h('span', null, 'mm')),
      h('p', { class: 'hint' }, 'From the appliance outlet to the top of the cap.')));

    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'lbl', for: 'f-off' }, 'Sideways offsets'),
      h('select', { id: 'f-off', name: 'offset_pairs' }, [0, 1, 2].map(function (n) {
        return h('option', { value: n, selected: n === inp.offset_pairs }, n === 0 ? 'None, straight run' : n + (n === 1 ? ' offset (2 elbows)' : ' offsets (4 elbows)'));
      }))));

    form.appendChild(h('fieldset', { class: 'field' },
      h('legend', null, 'What matters most?'),
      choice('priority', rules.priorities, inp.priority, 'row')));

    if (focusId) { var f = document.getElementById(focusId); if (f) f.focus(); }
  }

  function readForm(ev) {
    var t = ev.target, inp = state.input;
    if (!t.name) return;
    if (t.type === 'number' && (t.value === '' || isNaN(Number(t.value)))) return;
    var numeric = ['outlet_mm', 'height_mm', 'shaft_mm', 'offset_pairs'];
    inp[t.name] = numeric.indexOf(t.name) >= 0 ? Number(t.value) : t.value;
    if (t.name === 'appliance' || t.name === 'task') renderForm();
    state.selected = null;
    update();
  }

  // --- drawing --------------------------------------------------------------
  function renderDrawing(rec, sel) {
    var box = $('#drawing');
    box.textContent = '';
    if (!sel) {
      box.appendChild(h('div', { class: 'empty' }, 'No kit to draw yet. Change the inputs, or read why nothing fits.'));
      return;
    }
    var sys = sel.system, kit = sel.kit, d = sel.diameter, H = rec.input.height_mm;
    var W = 250, Hh = 560, y0 = 500, top = 56;
    var scale = (y0 - top) / Math.max(kit.achieved_mm, H);
    var inside = rec.input.location === 'inside';
    var w = 30 + d * 0.14;
    var cx = inside ? 128 : 58 + 12 + w / 2;
    var svg = s('svg', { viewBox: '0 0 ' + W + ' ' + Hh, role: 'img', 'aria-label': sys.name + ' kit, Ø' + d + ' mm, ' + kit.achieved_mm + ' mm tall' });

    var defs = s('defs', null,
      s('pattern', { id: 'hatch', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        s('line', { x1: 0, y1: 0, x2: 0, y2: 6, style: 'stroke:var(--steel-2);stroke-width:1.5' })));
    svg.appendChild(defs);

    var topY = y0 - kit.achieved_mm * scale;
    // wall
    var wallTop = inside ? top - 10 : topY + 300 * scale;
    svg.appendChild(s('rect', { x: 20, y: wallTop, width: 38, height: 530 - wallTop, fill: 'url(#hatch)', style: 'stroke:var(--steel-2)' }));
    // roof
    var roofY = null;
    if (inside) {
      roofY = topY + Math.min(1000 * scale, 0.4 * (y0 - topY));
      svg.appendChild(s('rect', { x: 58, y: roofY, width: 170, height: 7, fill: 'url(#hatch)', style: 'stroke:var(--steel-2)' }));
    }
    // appliance
    svg.appendChild(s('rect', { x: cx - 64, y: y0, width: 128, height: 30, rx: 3, style: 'fill:var(--ink);opacity:0.88' }));
    svg.appendChild(s('text', { x: cx, y: y0 + 19, 'text-anchor': 'middle', class: 'svg-text', style: 'fill:var(--panel);font-size:10.5px' }, rec.appliance.label));

    // brackets, at the positions the engine calculated
    if (kit.support) {
      kit.support.positions_mm.forEach(function (mm) {
        var by = y0 - mm * scale;
        svg.appendChild(s('rect', { x: 58, y: by - 2.5, width: cx - w / 2 - 58, height: 5, style: 'fill:var(--ink);opacity:0.75' }));
      });
    }

    // pipe stack, bottom to top
    var y = y0;
    var seg = function (mm, fill, label) {
      var hpx = Math.max(1.5, mm * scale);
      y -= hpx;
      svg.appendChild(s('rect', { x: cx - w / 2, y: y, width: w, height: hpx, style: 'fill:' + fill + ';stroke:var(--ink);stroke-width:0.8;stroke-opacity:0.45' }));
      return label;
    };
    var start = kit.lines.filter(function (l) { return l.part_type === 'START'; })[0];
    var cap = kit.lines.filter(function (l) { return l.part_type === 'CAP'; })[0];
    var flip = 0;
    seg(start.length_mm, 'var(--ink)');
    kit.lines.filter(function (l) { return l.part_type === 'PIPE'; })
      .sort(function (a, b2) { return b2.length_mm - a.length_mm; })
      .forEach(function (l) {
        for (var i = 0; i < l.qty; i++) { seg(l.length_mm - sys.joint_overlap_mm, flip++ % 2 ? 'var(--steel-1)' : 'var(--steel-2)'); }
      });
    // cap: a wider hat
    var capH = Math.max(6, cap.length_mm * scale);
    y -= capH;
    svg.appendChild(s('path', { d: 'M' + (cx - w / 2 - 5) + ',' + (y + capH) + ' L' + (cx - w / 2 + 3) + ',' + y + ' L' + (cx + w / 2 - 3) + ',' + y + ' L' + (cx + w / 2 + 5) + ',' + (y + capH) + ' Z', style: 'fill:var(--ink);opacity:0.88' }));

    // flashing
    if (inside && roofY !== null) {
      svg.appendChild(s('path', { d: 'M' + (cx - w / 2 - 12) + ',' + (roofY + 2) + ' L' + (cx - w / 2) + ',' + (roofY - 7) + ' L' + (cx + w / 2) + ',' + (roofY - 7) + ' L' + (cx + w / 2 + 12) + ',' + (roofY + 2) + ' Z', style: 'fill:var(--accent);opacity:0.9' }));
    }

    // dimension line (reaches)
    var dx = 238;
    svg.appendChild(s('line', { x1: dx, y1: y0, x2: dx, y2: y, style: 'stroke:var(--muted);stroke-width:1' }));
    [y0, y].forEach(function (yy) { svg.appendChild(s('line', { x1: dx - 4, y1: yy, x2: dx + 4, y2: yy, style: 'stroke:var(--muted);stroke-width:1' })); });
    var mid = (y0 + y) / 2;
    svg.appendChild(s('text', { x: dx - 6, y: mid, 'text-anchor': 'middle', transform: 'rotate(-90 ' + (dx - 6) + ' ' + mid + ')', class: 'svg-text strong' }, num(kit.achieved_mm) + ' mm'));

    // header
    svg.appendChild(s('text', { x: 20, y: 18, class: 'svg-text strong' }, sys.name));
    svg.appendChild(s('text', { x: 20, y: 33, class: 'svg-text' }, 'Ø' + d + ' mm, ' + kit.pieces + ' parts'));

    box.appendChild(svg);
    box.appendChild(h('figcaption', null, inside ? 'Section through wall and roof' : 'Side view, mounted on the facade'));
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
    var rows = [['sku', 'name', 'qty', 'unit_price_eur', 'line_total_eur']].concat(c.kit.lines.map(function (l) {
      return [l.sku, l.name, l.qty, l.unit_price.toFixed(2), l.line_total.toFixed(2)];
    }));
    rows.push(['', 'Total', '', '', c.kit.total.toFixed(2)]);
    return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\n') + '\n';
  }

  function installNotes(sys, kit) {
    var n = [];
    if (sys.clearance_mm === 0) n.push('The manufacturer declares no clearance to combustible material.');
    else if (sys.clearance_mm) n.push('The manufacturer declares ' + sys.clearance_mm + ' mm clearance to combustible material.');
    if (kit.support) {
      n.push('Support the flue at least every ' + num(kit.support.spacing_mm) + ' mm. At most ' + num(kit.support.top_unsupported_mm) + ' mm may stand free at the top.');
    } else if (sys.support_note) {
      n.push(sys.support_note);
    }
    return n;
  }

  function renderCard(c, rec, isSel) {
    var sys = c.system, kit = c.kit;
    var scoreBar = h('div', { class: 'score' }, h('span', null, 'Match'), h('div', { class: 'bar', role: 'presentation' }, h('i', { style: 'width:' + c.score + '%' })), h('span', null, c.score + ' of 100'));
    var table = h('div', { class: 'table-wrap' }, h('table', null,
      h('thead', null, h('tr', null, h('th', null, 'SKU'), h('th', null, 'Part'), h('th', { class: 'num' }, 'Qty'), h('th', { class: 'num' }, 'Unit'), h('th', { class: 'num' }, 'Total'))),
      h('tbody', null, kit.lines.map(function (l) {
        return h('tr', null, h('td', { class: 'sku' }, l.sku), h('td', null, l.name, l.note ? h('div', { class: 'hint' }, l.note) : null), h('td', { class: 'num' }, l.qty), h('td', { class: 'num' }, eur(l.unit_price)), h('td', { class: 'num' }, eur(l.line_total)));
      })),
      h('tfoot', null, h('tr', null, h('td', { colspan: 4 }, 'Kit total, ' + kit.weight_kg.toFixed(1) + ' kg'), h('td', { class: 'num' }, eur(kit.total))))));

    return h('article', { class: 'card' + (isSel ? ' selected' : ''), 'data-id': sys.id },
      h('div', { class: 'card-head' },
        h('div', null, h('h3', null, sys.name), h('div', { class: 'family' }, sys.family + ', ' + sys.designation)),
        h('div', { class: 'price' }, h('strong', null, eur(kit.total)), h('span', null, 'Ø' + c.diameter + ' mm, ' + kit.pieces + ' parts'))),
      h('div', { class: 'badges' },
        c.rank === 1 ? h('span', { class: 'badge best' }, 'Best match') : null,
        h('span', { class: 'badge' }, c.priority_note),
        h('span', { class: 'badge' }, 'Reaches ' + num(kit.achieved_mm) + ' mm')),
      scoreBar,
      h('div', { class: 'card-body' },
        h('div', null, h('h4', null, 'Why it fits'),
          h('ul', { class: 'why' }, c.why.map(function (w) { return h('li', null, w.text); }))),
        c.warnings && c.warnings.length ? h('div', { class: 'checks' }, h('h4', null, 'Check before you rely on this'),
          h('ul', { class: 'cons warn-list' }, c.warnings.map(function (w) { return h('li', null, h('b', null, w.label + '. '), w.text); }))) : null,
        kit.notes.map(function (n) { return h('p', { class: 'note-line' }, n); }),
        h('div', null, h('h4', null, 'Installation'), h('ul', { class: 'cons' }, installNotes(sys, kit).map(function (t) { return h('li', null, t); }))),
        h('div', null, h('h4', null, 'Trade-offs'), h('ul', { class: 'cons' }, sys.cons.map(function (t) { return h('li', null, t); }))),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn', 'aria-pressed': isSel ? 'true' : 'false', 'data-act': 'show', 'data-id': sys.id }, isSel ? 'Shown in the drawing' : 'Show in the drawing'),
          h('button', { type: 'button', class: 'btn', 'data-act': 'csv', 'data-id': sys.id }, 'Download parts list (CSV)'),
          h('button', { type: 'button', class: 'btn', 'data-act': 'json', 'data-id': sys.id }, 'Download request (JSON)'))),
      h('details', null, h('summary', null, 'Parts list'), h('div', { class: 'inner' }, table)));
  }

  function renderResults(rec) {
    var box = $('#results');
    box.textContent = '';
    rec.input_issues.forEach(function (i) { box.appendChild(h('p', { class: 'alert', role: 'status' }, i.message)); });
    (rec.notices || []).forEach(function (nt) { box.appendChild(h('p', { class: 'info-note' }, h('b', null, nt.label + '. '), nt.text)); });

    var n = rec.compatible.length;
    box.appendChild(h('p', { class: 'summary' },
      h('b', null, n === 0 ? 'No system fits.' : n + (n === 1 ? ' system fits' : ' systems fit')),
      ' ' + (n === 0 ? 'The reasons are listed below.' : 'for ' + rec.appliance.short + ', sorted by "' + rules.priorities.filter(function (p) { return p.id === rec.input.priority; })[0].label.toLowerCase() + '". ' + rec.rejected.length + ' ruled out.')));

    if (n === 0) {
      box.appendChild(h('div', { class: 'panel empty-state' },
        h('h3', null, 'Nothing in the catalog fits these inputs'),
        h('p', null, 'Try a different outlet size, job type or place. Each ruled-out system below shows the rule that stopped it.')));
    }
    rec.compatible.forEach(function (c) { box.appendChild(renderCard(c, rec, state.selected === c.system.id)); });

    if (rec.rejected.length) {
      box.appendChild(h('details', { class: 'rejected', open: n === 0 },
        h('summary', null, 'Ruled out (' + rec.rejected.length + ')'),
        h('div', null, rec.rejected.map(function (r) {
          return h('div', { class: 'rej' }, h('h4', null, r.system.name),
            h('ul', null, r.reasons.map(function (q) { return h('li', null, h('span', null, q.text)); })));
        }))));
    }
  }

  // --- catalog check -----------------------------------------------------------
  function renderQa() {
    var catalog = state.catalog === 'dirty' ? D.catalogDirty : D.catalog;
    var res = FlueValidate.validate(catalog, D.systems);
    var view = $('#view-qa');
    view.textContent = '';
    $('#qa-count').textContent = res.stats.errors + res.stats.warnings ? String(res.stats.errors + res.stats.warnings) : '';

    var hit = {};
    res.issues.forEach(function (i) { hit[i.code] = (hit[i.code] || 0) + 1; });

    view.appendChild(h('div', { class: 'panel qa-intro' },
      h('h2', null, 'Catalog check'),
      h('p', null, 'The configurator trusts the catalog. A missing cap, a wrong rating or a bad price turns into a wrong kit. This check runs 13 rules over every row before the data goes live. Switch the catalog at the top to "With 13 defects" to see what it catches, and what the configurator does with that data.'),
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('strong', null, num(res.stats.items)), 'items'),
        h('div', { class: 'stat' }, h('strong', null, res.stats.systems), 'systems'),
        h('div', { class: 'stat ' + (res.stats.errors ? 'err' : 'okay') }, h('strong', null, res.stats.errors), 'errors'),
        h('div', { class: 'stat' }, h('strong', null, res.stats.warnings), 'warnings'))));

    var table;
    if (!res.issues.length) {
      table = h('div', { class: 'panel clean-msg' }, 'No findings. All ' + num(res.stats.items) + ' items pass all 13 checks.');
    } else {
      table = h('div', { class: 'panel qa-table table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Level'), h('th', null, 'Check'), h('th', null, 'SKU'), h('th', null, 'Finding'))),
        h('tbody', null, res.issues.slice().sort(function (a, b) { return a.code < b.code ? -1 : 1; }).map(function (i) {
          return h('tr', null, h('td', null, h('span', { class: 'sev ' + i.severity }, i.severity)), h('td', null, i.code), h('td', { class: 'sku' }, i.sku || i.system_id || ''), h('td', null, i.message));
        }))));
    }

    var legend = h('aside', { class: 'panel legend' }, h('h3', null, 'The 13 checks'),
      h('dl', null, Object.keys(FlueValidate.CHECKS).map(function (code) {
        return h('div', { class: hit[code] ? 'hit' : '' }, h('dt', null, code), h('dd', null, FlueValidate.CHECKS[code]));
      })));
    view.appendChild(h('div', { class: 'qa-body' }, table, legend));
  }

  // --- orchestration -------------------------------------------------------------
  var last = null;
  function update() {
    var rec;
    try { rec = engine.recommend(state.input); }
    catch (e) { $('#results').textContent = e.message; return; }
    last = rec;
    if (!state.selected || !rec.compatible.some(function (c) { return c.system.id === state.selected; })) {
      state.selected = rec.compatible.length ? rec.compatible[0].system.id : null;
    }
    var sel = rec.compatible.filter(function (c) { return c.system.id === state.selected; })[0] || null;
    renderResults(rec);
    renderDrawing(rec, sel);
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
    rebuildEngine();
    renderForm();
    renderQa();
    update();

    var form = $('#form');
    form.addEventListener('change', readForm);
    form.addEventListener('input', function (ev) { if (ev.target.type === 'number') readForm(ev); });
    form.addEventListener('submit', function (ev) { ev.preventDefault(); });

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
        download('flue-parts-' + c.system.id + '.csv', kitCsv(c), 'text/csv');
      } else if (act === 'json') {
        download('flue-request-' + c.system.id + '.json', JSON.stringify({
          created: new Date().toISOString(), catalog: state.catalog, input: last.input,
          system: c.system.id, diameter_mm: c.diameter, reaches_mm: c.kit.achieved_mm, total_eur: c.kit.total, lines: c.kit.lines
        }, null, 2), 'application/json');
      }
    });

    document.querySelectorAll('input[name="catalog"]').forEach(function (r) {
      r.addEventListener('change', function () {
        state.catalog = r.value;
        rebuildEngine();
        renderQa();
        update();
      });
    });
    $('#tab-config').addEventListener('click', function () { setTab('config'); });
    $('#tab-qa').addEventListener('click', function () { setTab('qa'); });
    $('.tabs').addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
        var next = state.tab === 'config' ? 'qa' : 'config';
        setTab(next); $('#tab-' + next).focus();
      }
    });
  }

  init();
})();
