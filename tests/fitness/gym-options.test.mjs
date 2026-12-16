import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXERCISES, exerciseById } from '../../src/lib/fitness/catalog.mjs';
import { blockedGymSwaps, compareGymOptions, draftGymRefs, gymMatrix, gymOverride, gymSetup, previewGymMix, previewProgram, programRevision, reviewSetup } from '../../src/lib/fitness/gym-options.mjs';
import { EQUIPMENT_GROUPS, categoryById, categoriesForExercise, supportedExercises, unlinkExercise } from '../../src/lib/fitness/equipment-categories.mjs';
import { fromRemote, toRemote } from '../../src/lib/fitness/store-core.mjs';
import { inventoryItems, removeItem, saveItem } from '../../src/lib/fitness/gym-inventory.mjs';
import { newGym, setAvailability, setChecklist } from '../../src/lib/fitness/gyms.mjs';
import { exerciseAllowed } from '../../src/lib/fitness/plan-preferences.mjs';
import { defaultProgram, programDiff, resetToTemplate, setDays, setSlot, swapCandidates, swapSlot } from '../../src/lib/fitness/program-edit.mjs';
import { TEMPLATES } from '../../src/lib/fitness/templates.mjs';
import { gymCoverage, needsEquipment } from '../../src/lib/fitness/session.mjs';

const now = '2026-01-01T00:00:00.000Z';
const gym = newGym('Sample', now, 'gym-1');
const second = newGym('Annex', now, 'gym-2');
const base = defaultProgram();
const current = {
  ...base, preferences: { bodyScope: 'upper' },
  days: base.days.map(d => ({ ...d, slots: d.slots.filter(s => s.slotId !== 'C7') })),
};
const sample = { id: 'entry', name: 'Trainer 42', exerciseIds: ['plate-loaded-chest-press'], confidence: 'confirmed' };
const slot = (rows, id) => rows.find(s => s.slotId === id);
const alt = (row, id) => row.alternatives.find(a => a.id === id);
const marks = option => option.matches.map(m => m.mark);

test('all editor previews use the real swap list and exclusions without mutating the 19-slot plan', () => {
  const before = structuredClone(current);
  for (const tpl of [null, ...TEMPLATES.filter(t => !t.addon)]) {
    const plan = tpl ? resetToTemplate(tpl.id, current.goal, tpl.daysPerWeek, current.updatedAt, { from: current }) : current;
    const rows = compareGymOptions(current, [gym], tpl?.id);
    assert.deepEqual(rows.map(s => s.direct.id), plan.days.flatMap(d => d.slots.map(s => s.exerciseId)));
    for (const row of rows) {
      const choices = swapCandidates(row.direct.id).filter(c => exerciseAllowed(plan, exerciseById(c.id)));
      assert.deepEqual(row.alternatives.map(a => a.id), choices.map(c => c.id));
      for (const a of row.alternatives) {
        assert.equal(a.programOnly, !exerciseById(row.direct.id).alternatives.includes(a.id));
        assert.equal(a.equipment, exerciseById(a.id).equipment);
      }
    }
  }
  const rows = compareGymOptions(current, [gym]);
  assert.equal(rows.length, 19);
  assert.equal(alt(slot(rows, 'B6'), 'back-extension-45'), undefined);
  assert.deepEqual(alt(slot(rows, 'C5'), 'machine-preacher-curl').alsoIn, ['C2']);
  assert.deepEqual(marks(alt(slot(rows, 'A1'), 'push-up')), ['free']);
  assert.deepEqual(marks(slot(rows, 'C6').direct), ['unknown']);
  assert.deepEqual(current, before);
  assert.deepEqual(compareGymOptions({ ...base, days: [] }, [gym]), []);
});

