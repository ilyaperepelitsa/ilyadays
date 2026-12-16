import { useCallback, useEffect, useRef, useState } from "react";
import type { FitnessStore, Gym, GymConflict, GymItem, Lang } from "@/lib/fitness/types";
import { tr } from "./shared";

export type Draft = {
  name: string;
  inventory?: { initial: GymItem; editing: boolean; value: GymItem };
  notes?: { original: string; text: string };
  rename?: { original: string; text: string };
};
export type DraftProps = { draft?: Draft; edit: (patch: Partial<Draft>) => void };
type Drafts = Record<string, Draft>;

// One tab and account only. This is separate from both the synced gym and its
// upload queue. Restoring a draft never starts autosave or recreates a gym.
export function useGymDrafts(scope: string | null) {
  const [drafts, setDrafts] = useState<Drafts>(() => {
    if (!scope) return {};
    try {
      const parsed = JSON.parse(sessionStorage.getItem(scope) ?? "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
  });
  const latest = useRef(drafts);
  const [volatile, setVolatile] = useState(false);
  const update = useCallback((id: string, name: string, patch: Partial<Draft>) => {
    if (!scope) return;
    const entry = { ...latest.current[id], name, ...patch };
    const next = { ...latest.current };
    if (entry.inventory || entry.notes || entry.rename) next[id] = entry;
    else delete next[id];
    latest.current = next;
    setDrafts(next);
    try {
      if (Object.keys(next).length) sessionStorage.setItem(scope, JSON.stringify(next));
      else sessionStorage.removeItem(scope);
      setVolatile(false);
    } catch { setVolatile(true); }
  }, [scope]);
  useEffect(() => {
    if (!volatile) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [volatile]);
  return { drafts, volatile, update };
}

function Copy({ title, value }: { title: string; value: unknown }) {
  return <label className="fit-gym-field">
    <span>{title}</span>
    <textarea className="fit-gym-notes" readOnly rows={5} value={JSON.stringify(value, null, 2)} onFocus={e => e.target.select()} />
  </label>;
}

function Review({ conflict, lang, store }: { conflict: GymConflict; lang: Lang; store: FitnessStore }) {
  const T = tr(lang);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const deleted = T("Deleted", "Удалено");
  return <section className="fit-card fit-gym-block" data-testid="gym-sync-conflict">
    <h3>{conflict.local?.name ?? conflict.remote?.name ?? conflict.base?.name ?? conflict.id}</h3>
    {conflict.reason === "inventory" && <p>{T("Inventory changed during the addition. Check for the same equipment under a different name before adding another item.",
      "Список изменился при добавлении. Проверьте, есть ли это оборудование под другим названием.")}</p>}
    {conflict.reason === "verification" && <p>{T("The server replied, but the saved copy did not match. Your submission is still here.",
      "Сервер ответил, но сохранённая версия не совпала. Ваша заявка осталась здесь.")}</p>}
    {conflict.reason === "rejected" && <p>{T("The server refused this change. Save a copy of the draft before correcting it.",
      "Сервер отклонил изменение. Скопируйте черновик перед исправлением.")}</p>}
    <p>{T("Sync paused for this gym. Copy any changes you want to keep, then use the server version and reapply them.",
      "Синхронизация зала приостановлена. Скопируйте нужные правки, загрузите серверную версию и внесите их заново.")}</p>
    <details>
      <summary>{T("Compare and resolve", "Сравнить и разрешить")}</summary>
      <Copy title={T("Local draft", "Черновик")} value={conflict.local ?? deleted} />
      <Copy title={T("Server at last check", "На сервере при проверке")} value={conflict.remote ?? deleted} />
      {conflict.sent !== undefined && <Copy title={T("Last submission", "Последняя отправка")} value={conflict.sent ?? deleted} />}
      {conflict.base && <Copy title={T("Original", "Исходная версия")} value={conflict.base} />}
      {failed && <p role="alert">{T("No draft was discarded. Check your connection and compare the latest copies again.",
        "Черновик сохранён. Проверьте соединение и сравните версии заново.")}</p>}
      {confirm && <p>{T("Discard the queued local change? This does not change the server.",
        "Отменить локальное изменение? Данные на сервере останутся без изменений.")}</p>}
      <div className="fit-gym-actions">
        {conflict.reason === "verification" && !confirm && <button type="button" className="fit-button"
          data-testid="gym-retry-verification" disabled={busy} onClick={() => setFailed(!store.retryGymVerification(conflict))}>
          {T("Recheck and retry if unchanged", "Проверить и повторить, если изменений нет")}
        </button>}
        <button type="button" className="fit-button" data-testid="gym-resolve" disabled={busy} onClick={async () => {
          if (!confirm) { setConfirm(true); return; }
          setBusy(true);
          const ok = await store.acceptRemoteGym(conflict);
          setFailed(!ok);
          setConfirm(false);
          setBusy(false);
        }}>{confirm ? T("Discard queued change", "Отменить изменение") : T("Use server version", "Загрузить с сервера")}</button>
        {confirm && <button type="button" className="fit-button quiet" disabled={busy} onClick={() => setConfirm(false)}>
          {T("Keep draft", "Оставить черновик")}</button>}
      </div>
    </details>
  </section>;
}

export function GymConflicts({ lang, store, gyms, state, select }: {
  lang: Lang; store: FitnessStore; gyms: Record<string, Gym>; state: ReturnType<typeof useGymDrafts>; select: (id: string) => void;
}) {
  const T = tr(lang);
  return <>
    {state.volatile && <p role="alert">{T("Browser storage is full or unavailable. Copy your draft before leaving.",
      "Хранилище недоступно. Скопируйте черновик перед выходом.")}</p>}
    {Object.entries(state.drafts).map(([id, entry]) => gyms[id] ?
      <button key={id} type="button" data-gym-draft="" className="fit-gym-link" onClick={() => select(id)}>
        {T("Unsaved draft", "Черновик")} · {entry.name}
      </button> : <section key={id} data-gym-draft="" data-testid="gym-orphan" className="fit-card fit-gym-block">
        <h3>{entry.name}</h3>
        <p>{T("The gym is no longer in this list. You can copy your unsaved changes here.",
          "Зала больше нет в списке. Здесь можно скопировать несохранённые изменения.")}</p>
        {entry.inventory && <Copy title={T("Equipment draft", "Черновик оборудования")} value={entry.inventory.value} />}
        {entry.notes && <Copy title={T("Notes draft", "Черновик заметок")} value={entry.notes.text} />}
        {entry.rename && <Copy title={T("New name", "Новое название")} value={entry.rename.text} />}
        <button type="button" className="fit-button quiet" onClick={() => state.update(id, entry.name, { notes: undefined, inventory: undefined, rename: undefined })}>
          {T("Discard draft", "Удалить черновик")}</button>
      </section>)}
    {store.gymConflicts().map(c => <Review key={c.token + c.stamp} conflict={c} lang={lang} store={store} />)}
  </>;
}
