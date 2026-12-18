/**
 * Every derived number on the sheet.
 *
 * These are pure functions: same character in, same number out, no DOM, no state,
 * no side effects. That is what makes tests.html possible without a test framework —
 * and it is the reason none of this arithmetic is ever stored.
 */

import { ABILITIES, SKILLS } from './constants.js';

const SKILL_BY_KEY = new Map(SKILLS.map((s) => [s.key, s]));
const ABILITY_KEYS = new Set(ABILITIES.map((a) => a.key));

/** Coerce anything the user typed into a usable number. */
function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function abilityMod(score) {
  return Math.floor((num(score, 10) - 10) / 2);
}

export function proficiencyBonus(level) {
  // Floor the level at 1 so a blank/0/negative Level still yields the +2 minimum, not +1.
  return 2 + Math.floor((Math.max(1, num(level, 1)) - 1) / 4);
}

/** "+3" / "−1" / "+0" — uses a real minus sign, not a hyphen. */
export function formatMod(n) {
  return n < 0 ? `−${Math.abs(n)}` : `+${n}`;
}

export function characterPB(char) {
  return proficiencyBonus(char.level);
}

export function modFor(char, abilityKey) {
  return abilityMod(char.abilities[abilityKey]);
}

/**
 * Exhaustion level, floored at 0. It is tracked and clamped to 0..MAX_EXHAUSTION at the
 * doors (on input and on import, storage.js), so this is belt-and-braces: a hand-edited
 * file with a negative level must not turn the penalty into a bonus.
 */
function exhaustionLevel(char) {
  return Math.max(0, num(char.exhaustion));
}

/**
 * 2024 Exhaustion: "When you make a D20 Test, the roll is reduced by 2 × your Exhaustion
 * level." Applied to every roll TOTAL this sheet derives — saveTotal, skillTotal,
 * initiative, spellAttackBonus. Returns 0 at level 0, so a character with no exhaustion
 * sees exactly the numbers they saw before (#63).
 *
 * Deliberately NOT applied to:
 * - spellSaveDC — a DC is not a roll. The D20 Test there is the *target's* saving throw,
 *   already covered by saveTotal on the target's own sheet.
 * - modFor/abilityMod — the bare ability-modifier readout stays raw. It is a component,
 *   not a total: it feeds the four penalized functions (which would then double-apply),
 *   and it also feeds damage rolls and the DC, neither of which Exhaustion touches. The
 *   cost is that a straight ability check read off that readout doesn't show the penalty.
 */
export function exhaustionPenalty(char) {
  return -2 * exhaustionLevel(char);
}

/**
 * Speed after Exhaustion — "your Speed is reduced by 5 × your Exhaustion level feet" —
 * floored at 0 so six levels never render a negative. The stored `speed` stays the BASE
 * value the player typed and is what the Edit field still binds to, exactly the split
 * initiativeBonus → initiative already uses, so dropping a level restores it precisely.
 */
export function effectiveSpeed(char) {
  return Math.max(0, num(char.speed) - 5 * exhaustionLevel(char));
}

export function saveTotal(char, abilityKey) {
  const proficient = char.saveProficiencies.includes(abilityKey);
  let total = modFor(char, abilityKey) + (proficient ? characterPB(char) : 0);
  // #68: hand-computed extras, the mirror of skillTotal's — flat across every save, plus
  // a per-save one. Never recomputed from a formula, on purpose.
  total += num(char.saveBonusAll) + num(char.saveBonuses[abilityKey]);
  total += exhaustionPenalty(char);
  return total;
}

