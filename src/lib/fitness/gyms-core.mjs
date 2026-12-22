// @ts-check
/**
 * Gym profiles, independent of the full catalog (stream 05, plans/fitness/05-gym-profiles.md): which exercises a gym has,
 * quick setup by equipment type, preferred substitutes, weight-step overrides, and how the planner resolves every
 * program slot at a gym. Client components import THIS module; src/lib/fitness/gyms.mjs re-exports it with the
 * full catalog bound as the default (that one pulls the 576 KB exercises JSON, so it stays on the server).
 *
 * Every update returns a NEW gym stamped `updatedAt = now`, or the SAME object when nothing changed, so a caller can
 * skip the write. Planning eligibility is independent of equipment verification.
 */

import { isSwapVariant, manualSwap, relevantSwap, unloadedVariant } from "./swap-rules.mjs";
import { allowsTargets } from "./training-scope.mjs";
import { linkedItems } from "./gym-inventory.mjs";

/** @typedef {import("./types").Gym} Gym */
/** @typedef {import("./types").Equipment} Equipment */
/** @typedef {import("./types").Text2} Text2 */

/**
 * The slice of a catalog Exercise the gym screen needs (server views pass these to client components).
 * @typedef {object} GymExercise
 * @property {string} id
 * @property {Text2} name
 * @property {readonly string[]} [aka]
 * @property {string} equipment
 * @property {string[]} [groups]  all primary groups for profile exclusions
 * @property {string} [pattern]
 * @property {string} [group]  coarse group of the first primary muscle ("chest", …; "other" when there is none)
 * @property {readonly string[]} alternatives  ordered by similarity (catalog)
 * @property {readonly string[]} [classes]  registry substitution classes
 * @property {string} [class]  main class (full Exercise objects carry only this one)
 * @property {number} [increment]  catalog load step, kg
 */
/**
 * @typedef {object} GymCatalog
 * @property {readonly GymExercise[]} exercises
 * @property {(id: string) => GymExercise | undefined} exerciseById
 */
/** @typedef {"has" | "missing" | "unknown"} Mark */
/**
 * @typedef {object} Availability
 * @property {Mark} mark  what is stored for this exercise
 * @property {boolean} available  whether the planner may use it here
 * @property {boolean} assumed  permitted by planning rules without explicit confirmation
 */
/** @typedef {{ slotId: string, exerciseId: string, repRange?: readonly number[], rir?: number }} PlanSlot */
/** @typedef {{ key: string, name?: Text2, slots: readonly PlanSlot[] }} PlanDay */
/** @typedef {{ days: readonly PlanDay[], preferences?: import("./types").TrainingPreferences }} PlanLike */
/** @typedef {"plan" | "preferred" | "swapped" | "stuck"} SlotStatus */
/**
 * One program slot at a gym.
 * @typedef {object} SlotAtGym
 * @property {string} dayKey
 * @property {string} slotId
 * @property {string} programExerciseId  what the program slot names
 * @property {string} automaticId  resolution without gym preferences
 * @property {string} exerciseId  what the planner uses here (session.mjs resolveExercise)
 * @property {SlotStatus} status  plan = as written; preferred = a gym preference; swapped = the program exercise is
 *   not here, first available alternative; stuck = not here and no alternative is (kept as written)
 * @property {boolean} programAvailable
 * @property {string | null} preference  the preference that applies, else the stored one (slot key first)
 * @property {boolean} preferenceIgnored  a preference is stored but is not here or does not fit the slot
 * @property {string[]} choices  what a preference may name here (available, same class or listed alternative),
 *   the program exercise first when it is here
 */
/** @typedef {{ key: string, name: Text2, slots: SlotAtGym[] }} DayAtGym */
/** @typedef {{ days: DayAtGym[], changed: number, stuck: number }} GymPlan */
/** @typedef {{ dayKey: string, slotId: string, programExerciseId: string, from: string, to: string }} PlanChange */
/**
 * @typedef {object} GymSummary
 * @property {boolean} checklist
 * @property {number} here  confirmed catalog exercises
 * @property {number} missing  catalog exercises marked missing
 * @property {number} unknown  neither confirmed nor missing
 * @property {number} changed  program slots that use another exercise here
 * @property {number} stuck  program slots whose exercise is not here and has no alternative here
 */

