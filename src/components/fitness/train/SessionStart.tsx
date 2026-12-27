import { useId } from "react";
import { useRouter } from "next/navigation";
import type { Lang, PlannedSession, Program, Readiness } from "@/lib/fitness/types";
import { visitExtras } from "@/lib/fitness/session.mjs";
import { localPath } from "@/lib/i18n";
import { fmtDate, fmtTime, pick, t2 } from "@/lib/fitness/i18n";
import {
  activeSession, autoClosedNotice, bodyweightRow, exerciseName, type nextAfter, planSettings, safetyInfo, setsWord, startSession, type visitChoices,
} from "@/lib/fitness/tracker.mjs";
import { useFitness } from "../Provider";
import { RestPreference } from "../RestPreference";
import { useStoreStatus } from "../ModeNote";
import { markSeen, useSeen } from "./hooks";
import { useTapShield } from "./tapShield";
import { VisitLimits } from "./VisitLimits";

function setCounts(plan: PlannedSession) {
  return new Map(plan.exercises.map((p) => [
    p.slotId, p.sets.filter((s) => s.kind !== "warmup").length + visitExtras(p),
  ]));
}

export function VisitDuration({ lang, full, visit }: { lang: Lang; full: PlannedSession; visit: ReturnType<typeof visitChoices> }) {
  const { setVisitMinutes } = useFitness();
  const { plan, timing, minutes: target } = visit.selected;
  const id = useId();
  const min = pick(lang, "min", "мин");
  const value = `${target} ${min}`;
  const describe = (budget: number, estimate: number) => pick(lang,
    `${budget} min target, about ${estimate} min planned`, `Цель ${budget} мин, по плану около ${estimate} мин`);
  const current = setCounts(plan);
  const total = [...current.values()].reduce((sum, n) => sum + n, 0);
  const extras = plan.exercises.reduce((sum, p) => sum + visitExtras(p), 0);
  const changes = new Map<number, string[]>();
  const standard = visit.choices[1].plan;
  const free = target - timing.minutes;
  const timeDelta = plan.estimatedMinutes - standard.estimatedMinutes;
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

  return (
    <div className="trk-duration">
      <label htmlFor={id}>
        {pick(lang, "Strength time", "Время силовой")}
        <strong className="fit-num" aria-hidden="true">{value}</strong>
      </label>
      <p id={`${id}-scope`} className="trk-duration-scope">
        {pick(lang, "Targets above, estimates below. Warm-up included. Incline walking is separate.", "Сверху цель, снизу оценка. Разминка включена. Ходьба под наклоном отдельно.")}
      </p>
      <input id={id} aria-describedby={`${id}-scope`} type="range" data-testid="target-minutes" min={30} max={120} step={30}
        value={target} aria-valuetext={describe(target, timing.minutes)} onChange={(e) => setVisitMinutes(e.target.valueAsNumber)} />
      <div className="trk-duration-stops">
        {visit.choices.map(({ minutes: n, timing }) => (
          <button key={n} type="button" className="fit-num" aria-describedby={`${id}-scope`}
            aria-pressed={n === target} onClick={() => setVisitMinutes(n)}>
            <span>{n}</span>
            <small>~{timing.minutes} {min}</small>
          </button>
        ))}
      </div>
      <RestPreference lang={lang} rests={full.exercises.map(p => p.restSec)} />
      <div className="trk-duration-status" role="status" aria-atomic="true" data-testid="visit-changes">
        <div className="fit-num">
          <b>{setsWord(total, lang)}</b>
          {extras > 0 && pick(lang, ` (${extras} optional)`, ` (${extras} по желанию)`)}
          {pick(lang, ` · ~${plan.estimatedMinutes} min planned`, ` · по плану ~${plan.estimatedMinutes} мин`)}
        </div>
        <p data-testid="visit-range" className="trk-forecast">
          <strong>{timing.low === timing.high
            ? pick(lang, `Allow roughly ~${timing.low} min`, `Ориентир — ~${timing.low} мин`)
            : pick(lang, `Allow roughly ${timing.low}–${timing.high} min`, `Ориентир — ${timing.low}–${timing.high} мин`)}</strong>
          {free > 0 && <span data-testid="visit-free">{pick(lang, ` · ~${free} min short`, ` · до цели ~${free} мин`)}</span>}
          <span>{timing.visits === 0 ? pick(lang, "Based on planned rest and station changes. Too few comparable sets yet.",
            "По плановому отдыху и смене тренажёров. Пока мало сопоставимых подходов.")
            : pick(lang, `Recent visits used — ${timing.visits}. Set intervals include rest. Equipment waits vary.`,
              `Учтено тренировок — ${timing.visits}. Интервалы включают отдых. Ожидание тренажёров меняется.`)}</span>
        </p>
        {free > 2 && (plan.deload
          ? <p data-testid="visit-limit">{pick(lang, "Deload day. Keep the lighter workload.", "Разгрузочный день. Сохраняем сниженный объём.")}</p>
          : <details className="trk-note" data-testid="visit-limit">
            <summary>{pick(lang, `Finishes about ${free} min early. Why?`, `Закончится примерно на ${free} мин раньше. Почему?`)}</summary>
            <p>{pick(lang, "Nothing more fits: these exercises are at a training limit. Shorter rests get there sooner. Filling more time takes longer rests or another exercise.",
              "Больше не помещается: эти упражнения дошли до тренировочного предела. С коротким отдыхом это происходит раньше. Чтобы занять больше времени, нужен более долгий отдых или ещё одно упражнение.")}</p>
            <VisitLimits lang={lang} limits={visit.selected.limits} />
          </details>)}
        {free < 0 && (
          <p>{pick(lang, "A little longer to keep full blocks, warm-up and rest.", "Чуть дольше, чтобы сохранить целые блоки, разминку и отдых.")}</p>
        )}
        {target !== 60 && (
          <>
            <p>{pick(lang, "Compared with 60 min", "По сравнению с 60 мин")}
              {` · ${timeDelta > 0 ? "+" : ""}${timeDelta} ${min}`}
            </p>
            {groups.map(([delta, names]) => (
              <div className="trk-duration-delta" key={delta} data-delta={delta}>
                <b>{delta === 0 ? pick(lang, "Same", "Без изменений")
                  : (delta > 0 ? "+" : "−") + setsWord(Math.abs(delta), lang)}</b>
                <span>{names.join(", ")}</span>
              </div>
            ))}
            {target > 60 && !extras && (
              <p>{pick(lang, "No extra sets fit the remaining time and training limits.", "С учётом времени и ограничений дополнительные подходы не предложены.")}</p>
            )}
          </>
        )}
        {extras > 0 && (
          <p>{pick(lang, "Skip extra sets if form slips or you can’t keep the planned reps in reserve.",
            "Если не удаётся сохранить технику или запас повторений, пропустите дополнительные подходы.")}</p>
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
  const { snapshot, store, mode, canWrite, setVisitMinutes } = useFitness();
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