export function skillTotal(char, skillKey) {
  const skill = SKILL_BY_KEY.get(skillKey);
  if (!skill) return 0;

  const pb = characterPB(char);
  const proficient = char.skillProficiencies.includes(skillKey);
  const expert = char.skillExpertise.includes(skillKey);

  // Each toggle independently adds PB. Expertise-implies-proficiency (#5) is
  // enforced at the doors — toggleInArray for taps, normalizeCharacter for imports —
  // not here: the arithmetic stays permissive, so an illegal pair that somehow
  // leaks in degrades to one PB instead of guessing.
  let total = modFor(char, skill.ability);
  if (proficient) total += pb;
  if (expert) total += pb;
  // #57: hand-computed extras — a flat bonus to every skill and a per-skill one,
  // typed in once and retyped by hand if they ever change (item swapped, leveled
  // into a new feature). Never recomputed from a formula, on purpose.
  total += num(char.skillBonusAll) + num(char.skillBonuses[skillKey]);
  // #63: an ability check is a D20 Test. Living here rather than at each call site is
  // what makes passivePerception inherit it — a deliberate call, see the note there.
  total += exhaustionPenalty(char);
  return total;
}

/** A discreet stand-in for the prof/expertise checkboxes when the skill list is collapsed. */
export function skillMarker(char, skillKey) {
  if (char.skillExpertise.includes(skillKey)) return 'E';
  if (char.skillProficiencies.includes(skillKey)) return 'P';
  return '';
}

export function saveMarker(char, abilityKey) {
  return char.saveProficiencies.includes(abilityKey) ? 'P' : '';
}

/**
 * Passive Perception inherits the Exhaustion penalty through skillTotal (#63).
 *
 * By the letter of the rule a passive check "doesn't involve a roll" and so is not a
 * D20 Test — but a reduced Perception check reading as a reduced passive score is what
 * tables expect. Recorded here so it doesn't get "fixed" as a leak later.
 */
export function passivePerception(char) {
  return 10 + skillTotal(char, 'perception');
}

export function initiative(char) {
  // Initiative is a Dexterity check, so it takes the Exhaustion penalty like any other.
  return modFor(char, 'dex') + num(char.initiativeBonus) + exhaustionPenalty(char);
}

export function isSpellcaster(char) {
  return Boolean(char.spellcasting && char.spellcasting.ability);
}

/**
 * No Exhaustion penalty here on purpose — a DC is not a roll. See exhaustionPenalty.
 *
 * `dcBonus` (and `attackBonus` below) is the player's hand-typed extra — a magic item, mostly —
 * the same contract as saveBonusAll and an attack row's miscBonus. A non-caster still gets null:
 * a bonus to a number that does not exist is not a number either.
 */
export function spellSaveDC(char) {
  if (!isSpellcaster(char)) return null;
  return 8 + characterPB(char) + modFor(char, char.spellcasting.ability)
    + num(char.spellcasting.dcBonus);
}

export function spellAttackBonus(char) {
  if (!isSpellcaster(char)) return null;
  return characterPB(char) + modFor(char, char.spellcasting.ability)
    + num(char.spellcasting.attackBonus)
    + exhaustionPenalty(char);
}

/* ------------------------------------------------------------------ spell list (#141) */

/**
 * The spells stored at one level, as `{ spell, index }` pairs.
 *
 * The index is the position in the FLAT `spellcasting.spells` array, and it is the whole reason
 * this returns pairs rather than spells. The list is stored flat and grouped only at render
 * time, so a row's binding path and its Remove button both need where it really lives — group
 * by level and you have the display order, but `spells.2.name` is a different 2 in every
 * section. Storing it pre-grouped would have meant a migration plus a re-key on every level
 * edit, to save an arithmetic the renderer does once.
 *
 * A row whose level is missing, blank or unparseable counts as a cantrip rather than vanishing
 * from the sheet: hand-edited and imported files reach this (storage merges over the template
 * but does not police types), and a spell the player can't see is worse than one filed wrong.
 */
export function spellsAtLevel(char, level) {
  const target = Number(level);
  const all = (char.spellcasting && char.spellcasting.spells) || [];
  const pairs = [];
  for (let index = 0; index < all.length; index += 1) {
    const raw = Number(all[index].level);
    const at = Number.isFinite(raw) ? raw : 0;
    if (at === target) pairs.push({ spell: all[index], index });
  }
  return pairs;
}