/** @type {readonly Mark[]} */
export const MARKS = Object.freeze(["has", "missing", "unknown"]);

/** Equipment types for quick setup, in display order (`short` fits a chip). Bodyweight needs no equipment: no chip. */
/** @type {readonly { id: Equipment, name: Text2, short: Text2 }[]} */
export const QUICK_TYPES = Object.freeze([
  { id: "selectorized", name: { en: "Pin-loaded machines", ru: "Блочные тренажёры" }, short: { en: "Pin-loaded", ru: "Блочные" } },
  { id: "plate-loaded", name: { en: "Plate-loaded machines", ru: "Тренажёры с дисками" }, short: { en: "Plate-loaded", ru: "С дисками" } },
  { id: "cable", name: { en: "Cables", ru: "Блоки и кроссовер" }, short: { en: "Cables", ru: "Блоки" } },
  { id: "dumbbell", name: { en: "Dumbbells", ru: "Гантели" }, short: { en: "Dumbbells", ru: "Гантели" } },
  { id: "barbell", name: { en: "Barbells", ru: "Штанги" }, short: { en: "Barbells", ru: "Штанги" } },
  { id: "smith", name: { en: "Smith machine", ru: "Машина Смита" }, short: { en: "Smith", ru: "Смит" } },
  { id: "assisted", name: { en: "Assisted pull-up / dip machine", ru: "Гравитрон" }, short: { en: "Assisted", ru: "Гравитрон" } },
  { id: "kettlebell", name: { en: "Kettlebells", ru: "Гири" }, short: { en: "Kettlebells", ru: "Гири" } },
  { id: "band", name: { en: "Resistance bands", ru: "Резиновые петли" }, short: { en: "Bands", ru: "Резинки" } },
]);

/** Weight-step chips offered for weight-stack equipment (kg). */
export const INCREMENT_CHOICES = Object.freeze([2.5, 5]);

/** Equipment moved by a pin in a weight stack: pin-loaded machines, cable stations, assisted pull-up / dip machines. */
export const STACK_EQUIPMENT = Object.freeze(["selectorized", "cable", "assisted"]);

/** @param {{ equipment: string } | null | undefined} exercise */
export const hasStack = (exercise) => Boolean(exercise && STACK_EQUIPMENT.includes(exercise.equipment));

const NAME_MAX = 60;
const NOTES_MAX = 2000;

/* ------------------------------------------------------------------ small helpers */

/** ISO string for a Date | ISO string | epoch ms | undefined (= now). @param {Date | string | number | null} [now] */
function toIso(now) {
  if (now == null) return new Date().toISOString();
  const d = now instanceof Date ? now : new Date(now);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

/** @param {object} obj @param {string} key */
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/** @param {unknown} v @returns {string | null} */
const idOrNull = (v) => (typeof v === "string" && v ? v : null);

/** @param {readonly string[]} a @param {readonly string[]} b */
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** @param {unknown} name */
const cleanName = (name) => String(name ?? "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);

/** Client-generated UUID v4 (the store keeps rows with other ids local-only). Works outside secure contexts too. */
export function newId() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16));
  hex[12] = "4";
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/* ------------------------------------------------------------------ the gym row */

/**
 * A new gym starts unverified. The planner can still suggest exercises.
 * @param {string} name @param {Date | string | number} [now] @param {string} [id] @returns {Gym}
 */
export function newGym(name, now, id) {
  return { id: id ?? newId(), name: cleanName(name) || "Gym", available: [], missing: [], preferred: {}, updatedAt: toIso(now) };
}

/** Whitespace is collapsed; an empty name is refused (same gym back). @param {Gym} gym @param {string} name @param {Date | string | number} [now] @returns {Gym} */
export function renameGym(gym, name, now) {
  const next = cleanName(name);
  if (!next || next === gym.name) return gym;
  return { ...gym, name: next, updatedAt: toIso(now) };
}

