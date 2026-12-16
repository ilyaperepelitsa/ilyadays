// @ts-check
/** Equipment records are separate from the planner's exercise allowlist.
 * Photo inventories are a read-only source. Keep manual corrections by stable item ID
 * so opening a profile never rewrites the user's notes or syncs synthetic records.
 * @typedef {import("./types").Gym} Gym
 * @typedef {import("./types").GymItem} GymItem
 */

import { categoryById, supportedExercises } from "./equipment-categories.mjs";

export const CONFIDENCE = /** @type {const} */ (["confirmed", "probable", "unknown"]);

/** Only unambiguous equipment matches. Generic racks, cable rigs and
 * unspecified machine variants cannot establish that a particular exercise is supported.
 * @type {Map<string,string>} */
const links = new Map([
  // Plain dumbbells establish the implement for hammer curls, not a load range.
  ["dumbbells", "hammer-curl"],
  ["seated cable row", "seated-cable-row"], ["lat pulldown", "lat-pulldown"],
  ["decline abdominal bench", "decline-sit-up"],
  ["45° leg press", "leg-press-45"], ["hack squat", "hack-squat"],
  ["plate-loaded chest press", "plate-loaded-chest-press"], ["high row", "high-row-machine"],
  ["hip thrust machine", "machine-hip-thrust"], ["seated leg extension", "leg-extension"],
  ["plate-loaded incline chest press", "plate-loaded-incline-press"],
  ["seated calf raise", "seated-calf-raise-machine"],
]);

// Expand compound nouns without assigning the first item's count to its neighbours.
const compounds = new Map([
  ["flat and incline bench press stations", ["flat bench press station", "incline bench press station"]],
  ["adjustable and flat benches", ["adjustable benches", "flat benches"]],
  ["fixed straight and ez curl barbells", ["fixed straight barbells", "EZ curl barbells"]],
]);

const tour = "https://my.matterport.com/show/?m=gQhvfExUVHj";
const article = "https://armenpress.am/en/article/1256872";
const historical = {
  en: "Current availability, condition and weights are unknown.",
  ru: "Текущее наличие, состояние и веса неизвестны.",
};

/** Only recognise the reviewed source and its affirmative observation together.
 * A URL, gym name or mention of a machine in other prose is insufficient.
 * @param {string} text @returns {GymItem[]} */
function sourceObservations(text) {
  /** @param {string} url @param {string} source @param {[string,string][]} observations @returns {GymItem[]} */
  const entries = (url, source, observations) => observations.map(([name, id]) => ({
    id: "note:" + name.toLowerCase(), name, source, sourceUrl: url, confidence: "confirmed",
    exerciseIds: [id], caveat: historical,
  }));
  const prose = text.replace(/\s+/g, " ");
  const urls = prose.split(/\s+/).map(word => word.replace(/[).,;]+$/, ""));
  /** @type {[string,string][]} */
  const found = [];
  const floor = prose.match(/\bThe official Amiryan 3D tour shows ([^.]+)\./i)?.[1];
  if (urls.includes(tour) && floor) {
    const precor = floor.match(/^Precor (.+?) machines?(?:,|$)/i)?.[1];
    const labels = precor?.toLowerCase().split(/,\s*(?:and )?| and /) ?? [];
    for (const [label, id] of [
      ["chest press", "machine-chest-press"], ["shoulder press", "machine-shoulder-press"],
      ["lat pulldown", "lat-pulldown"], ["lateral raise", "machine-lateral-raise"],
    ]) {
      if (labels.includes(label)) found.push(["Precor " + label, id]);
    }
    if (/(?:^|, plus a )Hoist seated (?:low )?cable row$/i.test(floor)) {
      found.push(["Hoist seated low cable row", "seated-cable-row"]);
    }
    return entries(tour, "Matterport · Floor 4 · undated", found);
  }
  const scene = prose.match(/\bMulti Wellness shows ([^.]+)\./i)?.[1];
  if (urls.includes(article) && scene) {
    const labels = scene.toLowerCase().split(" and ");
    if (labels.includes("a labeled life fitness seated leg curl")) found.push(["Life Fitness seated leg curl", "seated-leg-curl"]);
    if (labels.includes("a 45-degree back-extension bench")) found.push(["45° back-extension bench", "back-extension-45"]);
    return entries(article, "Armenpress · 2026-07-31", found);
  }
  return [];
}

