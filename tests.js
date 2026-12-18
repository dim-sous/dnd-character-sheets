/**
 * The rules test suite — framework-free and DOM-free, so the exact same assertions
 * run in the browser (tests.html) and under Node (tools/run-tests.mjs, and CI).
 *
 * This exists because rules.js is pure — no DOM, no state, no side effects — so every
 * derived number on the sheet can be checked by calling a function and comparing the
 * result. That is the entire argument for keeping the arithmetic separate from the
 * rendering, and the reason the same file can run in either place with no test framework.
 */
import {
  blankCharacter, MAX_EXHAUSTION, SCHEMA_VERSION, ROW_TEMPLATES,
  SPELL_LEVELS, SPELL_LIST_LEVELS, spellLevelLabel,
} from './js/constants.js';
import * as rules from './js/rules.js';
import {
  normalizeCharacter, parseStored, importCharacters, keepPlayState, characterFilename,
} from './js/storage.js';
// state.js is safe to import: its module scope has no side effects (it does not call
// init/load/localStorage), and only its PURE exports getByPath/setByPath are used here.
// DO NOT call state.js mutators from this suite — they end in a debounced save() that,
// when tests.html runs in a browser, overwrites the user's real roster under the shared
// STORAGE_KEY. Cover only the pure surface. (Verified: import is side-effect-free.)
import { getByPath, setByPath } from './js/state.js';
// nudges.js: same rule — only the pure decision functions; the record/snooze helpers
// write localStorage and stay untested here.
import { shouldRemindBackup, shouldSuggestInstall, normalizeNudgeState } from './js/nudges.js';
// layout.js is pure/DOM-free (the browser-only half is layout-view.js, never imported
// here), so its reconciliation is covered exactly like normalizeCharacter above.
import {
  normalizeLayout, DEFAULT_LAYOUT, LAYOUT_SCHEMA_VERSION, tabIds, cardsOf,
  moveCard, moveCardToTab, renameCard, addTab, removeTab, renameTab, moveTab,
  moveObject, toggleObjectHidden, setObjectSpan, setObjectHeight, renameObject,
  LAYOUT_FILE_KIND, layoutExportEnvelope, serializeLayout, layoutFilename,
  parseLayoutFile, layoutImportSummary,
  desktopColumns, desktopPosition, moveTabColumn, moveTabInColumn, foldColumns,
} from './js/layout.js';
import {
  CARD_REGISTRY, CARD_ORDER, TAB_REGISTRY, OBJECT_REGISTRY, OBJECT_ORDER,
  GRID_COLUMNS, SPAN_MIN, SPAN_MAX, HEIGHT_MIN, HEIGHT_SET_MIN, HEIGHT_MAX,
  DESKTOP_DEFAULT_COLUMNS, DESKTOP_COLUMNS_MAX,
} from './js/layout-registry.js';
// #149: the spell picker's search is pure, so the ranking is testable — and the ranking is the
// half of a picker that fails quietly (a search for "fire" that does not offer Fireball first is
// not broken, just wrong forever). The 330KB data file comes in too: it is GENERATED, and a
// regeneration that drops a field or half the library looks identical in a diff.
import {
  searchSpells, spellToRow, spellSummary, normalizeText, SPELL_CLASSES, SPELL_SCHOOLS,
  spellStats, formatCastingTime, formatRange, formatComponents, formatDuration,
  CASTING_UNITS, RANGE_UNITS, DURATION_UNITS, MEASURED_UNITS,
} from './js/spell-library.js';
import { SRD_SPELLS, SRD_ATTRIBUTION } from './js/spell-data.js';
// The table's hand-written additions — not generated, so nothing but this suite checks them.
import { EXTRA_SPELLS } from './js/extra-spells.js';

const results = [];
let group = '';

const describe = (name) => { group = name; };

function is(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ group, label, ok, actual, expected });
}

/** A character built by tweaking the canonical blank one. */
function char(overrides = {}) {
  return { ...blankCharacter(), ...overrides };
}

/* ---------------------------------------------------------- ability mod */

describe('abilityMod');
is('1 → −5', rules.abilityMod(1), -5);
is('8 → −1', rules.abilityMod(8), -1);
is('9 → −1 (rounds down, not toward zero)', rules.abilityMod(9), -1);
is('10 → 0', rules.abilityMod(10), 0);
is('11 → 0', rules.abilityMod(11), 0);
is('15 → +2', rules.abilityMod(15), 2);
is('20 → +5', rules.abilityMod(20), 5);
is('30 → +10', rules.abilityMod(30), 10);
is('garbage falls back to 10', rules.abilityMod('abc'), 0);

/* --------------------------------------------------- proficiency bonus */

describe('proficiencyBonus');
is('level 1 → +2', rules.proficiencyBonus(1), 2);
is('level 3 → +2', rules.proficiencyBonus(3), 2);
is('level 4 → +2', rules.proficiencyBonus(4), 2);
is('level 5 → +3 (first step)', rules.proficiencyBonus(5), 3);
is('level 8 → +3', rules.proficiencyBonus(8), 3);
is('level 9 → +4', rules.proficiencyBonus(9), 4);
is('level 12 → +4', rules.proficiencyBonus(12), 4);
is('level 20 → +6', rules.proficiencyBonus(20), 6);
is('blank/0 level floors at +2 (never +1)', rules.proficiencyBonus(0), 2);
is('negative level floors at +2', rules.proficiencyBonus(-5), 2);

/* ------------------------------------------------------------ formatMod */

describe('formatMod');
is('0 → "+0"', rules.formatMod(0), '+0');
is('3 → "+3"', rules.formatMod(3), '+3');
is('−1 → "−1" (true minus sign)', rules.formatMod(-1), '−1');

/* ----------------------------------------------------------- save total */

describe('saveTotal');
{
  const c = char({
    level: 3,
    abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 10 },
    saveProficiencies: ['str', 'con'],
  });
  is('proficient STR 16 at L3 → +5', rules.saveTotal(c, 'str'), 5);
  is('proficient CON 14 at L3 → +4', rules.saveTotal(c, 'con'), 4);
  is('non-proficient INT 8 → −1', rules.saveTotal(c, 'int'), -1);
  is('non-proficient DEX 10 → +0', rules.saveTotal(c, 'dex'), 0);
}

describe('saveTotal misc bonuses (#68)');
{
  const flat = char({ saveBonusAll: 2 });
  is('flat saveBonusAll adds to a save with no proficiency', rules.saveTotal(flat, 'dex'), 2);

  const flatWithProf = char({
    level: 3,
    abilities: { ...blankCharacter().abilities, str: 16 },
    saveProficiencies: ['str'],
    saveBonusAll: 2,
  });
  is('flat saveBonusAll stacks on top of proficiency', rules.saveTotal(flatWithProf, 'str'), 7);

  const perSave = char({
    abilities: { ...blankCharacter().abilities, con: 14 },
    saveBonuses: { ...blankCharacter().saveBonuses, con: 3 },
  });
  is('per-save saveBonuses adds only to the listed save', rules.saveTotal(perSave, 'con'), 5);
  is('per-save saveBonuses leaves other saves untouched', rules.saveTotal(perSave, 'dex'), 0);

  const combined = char({
    abilities: { ...blankCharacter().abilities, con: 14 },
    saveBonusAll: -1,
    saveBonuses: { ...blankCharacter().saveBonuses, con: 3 },
  });
  is('saveBonusAll and saveBonuses combine additively', rules.saveTotal(combined, 'con'), 4);
  // Unlike skillTotal, saveTotal has no unknown-key early return: an unknown ability
  // yields a +0 modifier, so only the flat bonus lands. Pinned so it stays deliberate.
  is('unknown ability key → flat bonus only', rules.saveTotal(combined, 'basketweaving'), -1);

  // #63 interaction: the exhaustion penalty and the misc bonus both apply, and cancel.
  is('save bonus and exhaustion penalty stack', rules.saveTotal({ ...flat, exhaustion: 1 }, 'dex'), 0);
}

/* ---------------------------------------------------------- skill total */

describe('skillTotal');
{
  const c = char({
    level: 3,
    abilities: { str: 16, dex: 14, con: 10, int: 10, wis: 12, cha: 10 },
    skillProficiencies: ['athletics'],
    skillExpertise: [],
  });
  is('Athletics: STR +3, prof +2 → +5', rules.skillTotal(c, 'athletics'), 5);
  is('Acrobatics: DEX +2, no prof → +2', rules.skillTotal(c, 'acrobatics'), 2);

  c.skillExpertise = ['athletics'];
  is('Athletics with expertise → +7 (PB twice)', rules.skillTotal(c, 'athletics'), 7);

  c.level = 5; // PB becomes +3
  is('same at L5 → +9', rules.skillTotal(c, 'athletics'), 9);

  // The arithmetic stays permissive: expertise-implies-proficiency (#5) is enforced
  // by toggleInArray and normalizeCharacter, not here. A pair that dodges both
  // doors (hand-built state, as in this test) degrades to one PB, not two.
  const d = char({ level: 3, skillProficiencies: [], skillExpertise: ['stealth'] });
  is('expertise alone → one PB, not two', rules.skillTotal(d, 'stealth'), 2);

  is('unknown skill key → 0', rules.skillTotal(c, 'basketweaving'), 0);
}

/* ---------------------------------------------- skill misc bonuses (#57) */

describe('skillTotal misc bonuses (#57)');
{
  const flat = char({ skillBonusAll: 2 });
  is('flat skillBonusAll adds to a skill with no prof/expertise', rules.skillTotal(flat, 'acrobatics'), 2);

  const flatWithProf = char({
    level: 3, skillProficiencies: ['athletics'], skillExpertise: ['athletics'], skillBonusAll: 2,
  });
  is('flat skillBonusAll stacks on top of prof + expertise', rules.skillTotal(flatWithProf, 'athletics'), 6);

  const perSkill = char({
    abilities: { ...blankCharacter().abilities, wis: 12 },
    skillBonuses: { ...blankCharacter().skillBonuses, insight: 3 },
  });
  is('per-skill skillBonuses adds only to the listed skill', rules.skillTotal(perSkill, 'insight'), 4);
  is('per-skill skillBonuses leaves other skills untouched', rules.skillTotal(perSkill, 'acrobatics'), 0);

  const combined = char({
    abilities: { ...blankCharacter().abilities, wis: 12 },
    skillBonusAll: -1,
    skillBonuses: { ...blankCharacter().skillBonuses, insight: 3 },
  });
  is('skillBonusAll and skillBonuses combine additively', rules.skillTotal(combined, 'insight'), 3);
  is('unknown skill key → 0 even when bonuses are set', rules.skillTotal(combined, 'basketweaving'), 0);
}

/* --------------------------------------- skill/save proficiency markers */

describe('skillMarker / saveMarker (skills-edit collapsed view)');
{
  const c = char({
    skillProficiencies: ['athletics'],
    skillExpertise: ['stealth'],
    saveProficiencies: ['con'],
  });
  is('proficient only → P', rules.skillMarker(c, 'athletics'), 'P');
  is('expertise → E', rules.skillMarker(c, 'stealth'), 'E');
  is('neither → empty string', rules.skillMarker(c, 'acrobatics'), '');
  is('unknown skill key → empty string', rules.skillMarker(c, 'basketweaving'), '');
  is('save proficient → P', rules.saveMarker(c, 'con'), 'P');
  is('save not proficient → empty string', rules.saveMarker(c, 'dex'), '');
}

/* ---------------------------------------------- passive perception, init */

describe('passivePerception & initiative');
{
  const c = char({ level: 3, abilities: { ...blankCharacter().abilities, wis: 14 } });
  is('WIS 14, no prof → 12', rules.passivePerception(c), 12);

  c.skillProficiencies = ['perception'];
  is('WIS 14, proficient at L3 → 14', rules.passivePerception(c), 14);

  const d = char({ abilities: { ...blankCharacter().abilities, dex: 18 }, initiativeBonus: 2 });
  is('DEX 18 with +2 bonus → +6', rules.initiative(d), 6);
}

/* ------------------------------------------------------------- spellcasting */

describe('spellcasting');
{
  const martial = char({ level: 5 });
  is('no ability set → not a caster', rules.isSpellcaster(martial), false);
  is('no ability set → DC is null', rules.spellSaveDC(martial), null);
  is('no ability set → attack is null', rules.spellAttackBonus(martial), null);

  const caster = char({
    level: 5, // PB +3
    abilities: { ...blankCharacter().abilities, cha: 18 }, // +4
  });
  caster.spellcasting.ability = 'cha';
  is('is a caster', rules.isSpellcaster(caster), true);
  is('DC = 8 + 3 + 4 → 15', rules.spellSaveDC(caster), 15);
  is('attack = 3 + 4 → +7', rules.spellAttackBonus(caster), 7);
}

describe('spellcasting misc bonuses');
{
  const caster = char({ level: 5, abilities: { ...blankCharacter().abilities, cha: 18 } });
  caster.spellcasting.ability = 'cha';
  const withBonus = (dcBonus, attackBonus) => ({
    ...caster, spellcasting: { ...caster.spellcasting, dcBonus, attackBonus },
  });

  is('a new character carries no bonus', [blankCharacter().spellcasting.dcBonus, blankCharacter().spellcasting.attackBonus], [0, 0]);
  is('DC bonus +1 → 16', rules.spellSaveDC(withBonus(1, 0)), 16);
  is('...and leaves the attack alone', rules.spellAttackBonus(withBonus(1, 0)), 7);
  is('attack bonus +2 → +9', rules.spellAttackBonus(withBonus(0, 2)), 9);
  is('...and leaves the DC alone', rules.spellSaveDC(withBonus(0, 2)), 15);
  is('both at once (Rod of the Pact Keeper +1)', [rules.spellSaveDC(withBonus(1, 1)), rules.spellAttackBonus(withBonus(1, 1))], [16, 8]);
  is('a negative bonus subtracts', [rules.spellSaveDC(withBonus(-1, -2)), rules.spellAttackBonus(withBonus(-1, -2))], [14, 5]);
  is('garbage in a bonus reads as 0, not NaN', [rules.spellSaveDC(withBonus('x', 'y')), rules.spellAttackBonus(withBonus('x', 'y'))], [15, 7]);
  is('a missing bonus (unnormalized record) reads as 0', rules.spellSaveDC({ ...caster, spellcasting: { ability: 'cha' } }), 15);
  // The bonus is a component, Exhaustion still lands on the attack total and still not on the DC.
  is('exhaustion 2 still takes 4 off a bonused attack', rules.spellAttackBonus({ ...withBonus(1, 2), exhaustion: 2 }), 5);
  is('exhaustion still leaves a bonused DC alone', rules.spellSaveDC({ ...withBonus(1, 2), exhaustion: 2 }), 16);
  const martial = char({ level: 5 });
  martial.spellcasting = { ...martial.spellcasting, dcBonus: 2, attackBonus: 2 };
  is('a non-caster with a bonus is still not a caster', [rules.spellSaveDC(martial), rules.spellAttackBonus(martial)], [null, null]);

  // Loading: absent in every file saved before these existed.
  is('an old save backfills both to 0',
    [normalizeCharacter({ spellcasting: { ability: 'cha' } }).spellcasting.dcBonus,
      normalizeCharacter({ spellcasting: { ability: 'cha' } }).spellcasting.attackBonus], [0, 0]);
  is('stored bonuses survive a load',
    [normalizeCharacter({ spellcasting: { dcBonus: 1, attackBonus: -2 } }).spellcasting.dcBonus,
      normalizeCharacter({ spellcasting: { dcBonus: 1, attackBonus: -2 } }).spellcasting.attackBonus], [1, -2]);
  is('a hand-edited numeric string reads as its number',
    normalizeCharacter({ spellcasting: { attackBonus: '3' } }).spellcasting.attackBonus, 3);
  is('garbage falls back to 0',
    normalizeCharacter({ spellcasting: { dcBonus: 'lots' } }).spellcasting.dcBonus, 0);

  // Import: the bonuses are BUILD (an attuned item), so the file's own values win over the device's.
  const kept = keepPlayState(
    normalizeCharacter({ spellcasting: { ability: 'cha', dcBonus: 0, attackBonus: 0 } }),
    normalizeCharacter({ spellcasting: { ability: 'cha', dcBonus: 1, attackBonus: 2 } }),
  ).spellcasting;
  is('an import brings the file\'s bonuses', [kept.dcBonus, kept.attackBonus], [1, 2]);
}

/* ---------------------------------------------------------- attack to-hit */

describe('attack to-hit (#84)');
{
  const row = (over = {}) => ({ ...ROW_TEMPLATES.attacks(), ...over });
  const fighter = char({
    level: 5, // PB +3
    abilities: { str: 18, dex: 14, con: 14, int: 10, wis: 10, cha: 10 }, // STR +4, DEX +2
  });

  // The ability picker is the mode switch: no ability = Custom, the free text stands.
  is('a blank row is Custom, not derived', rules.isDerivedAttack(row()), false);
  is('an ability key makes it derived', rules.isDerivedAttack(row({ ability: 'str' })), true);
  is('an unknown ability stays Custom', rules.isDerivedAttack(row({ ability: 'luck' })), false);
  is('a missing row is not derived', rules.isDerivedAttack(undefined), false);

  const longsword = row({ ability: 'str', proficient: true });
  is('STR +4 with PB +3 → +7', rules.attackToHit(fighter, longsword), 7);
  is('not proficient drops PB → +4', rules.attackToHit(fighter, { ...longsword, proficient: false }), 4);
  is('a +1 weapon adds its misc bonus → +8', rules.attackToHit(fighter, { ...longsword, miscBonus: 1 }), 8);
  is('a negative misc bonus subtracts → +5', rules.attackToHit(fighter, { ...longsword, miscBonus: -2 }), 5);
  is('the same row set to DEX (finesse) → +5', rules.attackToHit(fighter, { ...longsword, ability: 'dex' }), 5);
  // The point of deriving rather than storing: a level-up moves it unattended (5 → 9 is PB +4).
  is('PB follows a level-up → +8', rules.attackToHit({ ...fighter, level: 9 }, longsword), 8);
  // A weapon attack is a D20 Test, so it moves with Exhaustion like every other total (#63).
  is('exhaustion 2 takes 4 off a derived to-hit', rules.attackToHit({ ...fighter, exhaustion: 2 }, longsword), 3);
  is('the derived readout is formatted', rules.attackHit(fighter, longsword), '+7');
  is('a derived total can go negative', rules.attackHit({ ...fighter, exhaustion: 6 }, longsword), '−5');
  // One authoritative contract: choosing an ability wins over whatever text is still stored.
  is('an ability beats a stale typed bonus', rules.attackHit(fighter, { ...longsword, bonus: '+99' }), '+7');

  // Custom mode gets the Speed treatment: the STORED string is never rewritten, only the
  // readout moves, so dropping the exhaustion level restores it exactly.
  const typed = row({ bonus: '+5' });
  is('typed +5, rested → +5', rules.attackHit(fighter, typed), '+5');
  is('typed +5 at exhaustion 2 → +1', rules.attackHit({ ...fighter, exhaustion: 2 }, typed), '+1');
  is('the stored string is not mutated by the readout', typed.bonus, '+5');
  is('a bare 5 is still a number', rules.attackHit({ ...fighter, exhaustion: 1 }, row({ bonus: '5' })), '+3');
  is('a real minus sign round-trips back in', rules.attackHit(fighter, row({ bonus: '−1' })), '−1');
  is('surrounding space is tolerated', rules.attackHit(fighter, row({ bonus: ' +5 ' })), '+5');

  // Anything we cannot do arithmetic on is echoed verbatim rather than coerced — those are
  // exactly the rows whose text carries the most information.
  const worn = { ...fighter, exhaustion: 3 };
  is('"+5 (adv)" echoes verbatim', rules.attackHit(worn, row({ bonus: '+5 (adv)' })), '+5 (adv)');
  is('"+5/+0" echoes verbatim', rules.attackHit(worn, row({ bonus: '+5/+0' })), '+5/+0');
  is('"1d20+5" echoes verbatim', rules.attackHit(worn, row({ bonus: '1d20+5' })), '1d20+5');
  is('blank stays blank, never a confident +0', rules.attackHit(worn, row()), '');
  is('a missing row renders nothing', rules.attackHit(worn, undefined), '');
}

/* ------------------------------------------------------------- exhaustion */

describe('exhaustion penalties (#63)');
{
  // Level 0 must leave every derived number exactly as it was before #63 — the whole
  // feature has to be invisible to a character carrying no exhaustion.
  const rested = char({
    level: 3,
    abilities: { str: 16, dex: 18, con: 14, int: 8, wis: 14, cha: 10 },
    saveProficiencies: ['str'],
    skillProficiencies: ['athletics'],
    initiativeBonus: 2,
  });
  is('level 0 → penalty is 0', rules.exhaustionPenalty(rested), 0);
  is('level 0 leaves a save unchanged', rules.saveTotal(rested, 'str'), 5);
  is('level 0 leaves a skill unchanged', rules.skillTotal(rested, 'athletics'), 5);
  is('level 0 leaves initiative unchanged', rules.initiative(rested), 6);
  is('level 0 leaves passive Perception unchanged', rules.passivePerception(rested), 12);
  is('level 0 leaves speed unchanged', rules.effectiveSpeed(rested), 30);

  // 2024: a D20 Test is reduced by 2 × level.
  const worn = { ...rested, exhaustion: 3 };
  is('level 3 → penalty is −6', rules.exhaustionPenalty(worn), -6);
  is('level 3 takes 6 off a save', rules.saveTotal(worn, 'str'), -1);
  is('level 3 takes 6 off a skill', rules.skillTotal(worn, 'athletics'), -1);
  is('level 3 takes 6 off initiative', rules.initiative(worn), 0);

  // Decided in #63: passive Perception inherits the penalty via skillTotal.
  is('level 1 takes 2 off passive Perception', rules.passivePerception({ ...rested, exhaustion: 1 }), 10);

  // A spell attack is a D20 Test; the save DC is not a roll and must not move.
  const caster = char({ level: 5, abilities: { ...blankCharacter().abilities, cha: 18 } });
  caster.spellcasting.ability = 'cha';
  is('level 2 takes 4 off spell attack', rules.spellAttackBonus({ ...caster, exhaustion: 2 }), 3);
  is('spell save DC is untouched at level 2', rules.spellSaveDC({ ...caster, exhaustion: 2 }), 15);
  is('spell save DC is untouched at level 6', rules.spellSaveDC({ ...caster, exhaustion: 6 }), 15);
  is('non-caster still returns null at level 3', rules.spellAttackBonus({ ...char({ level: 5 }), exhaustion: 3 }), null);

  // Speed: −5 ft per level, floored at 0.
  is('speed 30 at level 2 → 20', rules.effectiveSpeed({ ...rested, exhaustion: 2 }), 20);
  is('speed 30 at level 6 → 0 (exactly cancels)', rules.effectiveSpeed({ ...rested, exhaustion: MAX_EXHAUSTION }), 0);
  is('speed 20 at level 6 → 0, never negative', rules.effectiveSpeed({ ...rested, speed: 20, exhaustion: MAX_EXHAUSTION }), 0);
  is('base speed is not mutated by the readout', rested.speed, 30);

  // Garbage in the stored level must not become a bonus.
  is('negative level → no penalty', rules.exhaustionPenalty({ exhaustion: -4 }), 0);
  is('negative level → speed unchanged', rules.effectiveSpeed({ speed: 30, exhaustion: -4 }), 30);
  is('garbage level → no penalty', rules.exhaustionPenalty({ exhaustion: 'x' }), 0);
  is('missing level → no penalty', rules.exhaustionPenalty({}), 0);
  is('garbage speed → 0', rules.effectiveSpeed({ speed: 'fast', exhaustion: 0 }), 0);
}

/* ------------------------------------------------------------------- HP */

describe('applyDamage');
is('plain damage', rules.applyDamage({ max: 30, current: 20, temp: 0 }, 7).current, 13);
is('temp absorbs first', rules.applyDamage({ max: 30, current: 20, temp: 3 }, 7),
   { max: 30, current: 16, temp: 0 });
is('temp fully absorbs', rules.applyDamage({ max: 30, current: 20, temp: 10 }, 7),
   { max: 30, current: 20, temp: 3 });
is('current floors at 0', rules.applyDamage({ max: 30, current: 4, temp: 0 }, 99).current, 0);
is('does not mutate its input', (() => {
  const hp = { max: 30, current: 20, temp: 5 };
  rules.applyDamage(hp, 10);
  return hp;
})(), { max: 30, current: 20, temp: 5 });

describe('applyHealing');
is('heals up to max', rules.applyHealing({ max: 30, current: 20, temp: 0 }, 5).current, 25);
is('caps at max', rules.applyHealing({ max: 30, current: 28, temp: 0 }, 99).current, 30);
is('unbounded when max is 0', rules.applyHealing({ max: 0, current: 3, temp: 0 }, 5).current, 8);
is('leaves temp alone', rules.applyHealing({ max: 30, current: 10, temp: 4 }, 5).temp, 4);
is('never lowers a current already above max', rules.applyHealing({ max: 30, current: 35, temp: 0 }, 5).current, 35);

