import { useMemo, useState } from "react";
import type { Gym, Lang, Program } from "@/lib/fitness/types";
import { pick, t2 } from "@/lib/fitness/i18n";
import { equipmentLabel } from "@/lib/fitness/catalog-core.mjs";
import { categoriesForExercise } from "@/lib/fitness/equipment-categories.mjs";
import { gymMatrix, gymOverride, gymSetup, previewGymMix, programRevision, reviewSetup, type GymChoice, type GymMix } from "@/lib/fitness/gym-options.mjs";
import { LEGS_TEMPLATE_ID, TEMPLATES } from "@/lib/fitness/templates.mjs";
import { exerciseName } from "@/lib/fitness/tracker.mjs";
import { EquipmentEvidence } from "./EquipmentEvidence";

type Matrix = ReturnType<typeof gymMatrix>;
type Row = Matrix["rows"][number];
type Option = Row["direct"];
type Match = Option["matches"][number];

function dayLabel(row: Matrix["days"][number], lang: Lang) {
  const name = t2(lang, row.dayName).replace(/^[A-Z]\s*·\s*/, "");
  return [pick(lang, "Day ", "День ") + row.dayNumber, name].filter(Boolean).join(" · ");
}

function setup(option: Option, lang: Lang) {
  if (option.matches[0].mark === "free") return pick(lang, "No equipment", "Без оборудования");
  const names = categoriesForExercise(option.id).map(c => c.name[lang]);
  return names.join(pick(lang, " or ", " или ")) || (option.equipment && equipmentLabel(option.equipment, lang));
}

function evidenceLabel(lang: Lang, evidence: Match["evidence"]) {
  return {
    has: pick(lang, "Confirmed", "Подтверждено"),
    probable: pick(lang, "Probable", "Вероятно"),
    unknown: pick(lang, "Unverified", "Не проверено"),
    missing: pick(lang, "Missing", "Нет"),
    free: pick(lang, "No equipment", "Без оборудования"),
  }[evidence];
}

export function Badge({ lang, evidence }: { lang: Lang; evidence: Match["evidence"] }) {
  return <span className="fpr-mx-badge" data-state={evidence}>
    <span aria-hidden="true">{{ has: "✓", probable: "≈", unknown: "?", missing: "×", free: "○" }[evidence]}</span>
    {evidenceLabel(lang, evidence)}
  </span>;
}

function Evidence({ lang, match, id, open }: { lang: Lang; match: Match; id: string; open: boolean }) {
  const { gym, evidence, available, items, checks, mark } = match;
  const badge = <Badge lang={lang} evidence={evidence} />;
  return <td data-testid="option-match" data-gym-id={gym.id} data-state={evidence}>
    <span className="fpr-visually-hidden">{gym.name}</span>
    {open && mark !== "free" && (items.length > 0 || checks.length > 0) ?
      <details className="fpr-mx-proof">
        <summary aria-label={[pick(lang, "Evidence", "Данные"), exerciseName(id, lang), gym.name, evidenceLabel(lang, evidence)].join(" · ")}>
          {badge}<span>{pick(lang, "Evidence", "Данные")}</span>
        </summary>
        <EquipmentEvidence gym={gym} id={id} mark={mark} lang={lang} />
      </details> : badge}
    {open && evidence === "has" && !items.some(i => i.confidence === "confirmed") &&
      <small>{pick(lang, "Marked here", "Отмечено вручную")}</small>}
    {evidence === "missing" && open && <small>{pick(lang, "Marked absent", "Отмечено вручную")}</small>}
    {!available && evidence !== "missing" && <small>{pick(lang, "Excluded by gym settings", "Исключено настройками зала")}</small>}
  </td>;
}

type SlotProps = {
  row: Row; lang: Lang; expandAll: boolean; focused: boolean; startDay: boolean; selected?: string;
  taken: Map<string, string>; choose?: (choice: GymChoice) => void;
};