test('manual, missing, probable, legacy, and unknown remain distinct for original and optional exercises', () => {
  const strict = setChecklist(gym, true, now);
  const marked = setAvailability(strict, 'machine-chest-press', 'missing', now);
  const linked = saveItem(marked, sample, now);
  const gyms = [
    linked,
    saveItem(second, { ...sample, confidence: 'probable' }, now),
    setAvailability(linked, sample.exerciseIds[0], 'unknown', now),
    setAvailability(linked, sample.exerciseIds[0], 'missing', now),
    { ...gym, available: EXERCISES.map(e => e.id), checked: undefined },
    setAvailability(gym, 'machine-chest-press', 'has', now),
    removeItem(linked, sample.id, now),
    saveItem(gym, { ...sample, name: 'Plate-loaded chest press', exerciseIds: [] }, now),
  ];
  const before = structuredClone(gyms);
  const row = slot(compareGymOptions(current, gyms), 'A1');
  assert.deepEqual(marks(row.direct), ['missing', 'unknown', 'missing', 'missing', 'unknown', 'has', 'missing', 'unknown']);
  const option = alt(row, sample.exerciseIds[0]);
  assert.deepEqual(marks(option), ['has', 'unknown', 'unknown', 'missing', 'unknown', 'unknown', 'unknown', 'unknown']);
  assert.equal(option.matches[1].items[0].confidence, 'probable');
  assert.equal(option.matches[2].available, false);
  assert.equal(option.matches[1].available, true);
  assert.deepEqual(gyms, before);
});

test('an observed setup remains distinct from a configured preference and from an unsupported attachment', () => {
  const profile = { ...gym, name: 'Magnum Gym', preferred: { A1: sample.exerciseIds[0] },
    notes: 'Photo-based inventory. Yandex Maps and FitHub. Confirmed: cable crossover.',
    inventory: [sample] };
  const rows = compareGymOptions(current, [profile]);
  assert.deepEqual(marks(slot(rows, 'A1').direct), ['unknown']);
  assert.deepEqual(marks(alt(slot(rows, 'A1'), sample.exerciseIds[0])), ['has']);
  const fly = slot(rows, 'B4').direct.matches[0];
  assert.equal(fly.mark, 'unknown');
  assert.match(fly.checks[0].reason.en, /pair of handles/);
});

// Synthetic notes include a supported source paragraph, then unrelated prices
// and independently recorded observations. Explicit items have their own identities.
const url = 'https://my.matterport.com/show/?m=gQhvfExUVHj';
const notes = [
  [url, 'Sample A. The official Amiryan 3D tour shows', 'Precor chest press machines.'].join(' '),
  'Pricing. Confirmed: 33 benches.',
  ['Sample tour floor 4. Assisted pull-up/dip tower with dip handles, knee-assist pad and overhead handles is visible.',
    'Labeled Precor Biceps Curl', 'machine has a preacher arm pad.', 'See', url].join(' '),
  ['Sample tour floor 4. Labeled Precor Prone Leg Curl and Leg Press machines are visible.', 'See', url].join(' '),
].join('\n\n');
const inventory = [
  ['pad', 'Biceps curl', ['machine-preacher-curl']],
  ['combo', 'Assisted tower', ['assisted-pull-up', 'assisted-dip']],
  ['prone', 'Prone leg curl', ['lying-leg-curl']],
  ['press', 'Leg press', []],
].map(([id, name, exerciseIds]) => ({
  id, name, exerciseIds, confidence: 'confirmed', source: 'Test tour, undated. Condition and weights unknown. ' + url,
}));
const profile = { ...gym, inventory, notes };

test('four explicit items coexist with old imports exactly once, even with related follow-up notes', () => {
  const before = structuredClone(profile);
  const items = inventoryItems(profile);
  assert.equal(items.length, 5);
  assert.deepEqual(items.slice(0, 4), inventory);
  assert.deepEqual(items[4].exerciseIds, ['machine-chest-press']);
  const rows = compareGymOptions(current, [profile]);
  assert.deepEqual(rows.filter(r => marks(r.direct)[0] === 'has').map(r => r.slotId), ['A1', 'B1', 'C2']);
  assert.equal(gymCoverage(current, profile).confirmed, 3);
  assert.deepEqual(marks(slot(rows, 'C1').direct), ['unknown']);
  const dip = alt(slot(rows, 'C1'), 'assisted-dip');
  assert.deepEqual(marks(dip), ['has']);
  assert.deepEqual(dip.matches[0].items, [inventory[1]]);
  assert.deepEqual(slot(rows, 'B1').direct.matches[0].items, [inventory[1]]);
  assert.deepEqual(alt(slot(rows, 'C5'), 'machine-preacher-curl').matches[0].items, [inventory[0]]);
  assert.deepEqual(marks(slot(rows, 'C5').direct), ['unknown']);
  const lower = compareGymOptions(current, [profile], 'legs-addon');
  assert.deepEqual(lower.map(r => r.slotId), previewProgram(current, 'legs-addon').days[0].slots.map(s => s.slotId));
  assert.equal(lower.length, 5);
  assert.deepEqual(marks(slot(lower, 'L2').direct), ['unknown']);
  assert.deepEqual(alt(slot(lower, 'L2'), 'lying-leg-curl').matches[0].items, [inventory[2]]);
  for (const option of [slot(lower, 'L1').direct, alt(slot(lower, 'L1'), 'seated-leg-press')]) {
    assert.deepEqual(marks(option), ['unknown']);
    assert.deepEqual(option.matches[0].items, []);
  }
  assert.deepEqual(profile, before);
});