/* ------------------------------------------------ applyHpInput (Current HP field) */

describe('applyHpInput');
is('bare number sets current', rules.applyHpInput({ max: 30, current: 20, temp: 0 }, '17').current, 17);
is('bare number may exceed max (hand override)', rules.applyHpInput({ max: 30, current: 20, temp: 0 }, '45').current, 45);
is('negative delta damages through temp first', rules.applyHpInput({ max: 30, current: 20, temp: 5 }, '-8'),
   { max: 30, current: 17, temp: 0 });
is('negative delta floors at 0', rules.applyHpInput({ max: 30, current: 3, temp: 0 }, '-8').current, 0);
is('positive delta heals', rules.applyHpInput({ max: 30, current: 10, temp: 0 }, '+5').current, 15);
is('positive delta caps at max', rules.applyHpInput({ max: 30, current: 28, temp: 0 }, '+9').current, 30);
is('blank is a no-op', rules.applyHpInput({ max: 30, current: 20, temp: 5 }, ''), { max: 30, current: 20, temp: 5 });
is('garbage is a no-op', rules.applyHpInput({ max: 30, current: 20, temp: 5 }, 'abc'), { max: 30, current: 20, temp: 5 });
is('whitespace is trimmed', rules.applyHpInput({ max: 30, current: 20, temp: 0 }, '  12 ').current, 12);
is('does not mutate its input', (() => {
  const hp = { max: 30, current: 20, temp: 5 };
  rules.applyHpInput(hp, '-8');
  return hp;
})(), { max: 30, current: 20, temp: 5 });
// #74: formatMod prints U+2212 all over the sheet, and this field's own tooltip spelled its
// example "−8 for damage" with it — which /^[+-]/ never matched and Number() turned to NaN. The
// app silently rejected the exact string it told the player to type.
is('real minus sign (U+2212) damages like a hyphen',
   rules.applyHpInput({ max: 30, current: 20, temp: 5 }, '−8'),
   rules.applyHpInput({ max: 30, current: 20, temp: 5 }, '-8'));
is('real minus sign is not read as a bare number',
   rules.applyHpInput({ max: 30, current: 20, temp: 0 }, '−8').current, 12);
is('a trailing minus sign is still garbage', rules.applyHpInput({ max: 30, current: 20, temp: 0 }, '8−').current, 20);

/* ------------------------------------- describeHpChange (the one sentence, #74) */

describe('describeHpChange');
const desc = (hp, raw) => rules.describeHpChange(hp, rules.applyHpInput(hp, raw), raw);
// The whole point of the sentence: the two contracts have to say which one fired.
is('a delta names the temp absorption', desc({ max: 20, current: 12, temp: 5 }, '-8'),
   'Took 8. Temp absorbed 5, 3 off hit points. Now 9 of 20.');
is('an absolute set discloses that temp was left alone', desc({ max: 20, current: 12, temp: 5 }, '19'),
   'Set to 19. Temp 5 unchanged. Now 19 of 20.');
is('no temp, no temp clause', desc({ max: 20, current: 12, temp: 0 }, '-3'), 'Took 3. Now 9 of 20.');
is('temp swallowing the whole hit reads as such', desc({ max: 20, current: 12, temp: 10 }, '-8'),
   'Took 8. Temp absorbed all of it, 2 left. Now 12 of 20, temp 2.');
// Reports what was ENTERED, not what landed — "Took 3" for a typed -9 reads as a misheard entry.
is('damage past 0 reports the amount entered', desc({ max: 20, current: 3, temp: 0 }, '-9'),
   'Took 9. Now 0 of 20. At 0 — make death saving throws.');
is('healing at full is still worth saying', desc({ max: 20, current: 20, temp: 0 }, '+5'),
   'No change. Now 20 of 20.');
// The field repaints to the absolute result, so blurring after Enter re-commits that number as
// a bare entry. Narrating it would replace "Took 8. Temp absorbed 5…" with "No change." — the
// sentence describing what the player actually did, overwritten a moment later by a phantom.
is('a bare re-commit of the same value says nothing', desc({ max: 20, current: 9, temp: 0 }, '9'), '');
is('but a delta that moved nothing still speaks', desc({ max: 20, current: 20, temp: 0 }, '+0'),
   'No change. Now 20 of 20.');
is('unreadable input says so instead of nothing', desc({ max: 20, current: 12, temp: 0 }, 'abc'),
   'Couldn’t read “abc”. Hit points unchanged.');
is('blank says nothing at all', desc({ max: 20, current: 12, temp: 0 }, ''), '');
is('no max set drops the denominator', desc({ max: 0, current: 14, temp: 0 }, '-4'), 'Took 4. Now 10.');
// The case that makes the disclosure load-bearing: at temp 5 / current 3 a 7-point hit leaves
// you standing on 1, but a player doing the subtraction themselves types 0 and trips death saves.
is('the death-threshold case is spelled out', desc({ max: 20, current: 3, temp: 5 }, '-7'),
   'Took 7. Temp absorbed 5, 2 off hit points. Now 1 of 20.');
is('is pure — describing does not mutate', (() => {
  const hp = { max: 20, current: 12, temp: 5 };
  rules.describeHpChange(hp, rules.applyHpInput(hp, '-8'), '-8');
  return hp;
})(), { max: 20, current: 12, temp: 5 });

/* ------------------------------------------------------ restoreHp (long rest) */

describe('restoreHp');
is('lost hit points come back', rules.restoreHp({ max: 30, current: 11, temp: 0 }).current, 30);
is('temp hit points are cleared', rules.restoreHp({ max: 30, current: 11, temp: 8 }).temp, 0);
is('already full is a no-op', rules.restoreHp({ max: 30, current: 30, temp: 0 }).current, 30);
is('from 0', rules.restoreHp({ max: 30, current: 0, temp: 0 }).current, 30);
/*
 * #106. Max HP is Edit-gated and starts at 0, so "note your current HP without ever opening
 * Edit" is the ordinary path — and a rest used to assign max over it, landing the player on 0.
 * Silently: the `.is-dying` cue requires max > 0, so nothing on screen flagged it.
 */
is('an unset max means untracked, not a ceiling of zero',
   rules.restoreHp({ max: 0, current: 14, temp: 0 }).current, 14);
is('an unset max still clears temp', rules.restoreHp({ max: 0, current: 14, temp: 3 }).temp, 0);
/*
 * A rest is the largest heal in the game; it should not be the one healing effect that can
 * COST hit points. This mirrors applyHealing's "never lowers a current already above max",
 * which matters more now that character data has no undo (#107).
 */
is('never lowers a hand-set current above max',
   rules.restoreHp({ max: 20, current: 30, temp: 0 }).current, 30);
is('agrees with applyHealing about over-max current',
   rules.restoreHp({ max: 20, current: 30, temp: 0 }).current,
   rules.applyHealing({ max: 20, current: 30, temp: 0 }, 999).current);
is('garbage max is treated as unset', rules.restoreHp({ max: 'x', current: 12, temp: 0 }).current, 12);
is('does not mutate its input', (() => {
  const hp = { max: 30, current: 11, temp: 8 };
  rules.restoreHp(hp);
  return hp;
})(), { max: 30, current: 11, temp: 8 });

/* ------------------------------------------------ restoreHitDice (long rest) */

describe('restoreHitDice');
{
  // 2024 long rest: every spent Hit Point Die comes back — each pool to its own total.
  is('empty pool → full', rules.restoreHitDice([{ size: 'd8', total: 4, remaining: 0 }])[0].remaining, 4);
  is('partial pool → full', rules.restoreHitDice([{ size: 'd10', total: 6, remaining: 5 }])[0].remaining, 6);
  is('full pool stays full', rules.restoreHitDice([{ size: 'd10', total: 3, remaining: 3 }])[0].remaining, 3);
  is('total 1 → 1', rules.restoreHitDice([{ size: 'd8', total: 1, remaining: 0 }])[0].remaining, 1);

  // Multiclass: each pool is independently restored to its own total. No fill-in-order,
  // no overflow, no redistribution — restore-all removed that whole question.
  const multi = rules.restoreHitDice([
    { size: 'd10', total: 3, remaining: 0 },
    { size: 'd6', total: 2, remaining: 1 },
  ]);
  is('first pool → full', multi[0].remaining, 3);
  is('second pool → full', multi[1].remaining, 2);

  // The die size (and any other field) rides along untouched.
  is('keeps the die size', rules.restoreHitDice([{ size: 'd12', total: 2, remaining: 0 }])[0].size, 'd12');

  // Pure — does not mutate the pools passed in.
  is('does not mutate input', (() => {
    const pools = [{ size: 'd8', total: 4, remaining: 1 }];
    rules.restoreHitDice(pools);
    return pools;
  })(), [{ size: 'd8', total: 4, remaining: 1 }]);
}

/* ---------------------------------------------- restoreResources (long rest) */

describe('restoreResources');
{
  // The owner's call (2026-10-21), reversing #140: a long rest refills every class resource.
  const one = (row) => rules.restoreResources([row])[0];
  is('spent → full', one({ name: 'Rage', remaining: 0, total: 3 }).remaining, 3);
  is('partly spent → full', one({ name: 'Focus', remaining: 14, total: 20 }).remaining, 20);
  is('full stays full', one({ name: 'Rage', remaining: 3, total: 3 }).remaining, 3);
  is('numeric strings count', one({ name: 'Rage', remaining: '1', total: '3' }).remaining, 3);

  // A rest never takes anything away (#107): a hand-set count above the total survives it.
  is('a count above its total is kept', one({ name: 'Rage', remaining: 5, total: 3 }).remaining, 5);

  // No total means "not tracked" (#106), so there is nothing to refill TO — refilling to 0 would
  // wipe the count the player was keeping by hand.
  is('total 0 → left alone', one({ name: 'Lucky', remaining: 2, total: 0 }).remaining, 2);
  is('blank total → left alone', one({ name: 'Lucky', remaining: 2, total: null }).remaining, 2);
  is('unreadable total → left alone', one({ name: 'Lucky', remaining: 2, total: 'x' }).remaining, 2);

  is('every row is refilled', rules.restoreResources([
    { name: 'Rage', remaining: 0, total: 3 },
    { name: 'Second Wind', remaining: 1, total: 2 },
  ]).map((r) => r.remaining), [3, 2]);
  is('keeps the name and the total', one({ name: 'Channel Divinity', remaining: 0, total: 2 }),
    { name: 'Channel Divinity', remaining: 2, total: 2 });
  is('an empty list stays empty', rules.restoreResources([]), []);

  // A row marked keepOnRest is not a class resource, so the rest leaves it exactly as it is —
  // spent, partly spent or untracked alike.
  is('a kept row is not refilled', one({ name: 'Rot', remaining: 2, total: 4, keepOnRest: true }).remaining, 2);
  is('a kept row stays spent', one({ name: 'Charges', remaining: 0, total: 3, keepOnRest: true }).remaining, 0);
  is('a kept row comes back whole', one({ name: 'Rot', remaining: 1, total: 4, keepOnRest: true }),
    { name: 'Rot', remaining: 1, total: 4, keepOnRest: true });
  is('kept and refilled rows side by side', rules.restoreResources([
    { name: 'Rage', remaining: 0, total: 3, keepOnRest: false },
    { name: 'Rot', remaining: 1, total: 4, keepOnRest: true },
  ]).map((r) => r.remaining), [3, 1]);
  is('an unticked row is refilled as before', one({ name: 'Rage', remaining: 0, total: 3, keepOnRest: false }).remaining, 3);

  // Pure — does not mutate the rows passed in, the untracked ones included.
  is('does not mutate input', (() => {
    const rows = [{ name: 'Rage', remaining: 0, total: 3 }, { name: 'Lucky', remaining: 2, total: 0 }];
    rules.restoreResources(rows);
    return rows;
  })(), [{ name: 'Rage', remaining: 0, total: 3 }, { name: 'Lucky', remaining: 2, total: 0 }]);
}

/* -------------------------------------------------------- hitDice migration */

describe('hitDice migration');
{
  // Pre-v2 saves and old exported backups stored a single object; it must fold into a
  // one-row list with the die preserved (issue #1's data-loss guard).
  const migrated = normalizeCharacter({ hitDice: { size: 'd10', total: 3, remaining: 2 } });
  is('old object → array', Array.isArray(migrated.hitDice), true);
  is('old object → one row', migrated.hitDice.length, 1);
  is('die preserved', migrated.hitDice[0], { size: 'd10', total: 3, remaining: 2 });

  // The new multiclass shape passes straight through.
  const multiclass = normalizeCharacter({
    hitDice: [{ size: 'd10', total: 3, remaining: 3 }, { size: 'd6', total: 2, remaining: 1 }],
  });
  is('list keeps both pools', multiclass.hitDice.length, 2);
  is('second pool preserved', multiclass.hitDice[1], { size: 'd6', total: 2, remaining: 1 });

  // A garbage entry in the list is coerced to a template row, never dropped or crashed.
  const messy = normalizeCharacter({ hitDice: [{ size: 'd12' }, 'nonsense'] });
  is('partial row filled from template', messy.hitDice[0], { size: 'd12', total: 1, remaining: 1 });
  is('garbage row → template row', messy.hitDice[1], { size: 'd8', total: 1, remaining: 1 });

  // A record with no hitDice at all still gets the default one-row list.
  const bare = normalizeCharacter({});
  is('missing → default list', bare.hitDice, [{ size: 'd8', total: 3, remaining: 3 }]);
}

/* ------------------------------------------------ parseStored (data safety) */

describe('parseStored');
{
  // Unreadable data must be flagged corrupt, with the original text preserved so the app
  // can back it up instead of silently overwriting it (issue #22).
  const bad = parseStored('{ not valid json');
  is('unparseable → corrupt flag', bad.corrupt === true, true);
  is('unparseable → raw text preserved', bad.raw, '{ not valid json');
  is('unparseable → no characters', bad.characters.length, 0);

  // Valid JSON of the wrong shape is corrupt too, not silently treated as empty.
  is('non-array payload → corrupt', parseStored('{"nope":1}').corrupt === true, true);

  // Empty storage is a normal first run, not corruption.
  const empty = parseStored('');
  is('empty string → not corrupt', Boolean(empty.corrupt), false);
  is('empty string → empty list', empty.characters.length, 0);

  // A well-formed payload loads and normalizes.
  const good = parseStored(JSON.stringify({ schemaVersion: 2, characters: [{ name: 'Aria' }] }));
  is('valid → one character', good.characters.length, 1);
  is('valid → not corrupt', Boolean(good.corrupt), false);
  is('valid → normalized through', good.characters[0].name, 'Aria');
}

/* ------------------------------------------------ path get/set (state.js) */

describe('getByPath & setByPath');
is('shallow read', getByPath({ a: 1 }, 'a'), 1);
is('nested read', getByPath({ hp: { current: 5 } }, 'hp.current'), 5);
is('deep read on blank', getByPath(blankCharacter(), 'spellcasting.ability'), '');
is('numeric-in-path slot read', getByPath(blankCharacter(), 'spellcasting.slots.3.total'), 0);
is('missing leaf → undefined', getByPath({ a: {} }, 'a.b'), undefined);
is('missing intermediate → undefined (no throw)', getByPath({ a: {} }, 'a.b.c'), undefined);
is('null intermediate → undefined (no throw)', getByPath({ a: null }, 'a.b'), undefined);
is('read a whole object key', getByPath({ hp: { current: 5 } }, 'hp'), { current: 5 });
is('shallow write', (() => { const o = { a: 1 }; setByPath(o, 'a', 2); return o.a; })(), 2);
is('nested write', (() => { const o = { hp: { current: 5 } }; setByPath(o, 'hp.current', 9); return o.hp.current; })(), 9);
is('deep write into blank slot total', (() => { const c = blankCharacter(); setByPath(c, 'spellcasting.slots.3.total', 4); return c.spellcasting.slots[3].total; })(), 4);
is('write leaves siblings alone', (() => { const c = blankCharacter(); setByPath(c, 'hp.current', 7); return c.hp; })(), { max: 0, current: 7, temp: 0 });
is('write returns undefined', setByPath({ a: { b: 1 } }, 'a.b', 2), undefined);
// Contract: paths must already exist. updateActive only ever writes blankCharacter paths,
// so this never bites in production, but the throw is the documented behaviour.
is('write to missing intermediate throws', (() => { try { setByPath({}, 'a.b', 1); return 'no-throw'; } catch (e) { return 'threw'; } })(), 'threw');

/* ------------------------------------ normalizeCharacter clamp & coercion */

describe('characterFilename (#70)');
{
  const D = '2026-07-25';
  const fn = (name) => characterFilename({ name }, D);
  is('plain name', fn('Aragorn'), `Aragorn_${D}.json`);
  is('spaces become underscores', fn('Sir Reginald the Bold'), `Sir_Reginald_the_Bold_${D}.json`);
  is('runs of whitespace collapse', fn('A   B\tC'), `A_B_C_${D}.json`);
  is('path separators stripped', fn('Rogue/Bard'), `RogueBard_${D}.json`);
  is('windows-illegal characters stripped', fn('a<b>c:d"e|f?g*h'), `abcdefgh_${D}.json`);
  is('stripped character does not leave a double underscore', fn('Sir Reginald / the Bold'), `Sir_Reginald_the_Bold_${D}.json`);
  is('hyphens and underscores kept', fn('Half-Elf_Ranger'), `Half-Elf_Ranger_${D}.json`);
  is('non-ASCII letters kept', fn('Ñandú Þórr'), `Ñandú_Þórr_${D}.json`);
  is('leading/trailing punctuation trimmed', fn('  ..Grog--  '), `Grog_${D}.json`);
  is('empty name → unnamed', fn(''), `unnamed_${D}.json`);
  is('whitespace-only name → unnamed', fn('   '), `unnamed_${D}.json`);
  is('name of only illegal chars → unnamed', fn('///'), `unnamed_${D}.json`);
  is('missing name → unnamed', characterFilename({}, D), `unnamed_${D}.json`);
  is('missing character → unnamed', characterFilename(undefined, D), `unnamed_${D}.json`);
  is('long name capped at 60', fn('x'.repeat(200)), `${'x'.repeat(60)}_${D}.json`);
  is('cap does not leave trailing punctuation', fn(`${'y'.repeat(59)}   tail`), `${'y'.repeat(59)}_${D}.json`);

  // The single-character envelope is the one readImportFile already accepts, so a
  // one-character export must round-trip with no import changes (#70 note 2).
  const one = { ...blankCharacter(), name: 'Solo' };
  const payload = JSON.stringify({ schemaVersion: SCHEMA_VERSION, characters: [one] });
  is('single-character envelope round-trips', parseStored(payload).characters.length, 1);
  is('round-trip preserves the name', parseStored(payload).characters[0].name, 'Solo');
}

describe('normalizeCharacter proficiencies (#69)');
is('missing → all four empty', normalizeCharacter({}).proficiencies, { weapons: '', armor: '', tools: '', languages: '' });
is('values preserved', normalizeCharacter({ proficiencies: { weapons: 'Simple, Martial' } }).proficiencies.weapons, 'Simple, Martial');
is('non-string value → ""', normalizeCharacter({ proficiencies: { tools: 42 } }).proficiencies.tools, '');
is('unknown key dropped', 'bogus' in normalizeCharacter({ proficiencies: { bogus: 'x' } }).proficiencies, false);
is('non-object ignored', normalizeCharacter({ proficiencies: 'nope' }).proficiencies, { weapons: '', armor: '', tools: '', languages: '' });
is('round-trips through parseStored', parseStored(JSON.stringify({
  schemaVersion: SCHEMA_VERSION,
  characters: [{ ...blankCharacter(), proficiencies: { weapons: 'Longsword', armor: '', tools: "Thieves' tools", languages: 'Common' } }],
})).characters[0].proficiencies.tools, "Thieves' tools");

describe('normalizeCharacter save bonuses (#68)');
is('saveBonusAll missing → 0', normalizeCharacter({}).saveBonusAll, 0);
is('saveBonusAll garbage → 0', normalizeCharacter({ saveBonusAll: 'x' }).saveBonusAll, 0);
is('saveBonusAll preserved', normalizeCharacter({ saveBonusAll: -2 }).saveBonusAll, -2);
is('saveBonuses missing → all six zeroed', normalizeCharacter({}).saveBonuses, blankCharacter().saveBonuses);
is('saveBonuses coerces strings', normalizeCharacter({ saveBonuses: { con: '3' } }).saveBonuses.con, 3);
is('saveBonuses garbage → 0', normalizeCharacter({ saveBonuses: { con: 'x' } }).saveBonuses.con, 0);
is('saveBonuses unknown key dropped', 'bogus' in normalizeCharacter({ saveBonuses: { bogus: 9 } }).saveBonuses, false);
is('saveBonuses non-object ignored', normalizeCharacter({ saveBonuses: 'nope' }).saveBonuses, blankCharacter().saveBonuses);

describe('normalizeCharacter clamping');
is('deathSaves.successes clamps high', normalizeCharacter({ deathSaves: { successes: 9 } }).deathSaves.successes, 3);
is('deathSaves.failures clamps negative', normalizeCharacter({ deathSaves: { failures: -4 } }).deathSaves.failures, 0);
is('deathSaves non-number → 0', normalizeCharacter({ deathSaves: { successes: 'x' } }).deathSaves.successes, 0);
is('deathSaves missing → 0/0', normalizeCharacter({}).deathSaves, { successes: 0, failures: 0 });
is('exhaustion clamps to MAX', normalizeCharacter({ exhaustion: 99 }).exhaustion, MAX_EXHAUSTION);
is('exhaustion clamps negative', normalizeCharacter({ exhaustion: -3 }).exhaustion, 0);
is('exhaustion in range passes', normalizeCharacter({ exhaustion: 4 }).exhaustion, 4);
is('level from numeric string', normalizeCharacter({ level: '7' }).level, 7);
is('level garbage → base 3', normalizeCharacter({ level: 'abc' }).level, 3);
is('hp coercion mixed', normalizeCharacter({ hp: { max: '20', current: '15', temp: 'x' } }).hp, { max: 20, current: 15, temp: 0 });
is('hp missing → 0/0/0', normalizeCharacter({}).hp, { max: 0, current: 0, temp: 0 });
is('conditions filters non-strings', normalizeCharacter({ conditions: ['Prone', 5, null, 'Poisoned'] }).conditions, ['Prone', 'Poisoned']);
is('conditions non-array → []', normalizeCharacter({ conditions: 'Prone' }).conditions, []);
is('saveProficiencies filters non-strings', normalizeCharacter({ saveProficiencies: ['str', 3] }).saveProficiencies, ['str']);
is('expertise without proficiency is promoted', normalizeCharacter({ skillExpertise: ['stealth'] }).skillProficiencies, ['stealth']);
is('promoted expertise is kept', normalizeCharacter({ skillExpertise: ['stealth'] }).skillExpertise, ['stealth']);
is('promotion does not duplicate proficiency', normalizeCharacter({ skillProficiencies: ['stealth'], skillExpertise: ['stealth'] }).skillProficiencies, ['stealth']);
is('promotion appends after existing proficiencies', normalizeCharacter({ skillProficiencies: ['athletics'], skillExpertise: ['stealth'] }).skillProficiencies, ['athletics', 'stealth']);
is('promoted pair yields expert total (mod + 2×PB)', rules.skillTotal(normalizeCharacter({ level: 3, skillExpertise: ['stealth'] }), 'stealth'), 4);
is('currency coercion + unknown key ignored', normalizeCharacter({ currency: { gp: '50', xx: 1 } }).currency, { cp: 0, sp: 0, ep: 0, gp: 50, pp: 0 });
is('currency missing → zeros', normalizeCharacter({}).currency, { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 });
is('abilities coercion', normalizeCharacter({ abilities: { str: '18' } }).abilities.str, 18);
is('abilities unknown key dropped', Object.keys(normalizeCharacter({ abilities: { str: 18, zzz: 5 } }).abilities), ['str', 'dex', 'con', 'int', 'wis', 'cha']);
is('abilities missing → all 10', normalizeCharacter({}).abilities, { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 });
is('skillBonusAll coercion from string', normalizeCharacter({ skillBonusAll: '3' }).skillBonusAll, 3);
is('skillBonusAll missing → 0', normalizeCharacter({}).skillBonusAll, 0);
is('skillBonusAll garbage → 0', normalizeCharacter({ skillBonusAll: 'x' }).skillBonusAll, 0);
is('skillBonuses coercion', normalizeCharacter({ skillBonuses: { insight: '3' } }).skillBonuses.insight, 3);
is('skillBonuses unknown key dropped', 'zzz' in normalizeCharacter({ skillBonuses: { insight: 3, zzz: 5 } }).skillBonuses, false);
is('skillBonuses missing → all 18 skill keys at 0', normalizeCharacter({}).skillBonuses, blankCharacter().skillBonuses);
is('skillBonuses non-object → all zero (default)', normalizeCharacter({ skillBonuses: 'nope' }).skillBonuses, blankCharacter().skillBonuses);
is('name non-string → empty', normalizeCharacter({ name: 42 }).name, '');
is('name string passes', normalizeCharacter({ name: 'Aria' }).name, 'Aria');
is('heroicInspiration truthy → true', normalizeCharacter({ heroicInspiration: 1 }).heroicInspiration, true);
is('heroicInspiration missing → false', normalizeCharacter({}).heroicInspiration, false);
// #78. The second boolean flag on the character, and the interesting case is the pre-#78
// export: it has no `concentration` key at all and must load as "not concentrating".
is('concentration truthy → true', normalizeCharacter({ concentration: 'yes' }).concentration, true);
is('concentration missing → false', normalizeCharacter({}).concentration, false);
is('a pre-#78 character gains the flag', 'concentration' in normalizeCharacter({ name: 'Old' }), true);
is('ac coercion', normalizeCharacter({ ac: '16' }).ac, 16);
is('speed garbage → base 30', normalizeCharacter({ speed: 'x' }).speed, 30);
is('id string preserved', normalizeCharacter({ id: 'abc' }).id, 'abc');
is('id missing → generated non-empty string', typeof normalizeCharacter({}).id === 'string' && normalizeCharacter({}).id.length > 0, true);