/** Free text (opening hours, busy machines …), at most 2000 characters; blank removes it. @param {Gym} gym @param {string} notes @param {Date | string | number} [now] @returns {Gym} */
export function setNotes(gym, notes, now) {
  const text = String(notes ?? "").slice(0, NOTES_MAX);
  const clean = text.trim() ? text : "";
  if ((gym.notes ?? "") === clean) return gym;
  /** @type {Gym} */
  const next = { ...gym, updatedAt: toIso(now) };
  if (clean) next.notes = clean;
  else delete next.notes;
  return next;
}

/* ------------------------------------------------------------------ availability */

/** @param {Gym | null | undefined} gym */
export const isChecklist = (gym) => Boolean(gym?.checklist || gym?.available?.length);

/** Linked evidence stays live rather than being copied into the user's manual checklist.
 * @param {Gym} gym @param {string} id */
function confirmedLink(gym, id) {
  return !gym.unverified?.includes(id) && linkedItems(gym, id).some(i => i.confidence === "confirmed");
}

/** @param {Gym | null | undefined} gym @param {string} id */
export function isAvailableAt(gym, id) {
  if (!gym) return true;
  if (gym.missing?.includes(id)) return false;
  return !isChecklist(gym) || gym.available.includes(id) || confirmedLink(gym, id);
}

/**
 * Older checklists were prefilled with the entire catalog minus exclusions. Keep
 * their planning lists intact, but do not count a bulk default as verification.
 * A partial legacy list supplies positive evidence only for its listed exercises.
 * @param {Gym} gym @param {Pick<GymCatalog, "exercises">} catalog @returns {Gym}
 */
export function inventoryView(gym, catalog) {
  if (Array.isArray(gym.checked) || !gym.available.length) return gym;
  const listed = new Set([...gym.available, ...gym.missing]);
  const legacy = catalog.exercises.filter(e => !isSwapVariant(e.id));
  return legacy.length && legacy.every(e => listed.has(e.id)) ? { ...gym, checked: [] } : gym;
}

/** @param {Gym | null | undefined} gym @param {string} id @returns {Availability} */
export function effectiveAvailability(gym, id) {
  if (gym?.missing?.includes(id)) return { mark: "missing", available: false, assumed: false };
  const available = isAvailableAt(gym, id);
  if (gym && available && ((gym.checked ?? gym.available).includes(id) || confirmedLink(gym, id))) {
    return { mark: "has", available, assumed: false };
  }
  return { mark: "unknown", available, assumed: available };
}

/** @param {Gym} gym @param {Set<string>} allowed @param {Set<string>} missing @param {Set<string>} confirmed
 * @param {Date | string | number | undefined} now @returns {Gym} */
function commitLists(gym, allowed, missing, confirmed, now) {
  const available = [...allowed];
  const checked = [...confirmed];
  if (sameList(available, gym.available) && sameList([...missing], gym.missing)
      && sameList(checked, gym.checked ?? gym.available)) return gym;
  return { ...gym, available, missing: [...missing], checked, checklist: isChecklist(gym), updatedAt: toIso(now) };
}

/** Record evidence without changing how unrelated unmarked exercises are planned.
 * @param {Gym} gym @param {string} exerciseId @param {Mark} mark @param {Date | string | number} [now] @returns {Gym}
 */
export function setAvailability(gym, exerciseId, mark, now) {
  if (typeof exerciseId !== "string" || !exerciseId) throw new TypeError("setAvailability: exerciseId must be a non-empty string");
  if (!MARKS.includes(mark)) throw new TypeError(`setAvailability: unknown mark "${String(mark)}"`);
  const allowed = new Set(gym.available);
  const missing = new Set(gym.missing);
  const checked = new Set(gym.checked ?? gym.available.filter(id => !missing.has(id)));
  if (mark === "has") checked.add(exerciseId);
  else checked.delete(exerciseId);
  if (mark === "missing") missing.add(exerciseId);
  else missing.delete(exerciseId);
  if (mark === "has" && isChecklist(gym)) allowed.add(exerciseId);
  else allowed.delete(exerciseId);
  const next = commitLists(gym, allowed, missing, checked, now);
  // A user can explicitly question a link without deleting the observation.
  const unverified = new Set(gym.unverified);
  if (mark === "unknown" && linkedItems(gym, exerciseId).length) unverified.add(exerciseId);
  else unverified.delete(exerciseId);
  if (sameList([...unverified], gym.unverified ?? [])) return next;
  return { ...next, unverified: [...unverified], updatedAt: toIso(now) };
}

