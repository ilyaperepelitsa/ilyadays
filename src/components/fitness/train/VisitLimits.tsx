/** Which limit stops which exercise from filling the rest of the time budget (start panel and Extend sheet). */
import type { Lang } from "@/lib/fitness/types";
import { pick } from "@/lib/fitness/i18n";
import { exerciseName, type visitLimits } from "@/lib/fitness/tracker.mjs";

type Limits = ReturnType<typeof visitLimits>;

const REASONS: Record<Limits[number]["reason"], [string, string]> = {
  cap: ["At the set limit for this visit length", "Предел подходов для такой длительности"],
  muscle: ["Muscle already at its limit for one visit", "Мышца уже получила предел за тренировку"],
  recovery: ["Kept steady for recovery or a load check", "Без добавки: восстановление или проверка веса"],
  steady: ["No extra sets by design (lower back, holds, carries, substitutes)", "Без добавки по плану (поясница, удержания, переноска, замены)"],
  pair: ["Superset partner stays at its plan", "Партнёр по суперсету остаётся по плану"],
  kept: ["Skipped, missed or changed today", "Сегодня пропущено, не выполнено или изменено"],
};

export function VisitLimits({ lang, limits }: { lang: Lang; limits: Limits }) {
  return (
    <ul className="trk-limits">
      {limits.map(({ reason, exerciseIds, sets }) => (
        <li key={reason} data-limit={reason}>
          <b>{pick(lang, ...REASONS[reason])}{sets ? ` (${sets})` : ""}</b>{" · "}{exerciseIds.map((id) => exerciseName(id, lang)).join(", ")}
        </li>
      ))}
    </ul>
  );
}