/* -------------------------------------- normalizeCharacter row coercion */

describe('normalizeCharacter rows');
is('attack number → string coercion', normalizeCharacter({ attacks: [{ bonus: 5 }] }).attacks[0].bonus, '5');
is('attack garbage row → template', normalizeCharacter({ attacks: ['nope'] }).attacks[0],
  { name: '', ability: '', proficient: true, miscBonus: 0, bonus: '', damage: '', notes: '' });
is('attacks non-array → []', normalizeCharacter({ attacks: {} }).attacks, []);
{
  // #84: a pre-#84 row carries only name/bonus/damage/notes. normalizeRow is template-driven,
  // so the new keys backfill with no migration — and they backfill into Custom mode, which is
  // exactly what keeps the typed to-hit standing instead of silently deriving something else.
  const legacy = normalizeCharacter({
    attacks: [{ name: 'Longsword', bonus: '+5 (adv)', damage: '1d8+3' }],
  }).attacks[0];
  is('a pre-#84 row keeps its typed bonus', legacy.bonus, '+5 (adv)');
  is('a pre-#84 row backfills to Custom', legacy.ability, '');
  is('a pre-#84 row backfills proficient', legacy.proficient, true);
  is('a pre-#84 row backfills miscBonus', legacy.miscBonus, 0);
  is('a pre-#84 row reads as Custom, not derived', rules.isDerivedAttack(legacy), false);
  is('attack miscBonus garbage → 0', normalizeCharacter({ attacks: [{ miscBonus: 'x' }] }).attacks[0].miscBonus, 0);
  is('attack miscBonus coercion', normalizeCharacter({ attacks: [{ miscBonus: '-2' }] }).attacks[0].miscBonus, -2);
  is('attack proficient → boolean', normalizeCharacter({ attacks: [{ proficient: 0 }] }).attacks[0].proficient, false);
  is('a nonsense ability degrades to Custom',
    rules.isDerivedAttack(normalizeCharacter({ attacks: [{ ability: 'luck' }] }).attacks[0]), false);
}
is('inventory qty coercion', normalizeCharacter({ inventory: [{ item: 'Rope', qty: '3' }] }).inventory[0].qty, 3);
is('inventory qty garbage → template 1', normalizeCharacter({ inventory: [{ item: 'Rope', qty: 'x' }] }).inventory[0].qty, 1);
is('inventory row template', ROW_TEMPLATES.inventory(), { item: '', qty: 1, attuned: false, notes: '' });
// Every item saved before the flag existed loads unattuned — the template's free ride, no bump.
is('a pre-attunement item backfills attuned: false',
  normalizeCharacter({ inventory: [{ item: 'Cloak of Protection', qty: 1 }] }).inventory[0].attuned, false);
is('attuned survives a round trip',
  normalizeCharacter({ inventory: [{ item: 'Cloak of Protection', attuned: true }] }).inventory[0].attuned, true);
is('attuned → boolean', normalizeCharacter({ inventory: [{ attuned: 1 }] }).inventory[0].attuned, true);
is('spell prepared → boolean', normalizeCharacter({ spellcasting: { spells: [{ name: 'X', prepared: 1 }] } }).spellcasting.spells[0].prepared, true);
// A missing boolean takes its TEMPLATE default, not a blanket false (#84) — here that default
// is false, so this pins the unchanged half of that rule alongside `proficient`'s true above.
is('spell prepared missing → template false', normalizeCharacter({ spellcasting: { spells: [{ name: 'X' }] } }).spellcasting.spells[0].prepared, false);
is('spell level coercion', normalizeCharacter({ spellcasting: { spells: [{ level: '2' }] } }).spellcasting.spells[0].level, 2);

describe('features + feats rows (#67)');
{
  // The migration that matters: a pre-#67 export holds features as {name,text} and no feats
  // at all. normalizeRow is template-driven, so the new keys backfill with no migration code.
  const old = normalizeCharacter({ features: [{ name: 'Second Wind', text: 'Regain HP' }] });
  is('old feature row keeps its data', [old.features[0].name, old.features[0].text], ['Second Wind', 'Regain HP']);
  is('old feature row backfills source/level', [old.features[0].source, old.features[0].level], ['', '']);
  is('feats absent → []', old.feats, []);

  is('feature garbage row → template', normalizeCharacter({ features: ['nope'] }).features[0],
    { name: '', source: '', level: '', text: '' });
  is('feat garbage row → template', normalizeCharacter({ feats: ['nope'] }).feats[0],
    { name: '', source: '', text: '' });
  is('feats non-array → []', normalizeCharacter({ feats: {} }).feats, []);
  is('feat row preserved', normalizeCharacter({ feats: [{ name: 'Alert', source: 'Origin', text: '+5 init' }] }).feats[0],
    { name: 'Alert', source: 'Origin', text: '+5 init' });
  // level is free text on purpose — "3", "3rd" and "" are all things a player might type.
  is('feature level stays a string', normalizeCharacter({ features: [{ level: 3 }] }).features[0].level, '3');
  is('feature level free text kept', normalizeCharacter({ features: [{ level: '3rd' }] }).features[0].level, '3rd');

  // A pre-#67 backup must still import, and a post-#67 file must round-trip.
  const preFile = JSON.stringify({ schemaVersion: SCHEMA_VERSION, characters: [{ name: 'Old', features: [{ name: 'F', text: 'T' }] }] });
  is('pre-#67 backup imports without crashing', parseStored(preFile).characters[0].features[0].source, '');
  is('pre-#67 backup gains an empty feats list', parseStored(preFile).characters[0].feats, []);
}

describe('class resources (#140)');
{
  // A blank character has none. Most characters will stay that way, so this is the shape the
  // empty-state hint renders against, not an edge case.
  is('blank character starts with no resources', blankCharacter().resources, []);
  is('row template', ROW_TEMPLATES.resources(), { name: '', remaining: 0, total: 0, keepOnRest: false });

  // The migration that matters, and the whole reason this needed no SCHEMA_VERSION bump: every
  // file written before #140 lacks the key entirely. normalizeRows maps a non-array to [], so
  // the field arrives empty rather than undefined — which is what stops renderRows throwing on
  // `getByPath(char, 'resources').length`.
  is('resources absent → []', normalizeCharacter({ name: 'Old' }).resources, []);
  is('resources non-array → []', normalizeCharacter({ resources: {} }).resources, []);
  is('resources null → []', normalizeCharacter({ resources: null }).resources, []);
  is('garbage row → template', normalizeCharacter({ resources: ['nope'] }).resources[0],
    { name: '', remaining: 0, total: 0, keepOnRest: false });

  is('row preserved', normalizeCharacter({ resources: [{ name: 'Rage', remaining: 2, total: 3 }] }).resources[0],
    { name: 'Rage', remaining: 2, total: 3, keepOnRest: false });
  is('several rows keep their order',
    normalizeCharacter({ resources: [{ name: 'Rage' }, { name: 'Ki' }] }).resources.map((r) => r.name),
    ['Rage', 'Ki']);
  // Template-driven backfill, exactly like the feature rows above: a hand-written file holding
  // only a name gets the two counts for free.
  is('name-only row backfills its counts', normalizeCharacter({ resources: [{ name: 'Ki' }] }).resources[0],
    { name: 'Ki', remaining: 0, total: 0, keepOnRest: false });
  // The counts are numbers, so a hand-edited string coerces (num()) rather than being kept as
  // text — the opposite of `feature.level`, which is free text on purpose.
  is('string counts coerce to numbers', normalizeCharacter({ resources: [{ name: 'Ki', remaining: '4', total: '5' }] }).resources[0],
    { name: 'Ki', remaining: 4, total: 5, keepOnRest: false });
  is('unparseable count falls back to 0', normalizeCharacter({ resources: [{ name: 'Ki', remaining: 'lots' }] }).resources[0].remaining, 0);
  // A numeric name is coerced the other way, the same as every other string field.
  is('numeric name becomes a string', normalizeCharacter({ resources: [{ name: 7 }] }).resources[0].name, '7');
  // Unknown keys are dropped: normalizeRow builds its output solely from template keys. This is
  // what makes a future `recovery` field additive rather than a migration — and what guarantees
  // a hand-edited file cannot smuggle state past the shape.
  is('unknown row keys are dropped', Object.keys(normalizeCharacter({ resources: [{ name: 'X', recovery: 'long' }] }).resources[0]),
    ['name', 'remaining', 'total', 'keepOnRest']);

  // NOT clamped, unlike deathSaves / exhaustion / spell slots. Those have a fixed number of pips
  // and an out-of-range import renders a state the UI cannot undo; a resource is two typed
  // fields the player can always correct. `remaining > total` is a legitimate override (the same
  // contract current HP has), and `total: 0` means "not tracked", not "a ceiling of zero".
  is('remaining above total is preserved, not clamped',
    normalizeCharacter({ resources: [{ name: 'Rage', remaining: 9, total: 3 }] }).resources[0].remaining, 9);
  is('an untracked total stays 0 with a live remaining',
    normalizeCharacter({ resources: [{ name: 'Luck', remaining: 3, total: 0 }] }).resources[0], { name: 'Luck', remaining: 3, total: 0, keepOnRest: false });
  is('a negative count is preserved', normalizeCharacter({ resources: [{ name: 'X', remaining: -1 }] }).resources[0].remaining, -1);

  // A pre-#140 backup must still import, and a #140 file must round-trip through parseStored.
  const preFile140 = JSON.stringify({ schemaVersion: SCHEMA_VERSION, characters: [{ name: 'Old' }] });
  is('pre-#140 backup gains an empty resources list', parseStored(preFile140).characters[0].resources, []);
  const withFile = JSON.stringify({
    schemaVersion: SCHEMA_VERSION,
    characters: [{ name: 'Barb', resources: [{ name: 'Rage', remaining: 1, total: 3 }] }],
  });
  is('a #140 backup round-trips', parseStored(withFile).characters[0].resources,
    [{ name: 'Rage', remaining: 1, total: 3, keepOnRest: false }]);

  // keepOnRest: a long rest leaves the row alone. Additive like `alwaysPrepared` — every row saved
  // before it existed reads it as false and keeps the refill it has always had.
  is('keepOnRest absent → false', normalizeCharacter({ resources: [{ name: 'Rage', remaining: 1, total: 3 }] }).resources[0].keepOnRest, false);
  is('keepOnRest true is kept', normalizeCharacter({ resources: [{ name: 'Rot', remaining: 2, total: 4, keepOnRest: true }] }).resources[0].keepOnRest, true);
  is('a hand-edited 1 / 0 coerces to true / false',
    normalizeCharacter({ resources: [{ name: 'A', keepOnRest: 1 }, { name: 'B', keepOnRest: 0 }] }).resources.map((r) => r.keepOnRest), [true, false]);
  const keptFile = JSON.stringify({
    schemaVersion: SCHEMA_VERSION,
    characters: [{ name: 'Drow', resources: [{ name: 'Rot', remaining: 2, total: 4, keepOnRest: true }] }],
  });
  is('a kept row round-trips', parseStored(keptFile).characters[0].resources,
    [{ name: 'Rot', remaining: 2, total: 4, keepOnRest: true }]);
}

/* ------------------------------------- normalizeCharacter spell slots */

describe('normalizeCharacter slots');
is('slot from string key', normalizeCharacter({ spellcasting: { slots: { '3': { total: 4, used: 1 } } } }).spellcasting.slots[3], { total: 4, used: 1 });
is('slot from numeric key', normalizeCharacter({ spellcasting: { slots: { 3: { total: 2, used: 0 } } } }).spellcasting.slots[3], { total: 2, used: 0 });
is('slot missing → 0/0', normalizeCharacter({}).spellcasting.slots[5], { total: 0, used: 0 });
is('slots always cover 1..9', Object.keys(normalizeCharacter({}).spellcasting.slots), ['1', '2', '3', '4', '5', '6', '7', '8', '9']);
is('spellcasting ability passthrough', normalizeCharacter({ spellcasting: { ability: 'cha' } }).spellcasting.ability, 'cha');
is('spellcasting ability default ""', normalizeCharacter({}).spellcasting.ability, '');
is('spellcasting ability non-string → ""', normalizeCharacter({ spellcasting: { ability: 7 } }).spellcasting.ability, '');
// A backup can carry more slots spent than exist (or a negative). Clamp on the way in to the
// same [0, total] range state.js enforces at runtime, so an import can't paint phantom pips.
is('slot used clamps down to total', normalizeCharacter({ spellcasting: { slots: { 1: { total: 3, used: 9 } } } }).spellcasting.slots[1], { total: 3, used: 3 });
is('slot used clamps negative to 0', normalizeCharacter({ spellcasting: { slots: { 2: { total: 2, used: -4 } } } }).spellcasting.slots[2], { total: 2, used: 0 });
is('slot used equal to total passes', normalizeCharacter({ spellcasting: { slots: { 4: { total: 2, used: 2 } } } }).spellcasting.slots[4], { total: 2, used: 2 });
is('slot used within range passes', normalizeCharacter({ spellcasting: { slots: { 5: { total: 4, used: 1 } } } }).spellcasting.slots[5], { total: 4, used: 1 });

/* ------------------------------------------- importCharacters (storage) */

// One import path, no question: an id already on the device is updated, anything else is added.
describe('importCharacters');
{
  const ids = (r) => r.characters.map((c) => c.id);
  const fresh = importCharacters([{ id: 'a' }], [{ id: 'b' }]);
  is('new id → added after what is there', ids(fresh), ['a', 'b']);
  is('new id → reported as added, nothing updated', [fresh.added.map((c) => c.id), fresh.updated.length], [['b'], 0]);
  is('new id → the device character is the same object', fresh.characters[0], { id: 'a' });

  const a = normalizeCharacter({ id: 'a', name: 'Old', level: 3 });
  const b = normalizeCharacter({ id: 'b', name: 'Other' });
  const up = importCharacters([a, b], [normalizeCharacter({ id: 'a', name: 'New', level: 4 })]);
  is('matching id → updated in place, nothing added', [ids(up), up.added.length], [['a', 'b'], 0]);
  is('matching id → the file\'s build wins', [up.characters[0].name, up.characters[0].level], ['New', 4]);
  is('matching id → reported as updated', up.updated.map((c) => c.name), ['New']);
  is('the other character is untouched', up.characters[1], b);
  is('the existing array is not mutated', [a.name, a.level], ['Old', 3]);

  const sameName = importCharacters([normalizeCharacter({ id: 'a', name: 'Vex' })], [normalizeCharacter({ id: 'z', name: 'Vex' })]);
  is('a shared name alone does not match — two characters', [ids(sameName), sameName.updated.length], [['a', 'z'], 0]);

  const twice = importCharacters([], [{ id: 'x' }, { id: 'x' }]);
  is('one id twice in a file → both kept, second re-id\'d', twice.characters.length === 2 && twice.characters[0].id === 'x' && twice.characters[1].id !== 'x', true);
  const twiceHere = importCharacters([normalizeCharacter({ id: 'x' })], [normalizeCharacter({ id: 'x', name: '1' }), normalizeCharacter({ id: 'x', name: '2' })]);
  is('an id the device has, twice in a file → first updates, second is added', [twiceHere.updated.map((c) => c.name), twiceHere.added.map((c) => c.name), twiceHere.added[0].id !== 'x'], [['1'], ['2'], true]);

  is('empty existing → everything added', ids(importCharacters([], [{ id: 'a' }, { id: 'b' }])), ['a', 'b']);
}

// What survives an update: the file brings the build, the device keeps the play.
describe('keepPlayState');
{
  const prior = normalizeCharacter({
    id: 'a', name: 'Thalia', level: 3, notes: 'owes Brom 5gp',
    inventory: [{ item: 'Rope', qty: 1 }, { item: 'Potion of Healing', qty: 2 }],
    currency: { gp: 37, sp: 4 },
    hp: { max: 20, current: 15, temp: 3 },
    deathSaves: { successes: 1, failures: 2 },
    conditions: ['poisoned'], exhaustion: 2, concentration: true, heroicInspiration: true,
    hitDice: [{ size: 'd8', total: 3, remaining: 1 }],
    resources: [{ name: 'Channel Divinity', total: 2, remaining: 1 }, { name: 'Gone', total: 1, remaining: 0 }],
    spellcasting: {
      slots: { 1: { total: 4, used: 3 }, 2: { total: 2, used: 1 } },
      spells: [{ name: 'Bless', level: 1, prepared: true }, { name: 'Shield of Faith', level: 1, prepared: false }],
    },
  });
  const file = normalizeCharacter({
    id: 'a', name: 'Thalia', level: 4, notes: 'from the laptop',
    inventory: [{ item: 'Laptop rope', qty: 9 }], currency: { gp: 999 },
    abilities: { wis: 18 },
    hp: { max: 28, current: 28, temp: 0 },
    hitDice: [{ size: 'd8', total: 4, remaining: 4 }],
    resources: [{ name: 'channel divinity ', total: 3, remaining: 3 }, { name: 'Brand New', total: 2, remaining: 2 }],
    spellcasting: {
      slots: { 1: { total: 4, used: 0 }, 2: { total: 3, used: 0 } },
      spells: [{ name: 'Bless', level: 1, prepared: false }, { name: 'Spiritual Weapon', level: 2, prepared: true }],
    },
  });
  const r = keepPlayState(prior, file);

  is('build from the file: level', r.level, 4);
  is('build from the file: abilities', r.abilities.wis, 18);
  is('build from the file: max HP', r.hp.max, 28);
  is('kept: notes', r.notes, 'owes Brom 5gp');
  is('kept: inventory', r.inventory.map((i) => i.item), ['Rope', 'Potion of Healing']);
  is('kept: coins', r.currency, { cp: 0, sp: 4, ep: 0, gp: 37, pp: 0 });
  is('kept: temp HP', r.hp.temp, 3);
  is('kept: death saves, conditions, exhaustion', [r.deathSaves, r.conditions, r.exhaustion], [{ successes: 1, failures: 2 }, ['poisoned'], 2]);
  is('kept: concentration and inspiration', [r.concentration, r.heroicInspiration], [true, true]);
  is('HP: current kept as it was, not raised with the new max', r.hp, { max: 28, current: 15, temp: 3 });
  is('Hit Point Dice: remaining kept as it was under the new total', r.hitDice[0], { size: 'd8', total: 4, remaining: 1 });
  is('resource matched by name, case and spaces aside: remaining kept as it was', r.resources[0], { name: 'channel divinity ', remaining: 1, total: 3, keepOnRest: false });
  is('resource only the file has comes in as the file has it', r.resources[1], { name: 'Brand New', remaining: 2, total: 2, keepOnRest: false });
  is('resource only the device had is gone', r.resources.length, 2);
  is('slots: used carries per level', [r.spellcasting.slots[1], r.spellcasting.slots[2]], [{ total: 4, used: 3 }, { total: 3, used: 1 }]);
  is('prepared tick carried by spell name', r.spellcasting.spells[0].prepared, true);
  is('a spell only the file has keeps the file\'s tick', r.spellcasting.spells[1].prepared, true);
  is('the spell list is the file\'s', r.spellcasting.spells.map((sp) => sp.name), ['Bless', 'Spiritual Weapon']);
  is('neither argument is mutated', [prior.level, prior.hp.current, file.inventory[0].item, file.hp.current], [3, 15, 'Laptop rope', 28]);
  is('nothing shared with the prior record', r.inventory !== prior.inventory && r.currency !== prior.currency, true);

  const hp = (old, next) => keepPlayState(normalizeCharacter({ hp: old }), normalizeCharacter({ hp: next })).hp.current;
  is('HP untracked on the device (max 0) → current kept', hp({ max: 0, current: 17 }, { max: 28, current: 28 }), 17);
  is('HP untracked in the file (max 0) → current kept', hp({ max: 20, current: 12 }, { max: 0, current: 0 }), 12);
  is('HP: a lower max does not pull current down to it', hp({ max: 28, current: 25 }, { max: 20, current: 20 }), 25);
  is('HP: the file\'s own current never wins', hp({ max: 20, current: 1 }, { max: 20, current: 20 }), 1);

  const slot = keepPlayState(
    normalizeCharacter({ spellcasting: { slots: { 3: { total: 3, used: 3 } } } }),
    normalizeCharacter({ spellcasting: { slots: { 3: { total: 2, used: 0 } } } }),
  ).spellcasting.slots[3];
  is('slots: used clamps to a lower total', slot, { total: 2, used: 2 });

  const dice = keepPlayState(
    normalizeCharacter({ hitDice: [{ size: 'd10', total: 2, remaining: 0 }, { size: 'd8', total: 1, remaining: 1 }] }),
    normalizeCharacter({ hitDice: [{ size: 'd8', total: 2, remaining: 2 }, { size: 'd10', total: 3, remaining: 3 }] }),
  ).hitDice;
  is('Hit Point Dice matched by die size, not position', dice, [{ size: 'd8', total: 2, remaining: 1 }, { size: 'd10', total: 3, remaining: 0 }]);

  const res = keepPlayState(
    normalizeCharacter({ resources: [{ name: 'Rage', total: 0, remaining: 1 }] }),
    normalizeCharacter({ resources: [{ name: 'Rage', total: 3, remaining: 3 }] }),
  ).resources[0].remaining;
  is('resource untracked on the device (total 0) → remaining kept', res, 1);

  // keepOnRest is setup, like a spell's alwaysPrepared: it comes with the build in the file, while
  // the count stays the device's.
  const kept = keepPlayState(
    normalizeCharacter({ resources: [{ name: 'Rot', total: 4, remaining: 2, keepOnRest: false }] }),
    normalizeCharacter({ resources: [{ name: 'Rot', total: 4, remaining: 0, keepOnRest: true }] }),
  ).resources[0];
  is('keepOnRest comes from the file, the count from the device', [kept.keepOnRest, kept.remaining], [true, 2]);
}

/* --------------------------------------- parseStored (more shapes) */

describe('parseStored (more shapes)');
is('bare top-level array → characters', parseStored(JSON.stringify([{ name: 'X' }])).characters.length, 1);
is('bare array → normalized name', parseStored(JSON.stringify([{ name: 'X' }])).characters[0].name, 'X');
is('bare array → not corrupt', Boolean(parseStored(JSON.stringify([{ name: 'X' }])).corrupt), false);
is('empty array payload → empty, not corrupt', parseStored('[]').characters.length, 0);
is('empty array → not corrupt', Boolean(parseStored('[]').corrupt), false);
is('JSON number payload → corrupt', parseStored('42').corrupt === true, true);
is('JSON null payload → corrupt', parseStored('null').corrupt === true, true);

/* ------------------------------------ parseStored schema version (issue #31c) */

describe('parseStored (schema version)');
// A backup written by a NEWER build is loaded best-effort but flagged, so the app can warn
// before an edit here silently drops fields this build doesn't understand.
is('newer schemaVersion → flagged', parseStored(JSON.stringify({ schemaVersion: SCHEMA_VERSION + 1, characters: [{ name: 'A' }] })).fromNewerVersion, true);
is('newer backup still loads best-effort', parseStored(JSON.stringify({ schemaVersion: SCHEMA_VERSION + 1, characters: [{ name: 'A' }] })).characters[0].name, 'A');
is('newer backup is not corrupt', Boolean(parseStored(JSON.stringify({ schemaVersion: SCHEMA_VERSION + 1, characters: [] })).corrupt), false);
is('current schemaVersion → not flagged', Boolean(parseStored(JSON.stringify({ schemaVersion: SCHEMA_VERSION, characters: [] })).fromNewerVersion), false);
is('older schemaVersion → not flagged', Boolean(parseStored(JSON.stringify({ schemaVersion: SCHEMA_VERSION - 1, characters: [] })).fromNewerVersion), false);
is('missing schemaVersion → not flagged', Boolean(parseStored(JSON.stringify({ characters: [] })).fromNewerVersion), false);
is('bare array (no version) → not flagged', Boolean(parseStored(JSON.stringify([{ name: 'X' }])).fromNewerVersion), false);
is('garbage schemaVersion → not flagged', Boolean(parseStored(JSON.stringify({ schemaVersion: 'x', characters: [] })).fromNewerVersion), false);

