import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exerciseChecks, inventoryItems, linkedItems, photoItems, saveItem, removeItem } from '../../src/lib/fitness/gym-inventory.mjs';
import { effectiveAvailability, newGym, setAvailability, setChecklist, setNotes } from '../../src/lib/fitness/gyms.mjs';
import { defaultProgram } from '../../src/lib/fitness/program-edit.mjs';
import { gymCoverage } from '../../src/lib/fitness/session.mjs';
import { EXERCISES, exerciseById } from '../../src/lib/fitness/catalog.mjs';
import { toRemote, fromRemote } from '../../src/lib/fitness/store-core.mjs';

const t0 = '2026-01-01T00:00:00.000Z';
const t1 = '2026-01-02T00:00:00.000Z';
const program = defaultProgram();
const saved = { ...program, days: program.days.map(day => ({
  ...day, slots: day.slots.filter(slot => slot.slotId !== 'C7'),
})) };
const profile = notes => Object.freeze({ ...newGym('Example', t0), notes, extra: 'preserve', increments: { cable: 5 } });
// Synthetic parser inputs. Exercise the supported grammar without storing user notes.
const photo = [
  'Photo-based inventory (test set: Yandex Maps and FitHub).',
  'Visible cardio: 7 treadmills, 5 spin bikes.',
  'Free weights: dumbbells, adjustable and flat benches.',
  'Appears present: 45° leg press, lat pulldown.',
  'Confirmed: seated cable row, 6 exercise wheels.',
  'Also sandbags and medicine balls.',
].join(' ');
const item = { id: 'manual1', name: 'Custom station', source: 'Site visit', confidence: 'confirmed', exerciseIds: ['pec-deck'] };
const coverage = g => gymCoverage(program, g);
const mark = (g, id) => effectiveAvailability(g, id).mark;

test('photo headings preserve source, uncertainty, compound names and visible quantities without writes', () => {
  const gym = profile(photo);
  const items = inventoryItems(gym);
  assert.equal(items.length, 11);
  assert.deepEqual(items.find(i => i.name === 'treadmills'), {
    id: 'note:treadmills', name: 'treadmills', visibleCount: 7, source: 'Yandex Maps · FitHub',
    confidence: 'confirmed', exerciseIds: [],
  });
  assert.ok(items.some(i => i.name === '45° leg press' && !i.visibleCount && i.confidence === 'probable'));
  assert.equal(mark(gym, 'lat-pulldown'), 'unknown');
  assert.equal(mark(gym, 'seated-cable-row'), 'has');
  assert.equal(mark(gym, 'machine-row'), 'unknown');
  assert.equal(coverage(gym).confirmed, 2);
  assert.equal(coverage(gym).missing, 0);
  assert.equal(gym.inventory, undefined);
  assert.equal(gym.updatedAt, t0);
  assert.equal(gym.notes, photo);
});

test('address and year are not counts, plus is a minimum, multiple stays qualitative, no guessing from prose', () => {
  const gym = profile([
    'Photo-based inventory: unit 67/9, Test Lane, 2019 photos.',
    'Confirmed: 6+ kettlebells, 3+ rowing ergometers; 2+ lat pulldown, multiple yoga blocks, straps and slant boards.',
    'Probable: 5 sleds. There is a blurred sign in the background.',
  ].join(' '));
  const items = inventoryItems(gym);
  assert.deepEqual(items.map(i => i.visibleCount), [6, 3, 2, 'multiple', undefined, undefined, 5]);
  assert.equal(items.at(-1).confidence, 'probable');
  assert.equal(coverage(gym).confirmed, 1);
  assert.deepEqual(photoItems('Personal note. Confirmed: lat pulldown.'), []);
  const mixed = 'Photo-based inventory. Confirmed: 1 treadmill; Probable: lat pulldown; Unknown: cable crossover.';
  assert.equal(coverage(profile(mixed)).confirmed, 0);
  assert.deepEqual(photoItems(mixed).map(i => i.confidence), ['confirmed', 'probable', 'unknown']);
  assert.deepEqual(photoItems('Photo-based inventory. Confirmed: no lat pulldown, 0 treadmills, missing cable crossover.'), []);
  assert.ok(items.every(i => i.exerciseIds.every(id => exerciseById(id))));
});