function SlotOptions({ row, lang, expandAll, focused, startDay, selected, taken, choose }: SlotProps) {
  const [open, setOpen] = useState(expandAll);
  const { direct, alternatives, slotId, dayKey } = row;
  const score = (a: Option) => a.matches.some(m => m.feasible) ? 0
    : a.matches.some(m => m.evidence === "probable") ? 1 : 2;
  const sorted = [...alternatives].sort((a, b) => score(a) - score(b));
  const count = sorted.filter(a => a.matches.some(m => m.previewable) && !taken.has(a.id)).length;
  const chosen = alternatives.find(a => a.id === selected);
  const shown = !open && chosen ? chosen : direct;
  const name = (opt: Option) => exerciseName(opt.id, lang);
  return <tbody data-testid="option-slot" data-slot-id={slotId} data-day-key={dayKey}
    aria-label={[dayLabel(row, lang), slotId, name(direct)].join(" · ")}>
    {startDay && <tr className="fpr-mx-day"><th>{dayLabel(row, lang)}</th>
      <td colSpan={direct.matches.length} /></tr>}
    <tr data-testid="option-choice" data-exercise-id={shown.id} data-picked={!open && !!chosen}>
      <th scope="row">
        <button type="button" className="fpr-mx-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="fpr-mx-tag">{slotId} <span aria-hidden="true">{open ? "−" : "+"}</span></span>
          {name(shown)}
          <small>{chosen && !open ? pick(lang, "In preview", "В просмотре") : setup(direct, lang)}</small>
          {count > 0 && <small className="fpr-mx-hint">
            {pick(lang, "Options to preview", "Варианты для просмотра")} · {count}
          </small>}
        </button>
      </th>
      {shown.matches.map(m => <Evidence key={m.gym.id} match={m} id={shown.id} lang={lang} open={open} />)}
    </tr>
    {open && !sorted.length && <tr className="fpr-mx-alt">
      <th scope="row">{pick(lang, "No alternatives match this plan.", "Нет замен для этой программы.")}</th>
      <td colSpan={direct.matches.length} />
    </tr>}
    {open && sorted.map(a => (
      <tr key={a.id} className="fpr-mx-alt" data-testid="option-choice" data-exercise-id={a.id} data-picked={selected === a.id}>
        <th scope="row">
          <span className="fpr-mx-tag">{slotId} · {pick(lang, "Alternative", "Замена")}</span>
          {name(a)}
          <small>{setup(a, lang)}</small>
          {a.programOnly && <small>{pick(lang, "Editor option", "Вариант редактора")}</small>}
          {!!a.alsoIn.length && <small>{pick(lang, "Also in ", "Также в ") + a.alsoIn.join(", ")}</small>}
          {taken.has(a.id) && <small className="fpr-mx-conflict">
            {pick(lang, "Same day", "Повтор в этот день")} · {taken.get(a.id)}
          </small>}
          {choose && focused && (selected === a.id || (a.matches[0].previewable && !taken.has(a.id))) &&
            <button className="fpr-mx-action" type="button" data-testid="preview-swap"
              aria-pressed={selected === a.id}
              aria-label={[selected === a.id ? pick(lang, "Undo", "Отменить") : pick(lang, "Preview swap", "Примерить замену"),
                slotId, name(a), evidenceLabel(lang, a.matches[0].evidence)].join(" · ")}
              onClick={() => choose({ dayKey, slotId, from: direct.id, to: a.id,
                reviewed: reviewSetup(a.matches[0]) })}>
              {selected === a.id ? pick(lang, "✓ Undo", "✓ Отменить") : pick(lang, "Preview", "Примерить")}
            </button>}
        </th>
        {a.matches.map(m => <Evidence key={m.gym.id} match={m} id={a.id} lang={lang} open />)}
      </tr>
    ))}
  </tbody>;
}

export type PreviewProps = { mix: GymMix | null; setMix: (mix: GymMix | null) => void };
type Props = PreviewProps & { lang: Lang; program: Program; saved?: Program; gyms: Gym[]; onAdd?: () => void; activeId?: string | null };