/** @param {Gym | null | undefined} gym @param {string} id @returns {Mark} */
export function nextMark(gym, id) {
  const { mark } = effectiveAvailability(gym, id);
  return mark === "unknown" ? "has" : mark === "has" ? "missing" : "unknown";
}

/** Only explicit confirmations enter a new checklist. Switching modes keeps the evidence.
 * @param {Gym} gym @param {boolean} on @param {Date | string | number | undefined} now @param {GymCatalog} catalog @returns {Gym}
 */
export function setChecklist(gym, on, now, catalog) {
  if (on === isChecklist(gym) || !catalog.exercises.length) return gym;
  const view = inventoryView(gym, catalog);
  const checked = (view.checked ?? view.available).filter(id => !gym.missing.includes(id));
  return { ...gym, checked, checklist: on, available: on ? [...checked] : [], updatedAt: toIso(now) };
}

/* ------------------------------------------------------------------ quick setup by equipment type */

/** @param {GymCatalog} catalog @param {string} type */
const exercisesOfType = (catalog, type) => catalog.exercises.filter((e) => e.equipment === type);

/**
 * A type counts as present while any of its exercises is available here (a type with no exercises always does).
 * @param {Gym | null | undefined} gym @param {string} type @param {GymCatalog} catalog
 */
export function typePresent(gym, type, catalog) {
  const list = exercisesOfType(catalog, type);
  return list.length === 0 || list.some((e) => isAvailableAt(gym, e.id));
}

/** The quick-setup types present at a gym, in QUICK_TYPES order. @param {Gym | null | undefined} gym @param {GymCatalog} catalog @returns {Equipment[]} */
export const presentTypes = (gym, catalog) => QUICK_TYPES.map((t) => t.id).filter((type) => typePresent(gym, type, catalog));

/**
 * Quick setup: `types` are the equipment types this gym has. Every exercise of an unticked type is marked missing;
 * a ticked type that was absent (none of its exercises available) is allowed again; a ticked type that is already
 * present keeps its individual marks. Bodyweight exercises are never touched. Idempotent.
 * Pass a single type for an isolated edit so an incomplete inventory never marks other types missing.
 * @param {Gym} gym @param {readonly string[]} types @param {Date | string | number | undefined} now @param {GymCatalog} catalog @param {string} [onlyType]
 * @returns {Gym}
 */
export function quickSetup(gym, types, now, catalog, onlyType) {
  const want = new Set(types);
  const checklist = isChecklist(gym);
  const view = inventoryView(gym, catalog);
  const checked = new Set(view.checked ?? gym.available.filter(id => !gym.missing.includes(id)));
  const available = new Set(gym.available);
  const missing = new Set(gym.missing);
  for (const { id: type } of QUICK_TYPES) {
    if (onlyType && type !== onlyType) continue;
    const list = exercisesOfType(catalog, type);
    if (!list.length) continue;
    if (!want.has(type)) {
      for (const e of list) missing.add(e.id);
    } else if (onlyType || !typePresent(gym, type, catalog)) {
      for (const e of list) {
        missing.delete(e.id);
        if (checklist && !onlyType) available.add(e.id);
      }
    }
  }
  return commitLists(gym, available, missing, checked, now);
}

/* ------------------------------------------------------------------ preferences and weight steps */

/**
 * `preferred[key] = exerciseId` (key: a slot id or an exercise id); null or "" removes the key.
 * @param {Gym} gym @param {string} key @param {string | null | undefined} exerciseId @param {Date | string | number} [now] @returns {Gym}
 */
export function setPreferred(gym, key, exerciseId, now) {
  if (typeof key !== "string" || !key) throw new TypeError("setPreferred: key must be a non-empty string");
  const prefs = gym.preferred ?? {};
  if (exerciseId == null || exerciseId === "") {
    if (!hasOwn(prefs, key)) return gym;
    const rest = { ...prefs };
    delete rest[key];
    return { ...gym, preferred: rest, updatedAt: toIso(now) };
  }
  if (prefs[key] === exerciseId) return gym;
  return { ...gym, preferred: { ...prefs, [key]: exerciseId }, updatedAt: toIso(now) };
}

