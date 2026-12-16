// @ts-check
/** Read-only classification of previously reviewed imports. No generic name search,
 * no new parsing of notes, no new items and no changes to exercise support.
 * @typedef {import("./types").GymItem} GymItem
 */
import { categoryById } from "./equipment-categories.mjs";

// Exact identities emitted by the existing importer. An edited observation must
// still describe the original item. Do not guess at e.g. the kind of rowing machine.
const imports = new Map([
  ["treadmills", "treadmill"], ["stationary bikes", "bike"], ["upright bike", "bike"],
  ["ellipticals", "elliptical"], ["stair climbers", "stair-climber"],
  ["adjustable benches", "adjustable-bench"], ["adjustable incline bench", "adjustable-bench"],
  ["flat benches", "flat-bench"], ["flat bench press station", "bench-press-flat"],
  ["flat barbell bench press stations", "bench-press-flat"], ["incline bench press station", "bench-press-incline"],
  ["olympic lifting platforms", "lifting-platform"], ["olympic barbells", "barbell"],
  ["fixed straight barbells", "fixed-bar"], ["ez curl barbells", "ez-bar"],
  ["plates", "plates"], ["plate storage rack", "plate-tree"], ["dumbbells", "dumbbells"],
  ["lightweight group-training dumbbells", "light-dumbbells"],
  ["squat/half racks", "rack"], ["squat racks with pull-up bars", "rack"],
  ["cable crossover", "crossover"], ["multi-station cable machine", "cable-station"],
  ["functional cable rig", "cable-station"], ["lat pulldown", "pulldown-general"],
  ["decline abdominal bench", "ab-bench-decline"], ["abdominal training machine", "ab-machine-general"],
  ["hyperextension bench", "extension-bench-general"], ["shoulder press", "shoulder-press-general"],
  ["45° leg press", "press-45-general"], ["hack squat", "hack-squat"],
  ["plate-loaded chest press", "chest-press-plates"], ["plate-loaded incline chest press", "incline-press-plates"],
  ["high row", "high-row-general"], ["plate-loaded lateral raise", "lateral-plates"],
  ["hip thrust machine", "hip-thrust"], ["seated leg extension", "leg-extension"], ["seated calf raise", "calf-seated"],
  ["punching bag", "punching-bag"], ["hanging punching bags", "punching-bag"],
  ["battle ropes", "battle-ropes"], ["mats", "mat"], ["resistance bands", "band"],
  ["bosu", "balance-dome"], ["stability balls", "stability-ball"], ["plyometric box", "plyo-box"],
  ["aerobic steps", "aerobic-step"], ["agility ladder", "agility-ladder"], ["foam rollers", "foam-roller"],
  ["precor chest press", "chest-press-general"], ["precor shoulder press", "shoulder-press-general"],
  ["precor lat pulldown", "pulldown-general"], ["precor lateral raise", "lateral-raise"],
  ["hoist seated low cable row", "low-row"], ["life fitness seated leg curl", "leg-curl-seated"],
  ["45° back-extension bench", "extension-bench-45"],
]);

/** The reviewed tour also has manually saved items. Only use specific model
 * descriptions in combination with their citation and existing explicit links.
 * @param {GymItem} item */
function observedKey(item) {
  const label = item.name.trim().toLowerCase();
  if (item.id === "note:lat pulldown" && item.exerciseIds.includes("cable-pushdown")
      && /high pulley and rope$/.test(label) && item.checks?.some(c => c.exerciseId === "lat-pulldown")) return "high-rope";
  if (item.id === "note:" + label) return imports.get(label);
  const citation = /(?:^|\s)https:\/\/my\.matterport\.com\/show\/\?m=gQhvfExUVHj(?=[\s.,;)]|$)/;
  if (![item.source, item.sourceUrl].some(source => source && citation.test(source))) return;
  const model = label.replace(/^precor /, "");
  if (/^leg press(?: machine)?(?: \(setup unverified\))?$/.test(model)) return "leg-press";
  if (/^prone leg curl(?: machine)?$/.test(model)) return "leg-curl-prone";
  if (/^biceps curl(?: machine)? with preacher(?:-style)? (?:arm )?pad$/.test(model)) return "preacher-machine";
  if (/^assisted pull-up\/dip tower(?: with knee-assist pad)?$/.test(model)) return "assisted-pull-dip";
}

/** Suggestions can only describe capabilities already linked to this item.
 * User categories, explicit opt-outs and newer unknown identifiers take precedence.
 * @param {GymItem} item */
export function suggestedCategory(item) {
  if (item.categoryId != null || item.leaveUnclassified) return;
  const category = categoryById(observedKey(item));
  if (category?.exerciseIds.every(id => item.exerciseIds.includes(id) && !item.excludedCategoryExerciseIds?.includes(id))) {
    return category;
  }
}

/** @param {GymItem} item */
export function displayCategory(item) {
  return categoryById(item.categoryId) ?? suggestedCategory(item);
}