test('manual marks, edits, unlinks and removals always win over repeated tour mentions', () => {
  const missing = setAvailability(profile, 'assisted-pull-up', 'missing', now);
  const marked = setAvailability(missing, 'machine-preacher-curl', 'unknown', now);
  const manual = setAvailability(marked, 'seated-leg-press', 'has', now);
  const before = structuredClone(manual);
  const rows = compareGymOptions(current, [manual]);
  assert.deepEqual(marks(slot(rows, 'B1').direct), ['missing']);
  assert.deepEqual(marks(alt(slot(rows, 'C1'), 'assisted-dip')), ['has']);
  assert.deepEqual(marks(slot(rows, 'C2').direct), ['unknown']);
  const press = slot(compareGymOptions(current, [manual], 'legs-addon'), 'L1');
  assert.deepEqual(marks(press.direct), ['unknown']);
  assert.deepEqual(marks(alt(press, 'seated-leg-press')), ['has']);
  assert.deepEqual(manual, before);
  const renamed = saveItem(profile, { ...inventory[0], name: 'Unit 7', confidence: 'probable' }, now);
  const unlinked = saveItem(renamed, { ...inventory[1], exerciseIds: ['assisted-pull-up'] }, now);
  const removed = removeItem(unlinked, inventory[2].id, now);
  const after = compareGymOptions(current, [removed]);
  assert.equal(inventoryItems(removed).length, 4);
  assert.equal(slot(after, 'C2').direct.matches[0].items[0].name, 'Unit 7');
  assert.deepEqual(marks(slot(after, 'C2').direct), ['unknown']);
  assert.deepEqual(marks(alt(slot(after, 'C1'), 'assisted-dip')), ['unknown']);
  assert.deepEqual(marks(slot(after, 'B1').direct), ['has']);
  assert.deepEqual(marks(alt(slot(compareGymOptions(current, [removed], 'legs-addon'), 'L2'), 'lying-leg-curl')), ['unknown']);
  assert.equal(removed.notes, notes);
});

test('a previously edited photo rack remains one entry with two explicit links after classification', () => {
  const rack = {
    id: 'note:rack', name: 'Station R', confidence: 'confirmed', source: 'Example photograph, October',
    exerciseIds: ['barbell-back-squat', 'pull-up'],
  };
  const existing = { ...gym, notes: 'Photo-based inventory. Confirmed: rack.', inventory: [rack] };
  const before = structuredClone(existing);
  assert.deepEqual(inventoryItems(existing), [rack]);
  const classified = saveItem(existing, { ...rack, categoryId: 'rack' }, now);
  for (const g of [existing, classified]) {
    assert.equal(inventoryItems(g).length, 1);
    assert.deepEqual(inventoryItems(g)[0].exerciseIds, rack.exerciseIds);
    assert.equal(inventoryItems(g)[0].source, rack.source);
    assert.deepEqual(marks(alt(slot(compareGymOptions(current, [g]), 'B1'), 'pull-up')), ['has']);
    assert.deepEqual(marks(slot(compareGymOptions(current, [g]), 'B1').direct), ['unknown']);
    assert.deepEqual(marks(alt(slot(compareGymOptions(current, [g], 'legs-addon'), 'L1'), 'barbell-back-squat')), ['has']);
  }
  assert.deepEqual(existing, before);
  assert.equal(inventoryItems(removeItem(classified, rack.id, now)).length, 0);
});

