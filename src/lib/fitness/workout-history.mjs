// @ts-check
import { dayKey } from "./analytics.mjs";
import { isRow } from "./store-core.mjs";

/** @typedef {import("./types").LoggedSet} LoggedSet */
/** @typedef {import("./types").ExerciseState} ExerciseState */

/**
 * Use one metric per exercise across dates. A missing effective load switches the whole row to reps
 * so two cells never compare kilograms with repetitions. Dates follow the session, even across midnight.
 * @param {{sets: LoggedSet[], timeOf:(s:LoggedSet)=>number, unitOf:(id:string)=>string, tonnageOf:(s:LoggedSet)=>number|null}} data
 */
export function historyRows(data) {
  /** @type {Map<string, LoggedSet[]>} */
  const byExercise = new Map();
  for (const set of data.sets) {
    if (set.kind === "warmup") continue;
    const rows = byExercise.get(set.exerciseId);
    if (rows) rows.push(set);
    else byExercise.set(set.exerciseId, [set]);
  }
  return Array.from(byExercise, ([id, sets]) => {
    const unit = data.unitOf(id);
    const weighted = unit === "reps" && sets.every((s) => (data.tonnageOf(s) ?? 0) > 0);
    /** @type {Map<string, number>} */
    const cells = new Map();
    for (const set of sets) {
      const day = dayKey(data.timeOf(set));
      const amount = set.reps * (weighted ? data.tonnageOf(set) ?? 0 : 1);
      cells.set(day, (cells.get(day) ?? 0) + amount);
    }
    return { id, unit: weighted ? "kg" : unit, cells, peak: Math.max(...cells.values()) };
  });
}

/** Slot of the sets written down after a workout ended. */
const LATE_SLOT = "late";
/** @param {Pick<LoggedSet, "slotId">} set */
export const isLate = (set) => set.slotId === LATE_SLOT;

/** Still running: a workout nobody ended counts as over after `hours`, whatever its saved status says.
 * @param {import("./types").Session} session @param {number} now @param {number} [hours] */
export const isRunning = (session, now, hours = 6) =>
  session.status === "active" && now - Date.parse(session.startedAt) < hours * 3_600_000;

/**
 * Write down an exercise that was done in a past workout but never logged. The sets count in the history and the
 * volume. They have no real times, so they share the time of the workout's last set, and next targets stay as they are.
 * @param {import("./types").FitnessStore} store @param {string} sessionId @param {string} exerciseId
 * @param {{ kg: number, reps: number }[]} rows @param {string} now @returns {boolean}
 */
export function logLater(store, sessionId, exerciseId, rows, now) {
  const { sessions, sets: all, settings } = store.getSnapshot();
  const session = sessions[sessionId];
  const good = rows.filter(r => r.reps > 0 && r.kg >= 0);
  if (!store.canWrite() || !session || !good.length || isRunning(session, Date.parse(now), settings?.autoCloseHours)) return false;
  const mine = Object.values(all).filter(s => s.sessionId === sessionId);
  const last = Math.max(Date.parse(session.startedAt), ...mine.map(s => Date.parse(s.doneAt)));
  const first = Math.max(-1, ...mine.filter(s => isLate(s) && s.exerciseId === exerciseId).map(s => s.setIndex)) + 1;
  good.forEach(({ kg, reps }, i) => store.upsert("sets", {
    id: crypto.randomUUID(), sessionId, slotId: LATE_SLOT, exerciseId, setIndex: Math.min(49, first + i), kind: "working",
    plannedKg: kg, plannedReps: reps, kg, reps, rir: null, doneAt: new Date(last + i + 1).toISOString(), updatedAt: now,
  }));
  // A workout discarded for having no sets counts again once it has some.
  if (session.status === "abandoned") store.upsert("sessions", { ...session, status: "finished", updatedAt: now });
  return true;
}

/** @param {ExerciseState | undefined} state @param {any} target */
function matches(state, target) {
  if (!state) return target === null;
  if (!target || !Array.isArray(target.range)) return false;
  return state.workingKg === target?.kg && state.targetReps === target.reps && state.rir === target.rir
    && state.repRange?.[0] === target.range[0] && state.repRange?.[1] === target.range[1];
}