/**
 * Whether a spell of this level is something you PREPARE (#158).
 *
 * Cantrips are not. In the 2024 rules a cantrip is always known and always available: it is never
 * prepared and never counts against a prepared-spells limit. So the card offers no tick on a
 * cantrip row and counts none of them as prepared.
 *
 * This is one of the few rules the app encodes, and it belongs in the same list as the long-rest
 * recovery and the 2024 exhaustion penalty: it is class-independent, needs no knowledge of any
 * prepare limit, and cannot be got wrong. It differs from those in one way worth naming, because
 * the rest are all hand-overridable and this one removes a control: a `prepared: true` already
 * stored against a cantrip is left exactly where it is — it round-trips through export/import
 * untouched, and it comes back the moment a player re-files that spell at a real level. What
 * changes is that nothing counts it and nothing shows a control for it.
 */
export function canPrepare(level) {
  const at = Number(level);
  return Number.isFinite(at) && at > 0;
}

/**
 * The rows a count runs over: one level's, or — with `level` omitted — the whole preparable
 * list, which skips cantrips (#158) so a stale tick or flag on one, from an old save or from
 * re-filing a spell down to level 0, cannot inflate a card total from a row that no longer shows
 * a control to clear it. Asking for level 0 explicitly still counts what is stored there, because
 * that is what the caller asked for and a count should not pretend the data says something else.
 */
function countedSpells(char, level) {
  const all = (char.spellcasting && char.spellcasting.spells) || [];
  return level == null
    ? all.filter((spell) => canPrepare(spell.level))
    : spellsAtLevel(char, level).map((row) => row.spell);
}

/**
 * How many spells are ticked prepared — at one level, or across the whole preparable list when
 * `level` is omitted. Counting a checkbox the player ticked is arithmetic, not a rule: nothing
 * here stops them from ticking more than `spellcasting.preparedMax`.
 *
 * An ALWAYS-prepared spell is not counted, whatever its tick says. In the 2024 rules a spell a
 * subclass, species, feat or item gives you is always prepared and does not count against the
 * number you may prepare — so this is the number that is compared with that limit, and folding
 * the always-prepared ones in would make every Cleric look over it from level 1. Its stored
 * `prepared` is left alone, so unflagging it brings the old tick back.
 */
export function preparedCount(char, level) {
  return countedSpells(char, level).filter((spell) => spell.prepared && !spell.alwaysPrepared).length;
}

/** How many spells are flagged always prepared — at one level, or across the preparable list. */
export function alwaysPreparedCount(char, level) {
  return countedSpells(char, level).filter((spell) => spell.alwaysPrepared).length;
}

/**
 * The count beside a level heading ("2 of 4 · 1 always"), or beside the card title with `level`
 * omitted ("6 prepared · 3 always"). Here rather than in the renderer so the arithmetic of the
 * sentence is in the suite.
 *
 * The "of N" counts the spells at that level the player CHOOSES between — the always-prepared ones
 * are taken out of it, not just out of the numerator. "2 of 6" over a section holding two ★ rows
 * would say four spells were unprepared when two of those four are ready every day; "2 of 4 ·
 * 2 always" accounts for all six rows. Each part is dropped when it is empty, so a level holding
 * only always-prepared spells reads "2 always" rather than "0 of 0 · 2 always".
 *
 * Cantrips read as a plain count (#158): a cantrip is always available, so there is no "of" to
 * state and no flag worth calling out.
 */
export function preparedSummary(char, level) {
  const always = alwaysPreparedCount(char, level);
  const tail = always > 0 ? ` · ${always} always` : '';
  if (level == null) return `${preparedCount(char)} prepared${tail}`;

  const known = spellsAtLevel(char, level).length;
  if (known === 0) return '';
  if (!canPrepare(level)) return String(known);
  const chosen = known - always;
  if (chosen === 0) return `${always} always`;
  return `${preparedCount(char, level)} of ${chosen}${tail}`;
}

