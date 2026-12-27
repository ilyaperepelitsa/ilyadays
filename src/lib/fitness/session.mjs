// @ts-check
/**
 * Session planning and bookkeeping (stream 03, plans/fitness/03-program-engine-and-progression.md): the next day in
 * the rotation, which exercise a slot resolves to at a gym, the planned sets for a day, the 6 h status machine,
 * session summaries, and applying a finished session to the progression memory. Pure: no DOM, no fs.
 *
 * Every function that needs exercise data takes an optional `catalog` ({ exerciseById, alternativesFor,
 * isAvailable }); it defaults to src/lib/fitness/catalog.mjs. Ids the catalog does not know yet get a fallback
 * exercise built from the registry, so planning never crashes on an empty catalog.
 */
import { manualSwap, relevantSwap } from "./swap-rules.mjs";
import {
  EXERCISES, REGISTRY_EXERCISES,
  alternativesFor as catalogAlternativesFor,
  exerciseById as catalogExerciseById,
  isAvailable as catalogIsAvailable,
} from "./catalog.mjs";
import { effectiveAvailability, inventoryView } from "./gyms-core.mjs";
import { enforcePlanPreferences, exerciseAllowed } from "./plan-preferences.mjs";
import { effectiveLoad } from "./analytics.mjs";
import { RULES, WARMUP, directGroups, slotParams, toIso, toMs, unitOf } from "./templates.mjs";
import {
  CADENCE_DAYS, calendarDaysBetween, convertState, deloadSets, deloadWeek, e1rmOf, gapAdjust, holdActive, holdDay, incrementFor,
  initialState, isAssisted, isCompound, joinText, nextState, roundLoad, substituteState, warmupRamp,
} from "./progression.mjs";

/** @typedef {import("./types").Exercise} Exercise */
/** @typedef {import("./types").ExerciseSlot} ExerciseSlot */
/** @typedef {import("./types").ExerciseState} ExerciseState */
/** @typedef {import("./types").Gym} Gym */
/** @typedef {import("./types").LoggedSet} LoggedSet */
/** @typedef {import("./types").Outcome} Outcome */
/** @typedef {import("./types").PlannedExercise} PlannedExercise */
/** @typedef {import("./types").PlannedSession} PlannedSession */
/** @typedef {import("./types").Program} Program */
/** @typedef {import("./types").Session} Session */
/** @typedef {import("./types").SessionStatus} SessionStatus */
/** @typedef {import("./types").SetPrescription} SetPrescription */
/** @typedef {import("./types").Settings} Settings */
/** @typedef {import("./types").Text2} Text2 */
/**
 * @typedef {object} Catalog
 * @property {(id: string) => Exercise | undefined} exerciseById
 * @property {(id: string, gym?: Gym | null) => string[]} alternativesFor
 * @property {(id: string, gym?: Gym | null) => boolean} isAvailable
 */
/** @typedef {{ exerciseId: string, slotId: string | null, outcome: Outcome, note: Text2 }} SlotOutcome */

/** Hours after which an active session counts as auto-closed (master plan §1, Settings.autoCloseHours). */
export const AUTO_CLOSE_HOURS = 6;
const HOUR_MS = 3_600_000;

/** @type {Catalog} */
export const DEFAULT_CATALOG = {
  exerciseById: catalogExerciseById,
  alternativesFor: catalogAlternativesFor,
  isAvailable: catalogIsAvailable,
};

/**
 * A catalog over a list of exercises with the same semantics as catalog.mjs (tests, previews, other datasets).
 * @param {Exercise[]} exercises @returns {Catalog}
 */
export function catalogFrom(exercises) {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  /** @param {string} id @param {Gym | null | undefined} [gym] */
  const isAvailable = catalogIsAvailable;
  return {
    exerciseById: (id) => byId.get(id),
    alternativesFor: (id, gym) => {
      const ex = byId.get(id);
      if (!ex) return [];
      return ex.alternatives.filter((alt) => alt !== id && byId.has(alt) && isAvailable(alt, gym));
    },
    isAvailable,
  };
}

/* ------------------------------------------------------------------ fallback exercise (catalog not merged yet) */

/** @type {[RegExp, Exercise["equipment"], number][]} */
const EQUIPMENT_GUESS = [
  [/^assisted-/, "assisted", 5],
  [/band/, "band", 0],
  [/smith/, "smith", 2.5],
  [/kettlebell/, "kettlebell", 4],
  [/dumbbell|hammer-curl|carry|goblet/, "dumbbell", 2],
  [/barbell|trap-bar|deadlift|skull-crusher|close-grip|ez-bar|landmine/, "barbell", 2.5],
  [/^(push-up|diamond-push-up|pull-up|chin-up|dip|plank|side-plank|dead-bug|bird-dog|dead-hang|inverted-row|nordic-hamstring-curl|reverse-crunch|hanging-leg-raise|captains-chair-knee-raise|decline-sit-up|bicycle-crunch|mcgill-curl-up|back-extension-45|copenhagen-adduction|neck-isometrics|ab-wheel-rollout|bulgarian-split-squat)$/, "bodyweight", 0],
  [/plate-loaded|t-bar|leg-press|hack-squat|v-squat|belt-squat/, "plate-loaded", 2.5],
  [/cable|pulldown|face-pull|pallof|pushdown|woodchop|pull-through/, "cable", 2.5],
];

/**
 * Minimal Exercise for an id the catalog does not know yet (registry pattern/class, guessed equipment).
 * @param {string} id @param {ExerciseSlot} [slot] @returns {Exercise}
 */
export function fallbackExercise(id, slot) {
  const reg = REGISTRY_EXERCISES[id];
  const hit = EQUIPMENT_GUESS.find(([re]) => re.test(id));
  /** @type {Exercise} */
  const ex = {
    id,
    name: { en: id, ru: id },
    equipment: hit ? hit[1] : "selectorized",
    pattern: /** @type {Exercise["pattern"]} */ (reg?.pattern ?? "horizontal-push"),
    primary: [],
    secondary: [],
    difficulty: 1,
    unilateral: false,
    supported: true,
    increment: hit ? hit[2] : 5,
    repRange: slot ? [slot.repRange[0], slot.repRange[1]] : [8, 12],
    class: reg?.class,
    alternatives: [],
    cues: { en: [], ru: [] },
    mistakes: { en: [], ru: [] },
  };
  if (/carry/.test(id)) ex.repUnit = "meters";
  else if (/plank|dead-hang|isometric/.test(id)) ex.repUnit = "seconds";
  if (ex.equipment === "assisted") ex.assistance = true;
  return ex;
}

