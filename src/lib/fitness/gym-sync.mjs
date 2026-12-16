// @ts-check
import { inventoryItems, removeItem, saveItem } from "./gym-inventory.mjs";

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

/** @param {Gym} gym @param {GymItem | undefined} before @param {GymItem | undefined} after @param {string} at */
export function changeItem(gym, before, after, at) {
  const id = before?.id ?? after?.id;
  if (!id || (after && after.id !== id) || !sameValue(before, inventoryItems(gym).find(i => i.id === id))) return gym;
  return after ? saveItem(gym, after, at) : removeItem(gym, id, at);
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
  return sameValue(next, remote) ? remote : { ...next, updatedAt: draft.updatedAt };
}
