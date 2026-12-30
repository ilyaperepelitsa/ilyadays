"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { addDays, dayKey, fromDayKey } from "@/lib/fitness/analytics.mjs";
import { fmtClock, fmtDate, fmtKg, fmtTime, kgLabel, pick, trainingDay } from "@/lib/fitness/i18n";
import type { Lang, LoggedSet, Session } from "@/lib/fitness/types";
import { deleteWorkout, historyRows, isLate, isRunning, logLater } from "@/lib/fitness/workout-history.mjs";
import { useFitness } from "../Provider";
import { Sheet } from "../train/Sheet";
import { WalkStats } from "../train/InclineWalk";
import { LateSets } from "./LateSets";
import { sectionTitle } from "./names";
import { Empty, exerciseName, groupName, Section } from "./shared";
import type { ProgressCatalog, ProgressGroup } from "./types";
import type { ProgressData } from "./useProgressData";

function unitLabel(unit: string, lang: Lang) {
  if (unit === "seconds") return pick(lang, "s", "с");
  if (unit === "meters") return pick(lang, "m", "м");
  if (unit === "kg") return kgLabel(lang);
  return pick(lang, "reps", "повт.");
}

export function HistorySection({ lang, catalog, groups, data, now }: {
  lang: Lang; catalog: ProgressCatalog; groups: ProgressGroup[]; data: ProgressData; now: number;
}) {
  const { snapshot, store, canWrite } = useFitness();
  const requested = useSearchParams().get("exercise") ?? "";
  const [machine, setMachine] = useState(Object.hasOwn(catalog, requested) ? requested : "");
  const [date, setDate] = useState("");
  const [days, setDays] = useState(7);
  const [end, setEnd] = useState("");
  const [limit, setLimit] = useState(6);
  const [removing, setRemoving] = useState<Session | null>(null);
  const [adding, setAdding] = useState<Session | null>(null);
  const [message, setMessage] = useState("");
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (window.location.hash === "#workouts") log.current?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const rows = useMemo(() => historyRows(data), [data]);
  const sessions = useMemo(() => {
    const bySession = new Map<string, LoggedSet[]>();
    for (const s of Object.values(snapshot.sets)) {
      const sets = bySession.get(s.sessionId);
      if (sets) sets.push(s);
      else bySession.set(s.sessionId, [s]);
    }
    return Object.values(snapshot.sessions).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)).map(session => ({
      session, sets: (bySession.get(session.id) ?? []).sort((a, b) => Date.parse(a.doneAt) - Date.parse(b.doneAt)),
    }));
  }, [snapshot.sessions, snapshot.sets]);
  const running = (s: Session) => isRunning(s, now, snapshot.settings?.autoCloseHours);
  const work = adding ? Object.values(snapshot.sets).filter(s => s.kind !== "warmup" && s.reps > 0).sort((a, b) => Date.parse(b.doneAt) - Date.parse(a.doneAt)) : [];
  const name = (id: string) => exerciseName(catalog, id, lang);
  const ids = Array.from(new Set(sessions.flatMap(({ session, sets }) =>
    [...sets.map(s => s.exerciseId), ...Object.values(session.plan?.prescription.skipped ?? {})]))).sort((a, b) => name(a).localeCompare(name(b), lang));
  const today = dayKey(now);
  const until = end || today;
  const dates = Array.from({ length: days }, (_, i) => dayKey(addDays(fromDayKey(until), i + 1 - days)));
  const maps = groups.map(g => ({ ...g, rows: rows.filter(r => catalog[r.id]?.groups[g.id] >= 1) })).filter(g => g.rows.length);
  const visible = sessions.filter(({ session, sets }) =>
    (!date || dayKey(session.startedAt) === date) && (!machine || sets.some(s => s.exerciseId === machine)
      || Object.values(session.plan?.prescription.skipped ?? {}).includes(machine)));
  const select = (id: string, day: string) => {
    setMachine(id);
    setDate(day);
    setLimit(6);
    log.current?.focus({ preventScroll: true });
    log.current?.scrollIntoView({ block: "start" });
  };
  const shortDate = (key: string) => fmtDate(new Date(fromDayKey(key)).toISOString(), lang, { day: "numeric", month: "short" });
  const sessionTitle = (s: Session) => {
    const title = trainingDay(lang, s.dayKey, s.plan?.prescription.dayName);
    return `${fmtDate(s.startedAt, lang)} · ${fmtTime(s.startedAt, lang)} · ${title}`;
  };
  const chosen = rows.find(r => r.id === machine);
  const value = chosen?.cells.get(date);
  const amount = (n: number, unit: string) => `${fmtKg(n, lang)} ${unitLabel(unit, lang)}`;
  return (
    <Section id="history" title={sectionTitle("history", lang)}>
      <div className="fitp-workouts" id="workouts" data-testid="workout-list" tabIndex={-1} ref={log}>
        <h3 className="fitp-h3">{pick(lang, "Workout log", "Журнал тренировок")}</h3>
        <div className="fitp-log-filter">
          <label className="fitp-select">
            {pick(lang, "Machine or exercise", "Тренажёр или упражнение")}
            <select data-testid="history-machine" value={machine} onChange={e => select(e.target.value, "")}>
              <option value="">{pick(lang, "All workouts", "Все тренировки")}</option>
              {machine && !ids.includes(machine) && <option value={machine}>{name(machine)}</option>}
              {ids.map(id => <option key={id} value={id}>{name(id)}</option>)}
            </select>
          </label>
          {date && <button type="button" className="fit-button quiet" onClick={() => select(machine, "")}>
            {shortDate(date)}{chosen && value != null && ` · ${amount(value, chosen.unit)}`} · {pick(lang, "Show all dates", "Все даты")} ×
          </button>}
          {message && <p role="status">{message}</p>}
        </div>
        <div className="fitp-log-list">
          {!visible.length && <Empty>{pick(lang, "No sessions recorded here yet.", "Здесь пока нет тренировок.")}</Empty>}
          {visible.slice(0, limit).map(({ session, sets }) => {
            const gym = session.gymId ? snapshot.gyms[session.gymId]?.name : null;
            const exercises = Array.from(new Set(sets.map(s => s.exerciseId))).filter(id => !machine || id === machine);
            const skips = Object.entries(session.plan?.prescription.skipped ?? {}).filter(([, id]) => !machine || id === machine);
            const finisher = session.plan?.finisherLog;
            return (
              <details className="fitp-workout" key={session.id} open={Boolean(machine)} data-testid="workout-log">
                <summary>
                  {sessionTitle(session)}
                  <span>{[gym, !machine && sets.length ? pick(lang, `${sets.length} logged`, `Записано подходов — ${sets.length}`) : null, running(session) ? pick(lang, "In progress", "Идёт тренировка") :
                    session.status === "active" || session.status === "auto_closed" ? pick(lang, "Ended automatically", "Завершена автоматически") :
                    session.status === "abandoned" ? pick(lang, "Discarded", "Отменена") : null].filter(Boolean).join(" · ")}</span>
                </summary>
                {exercises.map(id => (
                  <SetLog key={id} lang={lang} id={id} catalog={catalog} sets={sets.filter(s => s.exerciseId === id)}
                    onRemove={canWrite ? (set) => store.remove("sets", set.id) : undefined} />
                ))}
                {skips.map(([slot, id]) => (
                  <p key={slot} data-testid="history-skip">{name(id)} · {sets.some(s => s.slotId === slot && s.kind !== "warmup")
                    ? pick(lang, "Remaining sets skipped", "Оставшиеся подходы пропущены")
                    : pick(lang, "Skipped", "Пропущено")}</p>
                ))}
                {!machine && finisher?.doneAt ? <p className="trk-finished">✓ {pick(lang, "Finisher", "Финишер")}
                  {finisher.elapsedMs >= 1000 && ` · ${fmtClock(Math.floor(finisher.elapsedMs / 1000))}`}</p> : null}
                {!machine && session.plan?.inclineWalk?.endedAt && <WalkStats lang={lang} log={session.plan.inclineWalk} />}
                {canWrite && !running(session) && (
                  <button type="button" className="fit-button quiet" data-testid="late-open" onClick={() => setAdding(session)}>
                    + {pick(lang, "Add an exercise you did", "Добавить сделанное упражнение")}
                  </button>
                )}
                {canWrite && session.status !== "active" && (
                  <button type="button" className="fit-button quiet fitp-delete" data-testid="delete-session" onClick={() => setRemoving(session)}>
                    {pick(lang, "Delete entire workout", "Удалить тренировку целиком")}
                  </button>
                )}
              </details>
            );
          })}
          {visible.length > limit && <button type="button" className="fit-button quiet" onClick={() => setLimit(limit + 6)}>
            {pick(lang, "Older workouts", "Предыдущие тренировки")}
          </button>}
        </div>
      </div>
      {maps.length > 0 && (
        <>
          <h3 className="fitp-h3">{pick(lang, "Volume by exercise", "Объём по упражнениям")}</h3>
          <p className="fitp-lede">{pick(lang,
            "Each square shows a day’s work for one exercise. Choose a square to see the sets.",
            "Каждая ячейка показывает объём одного упражнения за день. Нажмите на неё, чтобы увидеть подходы.")}</p>
          <div className="fitp-history-controls">
            <div className="fit-seg fitp-span" role="group" aria-label={pick(lang, "Date range", "Период")}>
              {[7, 28].map(n => (
                <button type="button" key={n} data-testid="history-range" data-days={n} aria-pressed={n === days} onClick={() => setDays(n)}>
                  {n} {pick(lang, "days", "дней")}
                </button>
              ))}
            </div>
            <div className="fitp-week">
              <button type="button" className="fit-button quiet" aria-label={pick(lang, "Previous period", "Предыдущий период")}
                onClick={() => setEnd(dayKey(addDays(fromDayKey(until), -days)))}>←</button>
              <label>
                <strong>{shortDate(dates[0])} – {shortDate(until)}</strong>
                <input type="date" value={until} max={today} aria-label={pick(lang, "End date", "Конец периода")}
                  onChange={e => setEnd(e.target.value > today ? today : e.target.value)} />
              </label>
              <button type="button" className="fit-button quiet" disabled={until >= today} aria-label={pick(lang, "Next period", "Следующий период")}
                onClick={() => { const next = dayKey(addDays(fromDayKey(until), days)); setEnd(next >= today ? "" : next); }}>→</button>
            </div>
            <div className="fitp-scale">
              {pick(lang, "Less", "Меньше")}
              {[0, 1, 2, 3, 4].map(n => <i key={n} data-level={n} />)}
              {pick(lang, "More per exercise", "Больше по упражнению")}
            </div>
          </div>
          <div className="fitp-heatmaps" data-days={days}>
            {maps.map(group => (
              <table key={group.id} className="fitp-heat" data-testid="muscle-heatmap">
                <caption>{groupName(groups, group.id, lang)}</caption>
                <thead><tr>
                  <th scope="col">{pick(lang, "Exercise", "Упражнение")}</th>
                  {dates.map(d => <th key={d} scope="col"><time dateTime={d}>{Number(d.slice(-2))}</time></th>)}
                </tr></thead>
                <tbody>{group.rows.map(row => (
                  <tr key={row.id}>
                    <th scope="row"><button type="button" onClick={() => select(row.id, "")}>{name(row.id)}</button></th>
                    {dates.map(d => {
                      const n = row.cells.get(d);
                      return <td key={d} data-day={Number(d.slice(-2))}>{n == null ? <i data-level={0} /> :
                        <button type="button" data-testid="history-cell" data-exercise-id={row.id} data-date={d}
                          data-level={Math.max(1, Math.ceil(4 * n / (row.peak || 1)))}
                          aria-pressed={machine === row.id && date === d}
                          title={`${shortDate(d)} · ${amount(n, row.unit)}`}
                          aria-label={`${name(row.id)}, ${shortDate(d)}, ${amount(n, row.unit)}`}
                          onClick={() => select(row.id, d)} />}</td>;
                    })}
                  </tr>
                ))}</tbody>
              </table>
            ))}
          </div>
          <details className="fitp-metric">
            <summary>{pick(lang, "How is volume counted?", "Как считается объём?")}</summary>
            <p>{pick(lang,
              "For each primary muscle group, we add up load × reps for every working set. Warm-ups stay in the log. Assisted and bodyweight exercises use estimated effective load when available. If load is unknown, the whole row uses reps. Holds use seconds and carries use metres. The darkest square is the exercise’s highest daily volume.",
              "Для каждой основной группы мышц складываем вес × повторы всех рабочих подходов. Разминка остаётся в журнале. Для упражнений с собственным весом и с помощью учитываем расчётную нагрузку. Если вес неизвестен, вся строка показывает повторы. Для удержаний считаем секунды, для переносок — метры. Самый насыщенный цвет соответствует максимальному объёму упражнения за день.")}</p>
          </details>
        </>
      )}
      {adding && canWrite && <LateSets lang={lang} title={sessionTitle(adding)} catalog={catalog} groups={groups} recent={Array.from(new Set(work.map(s => s.exerciseId)))}
        lastOf={id => work.find(s => s.exerciseId === id) ?? null} onClose={() => setAdding(null)}
        onSave={(id, sets) => {
          const saved = logLater(store, adding.id, id, sets, new Date().toISOString());
          setMessage(saved ? pick(lang, `Added · ${name(id)}`, `Добавлено · ${name(id)}`) : pick(lang, "Not saved. Try again.", "Не сохранено. Попробуйте ещё раз."));
          return saved;
        }} />}
      <Sheet open={Boolean(removing && canWrite)} onClose={() => setRemoving(null)} labelledBy="delete-heading">
        {removing && <>
          <h2 id="delete-heading" className="trk-sheet-title">{pick(lang, "Delete this workout?", "Удалить тренировку?")}</h2>
          <strong>{sessionTitle(removing)}</strong>
          <p className="trk-sheet-lede">{pick(lang,
            "This permanently deletes the entire session, including every machine and set. Earlier targets are restored only when the saved changes still match. Later workouts are kept.",
            "Вся тренировка со всеми упражнениями и подходами будет удалена безвозвратно. Прошлые цели восстанавливаются только при совпадении сохранённых изменений. Более поздние тренировки сохранятся.")}</p>
          <div className="trk-sheet-actions">
            <button type="button" className="fit-button quiet" onClick={() => setRemoving(null)}>{pick(lang, "Cancel", "Отмена")}</button>
            <button type="button" className="fit-button" data-testid="confirm-delete-session" onClick={() => {
              if (!canWrite) return;
              const deleted = deleteWorkout(store, removing, new Date().toISOString());
              setMessage(deleted ? pick(lang, "Workout deleted.", "Тренировка удалена.") :
                pick(lang, "Workout changed. Review it again.", "Тренировка изменилась. Проверьте её ещё раз."));
              setRemoving(null);
            }}>
              {pick(lang, "Delete workout", "Удалить тренировку")}
              {" · "}{sessions.find(s => s.session.id === removing.id)?.sets.length} {pick(lang, "sets", "подх.")}
            </button>
          </div>
        </>}
      </Sheet>
    </Section>
  );
}