/** @param {Catalog} catalog @param {string} id @param {ExerciseSlot} [slot] */
const lookup = (catalog, id, slot) => catalog.exerciseById(id) ?? fallbackExercise(id, slot);

/* ------------------------------------------------------------------ status and rotation */

/**
 * Effective status: an active session started ≥ 6 h ago is auto-closed (the server RPC does the same with
 * ended_at = started_at + 6 h). @param {Session} session @param {Date | string | number} [now] @param {number} [hours]
 * @returns {SessionStatus}
 */
export function sessionStatus(session, now, hours = AUTO_CLOSE_HOURS) {
  if (session.status !== "active") return session.status;
  const started = Date.parse(session.startedAt);
  if (Number.isNaN(started)) return "active";
  return toMs(now) - started >= hours * HOUR_MS ? "auto_closed" : "active";
}

/** @param {Record<string, Session> | Session[] | null | undefined} sessions @returns {Session[]} */
const sessionList = (sessions) => (Array.isArray(sessions) ? sessions : Object.values(sessions ?? {}));

/**
 * Next day in the sequential rotation (A → B → C → A) after the most recent finished or auto-closed session of any
 * program version; the first day when there is none, or when that day key is not in this program.
 * @param {Program} program @param {Record<string, Session> | Session[] | null | undefined} sessions
 * @param {Date | string | number} [now] @returns {string}
 */
