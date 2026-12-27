import { useRef, useState } from "react";
import { pick } from "@/lib/fitness/i18n";
import { isSyncedStore } from "@/lib/fitness/store";
import { REST_LIMITS, restLimit } from "@/lib/fitness/tracker.mjs";
import type { Lang } from "@/lib/fitness/types";
import { useFitness } from "./Provider";
import { useStoreStatus } from "./ModeNote";
import { useSettled } from "./train/hooks";

function restLabel(lang: Lang, seconds?: number) {
  return seconds ? pick(lang, `Up to ${seconds} s`, `До ${seconds} с`) : pick(lang, "Program", "По программе");
}

/** A separate, explicit save. Never submit a profile/program draft just to change rest. */
export function RestPreference({ lang, rests }: { lang: Lang; rests?: number[] }) {
  const { canWrite, restLimitSec, mode, accountEpoch } = useFitness();
  const summary = useRef<HTMLElement>(null);
  const limit = restLimit(restLimitSec);
  if (!canWrite) return null;
  const range = rests?.length && !limit ? [...new Set([Math.min(...rests), Math.max(...rests)])].join("–") : null;
  function close() {
    summary.current?.closest("details")?.removeAttribute("open");
    summary.current?.focus();
  }
  return (
    <details className="fit-rest-settings" data-testid="rest-settings" onToggle={({ currentTarget }) => {
      if (!currentTarget.open) return;
      // The sticky Start bar can cover Apply when the controls wrap on a narrow phone.
      const bar = document.querySelector(".trk-bar") ?? document.querySelector(".fit-nav");
      const edge = bar && ["sticky", "fixed"].includes(getComputedStyle(bar).position)
        ? Math.min(bar.getBoundingClientRect().top, window.innerHeight) : window.innerHeight;
      if (currentTarget.getBoundingClientRect().bottom > edge) currentTarget.scrollIntoView({ block: "center" });
    }}>
      <summary ref={summary}>
        {pick(lang, "Rest between sets", "Отдых между подходами")}{" "}
        <strong>{restLabel(lang, limit)}{range ? ` · ${range} ${pick(lang, "s", "с")}` : ""}</strong>
      </summary>
      <RestEditor key={`${accountEpoch}:${mode}:${limit}`} lang={lang} limit={limit} onDone={close} />
    </details>
  );
}

function RestEditor({ lang, limit, onDone }: { lang: Lang; limit?: number; onDone: () => void }) {
  const { store, mode, auth, setTabRest } = useFitness();
  const status = useStoreStatus();
  const settled = useSettled();
  const [draft, setDraft] = useState(limit);
  const [failed, setFailed] = useState(false);
  const local = mode === "local";
  // Saving replaces the whole settings row. Wait for the profile pull
  // so that placeholder defaults cannot overwrite unrelated settings.
  const ready = local || (settled && !auth.loading && auth.user && status?.profile === "present" && status.userId === auth.user.id);

  function save() {
    if (local && store.mode() === "local") {
      setTabRest(draft);
      onDone();
      return;
    }
    const { settings, syncedAt } = store.getSnapshot();
    const live = isSyncedStore(store) ? store.getStatus() : null;
    if (!ready || local || !syncedAt || live?.mode !== "synced" || live.syncing || live.profile !== "present" ||
        !store.canWrite() || !auth.user || live.userId !== auth.user.id || !settings || restLimit(settings.restLimitSec) !== limit) {
      setFailed(true);
      return;
    }
    const next = { ...settings, updatedAt: new Date().toISOString() };
    if (draft) next.restLimitSec = draft;
    else delete next.restLimitSec;
    store.upsert("settings", next);
    onDone();
  }

  return (
    <>
      <p>{pick(lang, "New workouts use this limit for estimates and timers. Shorter rests stay shorter. Rest longer if needed.",
        "В новых тренировках лимит влияет на расчёт времени и таймер. Короткие паузы не удлиняются. При необходимости отдыхайте дольше.")}</p>
      <div>
        <span className="fit-rest-choice">
          <select aria-label={pick(lang, "Rest limit", "Лимит отдыха")} data-testid="rest-limit"
            value={draft ?? ""} onChange={e => setDraft(restLimit(Number(e.target.value)))}>
            <option value="">{restLabel(lang)}</option>
            {REST_LIMITS.map(s => <option key={s} value={s}>{restLabel(lang, s)}</option>)}
          </select>
        </span>
        <button className="fit-button quiet" type="button" disabled={!ready || draft === limit} onClick={save} data-testid="save-rest">
          {local ? pick(lang, "Apply", "Применить") : pick(lang, "Save", "Сохранить")}
        </button>
      </div>
      <p>{local ? pick(lang, "This tab only. Sign in to save to your profile.", "Только в этой вкладке. Войдите для сохранения в профиле.")
        : ready ? pick(lang, "Save to your fitness profile for future visits.", "Сохраните в профиле для будущих тренировок.")
          : pick(lang, "Wait for your profile to sync before saving.", "Перед сохранением дождитесь синхронизации профиля.")}</p>
      {failed && <p role="alert">{pick(lang, "Profile changed. Reopen settings and try again.", "Профиль изменился. Откройте настройки заново.")}</p>}
    </>
  );
}
