import { useEffect, useRef, useState } from "react";
import type { GymItem, Lang } from "@/lib/fitness/types";
import { CONFIDENCE, inventoryItems, isPhotoDumbbellSet, pendingChecks, removeItem, saveItem } from "@/lib/fitness/gym-inventory.mjs";
import { newId } from "@/lib/fitness/gyms-core.mjs";
import { exerciseName, type SectionProps, tr } from "./shared";

type Props = Omit<SectionProps, "plan">;
type Status = GymItem["confidence"];

function statusName(lang: Lang, status: Status) {
  const T = tr(lang);
  if (status === "confirmed") return T("Confirmed", "Подтверждено");
  if (status === "probable") return T("Probable", "Вероятно");
  return T("Unverified", "Не проверено");
}

function countText(lang: Lang, count: GymItem["visibleCount"]) {
  const T = tr(lang);
  if (count === "multiple") return T("Multiple visible", "Видно несколько");
  return count ? T(`${count}+ visible`, `Видно от ${count}`) : T("Count unknown", "Количество неизвестно");
}

function ItemForm({ lang, catalog, write, initial, editing, close }: Props & {
  initial: GymItem; editing: boolean; close: (saved?: boolean) => void;
}) {
  const T = tr(lang);
  const [item, setItem] = useState(initial);
  const [confirm, setConfirm] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.scrollIntoView({ block: "nearest" }); }, []);
  const nameOf = (id: string) => exerciseName(catalog, id, lang);
  const options = catalog.exercises.map(e => ({ id: e.id, name: nameOf(e.id) }))
    .filter(e => !item.exerciseIds.includes(e.id)).sort((a, b) => a.name.localeCompare(b.name, lang));
  const update = (patch: Partial<GymItem>) => setItem(prev => ({ ...prev, ...patch }));
  return (
    <form className="fit-gym-form finv-form" ref={form} data-testid="item-form" onSubmit={event => {
      event.preventDefault();
      if (confirm || !item.name.trim()) return;
      write((gym, now) => saveItem(gym, item, now));
      close(true);
    }}>
      <h4>{editing ? T("Edit equipment", "Изменить оборудование") : T("New equipment", "Новое оборудование")}</h4>
      <label className="fit-gym-field">
        <span>{T("Item name", "Название")}</span>
        <input data-testid="item-name" value={item.name} required maxLength={160}
          placeholder={T("e.g. Ski trainer", "Например, лыжный тренажёр")}
          onChange={e => update({ name: e.target.value })} />
      </label>
      <div className="finv-fields">
        <label className="fit-gym-field">
          <span>{T("Minimum visible", "Видно как минимум")}</span>
          <input data-testid="item-count" type="number" inputMode="numeric" min={1} step={1} max={Number.MAX_SAFE_INTEGER}
            placeholder={T("Unknown", "Неизвестно")} disabled={item.visibleCount === "multiple"}
            value={typeof item.visibleCount === "number" ? item.visibleCount : ""}
            onChange={e => update({ visibleCount: e.target.value ? e.target.valueAsNumber : undefined })} />
        </label>
        <label className="fit-gym-field">
          <span>{T("Confidence", "Уверенность")}</span>
          <select data-testid="item-confidence" value={item.confidence} onChange={e => update({ confidence: e.target.value as Status })}>
            {CONFIDENCE.map(s => <option key={s} value={s}>{statusName(lang, s)}</option>)}
          </select>
        </label>
      </div>
      <label className="finv-multiple">
        <input type="checkbox" checked={item.visibleCount === "multiple"} data-testid="item-multiple"
          onChange={e => update({ visibleCount: e.target.checked ? "multiple" : undefined })} />
        {T("Several visible, exact count unknown", "Видно несколько, точное число неизвестно")}
      </label>
      <label className="fit-gym-field">
        <span>{T("Source (optional)", "Источник (необязательно)")}</span>
        <input data-testid="item-source" value={item.source ?? ""} maxLength={300}
          placeholder={T("Visit, photo, link or date", "Визит, фото, ссылка или дата")}
          onChange={e => update({ source: e.target.value })} />
      </label>
      <label className="fit-gym-field">
        <span>{T("Exercises supported (optional)", "Подходящие упражнения (необязательно)")}</span>
        <select data-testid="item-exercise" value="" onChange={e => {
          if (e.target.value) update({ exerciseIds: [...item.exerciseIds, e.target.value] });
        }}>
          <option value="">{T("Link an exercise…", "Связать с упражнением…")}</option>
          {options.map(e => <option value={e.id} key={e.id}>{e.name}</option>)}
        </select>
      </label>
      {!!item.exerciseIds.length && <div className="fit-gym-actions">
        {item.exerciseIds.map(id => (
          <button key={id} type="button" className="fit-button quiet" data-testid="item-unlink"
            aria-label={T(`Unlink ${nameOf(id)}`, `Отвязать ${nameOf(id)}`)}
            onClick={() => update({ exerciseIds: item.exerciseIds.filter(x => x !== id) })}>{nameOf(id)} ×</button>
        ))}
      </div>}
      <p className="fit-gym-hint">{T("Only confirmed items count toward linked exercises. Your exercise marks take priority.",
        "Учитываются только подтверждённые предметы. Ваши отметки у упражнений имеют приоритет.")}</p>
      {confirm ? <div className="fit-gym-actions">
        <p className="fit-gym-hint">{T("Remove this entry? Your Notes will stay intact.", "Удалить запись? Заметки сохранятся.")}</p>
        <button type="button" className="fit-button" data-testid="item-confirm-remove"
          onClick={() => { write((gym, now) => removeItem(gym, item.id, now)); close(); }}>{T("Remove item", "Удалить")}</button>
        <button type="button" className="fit-button quiet" onClick={() => setConfirm(false)}>{T("Keep", "Оставить")}</button>
      </div> : <div className="fit-gym-actions">
        <button className="fit-button" type="submit" data-testid="item-save" disabled={!item.name.trim()}>{T("Save item", "Сохранить")}</button>
        <button className="fit-button quiet" type="button" onClick={() => close()}>{T("Cancel", "Отмена")}</button>
        {editing && <button className="fit-gym-link" type="button" data-testid="item-remove" onClick={() => setConfirm(true)}>{T("Remove", "Удалить")}</button>}
      </div>}
    </form>
  );
}

