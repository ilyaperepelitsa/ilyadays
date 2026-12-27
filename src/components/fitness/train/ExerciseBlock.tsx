/**
 * An exercise card, or a superset pair whose working rows alternate (A3·1, A4·1, A3·2 …), on the session screen
 * (stream 04). In a superset each exercise is still its own `exercise-card` element (display: contents + CSS order),
 * so its rows stay inside it for tests and screen readers while the eye reads them interleaved.
 */
import Link from "next/link";
import type { CSSProperties } from "react";
import type { Gym, Lang } from "@/lib/fitness/types";
import { localPath } from "@/lib/i18n";
import { pick, t2 } from "@/lib/fitness/i18n";
import { setupNotice } from "@/lib/fitness/swap-info.mjs";
import { exerciseById } from "@/lib/fitness/catalog.mjs";
import {
  exerciseName, holdText, muscleTags, noteHasHold, stepsFor, techniqueOf, type BlockModel, type ExerciseModel, type Row,
} from "@/lib/fitness/tracker.mjs";
import { SetRow, type Draft, type MoreNow, type RowActions } from "./SetRow";

export type BlockActions = RowActions & {
  addSet: (slotId: string) => void;
  /** More sets decided while the exercise is still going */
  addMore: (option: MoreNow["options"][number]) => void;
  openSwap: (slotId: string, pointer: boolean) => void;
  toggleWarmups: (slotId: string, open: boolean) => void;
  toggleTechnique: (slotId: string) => void;
};

export type BlockView = {
  currentKey: string | null;
  drafts: Record<string, Draft>;
  openRows: Record<string, boolean>;
  warmOpen: Record<string, boolean>;
  techOpen: Record<string, boolean>;
  firstSlotId: string | null;
  readOnly: boolean;
  gym: Gym | null;
  /** A set was logged a moment ago: the current set's Done waits (double-tap shield, SessionTracker) */
  arming: boolean;
  /** No working set is logged yet: the first one explains the effort chips (once per session) */
  intro: boolean;
  /** Weight holds (ExerciseState.holdUntil) of today's exercises, by exercise id */
  holds: Record<string, string>;
  /** More sets for the exercise in progress, offered on the current row */
  more: MoreNow | null;
};

export function ExerciseBlock({ lang, block, view, actions }: { lang: Lang; block: BlockModel; view: BlockView; actions: BlockActions }) {
  if (!block.superset) return <ExerciseCard lang={lang} e={block.exercises[0]} idx={0} inSuperset={false} view={view} actions={actions} />;
  const slots = block.exercises.map((e) => e.planned.slotId).join(" + ");
  const rest = Math.max(...block.exercises.map((e) => e.planned.restSec));
  return (
    <section className="trk-superset" aria-label={pick(lang, `Superset ${slots}`, `Суперсет ${slots}`)}>
      <p className="trk-ss-label" style={{ order: -1 }}>
        <strong>{pick(lang, "Superset", "Суперсет")}</strong>{" "}
        {pick(lang, `· alternate ${slots}, about ${rest} s rest after each set`, `· чередуйте ${slots}, отдых около ${rest} с после каждого подхода`)}
      </p>
      {block.exercises.map((e, i) => (
        <ExerciseCard key={e.planned.slotId} lang={lang} e={e} idx={i} inSuperset view={view} actions={actions} />
      ))}
    </section>
  );
}

function rowLabel(lang: Lang, row: Row, slotId: string, inSuperset: boolean, warmIndex: number) {
  const base = row.history ? "·" : row.kind === "warmup" ? `${pick(lang, "W", "Р")}${warmIndex + 1}` : row.added ? "+" : String(row.round + 1);
  return inSuperset && !row.history ? `${slotId}·${base}` : base;
}

