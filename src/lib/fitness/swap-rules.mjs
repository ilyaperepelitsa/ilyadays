// @ts-check
// App-only additions to the immutable reference catalog. Keep this ID list light
// so gym checklists can recognize old bulk defaults without loading exercise pages.
/** @type {Record<string, string[]>} */
export const SWAP_LINKS = {
  "lower-back-machine": ["dual-back-extension", "prone-chest-lift"],
  "pallof-press": ["band-pallof-press"],
  "face-pull": ["band-face-pull"],
  "machine-crunch": ["standing-cable-crunch", "oblique-crunch-machine"],
  "cable-crunch": ["standing-cable-crunch", "oblique-crunch-machine"],
  "rotary-torso-machine": ["oblique-crunch-machine"],
  "machine-chest-press": ["wide-chest-press"],
  "converging-chest-press": ["wide-chest-press"],
  "plate-loaded-chest-press": ["wide-chest-press"],
  "hammer-curl": ["rope-hammer-curl"],
};

/** Options on your feet for exercises whose usual replacements are a rare machine or the floor. They come from the
 * reference catalog and are always a deliberate choice (manualSwap).
 * @type {Record<string, string[]>} */
export const STANDING_LINKS = {
  "lower-back-machine": ["suitcase-carry", "cable-pull-through", "dumbbell-rdl"],
  "dual-back-extension": ["suitcase-carry", "cable-pull-through", "dumbbell-rdl"],
  "prone-chest-lift": ["suitcase-carry", "cable-pull-through", "dumbbell-rdl"],
  "band-pallof-press": ["suitcase-carry", "cable-woodchop"],
};

/** Links added to an exercise's authored alternatives, best first. @param {string} id @returns {string[]} */
export const addedLinks = id => [...(SWAP_LINKS[id] ?? []), ...(STANDING_LINKS[id] ?? [])];

const variants = new Set(Object.values(SWAP_LINKS).flat());
/** @param {string} id */
export const isSwapVariant = id => variants.has(id);

/** These movements have no added kg, even with a generic gym step override.
 * @param {string} id */
export const unloadedVariant = id => id === "prone-chest-lift" || id === "band-face-pull" || id === "band-pallof-press";

/** These setups need a deliberate choice. The old lumbar and Pallof fallbacks
 * also change the exercise goal, even when the gym allows them.
 * @param {string} from @param {string} to */
export const manualSwap = (from, to) => isSwapVariant(from) || isSwapVariant(to)
  || from === "lower-back-machine" || from === "pallof-press";

/** Broad classes also contain single-joint flyes. Don't offer one as a triceps press.
 * @param {string} from @param {string} to */
export const relevantSwap = (from, to) => !(from === "triceps-press-machine" && to === "high-to-low-cable-fly");
