// @ts-check
import { inventoryItems, removeItem, saveItem } from "./gym-inventory.mjs";
import { displayCategory } from "./legacy-equipment.mjs";

/** @typedef {import("./types").Gym} Gym */
/** @typedef {import("./types").GymItem} GymItem */

// jsonb reorders keys. Compare stored values, including any fields unknown to this client.
/** @param {unknown} value */
function canonical(value) {
  return JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}

/** @param {unknown} a @param {unknown} b */
export const sameValue = (a, b) => a === b || canonical(a) === canonical(b);

/** The user's actual observation set, including inputs to the read-only importer.
 * Do not substitute a later sync read for this reviewed version.
 * @param {Gym} g */
export function reviewedObservations(g) {
  return { name: g.name, notes: g.notes ?? "", inventory: g.inventory ?? [],
    hiddenInventoryIds: g.hiddenInventoryIds ?? [] };
}

/** Notes and the gym name can create new observations without a new raw ID.
 * @param {Gym} base @param {Gym} next */
export function needsInventoryReview(base, next) {
  if (base.name !== next.name || base.notes !== next.notes ||
      !sameValue(base.hiddenInventoryIds, next.hiddenInventoryIds)) return true;
  const prior = new Map(base.inventory?.map(i => [i.id, i]));
  const proposed = new Set(next.inventory?.map(i => i.id));
  return !!next.inventory?.some(i => {
    const old = prior.get(i.id);
    return !old || old.name !== i.name || old.categoryId !== i.categoryId ||
      old.leaveUnclassified !== i.leaveUnclassified || displayCategory(old)?.id !== displayCategory(i)?.id;
  }) || !!base.inventory?.some(i => i.id.startsWith("note:") && !proposed.has(i.id));
}

/** Labels are a reason to review, never authority to combine or link items.
 * @param {Gym} gym @param {GymItem} item */
export function similarItems(gym, item) {
  const category = displayCategory(item)?.id;
  const key = (/** @type {string} */ value) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const name = key(item.name);
  return inventoryItems(gym).filter(i => i.id !== item.id &&
    ((category && category === displayCategory(i)?.id) || (name && name === key(i.name))));
}

/** A pre-existing pair is not a conflict just because a count or source changed.
 * @param {Gym} gym @param {GymItem} item */
export function reviewCandidates(gym, item) {
  const before = gym.inventory?.find(i => i.id === item.id);
  const known = new Set(before && similarItems(gym, before).map(i => i.id));
  return similarItems(gym, item).filter(i => !known.has(i.id));
}

/** Recheck both directions, including new observations derived from Notes.
 * @param {Gym} base @param {Gym} next */
export function unreviewedAddition(base, next) {
  const before = new Map(inventoryItems(base).map(i => [i.id, i]));
  return inventoryItems(next).some(item => {
    const original = before.get(item.id);
    if (sameValue(original, item)) return false;
    const known = new Set(original && similarItems(base, original).map(i => i.id));
    return similarItems(next, item).some(other => !known.has(other.id) &&
      !(item.distinctFrom?.includes(other.id) && !original?.distinctFrom?.includes(other.id)) &&
      !(other.distinctFrom?.includes(item.id) && !before.get(other.id)?.distinctFrom?.includes(item.id)));
  });
}

/** @param {Gym} gym @param {GymItem | undefined} before @param {GymItem | undefined} after @param {string} at */
export function changeItem(gym, before, after, at) {
  const id = before?.id ?? after?.id;
  if (!id || (after && after.id !== id) || !sameValue(before, inventoryItems(gym).find(i => i.id === id))) return gym;
  if (!after) return removeItem(gym, id, at);
  if (!after.distinctFrom?.length) return saveItem(gym, after, at);
  // A distinct-unit decision applies only while the two observations still
  // resemble each other. Reclassification must allow a later fresh decision.
  const matches = new Set(similarItems(gym, after).map(i => i.id));
  const distinctFrom = after.distinctFrom.filter(other => matches.has(other));
  const next = /** @type {GymItem} */ ({ ...after, distinctFrom });
  if (!distinctFrom.length) delete next.distinctFrom;
  return saveItem(gym, next, at);
}

/** @param {Gym} gym @param {string} id */
const observation = (gym, id) => [
  gym.inventory?.filter(i => i.id === id) ?? [],
  gym.hiddenInventoryIds?.includes(id) ?? false,
  inventoryItems(gym).find(i => i.id === id),
];

/**
 * Replay only changes whose original inputs still match. Keep one item's fields together,
 * including its Notes-derived observation and removal marker. Treat program marks as a unit.
 * null means keep the draft queued and leave the server untouched.
 * @param {Gym} base @param {Gym} draft @param {Gym} remote @returns {Gym | null}
 */
export function rebaseGym(base, draft, remote) {
  if (base.id !== remote.id || draft.id !== remote.id) return null;
  if (sameValue(draft, remote) || sameValue(base, draft)) return remote;
  if (sameValue(base, remote)) return draft;
  // A fresh remote inventory may already include this observation under another ID.
  // Preserve the draft for review instead of treating two additions as disjoint.
  if (needsInventoryReview(base, draft) && !sameValue(reviewedObservations(base), reviewedObservations(remote))) return null;
  const next = { ...remote };
  const marks = ["available", "checked", "missing", "unverified", "checklist"];
  const grouped = new Set([...marks, "updatedAt", "inventory", "hiddenInventoryIds"]);
  const fields = [...new Set([...Object.keys(base), ...Object.keys(draft)])].filter(k => !grouped.has(k));
  for (const group of [marks, ...fields.map(k => [k])]) {
    const keys = /** @type {(keyof Gym)[]} */ (group);
    if (keys.every(k => sameValue(base[k], draft[k])) || keys.every(k => sameValue(remote[k], draft[k]))) continue;
    if (!keys.every(k => sameValue(base[k], remote[k]))) return null;
    for (const k of keys) {
      if (Object.hasOwn(draft, k)) Object.defineProperty(next, k, { value: draft[k], enumerable: true, configurable: true, writable: true });
      else delete next[k];
    }
  }
  const ids = (/** @type {Gym} */ g) => [...(g.inventory ?? []).map(i => i.id), ...(g.hiddenInventoryIds ?? [])];
  const touched = new Set([...ids(base), ...ids(draft)].filter(id => !sameValue(observation(base, id), observation(draft, id))));
  for (const id of touched) {
    if (!sameValue(observation(base, id), observation(remote, id)) &&
        !sameValue(observation(draft, id), observation(remote, id))) return null;
  }
  if (touched.size) {
    next.inventory = [...(draft.inventory ?? []).filter(i => touched.has(i.id)), ...(remote.inventory ?? []).filter(i => !touched.has(i.id))];
    if (remote.hiddenInventoryIds || draft.hiddenInventoryIds) {
      next.hiddenInventoryIds = [...(remote.hiddenInventoryIds ?? []).filter(id => !touched.has(id)),
        ...(draft.hiddenInventoryIds ?? []).filter(id => touched.has(id))];
    }
  }
  if (unreviewedAddition(remote, next)) return null;
  return sameValue(next, remote) ? remote : { ...next, updatedAt: draft.updatedAt };
}
