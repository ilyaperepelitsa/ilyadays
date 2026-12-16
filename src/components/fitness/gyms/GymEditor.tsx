/**
 * One gym (stream 05): name with rename, "Use this gym" (settings.activeGymId), quick setup, the equipment list,
 * the plan at this gym with preferences, weight steps, notes and delete (two taps). Read-only without canWrite.
 */
import { useMemo, useState } from "react";
import type { Gym, Lang } from "@/lib/fitness/types";
import { planAtGym, renameGym, type GymCatalog, type PlanLike } from "@/lib/fitness/gyms-core.mjs";
import { EquipmentList } from "./EquipmentList";
import { GymNotes } from "./GymNotes";
import type { DraftProps } from "./GymConflicts";
import { sameValue } from "@/lib/fitness/gym-sync.mjs";
import { Inventory } from "./Inventory";
import { PlanAtGym } from "./PlanAtGym";
import { QuickSetup } from "./QuickSetup";
import { WeightSteps } from "./WeightSteps";
import { type GroupInfo, type GymWrite, tr } from "./shared";

type Props = DraftProps & {
  lang: Lang;
  gym: Gym;
  catalog: GymCatalog;
  groups: readonly GroupInfo[];
  program: PlanLike;
  /** true when `program` is the default template (no program saved yet) */
  preview: boolean;
  isActive: boolean;
  canWrite: boolean;
  write: GymWrite;
  original: Gym;
  onUse: () => void;
  onDelete: (expected: Gym) => boolean;
};

function GymHeader({ lang, gym, isActive, canWrite, write, onUse, draft, edit }: DraftProps & Pick<Props, "lang" | "gym" | "isActive" | "canWrite" | "write" | "onUse">) {
  const T = tr(lang);
  const [failed, setFailed] = useState(false);
  const rename = draft?.rename;
  const stale = !!rename && rename.original !== gym.name;
  return (
    <div className="fit-gym-head">
      <div className="fit-gym-title">
        <h2 id="fit-gym-name">{gym.name}</h2>
        {canWrite && !rename ? (
          <button type="button" className="fit-gym-link" data-testid="gym-rename" onClick={() => {
            setFailed(false);
            edit({ rename: { original: gym.name, text: gym.name } });
          }}>
            {T("Rename", "Переименовать")}
          </button>
        ) : null}
      </div>
      {rename && canWrite ? (
        <form
          className="fit-gym-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (stale) return;
            let identical = false;
            const saved = write((g, now) => {
              if (g.name !== rename.original) return g;
              const next = renameGym(g, rename.text, now);
              identical = next === g;
              return next;
            });
            if (saved || identical) edit({ rename: undefined });
            else setFailed(true);
          }}
        >
          <label className="fit-gym-field">
            <span>{T("New name", "Новое название")}</span>
            <input
              type="text"
              value={rename.text}
              maxLength={60}
              autoComplete="off"
              enterKeyHint="done"
              data-testid="gym-rename-input"
              onChange={(e) => edit({ rename: { ...rename, text: e.target.value } })}
            />
          </label>
          <div className="fit-gym-actions">
            {(stale || failed) && <p role="alert">{T("The name changed or could not be saved. Your draft is here.",
              "Название изменилось или его не удалось сохранить. Черновик здесь.")}</p>}
            <button type="submit" className="fit-button" data-testid="gym-rename-save" disabled={stale || !rename.text.trim()}>{T("Save", "Сохранить")}</button>
            <button type="button" className="fit-button quiet" onClick={() => edit({ rename: undefined })}>{T("Cancel", "Отмена")}</button>
          </div>
        </form>
      ) : null}
      {isActive ? (
        <p className="fit-gym-active">
          <span aria-hidden="true">✓ </span>
          {T("Active gym: today's plan and the tracker use it.", "Текущий зал: план и тренировка учитывают его.")}
        </p>
      ) : canWrite ? (
        <button type="button" className="fit-button fit-gym-use" data-testid="gym-use" onClick={onUse}>
          {T("Use this gym", "Выбрать этот зал")}
        </button>
      ) : null}
    </div>
  );
}

function DeleteGym({ lang, original, onDelete }: Pick<Props, "lang" | "original" | "onDelete">) {
  const T = tr(lang);
  const [confirming, setConfirming] = useState<Gym | null>(null);
  const [failed, setFailed] = useState(false);
  const name = original.name;
  if (!confirming) {
    return (
      <div className="fit-gym-danger">
        <button type="button" className="fit-button ghost" data-testid="gym-delete" onClick={() => { setFailed(false); setConfirming(original); }}>
          {T("Delete gym", "Удалить зал")}
        </button>
      </div>
    );
  }
  const stale = !sameValue(original, confirming);
  return (
    <div className="fit-gym-danger">
      <div className="fit-note warn fit-gym-confirm" role="group" aria-labelledby="fit-gym-delete-q">
        <p id="fit-gym-delete-q">
          {T(
            `Delete “${name}”? Its equipment marks, preferences and notes go; past workouts stay.`,
            `Удалить «${name}»? Отметки оборудования, предпочтения и заметки удалятся; прошлые тренировки останутся.`,
          )}
        </p>
        <div className="fit-gym-actions">
          {(stale || failed) && <p role="alert" data-testid="gym-delete-blocked">{T("The gym changed or could not be deleted. Review it before trying again.",
            "Зал изменён или его не удалось удалить. Проверьте его перед повтором.")}</p>}
          <button type="button" className="fit-button" data-testid="gym-delete-confirm" disabled={stale || failed} onClick={() => setFailed(!onDelete(confirming))}>
            {T("Delete", "Удалить")}
          </button>
          <button type="button" className="fit-button quiet" onClick={() => setConfirming(null)}>
            {T("Keep", "Оставить")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function GymEditor({ lang, gym, catalog, groups, program, preview, isActive, canWrite, write, onUse, onDelete, original, draft, edit }: Props) {
  const T = tr(lang);
  const plan = useMemo(() => planAtGym(program, gym, catalog), [program, gym, catalog]);
  const section = { lang, gym, catalog, plan, canWrite, write };
  return (
    <section className="fit-card fit-gym-editor" aria-labelledby="fit-gym-name" data-gym-id={gym.id}>
      <GymHeader lang={lang} gym={gym} isActive={isActive} canWrite={canWrite} write={write} onUse={onUse} draft={draft} edit={edit} />
      <a className="fit-gym-jump" href="#fit-gym-plan">
        {plan.changed
          ? T(`Your plan here: ${plan.changed} ${plan.changed === 1 ? "swap" : "swaps"} ↓`, `Ваш план здесь: замен ${plan.changed} ↓`)
          : T("Your plan here ↓", "Ваш план здесь ↓")}
      </a>
      <Inventory {...section} draft={draft} edit={edit} />
      {canWrite ? <QuickSetup lang={lang} gym={gym} catalog={catalog} canWrite={canWrite} write={write} /> : null}
      <EquipmentList {...section} groups={groups} />
      <PlanAtGym {...section} preview={preview} />
      <WeightSteps {...section} />
      <GymNotes lang={lang} gym={gym} canWrite={canWrite} write={write} draft={draft} edit={edit} />
      {canWrite ? <DeleteGym lang={lang} original={original} onDelete={onDelete} /> : null}
    </section>
  );
}
