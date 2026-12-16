import { useEffect, useRef, useState } from "react";
import type { GymItem, Lang } from "@/lib/fitness/types";
import { EQUIPMENT_GROUPS, supportedExercises, unlinkExercise } from "@/lib/fitness/equipment-categories.mjs";
import { displayCategory, suggestedCategory } from "@/lib/fitness/legacy-equipment.mjs";
import { CONFIDENCE, inventoryItems, isPhotoDumbbellSet, pendingChecks } from "@/lib/fitness/gym-inventory.mjs";
import { changeItem, reviewCandidates, reviewedObservations, sameValue } from "@/lib/fitness/gym-sync.mjs";
import { reviewInventoryFile } from "@/lib/fitness/gym-import.mjs";
import { useFitness } from "../Provider";
import { newId } from "@/lib/fitness/gyms-core.mjs";
import { exerciseName, type SectionProps, tr } from "./shared";
import type { DraftProps } from "./GymConflicts";

type Props = Omit<SectionProps, "plan">;
type Status = GymItem["confidence"];

function CategoryOptions({ lang, query = "", selected }: { lang: Lang; query?: string; selected?: string }) {
  const words = query.toLowerCase().split(/\s+/);
  return EQUIPMENT_GROUPS.map(group => {
    const choices = group.entries.filter(c => c.id === selected ||
      words.every(word => [c.name.en, c.name.ru, group.name[lang]].some(label => label.toLowerCase().includes(word))));
    return choices.length > 0 && (
      <optgroup key={group.name.en} label={group.name[lang]}>
        {choices.map(c => <option key={c.id} value={c.id}>{c.name[lang]}</option>)}
      </optgroup>
    );
  });
}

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

