import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { newGym, setAvailability } from '../../src/lib/fitness/gyms.mjs';
import { inventoryItems, removeItem, saveItem } from '../../src/lib/fitness/gym-inventory.mjs';
import { displayCategory, suggestedCategory } from '../../src/lib/fitness/legacy-equipment.mjs';
import { categoryById, supportedExercises, unlinkExercise } from '../../src/lib/fitness/equipment-categories.mjs';
import { defaultProgram } from '../../src/lib/fitness/program-edit.mjs';
import { gymCoverage } from '../../src/lib/fitness/session.mjs';
import { compareGymOptions } from '../../src/lib/fitness/gym-options.mjs';
import { TEMPLATES } from '../../src/lib/fitness/templates.mjs';

const now = '2026-01-01T00:00:00Z';
const program = defaultProgram();
const base = newGym('Sample facility', now, 'fixture');
const manual = { id: 'manual', name: 'Test model', confidence: 'confirmed', exerciseIds: [], visibleCount: 1 };
const source = 'Test record · https://my.matterport.com/show/?m=gQhvfExUVHj';
const fixture = {
  ...base, preferred: { A1: 'plate-loaded-chest-press' },
  notes: [
    'Photo-based inventory. Visible cardio: 11 treadmills. Free weights: dumbbells.',
    'Confirmed: cable crossover, plates, squat/half racks. Probable: hack squat, rowing machine.',
    'Unverified: stationary bikes.\n\nPricing. Confirmed: 30 mats.',
  ].join(' '),
  inventory: [
    { ...manual, id: 'note:squat/half racks', name: 'Squat/half racks', source: 'Inspection', exerciseIds: ['pull-up', 'barbell-back-squat'] },
    { ...manual, id: 'pad', source, name: 'Biceps curl with preacher arm pad', exerciseIds: ['machine-preacher-curl'] },
    { ...manual, id: 'station', source, name: 'Assisted pull-up/dip tower', exerciseIds: ['assisted-pull-up', 'assisted-dip'] },
    { ...manual, id: 'press', source, name: 'Leg press' },
    { ...manual, id: 'prone', source, name: 'Prone leg curl', exerciseIds: ['lying-leg-curl'] },
  ],
};

test('new categories are distinct, opt-in and leave every program comparison intact', () => {
  const before = structuredClone(fixture);
  const existing = inventoryItems(fixture);
  const paths = g => ['', ...TEMPLATES.map(t => t.id)].flatMap(id => compareGymOptions(program, [g], id)
    .flatMap(row => [row.direct, ...row.alternatives].map(o => [o.id, o.matches[0].mark, o.matches[0].available])));
  let gym = fixture;
  const additions = ['ghd-horizontal', 'medicine-ball', 'gymnastic-rings', 'stability-ball', 'foam-roller',
    'rebounder', 'aerial-hammock'];
  for (const id of additions) {
    const category = categoryById(id);
    assert.equal(category.id, id);
    assert.ok(category.name.en && category.name.ru);
    assert.deepEqual(category.exerciseIds, []);
    const entry = { ...manual, id, name: category.name.en, source: 'Sample observation' };
    assert.equal(suggestedCategory(entry)?.id, undefined);
    for (const confidence of ['unknown', 'probable', 'confirmed']) {
      const selected = { ...entry, categoryId: id, confidence };
      gym = saveItem(gym, selected, now);
      assert.deepEqual(supportedExercises(selected), []);
      assert.deepEqual(inventoryItems(gym).find(i => i.id === id), selected);
    }
  }
  assert.deepEqual(categoryById('hack-squat').exerciseIds, ['hack-squat']);
  assert.deepEqual(categoryById('extension-bench-45').exerciseIds, ['back-extension-45']);
  assert.deepEqual(categoryById('reverse-hyper').exerciseIds, ['reverse-hyperextension']);
  assert.deepEqual(inventoryItems(gym).slice(additions.length), existing);
  assert.deepEqual(paths(gym), paths(fixture));
  assert.deepEqual(gymCoverage(program, gym).rows, gymCoverage(program, fixture).rows);
  assert.deepEqual(fixture, before);
});

test('preview requires an exact reviewed identity or citation and compatible links, never a free-text guess', () => {
  const before = structuredClone(fixture);
  const items = inventoryItems(fixture);
  assert.equal(items.length, 12);
  const expected = ['rack', 'preacher-machine', 'assisted-pull-dip', 'leg-press', 'leg-curl-prone',
    'treadmill', 'dumbbells', 'crossover', 'plates', 'hack-squat', undefined, 'bike'];
  assert.deepEqual(items.map(i => suggestedCategory(i)?.id), expected);
  assert.equal(items[5].visibleCount, 11);
  assert.equal(items[9].confidence, 'probable');
  assert.equal(items[11].confidence, 'unknown');
  assert.deepEqual(fixture, before);
  const tower = fixture.inventory[2];
  for (const record of [
    { ...manual, name: 'Treadmills' },
    { ...tower, source: '' }, { ...tower, source: source + 'other' },
    { ...tower, exerciseIds: ['assisted-pull-up'] },
    { ...tower, excludedCategoryExerciseIds: ['assisted-dip'] },
    { ...tower, leaveUnclassified: true },
    { ...tower, name: 'Possibly assisted pull-up/dip tower' },
    { ...tower, categoryId: 'future-category' },
    { ...items[5], name: 'Repurposed unit' }, { ...items[6], exerciseIds: [] },
  ]) assert.equal(suggestedCategory(record), undefined);
  assert.equal(displayCategory({ ...tower, categoryId: 'rack' }).id, 'rack');
});

