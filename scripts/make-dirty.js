'use strict';
/*
 * Builds data/catalog.dirty.json: a copy of the clean catalog with 15 known defects,
 * one per validator check. Used for the tests and for the "Catalog check" demo in the UI.
 * Defects that would change coverage are added as extra rows, so each defect trips exactly one check.
 */
const fs = require('fs');
const path = require('path');
const { eanOk } = require('../src/validate');

const root = path.join(__dirname, '..');
const clean = JSON.parse(fs.readFileSync(path.join(root, 'data', 'catalog.json'), 'utf8'));
const items = clean.items.map((i) => Object.assign({}, i));
const get = (sku) => {
  const it = items.find((i) => i.sku === sku);
  if (!it) throw new Error('Unknown SKU in make-dirty: ' + sku);
  return it;
};

// E02 duplicate SKU: the same row pasted twice
items.push(Object.assign({}, get('TT-CAP-150')));

// E03 wrong EAN check digit
get('TT-BASE-150').ean = get('TT-BASE-150').ean.slice(0, 12) + ((Number(get('TT-BASE-150').ean[12]) + 3) % 10);

// E04 price zero
get('TT-BRACKET-150-R50').price_eur = 0;

// E05 unknown system: extra row
items.push(Object.assign({}, get('TT-CAP-130'), { sku: 'TT-CAP-130-X', ean: '2000000009994', system_id: 'twin-306' }));

// E06 diameter not offered: extra row (PP system has no Ø90)
items.push(Object.assign({}, get('PP-BASE-80'), { sku: 'PP-BASE-90', ean: '2000000009970', diameter_mm: 90, name: 'Base support Ø90' }));

// E07 temperature mismatch
get('TT-PIPE-150-1000').max_temp_c = 400;

// E08 coverage gap: remove the cap of ceramic Ø160
items.splice(items.findIndex((i) => i.sku === 'CR-CAP-160'), 1);

// E09 implausible length: extra row, one zero too many
items.push(Object.assign({}, get('TT-PIPE-200-1000'), { sku: 'TT-PIPE-200-10000', ean: '2000000009987', length_mm: 10000, name: 'Insulated pipe Ø200 × 10000 mm' }));

// E01 missing EAN
get('LN-FLASH-100-P20').ean = '';

// E10 same EAN on two SKUs (copy a valid one)
get('LN-FLASH-155-P20').ean = get('LN-FLASH-125-P20').ean;

// W01 short pipe costs more than the long one
get('TT-PIPE-250-500').price_eur = 150; // largest diameter, so no knock-on diameter warning

// W02 bigger diameter cheaper than the smaller one
get('LN-BASE-125').price_eur = 5.0;

// W03 whitespace in a name
get('PP-CAP-100').name = ' Rain cap  Ø100 ';

// E11 unusable range: extra row whose range runs backwards
items.push(Object.assign({}, get('TB-FLASH-150-P20'), { sku: 'TB-FLASH-150-P20-X', ean: '2000000009963', range_min: 30, range_max: 20, name: 'Roof flashing Ø150, roof 30–20°' }));

// E12 range gap: remove the flashing for 5-20 degrees of twin-316 Ø130, so no variant is left for those roofs
items.splice(items.findIndex((i) => i.sku === 'TT-FLASH-130-P5'), 1);

// E13 the same part under another SKU: a copy of a cap with its own SKU and EAN
items.push(Object.assign({}, get('TT-CAP-150'), { sku: 'TT-CAP-150-B', ean: '2000000009956' }));

// Fix the EANs I typed by hand so they are valid (otherwise they would add E03 findings)
['TT-CAP-130-X', 'PP-BASE-90', 'TT-PIPE-200-10000', 'TB-FLASH-150-P20-X', 'TT-CAP-150-B'].forEach((sku) => {
  const it = get(sku);
  const body = it.ean.slice(0, 12);
  for (let d = 0; d < 10; d++) if (eanOk(body + d)) { it.ean = body + d; break; }
});

fs.writeFileSync(
  path.join(root, 'data', 'catalog.dirty.json'),
  JSON.stringify({ _comment: 'Clean catalog plus 16 injected defects. See scripts/make-dirty.js.', currency: clean.currency, items }, null, 1) + '\n'
);
console.log(`catalog.dirty.json: ${items.length} items (16 defects injected)`);
