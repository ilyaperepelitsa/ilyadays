import { useMemo, useState } from "react";
import type { Gym, Lang, Program } from "@/lib/fitness/types";
import { pick, t2 } from "@/lib/fitness/i18n";
import { equipmentLabel } from "@/lib/fitness/catalog-core.mjs";
import { categoriesForExercise } from "@/lib/fitness/equipment-categories.mjs";
import { compareGymOptions } from "@/lib/fitness/gym-options.mjs";
import { LEGS_TEMPLATE_ID, TEMPLATES } from "@/lib/fitness/templates.mjs";
import { exerciseName } from "@/lib/fitness/tracker.mjs";
import { EquipmentEvidence } from "./EquipmentEvidence";

type Row = ReturnType<typeof compareGymOptions>[number];
type Option = Row["direct"];
type Status = Option["matches"][number]["mark"];

function status(lang: Lang, mark: Status, direct: boolean) {
  if (mark === "free") return pick(lang, "No equipment", "Без оборудования");
  if (mark === "missing") return pick(lang, "Missing", "Нет");
  if (mark === "unknown") return pick(lang, "Unverified", "Не проверено");
  return direct ? pick(lang, "Direct", "Есть") : pick(lang, "Confirmed", "Подтверждено");
}

function OptionDetails({ option, lang, direct = false }: { option: Option; lang: Lang; direct?: boolean }) {
  const { id, matches, equipment, alsoIn, programOnly } = option;
  const free = matches[0].mark === "free";
  const setups = categoriesForExercise(id).map(c => c.name[lang]);
  return (
    <div className="fpr-opt-choice" data-testid="option-choice" data-exercise-id={id}>
      <h4>{direct ? pick(lang, "As planned", "По плану") : exerciseName(id, lang)}</h4>
      <div className="fpr-opt-meta">
        {free ? status(lang, "free", direct) : setups.length
          ? setups.join(pick(lang, " or ", " или ")) : equipment && equipmentLabel(equipment, lang)}
        {programOnly && pick(lang, " · Program editor option", " · Вариант в редакторе")}
        {alsoIn.length > 0 && pick(lang, " · Also in ", " · Также в ") + alsoIn.join(", ")}
      </div>
      {free && matches.some(m => !m.available) && <span className="fpr-opt-meta">
        {pick(lang, "Excluded by gym settings", "Исключено настройками зала")} · {matches.filter(m => !m.available).map(m => m.gym.name).join(", ")}
      </span>}
      {!free && matches.map(({ gym, mark, items, checks }) => (
        <div className="fpr-opt-match" key={gym.id} data-testid="option-match" data-gym-id={gym.id} data-state={mark}>
          <span>{gym.name}</span>
          <span className="fpr-opt-state" data-state={mark}>{status(lang, mark, direct)}</span>
          {mark !== "free" && (items.length || checks.length ? (
            <div className="fpr-opt-evidence">
              <EquipmentEvidence gym={gym} id={id} mark={mark} lang={lang} />
            </div>
          ) : null)}
          {mark === "has" && !items.some(item => item.confidence === "confirmed") && (
            <span className="fpr-opt-meta">{pick(lang, "Marked here", "Отмечено в зале")}</span>
          )}
        </div>
      ))}
    </div>
  );
}

const confirmed = (option: Option) => option.matches.some(m => m.mark === "has");

function SlotOptions({ row, lang }: { row: Row; lang: Lang }) {
  const [open, setOpen] = useState(false);
  const { direct, alternatives, slotId } = row;
  const { matches } = direct;
  const count = matches.filter(m => m.mark === "has").length;
  const single = matches.length === 1 || matches[0].mark === "free";
  const swaps = alternatives.filter(confirmed);
  const free = alternatives.filter(a => a.matches[0].mark === "free");
  const remaining = alternatives.filter(a => !confirmed(a) && a.matches[0].mark !== "free");
  return (
    <div className="fpr-opt-slot" data-testid="option-slot" data-slot-id={slotId}>
      <button type="button" className="fpr-opt-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="fpr-opt-id fit-num">{slotId}</span>
        <span>
          <strong>{exerciseName(direct.id, lang)}</strong>
          <span className="fpr-opt-summary">
            <span data-state={single ? matches[0].mark : count ? "has" : "unknown"}>
              {single ? status(lang, matches[0].mark, true) :
                pick(lang, `${count}/${matches.length} direct`, `Есть в ${count} из ${matches.length}`)}
            </span>
            {swaps.length > 0 && <span>{pick(lang, `Confirmed swaps · ${swaps.length}`, `Подтверждённые замены · ${swaps.length}`)}</span>}
            {free.length > 0 && <span>{pick(lang, `No equipment · ${free.length}`, `Без оборудования · ${free.length}`)}</span>}
          </span>
        </span>
        <span aria-hidden="true" className="fpr-opt-arrow">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="fpr-opt-content">
          <OptionDetails option={direct} lang={lang} direct />
          {alternatives.length > 0 && <h3>{pick(lang, "Alternatives", "Замены")} · {alternatives.length}</h3>}
          {[...swaps, ...free, ...remaining].map(a => <OptionDetails key={a.id} option={a} lang={lang} />)}
        </div>
      )}
    </div>
  );
}

export function GymOptions({ lang, program, saved, gyms }: { lang: Lang; program: Program; saved?: Program; gyms: Gym[] }) {
  const [template, setTemplate] = useState("");
  const [gymId, setGymId] = useState("");
  const gym = gyms.find(g => g.id === gymId);
  const selection = template === "saved" && !saved ? "" : template;
  const preview = selection === "saved" && saved ? saved : program;
  const rows = useMemo(() => compareGymOptions(preview, gym ? [gym] : gyms, selection), [preview, gyms, gym, selection]);
  return (
    <div className="fpr-opt" data-testid="option-coverage">
      <div className="fpr-opt-fields">
        <label>{pick(lang, "Preview", "Просмотр")}
          <select data-testid="option-program" value={selection} onChange={e => setTemplate(e.target.value)}>
            <option value="">{saved ? pick(lang, "Current draft", "Черновик") : pick(lang, "Current plan", "Текущий план")}</option>
            {saved && <option value="saved">{pick(lang, "Plan before edits", "План до изменений")}</option>}
            {TEMPLATES.map(t => <option key={t.id} value={t.id}>{t2(lang, t.name)}</option>)}
          </select>
        </label>
        <label>{pick(lang, "Gym filter", "Фильтр залов")}
          <select data-testid="option-gym" value={gym?.id ?? ""} onChange={e => setGymId(e.target.value)}>
            <option value="">{pick(lang, "All gyms", "Все залы")}</option>
            {gyms.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
      </div>
      <p className="fit-muted">{template === LEGS_TEMPLATE_ID ? pick(lang,
        "Standalone add-on preview, outside your plan filters.", "Дополнительный блок отдельно от фильтров плана.") : pick(lang,
        "Preview only. Your plan and active gym stay the same.", "Просмотр без изменений плана и текущего зала.")}</p>
      <p className="fit-muted">{pick(lang,
        "Direct counts gyms with the planned setup. Swaps count different exercises. Photos show past availability.",
        "Первая цифра показывает число залов с нужным оборудованием. Замены считаются по упражнениям. Фото отражают наличие на момент съёмки.")}</p>
      {rows.length ? (
        <div key={template}>
          {rows.map(row => <SlotOptions key={row.slotId} row={row} lang={lang} />)}
        </div>
      ) : <p>{pick(lang, "No exercises match your filters.", "По вашим фильтрам нет упражнений.")}</p>}
    </div>
  );
}
