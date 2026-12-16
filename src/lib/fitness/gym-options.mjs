// @ts-check
/** Read-only projections. No planner choices or gym preferences are applied by browsing.
 * @typedef {import("./types").Program} Program
 * @typedef {import("./types").Gym} Gym
 */
import { EXERCISES, exerciseById } from "./catalog.mjs";
import { effectiveAvailability, inventoryView } from "./gyms-core.mjs";
import { exerciseChecks, linkedItems } from "./gym-inventory.mjs";
import { enforcePlanPreferences, exerciseAllowed } from "./plan-preferences.mjs";
import { resetToTemplate, swapCandidates, swapSlot, templateSlotOf } from "./program-edit.mjs";
import { needsEquipment, resolveExercise } from "./session.mjs";
import { LEGS_TEMPLATE_ID, TEMPLATES, withLegs } from "./templates.mjs";

/** Normal templates mirror the editor, including its exclusions. The standalone
 * add-on is a catalog preview, independent of the current program's scope.
 * @param {Program} program @param {string} templateId */
export function previewProgram(program, templateId) {
  const template = TEMPLATES.find(t => t.id === templateId);
  if (!template) return enforcePlanPreferences(program);
  if (template.id === LEGS_TEMPLATE_ID) {
    return withLegs({ ...program, days: [], preferences: undefined }, program.updatedAt, { id: program.id });
  }
  return resetToTemplate(template.id, program.goal, template.daysPerWeek, program.updatedAt, { from: program });
}

/** @param {Gym} gym @param {string} id */
function match(gym, id) {
  const { mark, available } = effectiveAvailability(gym, id);
  const free = !needsEquipment(id);
  const items = free ? [] : linkedItems(gym, id);
  // A checklist can permit an unknown exercise. That permission is not evidence.
  const probable = mark === "unknown" && !gym.unverified?.includes(id) &&
    items.some(item => item.confidence === "probable");
  /** @type {"free" | "missing" | "has" | "probable" | "unknown"} */
  const evidence = mark === "missing" ? mark : free ? "free" : probable ? "probable" : mark;
  // Exploring an unverified setup is a program choice, never a gym mark.
  const feasible = available && (evidence === "has" || evidence === "free");
  const uncertain = evidence === "probable" || evidence === "unknown";
  return {
    gym, available, mark: free ? /** @type {const} */ ("free") : mark, items, evidence,
    feasible, uncertain, previewable: feasible || uncertain,
    checks: !free && mark === "unknown" ? exerciseChecks(gym, id) : [],
  };
}

/** Compare every original slot with the same choices as Program → Swap.
 * Build the list before checking a gym so an explicit absence stays visible.
 * @param {Program} program @param {Gym[]} gyms @param {string} [templateId] */
export function compareGymOptions(program, gyms, templateId = "") {
  return gymMatrix(program, gyms, templateId).rows;
}

/** All days, including empty ones, come from the same filtered plan as the rows.
 * @param {Program} program @param {Gym[]} gyms @param {string} [templateId] */
export function gymMatrix(program, gyms, templateId = "") {
  const plan = previewProgram(program, templateId);
  const views = gyms.map(g => inventoryView(g, { exercises: EXERCISES }));
  const slots = plan.days.flatMap(d => d.slots);
  const rows = plan.days.flatMap((day, dayIndex) => day.slots.map(slot => {
    const original = exerciseById(slot.exerciseId);
    /** @param {string} id */
    const option = id => ({
      id, equipment: exerciseById(id)?.equipment,
      programOnly: id !== slot.exerciseId && !original?.alternatives.includes(id),
      alsoIn: slots.filter(s => s !== slot && s.exerciseId === id).map(s => s.slotId),
      matches: views.map(gym => match(gym, id)),
    });
    const alternatives = swapCandidates(slot.exerciseId)
      .filter(c => exerciseAllowed(plan, exerciseById(c.id)))
      .map(c => option(c.id));
    return { dayKey: day.key, dayName: day.name, dayNumber: dayIndex + 1, slotId: slot.slotId,
      direct: option(slot.exerciseId), alternatives };
  }));
  const days = plan.days.map((day, i) => ({ dayKey: day.key, dayName: day.name, dayNumber: i + 1 }));
  return { days, rows };
}

/** Ephemeral comparison only. Never copy observation details into a program or stored draft.
 * @param {ReturnType<typeof match>} setup */
export function reviewSetup({ evidence, available, items, checks }) {
  return { evidence, available, details: JSON.stringify([items, checks]) };
}

/** @param {ReviewedSetup} seen @param {ReturnType<typeof match>} current */
function stillReviewed(seen, current) {
  return seen.evidence === current.evidence && seen.available === current.available &&
    seen.details === reviewSetup(current).details;
}

/** @typedef {ReturnType<typeof reviewSetup>} ReviewedSetup
 * @typedef {{dayKey:string, slotId:string, from:string, to:string, reviewed?:ReviewedSetup}} GymChoice
 * @typedef {{gymId:string, programId:string, revision?:string, choices:GymChoice[]}} GymMix */

/** Read the current evidence for the original target even when browsing another gym.
 * @param {Gym} gym @param {string} id */
