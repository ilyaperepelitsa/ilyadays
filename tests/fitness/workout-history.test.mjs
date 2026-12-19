import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deleteWorkout, historyRows } from '../../src/lib/fitness/workout-history.mjs';
import { dayKey } from '../../src/lib/fitness/analytics.mjs';
import * as T from '../../src/lib/fitness/tracker.mjs';
import { applyRemove, applyUpsert, emptySnapshot } from '../../src/lib/fitness/store-core.mjs';

const at = '2026-12-15T10:00:00Z';
const later = '2026-12-16T10:00:00Z';

test('heatmaps sum each actual set on the local session date, with separate units and consistent scales', () => {
  const set = (exerciseId, kg, reps, when = at, kind = 'working') => ({ exerciseId, kg, reps, when, kind });
  const rows = historyRows({
    sets: [set('press', 10, 8, at, 'warmup'), set('press', 20, 6), set('press', 25, 5),
      set('press', 15, 4, later, 'backoff'), set('hold', 10, 35), set('carry', 20, 30),
      set('pull', null, 8), set('pull', 35, 10, later)],
    timeOf: s => Date.parse(s.when), unitOf: id => ({ hold: 'seconds', carry: 'meters' })[id] ?? 'reps',
    tonnageOf: s => s.kg,
  });
  assert.deepEqual(rows.map(r => [r.id, r.unit, r.cells.get(dayKey(at)), r.peak]), [
    ['press', 'kg', 245, 245], ['hold', 'seconds', 35, 35], ['carry', 'meters', 30, 30], ['pull', 'reps', 8, 10],
  ]);
  assert.equal(rows[0].cells.get(dayKey(later)), 60);
});

function fixture() {
  const state = { exerciseId: 'press', workingKg: 25, targetReps: 8, rir: 2, repRange: [6, 10], lastAt: at };
  const prior = { ...state, workingKg: 20, lastAt: null };
  const selected = { id: 'test', status: 'finished', updatedAt: at, startedAt: at, plan: { states: { press: prior } } };
  const snap = {
    sessions: { test: selected, other: { id: 'other' } },
    sets: { first: { id: 'first', exerciseId: 'press', sessionId: 'test', doneAt: at },
      other: { id: 'other', exerciseId: 'curl', sessionId: 'other', doneAt: later } },
    adjustments: { recommendation: { id: 'recommendation', source: 'engine', applied: true,
      input: { kind: 'session', sessionId: 'test' }, output: { recommendations: [{ exerciseId: 'press',
        from: { kg: 20, reps: 8, rir: 2, range: [6, 10] }, to: { kg: 25, reps: 8, rir: 2, range: [6, 10] } }] } },
      unrelated: { id: 'unrelated', source: 'manual' } },
    exerciseState: { press: { ...state, holdUntil: later } },
  };
  const store = {
    canWrite: () => true,
    getSnapshot: () => snap,
    remove(table, id) { delete snap[table][id]; },
    upsert(table, value) { assert.equal(table, 'exercise_state'); snap.exerciseState[value.exerciseId] = value; },
  };
  return { snap, store, selected };
}

test('deleting a test workout removes its own records and rolls back matching targets while keeping a hold', () => {
  const { snap, store, selected } = fixture();
  assert.equal(deleteWorkout(store, selected, later), true);
  assert.deepEqual(Object.keys(snap.sessions), ['other']);
  assert.deepEqual(Object.keys(snap.sets), ['other']);
  assert.deepEqual(Object.keys(snap.adjustments), ['unrelated']);
  assert.equal(snap.exerciseState.press.workingKg, 20);
  assert.equal(snap.exerciseState.press.holdUntil, later);
  assert.equal(deleteWorkout(store, selected, later), false);
});

test('deletion refuses active or changed sessions and never overwrites newer or edited targets', () => {
  const viewer = fixture();
  assert.equal(deleteWorkout({ ...viewer.store, canWrite: () => false }, viewer.selected, later), false);
  assert.ok(viewer.snap.sets.first);
  for (const patch of [{ status: 'active' }, { updatedAt: later }]) {
    const { snap, store, selected } = fixture();
    snap.sessions.test = { ...selected, ...patch };
    assert.equal(deleteWorkout(store, selected, later), false);
    assert.ok(snap.sets.first);
  }
  for (const patch of [{ lastAt: later }, { workingKg: 35 }]) {
    const { snap, store, selected } = fixture();
    const live = { ...snap.exerciseState.press, ...patch };
    snap.exerciseState.press = live;
    assert.equal(deleteWorkout(store, selected, later), true);
    assert.equal(snap.exerciseState.press, live);
  }
});

test('deleting a chain of sessions in any order restores the last surviving baseline', () => {
  let snap = emptySnapshot();
  const store = {
    canWrite: () => true, getSnapshot: () => snap,
    upsert(table, row) { snap = applyUpsert(snap, table, row); },
    remove(table, id) { snap = applyRemove(snap, table, id); },
  };
  const when = (day, minute = 0) => new Date(Date.UTC(2026, 11, day, 10, minute)).toISOString();
  const { program } = T.ensureProgram(snap, when(1));
  store.upsert('programs', program);
  const ids = [];
  const history = [];
  let undo;
  for (const day of [1, 4, 7]) {
    const { plan } = T.nextAfter(snap, program, when(day), { dayKey: 'A' });
    const session = T.startSession({ program, dayKey: 'A', now: when(day), plan: {
      version: 1, program, gym: null, states: snap.exerciseState, prescription: plan,
    } });
    store.upsert('sessions', session);
    ids.push(session.id);
    for (let minute = 1; minute <= 10; minute++) {
      const row = T.sessionModel({ plan, sets: T.setsOfSession(snap.sets, session.id) }).current;
      store.upsert('sets', T.logPlannedSet({ session, planned: row.planned, exerciseId: row.exerciseId,
        slotId: row.slotId, index: row.index, now: when(day, minute), overrides: row.suggest }));
    }
    const end = T.endSession({ snapshot: snap, session, sets: snap.sets, program, now: when(day, 12) });
    undo = end.summary.reopen;
    store.upsert('sessions', end.session);
    for (const state of end.changed) store.upsert('exercise_state', state);
    store.upsert('adjustments', end.recommendation);
    history.push(snap);
  }
  assert.ok(Object.keys(snap.exerciseState).length > 1);
  assert.ok(T.reopenSession({ snapshot: snap, undo, now: when(7, 15) }));
  deleteWorkout(store, snap.sessions[ids[1]], when(7, 13));
  assert.equal(T.reopenSession({ snapshot: snap, undo, now: when(7, 15) }), null, 'stale summary cannot restore deleted targets');
  const targets = s => Object.values(s.exerciseState).map(target => ({ ...target, updatedAt: null, holdUntil: null }));
  for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    snap = history[2];
    for (const i of order) {
      assert.ok(deleteWorkout(store, snap.sessions[ids[i]], when(8)));
      const last = ids.findLastIndex(id => snap.sessions[id]);
      assert.deepEqual(targets(snap), last < 0 ? [] : targets(history[last]), order.join(','));
    }
    assert.deepEqual(snap.adjustments, {});
  }
});