/**
 * The user's choice for one slot at this gym, stored under the slot's EXERCISE id (slot ids differ between the 2-,
 * 3- and 4-day templates; exercise ids do not). The slot-id key is cleared because it would shadow the choice.
 * null (or the slot's own exercise) = automatic.
 * @param {Gym} gym @param {PlanSlot} slot @param {string | null | undefined} exerciseId @param {Date | string | number} [now] @returns {Gym}
 */
export function preferForSlot(gym, slot, exerciseId, now) {
  const cleared = setPreferred(gym, slot.slotId, null, now);
  return exerciseId && exerciseId !== slot.exerciseId
    ? setPreferred(cleared, slot.exerciseId, exerciseId, now)
    : setPreferred(cleared, slot.exerciseId, null, now);
}

/**
 * Weight-step override at this gym (`increments[key]`, key: an exercise id or an equipment type, as
 * progression.incrementFor reads it). null, 0, a negative or a non-finite number removes it.
 * @param {Gym} gym @param {string} key @param {number | null | undefined} kg @param {Date | string | number} [now] @returns {Gym}
 */
export function setIncrement(gym, key, kg, now) {
  if (typeof key !== "string" || !key) throw new TypeError("setIncrement: key must be a non-empty string");
  const inc = gym.increments ?? {};
  const value = typeof kg === "number" && Number.isFinite(kg) && kg > 0 ? Math.round(kg * 100) / 100 : null;
  if (value == null) {
    if (!hasOwn(inc, key)) return gym;
    const rest = { ...inc };
    delete rest[key];
    /** @type {Gym} */
    const next = { ...gym, updatedAt: toIso(now) };
    if (Object.keys(rest).length) next.increments = rest;
    else delete next.increments;
    return next;
  }
  if (inc[key] === value) return gym;
  return { ...gym, increments: { ...inc, [key]: value }, updatedAt: toIso(now) };
}

/** @param {unknown} v @param {unknown} fallback */
const positiveOr = (v, fallback) => {
  const inc = typeof v === "number" && v > 0 ? v : fallback;
  return typeof inc === "number" && Number.isFinite(inc) && inc > 0 ? inc : 0;
};

/**
 * The load step the engine rounds to here: override by exercise id → by equipment type → catalog (mirrors
 * progression.incrementFor). @param {Gym | null | undefined} gym @param {{ id: string, equipment: string, increment?: number }} exercise
 */
export function effectiveIncrement(gym, exercise) {
  if (unloadedVariant(exercise.id)) return 0;
  const g = gym?.increments;
  return positiveOr(g ? (g[exercise.id] ?? g[exercise.equipment]) : undefined, exercise.increment);
}

/** The step without this exercise's own override (equipment-type override, else the catalog). @param {Gym | null | undefined} gym @param {{ id: string, equipment: string, increment?: number }} exercise */
export const baseIncrement = (gym, exercise) => unloadedVariant(exercise.id) ? 0 : positiveOr(gym?.increments?.[exercise.equipment], exercise.increment);

/** Chips for one machine: 2.5, 5, the default and the current value, ascending. @param {Gym | null | undefined} gym @param {{ id: string, equipment: string, increment?: number }} exercise @returns {number[]} */
export function incrementChoices(gym, exercise) {
  const all = [...INCREMENT_CHOICES, baseIncrement(gym, exercise), effectiveIncrement(gym, exercise)].filter((v) => v > 0);
  return [...new Set(all)].sort((a, b) => a - b);
}

/* ------------------------------------------------------------------ the plan at a gym */

/** @param {readonly GymExercise[]} exercises @returns {GymCatalog} */
export function gymCatalog(exercises) {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  return { exercises, exerciseById: (id) => byId.get(id) };
}

/** @param {GymExercise | undefined} e @returns {readonly string[]} */
const classesOf = (e) => e?.classes ?? (e?.class ? [e.class] : []);