test('stable category keys and exercise mappings are immutable, catalog-backed and localized', () => {
  const entries = EQUIPMENT_GROUPS.flatMap(g => g.entries);
  assert.equal(new Set(entries.map(c => c.id)).size, entries.length);
  assert.ok(Object.isFrozen(EQUIPMENT_GROUPS));
  for (const group of EQUIPMENT_GROUPS) {
    assert.ok(Object.isFrozen(group) && Object.isFrozen(group.entries) && Object.isFrozen(group.name));
  }
  for (const c of entries) {
    assert.match(c.id, /^[a-z][a-z0-9-]*$/);
    assert.equal(categoryById(c.id), c);
    assert.ok(c.name.en && c.name.ru);
    assert.ok(Object.isFrozen(c) && Object.isFrozen(c.name) && Object.isFrozen(c.exerciseIds));
    for (const id of c.exerciseIds) {
      assert.ok(exerciseById(id));
      assert.ok(categoriesForExercise(id).includes(c));
    }
  }
  for (const exercise of EXERCISES) {
    assert.equal(categoriesForExercise(exercise.id).length > 0, needsEquipment(exercise.id), exercise.id);
  }
  assert.deepEqual(categoriesForExercise('cable-fly').map(c => c.id), ['fly-pair']);
  assert.deepEqual(categoriesForExercise('leg-press-45').map(c => c.id), ['leg-press-sled-45']);
  assert.deepEqual(categoriesForExercise('pull-up').map(c => c.id), ['pull-up-bar']);
  assert.throws(() => saveItem(gym, { ...sample, categoryId: 'made-up' }, now), /category/);
});

test('names never grant coverage and a broad setup is not an exercise match', () => {
  for (const categoryId of [undefined, 'rack', 'leg-press', 'crossover', 'cable-station', 'flat-bench', 'barbell']) {
    const item = { ...sample, name: 'Cable fly + pull-up + seated leg press', categoryId, exerciseIds: [] };
    const g = saveItem(gym, item, now);
    assert.equal(gymCoverage(current, g).confirmed, 0);
    assert.deepEqual(supportedExercises(item), []);
    for (const template of ['', 'legs-addon']) {
      for (const row of compareGymOptions(current, [g], template)) {
        assert.ok([row.direct, ...row.alternatives].every(o => !marks(o).includes('has')));
      }
    }
  }
  const unsupported = { ...sample, categoryId: 'future-key' };
  assert.deepEqual(supportedExercises(unsupported), sample.exerciseIds);
  const g = saveItem(gym, { ...sample, categoryId: 'high-rope', exerciseIds: [] }, now);
  assert.deepEqual(gymCoverage(current, g).rows.filter(r => r.mark === 'has').map(r => r.id), ['cable-pushdown']);
});

test('category matches honor confidence, overrides, unlinks, reclassification and sync round trips', () => {
  const tower = { id: 'one', name: '', categoryId: 'assisted-pull-dip', confidence: 'confirmed', exerciseIds: [] };
  const g = saveItem(gym, tower, now);
  const marked = setAvailability(g, 'assisted-dip', 'missing', now);
  const unknown = setAvailability(g, 'assisted-dip', 'unknown', now);
  const probable = saveItem(g, { ...tower, confidence: 'probable' }, now);
  const unlinked = saveItem(g, unlinkExercise(tower, 'assisted-dip'), now);
  const { record } = toRemote('gyms', unlinked, { userId: 'tester' });
  const synced = fromRemote('gyms', record);
  const gyms = [g, probable, marked, unknown, synced];
  const rows = compareGymOptions(current, gyms);
  assert.deepEqual(marks(slot(rows, 'B1').direct), ['has', 'unknown', 'has', 'has', 'has']);
  assert.deepEqual(marks(alt(slot(rows, 'C1'), 'assisted-dip')), ['has', 'unknown', 'missing', 'unknown', 'unknown']);
  assert.deepEqual(inventoryItems(synced), unlinked.inventory);
  assert.deepEqual(gymCoverage(current, g).rows.filter(r => r.mark === 'has').map(r => r.id), ['assisted-pull-up']);
  const explicit = { ...tower, exerciseIds: ['assisted-pull-up'] };
  assert.deepEqual(supportedExercises(explicit), ['assisted-pull-up', 'assisted-dip']);
  assert.deepEqual(supportedExercises({ ...explicit, categoryId: 'rack' }), ['assisted-pull-up']);
  assert.deepEqual(supportedExercises(unlinkExercise(explicit, 'assisted-pull-up')), ['assisted-dip']);
  assert.deepEqual(supportedExercises({ ...tower, categoryId: 'leg-curl-prone' }), ['lying-leg-curl']);
  assert.deepEqual(supportedExercises({ ...tower, categoryId: 'extension-bench-45' }), ['back-extension-45']);
});