/**
 * Whether more spells are ticked than the class allows — the Prepared spells tile's red cue. Only
 * ever a cue: nothing refuses the tick, and the DM may well allow it. A limit of 0 is "not
 * tracked" (see blankCharacter), so it is never exceeded.
 */
export function isOverPrepared(char) {
  const max = num(char.spellcasting && char.spellcasting.preparedMax);
  return max > 0 && preparedCount(char) > max;
}

/**
 * A spell's casting time as the short tag its row shows on the one visible line: A, BA, R, or a
 * length for the slow ones ("10 min", "1 hr"). `long` is the same thing spelled out, for a
 * screen reader and a hover title. null means "show nothing" — an empty field, or text this does
 * not recognise, whose full wording is still one tap away in the row's details.
 *
 * Read from the FIRST clause only. The SRD hangs riders off a comma ("Reaction, which you take
 * when you see a creature … casting a spell") and alternatives off a parenthesis ("Action
 * (Overgrowth) or 8 hours (Enrichment)"), and a rider can name another kind of action — the
 * first clause is the casting time, the rest is when or why. Bonus is tested before action
 * because "bonus action" contains it; "reaction" cannot match `\baction` at all.
 *
 * Never stored: the field stays the player's free text, and this is recomputed on every render,
 * so a casting time typed as "1 bonus action" or pasted from the book reads the same.
 *
 * "R" is Reaction, not Ritual. A ritual is an R too — the 2024 book's spell lists use it — but
 * the row draws that one in a CIRCLE, in the accent colour (`.row__ritual`), beside this bare
 * soft-ink tag; the circle is the whole distinction, so this one must never grow one.
 */
