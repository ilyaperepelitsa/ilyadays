"use client";
/**
 * The gym screen (stream 04 — plans/fitness/04-session-tracker-ui.md). States: loading (skeleton, no hydration
 * mismatch) → start panel → running session (one tap per set, steppers, rest timer, swaps) → summary. A session left
 * open resumes exactly (planned at its start, every action saved at once); one older than 6 h is closed and its
 * progression applied once. Visitors see the plan, and the owner's running session live, read-only.
 *
 * Double taps: logging a set, Start, Swap and End move the screen under the thumb, so the second tap of a double tap
 * would land on whatever arrived there (the next set's Done, End, a swap option, "End session"). tapShield.ts drops a
 * tap on the same spot for a moment after each of them, and the next set's Done waits meanwhile; set ids are per row
 * (setIdFor), so a row logged twice is still one set.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Gym, Lang, Program, Session } from "@/lib/fitness/types";
import { fmtTime, pick, t2 } from "@/lib/fitness/i18n";
import { EXERCISES, GROUPS, exerciseById, groupsOf } from "@/lib/fitness/catalog.mjs";
import { newGym, preferForSlot, setPreferred } from "@/lib/fitness/gyms-core.mjs";
import {
  activePlan, activeSession, addExercise, adjustSet, dayOf, elapsed, endSession, exerciseName, extendVisit, holdOf, inferSwaps, isRecommendation, logPlannedSet, planSettings,
  currentSetsChoice, moreSetsDecision, plannedCounts, programOf, reopenSession, sessionGym, sessionModel, setText, setsOfSession, setsWord, type Row,
} from "@/lib/fitness/tracker.mjs";
import { useFitness } from "../Provider";
import { ExerciseBlock, type BlockActions, type BlockView } from "./ExerciseBlock";
import { ExercisePicker } from "../ExercisePicker";
import { EndSheet } from "./EndSheet";
import { InclineWalk } from "./InclineWalk";
import { SessionBar } from "./RestTimer";
import { SessionSummary } from "./SessionSummary";
import { WorkoutSafety } from "./SessionStart";
import { StartPanel } from "./StartPanel";
import { Sheet } from "./Sheet";
import { SwapSheet, type SwapContext } from "./SwapSheet";
import type { Draft } from "./SetRow";
import { useTapShield } from "./tapShield";
import {
  buzz, leaveSummary, revealRow, scrollBehavior, setSummary, updateSessionUi, useClock, useCloseOuts, useProgram, useSessionUi,
  useSummary, useSummaryUntilLeave, useWakeLock,
} from "./hooks";

/** How long the summary stays up in this tab when "Done" is not tapped (a tab kept open until the next gym day). */
const SUMMARY_KEEP_MS = 3 * 3600_000;
export function SessionTracker({ lang }: { lang: Lang }) {
  const { snapshot, store, mode, canWrite } = useFitness();
  const minute = useClock(60_000);
  const saved = useSummary();
  const { program, created } = useProgram(minute);
  useCloseOuts();
  useSummaryUntilLeave();

  if (mode === "loading" || minute == null) {
    return (
      <div className="trk-loading" aria-busy="true">
        <div className="fit-card trk-skeleton" />
        <p className="fit-muted">{pick(lang, "Loading your plan…", "Загружаем план…")}</p>
      </div>
    );
  }
  const readOnly = !canWrite;
  const active = activeSession(snapshot, minute);
  const summary = saved && minute - saved.at < SUMMARY_KEEP_MS ? saved.summary : null;
  if (summary && snapshot.sessions[summary.sessionId] && !readOnly && (!active || active.id === summary.sessionId)) {
    // "Reopen" (master plan §16): back to the session with the exercise states from before End, so ending again
    // re-applies the progression from the corrected sets. Offered only while that is still safe.
    const reopen = () => {
      const r = reopenSession({ snapshot, undo: summary.reopen, now: new Date() });
      if (!r) return;
      store.upsert("sessions", r.session);
      for (const state of r.states) store.upsert("exercise_state", state);
      for (const id of r.remove) store.remove("exercise_state", id);
      // the recommendation of the first End no longer stands; ending again replaces it
      const told = Object.values(snapshot.adjustments).find((a) => isRecommendation(a) && a.input.sessionId === r.session.id);
      if (told) store.upsert("adjustments", { ...told, applied: false, updatedAt: new Date().toISOString() });
      setSummary(null);
      window.scrollTo({ top: 0, behavior: scrollBehavior() });
    };
    const canReopen = reopenSession({ snapshot, undo: summary.reopen, now: minute }) != null;
    return <SessionSummary lang={lang} summary={summary} onDone={leaveSummary} onReopen={canReopen ? reopen : undefined} />;
  }
  if (active) {
    return <ActiveSession key={active.id} lang={lang} session={active} program={programOf(snapshot, active, program)} readOnly={readOnly} />;
  }
  return <StartPanel lang={lang} program={program} created={created} readOnly={readOnly} now={minute} />;
}

