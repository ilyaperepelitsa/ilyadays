import type { Gym, Lang } from "@/lib/fitness/types";
import type { Mark } from "@/lib/fitness/gyms-core.mjs";
import { pick } from "@/lib/fitness/i18n";
import { categoryById } from "@/lib/fitness/equipment-categories.mjs";
import { exerciseChecks, isPhotoDumbbellSet, linkedItems } from "@/lib/fitness/gym-inventory.mjs";

export function EquipmentEvidence({ gym, id, mark, lang }: { gym: Gym; id: string; mark: Mark; lang: Lang }) {
  return (
    <>
      {linkedItems(gym, id).map(item => (
        <span key={item.id} className="fit-gym-row-meta" data-testid="gym-evidence">
          {[categoryById(item.categoryId)?.name[lang], item.name].filter(Boolean).join(" · ")} · {item.confidence === "confirmed" ? pick(lang, "confirmed", "подтверждено")
            : item.confidence === "probable" ? pick(lang, "probable", "вероятно") : pick(lang, "unverified", "не проверено")}
          {item.source && ` · ${item.source}`}
          {item.caveat && ` · ${item.caveat[lang]}`}
          {isPhotoDumbbellSet(item) && pick(lang, " · weight range unknown", " · диапазон весов неизвестен")}
          {item.confidence === "confirmed" && mark !== "has" &&
            pick(lang, " · excluded by exercise settings", " · исключено настройками упражнения")}
        </span>
      ))}
      {mark === "unknown" && exerciseChecks(gym, id).map(({ item, reason }) => (
        <span key={item.id} className="fit-gym-row-meta" data-testid="gym-setup-check">
          {item.source && `${item.source} · `}{reason[lang]}
        </span>
      ))}
    </>
  );
}
