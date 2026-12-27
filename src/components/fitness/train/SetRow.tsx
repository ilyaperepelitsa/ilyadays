/**
 * One set on the session screen (stream 04). The current set is a card laid out in the order it is used: the planned
 * set, the steppers (reps, kg), the effort chips, then a full-width 56 px Done that logs exactly what the card shows
 * (effort is optional: one tap on Done is enough). Other rows stay one compact line: a set still to do ends in an
 * empty circle (tap it to log the set out of order), a logged one in a tick, a set that missed its reps in "4/6".
 * Tapping a row opens its steppers; a logged row edits in place or is undone.
 * Test hooks: set-row, set-done, set-row-done, reps-/kg-minus/plus, rir-choice, set-effort-guide.
 * Right after a set is logged the next set's Done waits ("arming", under a second) so a double tap cannot log it.
 */
import type { CSSProperties } from "react";
import type { Exercise, Lang } from "@/lib/fitness/types";
import { fmtKg, pick, t2 } from "@/lib/fitness/i18n";
import { RIR_CHOICES, amountText, exerciseName, kgStepLabel, repsLabel, rirLabel, setEffortCoaching, setHint, setsWord, setText, type currentSetsChoice, type Row } from "@/lib/fitness/tracker.mjs";
import { Stepper } from "./Stepper";

export type Draft = { kg: number; reps: number; rir: number | null; rirReported?: boolean };
/** "A few more sets" while the exercise is still going (current row only) */
export type MoreNow = NonNullable<ReturnType<typeof currentSetsChoice>>;
export type SetChange = { repsDelta?: number; kgDelta?: number; rir?: number | null };
export type RowActions = {
  skip: (slotId: string, skip: boolean) => void;
  done: (row: Row) => void;
  adjust: (row: Row, change: SetChange) => void;
  undo: (row: Row) => void;
  toggle: (row: Row) => void;
  removeAdded: (slotId: string) => void;
};

const rirText = (lang: Lang, rir: number | null) =>
  rir == null ? "" : pick(lang, `RIR ${rirLabel(rir)}`, `в запасе ${rirLabel(rir)}`);