function ItemForm({ lang, catalog, gym, write, initial, editing, close, value: item, edit }: Props & Pick<DraftProps, "edit"> & {
  initial: GymItem; editing: boolean; value: GymItem; close: (saved?: boolean) => void;
}) {
  const T = tr(lang);
  const [search, setSearch] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [retry, setRetry] = useState(false);
  const [saving, setSaving] = useState(false);
  const original = editing ? initial : undefined;
  const imported = !editing && initial.id.startsWith("import:");
  const candidates = reviewCandidates(gym, item);
  const [approval, approve] = useState<{ item: GymItem; candidates: GymItem[] }>();
  const distinct = !imported && sameValue(approval, { item, candidates });
  const blocked = candidates.length > 0 && !distinct;
  const current = inventoryItems(gym).find(i => i.id === initial.id);
  const stale = !sameValue(original, current);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.scrollIntoView({ block: "nearest" }); }, []);
  const nameOf = (id: string) => exerciseName(catalog, id, lang);
  const category = displayCategory(item);
  const suggestion = suggestedCategory(item);
  const supported = supportedExercises(item);
  const valid = !!category || !!item.name.trim();
  const options = catalog.exercises.map(e => ({ id: e.id, name: nameOf(e.id) }))
    .filter(e => !supported.includes(e.id)).sort((a, b) => a.name.localeCompare(b.name, lang));
  const update = (patch: Partial<GymItem>) => edit({ inventory: { initial, editing, value: { ...item, ...patch } } });
  function submit(after?: GymItem) {
    if (stale || saving || (after && blocked) || (imported && !sameValue(item, initial))) return;
    const proposed = after && distinct && candidates.length
      ? { ...after, distinctFrom: candidates.map(i => i.id) } : after;
    const apply = () => {
      if (!form.current) return;
      if (write((latest, now) => (!editing || distinct) && !sameValue(reviewedObservations(latest), reviewedObservations(gym))
        ? latest : changeItem(latest, original, proposed, now))) close(!!after);
      else setRetry(true);
    };
    if (!navigator.locks) return apply();
    // Getting even an uncontended Web Lock crosses a browser task boundary. Keep the
    // editor mounted until the local save finishes, including on a quick reload.
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    const blockNavigation = (event: MouseEvent) => { event.preventDefault(); event.stopImmediatePropagation(); };
    setSaving(true);
    window.addEventListener("beforeunload", warn);
    window.addEventListener("click", blockNavigation, true);
    void navigator.locks.request("fitness-inventory", { ifAvailable: true }, lock => {
      if (lock) apply();
      else setRetry(true);
    }).catch(() => setRetry(true)).finally(() => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("click", blockNavigation, true);
      setSaving(false);
    });
  }
  return (
    <form className="fit-gym-form finv-form" ref={form} data-testid="item-form" aria-busy={saving} inert={saving} onSubmit={event => {
      event.preventDefault();
      if (confirm || !valid) return;
      submit(item);
    }}>
      <h4>{editing ? T("Edit equipment", "Изменить оборудование") : T("New equipment", "Новое оборудование")}</h4>
      {saving && <p role="status">{T("Saving…", "Сохранение…")}</p>}
      {stale ? <div role="alert" data-testid="item-conflict">
        <p>{current ? T("This item changed elsewhere. Copy your draft before reopening the latest version.",
          "Запись изменена в другом окне. Скопируйте черновик, прежде чем снова открыть запись.")
          : T("This item was removed elsewhere. You can still copy your draft.",
            "Запись удалена в другом окне. Вы всё ещё можете скопировать черновик.")}</p>
        {current && <p className="fit-gym-hint">{[current.name, displayCategory(current)?.name[lang],
          current.source, countText(lang, current.visibleCount), statusName(lang, current.confidence),
          ...supportedExercises(current).map(nameOf)].filter(Boolean).join(" · ")}</p>}
        <button type="button" className="fit-button quiet" data-testid="item-discard" onClick={() => close()}>
          {T("Discard draft", "Удалить черновик")}
        </button>
      </div> : retry && <p role="alert">{T("Couldn’t save. Your draft is here. Try again.", "Не удалось сохранить. Черновик здесь. Попробуйте ещё раз.")}</p>}
      {imported && <p className="fit-gym-hint">{T(`Review one addition to ${gym.name}. No exercises will be linked.`,
        `Проверьте запись для зала «${gym.name}». Упражнения не будут добавлены.`)}</p>}
      <fieldset disabled={imported} className="finv-inputs">
      <input type="search" data-testid="category-search" className="fit-gym-search" value={search}
        placeholder={T("Search categories", "Найти категорию")} aria-label={T("Search categories", "Найти категорию")}
        onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} />
      <label className="fit-gym-field">
        <span>{T("Equipment category", "Категория оборудования")}</span>
        <select data-testid="item-category" value={category?.id ?? ""}
          onChange={e => {
            update({ categoryId: e.target.value || undefined, leaveUnclassified: !e.target.value || undefined });
            setSearch("");
          }}>
          <option value="">{T("Unclassified", "Без категории")}</option>
          <CategoryOptions lang={lang} query={search} selected={category?.id} />
        </select>
      </label>
      {suggestion ? <div className="fit-gym-actions" data-testid="category-suggestion">
        <p className="fit-gym-hint">{T(`Suggested from evidence · ${suggestion.name.en}`, `По имеющимся данным · ${suggestion.name.ru}`)}</p>
        <button type="button" className="fit-button quiet" data-testid="item-accept-category"
          onClick={() => update({ categoryId: suggestion.id })}>
          {T("Use this category", "Выбрать категорию")}
        </button>
      </div> : category ? <p className="fit-gym-hint" aria-live="polite">
        <strong>{category.name[lang]}</strong>
        {category.exerciseIds.length > 0 && T(" · Verify the full setup before confirming.", " · Проверьте всю комплектацию перед подтверждением.")}
      </p> : <p className="fit-gym-hint">{T("Choose only a setup you can identify. Model names never add exercise links.",
        "Выберите только известную комплектацию. Название модели не добавляет связи с упражнениями.")}</p>}
      <label className="fit-gym-field">
        <span>{T("Observed name or model", "Название или модель")}</span>
        <input data-testid="item-name" value={item.name} required={!category} maxLength={160}
          placeholder={category ? T("Optional", "Необязательно") : T("e.g. Ski trainer", "Например, лыжный тренажёр")}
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
        <span>{T("Exercise links", "Связанные упражнения")}</span>
        <select data-testid="item-exercise" value="" onChange={e => {
          if (e.target.value) update({ exerciseIds: [...item.exerciseIds, e.target.value] });
        }}>
          <option value="">{T("Link an exercise…", "Связать с упражнением…")}</option>
          {options.map(e => <option value={e.id} key={e.id}>{e.name}</option>)}
        </select>
      </label>
      {category && !category.exerciseIds.length && <p className="fit-gym-hint">
        {T("This category alone confirms no exercises. Link only verified setups.",
          "Категория сама по себе не подтверждает упражнения. Добавляйте только проверенные связи.")}
      </p>}
      {!!supported.length && <div className="fit-gym-actions">
        {supported.map(id => (
          <button key={id} type="button" className="fit-button quiet" data-testid="item-unlink"
            aria-label={T(`Unlink ${nameOf(id)}`, `Отвязать ${nameOf(id)}`)}
            onClick={() => update(unlinkExercise(item, id))}>
            {nameOf(id)}{!item.exerciseIds.includes(id) && T(" · category", " · категория")} ×
          </button>
        ))}
      </div>}
      </fieldset>
      {candidates.length > 0 && <div className="fit-note" data-testid="item-similar">
        <strong>{T("Check existing equipment", "Проверьте похожее оборудование")}</strong>
        <ul>{candidates.map(other => <li key={other.id}>
          {other.name || displayCategory(other)?.name[lang]} · {countText(lang, other.visibleCount)}
          {other.source && <small> · {other.source}</small>}
        </li>)}</ul>
        {imported ? T("Import stopped. Review the existing entry.", "Импорт остановлен. Проверьте существующую запись.") :
          <label className="finv-multiple"><input type="checkbox" checked={distinct} data-testid="item-distinct"
            onChange={e => approve(e.target.checked ? { item, candidates } : undefined)} />
            {T("I checked. This is separate equipment.", "Я проверил, это другое оборудование.")}
          </label>}
      </div>}
      <p className="fit-gym-hint">{T("Only confirmed items count toward linked exercises. Your exercise marks take priority.",
        "Учитываются только подтверждённые предметы. Ваши отметки у упражнений имеют приоритет.")}</p>
      {confirm ? <div className="fit-gym-actions">
        <p className="fit-gym-hint">{T("Remove this entry? Your Notes will stay intact.", "Удалить запись? Заметки сохранятся.")}</p>
        <button type="button" className="fit-button" data-testid="item-confirm-remove"
          disabled={stale} onClick={() => submit()}>{T("Remove item", "Удалить")}</button>
        <button type="button" className="fit-button quiet" onClick={() => setConfirm(false)}>{T("Keep", "Оставить")}</button>
      </div> : <div className="fit-gym-actions">
        <button className="fit-button" type="submit" data-testid="item-save" disabled={!valid || stale || blocked}>{T("Save item", "Сохранить")}</button>
        <button className="fit-button quiet" type="button" onClick={() => close()}>{T("Cancel", "Отмена")}</button>
        {editing && <button className="fit-gym-link" type="button" data-testid="item-remove" disabled={stale} onClick={() => setConfirm(true)}>{T("Remove", "Удалить")}</button>}
      </div>}
    </form>
  );
}