export function GymOptions({ lang, program, saved, gyms, onAdd, activeId, mix, setMix }: Props) {
  const [template, setTemplate] = useState("");
  const [gymId, setGymId] = useState("");
  const [dayKey, setDayKey] = useState("");
  const [expandAll, setExpandAll] = useState(false);
  const gym = gyms.find(g => g.id === gymId);
  const columns = useMemo(() => gym ? [gym] : gyms, [gym, gyms]);
  const selection = template === "saved" && !saved ? "" : template;
  const preview = selection === "saved" && saved ? saved : program;
  const { rows, days } = useMemo(() => gymMatrix(preview, columns, selection), [preview, columns, selection]);
  const day = days.find(d => d.dayKey === dayKey);
  const shown = day ? rows.filter(row => row.dayKey === day.dayKey) : rows;
  // Keep uncertainty visible after "Add to draft", including restored editor drafts.
  // Recompute for the focused gym rather than annotating a program or inventory record.
  const toCheck = gym && saved && !selection ? shown.filter(row => {
    const previous = saved.days.find(d => d.key === row.dayKey)?.slots.find(s => s.slotId === row.slotId);
    const match = row.direct.matches[0];
    return previous && previous.exerciseId !== row.direct.id && (match.uncertain || !match.available);
  }) : [];
  const target = gyms.find(g => g.id === mix?.gymId);
  const reviewing = !selection && !!gym && (!mix || target === gym);
  const candidate = useMemo(() => mix && target ? previewGymMix(program, target, mix, program.updatedAt) : null,
    [mix, program, target]);
  const outOfDate = !!mix && (mix.programId !== program.id || mix.revision !== programRevision(program));
  const currentPick = (row: Row) => reviewing && mix && !outOfDate
    ? mix.choices.find(c => c.dayKey === row.dayKey && c.slotId === row.slotId && c.from === row.direct.id)?.to : undefined;

  function sameDay(row: Row) {
    return new Map(rows.filter(r => r.dayKey === row.dayKey && r !== row)
      .map(r => [currentPick(r) ?? r.direct.id, r.slotId]));
  }

  function choose(choice: GymChoice) {
    if (!gym || !reviewing || !onAdd) return;
    const prev = mix?.choices ?? [];
    const rest = prev.filter(c => c.dayKey !== choice.dayKey || c.slotId !== choice.slotId);
    if (!prev.some(c => c.dayKey === choice.dayKey && c.slotId === choice.slotId && c.to === choice.to)) rest.push(choice);
    setMix(rest.length ? { gymId: gym.id, programId: program.id, revision: programRevision(program), choices: rest } : null);
  }

  function addToDraft() {
    if (!candidate || !onAdd || !mix || !target || !reviewing) return;
    onAdd();
  }

  const t = (en: string, ru: string) => pick(lang, en, ru);
  return (
    <div className="fpr-opt" data-testid="option-coverage">
      <div className="fpr-opt-fields">
        <label>{t("Program", "Программа")}
          <select data-testid="option-program" value={selection} onChange={e => { setTemplate(e.target.value); setDayKey(""); }}>
            <option value="">{saved ? t("Current draft", "Черновик") : t("Current plan", "Текущий план")}</option>
            {saved && <option value="saved">{t("Plan before edits", "План до изменений")}</option>}
            {TEMPLATES.map(tpl => <option key={tpl.id} value={tpl.id}>{t2(lang, tpl.name)}</option>)}
          </select>
        </label>
        <label>{t("Day", "День")}
          <select data-testid="option-day" value={day?.dayKey ?? ""} onChange={e => setDayKey(e.target.value)}>
            <option value="">{t("All days", "Все дни")} · {rows.length}</option>
            {days.map(d => <option key={d.dayKey} value={d.dayKey}>{dayLabel(d, lang)}</option>)}
          </select>
        </label>
        <label>{t("Focus gym", "Зал для сравнения")}
          <select data-testid="option-gym" value={gym?.id ?? ""} onChange={e => setGymId(e.target.value)}>
            <option value="">{t("All gyms", "Все залы")}</option>
            {gyms.map(g => <option key={g.id} value={g.id}>{g.name}{g.id === activeId && t(" · Active", " · Текущий")}</option>)}
          </select>
        </label>
      </div>
      <p className="fit-muted">{selection === LEGS_TEMPLATE_ID ? t(
        "Standalone add-on preview, outside your plan filters.", "Дополнительный блок отдельно от фильтров плана.") :
        selection || !onAdd ? t("Read-only preview.", "Только просмотр.") :
        !gym ? t("Select a gym column to preview swaps. Your active gym stays the same.",
          "Выберите столбец для просмотра замен. Текущий зал не изменится.") :
        t("Expand an exercise to preview swaps. Check probable and unverified setups at the gym. Missing items can’t be selected.",
          "Раскройте упражнение для выбора замен. Проверьте вероятные и непроверенные варианты в зале. Если отмечено «Нет», выбрать замену нельзя.")}</p>
      <p className="fit-muted">{t("Evidence may be historical. Previewing or saving a swap never confirms equipment or changes your active gym.",
        "Данные могут устареть. Просмотр и сохранение замены не подтверждают наличие оборудования и не меняют текущий зал.")}</p>
      {gym && toCheck.length > 0 && <div className="fpr-mx-draft" data-testid="matrix-draft-checks" role="status">
        <strong>{t("Draft", "Черновик")} · {gym.name}</strong>
        {toCheck.map(row => <div className="fpr-mx-review" key={JSON.stringify([row.dayKey, row.slotId])}>
          {row.slotId} · {exerciseName(row.direct.id, lang)}
          <Badge lang={lang} evidence={row.direct.matches[0].evidence} />
          {!row.direct.matches[0].available && row.direct.matches[0].evidence !== "missing" &&
            t("Excluded by gym settings", "Исключено настройками зала")}
        </div>)}
      </div>}
      {mix && <section className="fpr-mx-preview" aria-label={t("Swap preview", "Просмотр замен")}>
        <strong aria-live="polite">{t("Preview", "Просмотр")} · {target?.name ?? t("Gym removed", "Зал удалён")} · {mix.choices.length}</strong>
        <ul>{mix.choices.map(c => {
          const setup = target && gymSetup(target, c.to);
          const override = candidate && target && gymOverride(candidate, target, c);
          return <li key={JSON.stringify([c.dayKey, c.slotId])}>
            <span>{c.slotId} · {exerciseName(c.from, lang)} → <strong>{exerciseName(c.to, lang)}</strong>
              {setup && <span className="fpr-mx-review">
                <Badge lang={lang} evidence={setup.evidence} />
                {setup.uncertain && t("Check at the gym", "Проверьте в зале")}
              </span>}
              {setup && !setup.available && setup.evidence !== "missing" &&
                <small className="fpr-mx-conflict">{t("Excluded by gym settings", "Исключено настройками зала")}</small>}
              {override && <small className="fpr-mx-conflict">{t("Train would use", "На тренировке будет")} · {exerciseName(override, lang)}</small>}
            </span>
            <button type="button" className="fpr-mx-action" aria-label={t("Undo ", "Отменить ") + c.slotId}
              onClick={() => setMix(mix.choices.length === 1 ? null : { ...mix, choices: mix.choices.filter(x => x !== c) })}>
              {t("Undo", "Отменить")}
            </button>
          </li>;
        })}</ul>
        {outOfDate ? <p role="alert">{t(
          "The saved program changed. Clear this preview and choose again.",
          "Сохранённая программа изменилась. Сбросьте просмотр и выберите замены заново.")}</p> :
          !candidate ? <p role="alert">{t("Check for a repeated exercise or a change to the plan, evidence or gym settings. Undo the affected swap and preview it again.",
          "Проверьте повторы и изменения плана, данных или настроек зала. Отмените затронутую замену и выберите её заново.")}</p> :
          !reviewing ? <button type="button" className="fpr-mx-action" onClick={() => { setTemplate(""); setGymId(mix.gymId); setDayKey(""); }}>
            {t("Return to preview", "К просмотру замен")}
          </button> :
          <p>{t("All listed days go into your draft. Save applies the draft to your program across gyms.",
            "Все перечисленные замены попадут в черновик. Сохранение изменит программу для всех залов.")}</p>}
        <div className="fpr-mx-tools">
          <button className="fit-button quiet" type="button" onClick={() => setMix(null)}>{t("Clear preview", "Сбросить")}</button>
          {reviewing && onAdd && <button type="button" className="fit-button" data-testid="matrix-to-draft"
            disabled={!candidate} onClick={addToDraft}>{t("Add to draft", "В черновик")} · {mix.choices.length}</button>}
        </div>
      </section>}
      {shown.length ? <>
        <div className="fpr-mx-tools">
          <strong>{t("Exercises", "Упражнения")} · {shown.length}</strong>
          <button className="fpr-mx-action" type="button" onClick={() => setExpandAll(!expandAll)}>
            {expandAll ? t("Collapse all", "Свернуть всё") : t("Show all alternatives", "Все замены")}
          </button>
        </div>
        <div key={JSON.stringify([selection, day?.dayKey])} className="fpr-mx-scroll" role="region" tabIndex={0} aria-label={t("Exercises by gym", "Упражнения по залам")}>
          <table className="fpr-mx" data-focused={columns.length === 1}
            style={{ minWidth: columns.length > 1 ? 152 + columns.length * 125 : undefined }}>
            <caption className="fpr-visually-hidden">{t("Equipment evidence by exercise and gym", "Данные об оборудовании по упражнениям и залам")}</caption>
            <thead><tr>
              <th scope="col">{t("Exercise", "Упражнение")}{day && <small>{dayLabel(day, lang)}</small>}</th>
              {columns.map(g => <th key={g.id} scope="col">
                <button type="button" onClick={() => setGymId(gym ? "" : g.id)} aria-pressed={gym?.id === g.id}>
                  {g.name}
                  <small>{gym ? t("Show all gyms", "Все залы") : t("Focus", "Выбрать")}
                    {g.id === activeId && t(" · Active", " · Текущий")}</small>
                </button>
              </th>)}
            </tr></thead>
            {shown.map((row, i) => <SlotOptions
              key={JSON.stringify([selection, expandAll, row.dayKey, row.slotId])}
              row={row} lang={lang} expandAll={expandAll} focused={!!gym} selected={currentPick(row)} taken={sameDay(row)}
              startDay={!day && shown[i-1]?.dayKey !== row.dayKey}
              choose={reviewing && onAdd && !outOfDate ? choose : undefined} />)}
          </table>
        </div>
      </> : <p role="status">{day ? t("No exercises on this day.", "В этот день нет упражнений.") :
        t("No exercises match your filters.", "По вашим фильтрам нет упражнений.")}</p>}
    </div>
  );
}
