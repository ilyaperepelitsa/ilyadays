import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXERCISES, alternativesFor, exerciseById, searchExercises } from '../../src/lib/fitness/catalog.mjs';
import { categoriesForExercise, categoryById } from '../../src/lib/fitness/equipment-categories.mjs';
import { effectiveAvailability, inventoryView, planAtGym, resolveSlot } from '../../src/lib/fitness/gyms-core.mjs';
import { GYM_CATALOG } from '../../src/lib/fitness/gyms.mjs';
import { gymMatrix, gymSetup } from '../../src/lib/fitness/gym-options.mjs';
import { enforcePlanPreferences, exerciseAllowed, trainingPreferences, uncoveredFocus } from '../../src/lib/fitness/plan-preferences.mjs';
import { swapCandidates, swapSlot } from '../../src/lib/fitness/program-edit.mjs';
import { incrementFor, initialState, nextState, substituteState } from '../../src/lib/fitness/progression.mjs';
import { planSession, resolveExercise } from '../../src/lib/fitness/session.mjs';
import { emptySnapshot, fromRemote, toRemote } from '../../src/lib/fitness/store-core.mjs';
import { floorPriority, lumbarHint, setupNotice, swapAvailability, swapFit, swapSetup } from '../../src/lib/fitness/swap-info.mjs';
import { isSwapVariant } from '../../src/lib/fitness/swap-rules.mjs';
import { buildProgram } from '../../src/lib/fitness/templates.mjs';
import { params, sets } from './engine-fixtures.mjs';
import { activePlan, adjustSet, startSession, stepsFor, swapChoices } from '../../src/lib/fitness/tracker.mjs';

const now = '2026-11-01T08:00:00.000Z';
const upper = enforcePlanPreferences({
  ...buildProgram({ templateId: 'owner-3day-upper', goal: 'recomp', now }),
  preferences: trainingPreferences({ bodyScope: 'upper', focusGroups: ['lower-back', 'abs'] }),
});
const gym = { id: 'test', name: 'Test gym', available: [], missing: [], preferred: {}, updatedAt: now };
const back = 'lower-back-machine';
const dual = 'dual-back-extension';
const prone = 'prone-chest-lift';
const b6 = upper.days[1].slots.find(s => s.slotId === 'B6');
const atSlot = (plan, slot) => plan.exercises.find(p => p.slotId === slot);
const added = { A6: 'standing-cable-crunch', B5: 'band-face-pull', B6: dual, B7: 'band-pallof-press', C5: 'rope-hammer-curl' };

test('audit the 19 upper-body slots across Train, Program and the gym comparison', () => {
  const before = structuredClone({ upper, gym });
  const rows = gymMatrix(upper, [gym]).rows;
  assert.equal(rows.length, 19);
  for (const { dayKey, slotId, direct, alternatives } of rows) {
    const plan = planSession({ program: upper, dayKey, gym, now });
    const planned = atSlot(plan, slotId);
    assert.equal(planned.exerciseId, direct.id);
    const choices = swapChoices(planned, gym).options;
    const programIds = alternatives.map(a => a.id);
    assert.ok(choices.length && choices.every(id => programIds.includes(id)), slotId);
    assert.ok(choices.some(id => !floorPriority(id)), slotId);
    for (const id of programIds) {
      assert.ok(exerciseAllowed(upper, exerciseById(id)), id);
      for (const lang of ['en', 'ru']) assert.ok(swapSetup(id, lang), id);
    }
    if (added[slotId]) {
      assert.equal(choices[0], added[slotId]);
      assert.equal(programIds[0], added[slotId]);
      assert.equal(alternatives[0].matches[0].feasible, false);
      assert.equal(alternatives[0].matches[0].evidence, 'unknown');
    }
  }
  assert.deepEqual({ upper, gym }, before);
  assert.ok(!swapCandidates('triceps-press-machine').some(a => a.id === 'high-to-low-cable-fly'));
});

