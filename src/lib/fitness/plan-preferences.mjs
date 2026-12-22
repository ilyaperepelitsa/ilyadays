// @ts-check
/** Durable training preferences shared by construction, edits and template conversion. */
import { allowsTargets, trainingPreferences } from './training-scope.mjs';
import { exerciseById, groupOfMuscle } from './catalog.mjs';
export { LOWER_BODY_GROUPS, trainingPreferences } from './training-scope.mjs';

/** @typedef {import('./types').Program} Program */
/** @typedef {import('./types').Exercise} Exercise */

/** Put chosen muscles first without adding sets or splitting supersets. Explicit manual reordering stays possible.
 * @param {Program} program @param {{exerciseById:(id:string)=>Exercise|undefined}} [catalog] @returns {Program} */
export function prioritizeFocus(program, catalog = { exerciseById }) {
  const selected = program.preferences?.focusGroups ?? [];
  if (!selected.length) return program;
  const score = (/** @type {import('./types').ExerciseSlot[]} */ slots) => Math.min(1000, ...slots.flatMap((slot) =>
    (catalog.exerciseById(slot.exerciseId)?.primary ?? []).map((m) => {
      const i = selected.indexOf(groupOfMuscle(m)); return i < 0 ? 1000 : i;
    })));
  return { ...program, days: program.days.map((day) => {
    const seen = new Set();
    const blocks = day.slots.flatMap((slot) => {
      if (!slot.superset) return [[slot]];
      if (seen.has(slot.superset)) return [];
      seen.add(slot.superset); return [day.slots.filter((s) => s.superset === slot.superset)];
    });
    return { ...day, slots: blocks.sort((a, b) => score(a) - score(b)).flat() };
  }) };
}

/** Surface a requested target that the current draft does not train directly (for example after a manual removal).
 * @param {Program} program @param {{exerciseById:(id:string)=>Exercise|undefined}} [catalog] */
export function uncoveredFocus(program, catalog = { exerciseById }) {
  const direct = new Set(program.days.flatMap((day) => day.slots.flatMap((slot) =>
    (catalog.exerciseById(slot.exerciseId)?.primary ?? []).map(groupOfMuscle))));
  return (program.preferences?.focusGroups ?? []).filter((group) => !direct.has(group));
}

/** Explicit exclusions concern target muscles, rather than every stabilizer involved in a movement.
 * @param {Program} program @param {Exercise | null | undefined} exercise */
export function exerciseAllowed(program, exercise) {
  if (!program.preferences) return true; // legacy programs retain their documented behavior
  if (!exercise) return false;
  return allowsTargets(program.preferences, exercise.pattern, exercise.primary.map(m => groupOfMuscle(m) ?? m));
}

/** Apply exclusions without inserting replacement exercises or changing the user's day order.
 * @param {Program} program @param {{exerciseById:(id:string)=>Exercise|undefined}} [catalog] @returns {Program} */
export function enforcePlanPreferences(program, catalog = { exerciseById }) {
  if (!program.preferences) return program;
  const preferences = trainingPreferences(program.preferences, program.goal);
  const scoped = { ...program, preferences };
  return { ...scoped, days: program.days.map((day) => {
    const slots = day.slots.filter((s) => exerciseAllowed(scoped, catalog.exerciseById(s.exerciseId)));
    const pairs = slots.reduce((map, s) => { if (s.superset) map.set(s.superset, (map.get(s.superset) ?? 0) + 1); return map; }, new Map());
    const focus = [...new Set(slots.flatMap((s) => (catalog.exerciseById(s.exerciseId)?.primary ?? []).map(groupOfMuscle)))].filter((g) => g !== "other" && !preferences.excludedGroups.includes(g));
    return { ...day, focus, slots: slots.map((s) => {
      if (!s.superset || (pairs.get(s.superset) ?? 0) > 1) return s;
      const out = { ...s }; delete out.superset; return out;
    }) };
  }).filter((day) => day.key !== "L" || day.slots.length > 0) };
}
