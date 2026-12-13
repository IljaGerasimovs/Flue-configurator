'use strict';
/*
 * Applies a translation overlay (data/i18n/<lang>.json) to the base data.
 * The base data is English. An overlay only holds what differs, keyed by id,
 * so a decision never depends on the language: only texts change.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlueLocalize = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  var clone = function (x) { return JSON.parse(JSON.stringify(x)); };
  var isObj = function (x) { return x && typeof x === 'object' && !Array.isArray(x); };

  /** Merge fields of an overlay object into an item. Arrays and scalars replace, objects merge. */
  function mergeFields(item, extra) {
    Object.keys(extra || {}).forEach(function (k) {
      if (isObj(extra[k]) && isObj(item[k])) mergeFields(item[k], extra[k]);
      else item[k] = clone(extra[k]);
    });
    return item;
  }

  /** Merge an id-keyed overlay into a list of items with an "id" field. */
  function mergeList(list, byId) {
    (list || []).forEach(function (it) { if (byId && byId[it.id]) mergeFields(it, byId[it.id]); });
  }

  /**
   * localize(data, overlay) returns { rules, systems, ui, checks, findings } for one language.
   * data = { rules, systems }. The inputs are not changed.
   */
  function localize(data, overlay) {
    var o = overlay || {};
    var rules = clone(data.rules), systems = clone(data.systems);
    ['appliances', 'tasks', 'locations', 'connections', 'priorities', 'rules', 'notices'].forEach(function (k) { mergeList(rules[k], o[k]); });
    ['messages', 'fuel_labels', 'part_types', 'element_labels'].forEach(function (k) { rules[k] = mergeFields(rules[k] || {}, o[k]); });
    mergeList(systems.systems, o.systems);
    return { rules: rules, systems: systems, ui: o.ui || {}, checks: o.checks || {}, findings: o.findings || {} };
  }

  /** Replaces {name} placeholders. A missing value keeps the placeholder visible. */
  function fill(t, vars) {
    return String(t).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] !== undefined ? vars[k] : m; });
  }

  /** All leaf paths of a JSON value, for comparing two overlays. Array items are indexed. */
  function leaves(x, prefix, out) {
    out = out || {}; prefix = prefix || '';
    if (Array.isArray(x)) x.forEach(function (v, i) { leaves(v, prefix + '[' + i + ']', out); });
    else if (isObj(x)) Object.keys(x).forEach(function (k) { if (k.charAt(0) !== '_') leaves(x[k], prefix ? prefix + '.' + k : k, out); });
    else out[prefix] = x;
    return out;
  }

  /** The {placeholders} used in a text. */
  function placeholders(t) {
    var found = {};
    String(t).replace(/\{(\w+)\}/g, function (m, k) { found[k] = true; return m; });
    return Object.keys(found).sort();
  }

  return { localize: localize, fill: fill, leaves: leaves, placeholders: placeholders, mergeFields: mergeFields };
});