/** A missing rollback field means the original baseline. Explicit null means no earlier target.
 * @param {any} change @param {ExerciseState | undefined} original
 * @returns {ExerciseState | null | undefined} undefined when the saved evidence disagrees
 */
function baseline(change, original) {
  if (!change || !matches(original, change.from)) return undefined;
  if (!Object.hasOwn(change, "rollback")) return original ?? null;
  const prior = change.rollback;
  if (prior === null) return null;
  return isRow("exercise_state", prior) && prior.exerciseId === change.exerciseId ? prior : undefined;
}

/**
 * Delete only this closed session and its own children. Undo a target only when both ends of
 * its recorded change and the last logged work still match. Never replay over later progress.
 * @param {import("./types").FitnessStore} store
 * @param {import("./types").Session} selected
 * @param {string} now
 */
export function deleteWorkout(store, selected, now) {
  if (!store.canWrite()) return false;
  const snapshot = store.getSnapshot();
  const session = snapshot.sessions[selected.id];
  if (!session || session.status === "active" || session.updatedAt !== selected.updatedAt) return false;
  const all = Object.values(snapshot.sets);
  const sets = all.filter(s => s.sessionId === session.id);
  const engine = Object.values(snapshot.adjustments).filter(a => a.source === "engine" && a.input?.kind === "session");
  const records = engine.filter(a => a.input.sessionId === session.id);
  const changes = records.find(a => a.applied)?.output.recommendations;
  const before = session.plan?.states;
  /** @type {Map<string, import("./types").Adjustment>} */
  const updates = new Map();
  if (before && Array.isArray(changes)) {
    for (const id of new Set(sets.filter(s => s.kind !== "warmup").map(s => s.exerciseId))) {
      const state = snapshot.exerciseState[id];
      const change = changes.find(c => c?.exerciseId === id);
      const prior = baseline(change, before[id]);
      if (prior === undefined) continue;
      const work = all.filter(s => s.kind !== "warmup" && s.exerciseId === id && !isLate(s));
      const last = Math.max(Date.parse(session.startedAt), ...work.filter(s => s.sessionId === session.id).map(s => Date.parse(s.doneAt)));
      if (prior?.lastAt && !work.some(s => s.sessionId !== session.id && Date.parse(s.doneAt) === Date.parse(prior.lastAt ?? ""))) continue;

      // A later workout may still point here. Carry the surviving baseline forward
      // without changing its prescription, recommendation or live targets.
      for (const next of engine) {
        const sid = next.input.sessionId;
        if (!next.applied || typeof sid !== "string" || sid === session.id) continue;
        const successor = snapshot.sessions[sid];
        if (!successor?.plan?.states || Date.parse(successor.startedAt) <= last) continue;
        const items = (updates.get(next.id) ?? next).output.recommendations;
        if (!Array.isArray(items)) continue;
        const item = items.find(c => c?.exerciseId === id);
        const link = baseline(item, successor.plan.states[id]);
        if (!link?.lastAt || Date.parse(link.lastAt) !== last || !matches(link, change.to)) continue;
        const recommendations = items.map(c => c === item ? { ...c, rollback: prior } : c);
        updates.set(next.id, { ...next, output: { ...next.output, recommendations }, updatedAt: now });
      }
      if (!state?.lastAt || !matches(state, change.to) || Date.parse(state.lastAt) !== last
        || work.some(s => s.sessionId !== session.id && Date.parse(s.doneAt) >= last)) continue;
      if (!prior) {
        if (!state.holdUntil) store.remove("exercise_state", id);
      } else {
        store.upsert("exercise_state", { ...prior, holdUntil: state.holdUntil ?? null, updatedAt: now });
      }
    }
  }
  for (const row of updates.values()) store.upsert("adjustments", row);
  for (const set of sets) store.remove("sets", set.id);
  for (const record of records) store.remove("adjustments", record.id);
  store.remove("sessions", session.id);
  return true;
}