test('accepting each suggestion preserves support for all templates, overrides, sources, and stable item IDs', () => {
  const gym = setAvailability(setAvailability(fixture, 'assisted-dip', 'missing', now), 'hammer-curl', 'unknown', now);
  const before = structuredClone(gym);
  let next = gym;
  for (const item of inventoryItems(gym)) {
    const category = suggestedCategory(item);
    if (category) next = saveItem(next, { ...item, categoryId: category.id }, now);
  }
  const after = inventoryItems(next);
  assert.equal(after.length, inventoryItems(gym).length);
  assert.equal(after.filter(suggestedCategory).length, 0);
  for (const item of inventoryItems(gym)) {
    const { categoryId, ...rest } = after.find(i => i.id === item.id);
    assert.equal(categoryId, suggestedCategory(item)?.id);
    assert.deepEqual(rest, item);
    assert.deepEqual(supportedExercises({ ...rest, categoryId }), supportedExercises(item));
  }
  for (const key of ['preferred', 'missing', 'available', 'checked', 'unverified', 'notes']) assert.deepEqual(next[key], gym[key]);
  const result = g => ['', ...TEMPLATES.map(t => t.id)].flatMap(id => compareGymOptions(program, [g], id)
    .flatMap(row => [row.direct, ...row.alternatives].map(o => [o.id, o.matches[0].mark, o.matches[0].available])));
  assert.deepEqual(result(next), result(gym));
  assert.deepEqual(gymCoverage(program, next).rows, gymCoverage(program, gym).rows);
  assert.deepEqual(gym, before);
  const removed = removeItem(next, 'note:squat/half racks', now);
  assert.equal(inventoryItems(removed).length, after.length - 1);
  const bells = after.find(i => i.categoryId === 'dumbbells');
  assert.deepEqual(supportedExercises(unlinkExercise(bells, 'hammer-curl')), []);
});

test('setup checks remain unresolved even after accepting a station category', () => {
  const g = { ...base, name: 'Magnum Gym', notes: 'Photo-based inventory. Yandex Maps and FitHub. Probable: lat pulldown. Confirmed: cable crossover.' };
  const rows = inventoryItems(g);
  assert.deepEqual(rows.map(i => suggestedCategory(i).id), ['high-rope', 'crossover']);
  for (const item of rows) {
    const accepted = { ...item, categoryId: suggestedCategory(item).id };
    assert.deepEqual(supportedExercises(accepted), item.exerciseIds);
    assert.ok(accepted.checks.every(c => !supportedExercises(accepted).includes(c.exerciseId)));
  }
});

// Execute the actual service worker with a deterministic stale cache and delayed network.
test('explicit refresh waits for the new document, retains the offline fallback and bypasses both caches for version probes', async () => {
  const listeners = {};
  const origin = 'https://local.invalid';
  const old = { old: true };
  const fresh = { ok: true, clone: () => 'updated' };
  const puts = [];
  const cache = { match: async () => old, put: async (...args) => puts.push(args) };
  let fetch = async () => fresh;
  let full = false;
  const worker = {
    importScripts() {}, self: { location: { origin }, addEventListener: (name, fn) => { listeners[name] = fn; } },
    URL, fetch: (...args) => fetch(...args), caches: { keys: async () => full ? ['ilyadays-saved'] : [], open: async () => cache },
    setTimeout: () => { throw new Error('explicit refresh must not race a stale document'); },
  };
  runInNewContext(readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8'), worker);
  function request(path, mode, policy) {
    let response;
    listeners.fetch({ request: { url: origin + path, method: 'GET', mode, cache: policy },
      respondWith: promise => { response = promise; }, waitUntil() {} });
    return response;
  }
  assert.equal(request('/api/fitness/version', 'cors', 'no-store'), undefined);
  assert.equal(await request('/fitness/gyms', 'navigate', 'reload'), fresh);
  assert.deepEqual(puts, [['/fitness/gyms', 'updated']]);
  full = true;
  assert.equal(await request('/ru/fitness/program', 'navigate', 'no-cache'), fresh);
  fetch = async () => { throw new Error('offline'); };
  assert.equal(await request('/fitness/gyms', 'navigate', 'reload'), old);
  assert.equal(request('/api/fitness/version', 'cors', 'no-store'), undefined);
});
