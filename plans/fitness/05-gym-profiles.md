# 05 — Gym profiles

Status: done (2026-11-08). Contract: `00-master-plan.md` §4–§8, §12, §15 (the master plan wins). Inputs:
`research/08-app-ux-survey.md` §I–J (equipment profiles: Fitbod Locations, Alpha Progression gym profiles),
`src/lib/fitness/session.mjs` (`resolveExercise`, the planner's slot resolution), `templates.mjs` (`buildProgram`),
`progression.mjs` (`incrementFor`), `catalog-core.mjs` (client-safe labels and search), the store (stream 01).

## Scope

- Name gyms, pick the active one (`settings.activeGymId`), rename, delete (with a confirm step).
- Record physical equipment independently of exercises, including custom items outside the program.
- Each gym offers quick setup by equipment type, the "Exercise availability" list (grouped by coarse muscle group,
  then equipment) with a three-state select per exercise, search, "Your plan at this gym" with swaps marked and a
  per-slot "Preferred at this gym" picker, weight-step overrides (2.5 / 5 kg) for pin-loaded machines, notes.
- Read-only for visitors (viewer mode) and while the store is loading. EN + RU. Phone first.

## Files (owned)

```
plans/fitness/05-gym-profiles.md            this plan
src/lib/fitness/gyms-core.mjs               client-safe gym operations
src/lib/fitness/gym-inventory.mjs           equipment entries, evidence and photo list interpretation
src/components/fitness/gyms/Inventory.tsx   searchable equipment list and editor
src/lib/fitness/gyms.mjs                    server/engine: re-exports gyms-core with the full catalog as default,
                                            GYM_EXERCISES (trimmed catalog for the client), previewDays()
src/components/fitness/gyms/GymProfiles.tsx "use client" root: list, create, select, writes
src/components/fitness/gyms/GymEditor.tsx   header (rename, use, delete) + sections of one gym
src/components/fitness/gyms/EquipmentList.tsx, QuickSetup.tsx, PlanAtGym.tsx, WeightSteps.tsx, GymNotes.tsx, shared.ts
src/views/fitness/GymsView.tsx              server view (FitnessShell + h1 + FitnessNav + GymProfiles)
src/app/(en)/fitness/gyms/page.tsx, src/app/ru/fitness/gyms/page.tsx   thin routes (gymsMeta)
src/styles/fitness/gyms.css                 fit-gym-* classes
tests/fitness/gyms.test.mjs
tests/fitness/gym-inventory.test.mjs
```

## Contract / API

Gym edits return a new gym with `updatedAt = now` or keep the same object when nothing changed.

- `inventoryItems(gym)` combines stored entries with the first equipment paragraph in Notes. It accepts
  labelled photo lists and reviewed observations from the Amiryan tour and the July 31, 2026 Armenpress
  article. Each prose format requires both the source URL and positive labels. Pricing and later paragraphs
  stay outside the parser. The observations describe the time of the image. Current condition and loads are unknown.
  Counts are minimums. "Multiple" stays nonnumeric. No count means unknown. The source and confidence belong
  to the individual entry. Ordinary freeform Notes stay freeform.
- `saveItem` records a custom item or correction under a stable ID. `removeItem` hides deleted photo entries by
  ID so they stay removed after reload. Neither operation modifies Notes or implies that equipment is missing.
- Only confirmed items with specific exercise links contribute to coverage. Generic equipment and probable
  matches require review. Manual Missing and Unverified marks override photo evidence. An explicit Here mark
  stands even if the underlying photo is removed. A strict checklist evaluates linked evidence on each read.
- A confirmed plain dumbbell entry supports hammer curls. Weight range remains unknown. Class dumbbells,
  generic cable rigs and probable machines do not establish additional exercise coverage.
- A confirmed crossover still needs paired grips to count for cable flies. Magnum's reviewed Yandex gallery
  details apply only to its matching gym and photo source. The high stack and rope support a pushdown.
  The pulldown bar and face-pull height remain setup checks. These checks grant no coverage.
- The seated leg curl and 45° back-extension bench in the article map to their catalog entries only.
  A bench never counts for seated machine lumbar extension.

- `newGym(name, now, id?)` starts with every exercise unverified and the planner free to suggest it.
- `inventoryView(gym, catalog)` interprets legacy data without a write. A partial checklist confirms listed
  exercises. Older checklists prefilled with the entire catalog except missing items keep their planning rules
  and require individual verification. An exercise omitted from a photo inventory remains unverified.
- `effectiveAvailability(gym, id)` returns the inventory mark and whether the planner can use the exercise.
  `setAvailability` records explicit confirmations in `checked`, exclusions in `missing`, and clears both for
  `unknown`. An exclusion takes priority. The store syncs these fields inside the existing gym JSON.
- `setChecklist` limits suggestions to confirmed items when enabled. The `checklist` flag keeps an empty
  checklist strict. Older gyms with a nonempty `available` list still use their original planning allowlist.
- `quickSetup(gym, types, now, catalog, onlyType)` lets the gym page apply a category exclusion to one
  equipment type without changing other categories.
- `setPreferred(gym, key, exerciseId | null, now)` (key = slot id or exercise id); `preferForSlot(gym, slot, id |
  null, now)` stores the choice under the slot's exercise id and clears the slot-id key that would shadow it.
- `setIncrement(gym, key, kg | null, now)` (null / ≤ 0 / NaN clears); `effectiveIncrement(gym, exercise)` mirrors
  `progression.incrementFor` (exercise id → equipment → catalog increment); `baseIncrement`, `incrementChoices`;
  `STACK_EQUIPMENT` (selectorized, cable, assisted) and `hasStack(exercise)`.
- `gymCatalog(entries)`, `resolveSlot(slot, gym, catalog)` (mirrors `session.resolveExercise`), `slotChoices`,
  `planAtGym(program, gym, catalog)` → `{ days: [{ key, name, slots: SlotAtGym[] }], changed, stuck }` with
  `status: "plan" | "preferred" | "swapped" | "stuck"`, `planDiff(program, gymA, gymB, catalog)` → changed slots,
  `gymSummary(gym, program, catalog)`.

`gyms.mjs` re-exports all of it, binds `catalog` to `GYM_CATALOG` (full catalog) for `quickSetup`, `setChecklist`,
`typePresent`, `presentTypes`, `resolveSlot`, `slotChoices`, `planAtGym`, `planDiff`, `gymSummary`, and adds
`GYM_EXERCISES` (`GymExercise[]`: id, name, aka, equipment, group, alternatives, registry classes, increment) and
`previewDays(daysPerWeek)` (the template days `buildProgram` makes when no program is saved yet).

Test hooks (§15): `gym-card` (button, `data-gym-id`, `data-active`), `machine-toggle` (three-state select,
`data-exercise-id`, `data-available` = true/false, `data-mark`). Also `gym-create-name`, `gym-create`, `gym-use`,
`gym-rename`, `gym-delete`, `gym-delete-confirm`, `quick-type` (`data-type`), `gym-search`, `group-toggle`
(`data-group`), `plan-slot` (`data-slot-id`, `data-exercise-id`, `data-program-exercise-id`, `data-status`),
`pref-open`, `pref-option` (`data-exercise-id`, "" = automatic), `steps-toggle`, `increment-option`
(`data-exercise-id`, `data-kg`), `gym-notes`, `gym-checklist` (`data-value` = assume / checklist), `gym-add`,
`gym-rename-input`.

## Design decisions

- **Two modules, like catalog / catalog-core.** `catalog.mjs`, `session.mjs` and `templates.mjs` import the 576 KB
  exercises JSON; client code must not (stream 02 rule). `gyms-core.mjs` takes a small catalog
  (`GymExercise[]`, ~60 KB) that the server view passes as props; the program preview for "no program yet" is
  built on the server too. `resolveSlot` duplicates `session.resolveExercise` (10 lines) instead of importing it;
  a seeded test compares both over every template slot and 300 random gyms, so they cannot drift silently.
- **Program compares all registered gyms.** `GymCoverage` uses `session.gymCoverage` on the current draft.
  Counts refer to distinct exercises requiring equipment across all days. Only confirmed replacements can
  satisfy a requirement through a swap. Opening a bubble only inspects the gym. Switching gyms and editing
  equipment save immediately, independently of saving the draft.
- **Preferences are keyed by the slot's exercise id**, not the slot id: slot ids differ between the 2-, 3- and
  4-day templates (A2 is a pulldown in one, a row in another), exercise ids do not. `session.resolveExercise`
  reads both keys and ignores a preference that is missing here or not in the slot's class / alternatives, so the
  picker offers exactly those exercises (`slotChoices`).
- **Missing equipment types.** Selecting a category excludes all its exercises. Deselecting it clears the
  category's missing marks without confirming any new equipment. Bodyweight has no category toggle.
- **Equipment list stays short on a phone.** Each muscle group shows only the exercises the program uses (or the
  plan resolves to) until "All N" is tapped; search shows a flat list across groups. So `machine-toggle` for every
  program exercise is visible without extra taps and appears once per exercise (no duplicate test ids).
- **Weight steps** for every weight-stack exercise the plan uses here — pin-loaded machines, and also cable
  stations and the assisted pull-up machine, which move by a pin in a stack too (6 of the owner's 20 slots; a 5 kg
  cable stack with a 2.5 kg catalog step would plan unloadable weights). Chips 2.5 / 5 kg plus the usual value;
  tapping the value the gym would use anyway clears the override. Collapsed by default (set once per gym).
- **Visitors** see the gym list, the marks, the plan there, the steps and the notes; quick setup, the checklist
  switch, pickers, rename, delete and create are not rendered.
- **Deleting the active gym** clears `settings.activeGymId` (the plan then assumes all equipment). Sessions keep
  their `gymId` (no foreign key). The first gym created becomes active automatically.
- **Writes** go through `store.upsert("gyms", …)` / `store.remove("gyms", id)` / `store.upsert("settings", …)`,
  only when `canWrite`, always from the latest snapshot row; notes are debounced (0.8 s) and flushed on blur.

## Acceptance checks

- `node --test tests/fitness/gyms.test.mjs` passes; `npx tsc --noEmit` clean for stream 05 files;
  `npx eslint` clean on stream 05 files.
- Phone (360–430 px): create a gym, untick "Pec deck", the plan shows "Cable fly instead of Pec deck"; untick a
  whole equipment type; pick a preferred alternative; set a 2.5 kg step; notes survive a reload; delete asks first.
- Viewer mode: every control disabled or hidden; nothing writes.

## Status

Done 2026-11-08.

- `node --test tests/fitness/gyms.test.mjs`: 21/21. Includes a seeded check that `resolveSlot` equals
  `session.resolveExercise` for every slot of the 2-, 3-, 4-day and legs programs at 300 random gyms, that every
  `slotChoices` entry is a preference the planner accepts, that `planAtGym` matches `planSession` exercise by
  exercise, and that `effectiveIncrement` equals `progression.incrementFor`.
- `npx tsc --noEmit` clean (whole repo); `npx eslint` clean on every stream 05 file.
- Browser check without next dev/build (workflow rule): the real components transpiled with the TypeScript API into
  a CommonJS bundle over a fake store (scratchpad only, not committed), driven by Playwright/Chromium at 390 × 844
  and 360 × 780, EN + RU, light + dark, local / viewer / loading: create → untick pec deck → A3 becomes cable fly;
  quick setup off/on; preference; weight step set and cleared; debounced notes; expand, search, checklist cycle;
  second gym, activate, delete; reload. No console errors, no horizontal scroll, every control ≥ 44 px. The client
  closure is gyms-core, catalog-core, i18n, store-core and the components (no exercises JSON).
- Full `npm test`: 537/543 at the time of writing; the 6 failures are not in this stream (`images.json` freshness,
  stream 07; five `simulation.test.mjs` progression cases, stream 03 engine).

## Open questions

- `Gym` has no `createdAt`; the list sorts by name.
- Stack steps other than 2.5 / 5 kg (4.5 kg lb stacks, 7 kg) have no chip yet; `setIncrement` accepts any value, so a
  free "other" input can be added when a gym needs it.
- The tracker (stream 04) should let the owner pick the gym at "Start" and offer "use here from now on" in its swap
  sheet: `preferForSlot(gym, slot, id, now)` from `gyms-core.mjs` stores exactly what this page shows.