test('plain dumbbells cover only C5 on the 19-exercise plan, with no inferred loads or cable setups', () => {
  assert.equal(saved.days.flatMap(day => day.slots).find(s => s.slotId === 'C5').exerciseId, 'hammer-curl');
  const cases = [
    ['Appears present: shoulder press. Free weights: grip discs, dumbbells. Confirmed: seated cable row, cable crossover.',
      ['seated-cable-row', 'hammer-curl']],
    ['Confirmed: 3 lat pulldown, functional cable rig, dumbbells, multiple balance pads. Probable: machine crunch.',
      ['lat-pulldown', 'hammer-curl']],
  ];
  for (const [text, expected] of cases) {
    const gym = profile('Photo-based inventory. ' + text);
    const report = gymCoverage(saved, gym);
    assert.deepEqual([report.rows.length, report.unknown, report.missing], [19, 19 - expected.length, 0]);
    assert.deepEqual(report.rows.filter(r => r.mark === 'has').map(r => r.id), expected);
    const bells = inventoryItems(gym).find(i => i.name === 'dumbbells');
    assert.deepEqual(bells, { id: 'note:dumbbells', name: 'dumbbells', confidence: 'confirmed', exerciseIds: ['hammer-curl'] });
    assert.equal(mark(gym, 'farmers-carry'), 'unknown');
    assert.equal(mark(setAvailability(gym, 'hammer-curl', 'missing', t1), 'hammer-curl'), 'missing');
    assert.equal(mark(setAvailability(gym, 'hammer-curl', 'unknown', t1), 'hammer-curl'), 'unknown');
    assert.equal(mark(removeItem(gym, bells.id, t1), 'hammer-curl'), 'unknown');
    assert.equal(mark(saveItem(gym, { ...bells, exerciseIds: [] }, t1), 'hammer-curl'), 'unknown');
    assert.deepEqual(gym.increments, { cable: 5 });
  }
  for (const text of ['Probable: dumbbells.', 'Unverified: dumbbells.', 'Confirmed: lightweight group-training dumbbells.']) {
    assert.equal(mark(profile('Photo-based inventory. ' + text), 'hammer-curl'), 'unknown');
  }
});

const tour = 'https://my.matterport.com/show/?m=gQhvfExUVHj';
const article = 'https://armenpress.am/en/article/1256872';
// Parser-specific source tokens and public labels, in a deliberately synthetic sequence.
const floorLabels = ['lateral raise', 'shoulder press', 'chest press', 'lat pulldown'];
const tourNote = [
  tour, 'Fixture T.',
  'The official Amiryan 3D tour shows',
  `Precor ${floorLabels.join(', ')} machines, plus a Hoist seated low cable row.`,
].join(' ');
const pressLabels = ['a 45-degree back-extension bench', 'a labeled Life Fitness seated leg curl'];
const newsNote = `${article} Fixture P. Multi Wellness shows ${pressLabels.join(' and ')}.`;
const gallery = [
  'Photo-based inventory (sample B: Yandex Maps and FitHub).',
  'Free weights: dumbbells. Appears present: shoulder press, lat pulldown.',
  'Confirmed: seated cable row, cable crossover.',
].join(' ');
const site = (name, notes) => Object.freeze({ ...profile(notes), name });