/* -------------------------------------------- rules boundary cases */

describe('rules boundaries');
is('applyDamage negative amount → no change', rules.applyDamage({ max: 30, current: 20, temp: 5 }, -7), { max: 30, current: 20, temp: 5 });
is('applyDamage garbage amount → no change', rules.applyDamage({ max: 30, current: 20, temp: 0 }, 'x').current, 20);
is('applyDamage temp exactly equals dmg', rules.applyDamage({ max: 30, current: 20, temp: 7 }, 7), { max: 30, current: 20, temp: 0 });
is('applyHealing negative → no change', rules.applyHealing({ max: 30, current: 20, temp: 0 }, -5).current, 20);
is('applyHealing garbage → no change', rules.applyHealing({ max: 30, current: 20, temp: 0 }, 'x').current, 20);
is('applyHealing does not mutate input', (() => { const hp = { max: 30, current: 10, temp: 0 }; rules.applyHealing(hp, 5); return hp; })(), { max: 30, current: 10, temp: 0 });
is('proficiencyBonus garbage level → +2', rules.proficiencyBonus('abc'), 2);
is('initiative garbage bonus → dex mod only', rules.initiative({ abilities: { dex: 14 }, initiativeBonus: 'x' }), 2);
is('formatMod large negative', rules.formatMod(-10), '−10');
is('restoreHitDice garbage total → 0', rules.restoreHitDice([{ size: 'd8', total: 'x', remaining: 5 }])[0].remaining, 0);

/* -------------------------------------------- backup & install nudges (#32) */

describe('nudges');
{
  const DAY = 24 * 60 * 60 * 1000;
  const now = 100 * DAY; // fixed fake clock — the decisions take `now` as an input

  is('no characters → no backup nudge', shouldRemindBackup({ firstSeenAt: 1 }, now, false), false);
  is('empty meta (very first visit) → no nudge', shouldRemindBackup({}, now, true), false);
  is('fresh device inside the cadence → no nudge', shouldRemindBackup({ firstSeenAt: now - DAY }, now, true), false);
  is('never exported, quiet 15 days → nudge', shouldRemindBackup({ firstSeenAt: now - 15 * DAY }, now, true), true);
  is('exactly at the cadence boundary → not yet', shouldRemindBackup({ firstSeenAt: now - 14 * DAY }, now, true), false);
  is('recent export resets the clock', shouldRemindBackup({ firstSeenAt: now - 40 * DAY, lastBackupAt: now - DAY }, now, true), false);
  is('stale export → nudge', shouldRemindBackup({ firstSeenAt: 1, lastBackupAt: now - 15 * DAY }, now, true), true);
  is('active snooze wins over a stale export', shouldRemindBackup({ firstSeenAt: 1, lastBackupAt: now - 15 * DAY, backupSnoozedUntil: now + DAY }, now, true), false);
  is('expired snooze → nudge returns', shouldRemindBackup({ firstSeenAt: 1, lastBackupAt: now - 15 * DAY, backupSnoozedUntil: now - 1 }, now, true), true);

  // An anchor describes the past, so a future firstSeenAt from a skewed clock is
  // IGNORED, not floored to now. A lone future anchor yields "no anchor yet" (the
  // stateful recordFirstSeen re-stamps it on load); crucially it must not MASK a
  // valid older lastBackupAt, and an extreme value must not mute the reminder.
  is('lone future firstSeenAt → no valid anchor, no nudge', shouldRemindBackup({ firstSeenAt: now + 30 * DAY }, now, true), false);
  is('future firstSeenAt does NOT mask a stale valid backup', shouldRemindBackup({ firstSeenAt: now + 30 * DAY, lastBackupAt: now - 15 * DAY }, now, true), true);
  is('extreme future firstSeenAt is ignored, not muted', shouldRemindBackup({ firstSeenAt: 8.98e307, lastBackupAt: now - 15 * DAY }, now, true), true);
  is('once the clock passes a future firstSeenAt it counts normally', shouldRemindBackup({ firstSeenAt: now + 30 * DAY }, now + 45 * DAY, true), true);

  is('install: not iOS → no', shouldSuggestInstall({}, now, false, false, true), false);
  is('install: already installed → no', shouldSuggestInstall({}, now, true, true, true), false);
  is('install: no characters → no', shouldSuggestInstall({}, now, true, false, false), false);
  is('install: iOS browser with characters → yes', shouldSuggestInstall({}, now, true, false, true), true);
  is('install: active snooze → no', shouldSuggestInstall({ installSnoozedUntil: now + DAY }, now, true, false, true), false);
  is('install: expired snooze → returns', shouldSuggestInstall({ installSnoozedUntil: now - 1 }, now, true, false, true), true);
  // A snooze further out than its own cadence is a skewed-clock artifact — expired,
  // not honored, so a bad clock can suppress the nudge by at most one cadence.
  is('install: skewed-clock snooze (far future) → not muted', shouldSuggestInstall({ installSnoozedUntil: now + 5 * 365 * DAY }, now, true, false, true), true);
  is('backup: skewed-clock snooze (far future) → not muted', shouldRemindBackup({ firstSeenAt: 1, lastBackupAt: now - 15 * DAY, backupSnoozedUntil: now + 5 * 365 * DAY }, now, true), true);
  is('backup: snooze exactly one cadence out is honored', shouldRemindBackup({ firstSeenAt: 1, lastBackupAt: now - 15 * DAY, backupSnoozedUntil: now + 14 * DAY }, now, true), false);

  // Hand-edited state is an input class, not an error (same bar as normalizeCharacter).
  // A garbage timestamp must be DROPPED, not kept: kept, it would NaN-poison Math.max
  // and permanently kill the reminder; dropped, recordFirstSeen can re-stamp it.
  is('normalize: date-string timestamp is dropped', normalizeNudgeState({ firstSeenAt: '2026-01-01' }), {});
  is('normalize: negative and zero are dropped', normalizeNudgeState({ lastBackupAt: -5, firstSeenAt: 0 }), {});
  is('normalize: numeric string survives as a number', normalizeNudgeState({ firstSeenAt: '123' }), { firstSeenAt: 123 });
  is('normalize: valid fields pass, unknown keys are dropped', normalizeNudgeState({ firstSeenAt: 7, junk: true }), { firstSeenAt: 7 });
  is('normalize: null → {}', normalizeNudgeState(null), {});
  is('normalize: array → {}', normalizeNudgeState([1, 2]), {});
  is('poisoned meta no longer mutes a valid backup clock', shouldRemindBackup(normalizeNudgeState({ firstSeenAt: 'garbage', lastBackupAt: now - 15 * DAY }), now, true), true);
}

/* ---------------------------------------------------- normalizeLayout (#54) */

describe('normalizeLayout');
{
  const CARD_IDS = Object.keys(CARD_REGISTRY);
  const TAB_IDS = TAB_REGISTRY.map((t) => t.id);
  const JS_CARDS = CARD_IDS.filter((id) => CARD_REGISTRY[id].cost === 'js');

  // Every componentId across a layout, flattened in placement order.
  const placed = (layout) => layout.tabs.flatMap((tab) => tab.cards.map((c) => c.componentId));
  const count = (arr, x) => arr.filter((v) => v === x).length;

  // Corrupt / empty inputs all reconstruct the default — a layout is never unrecoverable.
  is('null → DEFAULT_LAYOUT', normalizeLayout(null), DEFAULT_LAYOUT);
  is('undefined → DEFAULT_LAYOUT', normalizeLayout(undefined), DEFAULT_LAYOUT);
  is('number → DEFAULT_LAYOUT', normalizeLayout(42), DEFAULT_LAYOUT);
  is('string → DEFAULT_LAYOUT', normalizeLayout('garbage'), DEFAULT_LAYOUT);
  is('object with junk tabs → DEFAULT_LAYOUT', normalizeLayout({ tabs: 'nope' }), DEFAULT_LAYOUT);
  is('empty array → DEFAULT_LAYOUT', normalizeLayout({ tabs: [] }), DEFAULT_LAYOUT);

  // The default is already normal.
  is('DEFAULT_LAYOUT is stamped v1', DEFAULT_LAYOUT.layoutSchemaVersion, LAYOUT_SCHEMA_VERSION);
  is('idempotent on default', normalizeLayout(DEFAULT_LAYOUT), DEFAULT_LAYOUT);

  // Full coverage: all 5 tabs and all 8 cards, each card exactly once, whatever the input.
  const fromEmpty = normalizeLayout({ tabs: [] });
  is('empty input restores all tabs', tabIds(fromEmpty), TAB_IDS);
  is('empty input places every card once', placed(fromEmpty).sort(), [...CARD_IDS].sort());

  // Anti-crash guarantee: an input that names every tab but places NO cards must still end
  // with every cost:'js' host card present exactly once (else render.js dereferences null).
  const noCards = normalizeLayout({ tabs: TAB_IDS.map((id) => ({ id, cards: [] })) });
  is('js host cards all present when input omits every card',
    JS_CARDS.every((id) => count(placed(noCards), id) === 1), true);
  is('omitted cards land at their home tab',
    cardsOf(noCards, 'combat'), CARD_IDS.filter((id) => CARD_REGISTRY[id].home === 'combat'));

  // #69: a layout saved BEFORE a card existed must gain it, at its home tab — this is the
  // whole reason adding a card needs no character migration. Simulated by dropping one.
  const preProficiencies = {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    tabs: TAB_IDS.map((id) => ({
      id,
      cards: CARD_IDS.filter((c) => CARD_REGISTRY[c].home === id && c !== 'proficiencies')
        .map((componentId) => ({ componentId })),
    })),
  };
  is('a card absent from a saved layout is re-injected',
    cardsOf(normalizeLayout(preProficiencies), 'character').includes('proficiencies'), true);
  is('re-injection does not duplicate it',
    count(placed(normalizeLayout(preProficiencies)), 'proficiencies'), 1);

  // Idempotence + JSON round-trip on a non-trivial (reordered, partial) layout.
  const partial = {
    layoutSchemaVersion: 1,
    tabs: [
      { id: 'gear', label: 'Loot', cards: [{ componentId: 'features' }] },
      { id: 'combat', cards: [{ componentId: 'attacks' }, { componentId: 'combat' }] },
    ],
  };
  const norm = normalizeLayout(partial);
  is('partial: only the input tabs are kept (missing NOT restored)',
    tabIds(norm), ['gear', 'combat']);
  is('partial: custom tab label preserved', norm.tabs[0].label, 'Loot');
  is('partial: within-tab card order honored (attacks before combat)',
    cardsOf(norm, 'combat'), ['attacks', 'combat']);
  is('partial: every card still present exactly once',
    placed(norm).slice().sort(), [...CARD_IDS].sort());
  is('idempotent on a partial layout', normalizeLayout(norm), norm);
  is('JSON round-trips unchanged', normalizeLayout(JSON.parse(JSON.stringify(norm))), norm);

  // Unknown COMPONENT ids are dropped; a non-registry TAB id is now KEPT (a user-created
  // tab — Tab CRUD, #54). Either way every card still lands exactly once.
  const stale = normalizeLayout({
    tabs: [
      { id: 'combat', cards: [{ componentId: 'combat' }, { componentId: 'ghost-card' }] },
      { id: 'my-tab', label: 'My Tab', cards: [{ componentId: 'attacks' }] },
    ],
  });
  is('unknown componentId dropped', placed(stale).includes('ghost-card'), false);
  is('user-created tab id is kept', tabIds(stale).includes('my-tab'), true);
  is('user tab keeps its card', cardsOf(stale, 'my-tab'), ['attacks']);
  is('every card still placed exactly once (with a user tab)',
    placed(stale).slice().sort(), [...CARD_IDS].sort());

  // Tab-set is input-driven now, never registry-whitelisted or floor-restored above 1.
  {
    const oneTab = normalizeLayout({ tabs: [{ id: 'combat', cards: [{ componentId: 'combat' }] }] });
    is('a single-tab layout stays single-tab (no phantom tabs)', tabIds(oneTab), ['combat']);
    is('every card re-homes onto the surviving tab',
      placed(oneTab).slice().sort(), [...CARD_IDS].sort());
    is('js hosts still all present on the lone tab',
      JS_CARDS.every((id) => count(placed(oneTab), id) === 1), true);

    is('tabs with no usable id → DEFAULT',
      normalizeLayout({ tabs: [{ label: 'x' }, { id: '' }] }), DEFAULT_LAYOUT);

    const noGear = normalizeLayout({ tabs: [{ id: 'combat', cards: [] }, { id: 'spells', cards: [] }] });
    is('a card whose home tab is gone re-homes to the first tab',
      cardsOf(noGear, 'combat').includes('inventory'), true);
  }

  // A duplicated card collapses to a single placement (keep first).
  const dup = normalizeLayout({
    tabs: [
      { id: 'combat', cards: [{ componentId: 'combat' }, { componentId: 'combat' }] },
      { id: 'gear', cards: [{ componentId: 'combat' }] },
    ],
  });
  is('duplicate componentId collapses to one', count(placed(dup), 'combat'), 1);

  // Bare-string card entries (hand-edited) are tolerated and coerced, in order (the rest of
  // the single tab's cards are the re-homed remainder).
  const strings = normalizeLayout({ tabs: [{ id: 'combat', cards: ['attacks', 'combat'] }] });
  is('string card entries coerced to { componentId }',
    cardsOf(strings, 'combat').slice(0, 2), ['attacks', 'combat']);

  // Version handling: an old/absent version normalizes forward to the current stamp.
  is('absent version stamped forward',
    normalizeLayout({ tabs: [] }).layoutSchemaVersion, LAYOUT_SCHEMA_VERSION);
  is('old version stamped forward',
    normalizeLayout({ layoutSchemaVersion: 0, tabs: [] }).layoutSchemaVersion, LAYOUT_SCHEMA_VERSION);
}

/* ----------------------------------------------------- moveCard / resetTabCards (#54) */

describe('moveCard');
{
  const cardsIn = (layout, tabId) => cardsOf(layout, tabId);

  // Derived, not named. #75 reordering the combat defaults already cost this suite a false
  // failure once — "a deliberate defaults change read as a moveObject bug" — and #164 moved three
  // cards between tabs, which would have done it again. Pick whichever tab currently starts with
  // at least two cards and swap its first two; the assertion is about moveCard, not about which
  // cards happen to live together today.
  const TWO = TAB_REGISTRY.map((t) => t.id).find((id) => cardsOf(DEFAULT_LAYOUT, id).length >= 2);
  const PAIR = cardsOf(DEFAULT_LAYOUT, TWO);
  const SWAPPED = [PAIR[1], PAIR[0], ...PAIR.slice(2)];
  is('a tab with two or more cards exists to test with', PAIR.length >= 2, true);

  is('move down: first → second', cardsIn(moveCard(DEFAULT_LAYOUT, TWO, 0, 1), TWO), SWAPPED);
  is('move up: second → first', cardsIn(moveCard(DEFAULT_LAYOUT, TWO, 1, 0), TWO), SWAPPED);

  // Clamps to a no-op at both ends (the ↑/↓ buttons call this with fromIndex ± 1).
  is('move up past top is a no-op', cardsIn(moveCard(DEFAULT_LAYOUT, TWO, 0, -1), TWO), PAIR);
  is('move down past bottom is a no-op',
    cardsIn(moveCard(DEFAULT_LAYOUT, TWO, PAIR.length - 1, PAIR.length), TWO), PAIR);

  // Out-of-range fromIndex and unknown tab are no-ops.
  is('out-of-range fromIndex → unchanged', moveCard(DEFAULT_LAYOUT, TWO, 99, 0), DEFAULT_LAYOUT);
  is('unknown tab → unchanged', moveCard(DEFAULT_LAYOUT, 'nope', 0, 1), DEFAULT_LAYOUT);

  // Other tabs are untouched by a move.
  is('other tabs unchanged when one tab moves',
    TAB_REGISTRY.filter((t) => t.id !== TWO)
      .every((t) => JSON.stringify(cardsIn(moveCard(DEFAULT_LAYOUT, TWO, 0, 1), t.id))
        === JSON.stringify(cardsOf(DEFAULT_LAYOUT, t.id))),
    true);

  // Immutability: the input layout is never mutated.
  {
    const before = JSON.stringify(DEFAULT_LAYOUT);
    moveCard(DEFAULT_LAYOUT, 'gear', 0, 1);
    is('input layout not mutated', JSON.stringify(DEFAULT_LAYOUT), before);
  }

  // A moved layout is still normal (idempotent under normalizeLayout).
  {
    const moved = moveCard(DEFAULT_LAYOUT, 'combat', 0, 1);
    is('moved layout survives normalize unchanged', normalizeLayout(moved), moved);
  }
}

describe('moveCardToTab');
{
  const CARD_IDS = Object.keys(CARD_REGISTRY);
  const placed = (layout) => layout.tabs.flatMap((tab) => tab.cards.map((c) => c.componentId));

  // Send attacks (Combat) → Spells; it leaves the source and lands at the destination end.
  const moved = moveCardToTab(DEFAULT_LAYOUT, 'attacks', 'spells');
  is('card removed from source tab', cardsOf(moved, 'combat'), ['combat']);
  // The Spells tab holds three cards since #141 (Spellcasting → Spell Slots → Spells), so "the
  // destination end" is now genuinely an end rather than the second of two positions.
  is('card appended to destination end', cardsOf(moved, 'spells'), ['spellcasting', 'spellslots', 'spells', 'attacks']);
  {
    // Neither the source nor the destination, derived — `attacks` moved tabs in #164, and naming
    // a bystander tab here broke the moment the card under test lived on it.
    const from = TAB_REGISTRY.map((t) => t.id).find((id) => cardsOf(DEFAULT_LAYOUT, id).includes('attacks'));
    const bystander = TAB_REGISTRY.map((t) => t.id).find((id) => id !== from && id !== 'spells');
    is('other tabs untouched', cardsOf(moved, bystander), cardsOf(DEFAULT_LAYOUT, bystander));
  }

  // Invariant: still exactly one of every card after a cross-tab move.
  is('every card still placed exactly once', placed(moved).slice().sort(), [...CARD_IDS].sort());

  // No-ops: same tab, unknown card, unknown destination.
  is('same-tab target is a no-op', moveCardToTab(DEFAULT_LAYOUT, 'combat', 'combat'), DEFAULT_LAYOUT);
  is('unknown card is a no-op', moveCardToTab(DEFAULT_LAYOUT, 'ghost', 'spells'), DEFAULT_LAYOUT);
  is('unknown destination is a no-op', moveCardToTab(DEFAULT_LAYOUT, 'attacks', 'nope'), DEFAULT_LAYOUT);

  // Immutability + a moved layout is still normal.
  {
    const before = JSON.stringify(DEFAULT_LAYOUT);
    moveCardToTab(DEFAULT_LAYOUT, 'attacks', 'spells');
    is('input layout not mutated', JSON.stringify(DEFAULT_LAYOUT), before);
  }
  is('moved-across-tabs layout survives normalize unchanged', normalizeLayout(moved), moved);

  // A card can be moved off its home tab and the tab left empty without a re-home.
  const empties = moveCardToTab(DEFAULT_LAYOUT, 'abilities', 'combat');
  is('source tab may be left empty', cardsOf(empties, 'abilities'), []);
  is('empty-source layout still normal (no phantom re-home)', normalizeLayout(empties), empties);

  // Moving the objectified Combat card carries its objects along (no silent reset).
  const tweaked = renameCard(moveObject(DEFAULT_LAYOUT, 'combat', 0, 5), 'combat', 'War');
  const combatMoved = moveCardToTab(tweaked, 'combat', 'character');
  const combatCard = (layout) => layout.tabs.flatMap((t) => t.cards).find((c) => c.componentId === 'combat');
  // Count from the registry, not a literal — adding a tile (#78) shouldn't fail an
  // assertion about card moves that has nothing to say about how many objects there are.
  is('moved card keeps its objects', combatCard(combatMoved).objects.length, OBJECT_ORDER.combat.length);
  is('moved card keeps its reordered object state',
    combatCard(combatMoved).objects.map((o) => o.componentId), combatCard(tweaked).objects.map((o) => o.componentId));
  is('moved card keeps its custom label', combatCard(combatMoved).label, 'War');
}

describe('renameCard (#54)');
{
  const card = (layout, id) => layout.tabs.flatMap((t) => t.cards).find((c) => c.componentId === id);

  is('default card has no label (uses registry default)', 'label' in card(DEFAULT_LAYOUT, 'combat'), false);
  is('renameCard sets a custom label', card(renameCard(DEFAULT_LAYOUT, 'combat', 'Fight!'), 'combat').label, 'Fight!');
  is('renameCard trims the label', card(renameCard(DEFAULT_LAYOUT, 'combat', '  Fight  '), 'combat').label, 'Fight');
  is('blank label clears the override', 'label' in card(renameCard(renameCard(DEFAULT_LAYOUT, 'combat', 'X'), 'combat', '  '), 'combat'), false);
  is('only the named card changes', 'label' in card(renameCard(DEFAULT_LAYOUT, 'combat', 'X'), 'attacks'), false);
  is('unknown card is a no-op', renameCard(DEFAULT_LAYOUT, 'ghost', 'X'), DEFAULT_LAYOUT);
  is('a custom label survives normalize', card(normalizeLayout(renameCard(DEFAULT_LAYOUT, 'notes', 'Log')), 'notes').label, 'Log');
  is('a renamed layout survives normalize unchanged',
    normalizeLayout(renameCard(DEFAULT_LAYOUT, 'combat', 'Fight')), renameCard(DEFAULT_LAYOUT, 'combat', 'Fight'));

  // Reconcile coerces a non-string / empty label away, never storing an empty override.
  const junk = normalizeLayout({ tabs: [{ id: 'character', cards: [{ componentId: 'notes', label: '   ' }] }] });
  is('a whitespace-only stored label is dropped', 'label' in card(junk, 'notes'), false);

  {
    const before = JSON.stringify(DEFAULT_LAYOUT);
    renameCard(DEFAULT_LAYOUT, 'combat', 'X');
    is('renameCard never mutates the input', JSON.stringify(DEFAULT_LAYOUT), before);
  }
}

/* ------------------------------------------------- tab CRUD (#54 Phase 4b) */

describe('addTab / removeTab / renameTab / moveTab');
{
  const CARD_IDS = Object.keys(CARD_REGISTRY);
  const placed = (layout) => layout.tabs.flatMap((tab) => tab.cards.map((c) => c.componentId));

  // addTab appends an empty tab; duplicate id is a no-op.
  const added = addTab(DEFAULT_LAYOUT, 'notes2', 'Session Notes');
  is('addTab appends the tab', tabIds(added), ['combat', 'abilities', 'spells', 'gear', 'character', 'notes2']);
  is('new tab is empty', cardsOf(added, 'notes2'), []);
  is('new tab carries its label', added.tabs[5].label, 'Session Notes');
  is('addTab with an existing id is a no-op', addTab(DEFAULT_LAYOUT, 'combat', 'x'), DEFAULT_LAYOUT);
  is('addTab with a blank id is a no-op', addTab(DEFAULT_LAYOUT, '', 'x'), DEFAULT_LAYOUT);

  // removeTab: its cards move to the first REMAINING tab; last tab can't be removed.
  const removedGear = removeTab(DEFAULT_LAYOUT, 'gear');
  is('removeTab drops the tab', tabIds(removedGear).includes('gear'), false);
  is('its cards move to the first remaining tab, appended in order',
    cardsOf(removedGear, 'combat'),
    [...cardsOf(DEFAULT_LAYOUT, 'combat'), ...cardsOf(DEFAULT_LAYOUT, 'gear')]);
  is('every card still placed exactly once after removal',
    placed(removedGear).slice().sort(), [...CARD_IDS].sort());

  // Removing the first tab sends its cards to the new first tab.
  const removedCombat = removeTab(DEFAULT_LAYOUT, 'combat');
  is('removing the first tab: cards go to the new first (abilities)',
    cardsOf(removedCombat, 'abilities').slice(0, 2), ['abilities', 'combat']);

  is('unknown tab removal is a no-op', removeTab(DEFAULT_LAYOUT, 'nope'), DEFAULT_LAYOUT);
  {
    const one = { layoutSchemaVersion: 1, tabs: [{ id: 'only', label: 'Only', cards: [] }] };
    is('cannot remove the last tab', removeTab(one, 'only'), one);
  }

  // renameTab; blank keeps the current label.
  is('renameTab sets the label', renameTab(DEFAULT_LAYOUT, 'combat', 'Fight').tabs[0].label, 'Fight');
  is('renameTab blank keeps current', renameTab(DEFAULT_LAYOUT, 'combat', '   ').tabs[0].label,
    TAB_REGISTRY.find((t) => t.id === 'combat').label);

  // moveTab reorders by ±1, clamped.
  is('moveTab down', tabIds(moveTab(DEFAULT_LAYOUT, 'combat', 1)),
    ['abilities', 'combat', 'spells', 'gear', 'character']);
  is('moveTab up', tabIds(moveTab(DEFAULT_LAYOUT, 'abilities', -1)),
    ['abilities', 'combat', 'spells', 'gear', 'character']);
  is('moveTab past the top is a no-op', moveTab(DEFAULT_LAYOUT, 'combat', -1), DEFAULT_LAYOUT);
  is('moveTab past the bottom is a no-op', moveTab(DEFAULT_LAYOUT, 'character', 1), DEFAULT_LAYOUT);

  // Immutability + still-normal after each op.
  {
    const before = JSON.stringify(DEFAULT_LAYOUT);
    addTab(DEFAULT_LAYOUT, 'z', 'Z'); removeTab(DEFAULT_LAYOUT, 'gear');
    renameTab(DEFAULT_LAYOUT, 'combat', 'X'); moveTab(DEFAULT_LAYOUT, 'combat', 1);
    is('tab mutators never mutate the input', JSON.stringify(DEFAULT_LAYOUT), before);
  }
  is('a layout with a user tab survives normalize unchanged', normalizeLayout(added), added);
  is('a post-removal layout survives normalize unchanged', normalizeLayout(removedGear), removedGear);
}

