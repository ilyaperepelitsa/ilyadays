// @ts-check
import { categoryById } from "./equipment-categories.mjs";
import { inventoryItems } from "./gym-inventory.mjs";
import { sameValue, similarItems } from "./gym-sync.mjs";

/** Match single-line input semantics and PostgreSQL JSONB text.
 * @param {unknown} text @param {number} limit */
function printable(text, limit) {
  return typeof text === "string" && !!text.trim() && text.length <= limit &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(text);
}

/** One local file is one proposed observation, never a gym replacement.
 * Only link-free categories are supported. IDs are stable across retries.
 * @param {string} text @param {import("./types").Gym} gym */
export function reviewInventoryFile(text, gym) {
  if (text.length > 8192) return { status: "invalid" };
  let file;
  try { file = JSON.parse(text); } catch { return { status: "invalid" }; }
  const item = file?.item;
  if (!file || file.format !== "fitness-inventory-v1" || typeof file.key !== "string" ||
      !/^[a-z0-9][a-z0-9-]{7,79}$/.test(file.key) ||
      Object.keys(file).some(k => !["format", "gym", "key", "item"].includes(k)) ||
      !item || Object.keys(item).some(k => !["categoryId", "name", "source", "confidence", "visibleCount", "exerciseIds"].includes(k)) ||
      categoryById(item.categoryId)?.exerciseIds.length !== 0 ||
      !Array.isArray(item.exerciseIds) || item.exerciseIds.length ||
      !["confirmed", "probable", "unknown"].includes(item.confidence) ||
      !printable(item.name, 160) || !printable(item.source, 300) ||
      (item.visibleCount !== undefined && item.visibleCount !== "multiple" &&
        !(Number.isSafeInteger(item.visibleCount) && item.visibleCount > 0))) return { status: "invalid" };
  if (file.gym !== gym.name) return { status: "gym" };
  const candidate = { ...item, name: item.name.trim(), source: item.source.trim(), id: "import:" + file.key };
  const existing = inventoryItems(gym).find(i => i.id === candidate.id);
  if (existing) return { status: sameValue(existing, candidate) ? "present" : "collision" };
  if (similarItems(gym, candidate).length || gym.hiddenInventoryIds?.includes(candidate.id)) return { status: "collision" };
  return { status: "ready", candidate };
}
