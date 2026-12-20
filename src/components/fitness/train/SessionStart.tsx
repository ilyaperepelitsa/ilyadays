import { useRouter } from "next/navigation";
import type { Lang, PlannedSession, Program, Readiness } from "@/lib/fitness/types";
import { localPath } from "@/lib/i18n";
import { fmtDate, fmtTime, pick, t2 } from "@/lib/fitness/i18n";
import {
  activeSession, autoClosedNotice, bodyweightRow, type nextAfter, planSettings, safetyInfo, startSession,
} from "@/lib/fitness/tracker.mjs";
import { useFitness } from "../Provider";
import { useStoreStatus } from "../ModeNote";
import { markSeen, useSeen } from "./hooks";
import { useTapShield } from "./tapShield";

/** Both entry points freeze the prescription shown to the user, including gym substitutions. */
export function StartButton({ lang, program, created, next, setup }: {
  lang: Lang;
  program: Program;
  created: boolean;
  next: ReturnType<typeof nextAfter>;
  setup?: { readiness: Readiness; bodyweightKg: number | null };
}) {
  const { snapshot, store, mode, canWrite } = useFitness();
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
