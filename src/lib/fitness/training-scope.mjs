// @ts-check
// Small enough for catalog cards. The server supplies only pattern and primary groups.
import registry from "../../../content/fitness/registry.json" with { type: "json" };

/** @typedef {import('./types').TrainingPreferences} TrainingPreferences */
/** @typedef {import('./types').GoalMode} GoalMode */
const GOALS = new Set(['strength', 'hypertrophy', 'recomp', 'endurance', 'maintenance']);
const GROUP_IDS = new Set(registry.groups.map((g) => g.id));
export const LOWER_BODY_GROUPS = Object.freeze(['quads', 'hamstrings', 'adductors', 'glutes', 'calves']);
const LOWER = new Set(LOWER_BODY_GROUPS);
// Loaded carries load the lower body even when grip is the main catalog muscle.
const LOWER_PATTERNS = new Set(['squat', 'lunge', 'hip-hinge', 'knee-flexion', 'knee-extension', 'hip-abduction', 'hip-adduction', 'hip-extension', 'calf-raise', 'carry']);

/** @param {Partial<TrainingPreferences> | null | undefined} input @param {GoalMode} [primary] @returns {TrainingPreferences} */
export function trainingPreferences(input, primary = 'recomp') {
  const bodyScope = input?.bodyScope === 'full' || input?.bodyScope === 'custom' ? input.bodyScope : 'upper';
  const secondaryGoals = [...new Set(input?.secondaryGoals ?? [])].filter((g) => GOALS.has(g) && g !== primary);
  // Older callers used the broad 'legs' label; persist actual catalog groups instead.
  const excludedGroups = [...new Set((input?.excludedGroups ?? []).flatMap((g) => g === 'legs' ? [...LOWER_BODY_GROUPS] : [g]))].filter((g) => GROUP_IDS.has(g));
  if (bodyScope === 'upper') for (const g of LOWER) if (!excludedGroups.includes(g)) excludedGroups.push(g);
  const focusGroups = [...new Set(input?.focusGroups ?? [])].filter((g) => GROUP_IDS.has(g) && !excludedGroups.includes(g));
  return { secondaryGoals, bodyScope, excludedGroups, focusGroups };
}

/** @param {TrainingPreferences | undefined} preferences @param {string} pattern @param {string[]} groups */
export function allowsTargets(preferences, pattern, groups) {
  if (!preferences) return true;
  const p = trainingPreferences(preferences);
  const excludesLowerBody = p.bodyScope === 'upper' || LOWER_BODY_GROUPS.every(g => p.excludedGroups.includes(g));
  if (excludesLowerBody && LOWER_PATTERNS.has(pattern)) return false;
  return !groups.some(group => p.excludedGroups.includes(group));
}