export function gymSetup(gym, id) {
  return match(inventoryView(gym, { exercises: EXERCISES }), id);
}

/** Keep a preview tied to one gym and one version. Reject the whole mix if a slot,
 * preference or evidence changed, including rows hidden by a day filter.
 * @param {Program} program @param {Gym} gym @param {GymMix} mix @param {string} at
 * @returns {Program | null} */
export function previewGymMix(program, gym, mix, at) {
  if (mix.revision && mix.revision !== programRevision(program)) return null;
  if (mix.gymId !== gym.id || mix.programId !== program.id || !mix.choices.length) return null;
  const rows = compareGymOptions(program, [gym]);
  const used = new Set();
  let next = program;
  for (const change of mix.choices) {
    const row = rows.find(r => r.dayKey === change.dayKey && r.slotId === change.slotId);
    if (!row || used.has(row) || row.direct.id !== change.from) return null;
    const setup = row.alternatives.find(a => a.id === change.to)?.matches[0];
    if (!setup?.previewable) return null;
    // Require a deliberate preview of the current evidence. A previously confirmed
    // selection cannot silently become an uncertain one on the way to the draft.
    const seen = change.reviewed;
    if (!seen && setup.uncertain) return null;
    if (seen && !stillReviewed(seen, setup)) return null;
    used.add(row);
    next = swapSlot(next, row.dayKey, row.slotId, change.to, at);
  }
  // A repeated movement on different days is fine. Don't put a replacement
  // in two slots on the same day (including the two sides of a superset).
  for (const change of mix.choices) {
    const day = next.days.find(d => d.key === change.dayKey);
    if (day?.slots.filter(s => s.exerciseId === change.to).length !== 1) return null;
  }
  return next;
}

/** A program edit never rewrites the gym's own preferences. Surface the exercise
 * Train will actually resolve when gym settings cause a substitution.
 * @param {Program} candidate @param {Gym} gym @param {Pick<GymChoice, "dayKey" | "slotId">} change */
export function gymOverride(candidate, gym, change) {
  const slot = candidate.days.find(d => d.key === change.dayKey)?.slots.find(s => s.slotId === change.slotId);
  if (!slot) return null;
  const view = inventoryView(gym, { exercises: EXERCISES });
  const actual = resolveExercise(slot, view, undefined, candidate);
  return actual !== slot.exerciseId ? actual : null;
}

/** Only the identifiers are stored in sessionStorage. Review details stay in memory.
 * @typedef {{gymId: string, dayKey: string, slotId: string, to: string, reviewed?: ReviewedSetup}} DraftGymRef
 * @param {Program} base @param {Program} next @param {DraftGymRef[]} [prior]
 * @param {GymMix|null} [mix] @param {Program} [previous] @returns {DraftGymRef[]} */
export function draftGymRefs(base, next, prior = [], mix = null, previous = base) {
  const added = mix?.choices.map(({dayKey, slotId, to, reviewed}) => ({dayKey, slotId, to, gymId: mix.gymId, reviewed})) ?? [];
  const slots = next.days.flatMap(day => day.slots.map(slot => ({dayKey: day.key, slot})));
  const original = base.days.flatMap(day => day.slots);
  const rebuilt = previous.templateId !== next.templateId;
  return [...prior, ...added].flatMap(ref => {
    // Custom plans move stable slot IDs between days. Template rebuilds can give
    // a carried swap a new ID, keyed by the template exercise (see setDays).
    const template = rebuilt && prior.includes(ref) && templateSlotOf(previous, ref.slotId);
    return slots.filter(({slot}) => {
      if (slot.exerciseId !== ref.to) return false;
      if (template) return slot.replaces?.includes(template.exerciseId) &&
        templateSlotOf(next, slot.slotId)?.exerciseId === template.exerciseId;
      if (slot.slotId === ref.slotId) return true;
      // Additional, non-template slots can also be renumbered on rebuild.
      if (!rebuilt || !prior.includes(ref) || templateSlotOf(next, slot.slotId)) return false;
      const old = previous.days.find(d => d.key === ref.dayKey)?.slots.find(s => s.slotId === ref.slotId);
      return old?.exerciseId === slot.exerciseId && JSON.stringify(old.replaces) === JSON.stringify(slot.replaces);
    }).filter(({slot}) => base.templateId !== next.templateId ||
      !original.some(s => s.slotId === slot.slotId && s.exerciseId === ref.to))
      .map(({dayKey, slot}) => ({ ...ref, dayKey, slotId: slot.slotId }));
  });
}

/** Current restrictions on every matrix choice, including days not on screen.
 * @param {Record<string,Gym>} gyms @param {DraftGymRef[]} [refs] */
export function blockedGymSwaps(gyms, refs = []) {
  return refs.filter(ref => {
    const gym = gyms[ref.gymId];
    if (!gym) return true;
    const current = gymSetup(gym, ref.to);
    return !current.previewable || !ref.reviewed || !stillReviewed(ref.reviewed, current);
  });
}

/** Default programs share an epoch timestamp and ID across several goals and schedules.
 * @param {Program} p */
export function programRevision(p) {
  return JSON.stringify([p.id, p.version, p.updatedAt, p.templateId, p.goal, p.daysPerWeek]);
}