/** Apply the reviewed gallery observations only to their original source.
 * The high pulley and hanging rope are on the same station, not two counted machines.
 * @param {GymItem} item @param {boolean} magnum */
function stationDetails(item, magnum) {
  if (item.id === "note:cable crossover") {
    if (magnum) item.source = "Yandex Maps · 6/24";
    item.checks = [{ exerciseId: "cable-fly", reason: {
      en: "Station visible. Check for a usable pair of handles.",
      ru: "Кроссовер виден. Нужно проверить наличие пары рукояток.",
    } }];
  }
  if (!magnum) return;
  if (item.id === "note:dumbbells") item.source = "Yandex Maps · 9/24";
  if (item.id !== "note:lat pulldown" || item.confidence !== "probable") return;
  item.name = "Lat pulldown station with high pulley and rope";
  item.source = "Yandex Maps · 5/24";
  item.confidence = "confirmed";
  item.exerciseIds = ["cable-pushdown"];
  item.caveat = {
    en: "High pulley, stack, seat, thigh pads and rope visible. Check rope attachment before use.",
    ru: "Видны верхний блок, грузы, сиденье, упоры и канат. Проверьте крепление каната.",
  };
  item.checks = [
    { exerciseId: "lat-pulldown", reason: {
      en: "Pulldown station visible. The overhead bar or grip is unclear.",
      ru: "Виден тренажёр для верхней тяги. Перекладину или рукоятку не разглядеть.",
    } },
    { exerciseId: "face-pull", reason: {
      en: "Rope visible. Check whether the pulley can be set at forehead height.",
      ru: "Канат виден. Проверьте, можно ли установить блок на уровне лба.",
    } },
  ];
}

/** Read only labelled lists from the photo-inventory format. Ordinary notes, location,
 * dates, general caveats, negative statements and unidentified machines are not items.
 * @param {string} [notes] @param {string} [gymName] @returns {GymItem[]} */
export function photoItems(notes = "", gymName = "") {
  // Prices, memberships and later freeform paragraphs are outside the inventory.
  const inventory = String(notes ?? "").trim().split(/\r?\n\s*\r?\n|\bpricing\b/i, 1)[0];
  if (!/^photo-based inventory\b/i.test(inventory)) return sourceObservations(inventory);
  notes = inventory;
  const header = notes.split(/\b(?:confirmed|appears present|probable|visible cardio|free weights|unverified)\s*:/i)[0];
  const sites = header.match(/Yandex Maps|FitHub|(?:mostly )?\d{4} photos/gi);
  const source = sites?.join(" · ");
  const magnum = /^magnum gym$/i.test(gymName.trim()) && /Yandex Maps and FitHub/i.test(header);
  /** @type {Map<string,GymItem>} */
  const items = new Map();
  const sentences = notes.replace(/;\s*(?=(?:confirmed|appears present|probable|visible cardio|free weights|unverified|unknown)\s*:)/gi, "\n");
  for (const sentence of sentences.split(/(?:[.!?]\s+|\n+)/)) {
    const group = sentence.trim().match(/^(?:(confirmed|appears present|probable|visible cardio|free weights|unverified|unknown)\s*:\s*|also\s+)(.+)$/i);
    if (!group) continue;
    const heading = group[1]?.toLowerCase() ?? "also";
    const confidence = ["appears present", "probable"].includes(heading) ? "probable"
      : ["unverified", "unknown"].includes(heading) ? "unknown" : "confirmed";
    for (const entry of group[2].replace(/[.!?]$/, "").split(/[,;]\s*/)) {
      if (/\b(?:no|not|absent|missing|unseen|unidentified|without|unclear|possibly)\b|[?]/i.test(entry)) continue;
      const parts = compounds.get(entry.toLowerCase()) ?? entry.split(/\s+and\s+/i);
      for (const part of parts) {
        const match = part.trim().match(/^(?:(\d+)\+?\s+|(multiple)\s+)?(.+)$/i);
        if (!match) continue;
        const name = match[3].trim();
        const key = name.toLowerCase();
        const id = "note:" + key;
        if (items.has(id) || !name || (match[1] && !validCount(Number(match[1])))) continue;
        const exercise = links.get(key);
        /** @type {GymItem} */
        const item = { id, name, confidence, exerciseIds: exercise ? [exercise] : [] };
        if (source) item.source = source;
        if (match[1]) item.visibleCount = Number(match[1]);
        else if (match[2]) item.visibleCount = "multiple";
        stationDetails(item, magnum);
        items.set(id, item);
      }
    }
  }
  return [...items.values()];
}