export function nextDayKey(program, sessions, now) {
  const days = program.days;
  if (!days.length) return "";
  const done = sessionList(sessions).filter((s) => {
    const st = sessionStatus(s, now);
    return !s.plan?.walkOnly && (st === "finished" || st === "auto_closed");
  });
  if (!done.length) return days[0].key;
  done.sort((a, b) => toMs(b.startedAt) - toMs(a.startedAt) || (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  const i = days.findIndex((d) => d.key === done[0].dayKey);
  return i < 0 ? days[0].key : days[(i + 1) % days.length].key;
}

/* ------------------------------------------------------------------ exercise resolution */

/** @param {[number, number]} a @param {[number, number]} b */
const sameRange = (a, b) => a[0] === b[0] && a[1] === b[1];

/** Same registry class, or listed as an alternative: safe to stand in for the slot's exercise. @param {string} a @param {string} b @param {Catalog} catalog */
function compatible(a, b, catalog) {
  if (a === b) return true;
  if (catalog.exerciseById(a)?.alternatives?.includes(b)) return true;
  const ca = REGISTRY_EXERCISES[a]?.classes ?? [];
  const cb = REGISTRY_EXERCISES[b]?.classes ?? [];
  return ca.some((c) => cb.includes(c));
}

/**
 * The exercise a slot uses at a gym: gym.preferred[slotId] → gym.preferred[exerciseId] → the slot's exercise if
 * available → the first available alternative → the slot's exercise. A preference only applies when that exercise
 * is available and is in the slot exercise's class or alternatives (a stale preference from another template is
 * ignored). @param {ExerciseSlot} slot @param {Gym | null | undefined} gym @param {Catalog} [catalog] @param {Program} [program] @returns {string}
 */
export function resolveExercise(slot, gym, catalog = DEFAULT_CATALOG, program) {
  /** @param {string | undefined} id */
  const fits = (id) => Boolean(id)
    && Boolean(catalog.exerciseById(/** @type {string} */ (id)) || REGISTRY_EXERCISES[/** @type {string} */ (id)])
    && catalog.isAvailable(/** @type {string} */ (id), gym)
    && (!program || exerciseAllowed(program, catalog.exerciseById(/** @type {string} */ (id))))
    && compatible(slot.exerciseId, /** @type {string} */ (id), catalog);
  const prefs = gym?.preferred ?? {};
  if (fits(prefs[slot.slotId])) return prefs[slot.slotId];
  if (fits(prefs[slot.exerciseId])) return prefs[slot.exerciseId];
  if (catalog.isAvailable(slot.exerciseId, gym)) return slot.exerciseId;
  const options = catalog.alternativesFor(slot.exerciseId, gym).filter(id =>
    !manualSwap(slot.exerciseId, id) && (!program || exerciseAllowed(program, catalog.exerciseById(id))));
  // one exercise in two slots shares one progression memory: an alternative that no other slot of the program uses at
  // a different rep range or RIR goes first
  const taken = new Set(program
    ? program.days.flatMap((d) => d.slots).filter((s) => s.slotId !== slot.slotId && (!sameRange(s.repRange, slot.repRange) || s.rir !== slot.rir)).map((s) => s.exerciseId)
    : []);
  return options.find((id) => !taken.has(id)) ?? options[0] ?? slot.exerciseId;
}

// A bodyweight exercise may still need a bar, wheel, bench or captain's chair.
const NO_EQUIPMENT = new Set(["push-up", "diamond-push-up", "neck-isometrics", "bird-dog", "dead-bug",
  "prone-chest-lift", "plank", "side-plank", "bicycle-crunch", "mcgill-curl-up", "reverse-crunch"]);

/** @param {string} id */
export const needsEquipment = id => !NO_EQUIPMENT.has(id);

/**
 * Count each distinct program exercise once, across the whole draft. Check every
 * resolved slot separately because different days can have different gym preferences.
 * @param {Program} program @param {Gym} saved
 */
export function gymCoverage(program, saved) {
  const gym = inventoryView(saved, { exercises: EXERCISES });
  const plan = enforcePlanPreferences(program, DEFAULT_CATALOG);
  /** @type {Map<string, Set<string>>} */
  const requirements = new Map();
  const slots = plan.days.flatMap(day => day.slots);
  let hasSwap = false;
  for (const slot of slots) {
    const use = resolveExercise(slot, gym, DEFAULT_CATALOG, plan);
    // A preferred machine in place of a floor exercise is itself the item to verify.
    const id = NO_EQUIPMENT.has(slot.exerciseId) ? use : slot.exerciseId;
    if (NO_EQUIPMENT.has(id)) continue;
    if (use !== slot.exerciseId) hasSwap = true;
    const actual = requirements.get(id) ?? new Set();
    actual.add(use);
    requirements.set(id, actual);
  }
  /** @param {string} id */
  const mark = (id) => NO_EQUIPMENT.has(id) ? "has" : effectiveAvailability(gym, id).mark;
  const rows = Array.from(requirements, ([id, actual]) => ({
    id, mark: mark(id), swaps: [...actual].filter(use => use !== id).map(use => ({ id: use, mark: mark(use) })),
    covered: [...actual].every(use => mark(use) === "has"),
  }));
  const missing = rows.filter(r => r.mark === "missing").length;
  const unknown = rows.filter(r => r.mark === "unknown").length;
  const confirmed = rows.length - missing - unknown;
  const status = !slots.length ? "empty" : !rows.length ? "none"
    : rows.every(r => r.covered) ? hasSwap ? "swaps" : "ready"
    : rows.some(r => r.mark === "missing" && !r.covered) ? "missing" : "unknown";
  return { gym, rows, confirmed, missing, unknown, status };
}

/**
 * The prescription that owns the progression memory of an exercise standing in two slots of a program with different
 * rep ranges or RIR (a gym fallback that could not avoid another slot's exercise): the slot whose own exercise it is,
 * else the slot the stored state already follows. Null when `slot` is the only one, or is that owner. The other
 * ("guest") slot derives its targets from the shared state and never rewrites it, so the two do not reset each other
 * every session.
 * @param {Program} program @param {ExerciseSlot | undefined} slot @param {string} exerciseId
 * @param {ExerciseState | undefined} state @param {Gym | null | undefined} gym @param {Catalog} catalog
 * @returns {{ repRange: [number, number], rir: number } | null}
 */
function sharedOwner(program, slot, exerciseId, state, gym, catalog) {
  /** @type {{ repRange: [number, number], rir: number, native: boolean }[]} */
  const others = [];
  for (const day of program.days) {
    for (const s of day.slots) {
      if (slot && s.slotId === slot.slotId) continue;
      if (s.exerciseId !== exerciseId && (!gym || resolveExercise(s, gym, catalog, program) !== exerciseId)) continue;
      const own = catalog.exerciseById(s.exerciseId) ?? fallbackExercise(s.exerciseId, s);
      const used = catalog.exerciseById(exerciseId) ?? fallbackExercise(exerciseId, s);
      if (unitOf(own) !== unitOf(used)) continue;
      others.push({ repRange: [s.repRange[0], s.repRange[1]], rir: s.rir, native: s.exerciseId === exerciseId });
    }
  }
  if (!others.length) return null;
  /** @param {{ repRange: [number, number], rir: number }} o */
  const differs = (o) => !slot || !sameRange(o.repRange, slot.repRange) || o.rir !== slot.rir;
  const mine = Boolean(slot && slot.exerciseId === exerciseId);
  if (state) {
    // the stored state already follows another slot's prescription
    // (a slot's own exercise gives way only to another slot that has it as its own)
    const follows = others.find((o) => (!mine || o.native) && sameRange(o.repRange, state.repRange) && o.rir === state.rir && differs(o));
    return follows ? { repRange: follows.repRange, rir: follows.rir } : null;
  }
  if (mine) return null;
  const native = others.find((o) => o.native && differs(o));
  return native ? { repRange: native.repRange, rir: native.rir } : null;
}

/** @param {[number, number]} range @returns {Text2} */
const sharedNote = (range) => ({
  en: `This exercise also stands in another slot of the plan (${range[0]}–${range[1]}), and its progress is counted there: the targets here follow it.`,
  ru: `Это упражнение стоит и в другом слоте плана (${range[0]}–${range[1]}), прогресс считается там: цели здесь идут за ним.`,
});

/* ------------------------------------------------------------------ planning */

/**
 * A state for an exercise with no progression memory of its own: seeded from the exercise it stands in for — the
 * slot's own exercise at a gym that lacks it, else the exercise the slot held before a program-level swap
 * (`slot.replaces`) — through substituteState, else a new one.
 * @param {{ slot: ExerciseSlot | undefined, exercise: Exercise, range: [number, number], rir: number, states: Record<string, ExerciseState>, gym: Gym | null, bodyweightKg: number | null, goal: Program["goal"], now: Date | string | number | undefined, catalog: Catalog }} p
 * @returns {ExerciseState}
 */
function seedState({ slot, exercise, range, rir, states, gym, bodyweightKg, goal, now, catalog }) {
  for (const id of slot ? [slot.exerciseId, ...(Array.isArray(slot.replaces) ? slot.replaces : [])] : []) {
    if (!id || id === exercise.id || !states[id]) continue;
    const fromExercise = lookup(catalog, id, slot);
    if (unitOf(exercise) !== unitOf(fromExercise)) continue;
    return substituteState(states[id], fromExercise, exercise, { bodyweightKg, goal, now, gym, repRange: range, rir });
  }
  return initialState(exercise, { bodyweightKg, goal, now, repRange: range, rir, gym });
}

/** The state with its load on this gym's pin grid, rounded the easier way (42.5 kg earned on 2.5 kg steps is 40 kg on a 5 kg stack). @param {ExerciseState} state @param {Exercise} exercise @param {Gym | null} gym */
function onGrid(state, exercise, gym) {
  const kg = roundLoad(state.workingKg, exercise, gym, "easier");
  return Math.abs(kg - state.workingKg) < 0.005 ? state : { ...state, workingKg: kg };
}

/**
 * The state the planner starts from for a slot: own state → substitute seeded from the slot exercise's state (or the
 * one a program-level swap replaced) → new. Ranges/RIR are converted when the slot changed (goal switch; the first
 * session runs 5 % lighter, one rounding) — or, for an exercise that another slot of the program owns at a different
 * prescription, derived from the shared state with no first-session cut — gaps are applied (local calendar days), and
 * the load is snapped to this gym's pin grid.
 * @param {{ program: Program, slot: ExerciseSlot, exercise: Exercise, range: [number, number], states: Record<string, ExerciseState>, gym: Gym | null, bodyweightKg: number | null, goal: Program["goal"], now: Date | string | number | undefined, at: number, catalog: Catalog }} p
 */
function startingState({ program, slot, exercise, range, states, gym, bodyweightKg, goal, now, at, catalog }) {
  /** @type {Text2[]} */
  const notes = [];
  const rir = slot.rir;
  let state = states[exercise.id];
  const owner = sharedOwner(program, slot, exercise.id, state, gym, catalog);
  if (!state) {
    state = seedState({ slot, exercise, range: owner?.repRange ?? range, rir: owner?.rir ?? rir, states, gym, bodyweightKg, goal, now, catalog });
  }
  let shared = false;
  if (!sameRange(state.repRange, range) || state.rir !== rir) {
    shared = owner != null;
    const stored = state;
    state = convertState(state, state.repRange, range, { rir, exercise, gym, bodyweightKg, now, factor: shared ? 1 : RULES.conversion.firstSessionFactor });
    if (shared) state = { ...state, lastOutcome: stored.lastOutcome, note: sharedNote(stored.repRange) };
  }
  let gap = false;
  let gapReset = false;
  if (state.lastAt) {
    // local calendar days: one missed week is 14 whatever the clock time, and the break rule starts at 15
    const days = calendarDaysBetween(state.lastAt, at);
    const g = gapAdjust(state, days, now, { exercise, gym, bodyweightKg });
    if (g.outcome && g.note) {
      state = g.state;
      notes.push(g.note);
      gap = true;
      gapReset = g.outcome === "reset";
    }
  }
  return { state: onGrid(state, exercise, gym), notes, gap, gapReset };
}

/** @param {Pick<PlannedExercise, "visitExtra">} exercise */
export function visitExtras({ visitExtra }) {
  return typeof visitExtra === "number" ? Math.min(6, Math.max(0, Math.floor(visitExtra) || 0)) : visitExtra ? 1 : 0;
}

/** The strength budget includes warm-up, lifting, rest and transitions.
 * Finishers always have their own clock.
 * @param {PlannedExercise[]} exercises @param {Catalog} catalog */
export function plannedSeconds(exercises, catalog = DEFAULT_CATALOG) {
  let sec = WARMUP.minutes * 60;
  for (const p of exercises) {
    const unit = unitOf(catalog.exerciseById(p.exerciseId));
    const working = p.sets.filter((s) => s.kind !== "warmup");
    const warm = p.sets.length - working.length;
    const reps = working[0]?.reps ?? 10;
    const setSec = unit === "reps" ? RULES.minutes.setSec : unit === "meters" ? reps * 1.2 + 20 : reps + 15;
    const count = working.length + visitExtras(p);
    sec += warm * RULES.minutes.rampSetSec + count * setSec + Math.max(0, count - 1) * p.restSec + RULES.minutes.transitionSec;
  }
  return sec;
}

/** @param {PlannedExercise[]} exercises @param {Catalog} catalog */
export function plannedMinutes(exercises, catalog = DEFAULT_CATALOG) {
  return Math.round(plannedSeconds(exercises, catalog) / 60);
}

/** Effective kg for comparing load steps across variants (the 80 kg reference when no body weight is known). @param {number} kg @param {Exercise} e @param {number | null} bw */
function effectiveOf(kg, e, bw) {
  const b = bw && bw > 0 ? bw : RULES.bodyweightRefKg;
  if (isAssisted(e)) return Math.max(0, b - kg);
  return e.equipment === "bodyweight" ? b + kg : kg;
}
/** Harder variants: bodyweight first, then loaded, then assisted and bands. @param {Exercise} e */
const familyRank = (e) => (e.equipment === "bodyweight" ? 0 : isAssisted(e) || e.equipment === "band" ? 2 : 1);

/**
 * The exercise to suggest for a state flagged at the top of its range (`ExerciseState.variant`, master plan §16
 * rule 2), or null: "harder" → the easiest exercise that is harder than this one (catalog difficulty), registry
 * class-mates first, bodyweight before loaded before assisted; "smaller-steps" → the one whose load step is the
 * smallest fraction of its seeded working load (substituteState, the equipment ratios), when smaller than this one's.
 * Candidates: the alternatives of the exercise and of the slot's exercise and the registry class-mates, available at
 * this gym and counted in the same unit.
 * @param {ExerciseState} state @param {Exercise} exercise @param {Exercise} programExercise
 * @param {{ gym: Gym | null, catalog: Catalog, bodyweightKg: number | null, goal: Program["goal"], now: Date | string | number | undefined, range: [number, number], rir: number }} p
 * @returns {string | null}
 */
export function suggestVariant(state, exercise, programExercise, { gym, catalog, bodyweightKg, goal, now, range, rir }) {
  const unit = unitOf(exercise);
  const classes = new Set(REGISTRY_EXERCISES[exercise.id]?.classes ?? []);
  /** @param {string} id */
  const mate = (id) => (REGISTRY_EXERCISES[id]?.classes ?? []).some((c) => classes.has(c));
  const ids = new Set([...catalog.alternativesFor(exercise.id, gym), ...catalog.alternativesFor(programExercise.id, gym), programExercise.id]);
  for (const id of Object.keys(REGISTRY_EXERCISES)) if (mate(id)) ids.add(id);
  ids.delete(exercise.id);
  /** @type {Exercise[]} */
  const pool = [];
  for (const id of ids) {
    const e = catalog.exerciseById(id);
    if (e && !manualSwap(programExercise.id, id) && relevantSwap(programExercise.id, id)
      && catalog.isAvailable(id, gym) && unitOf(e) === unit) pool.push(e);
  }
  if (state.variant === "harder") {
    const level = exercise.difficulty ?? 1;
    const up = pool.filter((e) => (e.difficulty ?? 1) > level);
    up.sort((a, b) => Number(mate(b.id)) - Number(mate(a.id)) || familyRank(a) - familyRank(b)
      || (a.difficulty ?? 1) - (b.difficulty ?? 1) || a.id.localeCompare(b.id));
    return up[0]?.id ?? null;
  }
  if (state.variant !== "smaller-steps") return null;
  /** @param {Exercise} e @param {number} kg */
  const stepOf = (e, kg) => {
    const inc = incrementFor(e, gym);
    const eff = effectiveOf(kg, e, bodyweightKg);
    return inc > 0 && eff > 0 ? inc / eff : Number.POSITIVE_INFINITY;
  };
  let bestId = null;
  let best = stepOf(exercise, state.workingKg);
  for (const e of pool) {
    const seeded = substituteState(state, exercise, e, { bodyweightKg, goal, now, gym, repRange: range, rir });
    const s = stepOf(e, seeded.workingKg);
    if (s < best - 1e-9) {
      best = s;
      bestId = e.id;
    }
  }
  return bestId;
}

/** @param {string} until */
const holdOverLine = (until) => ({
  en: `The weight hold ended (${holdDay(until, "en")}): hit the target on every set and the weight can go up again.`,
  ru: `Фиксация веса закончилась (${holdDay(until, "ru")}): выполните цель во всех подходах, и вес снова может расти.`,
});
/** @param {string} until */
const holdLine = (until) => {
  const ru = holdDay(until, "ru");
  return { en: `Weight held until ${holdDay(until, "en")}.`, ru: `Вес зафиксирован до ${ru.endsWith(".") ? ru : `${ru}.`}` };
};

/** Lower only the planning copy. Preserve the original state for history and undo.
 * @param {Record<string, ExerciseState>} states @param {PlannedSession["loadChecks"]} checks */
export function checkedLoads(states, checks) {
  if (!checks) return states;
  const out = { ...states };
  for (const [id, kg] of Object.entries(checks)) {
    const state = states[id];
    if (!state || !(kg > 0 && kg < state.workingKg)) continue;
    out[id] = {
      ...state, workingKg: kg, targetReps: state.repRange[0], lastOutcome: "held",
      baseline: { status: "learning" }, bigStep: null, regain: null, variant: null,
      note: {
        en: "All working sets were lighter last time. Check the stack’s kg/lb label and start with an easy test set.",
        ru: "В прошлый раз все рабочие подходы были легче. Проверьте единицы на тренажёре (кг или фунты) и начните с лёгкого пробного подхода.",
      },
    };
  }
  return out;
}

/**
 * Plan one session: for each slot of the day, the exercise at this gym, its warm-ups (compounds) and working sets
 * from the progression memory (or a first-session test start), the alternatives this gym has, and a note.
 * A deload week (`deload`, default: the program calendar) prescribes 40 % fewer sets at the same load with 2 more
 * reps in reserve, except for exercises coming back from a ≥ 14-day break (the break already unloaded them).
 * @param {{ program: Program, dayKey?: string, states?: Record<string, ExerciseState> | null, loadChecks?: PlannedSession["loadChecks"], gym?: Gym | null, settings?: Settings | null, now?: Date | string | number, catalog?: Catalog, deload?: boolean }} p
 * @returns {PlannedSession}
 */
export function planSession({ program, dayKey, states, loadChecks, gym = null, settings = null, now, catalog, deload }) {
  const cat = catalog ?? DEFAULT_CATALOG;
  program = enforcePlanPreferences(program, cat);
  const day = program.days.find((d) => d.key === dayKey) ?? program.days[0];
  if (!day) return { dayKey: dayKey ?? "", dayName: { en: "", ru: "" }, exercises: [], estimatedMinutes: 0, warmup: WARMUP.general };
  const at = toMs(now);
  const bodyweightKg = settings?.bodyweightKg ?? null;
  const isDeload = deload ?? deloadWeek(program, at).due;
  const stateMap = checkedLoads(states ?? {}, loadChecks);
  const uStepOf = (/** @type {Exercise} */ e) => RULES.unitStep[unitOf(e)] ?? 1;
  /** groups already warmed by an earlier compound today: their ramp shrinks to one set */
  /** @type {Set<string>} */
  const warmed = new Set();

  /** @type {PlannedExercise[]} */
  const exercises = day.slots.map((slot) => {
    const exerciseId = resolveExercise(slot, gym, cat, program);
    const exercise = lookup(cat, exerciseId, slot);
    const programExercise = lookup(cat, slot.exerciseId, slot);
    const unitChanged = unitOf(exercise) !== unitOf(programExercise);
    /** @type {[number, number]} */
    const range = unitChanged ? [exercise.repRange[0], exercise.repRange[1]] : [slot.repRange[0], slot.repRange[1]];
    const { state, notes, gap, gapReset } = startingState({
      program, slot, exercise, range, states: stateMap, gym, bodyweightKg, goal: program.goal, now, at, catalog: cat,
    });
    const workingKg = state.workingKg;
    // a break already unloaded this exercise, and a first session is its test: no planned deload on top of either
    const deloadThis = isDeload && !gap && (state.sessions ?? 0) > 0;
    let sets = slot.sets;
    let reps = state.targetReps;
    let rir = slot.rir;
    if (deloadThis) {
      sets = deloadSets(sets);
      const inReps = unitOf(exercise) === "reps";
      const full = reps;
      // never a token set of one or two: at least 3 reps (or the target when it is lower), the reserve following
      reps = Math.max(inReps ? Math.min(full, 3) : uStepOf(exercise), reps - RULES.deload.repsMinus * uStepOf(exercise));
      rir = Math.min(5, rir + (inReps ? Math.min(RULES.deload.rirBonus, full - reps) : RULES.deload.rirBonus));
    }
    let ramp = isCompound(exercise)
      ? warmupRamp(workingKg, exercise, state.e1rm, { gym, bodyweightKg, targetReps: reps, rir })
      : [];
    if (isCompound(exercise)) {
      const direct = directGroups(exerciseId, cat);
      if (ramp.length > 1 && direct.length > 0 && direct.every((g) => warmed.has(g))) ramp = ramp.slice(-1);
      direct.forEach((g) => warmed.add(g));
    }
    /** @type {SetPrescription[]} */
    const prescription = [
      ...ramp,
      ...Array.from({ length: sets }, () => /** @type {SetPrescription} */ ({ kind: "working", weightKg: workingKg, reps, rir })),
    ];
    const alternatives = cat.alternativesFor(slot.exerciseId, gym).filter((a) => a !== exerciseId && exerciseAllowed(program, cat.exerciseById(a)));
    if (exerciseId !== slot.exerciseId && cat.exerciseById(slot.exerciseId) && cat.isAvailable(slot.exerciseId, gym)) alternatives.unshift(slot.exerciseId);
    // stuck at the top of the range (rule 2): the variant to move to goes first, and the note names it
    const candidateVariant = state.variant
      ? suggestVariant(state, exercise, programExercise, { gym, catalog: cat, bodyweightKg, goal: program.goal, now, range, rir: slot.rir })
      : null;
    const variantId = candidateVariant && exerciseAllowed(program, cat.exerciseById(candidateVariant)) ? candidateVariant : null;
    const variantEx = variantId ? cat.exerciseById(variantId) : undefined;
    if (variantId) {
      const i = alternatives.indexOf(variantId);
      if (i >= 0) alternatives.splice(i, 1);
      alternatives.unshift(variantId);
    }
    /** @type {Text2[]} */
    const parts = [];
    if (deloadThis) parts.push({ en: "Deload week: fewer sets, same weight, more in reserve.", ru: "Разгрузочная неделя: меньше подходов, тот же вес, больше запас." });
    parts.push(...notes);
    // the state's own note: the test protocol (new), the swap note (seeded substitute), the conversion or the last
    // outcome; after a long break the test protocol again
    // a hold whose date has passed (cleared by the next session): the engine's "held until" note would be stale
    const passed = typeof state.holdUntil === "string" && !holdActive(state, at) ? state.holdUntil : null;
    const stale = Boolean(passed && state.note && (state.note.en.includes(holdDay(passed, "en")) || state.note.ru.includes(holdDay(passed, "ru"))));
    if (!notes.length && state.note) parts.push(stale && passed ? holdOverLine(passed) : state.note);
    // a weight hold still ahead (master plan §16): said once — the engine's note may already name its date
    const hold = holdActive(state, at) ? /** @type {string} */ (state.holdUntil) : null;
    if (hold && !parts.some((p) => p.en.includes(holdDay(hold, "en")) || p.ru.includes(holdDay(hold, "ru")))) parts.splice(deloadThis ? 1 : 0, 0, holdLine(hold));
    if (variantEx) {
      const n = variantEx.name;
      parts.push(state.variant === "harder"
        ? { en: `Harder variant: ${n.en}.`, ru: `Сложнее: ${n.ru || n.en}.` }
        : { en: `Smaller steps: ${n.en}.`, ru: `Меньше шаг: ${n.ru || n.en}.` });
    }
    /** @type {PlannedExercise} */
    const planned = {
      slotId: slot.slotId,
      exerciseId,
      programExerciseId: slot.exerciseId,
      sets: prescription,
      calibration: state.baseline?.status === "learning" || state.sessions === 0 || gapReset,
      repRange: range,
      loadStep: incrementFor(exercise, gym),
      restSec: slot.restSec,
      alternatives,
    };
    if (slot.superset) planned.superset = slot.superset;
    const note = joinText(parts);
    if (note) planned.note = note;
    return planned;
  });

  /** @type {PlannedSession} */
  const session = {
    dayKey: day.key,
    dayName: { en: day.name.en, ru: day.name.ru },
    exercises,
    deload: isDeload,
    estimatedMinutes: plannedMinutes(exercises, cat),
    warmup: { en: WARMUP.general.en, ru: WARMUP.general.ru },
  };
  if (loadChecks) session.loadChecks = loadChecks;
  if (day.finisher) session.finisher = { en: day.finisher.en, ru: day.finisher.ru };
  return session;
}

/* ------------------------------------------------------------------ summaries */

/** @param {LoggedSet[] | Record<string, LoggedSet> | null | undefined} sets @param {string} sessionId */
function setsOf(sets, sessionId) {
  const list = Array.isArray(sets) ? sets : Object.values(sets ?? {});
  return list
    .filter((s) => s.sessionId === sessionId)
    .sort((a, b) => (a.doneAt ?? "").localeCompare(b.doneAt ?? "") || (a.setIndex ?? 0) - (b.setIndex ?? 0));
}

/** The strength clock stops at the walk. Resume only if more sets follow it.
 * A manually entered reading must never erase time up to a logged set.
 * @param {Session} session @param {number} end @param {Pick<LoggedSet, "doneAt">[]} [sets] */
export function strengthSeconds(session, end, sets = []) {
  const start = toMs(session.startedAt);
  const walk = session.plan?.inclineWalk;
  if (session.plan?.walkOnly) return 0;
  let ms = end - start;
  if (walk) {
    const stop = walk.endedAt ? toMs(walk.endedAt) : end;
    let before = start;
    let resumed = false;
    for (const set of sets) {
      const at = toMs(set.doneAt);
      if (at <= stop) before = Math.max(before, at);
      else if (at <= end) resumed = true;
    }
    const from = walk.startedAt ? toMs(walk.startedAt)
      : Math.max(before, stop - (walk.durationSec ?? 0) * 1000);
    const until = resumed ? Math.min(end, stop) : end;
    ms -= Math.max(0, until - Math.max(start, from));
  }
  return Math.max(0, Math.floor(ms / 1000));
}

/**
 * Summary of one session: per performed exercise (first-appearance order) its working-set count, top set and best
 * reliable e1RM — on analytics.effectiveLoad, the load the progress charts and the PR lines use (push-ups ≈ 64 % of
 * the body weight, no e1RM where the share of body weight is unknown); tonnage (kg × reps over non-warm-up rep sets,
 * assistance excluded); hard sets (non-warm-up, RIR ≤ 4 or unknown); strength minutes without the walk.
 * @param {Session} session @param {LoggedSet[] | Record<string, LoggedSet>} sets @param {Catalog} [catalog]
 * @returns {{ perExercise: { exerciseId: string, sets: number, topSet: { kg: number, reps: number, rir: number | null } | null, e1rm: number }[], tonnage: number, hardSets: number, minutes: number }}
 */
export function summarize(session, sets, catalog = DEFAULT_CATALOG) {
  const all = setsOf(sets, session.id);
  const work = all.filter((s) => s.kind !== "warmup");
  /** @type {Map<string, LoggedSet[]>} */
  const groups = new Map();
  for (const s of work) {
    const g = groups.get(s.exerciseId);
    if (g) g.push(s);
    else groups.set(s.exerciseId, [s]);
  }
  const bw = session.bodyweightKg ?? null;
  let tonnage = 0;
  const perExercise = [...groups.entries()].map(([exerciseId, list]) => {
    const ex = lookup(catalog, exerciseId);
    const unit = unitOf(ex);
    const assisted = isAssisted(ex);
    let top = list[0];
    for (const s of list) {
      const better = unit !== "reps"
        ? s.reps > top.reps || (s.reps === top.reps && s.kg > top.kg)
        : assisted
          ? s.kg < top.kg || (s.kg === top.kg && s.reps > top.reps)
          : s.kg > top.kg || (s.kg === top.kg && s.reps > top.reps);
      if (better) top = s;
    }
    let best = 0;
    if (unit === "reps") {
      for (const s of list) {
        if (!(s.reps >= 1)) continue;
        if (!assisted && s.kg > 0) tonnage += s.kg * s.reps;
        const eff = effectiveLoad(s, ex, bw).kg;
        if (!(eff > 0)) continue;
        const e = e1rmOf(eff, s.reps, s.rir);
        if (e.reliable && e.kg > best) best = e.kg;
      }
    }
    return { exerciseId, sets: list.length, topSet: top ? { kg: top.kg, reps: top.reps, rir: top.rir } : null, e1rm: best };
  });
  const hardSets = work.filter((s) => s.rir == null || s.rir <= 4).length;
  const last = all.map((s) => s.doneAt).filter(Boolean).sort().pop();
  const endIso = session.status === "finished" && session.endedAt ? session.endedAt : (last ?? session.endedAt ?? session.startedAt);
  const minutes = Math.round(strengthSeconds(session, toMs(endIso), all) / 60);
  return { perExercise, tonnage: Math.round(tonnage * 10) / 10, hardSets, minutes };
}

/* ------------------------------------------------------------------ applying a session */

/** @param {Program} program @param {string} slotId @param {string} [dayKey] */
function findSlot(program, slotId, dayKey) {
  const preferred = program.days.find((d) => d.key === dayKey);
  return preferred?.slots.find((s) => s.slotId === slotId)
    ?? program.days.flatMap((d) => d.slots).find((s) => s.slotId === slotId);
}

/**
 * Feed a session's logged sets into the progression memory. Working/AMRAP/back-off sets are grouped by the
 * performed exercise (warm-ups ignored) and run through nextState with the slot's parameters; a substitute gets its
 * own state (seeded from the slot exercise's). Slots of the day with no sets (or only warm-ups) keep their state, with
 * a note. Re-applying the same session is a no-op for exercises already counted. In a deload week (default: the
 * program calendar at the session start) nothing progresses; a weight hold whose date has passed is still cleared, as
 * nextState clears it, and so is one on a slot left out (judged at the session start). The first session after a
 * ≥ 14-day break or a goal switch runs as a calibration: the best set re-anchors the load and misses do not count. An
 * exercise with fewer working sets logged than planned holds (master plan §16 rule 4): `plannedSets` maps a PERFORMED
 * exercise id to the working sets the screen planned for it; without an entry, the sets of the slots it was logged
 * under.
 * @param {{ program: Program, session: Session, sets: LoggedSet[] | Record<string, LoggedSet>, states?: Record<string, ExerciseState> | null, catalog?: Catalog, now?: Date | string | number, settings?: Settings | null, gym?: Gym | null, deload?: boolean, plannedSets?: Record<string, number>, prescription?: PlannedSession }} p
 * @returns {{ states: Record<string, ExerciseState>, changed: ExerciseState[], outcomes: SlotOutcome[] }}
 */
export function applySession({ program, session, sets, states, catalog, now, settings = null, gym = null, deload, plannedSets, prescription }) {
  program = session.plan?.program ?? program;
  gym = session.plan ? session.plan.gym : gym;
  const cat = catalog ?? DEFAULT_CATALOG;
  const updatedAt = toIso(now);
  const prevStates = states ?? {};
  const frozenStates = session.plan && checkedLoads(session.plan.states, session.plan.prescription.loadChecks);
  /** @type {Record<string, ExerciseState>} */
  const next = { ...prevStates };
  /** @type {ExerciseState[]} */
  const changed = [];
  /** @type {SlotOutcome[]} */
  const outcomes = [];
  const bodyweightKg = session.plan ? session.bodyweightKg ?? null : session.bodyweightKg ?? settings?.bodyweightKg ?? null;
  const start = toMs(session.startedAt);
  // what the started session was planned as decides; legacy plans and direct callers fall back to the calendar
  const isDeload = session.plan?.prescription?.deload ?? deload ?? deloadWeek(program, start).due;
  const work = setsOf(sets, session.id).filter((s) => s.kind !== "warmup");

  /** @type {Map<string, { sets: LoggedSet[], slotId: string | null }>} */
  const groups = new Map();
  for (const s of work) {
    const g = groups.get(s.exerciseId);
    if (g) g.sets.push(s);
    else groups.set(s.exerciseId, { sets: [s], slotId: s.slotId ?? null });
  }

  for (const [exerciseId, group] of groups) {
    const slot = group.slotId ? findSlot(program, group.slotId, session.dayKey) : undefined;
    const exercise = lookup(cat, exerciseId, slot);
    const programExercise = slot ? lookup(cat, slot.exerciseId, slot) : exercise;
    let params = slot
      ? slotParams(program, slot)
      : { ...program.progression.double, repRange: /** @type {[number, number]} */ ([exercise.repRange[0], exercise.repRange[1]]) };
    if (slot && unitOf(exercise) !== unitOf(programExercise)) params = { ...params, repRange: [exercise.repRange[0], exercise.repRange[1]] };
    let prev = prevStates[exerciseId];
    if (prev?.lastAt && toMs(prev.lastAt) >= start) {
      outcomes.push({
        exerciseId,
        slotId: group.slotId,
        outcome: prev.lastOutcome,
        note: prev.note ?? { en: "Already counted.", ru: "Уже учтено." },
      });
      continue;
    }
    const live = prev;
    prev = frozenStates ? frozenStates[exerciseId] : prev;
    // An explicit hold set/cleared during the workout remains the owner's latest instruction.
    if (prev && live && "holdUntil" in live) prev = { ...prev, holdUntil: live.holdUntil };
    const owner = sharedOwner(program, slot, exerciseId, prev, gym, cat);
    if (!prev) {
      prev = seedState({ slot, exercise, range: owner?.repRange ?? params.repRange, rir: owner?.rir ?? params.rir, states: prevStates, gym, bodyweightKg, goal: program.goal, now, catalog: cat });
    }
    const gapDays = prev.lastAt ? calendarDaysBetween(prev.lastAt, start) : 0;
    const gap = gapDays >= RULES.gap.keepBelowDays && gapAdjust(prev, gapDays, now, { exercise, gym, bodyweightKg }).outcome != null;
    const shortGap = gapDays >= RULES.gap.keepBelowDays && gapDays <= CADENCE_DAYS;
    // the state as stored (its own range), which a planned deload week and a slot that only borrows the exercise keep
    let stored = prev;
    let converted = false;
    let shared = false;
    if (!sameRange(prev.repRange, params.repRange) || prev.rir !== params.rir) {
      // another slot of the program owns this exercise at a different prescription: this session is judged against the
      // targets derived from the shared state, and the state itself is not rewritten (no reset every session)
      shared = owner != null;
      prev = convertState(prev, prev.repRange, params.repRange, { rir: params.rir, exercise, gym, bodyweightKg, now });
      converted = !shared;
    }
    // judge the session against what planSession prescribed after the break (the reduced load; after 29+ days the
    // bottom of the range) on this gym's pin grid, not against the numbers from before it
    if (gap) {
      prev = gapAdjust(prev, gapDays, now, { exercise, gym, bodyweightKg }).state;
      stored = gapAdjust(stored, gapDays, now, { exercise, gym, bodyweightKg }).state;
    }
    prev = onGrid(prev, exercise, gym);
    const times = group.sets.map((s) => s.doneAt).filter(Boolean).sort();
    const lastSet = times[times.length - 1];
    const at = lastSet && toMs(lastSet) >= start ? lastSet : toIso(start);
    if (isDeload && !gap && (prev.sessions ?? 0) > 0) {
      /** @type {Text2} */
      const note = { en: "Deload week: no progression change — same targets next week.", ru: "Разгрузочная неделя: прогрессия на паузе — те же цели на следующей неделе." };
      /** @type {ExerciseState} */
      // a slot that only borrows the exercise never rewrites its state, in a deload week either
      const kept = shared ? stored : prev;
      /** @type {ExerciseState} */
      const state = { ...kept, sessions: (kept.sessions ?? 0) + 1, lastAt: at, note, updatedAt };
      // a weight hold that has passed is cleared, as nextState clears it
      if (kept.holdUntil != null && !holdActive(kept, at)) state.holdUntil = null;
      // a session that was not evaluated ends the cadence memory
      if (state.afterGap != null) state.afterGap = null;
      next[exerciseId] = state;
      changed.push(state);
      outcomes.push({ exerciseId, slotId: group.slotId, outcome: "held", note });
      continue;
    }
    // rule 4: the working sets planned for this exercise — the screen's count, else what its slots prescribed
    const slotIds = [...new Set(group.sets.map((s) => s.slotId).filter(/** @returns {id is string} */ (id) => typeof id === "string" && id !== ""))];
    const prescribed = slotIds.reduce((n, id) => n + (findSlot(program, id, session.dayKey)?.sets ?? 0), 0);
    let planned = plannedSets?.[exerciseId] ?? prescribed;
    // With a frozen plan, added/backoff sets cannot conceal a skipped prescribed row.
    const expectedPlan = prescription ?? session.plan?.prescription;
    if (expectedPlan) {
      let frozen = expectedPlan.exercises.filter((p) => p.exerciseId === exerciseId);
      // A direct engine caller without an effective swap prescription gets the original slot as a conservative fallback.
      if (!frozen.length) frozen = expectedPlan.exercises.filter((p) => slotIds.includes(p.slotId));
      const expected = frozen.flatMap((p) => p.sets.flatMap((s, index) => s.kind === "warmup" ? [] : [{ slotId: p.slotId, index }]));
      const matched = expected.filter((r) => group.sets.some((s) => s.slotId === r.slotId && s.setIndex === r.index && (s.kind === "working" || s.kind === "amrap"))).length;
      if (!expected.length || matched < expected.length) planned = Math.max(planned, group.sets.length + 1);
    }
    // after a break or a goal switch the first session re-anchors the load, and misses do not count
    const r = nextState(prev, group.sets, params, exercise, now, { bodyweightKg, gym, calibration: gap || converted, at, plannedSets: planned > 0 ? planned : null });
    if (shared) {
      // a borrowed exercise: the session counts (date, best e1RM, a passed hold), the targets stay with their slot
      const note = sharedNote(stored.repRange);
      /** @type {ExerciseState} */
      const state = { ...stored, e1rm: Math.max(stored.e1rm || 0, r.state.e1rm || 0), sessions: (stored.sessions ?? 0) + 1, lastAt: at, updatedAt };
      if (stored.holdUntil != null && !holdActive(stored, at)) state.holdUntil = null;
      // a session that was not evaluated ends the cadence memory
      if (state.afterGap != null) state.afterGap = null;
      next[exerciseId] = state;
      changed.push(state);
      outcomes.push({ exerciseId, slotId: group.slotId, outcome: "held", note });
      continue;
    }
    if (shortGap && r.outcome === "progressed") r.state.afterGap = gapDays;
    else if (r.state.afterGap != null) r.state.afterGap = null;
    next[exerciseId] = r.state;
    changed.push(r.state);
    outcomes.push({ exerciseId, slotId: group.slotId, outcome: r.outcome, note: r.note });
  }

  const day = program.days.find((d) => d.key === session.dayKey);
  const visit = session.plan?.prescription ?? prescription;
  for (const slot of day?.slots ?? []) {
    // Exercises outside the visit budget were never prescribed. Leave their progression alone.
    if (visit?.targetMinutes != null && !visit.exercises.some((p) => p.slotId === slot.slotId)) continue;
    if (work.some((s) => s.slotId === slot.slotId)) continue;
    /** @type {Text2} */
    const note = { en: "Skipped last time: targets unchanged.", ru: "В прошлый раз пропущено: цели без изменений." };
    outcomes.push({ exerciseId: slot.exerciseId, slotId: slot.slotId, outcome: "held", note });
    const kept = prevStates[slot.exerciseId];
    if (!kept || changed.some((s) => s.exerciseId === slot.exerciseId)) continue;
    // keep the numbers and the last advice, and mark the skip once (re-applying changes nothing). A weight hold whose
    // date has passed by the session start is cleared, as nextState clears it for a log with no working sets (a slot
    // with warm-ups only lands here too); advice that still names it gives way to the line planSession shows for it
    const passed = kept.holdUntil != null && !holdActive(kept, start) ? kept.holdUntil : null;
    const marked = Boolean(kept.note?.en.startsWith(note.en));
    if (marked && passed == null) continue;
    const stale = passed != null && kept.note != null && (kept.note.en.includes(holdDay(passed, "en")) || kept.note.ru.includes(holdDay(passed, "ru")));
    const advice = stale ? holdOverLine(passed) : marked ? null : kept.note;
    /** @type {ExerciseState} */
    const state = { ...kept, note: marked && !stale ? kept.note : (joinText(advice ? [note, advice] : [note]) ?? note), updatedAt };
    if (passed != null) state.holdUntil = null;
    next[slot.exerciseId] = state;
    changed.push(state);
  }
  return { states: next, changed, outcomes };
}