function SetLog({ lang, id, catalog, sets, onRemove }: {
  lang: Lang; id: string; catalog: ProgressCatalog; sets: LoggedSet[];
  /** Take back a set that was added after the workout */
  onRemove?: (set: LoggedSet) => void;
}) {
  const exercise = catalog[id];
  let warmup = 0, working = 0;
  return (
    <table className="fitp-sets">
      <caption>{exerciseName(catalog, id, lang)}</caption>
      <thead><tr>
        <th>{pick(lang, "Set", "Подход")}</th><th>{pick(lang, "Time", "Время")}</th>
        <th>{exercise?.assistance ? pick(lang, "Assist", "Помощь") : pick(lang, "Load", "Вес")}</th>
        <th>{!exercise || exercise.unit === "reps" ? pick(lang, "Reps", "Повт.") : unitLabel(exercise.unit, lang)}</th><th>{pick(lang, "RIR", "Запас")}</th>
      </tr></thead>
      <tbody>{sets.map(s => (
        <tr key={s.id} data-testid="logged-set">
          <th scope="row">{s.kind === "warmup" ? `${pick(lang, "Warm-up", "Разм.")} ${++warmup}` : ++working}</th>
          <td>{!isLate(s) ? fmtTime(s.doneAt, lang) : onRemove
            ? <button type="button" className="fitp-unlog" onClick={() => onRemove(s)}>{pick(lang, "Remove", "Убрать")}</button> : "—"}</td>
          <td>{fmtKg(s.kg, lang)} {kgLabel(lang)}</td>
          <td>{s.reps}</td><td>{s.prescription?.rirReported === false ? "—" : s.rir ?? "—"}</td>
        </tr>
      ))}</tbody>
    </table>
  );
}
