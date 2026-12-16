import { useMemo, useState } from "react";
import Link from "next/link";
import { localPath } from "@/lib/i18n";
import type { Exercise, Lang, Program } from "@/lib/fitness/types";
import { pick } from "@/lib/fitness/i18n";
import { equipmentLabel } from "@/lib/fitness/catalog-core.mjs";
import { inventoryView, setAvailability, type Mark } from "@/lib/fitness/gyms-core.mjs";
import { gymCoverage } from "@/lib/fitness/session.mjs";
import { EquipmentEvidence } from "./EquipmentEvidence";
import type { Edit } from "./SlotRow";
import { GymOptions, type PreviewProps } from "./GymOptions";
import { exerciseName } from "@/lib/fitness/tracker.mjs";
import { useFitness } from "../Provider";
import { EquipmentMark } from "../gyms/EquipmentMark";

type Report = ReturnType<typeof gymCoverage>;

function statusText(lang: Lang, report: Report) {
  const unverified = pick(lang, `${report.unknown} unverified`, `Не проверено — ${report.unknown}`);
  switch (report.status) {
    case "empty": return pick(lang, "No exercises", "Нет упражнений");
    case "none": return pick(lang, "No equipment needed", "Без оборудования");
    case "ready": return pick(lang, "All confirmed", "Всё подтверждено");
    case "swaps": return pick(lang, "Ready with swaps", "Можно с заменами");
    case "missing": return [
      pick(lang, `${report.missing} missing`, `Нет — ${report.missing}`),
      ...(report.unknown ? [unverified] : []),
    ].join(" · ");
    default: return report.unknown ? unverified : pick(lang, "Check swaps", "Проверьте замены");
  }
}