/* ------------------------------------------ normalizeLayout: objects (#54 Phase 5) */

describe('normalizeLayout: objects');
{
  const COMBAT_OBJS = OBJECT_ORDER.combat;
  const JS_OBJS = COMBAT_OBJS.filter((id) => OBJECT_REGISTRY[id].cost === 'js');
  const card = (layout, id) => layout.tabs.flatMap((t) => t.cards).find((c) => c.componentId === id);
  const objIds = (layout) => card(layout, 'combat').objects.map((o) => o.componentId);
  const objCount = (layout, id) => card(layout, 'combat').objects.filter((o) => o.componentId === id).length;

  const objSpan = (layout, id) => card(layout, 'combat').objects.find((o) => o.componentId === id).span;

  is('default combat carries all 13 objects in order', objIds(DEFAULT_LAYOUT), COMBAT_OBJS);
  // #78: a layout saved before the Concentration tile existed must gain it, same backfill the
  // features card relies on below — otherwise the tile renders but arrange mode can't see it.
  is('a pre-#78 combat card gains the concentration object', objIds(normalizeLayout({
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    tabs: [{ id: 'combat', cards: [{ componentId: 'combat', objects: COMBAT_OBJS.filter((id) => id !== 'concentration') }] }],
  })).includes('concentration'), true);
  // #140: the same backfill for the Resources tile, and the one that matters most for it —
  // every player already has a saved layout, so if normalizeCard did not append the new object
  // the tile would render but arrange mode could neither move nor hide it.
  {
    const pre140 = normalizeLayout({
      layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
      tabs: [{ id: 'combat', cards: [{ componentId: 'combat', objects: COMBAT_OBJS.filter((id) => id !== 'resources') }] }],
    });
    is('a pre-#140 combat card gains the resources object', objIds(pre140).includes('resources'), true);
    // Appended, not inserted at its registry index: the saved arrangement is the player's, and
    // reconciliation adds to the end of it rather than reshuffling tiles they placed by hand.
    is('the backfilled resources object lands last', objIds(pre140).at(-1), 'resources');
    is('the backfilled object is visible and full-span',
      card(pre140, 'combat').objects.find((o) => o.componentId === 'resources'),
      { componentId: 'resources', hidden: false, span: SPAN_MAX, height: HEIGHT_MIN });
    // Backfill must be exactly-once, or a second normalize (every load does one) duplicates it.
    is('backfill is idempotent', objCount(normalizeLayout(pre140), 'resources'), 1);
  }
  is('resources defaults to the full row', objSpan(DEFAULT_LAYOUT, 'resources'), SPAN_MAX);
  // cost:'js' is the safety oracle: renderRows dereferences #resources with no null check, so
  // arrange mode must never be allowed to detach this tile.
  is('resources is a cost:js object', OBJECT_REGISTRY.resources.cost, 'js');
  is('default objects all visible', card(DEFAULT_LAYOUT, 'combat').objects.every((o) => o.hidden === false), true);
  is('a non-objectified card (attacks) has no objects field', 'objects' in card(DEFAULT_LAYOUT, 'attacks'), false);

  // #67 objectifies a SECOND card. The arrange machinery is registry-driven, so this is the
  // test that it generalises past Combat rather than being hardcoded to it.
  const featCard = (layout) => layout.tabs.flatMap((t) => t.cards).find((c) => c.componentId === 'features');
  const featObjIds = (layout) => featCard(layout).objects.map((o) => o.componentId);
  is('features card is objectified', featObjIds(DEFAULT_LAYOUT), ['features', 'feats']);
  is('features objects default to full span',
    featCard(DEFAULT_LAYOUT).objects.every((o) => o.span === SPAN_MAX), true);
  // A layout saved before #67 has a features card with NO objects array — both must appear.
  const preObjects = normalizeLayout({
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    tabs: [{ id: 'gear', cards: [{ componentId: 'features' }] }],
  });
  is('a pre-#67 features card gains both objects', featObjIds(preObjects), ['features', 'feats']);
  is('an object belonging to another card is rejected', featObjIds(normalizeLayout({
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    tabs: [{ id: 'gear', cards: [{ componentId: 'features', objects: [{ componentId: 'exhaustion' }, { componentId: 'feats' }] }] }],
  })), ['feats', 'features']);

  // Span (#54 Phase 6, rescaled to twelfths in item 1): every object carries its registry
  // default; the small vitals are a quarter of the row, HP and the status blocks the whole of
  // it — reproducing today's layout.
  const objHeight = (layout, id) => card(layout, 'combat').objects.find((o) => o.componentId === id).height;
  is('default span comes from the registry', objSpan(DEFAULT_LAYOUT, 'hp'), OBJECT_REGISTRY.hp.defaultSpan);
  is('a small vital defaults to a quarter row', objSpan(DEFAULT_LAYOUT, 'pb'), GRID_COLUMNS / 4);
  // #75 widened AC to half a row, reasoning that span is how the grid says "this one matters
  // more". #164 narrowed it back to a quarter, from a layout that had actually been played with:
  // AC now LEADS the card instead of sitting seventh, and leading a line of four equal quarters
  // weights it at least as well as double width did below the fold. Still asserted by name, for
  // the same reason #75 did it — a silent change to the weighting should fail here.
  is('AC defaults to a quarter row (#164, was half in #75)', objSpan(DEFAULT_LAYOUT, 'ac'), GRID_COLUMNS / 4);
  is('a status block defaults to full', objSpan(DEFAULT_LAYOUT, 'exhaustion'), SPAN_MAX);
  is('every default span is within the grid', card(DEFAULT_LAYOUT, 'combat').objects
    .every((o) => Number.isInteger(o.span) && o.span >= SPAN_MIN && o.span <= SPAN_MAX), true);
  // Height used to be opt-in — nothing shipped with one, every tile was as tall as its contents.
  // #164 gave it the same contract as span, because the shipped default could express order,
  // width and naming but not height, so the arrangement the app ships with could not be the one
  // anyone actually plays with.
  is('default height comes from the registry',
    card(DEFAULT_LAYOUT, 'combat').objects
      .every((o) => o.height === (OBJECT_REGISTRY[o.componentId].defaultHeight ?? HEIGHT_MIN)), true);
  is('every default height is in range or means content-height',
    card(DEFAULT_LAYOUT, 'combat').objects
      .every((o) => o.height === HEIGHT_MIN || (o.height >= HEIGHT_SET_MIN && o.height <= HEIGHT_MAX)), true);
  // The #164 shape, asserted as bands rather than per tile: the four numbers you only READ are
  // fixed and short, the three you SPEND are fixed and taller, and every list stays
  // content-height — a fixed height on a list would clip rows the player added.
  is('the four read-only numbers are fixed and short',
    ['pb', 'ac', 'initiative', 'speed'].map((id) => objHeight(DEFAULT_LAYOUT, id)), [5, 5, 5, 5]);
  is('the spend/toggle band plus HP is fixed and taller',
    ['heroic', 'rest', 'concentration', 'hp'].map((id) => objHeight(DEFAULT_LAYOUT, id)), [7, 7, 7, 7]);
  is('every row-list tile stays content-height',
    ['resources', 'conditions', 'hitdice', 'deathsaves', 'exhaustion']
      .map((id) => objHeight(DEFAULT_LAYOUT, id)), [0, 0, 0, 0, 0]);

  // Reconcile: unknown dropped, duplicate collapsed, bare-string coerced, hidden preserved,
  // and every registered object present exactly once (js hosts included — anti-crash).
  // Version-less, so it also takes the v1 span branch — see the migration group below.
  const messy = normalizeLayout({
    tabs: [{ id: 'combat', cards: [{ componentId: 'combat', objects: [
      { componentId: 'ac', hidden: true, span: 2 },
      { componentId: 'ghost-obj' },
      { componentId: 'ac' },
      { componentId: 'speed', span: 'huge' },
      'exhaustion',
    ] }] }],
  });
  is('unknown object dropped', objIds(messy).includes('ghost-obj'), false);
  is('duplicate object collapses to one', objCount(messy, 'ac'), 1);
  is('kept object order honored (ac, speed, exhaustion first)', objIds(messy).slice(0, 3), ['ac', 'speed', 'exhaustion']);
  is('hidden flag preserved', card(messy, 'combat').objects.find((o) => o.componentId === 'ac').hidden, true);
  is('a v1 span is rescaled, not dropped', objSpan(messy, 'ac'), 6);
  is('invalid span coerced to registry default', objSpan(messy, 'speed'), OBJECT_REGISTRY['speed'].defaultSpan);
  is('a missing height falls back to the registry default (#164)',
    objHeight(messy, 'ac'), OBJECT_REGISTRY.ac.defaultHeight);

  // Height reconciliation, same contract as span: valid kept, junk and out-of-range clamped
  // rather than rejected, so a hand-edited file can never produce a broken tile.
  const heights = normalizeLayout({
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    tabs: [{ id: 'combat', cards: [{ componentId: 'combat', objects: [
      { componentId: 'ac', height: 5 },
      { componentId: 'speed', height: 'tall' },
      { componentId: 'pb', height: 999 },
      { componentId: 'heroic', height: -4 },
      { componentId: 'rest', height: 2.6 },
    ] }] }],
  });
  is('a valid height is preserved', objHeight(heights, 'ac'), 5);
  is('junk height falls back to the registry default',
    objHeight(heights, 'speed'), OBJECT_REGISTRY.speed.defaultHeight);
  is('height above the maximum clamps', objHeight(heights, 'pb'), HEIGHT_MAX);
  is('negative height clamps to none', objHeight(heights, 'heroic'), HEIGHT_MIN);
  is('a fractional height rounds to a step', objHeight(heights, 'rest'), 3);

  // Object label (#54): custom title reconciled like the card's; default objects carry none.
  is('default object has no label', 'label' in card(DEFAULT_LAYOUT, 'combat').objects[0], false);
  const labelled = normalizeLayout({
    tabs: [{ id: 'combat', cards: [{ componentId: 'combat', objects: [
      { componentId: 'ac', label: '  Armor  ' },
      { componentId: 'speed', label: '   ' },
    ] }] }],
  });
  const obj = (layout, id) => card(layout, 'combat').objects.find((o) => o.componentId === id);
  is('custom object label preserved (trimmed)', obj(labelled, 'ac').label, 'Armor');
  is('whitespace-only object label dropped', 'label' in obj(labelled, 'speed'), false);
  is('every registered object present exactly once', objIds(messy).slice().sort(), [...COMBAT_OBJS].sort());
  is('js-host objects all present (anti-crash, one level down)',
    JS_OBJS.every((id) => objCount(messy, id) === 1), true);

  is('idempotent with objects', normalizeLayout(messy), messy);
  is('JSON round-trips with objects', normalizeLayout(JSON.parse(JSON.stringify(messy))), messy);
}

describe('moveObject / toggleObjectHidden');
{
  const combat = (layout) => layout.tabs.flatMap((t) => t.cards).find((c) => c.componentId === 'combat');
  const objIds = (layout) => combat(layout).objects.map((o) => o.componentId);
  const hiddenOf = (layout, id) => combat(layout).objects.find((o) => o.componentId === id).hidden;

  // Registry-derived, not hardcoded: these assert that moveObject SWAPS the first two
  // objects, whatever they are. Naming them cost a false failure when #75 reordered the
  // combat defaults — a deliberate defaults change read as a moveObject bug.
  const [first, second] = OBJECT_ORDER.combat;
  is('move down: index 0 → 1', objIds(moveObject(DEFAULT_LAYOUT, 'combat', 0, 1)).slice(0, 2), [second, first]);
  is('move up: index 1 → 0', objIds(moveObject(DEFAULT_LAYOUT, 'combat', 1, 0)).slice(0, 2), [second, first]);
  is('clamp at top is a no-op', moveObject(DEFAULT_LAYOUT, 'combat', 0, -1), DEFAULT_LAYOUT);
  const lastObj = OBJECT_ORDER.combat.length - 1;   // registry-derived, see the note at 'moved card keeps its objects'
  is('clamp at bottom is a no-op', moveObject(DEFAULT_LAYOUT, 'combat', lastObj, lastObj + 1), DEFAULT_LAYOUT);
  is('out-of-range fromIndex is a no-op', moveObject(DEFAULT_LAYOUT, 'combat', 99, 0), DEFAULT_LAYOUT);
  is('unknown card is a no-op', moveObject(DEFAULT_LAYOUT, 'attacks', 0, 1), DEFAULT_LAYOUT);
  is('a moved-objects layout survives normalize unchanged',
    normalizeLayout(moveObject(DEFAULT_LAYOUT, 'combat', 0, 5)), moveObject(DEFAULT_LAYOUT, 'combat', 0, 5));

  // toggleObjectHidden flips exactly one, twice returns to start, unknown is a no-op.
  is('hidden starts false', hiddenOf(DEFAULT_LAYOUT, 'exhaustion'), false);
  const hid = toggleObjectHidden(DEFAULT_LAYOUT, 'combat', 'exhaustion');
  is('toggle hides it', hiddenOf(hid, 'exhaustion'), true);
  is('only that object is affected', hiddenOf(hid, 'hp'), false);
  is('toggle twice restores', toggleObjectHidden(hid, 'combat', 'exhaustion'), DEFAULT_LAYOUT);
  is('unknown object toggle is a no-op', toggleObjectHidden(DEFAULT_LAYOUT, 'combat', 'ghost'), DEFAULT_LAYOUT);
  is('a hidden JS-host object survives normalize (present-but-hidden)',
    hiddenOf(normalizeLayout(hid), 'exhaustion'), true);

  // Immutability.
  {
    const before = JSON.stringify(DEFAULT_LAYOUT);
    moveObject(DEFAULT_LAYOUT, 'combat', 0, 3);
    toggleObjectHidden(DEFAULT_LAYOUT, 'combat', 'ac');
    is('object mutators never mutate the input', JSON.stringify(DEFAULT_LAYOUT), before);
  }
}

describe('setObjectSpan / setObjectHeight (#54 Phase 6, sliders in item 1)');
{
  const combat = (layout) => layout.tabs.flatMap((t) => t.cards).find((c) => c.componentId === 'combat');
  const spanOf = (layout, id) => combat(layout).objects.find((o) => o.componentId === id).span;
  const heightOf = (layout, id) => combat(layout).objects.find((o) => o.componentId === id).height;

  // setObjectSpan sets one object's width, coerces junk to the registry default, no-ops elsewhere.
  is('sets a valid span', spanOf(setObjectSpan(DEFAULT_LAYOUT, 'combat', 'ac', SPAN_MAX), 'ac'), SPAN_MAX);
  is('sets an in-between span the old cycle could not reach',
    spanOf(setObjectSpan(DEFAULT_LAYOUT, 'combat', 'ac', 5), 'ac'), 5);
  is('only that object changes', spanOf(setObjectSpan(DEFAULT_LAYOUT, 'combat', 'ac', SPAN_MAX), 'hp'), OBJECT_REGISTRY.hp.defaultSpan);
  is('junk span coerced to registry default', spanOf(setObjectSpan(DEFAULT_LAYOUT, 'combat', 'ac', 'wat'), 'ac'), OBJECT_REGISTRY.ac.defaultSpan);
  // The floor is a touch target, not an aesthetic: one twelfth of a 390px card is ~22px.
  is('a span below the floor coerces rather than sticking',
    spanOf(setObjectSpan(DEFAULT_LAYOUT, 'combat', 'ac', 1), 'ac'), OBJECT_REGISTRY.ac.defaultSpan);
  is('a span past the grid coerces',
    spanOf(setObjectSpan(DEFAULT_LAYOUT, 'combat', 'ac', 13), 'ac'), OBJECT_REGISTRY.ac.defaultSpan);
  is('unknown object is a no-op', setObjectSpan(DEFAULT_LAYOUT, 'combat', 'ghost', 2), DEFAULT_LAYOUT);
  is('unknown card is a no-op', setObjectSpan(DEFAULT_LAYOUT, 'attacks', 'ac', 2), DEFAULT_LAYOUT);
  is('a resized layout survives normalize unchanged',
    normalizeLayout(setObjectSpan(DEFAULT_LAYOUT, 'combat', 'ac', 4)), setObjectSpan(DEFAULT_LAYOUT, 'combat', 'ac', 4));

  // Height clamps instead of coercing to a default: a slider reporting a value past either end
  // should land at that end, not jump back to whatever the registry says.
  is('sets a height', heightOf(setObjectHeight(DEFAULT_LAYOUT, 'combat', 'ac', 6), 'ac'), 6);
  is('0 clears the height', heightOf(setObjectHeight(setObjectHeight(DEFAULT_LAYOUT, 'combat', 'ac', 6), 'combat', 'ac', 0), 'ac'), HEIGHT_MIN);
  is('height past the top clamps to the top', heightOf(setObjectHeight(DEFAULT_LAYOUT, 'combat', 'ac', 99), 'ac'), HEIGHT_MAX);
  is('height below zero clamps to zero', heightOf(setObjectHeight(DEFAULT_LAYOUT, 'combat', 'ac', -3), 'ac'), HEIGHT_MIN);
  is('junk height falls back to the registry default',
    heightOf(setObjectHeight(DEFAULT_LAYOUT, 'combat', 'ac', 'tall'), 'ac'), OBJECT_REGISTRY.ac.defaultHeight);
  is('height leaves width alone', spanOf(setObjectHeight(DEFAULT_LAYOUT, 'combat', 'ac', 6), 'ac'), OBJECT_REGISTRY.ac.defaultSpan);
  is('unknown object is a no-op', setObjectHeight(DEFAULT_LAYOUT, 'combat', 'ghost', 6), DEFAULT_LAYOUT);
  is('a heightened layout survives normalize unchanged',
    normalizeLayout(setObjectHeight(DEFAULT_LAYOUT, 'combat', 'ac', 6)), setObjectHeight(DEFAULT_LAYOUT, 'combat', 'ac', 6));

  {
    const before = JSON.stringify(DEFAULT_LAYOUT);
    setObjectSpan(DEFAULT_LAYOUT, 'combat', 'ac', SPAN_MAX);
    setObjectHeight(DEFAULT_LAYOUT, 'combat', 'ac', 6);
    is('neither setter mutates the input', JSON.stringify(DEFAULT_LAYOUT), before);
  }
}

/*
 * The v1 → v2 span rescale. This is the first non-additive layout change, and the only one
 * where getting it wrong is silent: a v1 span read as v2 is out of range, so normalizeSpan
 * coerces it to the registry default and the player's arrangement is quietly reset to the
 * shipped one. Nothing throws, nothing warns, the layout is just gone.
 */
describe('layout migration: v1 spans → twelfths (item 1)');
{
  const v1 = (objects) => ({
    layoutSchemaVersion: 1,
    tabs: [{ id: 'combat', label: 'Combat', cards: [{ componentId: 'combat', objects }] }],
  });
  const spanOf = (layout, id) => layout.tabs.flatMap((t) => t.cards)
    .find((c) => c.componentId === 'combat').objects.find((o) => o.componentId === id).span;

  const migrated = normalizeLayout(v1([
    { componentId: 'pb', span: 1 },
    { componentId: 'ac', span: 2 },
    { componentId: 'hp', span: 'full' },
  ]));
  // A third of the grid each way: 1 → 3, 2 → 6, full → 12 puts every tile back at the same
  // pixel width it had under the four-column grid.
  is('v1 single track becomes a quarter row', spanOf(migrated, 'pb'), 3);
  is('v1 double track becomes half a row', spanOf(migrated, 'ac'), 6);
  is('v1 full becomes the whole row', spanOf(migrated, 'hp'), SPAN_MAX);
  is('the migrated layout reports the new version', migrated.layoutSchemaVersion, LAYOUT_SCHEMA_VERSION);
  // The claim is that the field is PRESENT and valid on a layout saved before it existed — not
  // that it is zero. Since #164 a v1 blob picks up the registry's default heights here, exactly
  // as it already picked up a registry default for any span it did not mention.
  is('migration adds a valid height to every object', migrated.tabs.flatMap((t) => t.cards)
    .find((c) => c.componentId === 'combat').objects
    .every((o) => Number.isInteger(o.height) && o.height >= HEIGHT_MIN && o.height <= HEIGHT_MAX), true);
  is('migration takes the height from the registry', migrated.tabs.flatMap((t) => t.cards)
    .find((c) => c.componentId === 'combat').objects
    .every((o) => o.height === (OBJECT_REGISTRY[o.componentId].defaultHeight ?? HEIGHT_MIN)), true);

  // A NON-default v1 arrangement is the case that matters: the defaults would survive being
  // dropped, because they'd be re-derived from the registry. A player's own widths would not.
  const custom = normalizeLayout(v1([{ componentId: 'pb', span: 'full' }, { componentId: 'hp', span: 1 }]));
  is('a player\'s own v1 widths survive', [spanOf(custom, 'pb'), spanOf(custom, 'hp')], [12, 3]);

  // Version 0 — a blob written before the version field, or one that lost it — still carries v1
  // spans, so it takes the same branch rather than being read as v2 and coerced away.
  is('a version-less layout is migrated too',
    spanOf(normalizeLayout({ tabs: v1([{ componentId: 'ac', span: 2 }]).tabs }), 'ac'), 6);

  // Idempotence: re-running the migration over an already-migrated layout must not rescale
  // twice. 3 and 6 are not v1 keys, so they pass through untouched — this is the assertion that
  // keeps that true if the mapping is ever edited.
  is('migrating twice changes nothing', normalizeLayout(migrated), migrated);
  is('a v2 layout is left alone', normalizeLayout(DEFAULT_LAYOUT), DEFAULT_LAYOUT);
}

describe('renameObject (#54)');
{
  const obj = (layout, id) => layout.tabs.flatMap((t) => t.cards).find((c) => c.componentId === 'combat')
    .objects.find((o) => o.componentId === id);

  is('renameObject sets a custom label', obj(renameObject(DEFAULT_LAYOUT, 'combat', 'ac', 'Armor'), 'ac').label, 'Armor');
  is('renameObject trims the label', obj(renameObject(DEFAULT_LAYOUT, 'combat', 'ac', '  Armor  '), 'ac').label, 'Armor');
  is('blank label clears the override',
    'label' in obj(renameObject(renameObject(DEFAULT_LAYOUT, 'combat', 'ac', 'X'), 'combat', 'ac', ' '), 'ac'), false);
  is('only the named object changes', 'label' in obj(renameObject(DEFAULT_LAYOUT, 'combat', 'ac', 'X'), 'speed'), false);
  is('rename keeps hidden + span + height intact', (() => {
    const o = obj(renameObject(setObjectHeight(DEFAULT_LAYOUT, 'combat', 'ac', 5), 'combat', 'ac', 'Armor'), 'ac');
    return o.hidden === false && o.span === OBJECT_REGISTRY.ac.defaultSpan && o.height === 5;
  })(), true);
  is('unknown object is a no-op', renameObject(DEFAULT_LAYOUT, 'combat', 'ghost', 'X'), DEFAULT_LAYOUT);
  is('unknown card is a no-op', renameObject(DEFAULT_LAYOUT, 'attacks', 'ac', 'X'), DEFAULT_LAYOUT);
  is('a renamed-object layout survives normalize unchanged',
    normalizeLayout(renameObject(DEFAULT_LAYOUT, 'combat', 'ac', 'Armor')), renameObject(DEFAULT_LAYOUT, 'combat', 'ac', 'Armor'));

  {
    const before = JSON.stringify(DEFAULT_LAYOUT);
    renameObject(DEFAULT_LAYOUT, 'combat', 'ac', 'X');
    is('renameObject never mutates the input', JSON.stringify(DEFAULT_LAYOUT), before);
  }
}

