"use client";
/**
 * Pick any exercise from its moving picture: search, muscle groups, the ones trained before first. Used to add an
 * exercise to the running workout and to a past one. The caller passes trimmed rows, so it brings no catalog.
 * Test hooks: picker-search, picker-option (+ data-exercise-id).
 */
import { useId, useMemo, useState } from "react";
import type { Equipment, Lang, Text2 } from "@/lib/fitness/types";
import { pick, t2 } from "@/lib/fitness/i18n";
import { equipmentLabel, searchItems } from "@/lib/fitness/catalog-core.mjs";
import { exerciseStill } from "@/lib/fitness/videos.mjs";
import { ExerciseCardLoop } from "./ExerciseVideo";

export type PickerItem = { id: string; name: Text2; aka: string[]; equipment?: string; groups: string[] };

export function ExercisePicker({ lang, items, groups, recent, exclude, onPick }: {
  lang: Lang;
  items: PickerItem[];
  groups: { id: string; name: Text2 }[];
  /** Exercises trained before, latest first */
  recent: string[];
  exclude?: ReadonlySet<string>;
  onPick: (exerciseId: string) => void;
}) {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<string | null>(null);
  const list = useMemo(() => {
    const known = recent.flatMap(id => items.find(e => e.id === id) ?? []);
    const first = new Set(recent);
    const all = query.trim() ? searchItems(items, query, lang) : [...known, ...items.filter(e => !first.has(e.id))];
    return all.filter(e => !exclude?.has(e.id) && (!group || e.groups.includes(group)));
  }, [items, query, group, recent, exclude, lang]);
  return <>
    <div className="trk-picker-tools">
      <label htmlFor={searchId} className="sr-only">{pick(lang, "Search exercises", "Поиск упражнения")}</label>
      <input id={searchId} type="search" className="trk-picker-search" data-testid="picker-search" value={query} autoComplete="off" enterKeyHint="search"
        placeholder={pick(lang, "Search: curl, abs, Hammer Strength…", "Поиск: бицепс, пресс, Hammer Strength…")} onChange={e => setQuery(e.target.value)} />
      <div className="trk-picker-groups" role="group" aria-label={pick(lang, "Muscle group", "Группа мышц")}>
        {groups.filter(g => items.some(e => e.groups.includes(g.id))).map(g => <button type="button" className="trk-chip" key={g.id} aria-pressed={group === g.id}
          onClick={() => setGroup(group === g.id ? null : g.id)}>{t2(lang, g.name)}</button>)}
      </div>
    </div>
    {list.length ? <ul className="trk-options trk-pictures">
      {list.map(e => <li key={e.id}>
        <button type="button" className="trk-option" data-testid="picker-option" data-exercise-id={e.id} onClick={() => onPick(e.id)}>
          <ExerciseCardLoop id={e.id} still={exerciseStill(e.id) ?? ""} />
          <span className="trk-option-name">{t2(lang, e.name)}</span>
          <span className="trk-option-meta">{equipmentLabel(e.equipment as Equipment, lang)}{recent.includes(e.id) && pick(lang, " · done before", " · уже делали")}</span>
        </button>
      </li>)}
    </ul> : <p className="fit-muted">{pick(lang, "Nothing found. Try another word or clear the muscle group.", "Ничего не найдено. Попробуйте другое слово или снимите группу мышц.")}</p>}
  </>;
}