test('matrix groups the real 19 exercises by day in program order, across every gym and template', () => {
  const gyms = [gym, second, { ...gym, id: 'third' }, { ...second, id: 'fourth' }];
  for (const id of ['', ...TEMPLATES.map(t => t.id)]) {
    const p = previewProgram(current, id);
    const rows = compareGymOptions(current, gyms, id);
    if (!id) assert.equal(rows.length, 19);
    assert.deepEqual(rows.map(r => [r.dayNumber, r.dayKey, r.dayName, r.slotId]),
      p.days.flatMap((d, i) => d.slots.map(s => [i + 1, d.key, d.name, s.slotId])));
    for (const row of rows) {
      for (const o of [row.direct, ...row.alternatives]) {
        assert.deepEqual(o.matches.map(m => m.gym.id), gyms.map(g => g.id));
      }
    }
  }
});

test('probable, questioned, strict, legacy, explicitly absent and no-equipment cells have distinct semantics', () => {
  const id = sample.exerciseIds[0];
  const likely = saveItem(gym, { ...sample, confidence: 'probable' }, now);
  const confirmed = saveItem(gym, sample, now);
  const allHere = { ...gym, available: EXERCISES.map(e => e.id), checked: undefined };
  const strict = setChecklist(second, true, now);
  const list = [likely, setAvailability(likely, id, 'unknown', now), confirmed,
    setAvailability(confirmed, id, 'missing', now), setAvailability(likely, id, 'has', now), allHere, strict,
    setAvailability(gym, 'push-up', 'missing', now)];
  const row = slot(compareGymOptions(current, list), 'A1');
  const press = alt(row, id);
  assert.deepEqual(press.matches.map(m => m.evidence),
    ['probable', 'unknown', 'has', 'missing', 'has', 'unknown', 'unknown', 'unknown']);
  assert.deepEqual(press.matches.map(m => m.previewable), [true, true, true, false, true, true, true, true]);
  assert.deepEqual(press.matches.map(m => m.feasible), [false, false, true, false, true, false, false, false]);
  const free = alt(row, 'push-up').matches;
  assert.equal(free[0].evidence, 'free');
  assert.equal(free[0].feasible, true);
  assert.equal(free[6].evidence, 'free');
  assert.equal(free[6].feasible, false);
  assert.equal(free[7].evidence, 'missing');
  assert.equal(free[7].feasible, false);
});

const pickPress = { dayKey: 'A', slotId: 'A1', from: 'machine-chest-press', to: 'plate-loaded-chest-press' };
const pickFly = { dayKey: 'A', slotId: 'A3', from: 'pec-deck', to: 'cable-fly' };
const pickPull = { dayKey: 'B', slotId: 'B1', from: 'assisted-pull-up', to: 'pull-up' };
const targetGym = setAvailability(setAvailability(saveItem(gym, sample, now), 'cable-fly', 'has', now), 'pull-up', 'has', now);
const mix = { gymId: gym.id, programId: current.id, choices: [pickPress, pickFly, pickPull] };