const PREVIEW = 4;

function ImportItem({ gym, lang, begin }: Pick<Props, "gym" | "lang"> & { begin: (item: GymItem) => void }) {
  const T = tr(lang);
  const [file, setFile] = useState<string>();
  const sequence = useRef(0);
  const result = file === undefined ? null : reviewInventoryFile(file, gym);
  return <details className="finv-import">
    <summary>{T("Review an inventory file", "Проверить файл оборудования")}</summary>
    <p className="fit-gym-hint">{T("Choose one JSON observation for this gym. Review it before saving. Existing equipment stays unchanged.",
      "Выберите файл JSON с одной записью для этого зала. Проверьте её перед сохранением. Остальные записи не изменятся.")}</p>
    <input type="file" accept=".json,application/json" data-testid="inventory-file"
      aria-label={T("Inventory file", "Файл оборудования")} onChange={async e => {
        const current = ++sequence.current;
        const selected = e.target.files?.[0];
        setFile(undefined);
        if (!selected) return;
        let value = "";
        try { if (selected.size <= 8192) value = await selected.text(); } catch { /* Report invalid below. */ }
        if (sequence.current === current) setFile(value);
      }} />
    {result && (result.candidate
      ? <button type="button" className="fit-button quiet" data-testid="inventory-preview"
          onClick={() => begin(result.candidate)}>{T("Review addition", "Проверить запись")}</button>
      : <p role="status" data-testid="inventory-file-result">{result.status === "present"
        ? T("Already listed. Nothing to add.", "Уже есть в списке.")
        : result.status === "collision"
          ? T("Possible duplicate. Check existing equipment before adding a separate item.", "Возможен повтор. Проверьте список перед добавлением отдельной записи.")
          : result.status === "gym" ? T("This file is for another gym.", "Файл относится к другому залу.")
            : T("Invalid file. Use a single observation in a category without exercise links.",
              "Неверный файл. Нужна одна запись в категории без связей с упражнениями.")}</p>)}
  </details>;
}

