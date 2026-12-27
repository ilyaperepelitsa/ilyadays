/** Confirm ending the session (stream 04): finish and see what changes next time, or discard when nothing was logged. */
import { useId } from "react";
import type { Lang } from "@/lib/fitness/types";
import { pick } from "@/lib/fitness/i18n";
import { exerciseName, setsWord, type extendVisit } from "@/lib/fitness/tracker.mjs";
import { Sheet } from "./Sheet";
import { VisitLimits } from "./VisitLimits";

type Extension = NonNullable<ReturnType<typeof extendVisit>>;

export function EndSheet({ lang, open, done, total, skipped, minutes, hasWalk, walkPending, extensions, onExtend, onConfirm, onClose }: {
  lang: Lang;
  open: boolean;
  done: number;
  total: number;
  skipped: string[];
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
  const options = extensions.filter(o => o.changes.length > 0);
  const longest = options[options.length - 1];
  const short = longest && 30 - longest.addedMinutes > 3 && longest.limits.length > 0 ? longest : null;
  return (
    <Sheet open={open} onClose={onClose} labelledBy={titleId} className="trk-end">
      <h2 id={titleId} className="trk-sheet-title">
        {walkPending ? pick(lang, "Finish your walk first", "Сначала завершите ходьбу")
          : nothing ? options.length ? pick(lang, "Extend or discard?", "Продлить или отменить?")
            : pick(lang, "Discard this session?", "Отменить тренировку?")
          : options.length ? pick(lang, "Extend or finish?", "Продлить или закончить?")
          : pick(lang, "Finish session?", "Закончить тренировку?")}
      </h2>
      <p className="trk-sheet-lede fit-num">
        {walkPending ? pick(lang, "Stop the timer or review the treadmill details before finishing.", "Остановите таймер или проверьте данные дорожки перед завершением.")
          : hasWalk && !done ? pick(lang, "Your walk is saved. Your next strength day stays the same.", "Ходьба записана. Следующий силовой день не изменится.")
          : nothing
          ? pick(lang, "No working set is logged yet. Discarding keeps the plan as it is; the rotation does not move on.", "Ещё не записано ни одного рабочего подхода. План не изменится, и очередь дней не сдвинется.")
          : pick(
              lang,
              `${done} of ${total} working sets · ${minutes} min of strength.${left ? " Only logged sets count. Extra sets are optional." : ""}`,
              `${done} из ${total} рабочих подходов · силовая ${minutes} мин.${left ? " Учитываются только записанные подходы. Дополнительные подходы можно не делать." : ""}`,
            )}
      </p>
      {skipped.length > 0 && <p data-testid="end-skips">{pick(lang, "Skipped", "Пропущено")} · {skipped.join(", ")}</p>}
      {!walkPending && extensions.length > 0 && !options.length && <div data-testid="extension-limit" className="fit-note">
        <p>{pick(lang, "No more sets to suggest within this session’s limits. You can still add one by hand with “+ Set” on an exercise.",
          "В пределах этой тренировки больше нечего предложить. Подход можно добавить вручную кнопкой «+ Подход» у упражнения.")}</p>
        <VisitLimits lang={lang} limits={extensions[0].limits} />
      </div>}
      {!walkPending && options.length > 0 && (
        <div className="trk-sheet-actions trk-extensions" role="group" aria-label={pick(lang, "Extend strength time", "Продлить силовую")}>
          <strong>{pick(lang, "Extend strength time", "Продлить силовую")}</strong>
          {options.map(option => {
            const { minutes: more, target, changes, addedMinutes } = option;
            const title = pick(lang, `+${more} min budget → ${target} min`, `+${more} мин к цели → ${target} мин`);
            const summary = changes.map(c => `+${setsWord(c.count, lang)} · ${exerciseName(c.exerciseId, lang)}`);
            const work = pick(lang, `~${addedMinutes} min of added work with rest`, `~${addedMinutes} мин работы с отдыхом`);
            return (
              <button type="button" className="fit-button quiet" data-testid={`extend-${more}`} key={more}
                onClick={() => onExtend(option, [title, work, ...summary].join(" · "))}>
                <strong>{work}</strong>
                <span>{title}</span>
                <span>{summary.join(", ")}</span>
              </button>
            );
          })}
          {short && <details className="trk-note" data-testid="extension-short">
            <summary>{pick(lang, `Today’s limits stop at ~${short.addedMinutes} min. Why?`, `Сегодня предел — ещё ~${short.addedMinutes} мин. Почему?`)}</summary>
            <VisitLimits lang={lang} limits={short.limits} />
          </details>}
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