test('multiple preview choices use editor swaps across days, keeping manual edits, pairs, gym and saved plan intact', () => {
  const draft = setSlot(current, 'A', 'A3', { restSec: 120 }, now);
  const before = structuredClone({ draft, current, targetGym, mix });
  const result = previewGymMix(draft, targetGym, mix, now);
  assert.deepEqual(result, mix.choices.reduce((p, c) => swapSlot(p, c.dayKey, c.slotId, c.to, now), draft));
  assert.deepEqual(programDiff(draft, result).filter(line => line.kind === 'swap').map(line => line.slotId), ['A1', 'A3', 'B1']);
  assert.equal(result.days[0].slots[2].superset, draft.days[0].slots[2].superset);
  assert.equal(result.days[0].slots[2].restSec, draft.days[0].slots[2].restSec);
  assert.deepEqual({ draft, current, targetGym, mix }, before);
  const floor = { ...mix, choices: [{ ...pickPress, to: 'push-up' }] };
  assert.equal(previewGymMix(current, gym, floor, now).days[0].slots[0].exerciseId, 'push-up');
});

test('reject a stale or unsupported batch in full, even when a changed slot is on a hidden day', () => {
  const rejected = (plan, g, batch = mix) => assert.equal(previewGymMix(plan, g, batch, now), null);
  rejected(current, { ...targetGym, id: second.id });
  rejected({ ...current, id: 'new-version' }, targetGym);
  rejected(swapSlot(current, 'B', 'B1', 'chin-up', now), targetGym);
  rejected(current, setAvailability(targetGym, 'pull-up', 'missing', now));
  rejected(current, setAvailability(targetGym, pickPress.to, 'unknown', now));
  rejected(current, saveItem(targetGym, { ...sample, confidence: 'probable' }, now));
  rejected(current, targetGym, { ...mix, choices: [pickPress, pickPress] });
  rejected(current, targetGym, { ...mix, choices: [{ ...pickFly, to: 'push-up' }] });
  rejected(current, targetGym, { ...mix, choices: [{ ...pickFly, dayKey: 'B' }] });
  rejected(current, setAvailability(gym, 'hammer-curl', 'has', now), {
    ...mix, choices: [{ dayKey: 'C', slotId: 'C2', from: 'machine-preacher-curl', to: 'hammer-curl' }],
  });
});

test('preview warns about Train preferences without applying them to the plan or rewriting them', () => {
  const preference = { ...gym, preferred: { A1: 'plate-loaded-chest-press' } };
  const floor = { ...pickPress, to: 'push-up' };
  const candidate = previewGymMix(current, preference, { ...mix, choices: [floor] }, now);
  assert.equal(gymOverride(candidate, preference, floor), 'plate-loaded-chest-press');
  assert.equal(gymOverride(candidate, gym, floor), null);
  assert.equal(gymOverride(candidate, setAvailability(preference, preference.preferred.A1, 'missing', now), floor), null);
  assert.equal(candidate.days[0].slots[0].exerciseId, 'push-up');
  assert.deepEqual(preference.preferred, { A1: 'plate-loaded-chest-press' });
});

// Simulate the evidence snapshot on the Preview button, not a new availability mark.
function reviewAt(g, ...choices) {
  const rows = compareGymOptions(current, [g]);
  return { ...mix, gymId: g.id, choices: choices.map(c => {
    return { ...c, reviewed: reviewSetup(alt(slot(rows, c.slotId), c.to).matches[0]) };
  }) };
}

test('uncertain previews mix with confirmed choices across days and never grant equipment coverage', () => {
  const likely = saveItem(gym, { ...sample, confidence: 'probable', source: 'Synthetic observation' }, now);
  const g = setAvailability(likely, pickPull.to, 'has', now);
  const batch = reviewAt(g, pickPress, pickFly, pickPull);
  const snapshot = structuredClone({ g, current, batch });
  const before = gymCoverage(current, g);
  const draft = previewGymMix(current, g, batch, now);
  assert.deepEqual(programDiff(current, draft).filter(l => l.kind === 'swap').map(l => l.slotId), ['A1', 'A3', 'B1']);
  const rows = compareGymOptions(draft, [g]);
  assert.deepEqual(batch.choices.map(c => slot(rows, c.slotId).direct.matches[0].evidence), ['probable', 'unknown', 'has']);
  for (const c of [pickPress, pickFly]) {
    const m = gymSetup(g, c.to);
    assert.ok(m.uncertain && m.previewable && !m.feasible);
    assert.equal(m.mark, 'unknown');
    assert.equal(gymCoverage(draft, g).rows.find(r => r.id === c.to).mark, 'unknown');
  }
  assert.deepEqual(gymCoverage(current, g), before);
  assert.deepEqual({ g, current, batch }, snapshot);
});

