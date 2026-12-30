"use client";
/** Write down an exercise that was done in a past workout but never logged: pick it, then enter its sets. */
import { useId, useMemo, useState } from "react";
import type { Lang } from "@/lib/fitness/types";
import { kgLabel, pick } from "@/lib/fitness/i18n";
import { Sheet } from "../train/Sheet";
import { ExercisePicker } from "../ExercisePicker";
import type { ProgressCatalog, ProgressGroup } from "./types";
import { exerciseName } from "./shared";

type Draft = { kg: string; reps: string };
const number = (text: string) => (text.trim() ? Number(text.replace(",", ".")) : NaN);

export function LateSets({ lang, title, catalog, groups, recent, lastOf, onSave, onClose }: {
  lang: Lang;
  /** The workout, as its log names it */
  title: string;
  catalog: ProgressCatalog;
  groups: ProgressGroup[];
  recent: string[];
  /** The latest set of an exercise, to start from */
  lastOf: (id: string) => { kg: number; reps: number } | null;
  onSave: (exerciseId: string, rows: { kg: number; reps: number }[]) => boolean;
  onClose: () => void;
}) {
  const titleId = useId();
  const items = useMemo(() => Object.entries(catalog).map(([key, e]) => ({
    id: key, name: e.name, aka: e.aka ?? [], equipment: e.equipment, groups: Object.keys(e.groups).filter(g => e.groups[g] >= 1),
  })), [catalog]);
  const [id, setId] = useState<string | null>(null);
  const [rows, setRows] = useState<Draft[]>([]);
  const [failed, setFailed] = useState(false);
  const exercise = id ? catalog[id] : null;
  const unit = exercise?.unit === "seconds" ? pick(lang, "Seconds", "Секунды") : exercise?.unit === "meters" ? pick(lang, "Metres", "Метры") : pick(lang, "Reps", "Повторы");
  // an empty weight is no added weight: push-ups, sit-ups
  const values = rows.map(r => ({ kg: r.kg.trim() ? number(r.kg) : 0, reps: Math.round(number(r.reps)) }));
  const ready = values.length > 0 && values.every(v => v.kg >= 0 && v.kg < 1000 && v.reps > 0 && v.reps < 500);
  const edit = (i: number, patch: Partial<Draft>) => setRows(list => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Sheet open onClose={onClose} labelledBy={titleId} className="trk-swap">
      <h2 id={titleId} className="trk-sheet-title" tabIndex={-1}>
        {id ? exerciseName(catalog, id, lang) : pick(lang, "What else did you do?", "Что ещё вы делали?")}
      </h2>
      <p className="fit-muted trk-sheet-lede">{title}</p>
      {!id ? <ExercisePicker lang={lang} items={items} groups={groups} recent={recent} onPick={next => {
        const last = lastOf(next);
        setRows([{ kg: last?.kg ? String(last.kg) : "", reps: last ? String(last.reps) : "" }]);
        setId(next);
      }} /> : (
        <form id="late-sets" className="fitp-late" onSubmit={e => {
          e.preventDefault();
          if (ready && onSave(id, values)) onClose();
          else setFailed(true);
        }}>
          {rows.map((r, i) => (
            <fieldset key={i}>
              <legend>{pick(lang, `Set ${i + 1}`, `Подход ${i + 1}`)}</legend>
              <label>{exercise?.assistance ? pick(lang, "Assist", "Помощь") : pick(lang, "Weight", "Вес")}, {kgLabel(lang)}
                <input inputMode="decimal" data-testid="late-kg" value={r.kg} placeholder="0" onChange={e => edit(i, { kg: e.target.value })} /></label>
              <label>{unit}
                <input inputMode="numeric" data-testid="late-reps" value={r.reps} placeholder="—" onChange={e => edit(i, { reps: e.target.value })} /></label>
              <button type="button" className="fit-button quiet" disabled={rows.length < 2} aria-label={pick(lang, `Remove set ${i + 1}`, `Убрать подход ${i + 1}`)}
                onClick={() => setRows(list => list.filter((_, j) => j !== i))}>×</button>
            </fieldset>
          ))}
          <button type="button" className="fit-button quiet" data-testid="late-add-set" disabled={rows.length >= 12} onClick={() => setRows(list => [...list, { ...list[list.length - 1] }])}>
            + {pick(lang, "Same again", "Ещё такой же")}
          </button>
          <p className="fit-muted">{pick(lang, "Leave the weight empty for body weight. These sets count in your history and volume. Your next targets stay the same.",
            "Без отягощения оставьте вес пустым. Подходы войдут в историю и объём. Цели на следующий раз не изменятся.")}</p>
          {failed && !ready && <p role="alert" className="fit-note warn">{pick(lang, "Enter the repetitions of every set.", "Укажите повторы в каждом подходе.")}</p>}
        </form>
      )}
      <div className="trk-sheet-actions">
        <button type="button" className="fit-button quiet" onClick={id ? () => { setId(null); setFailed(false); } : onClose}>{id ? pick(lang, "Back", "Назад") : pick(lang, "Cancel", "Отмена")}</button>
        {id && <button type="submit" form="late-sets" className="fit-button" data-testid="late-save">{pick(lang, "Save", "Сохранить")}</button>}
      </div>
    </Sheet>
  );
}
