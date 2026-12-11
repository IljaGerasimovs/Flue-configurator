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
    E04: 'Price missing, zero or negative',
    E05: 'Item points to a system that does not exist, or to a mode that owns no parts',
    E06: 'Diameter is not offered by the item\'s system',
    E07: 'Item temperature rating differs from the system rating',
    E08: 'Coverage gap: a part the system needs is missing for a diameter',
    E09: 'Length outside the plausible range',
    E10: 'Same EAN on different SKUs',
    W01: 'A longer pipe costs less than a shorter one',
    W02: 'A larger diameter costs less than a smaller one',
    W03: 'Stray whitespace in a text field'
  };

  var REQUIRED = ['sku', 'ean', 'system_id', 'part_type', 'name', 'diameter_mm', 'price_eur', 'max_temp_c', 'weight_kg'];
  var LENGTH_REQUIRED = ['PIPE', 'START', 'CAP'];
  var LENGTH_RANGE = [50, 3000];

  function isBlank(v) { return v === null || v === undefined || (typeof v === 'string' && v.trim() === ''); }

  function eanOk(ean) {
    if (typeof ean !== 'string' || !/^\d{13}$/.test(ean)) return false;
    var sum = 0;
    for (var i = 0; i < 12; i++) sum += Number(ean[i]) * (i % 2 === 0 ? 1 : 3);
    return (10 - (sum % 10)) % 10 === Number(ean[12]);
  }

  /** Part types a system needs for every diameter it offers. */
  function requiredTypes(sys, all) {
    var t = ['START', 'PIPE', 'BASE', 'CAP'];
    if (sys.locations.indexOf('inside') >= 0) t.push('FLASH');
    if (sys.bracket_spacing_mm) t.push('BRACKET');
    if (sys.max_offset_pairs > 0) t.push('ELBOW45');
    // a system and the modes that share its parts together decide which parts are needed
    var group = (all || [sys]).filter(function (s) { return s.id === sys.id || s.catalog_system === sys.id; });
    if (group.some(function (s) { return s.condensing_ok; })) t.push('DRAIN');
    if (sys.lower_support_above_mm) t.push('SUPPORT');
    if (sys.fuels.indexOf('solid') >= 0) t.push('INSPECT');
    return t;
  }

  /** Systems that own catalog rows. A mode of another system (catalog_system) shares its parts. */
  function ownSystems(systemsFile) {
    return systemsFile.systems.filter(function (s) { return !s.catalog_system; });
  }

  function validate(catalog, systemsFile) {
    var items = catalog.items;
    var systems = {}, modes = {};
    systemsFile.systems.forEach(function (s) { if (s.catalog_system) modes[s.id] = s.catalog_system; else systems[s.id] = s; });
    var issues = [];
    var add = function (code, severity, item, message) {
      issues.push({ severity: severity, code: code, sku: item ? item.sku || '(no SKU)' : '', system_id: item ? item.system_id || '' : '', message: message });
    };

    var seenSku = {}, seenEan = {};
    items.forEach(function (it) {
      // E01 required fields
      REQUIRED.forEach(function (f) {
        if (isBlank(it[f])) add('E01', 'error', it, 'Field "' + f + '" is empty.');
      });
      if (LENGTH_REQUIRED.indexOf(it.part_type) >= 0 && isBlank(it.length_mm)) {
        add('E01', 'error', it, 'Field "length_mm" is empty for a ' + it.part_type + '.');
      }
      // E02 duplicate SKU
      if (!isBlank(it.sku)) {
        if (seenSku[it.sku]) add('E02', 'error', it, 'SKU appears more than once.');
        seenSku[it.sku] = true;
      }
      // E03 EAN
      if (!isBlank(it.ean) && !eanOk(it.ean)) add('E03', 'error', it, 'EAN "' + it.ean + '" fails the EAN-13 check.');
      // E10 duplicate EAN
      if (!isBlank(it.ean)) {
        if (seenEan[it.ean] && seenEan[it.ean] !== it.sku) {
          add('E10', 'error', it, 'EAN ' + it.ean + ' is already used by ' + seenEan[it.ean] + '.');
        }
        if (!seenEan[it.ean]) seenEan[it.ean] = it.sku;
      }
      // E04 price
      if (!isBlank(it.price_eur) && !(Number(it.price_eur) > 0)) add('E04', 'error', it, 'Price is ' + it.price_eur + '.');
      // E05 / E06 / E07 system checks
      var sys = systems[it.system_id];
      if (!isBlank(it.system_id) && !sys) {
        add('E05', 'error', it, modes[it.system_id]
          ? 'System "' + it.system_id + '" is a mode that shares the parts of "' + modes[it.system_id] + '". Use "' + modes[it.system_id] + '".'
          : 'System "' + it.system_id + '" does not exist.');
      } else if (sys) {
        if (!isBlank(it.diameter_mm) && sys.diameters_mm.indexOf(it.diameter_mm) < 0) {
          add('E06', 'error', it, 'Ø' + it.diameter_mm + ' mm is not offered by ' + sys.name + '.');
        }
        if (!isBlank(it.max_temp_c) && it.max_temp_c !== sys.max_flue_temp_c) {
          add('E07', 'error', it, 'Item says ' + it.max_temp_c + ' °C, the system is rated ' + sys.max_flue_temp_c + ' °C.');
        }
      }
      // E09 length
      if (!isBlank(it.length_mm) && (it.length_mm < LENGTH_RANGE[0] || it.length_mm > LENGTH_RANGE[1])) {
        add('E09', 'error', it, 'Length ' + it.length_mm + ' mm is outside ' + LENGTH_RANGE[0] + '–' + LENGTH_RANGE[1] + ' mm.');
      }
      // W03 whitespace
      ['sku', 'name', 'material'].forEach(function (f) {
        if (typeof it[f] === 'string' && (it[f] !== it[f].trim() || /\s{2,}/.test(it[f]))) {
          add('W03', 'warning', it, 'Field "' + f + '" has leading, trailing or double spaces.');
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
                add('E08', 'error', { sku: '', system_id: sys.id }, sys.name + ' Ø' + d + ': pipe ' + len + ' mm is missing.');
              }
            });
          } else if (!have.some(function (i) { return i.part_type === type; })) {
            add('E08', 'error', { sku: '', system_id: sys.id }, sys.name + ' Ø' + d + ': ' + type + ' is missing.');
          }
        });
      });
    });

    // W01 pipe price vs length, W02 price vs diameter
    ownSystems(systemsFile).forEach(function (sys) {
      sys.diameters_mm.forEach(function (d) {
        var pipes = items.filter(function (i) {
          return i.system_id === sys.id && i.diameter_mm === d && i.part_type === 'PIPE' && Number(i.price_eur) > 0 && i.length_mm <= LENGTH_RANGE[1];
        }).sort(function (a, b) { return a.length_mm - b.length_mm; });
        for (var k = 1; k < pipes.length; k++) {
          if (pipes[k].price_eur < pipes[k - 1].price_eur) {
            add('W01', 'warning', pipes[k], pipes[k].length_mm + ' mm costs ' + pipes[k].price_eur + ', less than the ' + pipes[k - 1].length_mm + ' mm pipe (' + pipes[k - 1].price_eur + ').');
          }
        }
      });
      var groups = {};
      items.filter(function (i) { return i.system_id === sys.id && Number(i.price_eur) > 0 && !(i.length_mm > LENGTH_RANGE[1]); }).forEach(function (i) {
        var key = i.part_type + '|' + (i.length_mm || '');
        (groups[key] || (groups[key] = [])).push(i);
      });
      Object.keys(groups).forEach(function (key) {
        var g = groups[key].sort(function (a, b) { return a.diameter_mm - b.diameter_mm; });
        for (var k = 1; k < g.length; k++) {
          if (g[k].diameter_mm > g[k - 1].diameter_mm && g[k].price_eur < g[k - 1].price_eur) {
            add('W02', 'warning', g[k], 'Ø' + g[k].diameter_mm + ' costs ' + g[k].price_eur + ', less than Ø' + g[k - 1].diameter_mm + ' (' + g[k - 1].price_eur + ').');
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

  return { validate: validate, eanOk: eanOk, requiredTypes: requiredTypes, CHECKS: CHECKS };
});
