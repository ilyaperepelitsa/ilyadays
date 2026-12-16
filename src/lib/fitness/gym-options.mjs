// @ts-check
/** Read-only projections. No planner choices or gym preferences are applied by browsing.
 * @typedef {import("./types").Program} Program
 * @typedef {import("./types").Gym} Gym
 */
import { EXERCISES, exerciseById } from "./catalog.mjs";
import { effectiveAvailability, inventoryView } from "./gyms-core.mjs";
import { exerciseChecks, linkedItems } from "./gym-inventory.mjs";
import { enforcePlanPreferences, exerciseAllowed } from "./plan-preferences.mjs";
import { resetToTemplate, swapCandidates, swapSlot } from "./program-edit.mjs";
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
  const plan = previewProgram(program, templateId);
  const views = gyms.map(g => inventoryView(g, { exercises: EXERCISES }));
  const slots = plan.days.flatMap(d => d.slots);
  return plan.days.flatMap((day, dayIndex) => day.slots.map(slot => {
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
}

/** Ephemeral comparison only. Never copy observation details into a program or stored draft.
 * @param {ReturnType<typeof match>} setup */
export function reviewSetup({ evidence, available, items, checks }) {
  return { evidence, available, details: JSON.stringify([items, checks]) };
}

/** @typedef {ReturnType<typeof reviewSetup>} ReviewedSetup
 * @typedef {{dayKey:string, slotId:string, from:string, to:string, reviewed?:ReviewedSetup}} GymChoice
 * @typedef {{gymId:string, programId:string, choices:GymChoice[]}} GymMix */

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
    if (seen && (seen.evidence !== setup.evidence || seen.available !== setup.available ||
        seen.details !== reviewSetup(setup).details)) return null;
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
 * @param {Program} candidate @param {Gym} gym @param {GymChoice} change */
export function gymOverride(candidate, gym, change) {
  const slot = candidate.days.find(d => d.key === change.dayKey)?.slots.find(s => s.slotId === change.slotId);
  if (!slot) return null;
  const view = inventoryView(gym, { exercises: EXERCISES });
  const actual = resolveExercise(slot, view, undefined, candidate);
  return actual !== slot.exerciseId ? actual : null;
}

/** Only slot and gym references follow a swap through the tab's existing draft.
 * @typedef {{gymId: string, dayKey: string, slotId: string, to: string}} DraftGymRef
 * @param {Program} base @param {Program} next @param {DraftGymRef[]} [prior]
 * @param {GymMix|null} [mix] @returns {DraftGymRef[]} */
export function draftGymRefs(base, next, prior = [], mix = null) {
  const added = mix?.choices.map(({ dayKey, slotId, to }) => ({ dayKey, slotId, to, gymId: mix.gymId })) ?? [];
  return [...prior, ...added].filter(({ dayKey, slotId, to }) => {
    const slot = next.days.find(d => d.key === dayKey)?.slots.find(s => s.slotId === slotId);
    const original = base.days.find(d => d.key === dayKey)?.slots.find(s => s.slotId === slotId);
    return slot?.exerciseId === to && original?.exerciseId !== to;
  });
}

/** Check every draft day, regardless of which gym or filter is open.
 * @param {Record<string,Gym>} gyms @param {DraftGymRef[]} [refs] */
export function blockedGymSwaps(gyms, refs = []) {
  return refs.filter(ref => !gyms[ref.gymId] || gyms[ref.gymId].missing.includes(ref.to));
}