export function SetRow({ lang, row, exercise, label, steps, current, arming = false, intro = false, open, draft, readOnly, more = null, onMore, actions, style }: {
  lang: Lang;
  row: Row;
  exercise: Exercise | undefined;
  label: string;
  steps: { reps: number; kg: number };
  current: boolean;
  /** the previous set was logged a moment ago: Done waits (double-tap shield) */
  arming?: boolean;
  /** no working set is logged in this session yet: the effort chips come with their one-time explanation */
  intro?: boolean;
  open: boolean;
  draft: Draft | undefined;
  readOnly: boolean;
  more?: MoreNow | null;
  onMore: (option: MoreNow["options"][number]) => void;
  actions: RowActions;
  style?: CSSProperties;
}) {
  const logged = row.logged;
  const values: Draft = logged ? { kg: logged.kg, reps: logged.reps, rir: logged.rir } : draft ?? row.suggest;
  const name = exerciseName(row.exerciseId, lang);
  const text = setText(values, exercise, lang);
  const planText = setText({ kg: row.planned.weightKg, reps: row.planned.reps }, exercise, lang);
  const offPlan = values.kg !== row.planned.weightKg || values.reps !== row.planned.reps;
  const hint = setHint(exercise, lang);
  const warm = row.kind === "warmup";
  const coaching = setEffortCoaching(row.planned, exercise, logged ?? draft ?? null);
  const parts: string[] = [];
  if (row.history) parts.push(pick(lang, "before the swap", "до замены"));
  if (row.state === "skipped") parts.push(pick(lang, "skipped", "пропущено"));
  else if (warm) parts.push(pick(lang, "warm-up", "разминка"));
  else if (values.rir != null) parts.push(rirText(lang, values.rir));
  if (row.state === "failed") {
    const target = amountText(row.planned.reps, exercise, lang);
    parts.push(pick(lang, `target ${target}`, `цель ${target}`));
  }
  else if (offPlan && row.state !== "skipped") parts.push(pick(lang, `plan ${planText}`, `план ${planText}`));
  if (hint && !row.history) parts.push(hint);
  const editable = !readOnly && !row.history && row.state !== "skipped";
  const className = [
    "trk-row",
    `is-${row.state}`,
    warm ? "is-warmup" : "",
    current ? "is-current" : "",
    open && editable ? "is-open" : "",
  ].filter(Boolean).join(" ");

  const body = (
    <>
      <span className="trk-badge fit-num" aria-hidden="true">{label}</span>
      <span className="trk-row-text">
        {current && <span className="trk-row-exercise">{name}</span>}
        <span className="trk-row-load fit-num">{text}</span>
        {parts.length ? <span className="trk-row-sub">{parts.join(" · ")}</span> : null}
      </span>
    </>
  );

  return (
    <div
      className={className}
      style={style}
      data-testid="set-row"
      data-kind={row.kind}
      data-index={row.index}
      data-row-key={row.key}
      data-state={row.state}
      data-kg={values.kg}
      data-reps={values.reps}
      data-target-rir={row.planned.rir ?? ""}
    >
      <div className="trk-row-line">
        {editable ? (
          <button
            type="button"
            className="trk-row-body"
            onClick={() => actions.toggle(row)}
            aria-expanded={open}
          >
            <span className="sr-only">{pick(lang, "Adjust", "Изменить")} · {name} · {label}</span>
            {body}
          </button>
        ) : (
          <div className="trk-row-body">{body}</div>
        )}
        {logged ? (
          row.state === "failed" ? (
            <span className="trk-check is-miss fit-num" role="img" aria-label={pick(lang, `logged: ${logged.reps} of ${row.planned.reps}`, `записано: ${logged.reps} из ${row.planned.reps}`)}>
              {fmtKg(logged.reps, lang)}/{fmtKg(row.planned.reps, lang)}
            </span>
          ) : (
            <span className="trk-check" role="img" aria-label={pick(lang, "logged", "записано")}>
              ✓
            </span>
          )
        ) : editable && !current ? (
          <button
            type="button"
            className="trk-tick"
            onClick={() => actions.done(row)}
            disabled={arming}
            data-testid="set-row-done"
            aria-label={`${pick(lang, "Done", "Готово")}: ${name}, ${text}`}
          >
            <span className="trk-tick-ring" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {!logged && row.adaptation ? <p className="trk-note" data-testid="set-advice">{row.adaptation === "reduce"
        ? pick(lang, "Try one lighter step after your full rest. Stop if your form breaks down; you can change this suggestion.", "После полного отдыха попробуйте на один шаг легче. Если техника нарушается, остановитесь; рекомендацию можно изменить.")
        : row.adaptation === "easy"
        ? pick(lang, "You reported a comfortable set with extra reserve. After a full rest, try one more rep at the same weight, keeping the target reserve. You can change this suggestion.", "Вы указали лёгкий подход с дополнительным запасом. После полного отдыха попробуйте на одно повторение больше с тем же весом, сохраняя целевой запас. Рекомендацию можно изменить.")
        : pick(lang, "Fewer reps last set: rest fully and try this manageable target. Adjust to what you actually do.", "В прошлом подходе было меньше повторений: полностью отдохните и попробуйте эту цель. Запишите фактический результат.")}</p> : null}
      {current && !warm && !row.history ? <details className="trk-note trk-guide" data-testid="set-effort-guide">
        <summary>{pick(lang, coaching.title.en, coaching.title.ru)}</summary>
        <p>{pick(lang, coaching.guidance.en, coaching.guidance.ru)}</p>
        {coaching.example ? <p>{pick(lang, coaching.example.en, coaching.example.ru)}</p> : null}
        {coaching.feedback ? <p data-testid="set-effort-feedback">{pick(lang, coaching.feedback.en, coaching.feedback.ru)}</p> : null}
      </details> : null}
      {open && editable ? (
        <div className="trk-edit">
          <div className="trk-steppers">
            <Stepper
              look="train"
              label={repsLabel(exercise, lang)}
              value={values.reps}
              step={steps.reps}
              format={(v) => fmtKg(v, lang)}
              stepText={fmtKg(steps.reps, lang)}
              onChange={(_, d) => actions.adjust(row, { repsDelta: d })}
              testid={current ? "reps" : undefined}
            />
            {steps.kg > 0 ? (
              <Stepper
                look="train"
                label={kgStepLabel(exercise, lang)}
                value={values.kg}
                step={steps.kg}
                format={(v) => fmtKg(v, lang)}
                stepText={fmtKg(steps.kg, lang)}
                onChange={(_, d) => actions.adjust(row, { kgDelta: d })}
                testid={current ? "kg" : undefined}
              />
            ) : null}
          </div>
          {!warm && intro && current ? <p className="trk-note">{pick(lang, "How many more clean reps could you have done? Tap your estimate after the set. The displayed RIR is a target until you report it.", "Сколько ещё повторений с хорошей техникой вы могли бы сделать? Укажите оценку после подхода. До этого запас — лишь цель.")}</p> : null}
          {!warm ? (
            <div className="trk-rir" role="group" aria-label={pick(lang, "Reps in reserve", "Повторов в запасе")}>
              <span className="trk-rir-label">{pick(lang, "Reps left in reserve (optional)", "Повторов в запасе (необязательно)")}</span>
              {RIR_CHOICES.map((v) => (
                <button
                  key={v}
                  data-testid="rir-choice"
                  data-value={v}
                  type="button"
                  className="trk-chip fit-num"
                  aria-pressed={(logged ? logged.prescription?.rirReported !== false : draft?.rirReported === true) && values.rir != null && (v >= 4 ? rirLabel(values.rir) === rirLabel(v) : values.rir === v)}
                  onClick={() => actions.adjust(row, { rir: v })}
                >
                  {rirLabel(v)}
                </button>
              ))}
            </div>
          ) : null}
          {logged || row.added ? (
            <div className="trk-edit-actions">
              {logged ? (
                <button type="button" className="fit-button quiet" onClick={() => actions.undo(row)}>
                  {pick(lang, "Undo this set", "Отменить подход")}
                </button>
              ) : (
                <button type="button" className="fit-button quiet" onClick={() => actions.removeAdded(row.slotId)}>
                  {pick(lang, "Remove this set", "Убрать подход")}
                </button>
              )}
              <button type="button" className="fit-button ghost" onClick={() => actions.toggle(row)}>
                {pick(lang, "Close", "Закрыть")}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {current && editable && !logged ? <div className="trk-log-actions">
        {row.added ? (
          <button type="button" className="fit-button quiet" data-testid="remove-set"
            aria-label={pick(lang, `Remove extra set · ${name}`, `Убрать дополнительный подход · ${name}`)}
            onClick={() => actions.removeAdded(row.slotId)} disabled={arming}>
            {pick(lang, "Remove set", "Убрать подход")}
          </button>
        ) : (
          <button type="button" className="fit-button quiet" data-testid="skip-exercise"
            aria-label={pick(lang, `Skip exercise · ${name}`, `Пропустить упражнение · ${name}`)}
            onClick={() => actions.skip(row.slotId, true)} disabled={arming}>
            {pick(lang, "Skip exercise", "Пропустить упражнение")}
          </button>
        )}
        <button
          type="button"
          className="fit-button trk-wide trk-done"
          onClick={() => actions.done(row)}
          disabled={arming}
          data-testid="set-done"
          aria-label={`${values.reps ? pick(lang, "Done", "Готово") : pick(lang, "Log zero", "Записать ноль")}: ${name}, ${text}`}
        >
          <span aria-hidden="true">✓</span>
          <span className="trk-done-text">{values.reps ? pick(lang, "Done", "Готово") : pick(lang, "Log zero", "Записать ноль")}</span>
        </button>
      </div> : null}
      {more && editable && !logged ? <div className="trk-more-now" data-testid="more-now" role="group"
        aria-label={pick(lang, `More sets · ${name}`, `Ещё подходы · ${name}`)}>
        <span className="fit-num">{pick(lang, `Set ${more.set} of ${more.total}`, `Подход ${more.set} из ${more.total}`)}
          {more.reason ? ` · ${t2(lang, more.reason)}. ${pick(lang, "No extra sets suggested.", "Без дополнительных подходов.")}`
            : more.total >= more.limit ? pick(lang, ` · ${more.limit}+ only with clean form`, ` · ${more.limit}+ только с чистой техникой`) : ""}</span>
        {more.options.length > 0 && <div>{more.options.map((option) => (
          <button key={`${option.slots.length}:${option.count}`} type="button" className="trk-chip fit-num" disabled={arming}
            data-testid={option.slots.length > 1 ? "more-now-round" : `more-now-${option.count}`} onClick={() => onMore(option)}>
            +{option.slots.length > 1 ? pick(lang, "1 round", "1 круг") : setsWord(option.count, lang)}
            <small>~{option.minutes} {pick(lang, "min", "мин")}</small>
          </button>
        ))}</div>}
      </div> : null}
    </div>
  );
}