/** Same class, or listed as an alternative of `a`: `b` may stand in for `a` (session.mjs compatible). @param {string} a @param {string} b @param {GymCatalog} catalog */
function compatible(a, b, catalog) {
  if (a === b) return true;
  const ea = catalog.exerciseById(a);
  if (ea?.alternatives?.includes(b)) return true;
  const cb = classesOf(catalog.exerciseById(b));
  return classesOf(ea).some((c) => cb.includes(c));
}

/** Catalog alternatives of an exercise that this gym has, best first (catalog.alternativesFor). @param {string} id @param {Gym | null | undefined} gym @param {GymCatalog} catalog @returns {string[]} */
export function alternativesAt(id, gym, catalog) {
  const ex = catalog.exerciseById(id);
  if (!ex) return [];
  return ex.alternatives.filter((alt) => alt !== id && Boolean(catalog.exerciseById(alt)) && isAvailableAt(gym, alt));
}

/** Two slots prescribe differently (rep range or RIR): one exercise in both would share one progression memory. @param {PlanSlot} a @param {PlanSlot} b */
const differs = (a, b) => Boolean(a.repRange && b.repRange) && (a.repRange?.[0] !== b.repRange?.[0] || a.repRange?.[1] !== b.repRange?.[1] || a.rir !== b.rir);

/** @param {GymCatalog} catalog @param {string} id @param {PlanLike | null} [program] */
function allowed(catalog, id, program) {
  const e = catalog.exerciseById(id);
  return Boolean(e && allowsTargets(program?.preferences, e.pattern ?? "", e.groups ?? [e.group ?? ""]));
}

/** @param {PlanSlot} slot @param {Gym | null | undefined} gym @param {GymCatalog} catalog @param {PlanLike | null} [program] */
function resolveDetail(slot, gym, catalog, program) {
  /** @param {unknown} id @returns {id is string} */
  const fits = (id) => typeof id === "string" && id !== "" && allowed(catalog, id, program)
    && isAvailableAt(gym, id) && compatible(slot.exerciseId, id, catalog);
  const prefs = gym?.preferred ?? {};
  const bySlot = hasOwn(prefs, slot.slotId) ? prefs[slot.slotId] : undefined;
  const byExercise = hasOwn(prefs, slot.exerciseId) ? prefs[slot.exerciseId] : undefined;
  const applied = fits(bySlot) ? bySlot : fits(byExercise) ? byExercise : null;
  const stored = idOrNull(bySlot) ?? idOrNull(byExercise);
  const programAvailable = isAvailableAt(gym, slot.exerciseId);
  // the first alternative that is here and that no other slot of the program uses at another prescription, else the
  // first that is here (session.mjs resolveExercise)
  const options = programAvailable ? [] : alternativesAt(slot.exerciseId, gym, catalog)
    .filter(id => !manualSwap(slot.exerciseId, id) && allowed(catalog, id, program));
  const taken = new Set((program?.days ?? []).flatMap((d) => d.slots).filter((s) => s.slotId !== slot.slotId && differs(s, slot)).map((s) => s.exerciseId));
  const automaticId = options.find(id => !taken.has(id)) ?? options[0] ?? slot.exerciseId;
  return { exerciseId: applied ?? automaticId, automaticId, applied, stored, programAvailable };
}

/**
 * The exercise the planner uses for a slot at this gym — the same rule as session.mjs resolveExercise:
 * preferred[slotId] → preferred[exerciseId] (each only when it is here and in the slot exercise's class or
 * alternatives) → the slot's exercise when it is here → its first alternative that is here (one that no other slot of
 * `program` uses at a different rep range or RIR first) → the slot's exercise.
 * @param {PlanSlot} slot @param {Gym | null | undefined} gym @param {GymCatalog} catalog @param {PlanLike | null} [program] @returns {string}
 */
export const resolveSlot = (slot, gym, catalog, program) => resolveDetail(slot, gym, catalog, program).exerciseId;

/**
 * Exercises a preference for this slot may name here (exactly those resolveSlot would accept): the slot's exercise
 * when it is here, then its alternatives in catalog order, then other members of its classes.
 * @param {PlanSlot} slot @param {Gym | null | undefined} gym @param {GymCatalog} catalog @returns {string[]}
 */
