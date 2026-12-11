#!/usr/bin/env node
'use strict';
/*
 * Usage: node src/validate-cli.js [catalog.json] [--json]
 * Exit code 1 when errors are found, so it can run in CI.
 */
const fs = require('fs');
const path = require('path');
const { validate, CHECKS } = require('./validate');

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const file = args.find((a) => !a.startsWith('--')) || path.join(__dirname, '..', 'data', 'catalog.json');

const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
const systems = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'systems.json'), 'utf8'));
const result = validate(catalog, systems);

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Catalog: ${path.relative(process.cwd(), file) || file}`);
  console.log(`${result.stats.items} items, ${result.stats.systems} systems: ${result.stats.errors} errors, ${result.stats.warnings} warnings\n`);
  result.issues.forEach((i) => {
    const where = i.sku || i.system_id || '-';
    console.log(`${i.severity === 'error' ? 'ERROR  ' : 'warning'} ${i.code}  ${where.padEnd(18)} ${i.message}`);
  });
  if (result.issues.length) {
    console.log('\nChecks:');
    [...new Set(result.issues.map((i) => i.code))].sort().forEach((c) => console.log(`  ${c}  ${CHECKS[c]}`));
  }
}
process.exit(result.stats.errors > 0 ? 1 : 0);
