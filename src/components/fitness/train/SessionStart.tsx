import { useId } from "react";
import { useRouter } from "next/navigation";
import type { Lang, PlannedSession, Program, Readiness } from "@/lib/fitness/types";
import { visitExtras } from "@/lib/fitness/session.mjs";
import { finisherMinutes } from "@/lib/fitness/templates.mjs";
import { localPath } from "@/lib/i18n";
import { fmtDate, fmtTime, pick, t2 } from "@/lib/fitness/i18n";
import {
  activeSession, autoClosedNotice, bodyweightRow, exerciseName, type nextAfter, planSettings, safetyInfo, setsWord, startSession, visitPlan,
} from "@/lib/fitness/tracker.mjs";
import { useFitness } from "../Provider";
import { useStoreStatus } from "../ModeNote";
import { markSeen, useSeen } from "./hooks";
import { useTapShield } from "./tapShield";

const DURATIONS = [30, 60, 90, 120];

function setCounts(plan: PlannedSession) {
  return new Map(plan.exercises.map((p) => [
    p.slotId, p.sets.filter((s) => s.kind !== "warmup").length + visitExtras(p),
  ]));
}

export function VisitDuration({ lang, full, plan }: { lang: Lang; full: PlannedSession; plan: PlannedSession }) {
  const { setVisitMinutes, includeWalk, setIncludeWalk } = useFitness();
  const id = useId();
  const target = plan.targetMinutes ?? 60;
  const min = pick(lang, "min", "мин");
  const value = `${target} ${min}`;
  const current = setCounts(plan);
  const total = [...current.values()].reduce((sum, n) => sum + n, 0);
  const extras = plan.exercises.reduce((sum, p) => sum + visitExtras(p), 0);
  const changes = new Map<number, string[]>();
  const standard = target === 60 ? plan : visitPlan(full, 60);
  const free = target - plan.estimatedMinutes;
  const walk = plan.walkMinutes ?? 0;
  const finisher = finisherMinutes(plan.finisher);
  const strength = plan.estimatedMinutes - walk - finisher;
  const timeDelta = plan.estimatedMinutes - walk - standard.estimatedMinutes;
  const offerWalk = target > 60 && !plan.deload && plan.exercises.length > 0 && walk + free > 0;
  if (target !== 60) {
    const base = setCounts(standard);
    for (const p of full.exercises) {
      const count = current.get(p.slotId) ?? 0;
      const before = base.get(p.slotId) ?? 0;
      if (!before && !count) continue;
      const delta = count - before;
      const names = changes.get(delta) ?? [];
      names.push(exerciseName(p.exerciseId, lang));
      changes.set(delta, names);
    }
  }
  const groups = [...changes.entries()].sort(([a], [b]) => Math.abs(b) - Math.abs(a));
  const omitted = full.exercises.slice(plan.exercises.length).map((p) => exerciseName(p.exerciseId, lang));
  if (full.finisher && !plan.finisher) omitted.push(pick(lang, "Finisher", "Финишер"));

  return (
    <div className="trk-duration">
      <label htmlFor={id}>
        {pick(lang, "Target session time", "Время тренировки")}
        <strong className="fit-num" aria-hidden="true">{value}</strong>
      </label>
      <input id={id} type="range" data-testid="target-minutes" min={30} max={120} step={30}
        value={target} aria-valuetext={value} onChange={(e) => setVisitMinutes(e.target.valueAsNumber)} />
      <div className="trk-duration-stops">
        {DURATIONS.map((n) => (
          <button key={n} type="button" className="fit-num" aria-label={`${n} ${min}`}
            aria-pressed={n === target} onClick={() => setVisitMinutes(n)}>{n}</button>
        ))}
      </div>
      {offerWalk && (
        <label className="trk-walk-choice">
          <input type="checkbox" data-testid="include-walk" checked={includeWalk} onChange={e => setIncludeWalk(e.target.checked)} />
          {pick(lang, "Add an optional incline walk", "Добавить ходьбу под наклоном")}
          <strong>+{walk + free} {min}</strong>
        </label>
      )}
      <div className="trk-duration-status" role="status" aria-atomic="true" data-testid="visit-changes">
        <div className="fit-num">
          <b>{setsWord(total, lang)}</b>
          {extras > 0 && pick(lang, ` (${extras} optional)`, ` (${extras} по желанию)`)}
          {pick(lang, ` · ~${plan.estimatedMinutes} min planned`, ` · по плану ~${plan.estimatedMinutes} мин`)}
          {free > 0 && <span data-testid="visit-free">{pick(lang, ` · ~${free} min free`, ` · свободно ~${free} мин`)}</span>}
        </div>
        {offerWalk && <div className="trk-split" data-testid="visit-split">
          <div className="trk-split-track" aria-hidden="true">
            {[strength, finisher, walk].map((value, i) => <i key={i} style={{ width: `${100 * value / target}%` }} />)}
          </div>
          <div className="trk-split-key">
            <span>{pick(lang, "Warm-up + lifts", "Разминка и силовая")} <b>{strength} {min}</b></span>
            {finisher > 0 && <span>{pick(lang, "Finisher", "Финишер")} <b>{finisher} {min}</b></span>}
            {walk > 0 && <span className="walk">{pick(lang, "Walk", "Ходьба")} <b>{walk} {min}</b></span>}
          </div>
        </div>}
        {plan.estimatedMinutes > target && (
          <p>{pick(lang, "The first block needs more time with warm-up.", "На первый блок с разминкой нужно больше времени.")}</p>
        )}
        {target !== 60 && (
          <>
            <p>{pick(lang, "Compared with 60 min", "По сравнению с 60 мин")}
              {` · ${timeDelta > 0 ? "+" : ""}${timeDelta} ${min}`}
              {walk > 0 && pick(lang, ` + ${walk} min walking`, ` + ${walk} мин ходьбы`)}
            </p>
            {groups.map(([delta, names]) => (
              <div className="trk-duration-delta" key={delta} data-delta={delta}>
                <b>{delta === 0 ? pick(lang, "Same", "Без изменений")
                  : (delta > 0 ? "+" : "−") + setsWord(Math.abs(delta), lang)}</b>
                <span>{names.join(", ")}</span>
              </div>
            ))}
            {Boolean(standard.finisher) !== Boolean(plan.finisher) && (
              <p>{plan.finisher ? pick(lang, "Finisher included", "С финишером") : pick(lang, "Finisher left out", "Без финишера")}</p>
            )}
            {target > 60 && !extras && (
              <p>{pick(lang, "No extra sets fit the remaining time and training limits.", "С учётом времени и ограничений дополнительные подходы не предложены.")}</p>
            )}
            {extras > 0 && (
              <p>{pick(lang, "Skip optional sets if you can’t keep good form or the planned reps in reserve.",
                "Пропустите дополнительные подходы, если не получается сохранить технику или нужный запас повторений.")}</p>
            )}
          </>
        )}
      </div>
      {target === 60 && omitted.length > 0 && (
        <details className="trk-note">
          <summary>{pick(lang, "Left out this visit", "Пропустим сегодня")} ({omitted.length})</summary>
          {omitted.join(" · ")}
        </details>
      )}
    </div>
  );
}