describe('the shipped default arrangement (#164)');
{
  /*
   * The shipped default is no longer a guess at a good arrangement — it IS one, exported
   * from a device that had been played with and baked into the registry. This block is the
   * fixture for that arrangement, so a later edit to TAB_REGISTRY / CARD_REGISTRY /
   * CARD_ORDER / OBJECT_REGISTRY / OBJECT_ORDER that changes what a new player sees has to
   * change it here too, deliberately, instead of drifting.
   *
   * Note what it does NOT pin: nothing here asserts a registry field directly. It asserts
   * the arrangement those fields are supposed to PRODUCE, which is the thing with a reason
   * behind it.
   */
  const TABS = [
    { id: 'combat', label: 'Status', cards: ['combat'] },
    { id: 'abilities', label: 'Abilities', cards: ['abilities'] },
    { id: 'spells', label: 'Spells', cards: ['spellcasting', 'spellslots', 'spells'] },
    { id: 'gear', label: 'Attacks', cards: ['attacks'] },
    { id: 'character', label: 'Character', cards: ['identity', 'proficiencies', 'features', 'inventory', 'notes'] },
  ];

  is('the tab set and their labels', DEFAULT_LAYOUT.tabs.map((t) => ({ id: t.id, label: t.label })),
    TABS.map((t) => ({ id: t.id, label: t.label })));
  is('every tab holds the right cards, in order',
    DEFAULT_LAYOUT.tabs.map((t) => t.cards.map((c) => c.componentId)), TABS.map((t) => t.cards));

  // Card titles that override the registry label are stored on the card; the rest read
  // through to CARD_REGISTRY, so a renamed card shows up as a changed label here either way.
  const cardTitle = (id) => {
    const c = DEFAULT_LAYOUT.tabs.flatMap((t) => t.cards).find((x) => x.componentId === id);
    return c.label ?? CARD_REGISTRY[id].label;
  };
  is('the Status card is named Status, not Combat', cardTitle('combat'), 'Status');
  is('the Abilities card names all three of its halves', cardTitle('abilities'), 'Abilities, Saves & Skills');
  is('Attacks has its own tab', DEFAULT_LAYOUT.tabs.find((t) => t.cards.some((c) => c.componentId === 'attacks')).label, 'Attacks');

  // id, span, height, the name the player sees. That last one is deliberately the EFFECTIVE
  // label, not the stored override: #164 put the renames in OBJECT_REGISTRY.label rather than as
  // per-tile overrides, so the shipped default stores no override at all and a player who renames
  // a tile is still overriding something. Asserting the stored field would have passed while
  // every tile showed its old name.
  const TILES = [
    ['pb', 3, 5, 'PB'],
    ['ac', 3, 5, 'AC'],
    ['initiative', 3, 5, 'INIT.'],
    ['speed', 3, 5, 'Speed'],
    ['heroic', 3, 7, 'Heroic Insp.'],
    ['rest', 6, 7, 'Rest'],
    ['concentration', 3, 7, 'Conc.'],
    ['hp', 12, 7, 'Hit Points'],
    ['resources', 12, 0, 'Class Resources'],
    ['conditions', 12, 0, 'Conditions'],
    ['hitdice', 12, 0, 'Hit Point Dice'],
    ['deathsaves', 12, 0, 'Death Saves'],
    ['exhaustion', 12, 0, 'Exhaustion'],
  ];
  const combatTiles = DEFAULT_LAYOUT.tabs.flatMap((t) => t.cards)
    .find((c) => c.componentId === 'combat').objects;
  is('the Status card tiles, in order with their widths, heights and names',
    combatTiles.map((o) => [o.componentId, o.span, o.height, o.label ?? OBJECT_REGISTRY[o.componentId].label]),
    TILES);
  is('the shipped default stores no per-tile name override',
    combatTiles.every((o) => o.label === undefined), true);
  is('no tile ships hidden', combatTiles.every((o) => o.hidden === false), true);

  // The laptop columns: fight | magic | reference. Abilities sits under Status and Attacks
  // because that is what balances the three (see DESKTOP_DEFAULT_COLUMNS).
  is('the laptop columns', DEFAULT_LAYOUT.desktop.columns,
    [['combat', 'gear', 'abilities'], ['spells'], ['character']]);

  // The arrangement has to survive its own file format, or it cannot be handed to anyone.
  is('the shipped default round-trips through an export',
    parseLayoutFile(serializeLayout(DEFAULT_LAYOUT, '2026-01-01')).layout, DEFAULT_LAYOUT);
}
describe('laptop columns');
{
  /*
   * A laptop used to pour every card into one balanced CSS multi-column flow, which cut tabs
   * apart and re-cut them whenever a card changed height. The columns are now data: which TABS
   * stand in which column. These hold the reconciliation (every tab in exactly one column, none
   * empty, at most DESKTOP_COLUMNS_MAX), the two mutators the arrange controls call, and the fold
   * a narrow window applies.
   */
  const TAB_IDS = TAB_REGISTRY.map((t) => t.id);
  const flat = (layout) => desktopColumns(layout).flat();
  const once = (layout) => {
    const ids = flat(layout);
    return ids.length === layout.tabs.length && layout.tabs.every((t) => ids.includes(t.id));
  };
  const tabsOnly = (ids) => ({ tabs: ids.map((id) => ({ id, label: id, cards: [] })) });

  is('the registry default names only registry tabs, each once',
    DESKTOP_DEFAULT_COLUMNS.flat().slice().sort(), [...TAB_IDS].sort());
  is('the default is within the cap', DESKTOP_DEFAULT_COLUMNS.length <= DESKTOP_COLUMNS_MAX, true);

  // Every layout saved before columns existed has no `desktop` at all: it must read as the default
  // columns, not as one long column (the very layout this replaces).
  const preColumns = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
  delete preColumns.desktop;
  is('a layout saved before columns reads as the default columns',
    normalizeLayout(preColumns).desktop.columns, DEFAULT_LAYOUT.desktop.columns);
  is('…and normalizing it twice changes nothing',
    normalizeLayout(normalizeLayout(preColumns)), normalizeLayout(preColumns));

  // No desktop field, but the tabs are the player's own: each unmentioned tab opens a column
  // until there are as many as the default, then joins the last.
  is('five custom tabs fall into three columns, not one',
    normalizeLayout(tabsOnly(['a', 'b', 'c', 'd', 'e'])).desktop.columns, [['a'], ['b'], ['c', 'd', 'e']]);
  is('a removed default tab leaves its column; an added one fills in',
    normalizeLayout(tabsOnly(['combat', 'abilities', 'spells', 'character', 'loot'])).desktop.columns,
    [['combat', 'abilities'], ['spells'], ['character', 'loot']]);
  is('one tab is one column', normalizeLayout(tabsOnly(['solo'])).desktop.columns, [['solo']]);

  // A desktop field that IS there is the player's: honoured, and a tab it misses goes to the foot
  // of the last column.
  const own = normalizeLayout({
    ...tabsOnly(['combat', 'abilities', 'spells', 'gear', 'character']),
    desktop: { columns: [['spells', 'combat'], ['character']] },
  });
  is('explicit columns are honoured, in order',
    own.desktop.columns.slice(0, 2).map((c) => c.slice(0, 2)), [['spells', 'combat'], ['character', 'abilities']]);
  is('tabs the columns do not mention join the last column, in tab order',
    own.desktop.columns, [['spells', 'combat'], ['character', 'abilities', 'gear']]);

  const junk = normalizeLayout({
    ...tabsOnly(['a', 'b', 'c']),
    desktop: { columns: [['a', 'a', 'ghost', 42, null], 'nope', [], ['b'], [' a ', 'c']] },
  });
  // ' a ' trims to 'a', already placed, so that column is just 'c'.
  is('junk: unknown, duplicate and non-string ids dropped; empty and non-array columns gone',
    junk.desktop.columns, [['a'], ['b'], ['c']]);
  is('junk: every tab still in exactly one column', once(junk), true);

  is('`columns: []` reads as absent, not as one column of everything',
    normalizeLayout({ ...tabsOnly(['combat', 'spells', 'character']), desktop: { columns: [] } }).desktop.columns,
    [['combat'], ['spells'], ['character']]);
  is('a desktop that is not an object reads as absent',
    normalizeLayout({ ...tabsOnly(['a', 'b']), desktop: 'wide' }).desktop.columns, [['a'], ['b']]);

  const wide = normalizeLayout({
    ...tabsOnly(['a', 'b', 'c', 'd', 'e', 'f']),
    desktop: { columns: [['a'], ['b'], ['c'], ['d'], ['e'], ['f']] },
  });
  is(`over the cap: ${DESKTOP_COLUMNS_MAX} columns, the overflow joins the last`,
    wide.desktop.columns, [['a'], ['b'], ['c'], ['d', 'e', 'f']]);

  // A column names a tab by the same sanitized id the tab list uses, or the two stop matching.
  const unsafe = normalizeLayout({
    tabs: [{ id: 'my tab', cards: [] }, { id: 'other', cards: [] }],
    desktop: { columns: [['other'], ['my tab']] },
  });
  is('an unsafe id in a column is sanitized like the tab\'s own', unsafe.desktop.columns, [['other'], ['my-tab']]);

  const explicitRound = JSON.parse(JSON.stringify(own));
  is('explicit columns JSON round-trip', normalizeLayout(explicitRound), own);

  // Tab CRUD keeps the columns honest without waiting for a reload.
  const added = addTab(DEFAULT_LAYOUT, 'loot', 'Loot');
  is('addTab puts the new tab at the foot of the last column',
    added.desktop.columns, [['combat', 'gear', 'abilities'], ['spells'], ['character', 'loot']]);
  const removed = removeTab(DEFAULT_LAYOUT, 'spells');
  is('removeTab takes the tab out, and the column it emptied goes',
    removed.desktop.columns, [['combat', 'gear', 'abilities'], ['character']]);
  is('moveTab (the phone order) leaves the laptop columns alone',
    moveTab(DEFAULT_LAYOUT, 'character', -1).desktop.columns, DEFAULT_LAYOUT.desktop.columns);
  is('renameTab leaves them alone too',
    renameTab(DEFAULT_LAYOUT, 'spells', 'Magic').desktop.columns, DEFAULT_LAYOUT.desktop.columns);

  // Where a tab stands, and which of its four buttons can act.
  is('position of Attacks', desktopPosition(DEFAULT_LAYOUT, 'gear'), {
    column: 0, index: 1, columnCount: 3, size: 3, left: true, right: true, up: true, down: true,
  });
  is('Spells is alone in the middle: across both ways, never up or down',
    desktopPosition(DEFAULT_LAYOUT, 'spells'), {
      column: 1, index: 0, columnCount: 3, size: 1, left: true, right: true, up: false, down: false,
    });
  is('Character, alone at the right edge, cannot open a column',
    desktopPosition(DEFAULT_LAYOUT, 'character').right, false);
  is('an unknown tab has no position', desktopPosition(DEFAULT_LAYOUT, 'ghost'), null);

  // Sideways: slides across at the same height.
  const across = moveTabColumn(DEFAULT_LAYOUT, 'gear', 1);
  is('Attacks right: into Spells at the same height',
    across.desktop.columns, [['combat', 'abilities'], ['spells', 'gear'], ['character']]);
  is('…and back left: home again, at its old height',
    moveTabColumn(across, 'gear', -1).desktop.columns, DEFAULT_LAYOUT.desktop.columns);
  is('the input layout is not mutated', DEFAULT_LAYOUT.desktop.columns, [['combat', 'gear', 'abilities'], ['spells'], ['character']]);
  is('a lone tab moved out empties its column, which goes',
    moveTabColumn(DEFAULT_LAYOUT, 'spells', 1).desktop.columns,
    [['combat', 'gear', 'abilities'], ['spells', 'character']]);
  is('past the left edge opens a column when the tab has company',
    moveTabColumn(DEFAULT_LAYOUT, 'abilities', -1).desktop.columns,
    [['abilities'], ['combat', 'gear'], ['spells'], ['character']]);
  const twoCols = moveTabColumn(DEFAULT_LAYOUT, 'spells', 1);
  is('past the right edge opens a column too',
    moveTabColumn(twoCols, 'character', 1).desktop.columns,
    [['combat', 'gear', 'abilities'], ['spells'], ['character']]);
  is('a lone tab at the edge does not move', moveTabColumn(DEFAULT_LAYOUT, 'character', 1), DEFAULT_LAYOUT);
  const four = moveTabColumn(DEFAULT_LAYOUT, 'abilities', -1);
  // `four` is at the cap. Walk Attacks to the right edge, where it has company but no room.
  const atEdge = moveTabColumn(moveTabColumn(four, 'gear', 1), 'gear', 1);
  is('at the cap: Attacks reached the last column with company',
    atEdge.desktop.columns, [['abilities'], ['combat'], ['spells'], ['character', 'gear']]);
  is('at the cap no new column opens', desktopPosition(atEdge, 'gear').right, false);
  is('…so the move is a no-op', moveTabColumn(atEdge, 'gear', 1), atEdge);
  is('an unknown tab is a no-op', moveTabColumn(DEFAULT_LAYOUT, 'ghost', 1), DEFAULT_LAYOUT);

  // `room`: a window with space for three never opens a fourth it would only stack under the third.
  is('room for three: Abilities cannot open a fourth column',
    desktopPosition(DEFAULT_LAYOUT, 'abilities', 3).left, false);
  is('…so ← at the edge is a no-op there', moveTabColumn(DEFAULT_LAYOUT, 'abilities', -1, 3), DEFAULT_LAYOUT);
  is('…while moving into an existing column still works with no room to spare',
    moveTabColumn(DEFAULT_LAYOUT, 'abilities', 1, 3).desktop.columns[1], ['spells', 'abilities']);
  is('room beyond the cap is the cap', desktopPosition(atEdge, 'gear', 99).right, false);
  is('garbage room reads as the cap', desktopPosition(DEFAULT_LAYOUT, 'abilities', 'lots').left, true);

  // Up and down, within the column.
  is('Abilities up: above Attacks',
    moveTabInColumn(DEFAULT_LAYOUT, 'abilities', -1).desktop.columns[0], ['combat', 'abilities', 'gear']);
  is('Status down: below Attacks',
    moveTabInColumn(DEFAULT_LAYOUT, 'combat', 1).desktop.columns[0], ['gear', 'combat', 'abilities']);
  is('up at the top is a no-op', moveTabInColumn(DEFAULT_LAYOUT, 'combat', -1), DEFAULT_LAYOUT);
  is('down at the foot is a no-op', moveTabInColumn(DEFAULT_LAYOUT, 'abilities', 1), DEFAULT_LAYOUT);
  is('every mutator keeps every tab exactly once',
    [across, four, moveTabInColumn(DEFAULT_LAYOUT, 'gear', 1), moveTabColumn(DEFAULT_LAYOUT, 'spells', -1)]
      .every((l) => once(l)), true);

  // A mutated layout is a normal one: saving and loading it changes nothing.
  is('a moved layout is already normal', normalizeLayout(JSON.parse(JSON.stringify(four))), four);

  // The fold: what a window narrower than the layout shows. Neighbours stack, from the right.
  const cols = [['a'], ['b'], ['c']];
  is('three columns in three', foldColumns(cols, 3), [['a'], ['b'], ['c']]);
  is('three in two: the second and third stack, the first stays itself', foldColumns(cols, 2), [['a'], ['b', 'c']]);
  is('three in one', foldColumns(cols, 1), [['a', 'b', 'c']]);
  is('four in three', foldColumns([['a'], ['b'], ['c'], ['d']], 3), [['a'], ['b'], ['c', 'd']]);
  is('four in two: two and two', foldColumns([['a'], ['b'], ['c'], ['d']], 2), [['a', 'b'], ['c', 'd']]);
  is('a column keeps its own order when it stacks', foldColumns([['a', 'x'], ['b', 'y'], ['c', 'z']], 2),
    [['a', 'x'], ['b', 'y', 'c', 'z']]);
  is('more room than columns: the columns are just wider', foldColumns([['a'], ['b']], 4), [['a'], ['b']]);
  is('garbage room reads as one column', foldColumns(cols, 'wide'), [['a', 'b', 'c']]);
  is('no columns, nothing to fold', foldColumns([], 3), []);
  const before = JSON.stringify(cols);
  foldColumns(cols, 2);
  is('folding does not mutate the input', JSON.stringify(cols), before);

  // They travel in the layout file, and an older file without them imports as the default.
  const exported = parseLayoutFile(serializeLayout(four, '2026-11-09'));
  is('columns survive an export and import', exported.layout.desktop.columns, four.desktop.columns);
  const oldFile = JSON.parse(serializeLayout(DEFAULT_LAYOUT, '2026-11-01'));
  delete oldFile.layout.desktop;
  is('a file saved before columns imports with the default columns',
    parseLayoutFile(JSON.stringify(oldFile)).layout.desktop.columns, DEFAULT_LAYOUT.desktop.columns);
}
describe('layout export / import (#162)');
{
  // A layout had no backup path: its own localStorage key, absent from every character export,
  // so a reinstall or a cleared site destroyed it and there was no way to move one between
  // devices. These assertions are mostly about REFUSAL, because the dangerous direction is an
  // import that succeeds when it should not: normalizeLayout answers "what is the nearest valid
  // layout to this?" and never "is this a layout?", so null, 42, 'garbage' and a character
  // backup all come back deep-equal to DEFAULT_LAYOUT (asserted in the normalizeLayout block
  // above). Fed to an importer that trusts it, that reads as a successful import while replacing
  // the player's arrangement with the shipped one.
  const D = '2026-10-03';
  const text = serializeLayout(DEFAULT_LAYOUT, D);
  const envelope = layoutExportEnvelope(DEFAULT_LAYOUT, D);

  is('envelope carries the kind discriminator', envelope.kind, LAYOUT_FILE_KIND);
  is('envelope carries the injected date', envelope.exportedAt, D);
  is('envelope nests the payload under `layout`', envelope.layout, DEFAULT_LAYOUT);
  is('envelope has no character-backup keys',
    [Object.hasOwn(envelope, 'characters'), Object.hasOwn(envelope, 'schemaVersion')], [false, false]);
  is('the payload keeps the ONE version field', envelope.layout.layoutSchemaVersion, LAYOUT_SCHEMA_VERSION);
  is('filename is distinct from a character backup', layoutFilename(D), `dnd-layout-${D}.json`);
  is('serialized text is pretty-printed', text.includes('\n  "kind"'), true);

  // --- the round trip, which is the whole point ------------------------------------------
  const back = parseLayoutFile(text);
  is('an exported layout re-imports', back.ok, true);
  is('an exported layout re-imports to the SAME layout', back.layout, DEFAULT_LAYOUT);
  is('a re-imported layout survives normalize unchanged', normalizeLayout(back.layout), back.layout);
  is('round trip reports nothing dropped or added', [back.droppedCards, back.addedCards], [[], []]);
  is('round trip counts the tabs', back.tabCount, DEFAULT_LAYOUT.tabs.length);
  is('round trip counts every card', back.cardCount, CARD_ORDER.length);

  {
    const before = JSON.stringify(DEFAULT_LAYOUT);
    serializeLayout(DEFAULT_LAYOUT, D);
    layoutExportEnvelope(DEFAULT_LAYOUT, D);
    parseLayoutFile(text);
    is('export/parse never mutate the input', JSON.stringify(DEFAULT_LAYOUT), before);
  }

  // --- refusal, in the order the parser checks ---------------------------------------------
  const fails = (label, input) => {
    const r = parseLayoutFile(input);
    is(`${label} -> refused`, r.ok === false, true);
    is(`${label} -> no layout handed back`, r.layout, undefined);
    is(`${label} -> says nothing changed`, /[Nn]othing has been changed/.test(r.error || ''), true);
    return r;
  };

  fails('empty string', '');
  fails('not JSON', '{ not valid json');
  fails('a non-string', 42);
  is('unparseable names the paste mistake',
    /valid JSON/.test(parseLayoutFile('nope').error), true);

  // The catastrophic case: a character backup must never read as a successful import. Both
  // shapes readImportFile accepts are covered — the envelope and a bare array.
  const charFile = JSON.stringify({ schemaVersion: 2, characters: [{ name: 'Aria' }] });
  const charBackup = fails('a character backup', charFile);
  is('a character backup is named as one', /character backup/.test(charBackup.error), true);
  is('a bare array is named as a character backup',
    /character backup/.test(parseLayoutFile('[]').error), true);
  // Proof the guard is load-bearing rather than belt-and-braces: the same bytes, handed to
  // normalizeLayout directly, come back as the shipped layout and look like a clean import.
  is('...and normalizeLayout alone would have accepted it',
    normalizeLayout(JSON.parse(charFile)), DEFAULT_LAYOUT);

  fails('no kind', JSON.stringify({ layout: DEFAULT_LAYOUT }));
  fails('wrong kind', JSON.stringify({ kind: 'something/else', layout: DEFAULT_LAYOUT }));
  fails('kind but no payload', JSON.stringify({ kind: LAYOUT_FILE_KIND }));
  fails('payload is an array', JSON.stringify({ kind: LAYOUT_FILE_KIND, layout: [] }));
  // The spread shape the nesting exists to make impossible: without `layout`, there is nothing
  // to normalize, so a dropped `kind` check cannot silently succeed.
  fails('a spread payload', JSON.stringify({ kind: LAYOUT_FILE_KIND, ...DEFAULT_LAYOUT }));

  // A newer format is REFUSED, not best-effort loaded — the opposite of the character path, and
  // deliberately: a character file may be the only copy of irreplaceable data, while a layout is
  // reconstructible and importing it overwrites an arrangement the player still has.
  const future = fails('a newer format', JSON.stringify({
    kind: LAYOUT_FILE_KIND,
    layout: { layoutSchemaVersion: LAYOUT_SCHEMA_VERSION + 1, tabs: [{ id: 'combat', cards: [] }] },
  }));
  is('a newer format names both versions',
    [future.error.includes(String(LAYOUT_SCHEMA_VERSION + 1)), future.error.includes(String(LAYOUT_SCHEMA_VERSION))],
    [true, true]);

  // The single most important guard: a payload with no usable tab normalizes to DEFAULT_LAYOUT,
  // so a successful import and a factory reset would be indistinguishable to the player.
  const noTabs = fails('no tabs', JSON.stringify({ kind: LAYOUT_FILE_KIND, layout: { tabs: [] } }));
  is('no tabs is named as such', /no tabs/.test(noTabs.error), true);
  fails('tabs is not an array', JSON.stringify({ kind: LAYOUT_FILE_KIND, layout: { tabs: 'nope' } }));
  fails('every tab id blank', JSON.stringify({
    kind: LAYOUT_FILE_KIND, layout: { tabs: [{ id: '   ' }, { id: '' }] },
  }));
  fails('every tab id unusable after sanitizing', JSON.stringify({
    kind: LAYOUT_FILE_KIND, layout: { tabs: [{ id: '***' }] },
  }));

  // --- an OLDER format still migrates, on the payload's own version field ------------------
  // The field has to travel with the payload and reach normalizeLayout on the same object: 2 is
  // a legal v2 span AND a v1 key, so a v2 layout read as v1 triples every narrowest tile.
  const v1 = parseLayoutFile(JSON.stringify({
    kind: LAYOUT_FILE_KIND,
    layout: {
      layoutSchemaVersion: 1,
      tabs: [{ id: 'combat', label: 'Combat', cards: [{ componentId: 'combat', objects: [{ componentId: 'ac', span: 2 }] }] }],
    },
  }));
  const span = (layout, id) => layout.tabs
    .flatMap((t) => t.cards).find((c) => c.componentId === 'combat').objects
    .find((o) => o.componentId === id).span;
  is('a v1 payload is accepted', v1.ok, true);
  is('a v1 span of 2 rescales to twelfths', span(v1.layout, 'ac'), 6);
  is('a v2 span of 2 is left alone', span(parseLayoutFile(JSON.stringify({
    kind: LAYOUT_FILE_KIND,
    layout: {
      layoutSchemaVersion: 2,
      tabs: [{ id: 'combat', cards: [{ componentId: 'combat', objects: [{ componentId: 'ac', span: 2 }] }] }],
    },
  })).layout, 'ac'), 2);

  // --- what the import silently changed, reported so it can be said out loud ---------------
  const partial = parseLayoutFile(JSON.stringify({
    kind: LAYOUT_FILE_KIND,
    layout: {
      layoutSchemaVersion: 2,
      tabs: [{ id: 'combat', label: 'Fight', cards: [{ componentId: 'combat' }, { componentId: 'bastion' }] }],
    },
  }));
  is('an unknown card is reported as dropped', partial.droppedCards, ['bastion']);
  is('cards the file omitted are reported as added',
    partial.addedCards, CARD_ORDER.filter((id) => id !== 'combat'));
  is('a dropped card really is gone', cardsOf(partial.layout, 'combat').includes('bastion'), false);
  is('a custom tab label survives the import', partial.layout.tabs[0].label, 'Fight');
  // Worth stating because it is the anti-crash invariant: an import can never add or remove a
  // card, so no cost:'js' host can go missing however hostile the file.
  is('every registry card is still placed exactly once', partial.cardCount, CARD_ORDER.length);

  is('summary names the counts',
    layoutImportSummary(back), `Layout imported: ${DEFAULT_LAYOUT.tabs.length} tabs, ${CARD_ORDER.length} cards.`);
  is('summary names a dropped card', /does not recognise was left out \(bastion\)/.test(layoutImportSummary(partial)), true);
  is('summary pluralises a single tab', /: 1 tab,/.test(layoutImportSummary(partial)), true);
  is('summary of a refusal is empty', layoutImportSummary(charBackup), '');

  // --- tab ids are sanitized, because an imported id reaches `#tab-<id>` ------------------
  // activateTab does querySelector('#tab-' + id): a space makes it a descendant selector that
  // matches nothing (every panel hidden — blank at 390px, silent pass at 1440px) and a quote
  // makes it invalid and throws, breaking normalizeLayout's own "never throws" promise.
  const dodgy = normalizeLayout({
    layoutSchemaVersion: 2,
    tabs: [{ id: 'my tab', label: 'Mine', cards: [] }, { id: 'a"b', cards: [] }],
  });
  is('a space in a tab id is substituted', tabIds(dodgy).includes('my-tab'), true);
  is('a quote in a tab id is substituted', tabIds(dodgy).includes('a-b'), true);
  is('no unsafe character survives',
    tabIds(dodgy).every((id) => /^[A-Za-z0-9_-]+$/.test(id)), true);
  is('the tab itself is kept, not dropped', dodgy.tabs[0].label, 'Mine');
  is('sanitizing is idempotent', normalizeLayout(dodgy), dodgy);
  is('ids differing only in unsafe characters collapse to one tab',
    tabIds(normalizeLayout({ tabs: [{ id: 'my tab' }, { id: 'my.tab' }] })), ['my-tab']);
  is('a tab label is stored trimmed',
    normalizeLayout({ tabs: [{ id: 'combat', label: '   Spaced   ' }] }).tabs[0].label, 'Spaced');
}