test('a strict checklist can restrict Train without blocking tentative previews or becoming an absence', () => {
  const strict = setAvailability(setChecklist(gym, true, now), 'machine-chest-press', 'has', now);
  for (const g of [strict, saveItem(strict, { ...sample, confidence: 'probable' }, now)]) {
    const old = structuredClone(g);
    const choice = reviewAt(g, pickPress);
    const m = gymSetup(g, pickPress.to);
    assert.equal(m.available, false);
    assert.equal(m.previewable, true);
    assert.equal(m.feasible, false);
    assert.equal(m.evidence, g === strict ? 'unknown' : 'probable');
    const draft = previewGymMix(current, g, choice, now);
    assert.equal(draft.days[0].slots[0].exerciseId, pickPress.to);
    assert.equal(gymOverride(draft, g, pickPress), 'machine-chest-press');
    assert.deepEqual(g, old);
  }
});

test('a missing setup cannot be selected even with an explicit preview, including equipment-free movements', () => {
  for (const c of [pickPress, { ...pickPress, to: 'push-up' }]) {
    const blocked = setAvailability(targetGym, c.to, 'missing', now);
    assert.equal(gymSetup(blocked, c.to).evidence, 'missing');
    assert.equal(gymSetup(blocked, c.to).previewable, false);
    assert.equal(previewGymMix(current, blocked, reviewAt(blocked, c), now), null);
    assert.equal(previewGymMix(current, blocked, reviewAt(gym, c), now), null);
  }
});

test('a stale preview stops the whole mix until the changed evidence or checklist is reviewed again', () => {
  const likely = saveItem(gym, { ...sample, confidence: 'probable' }, now);
  const prior = reviewAt(likely, pickPull, pickPress);
  const questioned = setAvailability(likely, pickPress.to, 'unknown', now);
  assert.equal(gymSetup(questioned, pickPress.to).evidence, 'unknown');
  for (const changed of [questioned, setChecklist(likely, true, now), saveItem(likely, sample, now)]) {
    assert.equal(previewGymMix(current, changed, prior, now), null);
    assert.ok(previewGymMix(current, changed, reviewAt(changed, pickPull, pickPress), now));
  }
  const stale = reviewAt(targetGym, pickPress);
  assert.equal(previewGymMix(current, likely, stale, now), null);
  assert.equal(previewGymMix(current, gym, stale, now), null);
});

test('replacing a probable observation with a different source requires a fresh preview', () => {
  const item = { ...sample, confidence: 'probable', source: 'Synthetic source A' };
  const first = saveItem(gym, item, now);
  const next = saveItem(first, { ...item, source: 'Synthetic source B' }, now);
  const prior = reviewAt(first, pickPress);
  assert.equal(gymSetup(next, pickPress.to).evidence, 'probable');
  assert.equal(previewGymMix(current, next, prior, now), null);
  assert.ok(previewGymMix(current, next, reviewAt(next, pickPress), now));
  assert.ok(previewGymMix(current, setAvailability(first, 'pec-deck', 'missing', now), prior, now));
});