export function Inventory(props: Props & DraftProps) {
  const { lang, gym, catalog, canWrite } = props;
  const { mode, online, pending, lastError, snapshot, store } = useFitness();
  const [submitted, setSubmitted] = useState<{ item: GymItem; operation: string }>();
  const receipt = store.gymWriteState(gym.id);
  const T = tr(lang);
  const items = inventoryItems(gym);
  const draft = props.draft?.inventory;
  const begin = (initial: GymItem, editing: boolean) => {
    props.edit({ inventory: { initial, editing, value: initial } });
  };
  const [filter, setFilter] = useState<Status | "all">("all");
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const matching = items.filter(i => (filter === "all" || filter === i.confidence)
    && (category === "all" || (displayCategory(i)?.id ?? "") === category)
    && [i.name, displayCategory(i)?.name[lang], i.source, ...supportedExercises(i).map(id => exerciseName(catalog, id, lang)),
      ...pendingChecks(i).map(c => exerciseName(catalog, c.exerciseId, lang))]
      .some(text => text?.toLowerCase().includes(query.trim().toLowerCase())));
  const canLimit = !query.trim() && filter === "all" && category === "all";
  const limited = !expanded && canLimit;
  const visible = limited ? matching.slice(0, PREVIEW) : matching;
  const photos = items.some(item => item.id.startsWith("note:"));
  const counts = CONFIDENCE.map(value => ({ value, count: items.filter(i => i.confidence === value).length }));
  return (
    <section className="fit-gym-block finv" data-testid="gym-inventory" aria-labelledby="finv-heading">
      <div className="finv-heading">
        <h3 id="finv-heading">{T("Inventory", "Оборудование")} <span className="fit-num">{items.length}</span></h3>
        {canWrite && !draft && <button type="button" className="fit-button quiet" data-testid="inventory-add"
          onClick={() => begin({ id: newId(), name: "", confidence: "unknown", exerciseIds: [] }, false)}>
          {T("+ Add item", "+ Добавить")}
        </button>}
      </div>
      {canWrite && !props.draft && mode === "synced" && online && !pending && !lastError &&
        Object.values(snapshot.gyms).filter(g => g.name === gym.name).length === 1 &&
        <ImportItem gym={gym} lang={lang} begin={value => {
          if (!store.getSnapshot().pending && !store.gymConflicts().length) begin(value, false);
        }} />}
      {submitted && mode === "synced" && !draft && <p role="status" data-testid="inventory-receipt">
        {receipt?.operation === submitted.operation && !receipt.verified
          ? T("Saved in this browser. Waiting for server verification.", "Сохранено в браузере. Ожидается проверка сервера.")
          : receipt?.verified && receipt.operation === submitted.operation && sameValue(submitted.item, items.find(i => i.id === submitted.item.id)) ?
            T("Equipment verified on the server.", "Запись проверена на сервере.") :
            T("Check the current list. This save has no matching receipt.", "Проверьте список. Нет подтверждения этой записи.")}
      </p>}
      {photos ? <p className="fit-gym-hint">{T(
        "Photos and tours show what was visible at the time. Counts are minimums. Unseen equipment stays unverified.",
        "Фото и туры показывают, что было видно на момент съёмки. Указан видимый минимум. Остальное не проверено.")}</p>
        : !items.length && <p className="fit-gym-hint">{T("Add any equipment, including items outside your program. Leave uncertain counts blank.",
          "Добавьте любое оборудование, даже если оно не входит в программу. Неизвестное количество можно не указывать.")}</p>}
      {draft && canWrite ? <ItemForm {...props} {...draft}
        close={saved => {
          const item = saved && store.getSnapshot().gyms[gym.id]?.inventory?.find(i => i.id === draft.value.id);
          const operation = store.gymWriteState(gym.id)?.operation;
          setSubmitted(item && operation ? { item, operation } : undefined);
          if (saved) { setQuery(""); setFilter("all"); setCategory("all"); }
          props.edit({ inventory: undefined });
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
        <select data-testid="inventory-category" aria-label={T("Filter by category", "Фильтр по категории")}
          value={category} onChange={e => setCategory(e.target.value)}>
          <option value="all">{T("All categories", "Все категории")}</option>
          <option value="">{T("Unclassified", "Без категории")}</option>
          <CategoryOptions lang={lang} />
        </select>
        <ul className="fit-gym-rows">
          {visible.map(item => {
            const label = displayCategory(item)?.name[lang];
            const supported = supportedExercises(item);
            return (
              <li className="finv-row" data-testid="inventory-item" data-confidence={item.confidence} key={item.id}>
                <div className="finv-info">
                  <strong>{label || item.name}</strong>
                  {label && item.name && label.toLowerCase() !== item.name.toLowerCase() && <span className="finv-source">{item.name}</span>}
                  <div className="finv-meta">
                    {label && !item.categoryId && <span className="finv-links" data-testid="suggested-category">{T("Suggested category", "Предложенная категория")}</span>}
                    {!label && <span>{T("Unclassified", "Без категории")}</span>}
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
                  {!!supported.length && <span className="finv-links">
                    → {supported.map(id => exerciseName(catalog, id, lang)).join(", ")}
                  </span>}
                  {pendingChecks(item).map(c => <span key={c.exerciseId} className="finv-source">
                    {exerciseName(catalog, c.exerciseId, lang)} · {c.reason[lang]}
                  </span>)}
                </div>
                {canWrite && <button type="button" className="fit-gym-link" data-testid="item-edit"
                  aria-label={T(`Edit ${item.name || label}`, `Изменить ${item.name || label}`)} onClick={() => begin(item, true)}>
                  {T("Edit", "Изменить")}
                </button>}
              </li>
            );
          })}
        </ul>
        {!visible.length && <p className="fit-gym-hint">{T("No matching items.", "Совпадений нет.")}</p>}
        {matching.length > PREVIEW && canLimit &&
          <button type="button" className="fit-button quiet" data-testid="inventory-expand" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>
            {expanded ? T("Show fewer", "Свернуть") : T(`Show all ${items.length} items`, `Показать все записи (${items.length})`)}
          </button>}
      </>}
    </section>
  );
}