export function slotChoices(slot, gym, catalog) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} id */
  const add = (id) => {
    if (relevantSwap(slot.exerciseId, id) && !out.includes(id) && catalog.exerciseById(id) && isAvailableAt(gym, id) && compatible(slot.exerciseId, id, catalog)) out.push(id);
  };
  add(slot.exerciseId);
  const ex = catalog.exerciseById(slot.exerciseId);
  for (const alt of ex?.alternatives ?? []) add(alt);
  const own = classesOf(ex);
  if (own.length) for (const e of catalog.exercises) if (classesOf(e).some((c) => own.includes(c))) add(e.id);
  return out;
}

/**
 * Every slot of a program (or template days) at a gym: the exercise used, why, and the preference choices.
 * `changed` counts slots that use another exercise here; `stuck` counts slots with nothing available.
 * @param {PlanLike | null | undefined} program @param {Gym | null | undefined} gym @param {GymCatalog} catalog @returns {GymPlan}
 */
export function planAtGym(program, gym, catalog) {
  const days = (program?.days ?? []).map((day) => ({
    key: day.key,
    name: day.name ? { en: day.name.en, ru: day.name.ru } : { en: day.key, ru: day.key },
    slots: day.slots.map((slot) => {
      const { exerciseId, automaticId, applied, stored, programAvailable } = resolveDetail(slot, gym, catalog, program);
      /** @type {SlotStatus} */
      const status = applied && applied !== slot.exerciseId
        ? "preferred"
        : exerciseId !== slot.exerciseId ? "swapped" : programAvailable ? "plan" : "stuck";
      /** @type {SlotAtGym} */
      const row = {
        dayKey: day.key,
        slotId: slot.slotId,
        programExerciseId: slot.exerciseId,
        exerciseId,
        automaticId,
        status,
        programAvailable,
        preference: applied ?? stored,
        preferenceIgnored: Boolean(stored) && !applied,
        choices: slotChoices(slot, gym, catalog).filter(id => allowed(catalog, id, program)),
      };
      return row;
    }),
  }));
  const all = days.flatMap((d) => d.slots);
  return {
    days,
    changed: all.filter((s) => s.exerciseId !== s.programExerciseId).length,
    stuck: all.filter((s) => s.status === "stuck").length,
  };
}

/**
 * Slots whose exercise differs between two gyms (null = no gym: the program as written).
 * @param {PlanLike | null | undefined} program @param {Gym | null | undefined} gymA @param {Gym | null | undefined} gymB @param {GymCatalog} catalog
 * @returns {PlanChange[]}
 */
export function planDiff(program, gymA, gymB, catalog) {
  /** @type {PlanChange[]} */
  const out = [];
  for (const day of program?.days ?? []) {
    for (const slot of day.slots) {
      const from = resolveSlot(slot, gymA, catalog, program);
      const to = resolveSlot(slot, gymB, catalog, program);
      if (from !== to) out.push({ dayKey: day.key, slotId: slot.slotId, programExerciseId: slot.exerciseId, from, to });
    }
  }
  return out;
}

/**
 * Counts for a gym card. @param {Gym} gym @param {PlanLike | null | undefined} program @param {GymCatalog} catalog @returns {GymSummary}
 */
export function gymSummary(gym, program, catalog) {
  const ids = catalog.exercises.map((e) => e.id);
  const marked = new Set(gym.missing);
  const missing = ids.filter((id) => marked.has(id)).length;
  const view = inventoryView(gym, catalog);
  const here = ids.filter((id) => effectiveAvailability(view, id).mark === "has").length;
  const checklist = isChecklist(gym);
  let changed = 0;
  let stuck = 0;
  for (const day of program?.days ?? []) {
    for (const slot of day.slots) {
      const id = resolveSlot(slot, gym, catalog, program);
      if (id !== slot.exerciseId) changed += 1;
      else if (!isAvailableAt(gym, id)) stuck += 1;
    }
  }
  return { checklist, here, missing, unknown: ids.length - here - missing, changed, stuck };
}