test('draft references recheck current evidence across gyms without affecting manual edits', () => {
  const first = saveItem(gym, { ...sample, confidence: 'probable', source: 'Synthetic fixture' }, now);
  const a = reviewAt(first, pickPress);
  const b = reviewAt(second, pickPull);
  const one = previewGymMix(current, first, a, now);
  const two = previewGymMix(one, second, b, now);
  const refs = draftGymRefs(current, two, draftGymRefs(current, one, [], a), b);
  assert.deepEqual(refs, [
    { gymId: first.id, dayKey: 'A', slotId: 'A1', to: pickPress.to, reviewed: a.choices[0].reviewed },
    { gymId: second.id, dayKey: 'B', slotId: 'B1', to: pickPull.to, reviewed: b.choices[0].reviewed },
  ]);
  const gyms = { [first.id]: first, [second.id]: second };
  assert.deepEqual(blockedGymSwaps(gyms, refs), []);
  for (const change of [{ source: 'Changed' }, { confidence: 'unknown' }, { visibleCount: 3 }]) {
    const changed = saveItem(first, { ...first.inventory[0], ...change }, now);
    assert.deepEqual(blockedGymSwaps({ ...gyms, [first.id]: changed }, refs), [refs[0]]);
    const checked = { ...refs[0], reviewed: reviewSetup(gymSetup(changed, refs[0].to)) };
    assert.deepEqual(blockedGymSwaps({ ...gyms, [first.id]: changed }, [checked, refs[1]]), []);
  }
  const absent = { ...gyms, [second.id]: setAvailability(second, pickPull.to, 'missing', now) };
  assert.deepEqual(blockedGymSwaps(absent, refs), [refs[1]]);
  assert.deepEqual(blockedGymSwaps({ [first.id]: first }, refs), [refs[1]]);
  const edited = swapSlot(two, 'B', 'B1', 'chin-up', now);
  const manual = draftGymRefs(current, edited, refs);
  assert.deepEqual(manual, [refs[0]]);
  assert.deepEqual(blockedGymSwaps(absent, manual), []);
  assert.deepEqual(draftGymRefs(current, current, refs), []);
  assert.deepEqual(draftGymRefs(current, edited), []);
});

test('a change of schedule preserves the gym restriction for both renumbered and redistributed swaps', () => {
  const choice = { dayKey: 'C', slotId: 'C1', from: 'triceps-press-machine', to: 'assisted-dip' };
  const g = setAvailability(gym, choice.to, 'has', now);
  const batch = reviewAt(g, choice);
  const absent = { [g.id]: setAvailability(g, choice.to, 'missing', now) };
  for (const p of [base, current]) {
    const draft = previewGymMix(p, g, batch, now);
    const old = draftGymRefs(p, draft, [], batch);
    const next = setDays(draft, 2, now);
    const moved = draftGymRefs(p, next, old, null, draft);
    const day = next.days.find(d => d.slots.some(s => s.exerciseId === choice.to));
    assert.equal(moved.length, 1);
    assert.notEqual(day.key, choice.dayKey);
    assert.equal(moved[0].dayKey, day.key);
    assert.equal(moved[0].slotId, day.slots.find(s => s.exerciseId === choice.to).slotId);
    assert.deepEqual(blockedGymSwaps(absent, moved), moved);
    assert.deepEqual(blockedGymSwaps({ [g.id]: g }, moved), []);
    assert.deepEqual(draftGymRefs(p, next, moved, null, next), moved);
  }
});

test('program versions and starting plan changes invalidate a pending matrix selection', () => {
  const batch = { ...reviewAt(gym, pickPress), revision: programRevision(current) };
  for (const plan of [{ ...current, version: current.version + 1 }, { ...current, updatedAt: now },
    defaultProgram('strength', 3), defaultProgram('hypertrophy', 2)]) {
    assert.equal(plan.id, current.id);
    assert.equal(previewGymMix(plan, gym, batch, now), null);
  }
});

test('every single-gym cell stays associated with its original day, slot and alternative in every preview', () => {
  const gyms = [targetGym, second, setChecklist({ ...second, id: 'strict' }, true, now),
    saveItem({ ...gym, id: 'likely' }, { ...sample, confidence: 'probable' }, now)];
  const before = structuredClone({ gyms, current });
  for (const template of ['', ...TEMPLATES.map(t => t.id)]) {
    const all = gymMatrix(current, gyms, template);
    for (const [index, g] of gyms.entries()) {
      const focused = gymMatrix(current, [g], template);
      assert.deepEqual(focused.days, all.days);
      const cells = (view, day, i) => view.rows.filter(r => r.dayKey === day).flatMap(r =>
        [r.direct, ...r.alternatives].map(o => [r.dayKey, r.slotId, o.id, o.matches[i]]));
      for (const day of all.days) {
        assert.deepEqual(cells(focused, day.dayKey, 0), cells(all, day.dayKey, index));
      }
    }
  }
  assert.deepEqual({ gyms, current }, before);
});
