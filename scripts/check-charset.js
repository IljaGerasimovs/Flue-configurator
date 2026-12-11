'use strict';
/*
 * Fails on characters that look harmless but break search, diffs and comparisons:
 *   - invisible and formatting characters (zero-width, bidi controls, soft hyphen, variation selectors, BOM)
 *   - words that mix Latin letters with Cyrillic or Greek lookalikes
 *   - non-ASCII characters in JSON keys, and keys or identifier values with leading or trailing spaces
 *   - CJK characters, which usually come from OCR of a scanned document
 * Text pasted from other tools is the usual source. Run: node scripts/check-charset.js
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist']);
const EXT = new Set(['.js', '.json', '.md', '.html', '.css', '.yml', '.yaml', '.txt']);

// Code point ranges, written as numbers so this file contains none of the characters itself.
const INVISIBLE_RANGES = [[0xAD, 0xAD], [0x34F, 0x34F], [0x61C, 0x61C], [0x115F, 0x1160], [0x17B4, 0x17B5], [0x180B, 0x180E],
  [0x200B, 0x200F], [0x202A, 0x202E], [0x2060, 0x2064], [0x2066, 0x206F], [0x3164, 0x3164], [0xFE00, 0xFE0F], [0xFEFF, 0xFEFF], [0xFFA0, 0xFFA0]];
const INVISIBLE = { exec(line) { for (const ch of line) { const c = ch.codePointAt(0); if (INVISIBLE_RANGES.some(([a, b]) => c >= a && c <= b)) return [ch]; } return null; } };
// Identifier fields must never carry stray spaces. The deliberately defective catalog is exempt, because that is its job.
const ID_FIELDS = new Set(['id', 'sku', 'ean', 'system_id', 'catalog_system', 'part_type', 'sku_prefix']);
const CJK = new RegExp('[' + String.fromCodePoint(0x3040) + '-' + String.fromCodePoint(0x30FF) + String.fromCodePoint(0x3400) + '-' + String.fromCodePoint(0x9FFF) + String.fromCodePoint(0xF900) + '-' + String.fromCodePoint(0xFAFF) + ']', 'u');
const SCRIPTS = '\u0370-\u03FF\u0400-\u04FF';
const MIXED = new RegExp(`[A-Za-z][${SCRIPTS}]|[${SCRIPTS}][A-Za-z]`, 'u');

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), out); }
    else if (EXT.has(path.extname(e.name))) out.push(path.join(dir, e.name));
  }
  return out;
}

function jsonKeys(value, found, where, checkIds) {
  if (Array.isArray(value)) value.forEach((v) => jsonKeys(v, found, where, checkIds));
  else if (value && typeof value === 'object') {
    for (const k of Object.keys(value)) {
      if (/[^\x00-\x7F]/.test(k)) found.push(`${where}: non-ASCII JSON key "${k}"`);
      if (k !== k.trim()) found.push(`${where}: JSON key "${k}" has leading or trailing spaces`);
      if (checkIds && ID_FIELDS.has(k) && typeof value[k] === 'string' && value[k] !== value[k].trim()) found.push(`${where}: value of "${k}" has leading or trailing spaces: "${value[k]}"`);
      jsonKeys(value[k], found, where, checkIds);
    }
  }
}

const problems = [];
for (const file of walk(root, [])) {
  const rel = path.relative(root, file);
  const text = fs.readFileSync(file, 'utf8');
  text.split('\n').forEach((line, i) => {
    const inv = INVISIBLE.exec(line);
    if (inv) problems.push(`${rel}:${i + 1}: invisible character U+${inv[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
    if (CJK.test(line)) problems.push(`${rel}:${i + 1}: CJK character (often OCR noise)`);
    const mix = line.match(MIXED);
    if (mix) problems.push(`${rel}:${i + 1}: Latin letters mixed with Cyrillic or Greek lookalikes near "${line.slice(Math.max(0, mix.index - 8), mix.index + 10).trim()}"`);
  });
  if (path.extname(file) === '.json') {
    try { jsonKeys(JSON.parse(text), problems, rel, !/catalog\.dirty\.json$/.test(rel)); } catch (e) { problems.push(`${rel}: not valid JSON (${e.message})`); }
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s) found.`);
  process.exit(1);
}
console.log('check-charset: no invisible characters, mixed-script words or non-ASCII JSON keys.');
