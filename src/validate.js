/*
 * Catalog validator.
 * Plain JS, runs in Node (CommonJS) and in the browser (window.FlueValidate).
 *
 * validate(catalog, systemsFile) -> { issues: [...], stats: {...} }
 * Every issue: { severity: 'error' | 'warning', code, sku, system_id, message }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlueValidate = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CHECKS = {
    E01: 'Required field missing or empty',
    E02: 'Duplicate SKU',
    E03: 'EAN-13 is malformed or its check digit is wrong',
    E04: 'Price or weight is not a positive number',
    E05: 'Item points to a system that does not exist, or to a mode that owns no parts',
    E06: 'Diameter is not offered by the item\'s system',
    E07: 'Item temperature rating differs from the system rating',
    E08: 'Coverage gap: a part the system needs is missing for a diameter',
    E09: 'Length is not a whole number of millimetres in the plausible range',
    E10: 'Same EAN on different SKUs',
    E11: 'Variant range missing, empty or outside the measurement it covers',
    E12: 'Variant ranges of a part leave a gap or overlap',
    E13: 'Two rows describe the same part',
    W01: 'A longer pipe costs less than a shorter one',
    W02: 'A larger diameter costs less than a smaller one',
    W03: 'Stray whitespace in a text field'
  };

  /** Finding texts. Each issue carries its template key and values, so a page can show it in another language. */
  var FINDINGS = {
    empty_field: 'Field "{field}" is empty.',
    empty_length: 'Field "length_mm" is empty for a {type}.',
    dup_sku: 'SKU appears more than once.',
    bad_ean: 'EAN "{ean}" fails the EAN-13 check.',
    dup_ean: 'EAN {ean} is already used by {other}.',
    bad_price: 'Price is {price}.',
    bad_weight: 'Weight is {weight}.',
    same_part: 'Same part as {other}: same system, type, diameter, length and range.',
    system_is_mode: 'System "{system}" is a mode that shares the parts of "{owner}". Use "{owner}".',
    no_system: 'System "{system}" does not exist.',
    bad_diameter: 'Ø{d} mm is not offered by {system}.',
    bad_temp: 'Item says {item} °C, the system is rated {rated} °C.',
    bad_length: 'Length {len} is not a whole number of mm from {min} to {max}.',
    spaces: 'Field "{field}" has leading, trailing or double spaces.',
    gap_pipe: '{system} Ø{d}: pipe {len} mm is missing.',
    gap_part: '{system} Ø{d}: {type} is missing.',
    pipe_price: '{len} mm costs {price}, less than the {prevlen} mm pipe ({prevprice}).',
    range_missing: '{type} needs a range ("range_min" and "range_max") for {param}.',
    range_invalid: 'Range {min}–{max}{unit} is empty or outside {axis_min}–{axis_max}{unit}.',
    range_gap: '{system} Ø{d}: {type} has no variant for {from}–{to}{unit}.',
    range_overlap: '{system} Ø{d}: {type} variants overlap between {from} and {to}{unit}.',
    diameter_price: 'Ø{d} costs {price}, less than Ø{prevd} ({prevprice}).'
  };
  function fillText(t, vars) {
    return t.replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] !== undefined ? vars[k] : m; });
  }

  var REQUIRED = ['sku', 'ean', 'system_id', 'part_type', 'name', 'diameter_mm', 'price_eur', 'max_temp_c', 'weight_kg'];
  /** A real, finite number above zero. A number written as text does not count: it would break sums and exports. */
  function positiveNumber(v) { return typeof v === 'number' && isFinite(v) && v > 0; }
  var LENGTH_REQUIRED = ['PIPE', 'START', 'CAP', 'TEE', 'INSPECT', 'CLEAN'];
  var LENGTH_RANGE = [50, 3000];

  // A length that E09 accepts: a whole number inside the range. W01 and W02 only compare such lengths.
  function validLength(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= LENGTH_RANGE[0] && v <= LENGTH_RANGE[1]; }
  var FIELDS = ['sku', 'ean', 'system_id', 'part_type', 'name', 'diameter_mm', 'length_mm', 'material', 'max_temp_c', 'weight_kg', 'price_eur', 'range_min', 'range_max'];
  function isBlank(v) { return v === null || v === undefined || (typeof v === 'string' && v.trim() === ''); }

  function eanOk(ean) {
    if (typeof ean !== 'string' || !/^\d{13}$/.test(ean)) return false;
    var sum = 0;
    for (var i = 0; i < 12; i++) sum += Number(ean[i]) * (i % 2 === 0 ? 1 : 3);
    return (10 - (sum % 10)) % 10 === Number(ean[12]);
  }

  /** Part types a system needs for every diameter it offers. */
  function requiredTypes(sys, all) {
    var t = ['START', 'PIPE'];
    // a liner has no base support of its own: the top clamp carries it, and the lower support bracket is added where one is needed
    if (sys.element !== 'liner') t.push('BASE');
    t.push('CAP');
    // a liner hangs inside an existing chimney that has its own roof passage, so it has no roof flashing; a top plate and clamp hold it instead
    if (sys.locations.indexOf('inside') >= 0 && sys.element !== 'liner') t.push('FLASH');
    if (sys.bracket_spacing_mm) t.push('BRACKET');
    if (sys.side_tee) t.push('TEE', 'CLEAN');
    if (sys.max_free_above_roof_mm) t.push('BRACE');
    // parts for the places where the flue crosses a floor, the roof or a wall
    if (sys.crossings) t.push('PLATE');
    if (sys.crossings && sys.locations.indexOf('inside') >= 0) t.push('JOIST', 'COLLAR');
    if (sys.max_offset_pairs > 0) t.push('ELBOW45');
    // a system and the modes that share its parts together decide which parts are needed
    var group = (all || [sys]).filter(function (s) { return s.id === sys.id || s.catalog_system === sys.id; });
    if (group.some(function (s) { return s.condensing_ok; })) t.push('DRAIN');
    if (sys.lower_support_above_mm) t.push('SUPPORT');
    // cleaning access (LBN 231-15 point 53) is asked of every flue, not only solid-fuel ones
    t.push('INSPECT');
    if (sys.top_clamp) t.push('CLAMP');
    return t;
  }

  /** Systems that own catalog rows. A mode of another system (catalog_system) shares its parts. */
  function ownSystems(systemsFile) {
    return systemsFile.systems.filter(function (s) { return !s.catalog_system; });
  }

  /** The range of a row, or null if it is missing or unusable. Only numbers count. */
  function rangeOf(it, axis) {
    var lo = it.range_min, hi = it.range_max;
    if (typeof lo !== 'number' || typeof hi !== 'number' || !isFinite(lo) || !isFinite(hi)) return null;
    if (!(lo < hi) || lo < axis.min || hi > axis.max) return null;
    return { lo: lo, hi: hi };
  }

  function validate(catalog, systemsFile) {
    // A missing field and null are the same thing (the SQL loader turns both into NULL)
    var items = catalog.items.map(function (it) {
      var c = Object.assign({}, it);
      FIELDS.forEach(function (f) { if (c[f] === undefined) c[f] = null; });
      return c;
    });
    // Dictionaries without a prototype: a system_id or part_type such as "constructor" or "__proto__" must not find a built-in property.
    var axes = Object.assign(Object.create(null), systemsFile.variant_axes || {});
    var systems = Object.create(null), modes = Object.create(null);
    systemsFile.systems.forEach(function (s) { if (s.catalog_system) modes[s.id] = s.catalog_system; else systems[s.id] = s; });
    var issues = [];
    var add = function (code, severity, item, key, vars) {
      issues.push({ severity: severity, code: code, sku: item ? item.sku || '(no SKU)' : '', system_id: item && item.system_id !== null && item.system_id !== undefined ? item.system_id : '',
        key: key, vars: vars || {}, message: fillText(FINDINGS[key], vars) });
    };

    // Maps keep the type of a key, like the SQL comparison: the number 123 and the text '123' are different SKUs
    var seenSku = new Map(), seenEan = new Map(), seenPart = new Map();
    items.forEach(function (it) {
      // E01 required fields
      REQUIRED.forEach(function (f) {
        if (isBlank(it[f])) add('E01', 'error', it, 'empty_field', { field: f });
      });
      if (LENGTH_REQUIRED.indexOf(it.part_type) >= 0 && isBlank(it.length_mm)) {
        add('E01', 'error', it, 'empty_length', { type: it.part_type });
      }
      // E02 duplicate SKU
      var dupSku = false;
      if (!isBlank(it.sku)) {
        if (seenSku.has(it.sku)) { dupSku = true; add('E02', 'error', it, 'dup_sku'); }
        seenSku.set(it.sku, true);
      }
      // E03 EAN
      if (!isBlank(it.ean) && !eanOk(it.ean)) add('E03', 'error', it, 'bad_ean', { ean: it.ean });
      // E10 duplicate EAN
      if (!isBlank(it.ean)) {
        // has(), not the truthiness of the stored SKU: the first row may have no SKU at all
        if (seenEan.has(it.ean)) {
          if (seenEan.get(it.ean) !== it.sku) add('E10', 'error', it, 'dup_ean', { ean: it.ean, other: seenEan.get(it.ean) });
        } else seenEan.set(it.ean, it.sku);
      }
      // E04 price
      if (!isBlank(it.price_eur) && !positiveNumber(it.price_eur)) add('E04', 'error', it, 'bad_price', { price: it.price_eur });
      if (!isBlank(it.weight_kg) && !positiveNumber(it.weight_kg)) add('E04', 'error', it, 'bad_weight', { weight: it.weight_kg });
      // E13 the same part twice (a repeated SKU is E02 instead): the engine takes the first row it finds, so the order of the rows would decide the price
      if (!isBlank(it.system_id) && !isBlank(it.part_type)) {
        // type-sensitive, like the SQL IS comparison: the number 150 and the text '150' are different values
        var partKey = JSON.stringify([it.system_id, it.part_type, it.diameter_mm, it.length_mm, it.range_min, it.range_max].map(function (v) { return v === undefined ? null : v; }));
        // every row is remembered, a row that repeats a SKU as well (that one is E02); a blank SKU repeats nothing
        if (seenPart.has(partKey)) { if (!dupSku) add('E13', 'error', it, 'same_part', { other: seenPart.get(partKey) }); }
        else seenPart.set(partKey, it.sku);
      }
      // E05 / E06 / E07 system checks
      var sys = systems[it.system_id];
      if (!isBlank(it.system_id) && !sys) {
        if (modes[it.system_id]) add('E05', 'error', it, 'system_is_mode', { system: it.system_id, owner: modes[it.system_id] });
        else add('E05', 'error', it, 'no_system', { system: it.system_id });
      } else if (sys) {
        if (!isBlank(it.diameter_mm) && sys.diameters_mm.indexOf(it.diameter_mm) < 0) {
          add('E06', 'error', it, 'bad_diameter', { d: it.diameter_mm, system: sys.name });
        }
        if (!isBlank(it.max_temp_c) && it.max_temp_c !== sys.max_flue_temp_c) {
          add('E07', 'error', it, 'bad_temp', { item: it.max_temp_c, rated: sys.max_flue_temp_c });
        }
      }
      // E09 length
      if (!isBlank(it.length_mm) && !validLength(it.length_mm)) {
        add('E09', 'error', it, 'bad_length', { len: it.length_mm, min: LENGTH_RANGE[0], max: LENGTH_RANGE[1] });
      }
      // E11 variant range
      var axis = axes[it.part_type];
      if (axis) {
        if (isBlank(it.range_min) || isBlank(it.range_max)) add('E11', 'error', it, 'range_missing', { type: it.part_type, param: axis.param });
        else if (!rangeOf(it, axis)) add('E11', 'error', it, 'range_invalid', { min: it.range_min, max: it.range_max, unit: axis.unit, axis_min: axis.min, axis_max: axis.max });
      }
      // W03 whitespace
      ['sku', 'name', 'material'].forEach(function (f) {
        if (typeof it[f] === 'string' && (it[f] !== it[f].trim() || /\s{2,}/.test(it[f]))) {
          add('W03', 'warning', it, 'spaces', { field: f });
        }
      });
    });

    // E08 coverage per system and diameter
    ownSystems(systemsFile).forEach(function (sys) {
      var need = requiredTypes(sys, systemsFile.systems);
      sys.diameters_mm.forEach(function (d) {
        var have = items.filter(function (i) { return i.system_id === sys.id && i.diameter_mm === d; });
        need.forEach(function (type) {
          if (type === 'PIPE') {
            sys.pipe_lengths_mm.forEach(function (len) {
              if (!have.some(function (i) { return i.part_type === 'PIPE' && i.length_mm === len; })) {
                add('E08', 'error', { sku: '', system_id: sys.id }, 'gap_pipe', { system: sys.name, d: d, len: len });
              }
            });
          } else if (!have.some(function (i) { return i.part_type === type; })) {
            add('E08', 'error', { sku: '', system_id: sys.id }, 'gap_part', { system: sys.name, d: d, type: type });
          }
        });
      });
    });

    // E12 the variants of one part must tile its axis: no gap, no overlap
    ownSystems(systemsFile).forEach(function (sys) {
      var need = requiredTypes(sys, systemsFile.systems);
      sys.diameters_mm.forEach(function (d) {
        Object.keys(axes).forEach(function (type) {
          if (need.indexOf(type) < 0) return;
          var axis = axes[type];
          var rows = items.filter(function (i) { return i.system_id === sys.id && i.diameter_mm === d && i.part_type === type && rangeOf(i, axis); })
            .map(function (i, n) { var r = rangeOf(i, axis); return { lo: r.lo, hi: r.hi, n: n }; })
            .sort(function (a, b) { return a.lo - b.lo || a.hi - b.hi || a.n - b.n; });
          var report = function (key, from, to) {
            add('E12', 'error', { sku: '', system_id: sys.id }, key, { system: sys.name, d: d, type: type, from: from, to: to, unit: axis.unit });
          };
          // `cover` is how far all the rows so far reach: a range inside an earlier one must not hide what that one still covers
          var cover = null;
          rows.forEach(function (r, k) {
            if (k === 0) { if (r.lo > axis.min) report('range_gap', axis.min, r.lo); }
            else if (r.lo > cover) report('range_gap', cover, r.lo);
            else if (r.lo < cover) report('range_overlap', r.lo, Math.min(r.hi, cover));
            cover = k === 0 ? r.hi : Math.max(cover, r.hi);
          });
          if (rows.length && cover < axis.max) report('range_gap', cover, axis.max);
        });
      });
    });

    // W01 pipe price vs length, W02 price vs diameter
    ownSystems(systemsFile).forEach(function (sys) {
      sys.diameters_mm.forEach(function (d) {
        var pipes = items.filter(function (i) {
          return i.system_id === sys.id && i.diameter_mm === d && i.part_type === 'PIPE' && positiveNumber(i.price_eur) && validLength(i.length_mm);
        }).sort(function (a, b) { return a.length_mm - b.length_mm; });
        for (var k = 1; k < pipes.length; k++) {
          if (pipes[k].price_eur < pipes[k - 1].price_eur) {
            add('W01', 'warning', pipes[k], 'pipe_price', { len: pipes[k].length_mm, price: pipes[k].price_eur, prevlen: pipes[k - 1].length_mm, prevprice: pipes[k - 1].price_eur });
          }
        }
      });
      var groups = Object.create(null);
      items.filter(function (i) {
        return i.system_id === sys.id && positiveNumber(i.price_eur) && typeof i.diameter_mm === 'number' && isFinite(i.diameter_mm) &&
          (i.length_mm === undefined || i.length_mm === null || validLength(i.length_mm)) &&
          (i.range_min === undefined || i.range_min === null || typeof i.range_min === 'number');
      }).forEach(function (i) {
        var key = i.part_type + '|' + (i.length_mm === undefined || i.length_mm === null ? '' : i.length_mm) + '|' + (i.range_min === undefined || i.range_min === null ? '' : i.range_min);
        (groups[key] || (groups[key] = [])).push(i);
      });
      Object.keys(groups).forEach(function (key) {
        var g = groups[key].sort(function (a, b) { return a.diameter_mm - b.diameter_mm; });
        for (var k = 1; k < g.length; k++) {
          if (g[k].diameter_mm > g[k - 1].diameter_mm && g[k].price_eur < g[k - 1].price_eur) {
            add('W02', 'warning', g[k], 'diameter_price', { d: g[k].diameter_mm, price: g[k].price_eur, prevd: g[k - 1].diameter_mm, prevprice: g[k - 1].price_eur });
          }
        }
      });
    });

    var errors = issues.filter(function (i) { return i.severity === 'error'; }).length;
    return {
      issues: issues,
      stats: { items: items.length, systems: systemsFile.systems.length, errors: errors, warnings: issues.length - errors }
    };
  }

  return { validate: validate, eanOk: eanOk, requiredTypes: requiredTypes, CHECKS: CHECKS, FINDINGS: FINDINGS, fillText: fillText };
});
