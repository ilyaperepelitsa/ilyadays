import { t2 } from "@/lib/fitness/i18n";
import { QUICK_TYPES, quickSetup } from "@/lib/fitness/gyms-core.mjs";
import { type SectionProps, tr } from "./shared";

export function QuickSetup({ lang, gym, catalog, canWrite, write }: Omit<SectionProps, "plan">) {
  const T = tr(lang);
  const excluded = (g: typeof gym, type: string) => catalog.exercises
    .filter(ex => ex.equipment === type).every(ex => g.missing.includes(ex.id));
  const toggle = (type: string) =>
    write((g, now) => quickSetup(g, excluded(g, type) ? [type] : [], now, catalog, type));
  return (
    <section className="fit-gym-block" aria-labelledby="fit-gym-quick">
      <h3 id="fit-gym-quick">{T("Missing equipment types", "Чего нет в зале")}</h3>
      <p className="fit-gym-hint">
        {T(
          "Select a type only if the whole category is missing. Select it again to clear that category’s missing marks.",
          "Выберите тип, только если такого оборудования совсем нет. Повторное нажатие снимет отметки «Нет» для всего типа.",
        )}
      </p>
      <div className="fit-seg fit-gym-types" role="group" aria-label={T("Missing equipment types", "Чего нет в зале")}>
        {QUICK_TYPES.map((type) => {
          const on = excluded(gym, type.id);
          return (
            <button
              key={type.id}
              type="button"
              aria-pressed={on}
              data-testid="quick-type"
              data-type={type.id}
              title={t2(lang, type.name)}
              disabled={!canWrite}
              onClick={() => toggle(type.id)}
            >
              <span className="fit-gym-tick" aria-hidden="true">{on ? "✕" : "+"}</span>
              {t2(lang, type.short)}
            </button>
          );
        })}
      </div>
    </section>
  );
}