const PICKER = EXERCISES.map(e => ({ id: e.id, name: e.name, aka: e.aka ?? [], equipment: e.equipment, groups: groupsOf(e.id) }));

const omit = <T,>(map: Record<string, T>, key: string) => {
  if (!(key in map)) return map;
  const next = { ...map };
  delete next[key];
  return next;
};

/** Drafts as stored on this device; anything malformed is dropped. */
function validDrafts(raw: unknown): Record<string, Draft> {
  if (typeof raw !== "object" || raw === null) return {};
  const ok = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  return Object.fromEntries(
    Object.entries(raw as Record<string, Partial<Draft> | null>).filter(([, d]) => d && ok(d.kg) && ok(d.reps) && (d.rir == null || ok(d.rir))),
  ) as Record<string, Draft>;
}

function ActiveSession({ lang, session, program, readOnly }: { lang: Lang; session: Session; program: Program; readOnly: boolean }) {
  const { snapshot, store } = useFitness();
  const title = useRef<HTMLHeadingElement>(null);
  const ui = useSessionUi(session.id);
  // unlogged edits live with the session's device state: a phone that drops the tab keeps them
  const drafts = useMemo(() => validDrafts(ui.drafts), [ui.drafts]);
  const setDrafts = (change: (d: Record<string, Draft>) => Record<string, Draft>) =>
    updateSessionUi(session.id, (u) => ({ ...u, drafts: change(validDrafts(u.drafts)) }));
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  const [techOpen, setTechOpen] = useState<Record<string, boolean>>({});
  const [swapSlot, setSwapSlot] = useState<{ id: string; pointer: boolean } | null>(null);
  const [picking, setPicking] = useState(false);
  const [ending, setEnding] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [dismissed, setDismissed] = useState<string | null>(null);
  const shield = useTapShield();
  useWakeLock(!readOnly);

  const plan = useMemo(() => activePlan({ snapshot, session, program, swaps: ui.swaps }), [snapshot, session, program, ui.swaps]);
  const sets = useMemo(() => setsOfSession(snapshot.sets, session.id), [snapshot.sets, session.id]);
  const model = useMemo(() => sessionModel({ plan, sets, ui }), [plan, sets, ui]);
  const gym = sessionGym(snapshot, session);
  const currentKey = model.current?.key ?? null;
  const day = dayOf(program, session.dayKey);
  // weight holds (master plan §16) of the exercises planned today, as of the session start
  const holds = useMemo(() => {
    const out: Record<string, string> = {};
    for (const p of plan.exercises) {
      const until = holdOf(snapshot.exerciseState[p.exerciseId], session.startedAt);
      if (until) out[p.exerciseId] = until;
    }
    return out;
  }, [plan, snapshot.exerciseState, session.startedAt]);
  const walk = session.plan?.inclineWalk;
  const walking = Boolean(walk?.startedAt && !walk.endedAt);
  // A reason is advice shown next to the buttons. More sets are always the lifter's choice.
  const offer = !readOnly && !walking && !ui.walkDraft ? moreSetsDecision(model, plan, dismissed) : null;
  // the same choice before the last set: "a few more" decided on set 3 of 6
  const more = useMemo(() => readOnly ? null : currentSetsChoice({ model, plan, snapshot, now: session.startedAt }),
    [readOnly, model, plan, snapshot, session.startedAt]);
  const showWalk = () => {
    const el = document.getElementById("incline-walk");
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "start", behavior: scrollBehavior() });
  };

  // While a session runs the site header scrolls away with the page and the footer keeps clear of the fixed bar
  // (train.css: [data-session-active]); both come back when the session screen goes.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.sessionActive = "";
    // Land on sync status and the workout. The phone's navigation remains a scroll away.
    const nav = document.querySelector(".fit-nav");
    if (nav && window.matchMedia("(max-width:640px)").matches) {
      const bottom = nav.getBoundingClientRect().bottom;
      if (bottom > 0) window.scrollBy({ top: bottom, behavior: "instant" });
    }
    return () => {
      delete root.dataset.sessionActive;
    };
  }, []);

  // Start/Resume removes the triggering control. Keep keyboard navigation in the workout.
  useEffect(() => {
    if (!readOnly && document.activeElement === document.body) title.current?.focus({ preventScroll: true });
  }, [readOnly]);

  // keep the next set in view after each logged set (and when a session resumes)
  useEffect(() => {
    if (!currentKey || readOnly) return;
    const el = document.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(currentKey)}"]`);
    if (!el) return;
    // next frame: the rest timer that appears with the same tap has grown the bottom bar by then
    const frame = requestAnimationFrame(() => revealRow(el));
    // ...and once more when the smooth scroll has settled: a second tap or a panel folding on the way leaves it short,
    // with Done behind the bar. A touch or a key means the reader is moving the page, so leave it alone.
    const settle = window.setTimeout(() => {
      release();
      const r = el.getBoundingClientRect();
      // off screen: the page was moved elsewhere on purpose (a scrollbar, a jump)
      if (el.isConnected && r.top < window.innerHeight && r.bottom > 0) revealRow(el);
    }, 700);
    const stop = () => {
      window.clearTimeout(settle);
      release();
    };
    const events = ["pointerdown", "wheel", "touchmove", "keydown"] as const;
    const release = () => events.forEach((e) => window.removeEventListener(e, stop));
    events.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  }, [currentKey, readOnly]);

  const exerciseOfSlot = (slotId: string) => model.blocks.flatMap((b) => b.exercises).find((e) => e.planned.slotId === slotId);
  const nowIso = () => new Date().toISOString();
  const addSets = (slots: string[], count: number, minutes?: number) => {
    if (readOnly || !store.canWrite()) return;
    updateSessionUi(session.id, (u) => {
      const extra = { ...u.extra };
      for (const id of slots) {
        const exercise = exerciseOfSlot(id);
        if (!exercise || exercise.skipped) continue;
        const initial = exercise.working.filter(row => row.added).length;
        extra[id] = Math.max(extra[id] ?? initial, exercise.addedLogged) + count;
      }
      return { ...u, extra };
    });
    if (model.lastSet && slots.includes(model.lastSet.slotId)) setDismissed(model.lastSet.id);
    shield.arm(true);
    setNotice(slots.map(id => `+${setsWord(count, lang)} · ${exerciseName(exerciseOfSlot(id)!.planned.exerciseId, lang)}`).join(", ")
      + (minutes ? pick(lang, ` · ~${minutes} min with rest`, ` · ~${minutes} мин с отдыхом`) : ""));
  };

  const actions: BlockActions = {
    done(row: Row) {
      if (readOnly) return;
      const draft = drafts[row.key] ?? row.suggest;
      const set = logPlannedSet({ session, planned: row.planned, exerciseId: row.exerciseId, slotId: row.slotId, index: row.index, now: new Date(), overrides: draft, prescription: { version: 1, targetRir: row.planned.rir ?? null, rirReported: draft.rirReported === true, suggestedKg: row.suggest.kg, suggestedReps: row.suggest.reps, reason: row.adaptation, basedOnSetId: row.basedOnSetId } });
      store.upsert("sets", set);
      shield.arm(true);
      buzz(15);
      setDrafts((d) => omit(d, row.key));
      setOpenRows((o) => omit(o, row.key));
      if (ui.next) updateSessionUi(session.id, (u) => ({ ...u, next: undefined }));
    },
    adjust(row, change) {
      if (readOnly) return;
      const ex = exerciseById(row.exerciseId) ?? null;
      if (row.logged) {
        store.upsert("sets", { ...adjustSet(row.logged, change, ex), updatedAt: nowIso() });
        return;
      }
      setDrafts((d) => ({ ...d, [row.key]: ({ ...adjustSet(d[row.key] ?? row.suggest, change, ex), rirReported: change.rir !== undefined ? change.rir != null : d[row.key]?.rirReported ?? false }) }));
    },
    undo(row) {
      if (readOnly || !row.logged) return;
      store.remove("sets", row.logged.id);
      setOpenRows((o) => omit(o, row.key));
    },
    toggle(row) {
      setOpenRows((o) => ({ ...o, [row.key]: !(o[row.key] ?? row.key === currentKey) }));
    },
    removeAdded(slotId) {
      const exercise = exerciseOfSlot(slotId);
      const floor = exercise?.addedLogged ?? 0;
      const initial = exercise?.working.filter((row) => row.added).length ?? 0;
      updateSessionUi(session.id, (u) => ({ ...u, extra: { ...u.extra, [slotId]: Math.max(floor, (u.extra?.[slotId] ?? initial) - 1) } }));
    },
    skip(slotId, skip) {
      const live = store.getSnapshot().sessions[session.id];
      const exercise = exerciseOfSlot(slotId);
      if (readOnly || !store.canWrite() || live?.status !== "active" || !exercise) return;
      if (skip && !exercise.working.some(r => !r.added && r.state === "planned")) return;
      shield.arm(true);
      const extraOne = exercise.planned.added && !sets.some(s => s.slotId === slotId);
      if (live.plan && extraOne) {
        // added a moment ago and not started: it goes away, there is nothing to skip
        const prescription = live.plan.prescription;
        store.upsert("sessions", { ...live, updatedAt: nowIso(), plan: { ...live.plan, prescription: { ...prescription, exercises: prescription.exercises.filter(p => p.slotId !== slotId) } } });
        setNotice(pick(lang, `Removed · ${exerciseName(exercise.planned.exerciseId, lang)}`, `Убрано · ${exerciseName(exercise.planned.exerciseId, lang)}`));
        return;
      }
      if (live.plan) {
        const prescription = live.plan.prescription;
        const skipped = { ...(prescription.skipped ?? Object.fromEntries(plan.exercises
          .filter(p => ui.skipped?.[p.slotId]).map(p => [p.slotId, p.exerciseId]))) };
        if (skip) skipped[slotId] = exercise.planned.exerciseId;
        else delete skipped[slotId];
        store.upsert("sessions", { ...live, updatedAt: nowIso(), plan: { ...live.plan, prescription: { ...prescription, skipped } } });
      } else {
        updateSessionUi(session.id, (u) => ({ ...u, skipped: { ...u.skipped, [slotId]: skip } }));
      }
      const name = exerciseName(exercise.planned.exerciseId, lang);
      setNotice(skip ? pick(lang, `Skipped · ${name}. Logged sets kept.`, `Пропущено · ${name}. Записанные подходы сохранены.`)
        : pick(lang, `Restored · ${name}`, `Возвращено · ${name}`));
    },
    addSet(slotId) {
      addSets([slotId], 1);
    },
    addMore({ slots, count, minutes: cost }) {
      addSets(slots, count, cost);
    },
    openSwap(slotId, pointer) {
      if (pointer) shield.arm(true);
      setSwapSlot({ id: slotId, pointer });
    },
    toggleWarmups(slotId, open) {
      updateSessionUi(session.id, (u) => ({ ...u, warm: { ...u.warm, [slotId]: open } }));
    },
    toggleTechnique(slotId) {
      setTechOpen((t) => ({ ...t, [slotId]: !t[slotId] }));
    },
  };

  /**
   * A swap stays for the next sessions at this gym (unless "Only today"): the gym page's own preference (preferForSlot: keyed by the slot's exercise, so
   * it survives a 2-/3-/4-day switch). A gym is created and made active when there is none.
   */
  const rememberSwap = (slotId: string, exerciseId: string) => {
    const at = nowIso();
    let target = gym;
    if (!target) {
      target = newGym(pick(lang, "My gym", "Мой зал"), at);
      if (snapshot.settings) store.upsert("settings", { ...snapshot.settings, activeGymId: target.id, updatedAt: at });
    }
    const slotExercise = day?.slots.find((s) => s.slotId === slotId)?.exerciseId;
    const change = (row: Gym) => slotExercise ? preferForSlot(row, { slotId, exerciseId: slotExercise }, exerciseId, at) : setPreferred(row, slotId, exerciseId, at);
    if (gym) store.updateGym(target.id, change);
    else store.upsert("gyms", change(target));
    if (session.gymId !== target.id) store.upsert("sessions", { ...session, gymId: target.id, updatedAt: at });
  };

  const pickSwap = (slotId: string, exerciseId: string, remember: boolean) => {
    setSwapSlot(null);
    if (readOnly) return;
    // only this slot's unlogged edits belong to the exercise being replaced; other rows keep theirs
    const swapped = exerciseOfSlot(slotId);
    const stale = new Set([...(swapped?.warmups ?? []), ...(swapped?.working ?? [])].map((r) => r.key));
    updateSessionUi(session.id, (u) => ({
      ...u, swaps: { ...u.swaps, [slotId]: exerciseId }, // sets added or removed by hand stay with the slot
    }));
    setDrafts((d) => (Object.keys(d).some((k) => stale.has(k)) ? Object.fromEntries(Object.entries(d).filter(([k]) => !stale.has(k))) : d));
    if (remember) rememberSwap(slotId, exerciseId);
  };

  const addOne = (exerciseId: string) => {
    setPicking(false);
    const live = store.getSnapshot().sessions[session.id];
    const next = !readOnly && store.canWrite() && live ? addExercise({ snapshot, session: live, exerciseId, now: new Date() }) : null;
    const slotId = next?.plan?.prescription.exercises.at(-1)?.slotId;
    if (!next || !slotId) return;
    shield.arm(true);
    store.upsert("sessions", next);
    updateSessionUi(session.id, (u) => ({ ...u, next: slotId }));
    setNotice(pick(lang, `Added · ${exerciseName(exerciseId, lang)}`, `Добавлено · ${exerciseName(exerciseId, lang)}`));
    // after the sheet has closed and given the focus back to its button
    window.setTimeout(() => document.querySelector(`[data-testid="exercise-card"][data-slot-id="${CSS.escape(slotId)}"]`)
      ?.scrollIntoView({ block: "start", behavior: scrollBehavior() }), 60);
  };
  const recent = useMemo(() => picking ? Array.from(new Set(Object.values(snapshot.sets).filter(s => s.kind !== "warmup" && s.reps > 0)
    .sort((a, b) => Date.parse(b.doneAt) - Date.parse(a.doneAt)).map(s => s.exerciseId))) : [], [picking, snapshot.sets]);
  const today = useMemo(() => new Set(plan.exercises.map(p => p.exerciseId)), [plan]);

  const finish = () => {
    setEnding(null);
    if (readOnly) return;
    if (walking || ui.walkDraft) {
      requestAnimationFrame(showWalk);
      return;
    }
    // the working sets this screen planned per exercise: fewer logged than planned holds (master plan §16, rule 4)
    const result = endSession({ snapshot, session, sets: snapshot.sets, program, now: new Date(), plannedSets: plannedCounts(model), progress: model.progress });
    setDrafts(() => ({}));
    setSummary(result.summary);
    store.upsert("sessions", result.session);
    for (const state of result.changed) store.upsert("exercise_state", state);
    if (result.recommendation) store.upsert("adjustments", result.recommendation);
    window.scrollTo({ top: 0, behavior: scrollBehavior() });
  };

  const extensions = useMemo(() => {
    if (readOnly || !ending) return [];
    const options = ([15, 30] as const).map(minutes => extendVisit({ snapshot, session, ui, minutes })).filter(e => e != null);
    // the limits can leave +30 with exactly the sets of +15: one honest choice instead of two names for it
    const [a, b] = options.map(o => JSON.stringify(o.changes));
    return a === b ? options.slice(0, 1) : options;
  }, [readOnly, ending, snapshot, session, ui]);

  const extend = (option: (typeof extensions)[number], label: string) => {
    const at = new Date();
    if (!option.changes.length || readOnly || !store.canWrite() || store.getSnapshot() !== snapshot || activeSession(snapshot, at)?.id !== session.id) return;
    shield.arm(true);
    store.upsert("sessions", { ...option.session, updatedAt: at.toISOString() });
    updateSessionUi(session.id, (u) => ({ ...u, extra: option.extra }));
    setNotice(label);
    setEnding(null);
  };

  const swapCtx: SwapContext = useMemo(
    () => ({
      plan,
      program,
      states: session.plan?.states ?? snapshot.exerciseState,
      gym,
      settings: planSettings(snapshot, session.bodyweightKg),
      now: session.startedAt,
      swaps: { ...inferSwaps(sets), ...(ui.swaps ?? {}) },
    }),
    [plan, program, snapshot, gym, session.bodyweightKg, session.startedAt, session.plan, sets, ui.swaps],
  );
  const swapExercise = swapSlot ? exerciseOfSlot(swapSlot.id) : null;

  const view: BlockView = {
    currentKey,
    drafts,
    openRows,
    warmOpen: ui.warm ?? {},
    techOpen,
    firstSlotId: plan.exercises[0]?.slotId ?? null,
    readOnly,
    gym,
    arming: shield.holding,
    intro: model.completion.done === 0,
    holds,
    more,
  };
  const minutes = ending == null ? 0 : Math.round(elapsed(session, ending, sets) / 60);

  return (
    <section className="trk-session" data-testid="session" data-session-id={session.id} data-status={session.status} onClickCapture={shield.onClickCapture}>
      <header className="trk-session-head">
        <p className="trk-kicker">
          {readOnly ? pick(lang, "Ilya is training now", "Илья сейчас тренируется") : pick(lang, "Session in progress", "Идёт тренировка")}
        </p>
        <h2 ref={title} tabIndex={-1}>{t2(lang, plan.dayName) || session.dayKey}</h2>
        <p className="fit-muted fit-num">
          {pick(lang, `Started ${fmtTime(session.startedAt, lang)}`, `Начало ${fmtTime(session.startedAt, lang)}`)}
          {plan.targetMinutes != null && <span data-testid="visit-target">
            {pick(lang, ` · Strength ${plan.targetMinutes} min`, ` · Силовая ${plan.targetMinutes} мин`)}
          </span>}
          {" · "}
          {gym?.name || pick(lang, "any gym", "любой зал")}
        </p>
        {!plan.exercises.length ? (
          <p className="fit-note warn">{pick(lang, "This day has no exercises in the program.", "В программе для этого дня нет упражнений.")}</p>
        ) : null}
      </header>

      <div role="status" className="trk-extension-notice">{notice}</div>
      {!readOnly && <WorkoutSafety lang={lang} warmup={plan.warmup} />}

      {model.blocks.map((b) => (
        <ExerciseBlock key={b.key} lang={lang} block={b} view={view} actions={actions} />
      ))}

      {model.orphans.length ? (
        <div className="fit-card trk-orphans">
          <h3>{pick(lang, "Other sets in this session", "Другие подходы этой тренировки")}</h3>
          <ul>
            {model.orphans.map((s) => (
              <li key={s.id} className="fit-num">
                {exerciseName(s.exerciseId, lang)} · {setText(s, exerciseById(s.exerciseId), lang)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!readOnly && session.plan && <button type="button" className="fit-button quiet trk-add-exercise" data-testid="add-exercise" onClick={() => setPicking(true)}>
        + {pick(lang, "Add exercise", "Добавить упражнение")}
      </button>}

      {session.plan && <InclineWalk lang={lang} session={session} readOnly={readOnly} draft={ui.walkDraft}
        onDraft={walkDraft => updateSessionUi(session.id, u => ({ ...u, walkDraft }))}
        onSave={inclineWalk => {
          const live = store.getSnapshot().sessions[session.id];
          if (!store.canWrite() || readOnly || !live?.plan || live.status !== "active" || live.updatedAt !== session.updatedAt) return false;
          store.upsert("sessions", { ...live, plan: { ...live.plan, inclineWalk }, updatedAt: nowIso() });
          return true;
        }} />}

      <SessionBar
        sets={sets}
        lang={lang}
        session={session}
        model={model}
        rest={ui.rest}
        restTimer={snapshot.settings?.restTimer !== false}
        readOnly={readOnly}
        walkPending={walking || Boolean(ui.walkDraft)}
        onWalk={showWalk}
        onAdjust={(setId, delta) =>
          updateSessionUi(session.id, (u) => ({ ...u, rest: { setId, adjust: (u.rest?.setId === setId ? u.rest.adjust : 0) + delta, dismissed: false } }))
        }
        onDismiss={(setId) =>
          updateSessionUi(session.id, (u) => ({ ...u, rest: { setId, adjust: u.rest?.setId === setId ? u.rest.adjust : 0, dismissed: true } }))
        }
        onEnd={() => {
          shield.arm(); // "End session" slides up under the thumb
          setEnding(Date.now());
        }}
      >
        {offer && <div className="trk-more" data-testid="more-sets" role="group" aria-labelledby="more-title">
          <div id="more-title" aria-live="polite">
            <b>{exerciseName(offer.exerciseId, lang)}</b>{" · "}
            {offer.reason ? <span data-testid="more-limit">{t2(lang, offer.reason)}. </span> : null}
            {pick(lang, "Want more?", "Ещё подходы?")}
          </div>
          <div className="trk-more-buttons">
            <button type="button" className="trk-chip" onClick={() => { shield.arm(); setDismissed(offer.id); }}>
              {pick(lang, "Done", "Хватит")}
            </button>
            {[1, 2].map(n => <button type="button" className="trk-chip" key={n} data-testid={`more-${n}`}
              onClick={() => addSets([offer.slotId], n)}>+{setsWord(n, lang)}</button>)}
            {offer.round && <button type="button" className="trk-chip" data-testid="more-round"
              onClick={() => addSets(offer.round!, 1)}>{pick(lang, "+1 round", "+1 круг")}</button>}
          </div>
        </div>}
      </SessionBar>

      {!readOnly ? (
        <>
          <SwapSheet
            lang={lang}
            arming={!!swapSlot?.pointer && shield.holding}
            planned={swapExercise?.planned ?? null}
            ctx={swapCtx}
            onPick={pickSwap}
            onSkip={swapExercise?.working.some(r => !r.added && r.state === "planned") ? (slotId) => {
              setSwapSlot(null);
              actions.skip(slotId, true);
            } : undefined}
            onClose={() => setSwapSlot(null)}
          />
          <Sheet open={picking} onClose={() => setPicking(false)} labelledBy="trk-add-title" className="trk-swap">
            <h2 id="trk-add-title" className="trk-sheet-title" tabIndex={-1}>{pick(lang, "Add an exercise", "Добавить упражнение")}</h2>
            <p className="fit-muted trk-sheet-lede">{pick(lang, "Only for this workout. Your plan stays the same.", "Только для этой тренировки. План не изменится.")}</p>
            <ExercisePicker lang={lang} items={PICKER} groups={GROUPS} recent={recent} exclude={today} onPick={addOne} />
            <div className="trk-sheet-actions">
              <button type="button" className="fit-button quiet" onClick={() => setPicking(false)}>{pick(lang, "Cancel", "Отмена")}</button>
            </div>
          </Sheet>
          <EndSheet
            lang={lang}
            open={ending != null}
            done={model.progress.done}
            total={model.progress.total}
            skipped={model.blocks.flatMap(b => b.exercises).filter(e => e.skipped).map(e => exerciseName(e.planned.exerciseId, lang))}
            minutes={minutes}
            hasWalk={Boolean(walk?.endedAt)}
            walkPending={walking || Boolean(ui.walkDraft)}
            extensions={extensions}
            onExtend={extend}
            onConfirm={finish}
            onClose={() => setEnding(null)}
          />
        </>
      ) : null}
    </section>
  );
}