describe('spell list (#141)');
{
  // The list has existed in the model since before #9 hid its UI; what #141 adds is the five
  // detail fields and the grouping. `level` stays a NUMBER (the grouping keys off it) while
  // everything new is free text — the app does not know that V/S/M is a closed set.
  is('blank character starts with no spells', blankCharacter().spellcasting.spells, []);
  is('row template', ROW_TEMPLATES.spells(), {
    name: '', level: 0, prepared: false, alwaysPrepared: false,
    school: '', castingTime: '', range: '', duration: '', components: '', notes: '',
  });

  // The free ride: every spell saved before #141 has only name/level/prepared, and normalizeRow
  // builds from template keys, so the five new fields backfill to '' with no SCHEMA_VERSION
  // bump. This is the assertion that says the migration is a non-event.
  const old = normalizeCharacter({ spellcasting: { spells: [{ name: 'Shield', level: 1, prepared: true }] } });
  is('a pre-#141 spell keeps what it had', [old.spellcasting.spells[0].name, old.spellcasting.spells[0].level, old.spellcasting.spells[0].prepared],
    ['Shield', 1, true]);
  is('and backfills the new fields', [old.spellcasting.spells[0].castingTime, old.spellcasting.spells[0].components, old.spellcasting.spells[0].notes],
    ['', '', '']);
  is('spells absent → []', normalizeCharacter({ name: 'Old' }).spellcasting.spells, []);
  is('spells non-array → []', normalizeCharacter({ spellcasting: { spells: {} } }).spellcasting.spells, []);
  is('garbage row → template', normalizeCharacter({ spellcasting: { spells: ['nope'] } }).spellcasting.spells[0],
    ROW_TEMPLATES.spells());
  is('unknown row keys are dropped',
    Object.keys(normalizeCharacter({ spellcasting: { spells: [{ name: 'X', classes: ['Wizard'] }] } }).spellcasting.spells[0]),
    ['name', 'level', 'prepared', 'alwaysPrepared', 'school', 'castingTime', 'range', 'duration', 'components', 'notes']);
  // A spell saved before the row had a school comes back blank, not missing: the detail field
  // binds to it, and nothing guesses one from the name.
  is('a spell saved before `school` existed backfills it blank',
    normalizeCharacter({ spellcasting: { spells: [{ name: 'Shield', level: 1 }] } }).spellcasting.spells[0].school, '');

  // --- grouping ------------------------------------------------------------------------
  // The array stays FLAT and is grouped at render time, so what spellsAtLevel returns is the
  // spell plus its index in that flat array. The index is the whole point: it is what a row's
  // binding path and its Remove button need, and it is NOT the position within the section.
  const spell = (name, level, prepared = false) => ({ ...ROW_TEMPLATES.spells(), name, level, prepared });
  const book = blankCharacter();
  book.spellcasting.spells = [
    spell('Fire Bolt', 0), spell('Shield', 1, true), spell('Mage Hand', 0),
    spell('Misty Step', 2, true), spell('Magic Missile', 1),
  ];

  is('groups by level', rules.spellsAtLevel(book, 0).map((r) => r.spell.name), ['Fire Bolt', 'Mage Hand']);
  is('keeps storage order within a level', rules.spellsAtLevel(book, 1).map((r) => r.spell.name), ['Shield', 'Magic Missile']);
  // Mage Hand is second in its SECTION and third in the ARRAY. Getting this wrong binds a row
  // to its neighbour and makes Remove delete the wrong spell — which is why it is asserted
  // rather than assumed.
  is('reports the flat-array index, not the position in the section',
    rules.spellsAtLevel(book, 0).map((r) => r.index), [0, 2]);
  is('an empty level is an empty list', rules.spellsAtLevel(book, 7), []);
  is('a level accepts a numeric string', rules.spellsAtLevel(book, '2').map((r) => r.spell.name), ['Misty Step']);

  // A spell whose level is unusable files as a cantrip rather than disappearing. Hand-edited
  // and imported files reach this — a spell the player cannot see is worse than one filed wrong.
  const odd = blankCharacter();
  odd.spellcasting.spells = [spell('Ghost', undefined), spell('Junk', 'abc'), spell('Null', null)];
  is('an unusable level files as a cantrip',
    rules.spellsAtLevel(odd, 0).map((r) => r.spell.name), ['Ghost', 'Junk', 'Null']);

  // --- prepared count ------------------------------------------------------------------
  is('counts prepared at a level', rules.preparedCount(book, 1), 1);
  is('counts prepared across the whole list', rules.preparedCount(book), 2);
  is('a level with none prepared counts 0', rules.preparedCount(book, 0), 0);
  is('an empty level counts 0', rules.preparedCount(book, 9), 0);
  is('a blank character counts 0', rules.preparedCount(blankCharacter()), 0);
  // Explicitly: level 0 must not be read as "no level given". `preparedCount(char, 0)` asks
  // about cantrips; only an omitted argument means the whole list.
  {
    const cantrips = blankCharacter();
    cantrips.spellcasting.spells = [spell('Fire Bolt', 0, true), spell('Shield', 1, true)];
    is('level 0 is a level, not a missing argument', rules.preparedCount(cantrips, 0), 1);
    /*
     * #158 changed this line, deliberately. It used to assert 2 — a stored tick on a CANTRIP
     * counted toward "N prepared". A cantrip is always available and is never prepared, so the
     * whole-list total now skips level 0 and this is 1: Shield.
     *
     * Asking about level 0 explicitly still returns 1 (the line above): that is arithmetic over
     * what is actually stored, and this function should not pretend the data says something else.
     * What the app does with that number is the renderer's business — the Cantrips heading shows
     * a plain count and the row shows no tick.
     */
    is('...but the whole-list total skips cantrips, which cannot be prepared (#158)',
      rules.preparedCount(cantrips), 1);
  }

  /* --- #158: cantrips are always available, never prepared ------------------------------- */
  is('a cantrip cannot be prepared', rules.canPrepare(0), false);
  is('every real spell level can', [1, 2, 3, 4, 5, 6, 7, 8, 9].every(rules.canPrepare), true);
  is('a numeric string is still a level', rules.canPrepare('3'), true);
  // A row whose level is missing or unparseable is filed as a cantrip by spellsAtLevel, so it has
  // to answer the same way here or the two would disagree about the same row.
  is('a missing level answers like the cantrip it is filed as', rules.canPrepare(undefined), false);
  is('...and so does an unparseable one', rules.canPrepare('abc'), false);
  {
    const stale = blankCharacter();
    // The path that keeps making these AFTER #158: re-file a prepared spell down to Cantrips
    // with the row's level select and the tick travels with it, now with no control to clear it.
    stale.spellcasting.spells = [spell('Light', 0, true), spell('Bless', 1, true), spell('Aid', 2)];
    is('a stale tick on a cantrip cannot inflate the card total', rules.preparedCount(stale), 1);
    is('...and the cantrip is still on the sheet, not dropped',
      rules.spellsAtLevel(stale, 0).map((row) => row.spell.name), ['Light']);
    is('...with its stored value untouched, so re-filing it restores the tick',
      rules.spellsAtLevel(stale, 0)[0].spell.prepared, true);
  }

  // Neither helper reads or writes anything but the character handed to it.
  {
    const before = JSON.stringify(book);
    rules.spellsAtLevel(book, 1);
    rules.preparedCount(book, 1);
    is('the helpers never mutate the character', JSON.stringify(book), before);
  }

  // The list covers one more level than the slots do: cantrips have no slot row.
  is('the list levels are the slot levels plus cantrips', SPELL_LIST_LEVELS, [0, ...SPELL_LEVELS]);
  is('cantrips are named, not numbered', spellLevelLabel(0), 'Cantrips');
  is('every other level is numbered', spellLevelLabel(3), 'Level 3');
  is('a numeric string labels the same', spellLevelLabel('0'), 'Cantrips');

  // Both cards are registered, or arrange mode cannot move, resize or hide them.
  is('the Spells card is in the registry', CARD_REGISTRY.spells.home, 'spells');
  is('it declares a js render cost', CARD_REGISTRY.spells.cost, 'js');
  is('the Spell Slots card is registered too', CARD_REGISTRY.spellslots.home, 'spells');
  is('it declares a js render cost as well', CARD_REGISTRY.spellslots.cost, 'js');
  // The Spells tab reads by how often you touch a card: ability/DC/attack, then slots, then the
  // list. Asserted as an ORDER rather than as three indices so the intent survives a reshuffle.
  is('the tab reads setup → slots → list',
    CARD_ORDER.filter((id) => CARD_REGISTRY[id].home === 'spells'),
    ['spellcasting', 'spellslots', 'spells']);
  is('every registry card has a place in the order',
    Object.keys(CARD_REGISTRY).every((id) => CARD_ORDER.includes(id)), true);
  is('the default layout carries both new cards',
    ['spellslots', 'spells'].every((id) => cardsOf(DEFAULT_LAYOUT, 'spells').includes(id)), true);
}

describe('always-prepared spells and the prepare limit');
{
  // In the 2024 rules a spell a subclass, species, feat or item hands you is ALWAYS prepared and
  // does not count against the number you may prepare. So it is its own flag, it never reaches
  // the count the limit is compared with, and the heading sentence reports it as its own part.
  const spell = (name, level, prepared = false, alwaysPrepared = false) =>
    ({ ...ROW_TEMPLATES.spells(), name, level, prepared, alwaysPrepared });

  // A Life cleric: domain spells flagged, two daily picks ticked at level 1, two not.
  const cleric = blankCharacter();
  cleric.spellcasting.ability = 'wis';
  cleric.spellcasting.spells = [
    spell('Sacred Flame', 0),
    spell('Bless', 1, false, true),
    // Ticked AND flagged — a spell the player had ticked before they flagged it. The tick is
    // kept in storage (un-flagging brings it back) but must not count while the flag is on.
    spell('Cure Wounds', 1, true, true),
    spell('Guiding Bolt', 1, true),
    spell('Healing Word', 1, true),
    spell('Command', 1),
    spell('Shield of Faith', 1),
    spell('Aid', 2, false, true),
  ];

  // --- storage: the free ride, again --------------------------------------------------------
  const old = normalizeCharacter({ spellcasting: { spells: [{ name: 'Bless', level: 1, prepared: true }] } });
  is('a spell saved before the flag existed is not always prepared',
    old.spellcasting.spells[0].alwaysPrepared, false);
  is('...and keeps its tick', old.spellcasting.spells[0].prepared, true);
  is('a stored flag survives a load',
    normalizeCharacter({ spellcasting: { spells: [spell('Bless', 1, false, true)] } }).spellcasting.spells[0].alwaysPrepared,
    true);

  // --- the counts ---------------------------------------------------------------------------
  is('an always-prepared spell does not count toward the limit, tick or no tick',
    rules.preparedCount(cleric, 1), 2);
  is('...nor in the whole-list total', rules.preparedCount(cleric), 2);
  is('always-prepared spells are counted on their own, at a level', rules.alwaysPreparedCount(cleric, 1), 2);
  is('...and across the list', rules.alwaysPreparedCount(cleric), 3);
  {
    // The #158 rule holds for the flag as it does for the tick: re-filing a flagged spell down to
    // Cantrips leaves the flag in storage with no control to clear it, so the total skips it.
    const stale = blankCharacter();
    stale.spellcasting.spells = [spell('Light', 0, false, true), spell('Bless', 1, false, true)];
    is('a flag on a cantrip does not reach the card total', rules.alwaysPreparedCount(stale), 1);
    is('...and is still what is stored, so re-filing it restores the ★',
      stale.spellcasting.spells[0].alwaysPrepared, true);
  }

  // --- the heading sentence -----------------------------------------------------------------
  // "of 4", not "of 6": the always-prepared spells are not among the ones the player chooses, so
  // they leave the denominator as well as the numerator. Two ticked + two not + two ★ = six rows.
  is('a level heading accounts for every row', rules.preparedSummary(cleric, 1), '2 of 4 · 2 always');
  is('a level of only always-prepared spells says just that, not "0 of 0"',
    rules.preparedSummary(cleric, 2), '1 always');
  is('cantrips stay a plain count (#158)', rules.preparedSummary(cleric, 0), '1');
  is('an empty level says nothing', rules.preparedSummary(cleric, 5), '');
  is('a level accepts a numeric string', rules.preparedSummary(cleric, '1'), '2 of 4 · 2 always');
  is('the card total names both kinds', rules.preparedSummary(cleric), '2 prepared · 3 always');
  {
    const wizard = blankCharacter();
    wizard.spellcasting.spells = [spell('Fire Bolt', 0), spell('Fireball', 3, true), spell('Counterspell', 3)];
    is('with nothing flagged a level reads exactly as before', rules.preparedSummary(wizard, 3), '1 of 2');
    is('...and so does the card total', rules.preparedSummary(wizard), '1 prepared');
    is('...including at zero', rules.preparedSummary(blankCharacter()), '0 prepared');
  }

  // --- the limit ----------------------------------------------------------------------------
  // The class table's "Prepared Spells" number, typed by the player. 0 is "not tracked", the
  // contract Max HP and a resource total already have.
  is('a new character tracks no limit', blankCharacter().spellcasting.preparedMax, 0);
  is('an old save backfills it as untracked',
    normalizeCharacter({ spellcasting: { ability: 'int' } }).spellcasting.preparedMax, 0);
  is('a stored limit survives a load',
    normalizeCharacter({ spellcasting: { preparedMax: 6 } }).spellcasting.preparedMax, 6);
  is('a hand-edited numeric string reads as its number',
    normalizeCharacter({ spellcasting: { preparedMax: '7' } }).spellcasting.preparedMax, 7);
  is('garbage falls back to untracked',
    normalizeCharacter({ spellcasting: { preparedMax: 'lots' } }).spellcasting.preparedMax, 0);

  {
    const at = (max) => ({ ...cleric, spellcasting: { ...cleric.spellcasting, preparedMax: max } });
    is('an untracked limit is never exceeded', rules.isOverPrepared(at(0)), false);
    is('exactly at the limit is not over it', rules.isOverPrepared(at(2)), false);
    is('one past it is', rules.isOverPrepared(at(1)), true);
    // Three always-prepared spells against a limit of 1, with nothing ticked: the case that would
    // make every domain cleric read as over-prepared from level 1 if the flag counted.
    const domainOnly = blankCharacter();
    domainOnly.spellcasting.preparedMax = 1;
    domainOnly.spellcasting.spells = [spell('Bless', 1, false, true), spell('Cure Wounds', 1, true, true), spell('Aid', 2, false, true)];
    is('always-prepared spells cannot push a character over', rules.isOverPrepared(domainOnly), false);
  }

  {
    const before = JSON.stringify(cleric);
    rules.preparedCount(cleric, 1);
    rules.alwaysPreparedCount(cleric);
    rules.preparedSummary(cleric, 1);
    rules.isOverPrepared(cleric);
    is('none of them mutate the character', JSON.stringify(cleric), before);
  }
}

describe('rituals and casting times on the spell row');
{
  const load = (spells) => normalizeCharacter({ spellcasting: { spells } }).spellcasting.spells;

  // isRitual: the circled R, read off the casting time and never stored.
  const ritual = rules.isRitual;
  is('"Action or Ritual"', ritual('Action or Ritual'), true);
  is('"1 minute or Ritual"', ritual('1 minute or Ritual'), true);
  is('a hand-typed "1 action (ritual)"', ritual('1 action (ritual)'), true);
  is('a casting time that does not say so', ritual('Reaction'), false);
  is('"spiritual" is not "ritual"', ritual('Bonus action (spiritual)'), false);
  is('empty', ritual(''), false);
  is('undefined', ritual(undefined), false);
  // The rule must agree with the library's own value, or a picked spell's R would contradict the
  // data it was picked from: the casting time a pick WRITES says Ritual exactly when the value is.
  is('it agrees with every SRD spell\'s own ritual value',
    SRD_SPELLS.filter((s) => ritual(spellToRow(s).castingTime) !== Boolean(s.castingTime.ritual)).map((s) => s.name), []);
  is('...and with every extra spell\'s',
    EXTRA_SPELLS.filter((s) => ritual(spellToRow(s).castingTime) !== Boolean(s.castingTime.ritual)).map((s) => s.name), []);

  // Retiring the old tick. `ritual` is no longer a key on the row, so the load path drops it —
  // but a TICK on a spell whose casting time does not say "Ritual" is moved into the text first,
  // so a ritual the player marked by hand keeps its R.
  is('the row no longer stores a ritual key',
    'ritual' in load([{ name: 'Detect Magic', level: 1, castingTime: 'Action or Ritual', ritual: true }])[0], false);
  is('a tick the casting time already states leaves the text alone',
    load([{ name: 'Detect Magic', level: 1, castingTime: 'Action or Ritual', ritual: true }])[0].castingTime, 'Action or Ritual');
  is('a tick on a casting time that does not say it is written into it',
    load([{ name: 'Homebrew Hex', level: 1, castingTime: '1 action', ritual: true }])[0].castingTime, '1 action or Ritual');
  is('...so the R survives', ritual(load([{ name: 'Homebrew Hex', level: 1, castingTime: '1 action', ritual: true }])[0].castingTime), true);
  is('...and the tag still reads the first clause', rules.castingTimeTag('1 action or Ritual').short, 'A');
  is('a tick on an empty casting time becomes "Ritual"',
    load([{ name: 'Homebrew', level: 1, castingTime: '', ritual: true }])[0].castingTime, 'Ritual');
  is('...and on no casting time at all', load([{ name: 'Homebrew', level: 1, ritual: true }])[0].castingTime, 'Ritual');
  is('trailing space is not doubled', load([{ name: 'H', level: 1, castingTime: '1 action ', ritual: true }])[0].castingTime, '1 action or Ritual');
  // The spell is what says it, so an untick against "or Ritual" does not survive the change.
  is('a stored false does not strip a casting time that says Ritual',
    load([{ name: 'Detect Magic', level: 1, castingTime: 'Action or Ritual', ritual: false }])[0].castingTime, 'Action or Ritual');
  is('a stored false on a non-ritual changes nothing',
    load([{ name: 'Shield', level: 1, castingTime: 'Reaction', ritual: false }])[0].castingTime, 'Reaction');
  is('only a real true counts, not a truthy string',
    load([{ name: 'X', level: 1, castingTime: 'Action', ritual: 'yes' }])[0].castingTime, 'Action');
  is('the load is idempotent: a migrated row loads the same twice', (() => {
    const once = load([{ name: 'Hex', level: 1, castingTime: '1 action', ritual: true }]);
    return load(once)[0].castingTime;
  })(), '1 action or Ritual');
  is('a garbage row is still a template row', load(['nope'])[0], ROW_TEMPLATES.spells());
  is('the other fields are untouched by the migration',
    load([{ name: 'Detect Magic', level: 1, prepared: true, castingTime: 'Action or Ritual', ritual: true }])[0],
    { ...ROW_TEMPLATES.spells(), name: 'Detect Magic', level: 1, prepared: true, castingTime: 'Action or Ritual' });

  // castingTimeTag: what the row shows. The SRD's own wordings first, then hand-typed ones.
  const tag = (text) => rules.castingTimeTag(text)?.short ?? null;
  is('Action → A', tag('Action'), 'A');
  is('Bonus Action → BA', tag('Bonus Action'), 'BA');
  is('Reaction → R', tag('Reaction'), 'R');
  is('a ritual is tagged by its casting time, not by "Ritual"', tag('Action or Ritual'), 'A');
  is('1 minute or Ritual → 1 min', tag('1 minute or Ritual'), '1 min');
  is('10 minutes → 10 min', tag('10 minutes'), '10 min');
  is('1 hour → 1 hr', tag('1 hour'), '1 hr');
  is('24 hours → 24 hr', tag('24 hours'), '24 hr');
  // Riders come after a comma, and they can name a different kind of action.
  is('a reaction with a rider is still R',
    tag('Reaction, which you take when you see a creature within 60 feet of yourself casting a spell'), 'R');
  is('a bonus action with a rider is still BA',
    tag('Bonus Action, which you take immediately after hitting a target with a Melee weapon'), 'BA');
  is('a rider that names an action does not change it',
    tag('Reaction, which you take when a creature takes the Attack action'), 'R');
  is('alternatives in parentheses read the first', tag('Action (Overgrowth) or 8 hours (Enrichment)'), 'A');
  is('hand-typed "1 action"', tag('1 action'), 'A');
  is('hand-typed "1 bonus action" is BA, not A', tag('1 bonus action'), 'BA');
  is('hand-typed "1 reaction"', tag('1 reaction'), 'R');
  is('hand-typed "10 min"', tag('10 min'), '10 min');
  is('case does not matter', tag('BONUS ACTION'), 'BA');
  is('empty → nothing', tag(''), null);
  is('undefined → nothing', tag(undefined), null);
  is('unrecognised text → nothing, not a guess', tag('Special'), null);
  is('a bare "Ritual" → nothing', tag('Ritual'), null);
  // The long form is for a screen reader and a hover title.
  is('long forms', ['Action', 'Bonus Action', 'Reaction', '1 minute', '10 minutes', '1 hour', '8 hours']
    .map((t) => rules.castingTimeTag(t).long),
  ['Action', 'Bonus action', 'Reaction', '1 minute', '10 minutes', '1 hour', '8 hours']);

  // isConcentration: the circled C, read off the duration and never stored.
  const conc = rules.isConcentration;
  is('the SRD wording', conc('Concentration, up to 1 minute'), true);
  is('...at any length', conc('Concentration, up to 8 hours'), true);
  is('a duration without it', conc('1 hour'), false);
  is('"Up to 1 minute" alone is not concentration', conc('Up to 1 minute'), false);
  is('Instantaneous', conc('Instantaneous'), false);
  is('hand-typed "conc. 1 min"', conc('conc. 1 min'), true);
  is('hand-typed, at the end', conc('1 minute (Conc)'), true);
  is('case does not matter', conc('CONCENTRATION'), true);
  is('"concentrated" is not "concentration"', conc('a concentrated blast'), false);
  is('empty', conc(''), false);
  is('undefined', conc(undefined), false);
  // The rule must agree with the library's own flag, or a picked spell's C would contradict the
  // data it was picked from. This is also what makes the C reach every spell picked before it
  // existed: those rows carry the SRD duration, so the mark needs nothing stored.
  is('it agrees with every SRD spell\'s own concentration value',
    SRD_SPELLS.filter((s) => conc(spellToRow(s).duration) !== Boolean(s.duration.concentration)).map((s) => s.name), []);
  is('...and with every extra spell\'s',
    EXTRA_SPELLS.filter((s) => conc(spellToRow(s).duration) !== Boolean(s.duration.concentration)).map((s) => s.name), []);
  // Nothing on the row for either circle: both are computed from its text.
  is('the spell row stores no concentration key', 'concentration' in ROW_TEMPLATES.spells(), false);
  is('...and no ritual key', 'ritual' in ROW_TEMPLATES.spells(), false);
}