export function castingTimeTag(text) {
  const clause = String(text ?? '').toLowerCase().split(/[,(]/)[0].trim();
  if (!clause) return null;
  if (/\bbonus\b/.test(clause)) return { short: 'BA', long: 'Bonus action' };
  if (/\breaction\b/.test(clause)) return { short: 'R', long: 'Reaction' };
  if (/\baction\b/.test(clause)) return { short: 'A', long: 'Action' };
  const time = clause.match(/(\d+)\s*(minutes?|mins?|hours?|hrs?)\b/);
  if (!time) return null;
  const count = Number(time[1]);
  const minutes = time[2].startsWith('m');
  return {
    short: `${count} ${minutes ? 'min' : 'hr'}`,
    long: `${count} ${minutes ? 'minute' : 'hour'}${count === 1 ? '' : 's'}`,
  };
}

/**
 * Whether a spell's duration says it needs Concentration — the circled C on its row.
 *
 * Read out of the free-text duration and never stored, like the casting-time tag above, because
 * the duration already IS the fact: "Concentration, up to 1 minute" is how the SRD and the book
 * write every concentration spell (all 133 in the library, and every extra), so you cannot type a
 * concentration spell's duration correctly without saying so. That is also why it needs no
 * backfill: every spell already on a sheet, picked or typed, carries the C the moment its
 * duration says "Concentration", with nothing to migrate.
 *
 * Anywhere in the text, as a whole word, so a hand-typed "1 min (conc.)" counts and
 * "concentrated" does not.
 */
export function isConcentration(text) {
  return /\bconc(?:entration)?\b/i.test(String(text ?? ''));
}

/**
 * Whether a spell's casting time says it can be cast as a ritual — the circled R on its row.
 *
 * The twin of isConcentration, off the casting time instead of the duration: the SRD and the 2024
 * book write a ritual into its casting time ("Action or Ritual", "1 minute or Ritual"), all 29 in
 * the library, so being a ritual is a fact about the spell the row already carries, not a choice
 * for the player to tick (the owner's call, 2026-11-04 — it was a stored flag until then; see
 * normalizeSpells in storage.js for what happened to the ticks).
 *
 * A whole word anywhere, so a hand-typed "1 action (ritual)" counts and "spiritual" does not.
 * castingTimeTag reads only the first clause, so "Action or Ritual" is still tagged A.
 */
export function isRitual(text) {
  return /\britual\b/i.test(String(text ?? ''));
}

/* ------------------------------------------------------------ attack to-hit (#84) */

/**
 * An attack row derives its to-hit only when it names a governing ability. '' is Custom —
 * the mode every pre-existing row backfills into — where the free-text `bonus` stands.
 *
 * An unrecognised string (a hand-edited file, a key we later rename) is read as Custom
 * rather than derived: modFor would happily return +0 for it, and quietly showing +0 in
 * place of what the player typed is the one outcome worth ruling out by construction.
 */
export function isDerivedAttack(attack) {
  return Boolean(attack) && ABILITY_KEYS.has(attack.ability);
}

/**
 * A weapon attack is a D20 Test, so it takes the Exhaustion penalty like every other total
 * this sheet derives. The governing ability is per-row DATA, not static metadata the way a
 * skill's is — a rapier is DEX for one character and STR for the next — so unlike
 * skillTotal(char, key) this takes the row itself.
 *
 * `proficient` is deliberately per-row arithmetic and does NOT read #69's free-text weapon
 * proficiencies: that field records WHAT you are proficient with in the player's own words,
 * which the app cannot match against an attack named "Dagger (offhand)". One is prose, one
 * is a number — only this one is authoritative for the total.
 */
export function attackToHit(char, attack) {
  return modFor(char, attack.ability)
    + (attack.proficient ? characterPB(char) : 0)
    + num(attack.miscBonus)
    + exhaustionPenalty(char);
}

/**
 * The Speed treatment for a to-hit the player typed by hand: a plain signed integer is
 * arithmetic we can safely do, so the Exhaustion penalty lands on it; anything else
 * ("+5 (adv)", "+5/+0", "1d20+5") is echoed verbatim, exactly as render's `raw` case does.
 * The STORED string is never rewritten — dropping the exhaustion level restores it exactly.
 */
function adjustedBonusText(char, bonus) {
  const text = String(bonus ?? '').trim();
  // formatMod prints a real minus sign, so accept one back: a value copied out of a readout
  // must not stop being a number the moment it is pasted into the field.
  const signed = text.replace(/^−/, '-');
  if (!/^[+-]?\d+$/.test(signed)) return text;
  return formatMod(Number(signed) + exhaustionPenalty(char));
}

/**
 * What a row's to-hit readout shows, in either mode — the one string render.js asks for.
 * Blank stays blank: a row with no to-hit yet should read as empty, not as a confident +0.
 */
export function attackHit(char, attack) {
  if (!attack) return '';
  if (isDerivedAttack(attack)) return formatMod(attackToHit(char, attack));
  return adjustedBonusText(char, attack.bonus);
}

/**
 * Damage eats temporary hit points first, then real ones. Current HP floors at 0.
 *
 * This is the only D&D rule the app applies to a STORED value, and it is a convenience
 * rather than a ruling: max/current/temp all stay directly editable so the player can
 * override it. (Exhaustion, #63, reduces recomputed readouts only — nothing stored.)
 * Returns a new hp object; it does not mutate the one passed in.
 */
export function applyDamage(hp, amount) {
  const dmg = Math.max(0, num(amount));
  const temp = num(hp.temp);
  const absorbed = Math.min(temp, dmg);
  return {
    ...hp,
    temp: temp - absorbed,
    current: Math.max(0, num(hp.current) - (dmg - absorbed)),
  };
}

/** Healing tops out at max HP, unless max is unset (0), in which case it is unbounded. */
export function applyHealing(hp, amount) {
  const heal = Math.max(0, num(amount));
  const max = num(hp.max);
  const current = num(hp.current);
  const raw = current + heal;
  const capped = max > 0 ? Math.min(max, raw) : raw;
  // Healing only ever raises current — never lower it, even when a hand-edited
  // current already sits above max.
  return { ...hp, current: Math.max(current, capped) };
}

/**
 * What a long rest does to hit points: every lost point back, temp HP cleared (#106).
 *
 * Two things it deliberately does NOT do, both of which the old inline `hp.current = hp.max`
 * in state.js got wrong:
 *
 * 1. **Max 0 means "not tracked", never "a ceiling of zero."** Max HP is Edit-gated and starts
 *    at 0, so a player noting their current HP without ever opening Edit is the ordinary path,
 *    not a corner case — and resting used to drop them to 0. Worse, silently: the `.is-dying`
 *    cue requires `max > 0`, so nothing on screen flagged it. `applyHealing` already treats an
 *    unset max as unbounded rather than as a cap; this now agrees with it.
 * 2. **It never lowers a current that sits above max.** That is exactly `applyHealing`'s rule
 *    ("healing only ever raises current"), and a rest is the largest heal in the game — it
 *    should not be the one healing effect that can cost you hit points. A hand-set 30 with a
 *    max of 20 is a deliberate override, and there is no undo for character data (#107).
 *
 * Returns a new hp object; never mutates.
 */
export function restoreHp(hp) {
  const max = num(hp.max);
  const current = num(hp.current);
  return { ...hp, current: Math.max(current, max), temp: 0 };
}

/**
 * Interpret what a player typed into the Current HP field — the sole HP-change control now
 * that the +/- steppers and the Damage/Heal buttons are gone. A *signed* value is a delta:
 * `-8` takes 8 damage (through temp first, via applyDamage), `+5` heals 5 (capped at max, via
 * applyHealing). A *bare* number sets current HP outright — the hand-override that keeps this
 * a tracker, not a rules engine (it may sit above max). Blank or non-numeric input is a no-op.
 * Returns a new hp object; never mutates.
 */
export function applyHpInput(hp, raw) {
  const text = hpInputText(raw);
  if (text === '') return { ...hp };
  const n = Number(text);
  if (!Number.isFinite(n)) return { ...hp };
  // A leading + or - marks a delta; a bare number is an absolute set.
  if (/^[+-]/.test(text)) {
    return n < 0 ? applyDamage(hp, -n) : applyHealing(hp, n);
  }
  return { ...hp, current: n };
}

/**
 * Trim, and accept a real minus sign (U+2212) as a hyphen — the same normalization
 * `adjustedBonusText` does, and for a sharper reason here.
 *
 * `formatMod` prints U+2212 on every modifier readout on the sheet, and the Current HP field's
 * own tooltip used to spell its example "−8 for damage" with it. `/^[+-]/` below does not match
 * U+2212 and `Number('−8')` is NaN, so the app rejected the exact string it told the player to
 * type — silently: the field repainted the old value and nothing was announced (#74).
 */
function hpInputText(raw) {
  return String(raw ?? '').trim().replace(/^−/, '-');
}

/**
 * One sentence describing what an HP entry just did — for the screen AND for assistive tech.
 *
 * #74's remaining defects are all silence, not arithmetic: the field runs two contracts (a bare
 * number sets, a signed one is a delta through temp) and never says which one fired, so `19` and
 * `-1` quietly disagree whenever temp is up. #100 gave screen-reader users a spoken result; this
 * is the same string, so a sighted player gets the same disclosure instead of a hover tooltip.
 *
 * Pure, and it takes the raw entry as well as the before/after so it can distinguish "nothing
 * changed" from "I could not read that" — the second being the failure the U+2212 bug produced.
 * Returns '' when there is genuinely nothing to say, which the caller treats as "announce
 * nothing" rather than as an empty message.
 */
export function describeHpChange(before, after, raw = '') {
  const text = hpInputText(raw);
  const wasDelta = /^[+-]/.test(text);
  const curBefore = num(before.current);
  const curAfter = num(after.current);
  const tempBefore = num(before.temp);
  const tempAfter = num(after.temp);
  const max = num(after.max);
  const total = max > 0 ? `${curAfter} of ${max}` : `${curAfter}`;

  // Blank is not a mistake — it is a field the player cleared, or blurred without typing.
  if (text === '') return '';
  if (!Number.isFinite(Number(text))) return `Couldn’t read “${String(raw).trim()}”. Hit points unchanged.`;

  const absorbed = Math.max(0, tempBefore - tempAfter);
  const lost = curBefore - curAfter;
  const gained = curAfter - curBefore;
  // Report the amount ENTERED, then the result — so the sentence reads "what you asked for,
  // what you got", and a clamp shows up as the gap between them. Reporting the effect instead
  // says "Took 3" when you typed -9 at 3 hit points, which reads as the app mishearing you.
  const entered = Math.abs(Number(text));

  let what;
  if (curAfter === curBefore && absorbed === 0) {
    /*
     * A DELTA that moved nothing is worth saying — healing at full hit points looks exactly
     * like the app ignoring you otherwise.
     *
     * A bare number that changed nothing is not. It is overwhelmingly the idempotent re-commit
     * that fires when the field blurs after Enter already committed: the handler repaints the
     * field to the absolute result, so the eventual `change` arrives carrying that number.
     * Narrating it would replace "Took 8. Temp absorbed 5…" with "No change." a moment later.
     */
    if (!wasDelta) return '';
    what = 'No change.';
  } else if (wasDelta && (lost > 0 || absorbed > 0)) {
    if (absorbed === 0) what = `Took ${entered}.`;
    else if (lost === 0) what = `Took ${entered}. Temp absorbed all of it, ${tempAfter} left.`;
    else what = `Took ${entered}. Temp absorbed ${absorbed}, ${lost} off hit points.`;
  } else if (wasDelta) {
    what = `Healed ${entered}.`;
  } else {
    // The disclosure that closes #74's second acceptance bullet: an absolute set leaves temp
    // alone, which is exactly where it diverges from the delta contract.
    what = tempAfter > 0 ? `Set to ${curAfter}. Temp ${tempAfter} unchanged.` : `Set to ${curAfter}.`;
  }

  const parts = [what, `Now ${total}${tempAfter > 0 && wasDelta ? `, temp ${tempAfter}` : ''}.`];
  // Matches the `.is-dying` treatment a sighted player gets at the same moment (render.js).
  if (max > 0 && curAfter <= 0) parts.push('At 0 — make death saving throws.');
  return parts.join(' ');
}

/**
 * A 2024 long rest restores every spent Hit Point Die — each pool goes back to its total.
 * (The 2014 rule regained only half, rounded down; 2024 dropped that, and with it any
 * question of which pool a multiclass character recovers into.) New pools; never mutates.
 */
export function restoreHitDice(pools) {
  return pools.map((pool) => ({ ...pool, remaining: num(pool.total) }));
}

/**
 * A long rest refills every class resource to its total. #140 shipped with a rest leaving them
 * alone, on the grounds that recovery is per-resource and this app holds no class knowledge; the
 * owner reversed that (2026-10-21), and for class resources the 2024 rules agree — one that comes
 * back on a short rest comes back on a long rest too.
 *
 * The two edge cases are the HP ones. A resource with no total is not tracked (0 means "not
 * tracked", never "a ceiling of zero", #106), so it is left as it is rather than "refilled" to
 * nothing; and a hand-set count above its total is kept, because a rest never takes anything away
 * (#107). New rows; never mutates.
 *
 * A row the player has marked `keepOnRest` is left exactly as it is. That is for the rows the
 * paragraph above calls a hand edit: a count kept in this tile that is not a class resource and
 * that a rest must not touch — a curse's level climbing toward its end, an item whose charges
 * never return. Marking it is the player's call, under Edit; the app still knows no class.
 */
export function restoreResources(rows) {
  return rows.map((row) => {
    const total = num(row.total);
    if (row.keepOnRest) return { ...row };
    return total > 0 ? { ...row, remaining: Math.max(num(row.remaining), total) } : { ...row };
  });
}
