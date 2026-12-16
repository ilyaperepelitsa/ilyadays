// @ts-check
/** Read-only projections. No planner choices or gym preferences are applied by browsing.
 * @typedef {import("./types").Program} Program
 * @typedef {import("./types").Gym} Gym
 */
import { EXERCISES, exerciseById } from "./catalog.mjs";
import { effectiveAvailability, inventoryView } from "./gyms-core.mjs";
import { exerciseChecks, linkedItems } from "./gym-inventory.mjs";
import { enforcePlanPreferences, exerciseAllowed } from "./plan-preferences.mjs";
import { resetToTemplate, swapCandidates } from "./program-edit.mjs";
import { needsEquipment } from "./session.mjs";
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
  return {
    gym, available, mark: free ? /** @type {const} */ ("free") : mark,
    items: free ? [] : linkedItems(gym, id),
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
  return slots.map(slot => {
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
    return { slotId: slot.slotId, direct: option(slot.exerciseId), alternatives };
  });
}