/* ------------------------------------------------- the spell library's value model */

/**
 * Everything wrong with one library entry's four header values, as "Spell: what" lines — empty
 * when it fits the model documented at the top of js/spell-library.js. Held over every SRD spell
 * AND every hand-written extra, so a typo in extra-spells.js is a named failure, not a blank line
 * in the picker. README's "Adding a spell" lists what each message means.
 */
function spellModelProblems(spell) {
  const problems = [];
  const name = spell?.name || '(no name)';
  const say = (what) => problems.push(`${name}: ${what}`);
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const words = (v) => typeof v === 'string' && v.trim() !== '' && !/[*_]|<[a-z]/i.test(v);
  const onlyKeys = (v, field, allowed) => {
    for (const key of Object.keys(v)) if (!allowed.includes(key)) say(`${field} has an unknown key "${key}"`);
  };
  const unitAndAmount = (v, field, units) => {
    if (!Object.hasOwn(units, v.unit)) { say(`${field}.unit "${v.unit}" is not one of ${Object.keys(units).join(', ')}`); return; }
    if (MEASURED_UNITS.has(v.unit)) {
      if (!(Number.isInteger(v.amount) && v.amount > 0)) say(`${field}.amount must be a whole number above 0 for "${v.unit}"`);
    } else if ('amount' in v) say(`${field}.amount does not belong on "${v.unit}"`);
  };
  const flag = (v, field, key) => {
    if (key in v && v[key] !== true) say(`${field}.${key} is true or left out, never ${JSON.stringify(v[key])}`);
  };

  const castingTime = (v, field, nested) => {
    if (!isObject(v)) { say(`${field} is not a value`); return; }
    onlyKeys(v, field, nested ? ['unit', 'amount', 'mode', 'trigger'] : ['unit', 'amount', 'mode', 'trigger', 'alternative', 'ritual']);
    unitAndAmount(v, field, CASTING_UNITS);
    if ('trigger' in v && (!['bonusAction', 'reaction'].includes(v.unit) || !words(v.trigger))) {
      say(`${field}.trigger is plain words, on a bonusAction or reaction only`);
    }
    if ('mode' in v && !words(v.mode)) say(`${field}.mode is plain words`);
    flag(v, field, 'ritual');
    if ('alternative' in v) castingTime(v.alternative, `${field}.alternative`, true);
  };
  castingTime(spell?.castingTime, 'castingTime', false);

  if (!isObject(spell?.range)) say('range is not a value');
  else { onlyKeys(spell.range, 'range', ['unit', 'amount']); unitAndAmount(spell.range, 'range', RANGE_UNITS); }

  const c = spell?.components;
  if (!isObject(c)) say('components is not a value');
  else {
    onlyKeys(c, 'components', ['verbal', 'somatic', 'material']);
    flag(c, 'components', 'verbal');
    flag(c, 'components', 'somatic');
    if ('material' in c && !words(c.material)) say('components.material is plain words, or left out');
    if (!Object.keys(c).length) say('components names none of V, S or M');
  }

  const d = spell?.duration;
  if (!isObject(d)) say('duration is not a value');
  else {
    onlyKeys(d, 'duration', ['unit', 'amount', 'concentration', 'upTo', 'orTriggered']);
    unitAndAmount(d, 'duration', DURATION_UNITS);
    for (const key of ['concentration', 'upTo', 'orTriggered']) flag(d, 'duration', key);
    if ((d.concentration || d.upTo) && !MEASURED_UNITS.has(d.unit)) say('duration "up to" needs a length: round, minute, hour or day');
    if (d.concentration && d.upTo) say('duration.upTo is already said by concentration');
    if (d.orTriggered && d.unit !== 'untilDispelled') say('duration.orTriggered belongs on untilDispelled');
  }
  return problems;
}

{
  describe('spell library — the value model');

  // Every unit, as the book writes it. These are the sentences a pick puts on a character's row.
  is('casting times', [
    { unit: 'action' }, { unit: 'bonusAction' }, { unit: 'reaction' },
    { unit: 'minute', amount: 1 }, { unit: 'minute', amount: 10 }, { unit: 'hour', amount: 24 },
  ].map(formatCastingTime), ['Action', 'Bonus Action', 'Reaction', '1 minute', '10 minutes', '24 hours']);
  is('a ritual', formatCastingTime({ unit: 'minute', amount: 1, ritual: true }), '1 minute or Ritual');
  is('a reaction with its trigger', formatCastingTime({ unit: 'reaction', trigger: 'when you fall' }),
    'Reaction, which you take when you fall');
  is('two ways to cast it', formatCastingTime({ unit: 'action', mode: 'Quick', alternative: { unit: 'hour', amount: 8, mode: 'Slow' } }),
    'Action (Quick) or 8 hours (Slow)');
  is('ranges', [
    { unit: 'self' }, { unit: 'touch' }, { unit: 'sight' }, { unit: 'unlimited' }, { unit: 'special' },
    { unit: 'foot', amount: 5 }, { unit: 'foot', amount: 1 }, { unit: 'foot', amount: 1000 },
    { unit: 'mile', amount: 1 }, { unit: 'mile', amount: 500 },
  ].map(formatRange), ['Self', 'Touch', 'Sight', 'Unlimited', 'Special', '5 feet', '1 foot', '1,000 feet', '1 mile', '500 miles']);
  is('components', [
    { verbal: true }, { somatic: true }, { verbal: true, somatic: true },
    { verbal: true, somatic: true, material: 'a pinch of soot' }, { somatic: true, material: 'ink' },
  ].map(formatComponents), ['V', 'S', 'V, S', 'V, S, M (a pinch of soot)', 'S, M (ink)']);
  is('durations', [
    { unit: 'instantaneous' }, { unit: 'round', amount: 1 }, { unit: 'day', amount: 10 },
    { unit: 'minute', amount: 1, concentration: true }, { unit: 'hour', amount: 8, upTo: true },
    { unit: 'untilDispelled' }, { unit: 'untilDispelled', orTriggered: true }, { unit: 'special' },
  ].map(formatDuration), ['Instantaneous', '1 round', '10 days', 'Concentration, up to 1 minute',
    'Up to 8 hours', 'Until dispelled', 'Until dispelled or triggered', 'Special']);
  // A value outside the model formats to nothing rather than to "undefined minutes".
  is('garbage formats to empty, not to a guess',
    [formatCastingTime(undefined), formatRange({ unit: 'parsec', amount: 3 }), formatComponents(null), formatDuration('1 hour')],
    ['', '', '', '']);
  is('spellStats gives all four at once', spellStats({
    castingTime: { unit: 'action' }, range: { unit: 'touch' }, components: { verbal: true }, duration: { unit: 'instantaneous' },
  }), { castingTime: 'Action', range: 'Touch', components: 'V', duration: 'Instantaneous' });

  // The validator is the extra-spells author's safety net, so it must actually catch things.
  const ok = { name: 'X', castingTime: { unit: 'action' }, range: { unit: 'self' }, components: { verbal: true }, duration: { unit: 'instantaneous' } };
  is('a well-formed entry has no problems', spellModelProblems(ok), []);
  const problemsWith = (over) => spellModelProblems({ ...ok, ...over }).length > 0;
  is('the validator catches each kind of mistake', [
    problemsWith({ castingTime: 'Action' }),                                  // the old sentence form
    problemsWith({ castingTime: { unit: 'Action' } }),                       // a book word, not a unit
    problemsWith({ castingTime: { unit: 'minute' } }),                       // a measure with no amount
    problemsWith({ castingTime: { unit: 'action', amount: 1 } }),            // an amount on a word
    problemsWith({ castingTime: { unit: 'action', ritual: false } }),        // false is left out
    problemsWith({ castingTime: { unit: 'action', trigger: 'when hit' } }),  // a trigger on an action
    problemsWith({ range: { unit: 'feet', amount: 30 } }),                   // the plural, not the unit
    problemsWith({ range: { unit: 'foot', amount: '30' } }),                 // a string amount
    problemsWith({ components: { verbal: true, material: '' } }),            // an empty material
    problemsWith({ components: {} }),                                        // no components at all
    problemsWith({ duration: { unit: 'instantaneous', concentration: true } }),
    problemsWith({ duration: { unit: 'minute', amount: 1, concentration: true, upTo: true } }),
    problemsWith({ duration: { unit: 'hour', amount: 1, orTriggered: true } }),
    problemsWith({ duration: { unit: 'hour', amount: 1, conc: true } }),     // a misspelled key
  ], Array(14).fill(true));
}

/* ------------------------------------------------- the spell library (#149) */

{
  describe('spell library — search');

  // A fixture, not the real library: these assert the RANKING and the filter algebra, and both
  // have to be readable from the expectation. The real data gets its own integrity block below.
  const action = { unit: 'action' };
  const vsm = (material) => ({ verbal: true, somatic: true, material });
  const lib = [
    { name: 'Fire Bolt', level: 0, school: 'Evocation', classes: ['Sorcerer', 'Wizard'], castingTime: action, range: { unit: 'foot', amount: 120 }, components: { verbal: true, somatic: true }, duration: { unit: 'instantaneous' }, text: 'Hurl a mote of fire.' },
    { name: 'Fireball', level: 3, school: 'Evocation', classes: ['Sorcerer', 'Wizard'], castingTime: action, range: { unit: 'foot', amount: 150 }, components: vsm('a ball of bat guano'), duration: { unit: 'instantaneous' }, text: 'A bright streak flashes, dealing Fire damage.' },
    { name: 'Cure Wounds', level: 1, school: 'Abjuration', classes: ['Cleric', 'Druid'], castingTime: action, range: { unit: 'touch' }, components: { verbal: true, somatic: true }, duration: { unit: 'instantaneous' }, text: 'Restore Hit Points.' },
    { name: 'Alarm', level: 1, school: 'Abjuration', classes: ['Ranger', 'Wizard'], castingTime: { unit: 'minute', amount: 1, ritual: true }, range: { unit: 'foot', amount: 30 }, components: vsm('a bell'), duration: { unit: 'hour', amount: 8 }, text: 'Set an alarm against intrusion.' },
    { name: 'Bless', level: 1, school: 'Enchantment', classes: ['Cleric', 'Paladin'], castingTime: action, range: { unit: 'foot', amount: 30 }, components: vsm('a Holy Symbol'), duration: { unit: 'minute', amount: 1, concentration: true }, text: 'Bless up to three creatures.' },
    { name: "Otiluke's Resilient Sphere", level: 4, school: 'Abjuration', classes: ['Wizard'], castingTime: action, range: { unit: 'foot', amount: 30 }, components: vsm('a glass sphere'), duration: { unit: 'minute', amount: 1, concentration: true }, text: 'A sphere encloses a creature.' },
  ];
  const names = (options) => searchSpells(lib, options).map((s) => s.name);

  is('no options lists the whole library', names({}).length, lib.length);
  is('...cantrips first, then by level and name',
    names({}), ['Fire Bolt', 'Alarm', 'Bless', 'Cure Wounds', 'Fireball', "Otiluke's Resilient Sphere"]);

  // The reason the ranking exists: substring order alone is alphabetical, so "fire" would offer
  // Fire Bolt and bury Fireball — which is the spell anyone typing "fire" is looking for.
  is('an exact name wins outright', names({ text: 'fireball' })[0], 'Fireball');
  is('a name beginning with the query beats one merely containing it',
    names({ text: 'fire' }), ['Fire Bolt', 'Fireball']);
  is('a description match ranks below every name match',
    names({ text: 'fire damage' }), ['Fireball']);
  is('matching is case-insensitive', names({ text: 'BLESS' }), ['Bless']);
  // A phone keyboard types a straight apostrophe; the SRD writes a curly one.
  is('a straight apostrophe finds a curly one', names({ text: "otiluke's" }), ["Otiluke's Resilient Sphere"]);
  is('so does no apostrophe at all', names({ text: 'resilient' }), ["Otiluke's Resilient Sphere"]);
  is('a query nothing answers returns nothing', names({ text: 'eldritch blast' }), []);

  // Filters: OR within an axis, AND across them — "level 1 or 3, and a Wizard spell".
  is('one level', names({ levels: [1] }), ['Alarm', 'Bless', 'Cure Wounds']);
  is('two levels are an OR', names({ levels: [0, 3] }), ['Fire Bolt', 'Fireball']);
  is('a class', names({ classes: ['Cleric'] }), ['Bless', 'Cure Wounds']);
  is('a school', names({ schools: ['Enchantment'] }), ['Bless']);
  is('level AND class', names({ levels: [1], classes: ['Wizard'] }), ['Alarm']);
  is('class AND school AND text', names({ classes: ['Wizard'], schools: ['Evocation'], text: 'fire' }),
    ['Fire Bolt', 'Fireball']);
  is('concentration only', names({ concentration: true }), ['Bless', "Otiluke's Resilient Sphere"]);
  is('rituals only', names({ ritual: true }), ['Alarm']);
  is('...and false is a filter, not "unset"', names({ concentration: false }).includes('Bless'), false);
  is('an empty filter array means all, not none', names({ levels: [], classes: [] }).length, lib.length);
  is('limit caps the results', names({ limit: 2 }), ['Fire Bolt', 'Alarm']);
  is('filters are case-insensitive too', names({ classes: ['wizard'], levels: [4] }),
    ["Otiluke's Resilient Sphere"]);

  is('normalizeText folds case and curly apostrophes', normalizeText(' Otiluke’s '), "otiluke's");

  describe('spell library — a library entry as a row');

  const row = spellToRow(lib[1]);
  // The keys have to match the row TEMPLATE exactly. normalizeRow is template-driven, so a key
  // this function invents is dropped on the next save and a key it forgets loads as '' — either
  // way the spell silently arrives half-filled, and nothing else in the app would notice.
  is('it produces exactly the row template\'s keys',
    Object.keys(row).sort(), Object.keys(ROW_TEMPLATES.spells()).sort());
  is('the name comes across', row.name, 'Fireball');
  is('the level comes across as a number', row.level, 3);
  is('the description lands in the free-text note', row.notes, lib[1].text);
  is('the school comes across', row.school, 'Evocation');
  // The library holds values; the row holds the sentence the book prints, which is what a player
  // reads and can retype. The pick is where one becomes the other.
  is('casting time, range, duration and components arrive as the book\'s wording',
    [row.castingTime, row.range, row.duration, row.components],
    ['Action', '150 feet', 'Instantaneous', 'V, S, M (a ball of bat guano)']);
  is('...every one of them a plain string on the row',
    [row.castingTime, row.range, row.duration, row.components].every((v) => typeof v === 'string'), true);
  // Adding a spell is not preparing it. The tick is the one thing on this card a player touches
  // every long rest, and pre-ticking it would claim they had already made that call.
  is('it is not prepared', row.prepared, false);
  // Being a ritual, unlike being prepared, is a fact about the spell — and it arrives as one, in
  // the casting time the row copies, which is what the circled R is read from.
  is('a ritual arrives saying so in its casting time', rules.isRitual(spellToRow(lib[3]).castingTime), true);
  is('a non-ritual does not', rules.isRitual(row.castingTime), false);
  is('no flag is stored for it', 'ritual' in spellToRow(lib[3]), false);
  is('...and the load path keeps it that way',
    normalizeCharacter({ spellcasting: { spells: [spellToRow(lib[3]), row] } }).spellcasting.spells.map((s) => rules.isRitual(s.castingTime)),
    [true, false]);
  is('a cantrip keeps level 0', spellToRow(lib[0]).level, 0);
  is('garbage in still produces a valid row', Object.keys(spellToRow(undefined)).sort(),
    Object.keys(ROW_TEMPLATES.spells()).sort());

  is('the summary line names level, school and classes',
    spellSummary(lib[1]), 'Level 3 Evocation · Sorcerer, Wizard');
  is('a cantrip says Cantrip, not Level 0',
    spellSummary(lib[0]), 'Cantrip Evocation · Sorcerer, Wizard');
  is('concentration and ritual are called out',
    [spellSummary(lib[4]).includes('Concentration'), spellSummary(lib[3]).includes('Ritual')],
    [true, true]);

  describe('spell library — the generated data');

  /*
   * js/spell-data.js is written by tools/build-spell-data.py and committed. A parse that drops a
   * field, or half the library, is invisible in review — 330KB of generated JSON reads as "some
   * spells" either way — so the shape is asserted here rather than trusted.
   */
  is('the library is the size of the SRD spell list', SRD_SPELLS.length > 300, true);
  // Every value from a closed set, every amount where a unit is a measure and nowhere else, every
  // qualifier on the unit it belongs to. One list of "Spell: what is wrong", empty when the
  // whole library fits (spellModelProblems, below this block).
  is('every SRD spell fits the value model', SRD_SPELLS.flatMap(spellModelProblems), []);
  is('every spell carries a name, school and description',
    SRD_SPELLS.filter((s) => !s.name || !s.school || !s.text).map((s) => s.name), []);
  is('every level is one the sheet has a section for',
    [...new Set(SRD_SPELLS.map((s) => s.level))].sort((a, b) => a - b)
      .every((level) => SPELL_LIST_LEVELS.includes(level)), true);
  is('every school is one the picker offers as a filter',
    [...new Set(SRD_SPELLS.map((s) => s.school))].filter((s) => !SPELL_SCHOOLS.includes(s)), []);
  is('every class is one the picker offers as a filter',
    [...new Set(SRD_SPELLS.flatMap((s) => s.classes))].filter((c) => !SPELL_CLASSES.includes(c)), []);
  // The description is plain text: it lands in a textarea, so leftover markdown would print as
  // literal asterisks in the middle of the sentence a player reads at the table.
  is('no markdown emphasis survived the conversion',
    SRD_SPELLS.filter((s) => /[*_]/.test(s.text) || /<[a-z]/i.test(s.text)).map((s) => s.name), []);
  is('the SRD attribution ships with the data', /SRD 5\.2\.1/.test(SRD_ATTRIBUTION), true);

  // One spell end to end, so a regeneration that shifts the field mapping by one is caught.
  const fireball = SRD_SPELLS.find((s) => s.name === 'Fireball');
  is('Fireball is a level 3 Evocation', [fireball.level, fireball.school], [3, 'Evocation']);
  is('...as values: an action, 150 feet, V S M, instantaneous',
    [fireball.castingTime, fireball.range, fireball.duration],
    [{ unit: 'action' }, { unit: 'foot', amount: 150 }, { unit: 'instantaneous' }]);
  is('...its material named', /guano/.test(fireball.components.material), true);
  is('...and it is neither concentration nor a ritual',
    [Boolean(fireball.duration.concentration), Boolean(fireball.castingTime.ritual)], [false, false]);
  const alarm = SRD_SPELLS.find((s) => s.name === 'Alarm');
  is('Alarm is a 1-minute ritual', alarm.castingTime, { unit: 'minute', amount: 1, ritual: true });
  is('Bless is concentration, up to 1 minute', SRD_SPELLS.find((s) => s.name === 'Bless').duration,
    { unit: 'minute', amount: 1, concentration: true });
  // The shapes only one or two spells have, each of which a model could quietly flatten.
  const srd = (name) => SRD_SPELLS.find((s) => s.name === name);
  is('Plant Growth has two ways to cast it', formatCastingTime(srd('Plant Growth').castingTime),
    'Action (Overgrowth) or 8 hours (Enrichment)');
  is('Shield keeps its trigger, with the markdown gone from it', formatCastingTime(srd('Shield').castingTime),
    'Reaction, which you take when you are hit by an attack roll or targeted by the Magic Missile spell');
  is('Glyph of Warding lasts until dispelled or triggered', formatDuration(srd('Glyph of Warding').duration),
    'Until dispelled or triggered');
  is('Etherealness lasts "up to" 8 hours without concentration', srd('Etherealness').duration,
    { unit: 'hour', amount: 8, upTo: true });
  is('Project Image reaches 500 miles', formatRange(srd('Project Image').range), '500 miles');
  is('Sending is Unlimited, Mirage Arcane is Sight, Dream is Special',
    ['Sending', 'Mirage Arcane', 'Dream'].map((name) => formatRange(srd(name).range)), ['Unlimited', 'Sight', 'Special']);
  is('Tsunami counts its concentration in rounds', formatDuration(srd('Tsunami').duration), 'Concentration, up to 6 rounds');
  is('no short field carries markdown either',
    SRD_SPELLS.filter((s) => Object.values(spellStats(s)).some((v) => /[*_]|<[a-z]/i.test(v))).map((s) => s.name), []);

  describe('spell library — the table\'s extra spells');

  /*
   * js/extra-spells.js is hand-written: spells the table uses that the SRD does not have. Nothing
   * generates or parses it, so a typo in a key is a spell that arrives half-filled, and only this
   * block would notice. Every entry is held to the SRD entries' shape, plus a named source.
   */
  const srdKeys = Object.keys(SRD_SPELLS[0]).sort();
  is('there is at least one', EXTRA_SPELLS.length > 0, true);
  is('every extra spell has exactly the SRD entry\'s keys, plus its source',
    EXTRA_SPELLS.filter((s) => JSON.stringify(Object.keys(s).sort())
      !== JSON.stringify([...srdKeys, 'source'].sort())).map((s) => s.name), []);
  is('every extra spell fits the value model', EXTRA_SPELLS.flatMap(spellModelProblems), []);
  is('every extra spell carries a name, school and description',
    EXTRA_SPELLS.filter((s) => !s.name || !s.school || !s.text).map((s) => s.name), []);
  is('every extra spell is filed at a level the sheet has',
    EXTRA_SPELLS.filter((s) => !SPELL_LIST_LEVELS.includes(s.level)).map((s) => s.name), []);
  is('...under a school the picker offers',
    EXTRA_SPELLS.filter((s) => !SPELL_SCHOOLS.includes(s.school)).map((s) => s.name), []);
  is('...for classes the picker offers',
    EXTRA_SPELLS.filter((s) => !s.classes.length || s.classes.some((c) => !SPELL_CLASSES.includes(c)))
      .map((s) => s.name), []);
  // The site is public and only the SRD is licensed for sharing, so an entry must say which book
  // it is from — and must not pass itself off as SRD text.
  is('every extra spell names the book it is from',
    EXTRA_SPELLS.filter((s) => typeof s.source !== 'string' || !s.source.trim() || /SRD/i.test(s.source))
      .map((s) => s.name), []);
  // Same name twice in the picker would list it twice, and mark both "Added" after one pick.
  {
    const srdNames = new Set(SRD_SPELLS.map((s) => normalizeText(s.name)));
    is('no extra spell repeats an SRD name', EXTRA_SPELLS.filter((s) => srdNames.has(normalizeText(s.name)))
      .map((s) => s.name), []);
    const seen = EXTRA_SPELLS.map((s) => normalizeText(s.name));
    is('...or another extra spell', seen.filter((n, i) => seen.indexOf(n) !== i), []);
  }
  is('no markdown in the descriptions either',
    EXTRA_SPELLS.filter((s) => /[*_]/.test(s.text) || /<[a-z]/i.test(s.text)).map((s) => s.name), []);

  // What a pick turns it into: the eight row fields, and `source` left behind with the library.
  const beast = EXTRA_SPELLS.find((s) => s.name === 'Summon Beast');
  is('Summon Beast is a level 2 Conjuration for Druids and Rangers',
    [beast.level, beast.school, beast.classes], [2, 'Conjuration', ['Druid', 'Ranger']]);
  is('...at 90 feet, concentration, not a ritual',
    [formatRange(beast.range), Boolean(beast.duration.concentration), Boolean(beast.castingTime.ritual)],
    ['90 feet', true, false]);
  const beastRow = spellToRow(beast);
  is('...and becomes exactly a template row — its source does not ride along',
    Object.keys(beastRow).sort(), Object.keys(ROW_TEMPLATES.spells()).sort());
  is('...with its stat block in the notes', /Bestial Spirit/.test(beastRow.notes), true);
  is('its summary line names the book', spellSummary(beast), 'Level 2 Conjuration · Druid, Ranger · Concentration · PHB 2024');
  is('...while an SRD spell\'s reads as before', /PHB|SRD/.test(spellSummary(fireball)), false);

  // Searched as one list with the SRD, the way the picker merges them.
  const merged = [...SRD_SPELLS, ...EXTRA_SPELLS];
  is('searching its name finds it first', searchSpells(merged, { text: 'summon beast' })[0]?.name, 'Summon Beast');
  is('...and "summon" offers it beside the SRD\'s Summon Dragon',
    ['Summon Beast', 'Summon Dragon'].every((name) => searchSpells(merged, { text: 'summon' }).some((s) => s.name === name)),
    true);
  is('...and the Ranger filter at level 2 includes it',
    searchSpells(merged, { levels: [2], classes: ['Ranger'] }).some((s) => s.name === 'Summon Beast'), true);
}

export { results };
