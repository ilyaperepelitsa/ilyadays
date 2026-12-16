/**
 * The unsaved program draft of this tab (sessionStorage). The program page links out of an open slot editor (the
 * exercise page) and to Train; without this, following a link and coming back, or a reload, discarded every edit.
 * One draft per tab, tied to the account that made it and to the saved program it started from: it comes back only
 * for that account while that program is still the saved one. Every storage access is wrapped (private windows).
 */
import { programRevision, type DraftGymRef } from "@/lib/fitness/gym-options.mjs";
import type { Program } from "@/lib/fitness/types";

const KEY = "ilyadays-fitness:program-draft";
type TabDraft = { program: Program; matrix?: DraftGymRef[] };
type Stored = TabDraft & { v: 1; account: string; baseId: string; baseUpdatedAt: string; revision?: string };

function read(): Stored | null {
  try {
    const v: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null");
    if (typeof v !== "object" || v === null) return null;
    const s = v as Partial<Stored>;
    const p = s.program as Partial<Program> | undefined;
    const ok = s.v === 1 && typeof s.account === "string" && typeof s.baseId === "string" && typeof s.baseUpdatedAt === "string"
      && typeof p === "object" && p !== null && typeof p.id === "string" && Array.isArray(p.days) && p.days.every((d) => Array.isArray(d?.slots));
    return ok ? (s as Stored) : null;
  } catch {
    return null;
  }
}

/** The draft `account` left on `base`, or null (none, another account's, or the saved program has changed since). */
export function readProgramDraft(account: string, base: Program): TabDraft | null {
  const s = read();
  if (!s || s.account !== account || s.baseId !== base.id || s.baseUpdatedAt !== base.updatedAt) return null;
  if (s.revision ? s.revision !== programRevision(base) : base.id === "default" &&
      (s.program.goal !== base.goal || s.program.daysPerWeek !== base.daysPerWeek)) return null;
  const matrix = Array.isArray(s.matrix) ? s.matrix.filter(r =>
    r && [r.dayKey, r.slotId, r.gymId, r.to].every(x => typeof x === "string")).map(referenceOnly) : [];
  return { program: s.program, matrix };
}

// Recheck restored choices against the current gym before Save. No inventory,
// Notes or sources are retained by the program editor across reloads.
function referenceOnly({ gymId, dayKey, slotId, to }: DraftGymRef) {
  return { gymId, dayKey, slotId, to };
}

export function writeProgramDraft(account: string, base: Program, program: Program, matrix?: DraftGymRef[]) {
  try {
    const value: Stored = { v: 1, account, baseId: base.id, baseUpdatedAt: base.updatedAt,
      revision: programRevision(base), program, matrix: matrix?.map(referenceOnly) };
    window.sessionStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // blocked or full: the draft lives in memory for this page, as before
  }
}

export function clearProgramDraft() {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // nothing was stored
  }
}
