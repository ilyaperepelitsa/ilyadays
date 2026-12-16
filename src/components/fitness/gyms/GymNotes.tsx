import { useEffect, useRef, useState } from "react";
import type { Gym, Lang } from "@/lib/fitness/types";
import { setNotes } from "@/lib/fitness/gyms-core.mjs";
import { unreviewedAddition } from "@/lib/fitness/gym-sync.mjs";
import type { DraftProps } from "./GymConflicts";
import { type GymWrite, tr } from "./shared";

const SAVE_AFTER_MS = 800;

export function GymNotes({ lang, gym, canWrite, write, draft, edit }: DraftProps & {
  lang: Lang; gym: Gym; canWrite: boolean; write: GymWrite;
}) {
  const T = tr(lang);
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = draft?.notes;
  const stale = !!pending && pending.original !== (gym.notes ?? "");
  const duplicate = pending && unreviewedAddition(gym, { ...gym, notes: pending.text });
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  // An unmounted or restored editor must never write its draft behind the user's back.
  useEffect(() => cancel, []);
  const discard = () => {
    cancel();
    setFailed(false);
    edit({ notes: undefined });
  };
  const save = (change: NonNullable<typeof pending>) => {
    cancel();
    let identical = false;
    const saved = write((latest, now) => {
      if ((latest.notes ?? "") !== change.original) return latest;
      const next = setNotes(latest, change.text, now);
      identical = next === latest;
      return next;
    });
    if (saved || identical) discard();
    else setFailed(true);
  };
  if (!canWrite && !gym.notes) return null;
  return (
    <section className="fit-gym-block" aria-labelledby="fit-gym-notes">
      <h3 id="fit-gym-notes">{T("Notes", "Заметки")}</h3>
      {!canWrite ? <p className="fit-gym-notes-text">{gym.notes}</p> : <>
        {stale && <div role="alert" data-testid="notes-conflict">
          <p>{T("Notes changed elsewhere. Your draft is below. Copy it before using the latest version.",
            "Заметки изменены в другом окне. Скопируйте свой черновик перед загрузкой последней версии.")}</p>
          <p className="fit-gym-notes-text">{gym.notes || T("Notes cleared", "Заметки очищены")}</p>
        </div>}
        <textarea className="fit-gym-notes" rows={3} maxLength={2000}
          value={pending?.text ?? gym.notes ?? ""}
          placeholder={T("Opening hours, machines that are often busy, where the 2.5 kg add-on weights are…", "Часы работы, какие тренажёры часто заняты, где лежат довески по 2,5 кг…")}
          aria-labelledby="fit-gym-notes" data-testid="gym-notes"
          onChange={e => {
            const change = { original: pending?.original ?? gym.notes ?? "", text: e.target.value };
            cancel();
            edit({ notes: change });
            if (!stale) timer.current = setTimeout(() => save(change), SAVE_AFTER_MS);
          }}
          onBlur={() => { if (timer.current && pending && !stale) save(pending); }}
        />
        {pending && <div className="fit-gym-actions">
          {duplicate && !stale ? <p role="alert">{T("These Notes would list the same equipment twice. Your draft is here. Review the inventory before saving.",
            "Заметки могут создать повторную запись. Черновик сохранён. Проверьте список оборудования.")}</p>
            : failed && !stale && <p role="alert">{T("Couldn’t save. Your draft is here.", "Не удалось сохранить. Черновик здесь.")}</p>}
          {!stale && <button type="button" className="fit-button quiet" data-testid="notes-save" onClick={() => save(pending)}>
            {T("Save notes", "Сохранить заметки")}</button>}
          <button type="button" className="fit-gym-link" data-testid="notes-discard" onPointerDown={cancel} onClick={discard}>
            {T("Discard draft", "Удалить черновик")}</button>
        </div>}
      </>}
    </section>
  );
}