test('lumbar machine absence does not force a different movement, load or profile', () => {
  const missing = { ...gym, missing: [back] };
  const planned = atSlot(planSession({ program: upper, dayKey: 'B', gym: missing, now }), 'B6');
  assert.equal(planned.exerciseId, back);
  assert.equal(resolveSlot(b6, missing, GYM_CATALOG, upper), back);
  const row = planAtGym(upper, missing, GYM_CATALOG).days[1].slots.find(s => s.slotId === "B6");
  assert.deepEqual(row.choices, [dual, prone, 'bird-dog']);
  assert.equal(row.automaticId, back);
  assert.deepEqual(swapChoices(planned, missing).options, [dual, prone, 'bird-dog']);
  const explicit = { ...missing, preferred: { B6: dual } };
  assert.equal(resolveExercise(b6, explicit, undefined, upper), dual);
  assert.equal(resolveSlot(b6, explicit, GYM_CATALOG, upper), dual);
  for (const id of ['back-extension-45', 'reverse-hyperextension', 'suitcase-carry']) {
    assert.equal(swapSlot(upper, 'B', 'B6', id, now), upper);
    assert.equal(resolveExercise(b6, { ...missing, preferred: { B6: id } }, undefined, upper), back);
  }
  const strict = { ...gym, available: [back, 'machine-crunch', 'cable-fly'] };
  assert.deepEqual(swapChoices(planned, strict).options, []);
  assert.equal(gymSetup(strict, dual).evidence, 'unknown');
  assert.deepEqual(alternativesFor(back, { ...strict, available: [dual], missing: [dual] }), []);
  assert.deepEqual(uncoveredFocus(swapSlot(upper, 'B', 'B6', prone, now)), []);
  assert.equal(b6.exerciseId, back);
});

test('each new variant is searchable, uses its own setup and starts with fresh calibration in both directions', () => {
  const oldIds = EXERCISES.filter(e => !isSwapVariant(e.id)).map(e => e.id);
  const legacy = inventoryView({ ...gym, available: oldIds }, GYM_CATALOG);
  assert.equal(effectiveAvailability(legacy, back).mark, 'unknown');
  for (const id of [prone, ...Object.values(added)]) {
    const ex = exerciseById(id);
    for (const lang of ['en', 'ru']) assert.ok(searchExercises(ex.name[lang], lang).some(e => e.id === id));
    const base = exerciseById(ex.alternatives[0]);
    for (const [from, to] of [[base, ex], [ex, base]]) {
      const state = { ...initialState(from, { now }), workingKg: 90, sessions: 24 };
      const opts = { now, repRange: to.repRange, rir: 2 };
      assert.deepEqual(substituteState(state, from, to, opts), initialState(to, opts), to.id);
    }
    if (id === prone) continue;
    assert.equal(effectiveAvailability(legacy, id).mark, 'unknown');
    assert.match(swapAvailability(id, null, 'en'), /unverified/);
    assert.match(swapAvailability(id, { ...gym, missing: [id] }, 'ru'), /нет в зале/);
    assert.deepEqual(categoriesForExercise(id).flatMap(c => c.exerciseIds), [id]);
    for (const key of ['crossover', 'ab-crunch', 'band-light', 'cable-station', 'low-row']) {
      assert.ok(!categoryById(key).exerciseIds.includes(id));
    }
  }
});

test('a deliberate Train swap survives reload with a frozen plan and leaves records alone', () => {
  const prescription = planSession({ program: upper, dayKey: 'B', now });
  const session = startSession({ program: upper, dayKey: 'B', now, plan: { program: upper, prescription, states: {}, gym: null } });
  const snapshot = { ...emptySnapshot(), sessions: { [session.id]: session } };
  const before = structuredClone(snapshot);
  for (const id of [dual, prone, 'bird-dog']) {
    const plan = activePlan({ snapshot, session: structuredClone(session), program: upper, swaps: { B6: id } });
    const used = atSlot(plan, 'B6');
    assert.equal(used.exerciseId, id);
    assert.ok(used.alternatives.includes(back));
    assert.equal(used.calibration, true);
    assert.doesNotMatch(used.note.en, /equivalent/);
    if (id === prone) assert.ok(used.sets.every(s => s.weightKg === 0));
  }
  const draft = swapSlot(upper, 'B', 'B6', dual, now);
  assert.equal(fromRemote('programs', toRemote('programs', draft).record).days[1].slots.find(s => s.slotId === 'B6').exerciseId, dual);
  assert.deepEqual(snapshot, before);
  assert.equal(atSlot(activePlan({ snapshot, session, program: upper }), 'B6').exerciseId, back);
});

test('a previously frozen fallback remains usable and does not acquire new options', () => {
  const oldGym = { ...gym, missing: [back] };
  const prescription = planSession({ program: upper, dayKey: 'B', gym: { ...oldGym, preferred: { B6: 'bird-dog' } }, now });
  atSlot(prescription, 'B6').alternatives = [];
  const session = startSession({ program: upper, dayKey: 'B', now, gymId: gym.id,
    plan: { program: upper, prescription, states: {}, gym: oldGym } });
  const snapshot = { ...emptySnapshot(), gyms: { [gym.id]: oldGym } };
  assert.deepEqual(activePlan({ snapshot, session, program: upper }), prescription);
});