export function GymCoverage({ lang, program, saved, editable, exercises, onEdit, mix, setMix }: {
  lang: Lang; program: Program; saved?: Program; editable: boolean; exercises: Exercise[]; onEdit?: Edit;
} & PreviewProps) {
  const { snapshot, store, mode } = useFitness();
  const [comparing, setComparing] = useState<boolean | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Mark | "all">("all");
  const reports = useMemo(() => Object.values(snapshot.gyms)
    .sort((a, b) => a.name.localeCompare(b.name, lang) || a.id.localeCompare(b.id))
    .map(gym => gymCoverage(program, gym)), [snapshot.gyms, program, lang]);
  const gyms = useMemo(() => reports.map(r => r.gym), [reports]);
  const active = snapshot.settings?.activeGymId;
  const selected = reports.find(r => r.gym.id === openId);
  const switchGym = (id: string | null) => {
    const current = store.getSnapshot();
    if (!editable || !store.canWrite() || !current.settings || (id && !current.gyms[id])) return;
    store.upsert("settings", { ...current.settings, activeGymId: id, updatedAt: new Date().toISOString() });
  };
  const mark = (id: string, value: Mark) => {
    if (!editable || !store.canWrite() || !selected) return;
    store.updateGym(selected.gym.id, row => {
      const gym = inventoryView(row, { exercises });
      const next = setAvailability(gym, id, value, new Date().toISOString());
      return next === gym ? row : next;
    });
  };
  if (mode === "loading" || (!reports.length && !editable)) return null;
  const name = (id: string) => exerciseName(id, lang);
  return (
    <section className="fit-card fpr-gyms" aria-labelledby="fpr-gyms-title" data-testid="gym-coverage">
      <div className="fpr-gym-head">
        <h2 id="fpr-gyms-title">{pick(lang, "Equipment by gym", "Оборудование по залам")}</h2>
        <Link prefetch={false} href={localPath(lang, "/fitness/gyms")}>
          {reports.length ? pick(lang, "Gyms", "Залы") : pick(lang, "Add a gym", "Добавить зал")}
        </Link>
      </div>
      {gyms.length > 0 && (
        <div className="fit-seg" role="group" aria-label={pick(lang, "Equipment view", "Сравнение оборудования")}>
          <button type="button" aria-pressed={!comparing} onClick={() => setComparing(false)} data-testid="show-coverage">
            {pick(lang, "Coverage", "Наличие")}
          </button>
          <button type="button" aria-pressed={!!comparing} onClick={() => setComparing(true)} data-testid="compare-options">
            {pick(lang, "Exercise matrix", "Матрица упражнений")}
          </button>
        </div>
      )}
      {comparing !== null && gyms.length > 0 && (
        <div hidden={!comparing} className="fpr-matrix-wrap">
          <GymOptions lang={lang} program={program} saved={saved} gyms={gyms} mix={mix} setMix={setMix} onEdit={onEdit} activeId={active} />
        </div>
      )}
      {!reports.length ? (
        <p className="fit-muted">{pick(lang, "Add a gym to check which exercises you can do there.", "Добавьте зал, чтобы проверить, какие упражнения там можно выполнять.")}</p>
      ) : !comparing && (
        <>
          <p className="fit-muted">{pick(lang,
            "Counts show exercises with confirmed equipment across all days. Photos and tours show past availability.",
            "Сколько упражнений за все дни обеспечено оборудованием. Фото и туры отражают наличие на момент съёмки.")}</p>
          <div className="fpr-gym-bubbles">
            {reports.map(report => {
              const { gym, rows, confirmed } = report;
              const open = openId === gym.id;
              return (
                <button key={gym.id} type="button" className="fpr-gym-bubble" data-testid="program-gym"
                  data-gym-id={gym.id} data-coverage={report.status} data-active={gym.id === active}
                  aria-expanded={open} aria-controls={open ? "fpr-gym-report" : undefined}
                  onClick={() => { setOpenId(open ? null : gym.id); setFilter("all"); }}>
                  <span className="fpr-gym-name">{gym.name}
                    {gym.id === active && <small>{pick(lang, "Active", "Текущий")}</small>}
                  </span>
                  <span className="fpr-gym-result fit-num">
                    {rows.length > 0 && `${confirmed}/${rows.length} · `}{statusText(lang, report)}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
      {!comparing && selected && (
        <div id="fpr-gym-report" data-testid="gym-report">
          <div className="fpr-gym-head">
            <h3>{selected.gym.name}</h3>
            {editable && snapshot.settings && (
              <button type="button" className="fit-button quiet" data-testid="program-gym-use"
                onClick={() => switchGym(active === selected.gym.id ? null : selected.gym.id)}>
                {active === selected.gym.id ? pick(lang, "Use any gym", "Любой зал") : pick(lang, "Use this gym", "Выбрать зал")}
              </button>
            )}
          </div>
          {selected.rows.length > 0 && <>
            <p className="fit-muted">{editable ? pick(lang,
              "Leave items you can’t see in photos unverified. Gym changes save immediately.",
              "Если оборудования не видно на фото, оставьте его непроверенным. Изменения в зале сохраняются сразу.")
              : pick(lang, "Only confirmed swaps count toward coverage.", "Учитываются только подтверждённые замены.")}</p>
            <div className="fit-seg fpr-gym-filters" role="group" aria-label={pick(lang, "Equipment status", "Статус оборудования")}>
              {([
                ["all", pick(lang, "All", "Все"), selected.rows.length],
                ["missing", pick(lang, "Missing", "Нет"), selected.missing],
                ["unknown", pick(lang, "Unverified", "Не проверено"), selected.unknown],
                ["has", pick(lang, "Here", "Есть"), selected.confirmed],
              ] as const).map(([key, label, count]) => (
                <button type="button" key={key} data-mark={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {label} · {count}
                </button>
              ))}
            </div>
            <ul className="fit-gym-rows">
              {selected.rows.filter(row => filter === "all" || row.mark === filter).map(row => {
                const exercise = exercises.find(e => e.id === row.id);
                return (
                  <li className="fit-gym-row" key={row.id} data-testid="gym-requirement" data-exercise-id={row.id} data-state={row.mark}>
                    <span className="fit-gym-row-text">
                      <span className="fit-gym-row-name">{name(row.id)}</span>
                      {exercise && <span className="fit-gym-row-meta">{equipmentLabel(exercise.equipment, lang)}</span>}
                      <EquipmentEvidence gym={selected.gym} id={row.id} mark={row.mark} lang={lang} />
                      {row.swaps.map(swap => (
                        <span className="fpr-gym-swap" key={swap.id}>
                          → {name(swap.id)} · {swap.mark === "has" ? pick(lang, "confirmed", "подтверждено") : pick(lang, "unverified", "не проверено")}
                        </span>
                      ))}
                    </span>
                    <EquipmentMark lang={lang} gym={selected.gym} id={row.id} name={name(row.id)} canWrite={editable} onMark={mark} />
                  </li>
                );
              })}
            </ul>
            {filter !== "all" && !selected.rows.some(row => row.mark === filter) && (
              <p className="fit-muted">{pick(lang, "No exercises with this status.", "Упражнений с таким статусом нет.")}</p>
            )}
          </>}
        </div>
      )}
    </section>
  );
}
