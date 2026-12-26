/** Confirm ending the session (stream 04): finish and see what changes next time, or discard when nothing was logged. */
import { useId } from "react";
import type { Lang } from "@/lib/fitness/types";
import { pick } from "@/lib/fitness/i18n";
import { exerciseName, setsWord, type extendVisit } from "@/lib/fitness/tracker.mjs";
import { Sheet } from "./Sheet";

type Extension = NonNullable<ReturnType<typeof extendVisit>>;

export function EndSheet({ lang, open, done, total, minutes, hasWalk, walkPending, extensions, onExtend, onConfirm, onClose }: {
  lang: Lang;
  open: boolean;
  done: number;
  total: number;
  minutes: number;
  hasWalk: boolean;
  walkPending: boolean;
  extensions: Extension[];
  onExtend: (option: Extension, label: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const nothing = done === 0 && !hasWalk;
  const left = Math.max(0, total - done);
  return (
    <Sheet open={open} onClose={onClose} labelledBy={titleId} className="trk-end">
      <h2 id={titleId} className="trk-sheet-title">
        {walkPending ? pick(lang, "Finish your walk first", "Сначала завершите ходьбу")
          : nothing ? pick(lang, "Discard this session?", "Отменить тренировку?") : pick(lang, "End the session?", "Закончить тренировку?")}
      </h2>
      <p className="trk-sheet-lede fit-num">
        {walkPending ? pick(lang, "Stop the timer or review the treadmill details before finishing.", "Остановите таймер или проверьте данные дорожки перед завершением.")
          : hasWalk && !done ? pick(lang, "Your walk is saved. Your next strength day stays the same.", "Ходьба записана. Следующий силовой день не изменится.")
          : nothing
          ? pick(lang, "No working set is logged yet. Discarding keeps the plan as it is; the rotation does not move on.", "Ещё не записано ни одного рабочего подхода. План не изменится, и очередь дней не сдвинется.")
          : pick(
              lang,
              `${done} of ${total} working sets in ${minutes} min.${left ? ` The ${left} left keep their targets.` : ""} Next time's weights and reps are set from what you logged.`,
              `${done} из ${total} рабочих подходов за ${minutes} мин.${left ? ` Оставшиеся (${left}) сохранят свои цели.` : ""} Веса и повторения на следующий раз рассчитаются по записанному.`,
            )}
      </p>
      {!walkPending && extensions.length > 0 && (
        <div className="trk-sheet-actions trk-extensions" role="group" aria-label={pick(lang, "Extend workout", "Продлить тренировку")}>
          {extensions.map(option => {
            const { minutes: more, target, changes, finisher } = option;
            const title = pick(lang, `+${more} min → ${target} min`, `+${more} мин → ${target} мин`);
            const summary = changes.map(c => `+${setsWord(c.count, lang)} · ${exerciseName(c.exerciseId, lang)}`);
            if (finisher) summary.push(pick(lang, "Finisher included", "С финишером"));
            if (option.walkAdded > 0) summary.push(pick(lang, `+${option.walkAdded} min optional walk`, `+${option.walkAdded} мин ходьбы по желанию`));
            if (!summary.length) summary.push(pick(lang, "Time only, no extra sets", "Только время, без дополнительных подходов"));
            return (
              <button type="button" className="fit-button quiet" data-testid={`extend-${more}`} key={more}
                onClick={() => onExtend(option, [title, ...summary].join(" · "))}>
                <strong>{title}</strong>
                <span>{summary.join(", ")}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="trk-sheet-actions">
        <button type="button" className="fit-button" data-testid="end-confirm" onClick={onConfirm}>
          {walkPending ? pick(lang, "Return to walk", "К ходьбе") : nothing ? pick(lang, "Discard session", "Отменить тренировку") : pick(lang, "Finish session", "Закончить тренировку")}
        </button>
        <button type="button" className="fit-button quiet" onClick={onClose}>
          {pick(lang, "Keep training", "Продолжить")}
        </button>
      </div>
    </Sheet>
  );
}