test('the gallery establishes a station and a high rope option, not grips or adjustable height', () => {
  const gym = site('Magnum Gym', gallery);
  const crossover = inventoryItems(gym).find(i => i.name === 'cable crossover');
  assert.equal(crossover.confidence, 'confirmed');
  assert.deepEqual(crossover.exerciseIds, []);
  assert.match(crossover.source, /6\/24/);
  const [station] = linkedItems(gym, 'cable-pushdown');
  assert.match(station.source, /5\/24/);
  assert.match(station.caveat.en, /rope attachment/);
  assert.equal(mark(gym, 'cable-pushdown'), 'has');
  for (const [id, reason] of [['cable-fly', /pair of handles/], ['lat-pulldown', /bar or grip/], ['face-pull', /forehead/]]) {
    assert.equal(mark(gym, id), 'unknown');
    assert.match(exerciseChecks(gym, id)[0].reason.en, reason);
    assert.equal(effectiveAvailability(setChecklist(gym, true, t1), id).available, false);
  }
  assert.equal(mark(gym, 'pallof-press'), 'unknown');
  assert.equal(mark(setAvailability(gym, 'cable-fly', 'has', t1), 'cable-fly'), 'has');
  assert.equal(mark(setAvailability(gym, 'cable-pushdown', 'missing', t1), 'cable-pushdown'), 'missing');
  assert.equal(mark(removeItem(gym, station.id, t1), 'cable-pushdown'), 'unknown');
  const copy = site('Neo Gym', gallery);
  assert.equal(mark(copy, 'cable-pushdown'), 'unknown');
  assert.equal(mark(copy, 'lat-pulldown'), 'unknown');
  assert.equal(mark(copy, 'cable-fly'), 'unknown');
});

test('only reviewed observations count across the 19 slots, regardless of later tariff paragraphs', () => {
  const observations = [
    ['Magnum Gym', gallery, ['B3', 'C3', 'C5']],
    ['Neo Gym', 'Photo-based inventory: sample C. Probable: lateral raise. Confirmed: functional cable rig, dumbbells, lat pulldown.', ['A2', 'C5']],
    ['Tour', tourNote, ['A1', 'A2', 'A5', 'B3', 'C4']],
    ['Article', newsNote, []],
  ];
  for (const [name, notes, ids] of observations) {
    const before = site(name, notes);
    for (const suffix of ['\n\nPricing: monthly plan. Confirmed: pec deck. Also 12 mats.', '\nPricing (tariff). Confirmed: lat pulldown.', '\n\nMembership fees. Also 1 treadmill.']) {
      const gym = site(name, notes + suffix);
      assert.deepEqual(inventoryItems(gym), inventoryItems(before));
      const r = gymCoverage(saved, gym);
      assert.deepEqual([r.rows.length, r.unknown, r.missing], [19, 19 - ids.length, 0]);
      const supported = saved.days.flatMap(d => d.slots).filter(s => r.rows.some(row => row.id === s.exerciseId && row.mark === 'has'));
      assert.deepEqual(supported.map(s => s.slotId).sort(), ids);
      assert.equal(gym.notes, notes + suffix);
    }
  }
});

test('tour and press sources require positive labels and matching URLs, with historical caveats', () => {
  for (const [text, url, size] of [[tourNote, tour, 5], [newsNote, article, 2]]) {
    const items = photoItems(text);
    assert.equal(items.length, size);
    assert.ok(items.every(i => i.sourceUrl === url && i.confidence === 'confirmed' && i.visibleCount == null));
    assert.ok(items.every(i => i.caveat.en.includes('unknown') && i.exerciseIds.every(id => exerciseById(id))));
    assert.deepEqual(photoItems(text.replace(url, url + 'other')), []);
    assert.deepEqual(photoItems(url), []);
  }
  assert.equal(photoItems(tourNote.replace('shoulder press, ', '')).length, 4);
  assert.equal(photoItems(tourNote.replace('shows', 'does not show')).length, 0);
  const gym = profile(newsNote);
  assert.deepEqual(inventoryItems(gym).map(i => i.exerciseIds), [['seated-leg-curl'], ['back-extension-45']]);
  assert.equal(mark(gym, 'lower-back-machine'), 'unknown');
  assert.equal(mark(gym, 'lying-leg-curl'), 'unknown');
  assert.equal(mark(profile(tourNote), 'machine-incline-press'), 'unknown');
  assert.equal(mark(profile(tourNote), 'machine-row'), 'unknown');
});

