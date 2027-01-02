'use strict';
/*
 * Generates data/catalog.json from data/systems.json.
 * Fully deterministic: same input, same output. No randomness, no real brand data.
 * EANs use the GS1 "restricted circulation" prefix 200, so they can never collide with real products.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const systemsFile = JSON.parse(fs.readFileSync(path.join(root, 'data', 'systems.json'), 'utf8'));

// Base prices in EUR for Ø100 mm, multiplier 1.0
const BASE_PRICE = { START: 18, PIPE: 42, ELBOW45: 38, BASE: 26, BRACKET: 14, BRACE: 48, TEE: 58, CLAMP: 31, PLATE: 11, JOIST: 9, COLLAR: 8, FLASH: 34, CAP: 29, DRAIN: 31, SUPPORT: 22, INSPECT: 36, CLEAN: 44 };
const WEIGHT_K = { START: 0.25, ELBOW45: 0.35, BASE: 0.5, BRACKET: 0.3, BRACE: 1.2, TEE: 1.1, CLAMP: 0.8, PLATE: 0.7, JOIST: 0.5, COLLAR: 0.2, FLASH: 0.6, CAP: 0.25, DRAIN: 0.3, SUPPORT: 0.4, INSPECT: 0.6, CLEAN: 0.9 };
const START_HEIGHT_MM = 150;
const CAP_HEIGHT_MM = 120;
// a base element that takes the connection in its side holds an inlet as wide as the flue and a door: as tall as the tees
const takesConnection = (sys) => !!sys.start_has_hatch && !sys.side_tee;
// construction heights of the tees and of the cleaning section: invented for this demo, a real catalog states them per product
const INSPECT_HEIGHT_MM = 300;
const TEE_HEIGHT_MM = 350;
const CLEAN_HEIGHT_MM = 300; // hangs below the tee, so it is not part of the flue height
const DRAIN_HEIGHT_MM = 150; // the condensate collector stands in line with the flue, so it counts in the height

const GENERIC_LABELS = {
  START: 'Appliance adapter',
  ELBOW45: '45° elbow',
  BASE: 'Base support',
  BRACKET: 'Wall bracket',
  FLASH: 'Roof flashing',
  BRACE: 'Rigid roof brace kit',
  TEE: '90° tee with adapter',
  CLAMP: 'Top clamp and plate set',
  PLATE: 'Square wall and ceiling plate',
  JOIST: 'Rafter and joist support',
  COLLAR: 'Rain collar',
  CAP: 'Rain cap',
  DRAIN: 'Condensate collector with side outlet and plug',
  SUPPORT: 'Lower support bracket',
  INSPECT: 'Inspection tee with cap',
  CLEAN: 'Cleaning section with door, drain and plug'
};

function ean13(body12) {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(body12[i]) * (i % 2 === 0 ? 1 : 3);
  return body12 + String((10 - (sum % 10)) % 10);
}

function round1(x) { return Math.round(x * 10) / 10; }
function round2(x) { return Math.round(x * 100) / 100; }

// One definition of 'which parts does a system need', shared with the validator.
const { requiredTypes } = require('../src/validate');

function priceOf(sys, type, d, len, step) {
  let p = BASE_PRICE[type] * sys.price_multiplier * Math.pow(d / 100, 1.25);
  if (type === 'PIPE') p *= Math.pow(len / 1000, 0.85);
  if (step) p *= step[2];
  return Math.max(0.5, round1(p));
}

function weightOf(sys, type, d, len, step) {
  const k = type === 'PIPE' ? len / 1000 : WEIGHT_K[type];
  return Math.max(0.05, round2(sys.weight_factor * (d / 100) * k * (step ? step[2] : 1)));
}

const AXES = systemsFile.variant_axes || {};
const VARIANT_TEXT = {
  FLASH: (lo, hi) => `roof ${lo}–${hi}°`,
  BRACKET: (lo, hi) => `gap ${lo}–${hi} mm`
};
const VARIANT_SKU = { FLASH: 'P', BRACKET: 'R' };

function nameOf(sys, type, d, len, step) {
  if (type === 'PIPE') return `${sys.pipe_label} Ø${d} × ${len} mm`;
  const label = (sys.labels && sys.labels[type]) || GENERIC_LABELS[type];
  return step ? `${label} Ø${d}, ${VARIANT_TEXT[type](step[0], step[1])}` : `${label} Ø${d}`;
}

const items = [];
let seq = 1;
for (const sys of systems()) {
  for (const d of sys.diameters_mm) {
    for (const type of requiredTypes(sys)) {
      const lengths = type === 'PIPE' ? sys.pipe_lengths_mm
        : type === 'START' ? [takesConnection(sys) ? TEE_HEIGHT_MM : START_HEIGHT_MM]
        : type === 'CAP' ? [CAP_HEIGHT_MM]
        : type === 'INSPECT' ? [INSPECT_HEIGHT_MM]
        : type === 'TEE' ? [TEE_HEIGHT_MM]
        : type === 'CLEAN' ? [CLEAN_HEIGHT_MM]
        : type === 'DRAIN' ? [DRAIN_HEIGHT_MM]
        : [null];
      // a part with variants gets one row per step of its axis; the others get one row
      const steps = AXES[type] ? AXES[type].steps : [null];
      for (const len of lengths) for (const step of steps) {
        const sku = type === 'PIPE'
          ? `${sys.sku_prefix}-PIPE-${d}-${len}`
          : step ? `${sys.sku_prefix}-${type}-${d}-${VARIANT_SKU[type]}${step[0]}`
          : `${sys.sku_prefix}-${type}-${d}`;
        const row = {
          sku,
          ean: ean13('200' + String(seq++).padStart(9, '0')),
          system_id: sys.id,
          part_type: type,
          name: nameOf(sys, type, d, len, step),
          diameter_mm: d,
          length_mm: len,
          material: sys.material.split(',')[0],
          max_temp_c: sys.max_flue_temp_c,
          weight_kg: weightOf(sys, type, d, len, step),
          price_eur: priceOf(sys, type, d, len, step)
        };
        if (step) { row.range_min = step[0]; row.range_max = step[1]; }
        items.push(row);
      }
    }
  }
}

// A mode of another system (catalog_system) shares that system's parts and gets no rows of its own.
function systems() { return systemsFile.systems.filter((s) => !s.catalog_system); }

const out = {
  _comment: 'Synthetic catalog generated by scripts/generate-catalog.js. Do not edit by hand.',
  currency: systemsFile.currency,
  items
};
fs.writeFileSync(path.join(root, 'data', 'catalog.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`catalog.json: ${items.length} items, ${systems().length} systems with parts`);