test('bilingual labels identify equipment, floor position and changes in training goal', () => {
  for (const lang of ['en', 'ru']) {
    assert.match(lumbarHint(back, lang), /crunch-only|только для пресса/);
    assert.match(swapSetup(dual, lang), /restraint|фиксатор/);
    assert.match(swapSetup('bird-dog', lang), /hands and knees|четвереньках/);
    assert.match(swapFit(back, 'bird-dog', lang), /Stability only|Только стабилизация/);
    assert.match(swapFit(back, prone, lang), /Partial|Частичная/);
    assert.match(swapSetup('band-pallof-press', lang), /chest-height|уровне груди/);
    assert.match(swapFit('pallof-press', 'cable-woodchop', lang), /rotation|поворот/);
    assert.match(swapSetup('rope-hammer-curl', lang), /Low pulley|Нижний блок/);
    assert.match(swapSetup('standing-cable-crunch', lang), /High pulley|Верхний блок/);
    assert.match(swapSetup('reverse-crunch', lang), /Flat bench|скамья/);
    assert.ok(floorPriority('standing-cable-crunch') < floorPriority('cable-crunch'));
  }
});

test('missing, checklist and unverified setups stay visible after choosing a swap', () => {
  assert.match(setupNotice(back, { ...gym, missing: [back] }, 'en'), /Marked missing.*Swap or skip/);
  assert.match(setupNotice('pallof-press', { ...gym, checklist: true }, 'ru'), /Нет в списке.*пропустите/);
  assert.match(setupNotice(dual, null, 'en'), /Unverified setup.*restraint/);
  assert.match(setupNotice('band-face-pull', gym, 'ru'), /не проверено.*крепление/);
  assert.equal(setupNotice(dual, { ...gym, checked: [dual] }, 'en'), '');
  assert.equal(setupNotice(prone, gym, 'ru'), '');
});

test('unloaded variants never suggest added kilos, even with a gym override or top-range sets', () => {
  for (const id of [prone, 'band-face-pull', 'band-pallof-press']) {
    const e = exerciseById(id);
    const g = { ...gym, increments: { [e.equipment]: 2.5, [id]: 5 } };
    assert.equal(incrementFor(e, g), 0);
    assert.equal(stepsFor(e, g).kg, 0);
    assert.equal(adjustSet({ kg: 0, reps: 8, rir: 2 }, { kgDelta: 5 }, e).kg, 0);
    const first = initialState(e, { now, gym: g, repRange: [8, 12], rir: 2 });
    assert.doesNotMatch(first.note.en, /add load/);
    assert.doesNotMatch(first.note.ru, /добавьте отягощение/);
    const mature = { ...first, sessions: 3, targetReps: 12, baseline: { status: 'established' } };
    const next = nextState(mature, sets(0, [12, 12], 2, { exerciseId: id }), params({ repRange: [8, 12] }), e, now, { gym: g });
    assert.equal(next.state.workingKg, 0);
    assert.match(next.note.en, /without added weights/);
    assert.match(next.note.ru, /без дополнительного веса/);
  }
});

test('the wide press and the oblique crunch can be found, chosen for good, and never replace a machine by themselves', () => {
  for (const [day, from, to, words] of [['A', 'machine-chest-press', 'wide-chest-press', 'wide angle chest'], ['A', 'machine-crunch', 'oblique-crunch-machine', 'oblique crunch']]) {
    const slot = upper.days.find(d => d.key === day).slots.find(s => s.exerciseId === from);
    const planned = atSlot(planSession({ program: upper, dayKey: day, gym, now }), slot.slotId);
    assert.equal(planned.exerciseId, from);
    assert.ok(swapChoices(planned, gym).options.includes(to), to);
    assert.equal(resolveExercise(slot, { ...gym, preferred: { [from]: to } }, undefined, upper), to, 'the choice stays');
    assert.notEqual(resolveExercise(slot, { ...gym, missing: [from] }, undefined, upper), to, 'only by choice');
    assert.equal(searchExercises(words, 'en')[0].id, to);
    const start = initialState(exerciseById(to), { now, repRange: exerciseById(to).repRange, rir: 2, gym });
    assert.ok(start.workingKg > 0 && start.workingKg <= 20);
  }
});