test('adjusting and removing a photo entry survives sync and keeps Notes, other observations and preferences', () => {
  const original = profile(photo);
  const row = inventoryItems(original).find(i => i.name === 'seated cable row');
  const edited = saveItem(original, { ...row, name: 'Row', visibleCount: 2, confidence: 'unknown' }, t1);
  assert.deepEqual(coverage(edited).rows.filter(r => r.mark === 'has').map(r => r.id), ['hammer-curl']);
  assert.equal(inventoryItems(edited).length, inventoryItems(original).length);
  const { record } = toRemote('gyms', edited, { userId: 'user' });
  const synced = fromRemote('gyms', record);
  assert.deepEqual(synced, edited);
  const removed = removeItem(synced, row.id, t1);
  assert.equal(inventoryItems(removed).length, inventoryItems(original).length - 1);
  assert.equal(mark(removed, 'seated-cable-row'), 'unknown');
  assert.equal(removed.notes, original.notes);
  assert.deepEqual(removed.increments, original.increments);
  assert.equal(removed.extra, original.extra);
  assert.equal(removeItem(removed, row.id, t1), removed);
  assert.ok(!inventoryItems(setNotes(original, 'Other notes', t1)).length);
});

test('only explicit confirmed links affect a bubble, explicit exercise marks win, old defaults stay unverified', () => {
  const other = profile('');
  const blank = { ...other, available: EXERCISES.map(e => e.id) };
  assert.equal(coverage(blank).confirmed, 0);
  const offPlan = saveItem(other, { ...item, name: 'Lat pulldown', exerciseIds: [] }, t1);
  assert.equal(coverage(offPlan).confirmed, 0);
  const probable = saveItem(other, { ...item, confidence: 'probable' }, t1);
  assert.equal(coverage(probable).confirmed, 0);
  const gym = saveItem(probable, item, t1);
  assert.equal(coverage(gym).confirmed, 1);
  assert.equal(coverage(other).confirmed, 0);
  assert.equal(coverage(removeItem(gym, item.id, t1)).confirmed, 0);
  const missing = setAvailability(gym, 'pec-deck', 'missing', t1);
  assert.equal(coverage(missing).missing, 1);
  const disputed = setAvailability(missing, 'pec-deck', 'unknown', t1);
  assert.equal(coverage(disputed).confirmed, 0);
  assert.equal(coverage(disputed).missing, 0);
  const manual = setAvailability(disputed, 'pec-deck', 'has', t1);
  assert.equal(coverage(removeItem(manual, item.id, t1)).confirmed, 1);
  const strict = setChecklist(gym, true, t1);
  assert.equal(coverage(strict).confirmed, 1);
  assert.equal(effectiveAvailability(strict, 'pec-deck').available, true);
  assert.equal(effectiveAvailability(removeItem(strict, item.id, t1), 'pec-deck').available, false);
  assert.equal(effectiveAvailability(saveItem(strict, { ...item, confidence: 'probable' }, t1), 'pec-deck').available, false);
  assert.equal(effectiveAvailability(setAvailability(strict, 'pec-deck', 'unknown', t1), 'pec-deck').available, false);
  assert.equal(coverage(removeItem(strict, item.id, t1)).confirmed, 0);
  assert.equal(coverage(setAvailability(other, 'pec-deck', 'has', t1)).confirmed, 1);
});

test('invalid counts, confidence and blank names never create records', () => {
  for (const patch of [{ name: ' ' }, { confidence: 'yes' }, ...[0, -2, 1.2, NaN, '2'].map(visibleCount => ({ visibleCount }))]) {
    assert.throws(() => saveItem(profile(''), { ...item, ...patch }, t1), TypeError);
  }
});