/** Both entry points freeze the prescription shown to the user, including gym substitutions. */
export function StartButton({ lang, program, created, next, setup }: {
  lang: Lang;
  program: Program;
  created: boolean;
  next: ReturnType<typeof nextAfter>;
  setup?: { readiness: Readiness; bodyweightKg: number | null };
}) {
  const { snapshot, store, mode, canWrite, setVisitMinutes, setIncludeWalk } = useFitness();
  const status = useStoreStatus();
  const router = useRouter();
  const shield = useTapShield();
  const waitForPull = created && mode === "synced" && Boolean(status?.syncing);
  const { dayKey, gym, plan } = next;
  const disabled = !canWrite || !plan.exercises.length || waitForPull;

  const start = () => {
    const at = new Date();
    // Recheck the live store before writing, including a second tap before navigation finishes.
    if (disabled || !store.canWrite() || store.getSnapshot() !== snapshot || activeSession(snapshot, at)) return;
    shield.arm(true); // Done can land under the same thumb as Start on small phones.
    if (created) store.upsert("programs", program);
    const bodyweightKg = setup ? setup.bodyweightKg : planSettings(snapshot).bodyweightKg;
    // Quick start uses the last known weight without recording a new measurement.
    if (setup && bodyweightKg != null) {
      const weighIn = bodyweightRow({ snapshot, kg: bodyweightKg, now: at });
      if (weighIn) store.upsert("bodyweight", weighIn);
    }
    const session = startSession({
      program, dayKey, gymId: gym?.id ?? null, now: at, readiness: setup?.readiness, bodyweightKg,
      plan: { version: 1, program, gym, states: snapshot.exerciseState, prescription: plan },
    });
    store.upsert("sessions", session);
    setVisitMinutes(null);
    setIncludeWalk(true);
    const notice = autoClosedNotice(snapshot, at);
    if (notice) markSeen(notice.id);
    if (setup) window.scrollTo({ top: 0, behavior: "instant" });
    else router.push(localPath(lang, "/fitness/train"));
  };

  return (
    <button type="button" className="fit-button trk-wide" data-testid="start-session"
      onClickCapture={shield.onClickCapture} onClick={start} disabled={disabled}>
      {waitForPull ? pick(lang, "Loading your plan…", "Загружаем план…") : pick(lang, `Start ${t2(lang, plan.dayName)}`, `Начать: ${t2(lang, plan.dayName)}`)}
    </button>
  );
}

export function AutoClosedNotice({ lang, now }: { lang: Lang; now: number }) {
  const { snapshot } = useFitness();
  const notice = autoClosedNotice(snapshot, now);
  const seen = useSeen(notice?.id ?? null);
  if (!notice || seen) return null;
  return (
    <div className="fit-note warn trk-notice" role="status" data-testid="auto-closed" data-session-id={notice.id}>
      <span>
        {pick(
          lang,
          `Your session of ${fmtDate(notice.startedAt, lang)} (${fmtTime(notice.startedAt, lang)}) was closed automatically after 6 hours. The sets you logged count for next time.`,
          `Тренировка ${fmtDate(notice.startedAt, lang)} (${fmtTime(notice.startedAt, lang)}) закрылась автоматически через 6 часов. Записанные подходы учтены на следующий раз.`,
        )}
      </span>
      <button type="button" className="fit-button quiet" onClick={() => markSeen(notice.id)}>
        {pick(lang, "OK", "Понятно")}
      </button>
    </div>
  );
}

export function WorkoutSafety({ lang, warmup }: { lang: Lang; warmup: PlannedSession["warmup"] }) {
  const safety = safetyInfo();
  return (
    <details className="trk-safety">
      <summary>{pick(lang, "Warm-up and pain rules", "Разминка и правила при боли")}</summary>
      <p>{t2(lang, safety.warmup ?? warmup)}</p>
      <ul className="trk-pain">
        {safety.pain.map((p) => (
          <li key={p.level} className={`is-${p.level}`}>{t2(lang, p.action)}</li>
        ))}
        {safety.redFlags.map((f) => (
          <li key={f.en} className="is-red">{t2(lang, f)}</li>
        ))}
      </ul>
    </details>
  );
}