function ExerciseCard({ lang, e, idx, inSuperset, view, actions }: {
  lang: Lang;
  e: ExerciseModel;
  idx: number;
  inSuperset: boolean;
  view: BlockView;
  actions: BlockActions;
}) {
  const p = e.planned;
  const exercise = exerciseById(p.exerciseId);
  const steps = stepsFor(exercise, view.gym);
  const notice = setupNotice(p.exerciseId, view.gym, lang);
  const name = exerciseName(p.exerciseId, lang);
  const tags = muscleTags(p.exerciseId, lang);
  const swapped = p.exerciseId !== p.programExerciseId;
  const order = (n: number): CSSProperties | undefined => (inSuperset ? { order: n } : undefined);
  const warmOpen = view.warmOpen[p.slotId] ?? (p.slotId === view.firstSlotId || e.warmups.some((r) => r.key === view.currentKey));
  const techOpen = Boolean(view.techOpen[p.slotId]);
  const loggedWork = e.working.filter((r) => r.logged).length + e.history.filter((r) => r.kind !== "warmup").length;
  const visibleWork = loggedWork + e.working.filter((r) => r.state === "planned").length;
  const warmDone = e.warmups.filter((r) => r.logged).length;
  const isOpen = (row: Row) => view.openRows[row.key] ?? row.key === view.currentKey;
  const row = (r: Row, label: string, style?: CSSProperties) => (
    <SetRow
      key={r.key}
      lang={lang}
      row={r}
      exercise={r.history ? exerciseById(r.exerciseId) : exercise}
      label={label}
      steps={r.history ? stepsFor(exerciseById(r.exerciseId), view.gym) : steps}
      current={r.key === view.currentKey}
      arming={view.arming && r.key === view.currentKey}
      intro={view.intro}
      open={isOpen(r)}
      draft={view.drafts[r.key]}
      readOnly={view.readOnly}
      more={r.key === view.currentKey ? view.more : null}
      onMore={actions.addMore}
      actions={actions}
      style={style}
    />
  );
  const tech = techOpen ? techniqueOf(p.exerciseId) : null;
  const hold = view.holds[p.exerciseId] ?? null;

  return (
    <article
      className={`trk-card${inSuperset ? " in-superset" : ""}${e.skipped ? " is-skipped" : ""}`}
      data-testid="exercise-card"
      data-exercise-id={p.exerciseId}
      data-slot-id={p.slotId}
      data-slot-exercise-id={p.programExerciseId}
      data-hold-until={hold ?? undefined}
    >
      <header className="trk-card-head" style={order(idx)}>
        <div className="trk-card-title">
          <span className="trk-slot fit-num">{p.slotId}</span>
          <h3>
            <Link prefetch={false} href={localPath(lang, `/fitness/exercises/${p.exerciseId}`)}>{name}</Link>
          </h3>
          <span className="trk-count fit-num" role="img" aria-label={pick(lang, `${loggedWork} of ${visibleWork} working sets`, `${loggedWork} из ${visibleWork} рабочих подходов`)}>
            {loggedWork}/{visibleWork}
          </span>
        </div>
        <Link className="trk-history" data-testid="set-history" prefetch={false} href={localPath(lang, `/fitness/progress?exercise=${encodeURIComponent(p.exerciseId)}#workouts`)}>
          {pick(lang, "History", "История")}
          <span className="sr-only"> · {name}</span>
        </Link>
        {swapped ? (
          <p className="trk-swapped">{pick(lang, `Instead of ${exerciseName(p.programExerciseId, lang)}`, `Вместо: ${exerciseName(p.programExerciseId, lang)}`)}</p>
        ) : null}
        {notice && !e.skipped && <p className="fit-note warn" data-testid="setup-notice">{notice}</p>}
        {tags.primary.length ? (
          <p className="trk-tags">
            {tags.primary.map((t) => <span key={t} className="trk-tag">{t}</span>)}
            {tags.secondary.map((t) => <span key={t} className="trk-tag soft">{t}</span>)}
          </p>
        ) : null}
        {p.note ? <p className="trk-note">{t2(lang, p.note)}</p> : null}
        {p.calibration ? <details className="trk-baseline" data-testid="baseline-guide">
          <summary>{pick(lang, "About your starting load", "О стартовом весе")}</summary>
          <p>{pick(lang, "Calibrate each exercise separately, warm up light, and follow the note on this card. The suggested weight is an estimate, not a strength test: no maximum attempt is needed. Record actual reps and your reps-in-reserve estimate on the working sets.", "Подбирайте вес отдельно для каждого упражнения, начните с лёгкой разминки и следуйте заметке на этой карточке. Предложенный вес — ориентир, а не тест силы: максимальная попытка не нужна. Записывайте фактические повторения и запас в рабочих подходах.")}</p>
          <p>{pick(lang, "The baseline stays provisional until you complete the planned work with repeated sets at one load and report your effort. It can take more than one visit.", "База остаётся предварительной, пока вы не выполните план с повторными подходами на одном весе и не укажете запас. На это может уйти несколько посещений.")}</p>
          <Link prefetch={false} href={localPath(lang, "/fitness/science")}>{pick(lang, "Evidence and how progression works →", "Исследования и правила прогрессии →")}</Link>
        </details> : null}
        {hold && !noteHasHold(p.note, hold, lang) ? <p className="trk-note trk-hold">{holdText(hold, lang)}</p> : null}
        {e.skipped ? <p className="trk-note">{loggedWork
          ? pick(lang, "Remaining sets skipped. Your logged sets are saved.", "Остальные подходы пропущены. Записанные подходы сохранены.")
          : pick(lang, "Skipped today. Targets stay the same.", "Пропущено сегодня. Цели не меняются.")}</p> : null}
        <div className="trk-actions">
          <button type="button" className="trk-act" aria-expanded={techOpen} onClick={() => actions.toggleTechnique(p.slotId)}>
            {pick(lang, "Technique", "Техника")}
          </button>
          {!view.readOnly ? (
            <>
              <button type="button" className="trk-act" data-testid="swap-open" disabled={e.skipped} onClick={(event) => actions.openSwap(p.slotId, event.detail > 0)}>
                <span className="trk-act-icon" aria-hidden="true">⇄ </span>{pick(lang, "Swap", "Замена")}
              </button>
              <button type="button" className="trk-act" aria-pressed={e.skipped}
                disabled={!e.skipped && !e.working.some(r => !r.added && !r.logged)} onClick={() => actions.skip(p.slotId, !e.skipped)}>
                {e.skipped ? pick(lang, "Unskip", "Вернуть") : pick(lang, "Skip", "Пропуск")}
              </button>
              {!e.skipped ? (
                <button type="button" className="trk-act" onClick={() => actions.addSet(p.slotId)}>
                  + {pick(lang, "Set", "Подход")}
                </button>
              ) : null}
            </>
          ) : null}
        </div>
        {tech ? (
          <div className="trk-tech">
            {tech.image ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- static webp with a ?v= hash, like the rest of the site */}
                <img src={tech.image.src} alt={t2(lang, tech.image.alt)} width={1200} height={800} loading="lazy" decoding="async" />
                <p className="trk-tech-note fit-muted">{pick(lang, "Generated illustration — follow the cues.", "Сгенерированная иллюстрация — ориентируйтесь на подсказки.")}</p>
              </>
            ) : null}
            {tech.cues.en.length ? (
              <ol className="trk-cues">
                {(lang === "ru" && tech.cues.ru.length ? tech.cues.ru : tech.cues.en).map((c) => <li key={c}>{c}</li>)}
              </ol>
            ) : (
              <p className="fit-muted">{pick(lang, "No technique notes for this exercise yet.", "Для этого упражнения пока нет подсказок по технике.")}</p>
            )}
            <Link prefetch={false} className="trk-more" href={localPath(lang, `/fitness/exercises/${p.exerciseId}`)}>
              {pick(lang, "Setup, all cues and common mistakes →", "Настройка, все подсказки и частые ошибки →")}
            </Link>
          </div>
        ) : null}
      </header>
      {e.history.length ? (
        <div className="trk-group" style={order(20 + idx)}>
          <p className="trk-group-label">{pick(lang, `Before the swap: ${exerciseName(e.history[0].exerciseId, lang)}`, `До замены: ${exerciseName(e.history[0].exerciseId, lang)}`)}</p>
          {e.history.map((r) => row(r, rowLabel(lang, r, p.slotId, inSuperset, 0)))}
        </div>
      ) : null}
      {e.warmups.length ? (
        <div className="trk-group" style={order(40 + idx)}>
          <button type="button" className="trk-warm-toggle" aria-expanded={warmOpen} onClick={() => actions.toggleWarmups(p.slotId, !warmOpen)}>
            <span>
              {inSuperset ? `${p.slotId} · ` : ""}
              {pick(lang, "Warm-up sets", "Разминочные подходы")}{" "}
              <span className="fit-num">({warmDone ? `${warmDone}/${e.warmups.length}` : e.warmups.length})</span>
            </span>
            <span aria-hidden="true">{warmOpen ? "▾" : "▸"}</span>
          </button>
          {warmOpen ? e.warmups.map((r, i) => row(r, rowLabel(lang, r, p.slotId, inSuperset, i))) : null}
        </div>
      ) : null}
      {e.working.map((r) => row(r, rowLabel(lang, r, p.slotId, inSuperset, 0), order(100 + r.round * 10 + idx)))}
    </article>
  );
}
