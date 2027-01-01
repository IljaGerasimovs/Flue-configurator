'use strict';
// An open fireplace has no collar, so no text shown for it may speak of one. The texts that do have a second form for it,
// marked _hood; these tests hold the two together in both languages.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../src/engine.js');
const { localize, placeholders } = require('../src/localize.js');
const rules = require('../data/rules.json');
const systems = require('../data/systems.json');
const catalog = require('../data/catalog.json');

const overlays = { en: require('../data/i18n/en.json'), ru: require('../data/i18n/ru.json') };
const COLLAR = {
  en: /appliance outlet|outlet of the appliance|appliance's outlet|outlet Ø|with an outlet of|top outlet|outlet size|outlet diameter|than the outlet|suits the outlet|collar on|round collar/i,
  ru: /(патрубок|патрубка|патрубке|патрубком)\s+(прибора|Ø)|выход[а-яё]*\s+прибора|при патрубке|к патрубку|шире патрубка|верхн[а-яё]+ выход|патрубок сверху/i
};
const strings = (x, out = []) => {
  if (typeof x === 'string') out.push(x);
  else if (x && typeof x === 'object') Object.values(x).forEach((v) => strings(v, out));
  return out;
};
const engineFor = (lang) => {
  const local = localize({ rules, systems }, overlays[lang]);
  return createEngine({ systems: local.systems, rules: local.rules, catalog });
};

// only reached from a back outlet, which an open fireplace does not have
const BACK_ONLY = {
  ui: ['dim_reach_axis', 'view3d_dim_outlet_to_axis', 'view3d_run_short', 'view3d_note_connecting'],
  messages: ['tee_note', 'tee_built_in_note', 'clean_space_note', 'min_height_solid_lv']
};

for (const lang of ['en', 'ru']) {
  test(`open fireplace, ${lang}: nothing the calculation says speaks of an appliance collar`, () => {
    const engine = engineFor(lang), found = new Map(), roofs = [null, { kind: 'flat', surface_height_mm: 2500 }, { kind: 'pitched', surface_height_mm: 3500, ridge_height_mm: 5000, ridge_distance_mm: 2000 }];
    let asked = 0;
    for (const task of rules.tasks.map((t) => t.id)) for (const location of ['inside', 'outside']) for (const height_mm of [2000, 4000, 6000, 12000]) for (const roof of roofs)
      for (const patch of [{}, { outlet_mm: 250 }, { flue_mm: 230 }, { flue_mm: 900 }, { offset_pairs: 1 }, { rise_mm: 1900 }, { rise_mm: 5 }, { run_mm: 100, floors: 2, wall_gap_mm: 100 }]) {
        const r = engine.recommend({ appliance: 'open_fireplace', outlet_mm: 200, task, location, height_mm, roof, connection: 'back', offset_pairs: 0, priority: 'budget', shaft_mm: 300, ...patch });
        asked++;
        const { appliance, input, ...said } = r;
        strings(said).filter((s) => COLLAR[lang].test(s)).forEach((s) => found.set(s, patch));
      }
    assert.ok(asked > 300);
    assert.deepEqual([...found.keys()], []);
  });

  test(`open fireplace, ${lang}: every text that speaks of a collar has a form of its own`, () => {
    const o = overlays[lang], messages = lang === 'en' ? rules.messages : o.messages;
    for (const [name, texts] of [['ui', o.ui], ['messages', messages]]) {
      for (const [key, text] of Object.entries(texts)) {
        if (typeof text !== 'string' || key.endsWith('_hood') || BACK_ONLY[name].includes(key) || !COLLAR[lang].test(text)) continue;
        assert.ok(texts[key + '_hood'], `${name}.${key}: ${text}`);
      }
      for (const [key, text] of Object.entries(texts)) {
        if (!key.endsWith('_hood') || typeof text !== 'string' || key === 'q_outlet_hood' && name === 'ui') continue;
        assert.doesNotMatch(text, COLLAR[lang], `${name}.${key}`);
        const base = texts[key.slice(0, -5)];
        if (typeof base === 'string') assert.ok(placeholders(text).every((p) => placeholders(base).includes(p)), `${name}.${key} asks for a value its usual form is not given`);
      }
    }
  });
}

test('open fireplace: the Latvian points, the three zeros of the height, and no change for a stove', () => {
  for (const lang of ['en', 'ru']) {
    const ui = overlays[lang].ui;
    for (const figure of [/300 (cm²|см²)/, /250 (cm²|см²)/, /175 (cm²|см²)/, lang === 'en' ? /no other appliance/ : /не подключают другие приборы/]) assert.match(ui.q_outlet_hood_lv, figure);
    const low = (appliance, outlet_mm) => engineFor(lang).recommend({ appliance, outlet_mm, task: 'new_build', location: 'inside', height_mm: 3000, offset_pairs: 0, priority: 'budget' })
      .input_issues.map((i) => i.message).join(' ');
    const fireplace = low('open_fireplace', 200), stove = low('wood_stove', 150);
    for (const part of [/LBN 231-15/, /Approved Document J/, /2\.9/]) assert.match(fireplace, part);
    assert.doesNotMatch(stove, /Approved Document J/);
    assert.match(stove, lang === 'en' ? /from the appliance outlet, so it is the more careful/ : /от выхода прибора, то есть осторожнее/);
    assert.equal(overlays[lang].ui.q_connection_hood, lang === 'en' ? 'Connecting the flue' : 'Подключение дымохода');
  }
});

test('open fireplace: the LBN exception is told and said not to be applied', () => {
  for (const [lang, said] of [['en', /does not apply this exception.*Ø200 mm/], ['ru', /исключение не применяет.*Ø200 мм/]]) assert.match(overlays[lang].ui.q_outlet_hood_lv, said);
  assert.equal(rules.appliances.find((a) => a.id === 'open_fireplace').min_flue_diameter_mm, 200);
});

test('open fireplace: the soot note sends soot to the smoke hood, not to a boiler or an appliance manual', () => {
  const words = { en: [/wall-hung|appliance manual/, /smoke hood/], ru: [/настенн|инструкции прибора/, /в дымосборник/] };
  for (const [lang, [foreign, own]] of Object.entries(words)) {
    const notes = (appliance, outlet_mm) => {
      const r = engineFor(lang).recommend({ appliance, outlet_mm, task: 'new_build', location: 'inside', height_mm: 6000, offset_pairs: 0, priority: 'budget' });
      assert.ok(r.compatible.length);
      return JSON.stringify(r.compatible);
    };
    const fireplace = notes('open_fireplace', 200);
    assert.doesNotMatch(fireplace, foreign);
    assert.match(fireplace, own);
    assert.match(notes('gas_boiler', 130), foreign);
    const boiler = lang === 'en' ? /wall-hung/ : /настенн/, manual = lang === 'en' ? /appliance manual/ : /инструкции прибора/;
    for (const [stove, outlet] of [['wood_stove', 150], ['pellet_stove', 80]]) {
      assert.doesNotMatch(notes(stove, outlet), boiler);
      assert.match(notes(stove, outlet), manual);
    }
  }
});
