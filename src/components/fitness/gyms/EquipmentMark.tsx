import type { Gym, Lang } from "@/lib/fitness/types";
import { pick } from "@/lib/fitness/i18n";
import { effectiveAvailability, type Mark } from "@/lib/fitness/gyms-core.mjs";

export function EquipmentMark({ lang, gym, id, name, canWrite, onMark }: {
  lang: Lang; gym: Gym; id: string; name: string; canWrite: boolean;
  onMark: (id: string, value: Mark) => void;
}) {
  const { mark, available } = effectiveAvailability(gym, id);
  return (
    <select
      className="fit-gym-chip"
      data-state={mark === "has" ? "here" : mark}
      data-testid="machine-toggle"
      data-exercise-id={id}
      data-available={available}
      data-mark={mark}
      aria-label={`${gym.name} · ${name}`}
      value={mark}
      disabled={!canWrite}
      onChange={e => onMark(id, e.target.value as Mark)}
    >
      <option value="unknown">{pick(lang, "Unverified", "Не проверено")}</option>
      <option value="has">{pick(lang, "Here", "Есть")}</option>
      <option value="missing">{pick(lang, "Missing", "Нет")}</option>
    </select>
  );
}