const PREVIEW = 4;

export function Inventory(props: Props) {
  const { lang, gym, catalog, canWrite } = props;
  const T = tr(lang);
  const items = inventoryItems(gym);
  const [draft, setDraft] = useState<GymItem | null>(null);
  const [filter, setFilter] = useState<Status | "all">("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const matching = items.filter(i => (filter === "all" || filter === i.confidence)
    && [i.name, i.source, ...i.exerciseIds.map(id => exerciseName(catalog, id, lang)),
      ...pendingChecks(i).map(c => exerciseName(catalog, c.exerciseId, lang))]
      .some(text => text?.toLowerCase().includes(query.trim().toLowerCase())));
  const limited = !expanded && !query.trim() && filter === "all";
  const visible = limited ? matching.slice(0, PREVIEW) : matching;
  const photos = items.some(item => item.id.startsWith("note:"));
  const counts = CONFIDENCE.map(value => ({ value, count: items.filter(i => i.confidence === value).length }));
  return (
    <section className="fit-gym-block finv" data-testid="gym-inventory" aria-labelledby="finv-heading">
      <div className="finv-heading">
        <h3 id="finv-heading">{T("Inventory", "Оборудование")} <span className="fit-num">{items.length}</span></h3>
        {canWrite && !draft && <button type="button" className="fit-button quiet" data-testid="inventory-add"
          onClick={() => setDraft({ id: newId(), name: "", confidence: "unknown", exerciseIds: [] })}>
          {T("+ Add item", "+ Добавить")}
        </button>}
      </div>
      {photos ? <p className="fit-gym-hint">{T(
        "Photos and tours show what was visible at the time. Counts are minimums. Unseen equipment stays unverified.",
        "Фото и туры показывают, что было видно на момент съёмки. Указан видимый минимум. Остальное не проверено.")}</p>
        : !items.length && <p className="fit-gym-hint">{T("Add any equipment, including items outside your program. Leave uncertain counts blank.",
          "Добавьте любое оборудование, даже если оно не входит в программу. Неизвестное количество можно не указывать.")}</p>}
      {draft && canWrite ? <ItemForm {...props} initial={draft} editing={items.some(i => i.id === draft.id)}
        close={saved => {
          if (saved) { setQuery(""); setFilter("all"); }
          setDraft(null);
        }} /> : items.length > 0 && <>
        <div className="finv-filters">
          <input className="fit-gym-search" type="search" data-testid="inventory-search" value={query}
            placeholder={T("Search inventory", "Поиск в списке")} aria-label={T("Search inventory", "Поиск в списке")}
            onChange={e => setQuery(e.target.value)} />
          <select value={filter} aria-label={T("Filter by confidence", "По уверенности")} data-testid="inventory-filter"
            onChange={e => setFilter(e.target.value as Status | "all")}>
            <option value="all">{T("All items", "Все записи")}</option>
            {counts.map(({ value, count }) => <option key={value} value={value}>{statusName(lang, value)} · {count}</option>)}
          </select>
        </div>
        <ul className="fit-gym-rows">
          {visible.map(item => (
            <li className="finv-row" data-testid="inventory-item" data-confidence={item.confidence} key={item.id}>
              <div className="finv-info">
                <strong>{item.name}</strong>
                <div className="finv-meta">
                  <span className="finv-status">{statusName(lang, item.confidence)}</span>
                  <span>{countText(lang, item.visibleCount)}</span>
                  {isPhotoDumbbellSet(item) && <span>{T("Weight range unknown", "Диапазон весов неизвестен")}</span>}
                </div>
                {(item.source || item.id.startsWith("note:")) && <span className="finv-source">
                  {item.sourceUrl?.startsWith("https://")
                    ? <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">{item.source || T("Source", "Источник")}</a>
                    : item.source || T("Photo Notes", "Заметки о фото")}
                </span>}
                {item.caveat && <span className="finv-source">{item.caveat[lang]}</span>}
                {!!item.exerciseIds.length && <span className="finv-links">
                  → {item.exerciseIds.map(id => exerciseName(catalog, id, lang)).join(", ")}
                </span>}
                {pendingChecks(item).map(c => <span key={c.exerciseId} className="finv-source">
                  {exerciseName(catalog, c.exerciseId, lang)} · {c.reason[lang]}
                </span>)}
              </div>
              {canWrite && <button type="button" className="fit-gym-link" data-testid="item-edit"
                aria-label={T(`Edit ${item.name}`, `Изменить ${item.name}`)} onClick={() => setDraft(item)}>
                {T("Edit", "Изменить")}
              </button>}
            </li>
          ))}
        </ul>
        {!visible.length && <p className="fit-gym-hint">{T("No matching items.", "Совпадений нет.")}</p>}
        {matching.length > PREVIEW && !query.trim() && filter === "all" &&
          <button type="button" className="fit-button quiet" data-testid="inventory-expand" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>
            {expanded ? T("Show fewer", "Свернуть") : T(`Show all ${items.length} items`, `Показать все записи (${items.length})`)}
          </button>}
      </>}
    </section>
  );
}