/** @param {number} n */
const validCount = n => Number.isSafeInteger(n) && n > 0;
/** @param {GymItem} item */
function validItem(item) {
  return item && typeof item.id === "string" && !!item.id && typeof item.name === "string"
    && (!!item.name.trim() || !!categoryById(item.categoryId))
    && (item.excludedCategoryExerciseIds == null || Array.isArray(item.excludedCategoryExerciseIds))
    && (item.source == null || typeof item.source === "string")
    && (item.visibleCount == null || item.visibleCount === "multiple" || validCount(item.visibleCount))
    && CONFIDENCE.includes(item.confidence) && Array.isArray(item.exerciseIds)
    && item.exerciseIds.every(id => typeof id === "string" && id.length > 0);
}

// The store replaces rows on every edit. Parse each immutable snapshot once even when
// the equipment screen requests a status for every exercise in the catalog.
/** @type {WeakMap<Gym, readonly GymItem[]>} */
const cache = new WeakMap();

/** @param {Gym} gym @returns {readonly GymItem[]} */
export function inventoryItems(gym) {
  const cached = cache.get(gym);
  if (cached) return cached;
  const hidden = new Set(gym.hiddenInventoryIds ?? []);
  const items = new Map((gym.inventory ?? []).filter(validItem).map(i => [i.id, i]));
  for (const item of photoItems(gym.notes, gym.name)) {
    if (!hidden.has(item.id) && !items.has(item.id)) items.set(item.id, item);
  }
  const result = [...items.values()];
  cache.set(gym, result);
  return result;
}

/** @param {Gym} gym @param {string} id */
export const linkedItems = (gym, id) => inventoryItems(gym).filter(item => supportedExercises(item).includes(id));

/** Setup questions remain separate from supported exercises, including in strict checklists.
 * @param {GymItem} item */
export const pendingChecks = item => (item.checks ?? []).filter(check => !supportedExercises(item).includes(check.exerciseId));

/** @param {Gym} gym @param {string} id */
export const exerciseChecks = (gym, id) => inventoryItems(gym).flatMap(item =>
  pendingChecks(item).filter(c => c.exerciseId === id).map(c => ({ item, reason: c.reason })));

/** @param {GymItem} item */
export const isPhotoDumbbellSet = item => item.id === "note:dumbbells" && item.name.toLowerCase() === "dumbbells";

/** @param {Gym} gym @param {GymItem} item @param {string} now @returns {Gym} */
export function saveItem(gym, item, now) {
  if (!validItem(item)) throw new TypeError("Invalid gym inventory item");
  const inventory = [...(gym.inventory ?? [])];
  const index = inventory.findIndex(i => i.id === item.id);
  if (item.categoryId != null && !categoryById(item.categoryId) && inventory[index]?.categoryId !== item.categoryId) {
    throw new TypeError("Unknown equipment category");
  }
  const next = { ...item, name: item.name.trim(), exerciseIds: [...new Set(item.exerciseIds)] };
  if (item.source?.trim()) next.source = item.source.trim();
  else delete next.source;
  if (index >= 0) inventory.splice(index, 1);
  inventory.unshift(next);
  return { ...gym, inventory, updatedAt: now };
}

/** Removing an observation does not say that the equipment is missing.
 * @param {Gym} gym @param {string} id @param {string} now @returns {Gym} */
export function removeItem(gym, id, now) {
  if (!inventoryItems(gym).some(i => i.id === id)) return gym;
  const next = { ...gym, inventory: (gym.inventory ?? []).filter(i => i.id !== id), updatedAt: now };
  if (id.startsWith("note:")) next.hiddenInventoryIds = [...new Set([...(gym.hiddenInventoryIds ?? []), id])];
  return next;
}
