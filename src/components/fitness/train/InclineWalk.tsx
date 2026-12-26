/** One treadmill block per visit. Only the start, stop and explicit saves
 * enter the workout record. Unsubmitted readings stay on the device. */
import { useState } from "react";
import type { InclineWalkLog, Lang, Session } from "@/lib/fitness/types";
import { fmtClock, pick } from "@/lib/fitness/i18n";
import { useClock, type WalkDraft } from "./hooks";

function draftFor(log?: InclineWalkLog): WalkDraft {
  const seconds = log?.durationSec ?? 0;
  return {
    minutes: seconds ? String(Math.floor(seconds / 60)) : "", seconds: String(seconds % 60).padStart(2, "0"),
    incline: String(log?.incline ?? ""), inclineUnit: log?.inclineUnit ?? "%",
    speed: String(log?.speed ?? ""), speedUnit: log?.speedUnit ?? "km/h", kcal: String(log?.machineKcal ?? ""),
  };
}

function decimal(value: string) {
  const text = value.trim().replace(",", ".");
  return text === "" ? undefined : /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ? Number(text) : NaN;
}

export function WalkStats({ lang, log }: { lang: Lang; log: InclineWalkLog }) {
  const num = (n: number) => n.toLocaleString(lang === "ru" ? "ru" : "en");
  return (
    <div className="trk-walk-stats" data-testid="walk-stats">
      <b>{pick(lang, "Incline walk", "Ходьба под наклоном")} · {fmtClock(log.durationSec ?? 0)}</b>
      {log.incline != null && <span>{pick(lang, "Incline", "Наклон")} {num(log.incline)}{log.inclineUnit}</span>}
      {log.speed != null && <span>{pick(lang, "Avg", "Средняя")} {num(log.speed)} {log.speedUnit === "mph" ? pick(lang, "mph", "миль/ч") : pick(lang, "km/h", "км/ч")}</span>}
      {log.machineKcal != null && <span>{pick(lang, "Machine", "Дорожка")} {num(log.machineKcal)} {pick(lang, "kcal", "ккал")}</span>}
    </div>
  );
}

export function InclineWalk({ lang, session, readOnly, draft, onDraft, onSave }: {
  lang: Lang; session: Session; readOnly: boolean; draft?: WalkDraft;
  onDraft: (draft?: WalkDraft) => void;
  onSave: (log: InclineWalkLog) => boolean;
}) {
  const log = session.plan?.inclineWalk;
  const target = session.plan?.prescription.walkMinutes ?? 0;
  const [error, setError] = useState("");
  const now = useClock();
  const started = log?.startedAt && !log.endedAt ? Date.parse(log.startedAt) : null;
  const elapsed = (at: number) => Math.max(0, Math.floor((at - (started ?? at)) / 1000));
  const text = (en: string, ru: string) => pick(lang, en, ru);
  const edit = (next?: WalkDraft) => { setError(""); onDraft(next); };
  const save = (next: InclineWalkLog, review = false) => {
    if (onSave(next)) edit(review ? draftFor(next) : undefined);
    else setError(text("The workout changed. Check it before saving again.", "Тренировка изменилась. Проверьте её перед сохранением."));
  };
  const stop = () => {
    const at = new Date();
    save({ ...log, endedAt: at.toISOString(), durationSec: Math.max(1, elapsed(at.getTime())) }, true);
  };
  const submit = (d: WalkDraft) => {
    const min = decimal(d.minutes) ?? 0, sec = decimal(d.seconds) ?? 0;
    const durationSec = min * 60 + sec;
    const incline = decimal(d.incline), speed = decimal(d.speed), machineKcal = decimal(d.kcal);
    if (!Number.isInteger(min) || !Number.isInteger(sec) || sec > 59 || durationSec < 1 || durationSec > 6 * 3600)
      return setError(text("Enter a duration up to 6 hours, with seconds from 0 to 59.", "Укажите длительность до 6 часов, секунды от 0 до 59."));
    if (incline != null && (!Number.isFinite(incline) || (d.inclineUnit === "°" && incline >= 90)))
      return setError(text("Check the incline and its unit. Degrees must be below 90.", "Проверьте наклон и единицы. Угол должен быть меньше 90°."));
    if (speed != null && (!Number.isFinite(speed) || speed <= 0))
      return setError(text("Use a positive average speed or leave it blank.", "Укажите скорость больше нуля или оставьте поле пустым."));
    if (machineKcal != null && !Number.isFinite(machineKcal))
      return setError(text("Check the machine calorie reading.", "Проверьте показания калорий на дорожке."));
    save({
      startedAt: log?.startedAt, endedAt: log?.endedAt ?? new Date().toISOString(), durationSec,
      ...(incline != null && { incline, inclineUnit: d.inclineUnit }),
      ...(speed != null && { speed, speedUnit: d.speedUnit }), machineKcal,
    });
  };
  if (readOnly && !log) return null;
  return (
    <section id="incline-walk" data-testid="walk-card" tabIndex={-1} className="fit-card trk-walk" aria-labelledby="walk-title">
      <div className="trk-walk-head">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 20h20M2 17l19-6M18 12.1L20 4h-5M7 7l3-3 3 3M10 4v7" />
        </svg>
        <h3 id="walk-title">{text("Incline walk", "Ходьба под наклоном")}</h3>
        {target > 0 && <span className="trk-tag">{text(`Plan · ${target} min`, `План · ${target} мин`)}</span>}
      </div>
      {started != null ? <>
        <div className="trk-walk-time fit-num" role="timer" aria-label={text("Walking time", "Время ходьбы")}>
          {fmtClock(elapsed(now ?? started))}
        </div>
        {!readOnly && <button type="button" className="fit-button" data-testid="walk-stop" onClick={stop}>
          {text("End walk", "Завершить ходьбу")}
        </button>}
      </> : draft && !readOnly ? (
        <form className="trk-walk-form" onSubmit={e => { e.preventDefault(); submit(draft); }}>
          <p className="trk-note">{text("Use the treadmill display. Only duration is required.", "Сверьтесь с дисплеем дорожки. Обязательна только длительность.")}</p>
          <div className="trk-walk-fields">
            <label>{text("Minutes", "Минуты")}
              <input data-testid="walk-min" inputMode="numeric" value={draft.minutes} placeholder="0" onChange={e => edit({ ...draft, minutes: e.target.value })} />
            </label>
            <label>{text("Seconds", "Секунды")}
              <input data-testid="walk-sec" inputMode="numeric" value={draft.seconds} onChange={e => edit({ ...draft, seconds: e.target.value })} />
            </label>
            <label>{text("Incline", "Наклон")}
              <input data-testid="walk-incline" inputMode="decimal" placeholder="—" value={draft.incline} onChange={e => edit({ ...draft, incline: e.target.value })} />
            </label>
            <label>{text("Incline unit", "Ед. наклона")}
              <select data-testid="incline-unit" value={draft.inclineUnit} onChange={e => edit({ ...draft, inclineUnit: e.target.value === "°" ? "°" : "%" })}>
                <option value="%">%</option><option value="°">°</option>
              </select>
            </label>
            <label>{text("Avg speed", "Ср. скорость")}
              <input data-testid="walk-speed" inputMode="decimal" placeholder="—" value={draft.speed} onChange={e => edit({ ...draft, speed: e.target.value })} />
            </label>
            <label>{text("Speed unit", "Ед. скорости")}
              <select data-testid="speed-unit" value={draft.speedUnit} onChange={e => edit({ ...draft, speedUnit: e.target.value === "mph" ? "mph" : "km/h" })}>
                <option value="km/h">{text("km/h", "км/ч")}</option><option value="mph">{text("mph", "миль/ч")}</option>
              </select>
            </label>
          </div>
          <label>{text("Machine calories (kcal)", "Калории на дорожке (ккал)")}
            <input data-testid="walk-kcal" inputMode="decimal" placeholder="—" value={draft.kcal} onChange={e => edit({ ...draft, kcal: e.target.value })} />
          </label>
          <button type="submit" className="fit-button" data-testid="walk-save">{text("Save walk", "Сохранить ходьбу")}</button>
          <button type="button" className="fit-button quiet" onClick={() => edit()}>{log?.endedAt ? text("Keep saved values", "Оставить как есть") : text("Cancel", "Отмена")}</button>
        </form>
      ) : log?.endedAt ? <>
        <WalkStats log={log} lang={lang} />
        {!readOnly && <button type="button" className="fit-button quiet" data-testid="walk-edit" onClick={() => edit(draftFor(log))}>
          {text("Edit walk", "Изменить ходьбу")}
        </button>}
      </> : !readOnly && <>
        <p className="trk-note">{text("Optional if a treadmill is available. Choose a comfortable speed and incline.", "По желанию, если есть дорожка. Выберите удобные скорость и наклон.")}</p>
        <button type="button" className="fit-button" data-testid="walk-start" onClick={() => save({ startedAt: new Date().toISOString() })}>
          {text("Start walk", "Начать ходьбу")}
        </button>
        <button type="button" className="fit-button quiet" data-testid="walk-manual" onClick={() => edit(draftFor())}>
          {text("Enter machine readings", "Ввести показания дорожки")}
        </button>
      </>}
      {error && <p className="fit-note warn" role="alert">{error}</p>}
    </section>
  );
}
