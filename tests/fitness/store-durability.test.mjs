/**
 * Ways the browser log used to be lost (review of 2026-11-12), one test per case: the offline gym when the sign-in
 * settles as signed out, a tab that missed another tab's save, a stored log that cannot be read, a session finished on
 * another device, and an adoption cut short by a full storage.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  adoptCopies,
  applyUpsert,
  authStorageKey,
  emptySnapshot,
  isUnreadableSnapshot,
  parseOutbox,
  parseSnapshot,
  serializeSnapshot,
  storageKeys,
  toRemote,
} from "../../src/lib/fitness/store-core.mjs";
import { OWNER, authSession, memoryStorage, program, session, set, uuid, weighIn } from "./store-fixtures.mjs";
import { fakeSupabase } from "./store-fake-supabase.mjs";
import { newGym } from "../../src/lib/fitness/gyms-core.mjs";
import { changeItem, similarItems } from "../../src/lib/fitness/gym-sync.mjs";
import { reviewInventoryFile } from "../../src/lib/fitness/gym-import.mjs";
import { inventoryItems } from "../../src/lib/fitness/gym-inventory.mjs";

const emitWarning = process.emitWarning;
process.emitWarning = function (warning, ...rest) {
  const code = typeof rest[0] === "object" && rest[0] ? rest[0].code : rest[1];
  if (code === "MODULE_TYPELESS_PACKAGE_JSON") return;
  return emitWarning.call(this, warning, ...rest);
};
const { createFitnessStore } = await import("../../src/lib/fitness/store.ts");

const PROJECT = "abc.supabase.co";
const HOME = storageKeys(PROJECT);
const LOCAL = storageKeys("unconfigured");
const AUTH = authStorageKey(PROJECT);
const NOW = Date.parse("2026-11-10T10:00:00.000Z");
const at = (minutes) => new Date(NOW + minutes * 60_000).toISOString();
const ownerUser = { id: OWNER, email: "o@example.com", user_metadata: {} };
const drain = async () => {
  for (let i = 0; i < 300; i += 1) await new Promise((r) => setImmediate(r));
};
const counts = (s) => Object.fromEntries(["programs", "sessions", "sets", "bodyweight"].map((k) => [k, Object.keys(s[k]).length]));
const stored = (storage, keys) => counts(parseSnapshot(storage.getItem(keys.snapshot)).snapshot);
const seedProfile = (db) => db.seed("fitness_profiles", { user_id: OWNER, display_name: "O", is_owner: true, is_public: true, settings: {} });
const history = () => {
  let snap = applyUpsert(emptySnapshot(), "programs", program());
  snap = applyUpsert(snap, "sessions", session({ status: "finished", endedAt: at(-100) }));
  return applyUpsert(snap, "sets", set());
};
const KEPT = { programs: 1, sessions: 1, sets: 1, bodyweight: 0 };

function synced({ db, storage, online = true }) {
  const store = createFitnessStore({ getSupabase: async () => db, configured: true, project: PROJECT, storage, now: () => NOW, isOnline: () => online, warn: () => {} });
  return store;
}
const local = (storage) => createFitnessStore({ getSupabase: async () => null, configured: false, project: "", storage, now: () => NOW, isOnline: () => true, warn: () => {} });

describe("the offline gym keeps the cached log", () => {
  it("when the sign-in settles from loading to signed out (expired token, no signal)", async () => {
    const storage = memoryStorage({ [HOME.writer]: OWNER, [AUTH]: authSession(ownerUser, NOW - 2 * 86_400_000), [HOME.snapshot]: serializeSnapshot(history(), OWNER) });
    const db = fakeSupabase({ authStorage: storage, authKey: AUTH });
    seedProfile(db);
    db.offline = true;
    const store = synced({ db, storage, online: false });
    store.attach({ user: null, isAdmin: false, loading: true });
    assert.deepEqual(counts(store.getSnapshot()), KEPT);
    store.attach({ user: null, isAdmin: false, loading: false });
    await drain();
    assert.equal(store.mode(), "synced");
    assert.deepEqual(counts(store.getSnapshot()), KEPT);
    assert.deepEqual(stored(storage, HOME), KEPT);
    store.dispose();
  });

  it("when the site reports signed out in the middle of a workout", async () => {
    const storage = memoryStorage({ [HOME.writer]: OWNER, [AUTH]: authSession(ownerUser, NOW + 3_600_000), [HOME.snapshot]: serializeSnapshot(history(), OWNER) });
    const db = fakeSupabase({ authStorage: storage, authKey: AUTH });
    seedProfile(db);
    db.offline = true;
    const store = synced({ db, storage, online: false });
    store.attach({ user: ownerUser, isAdmin: true, loading: false });
    await drain();
    storage.setItem(AUTH, authSession(ownerUser, NOW - 1000));
    store.attach({ user: null, isAdmin: false, loading: false });
    await drain();
    assert.equal(store.getStatus().awaitingSession, true);
    assert.deepEqual(counts(store.getSnapshot()), KEPT);
    assert.deepEqual(stored(storage, HOME), KEPT);
    store.dispose();
  });
});

describe("two tabs", () => {
  it("a tab that never got the other tab's storage event does not erase its rows", () => {
    const storage = memoryStorage();
    const a = local(storage);
    const b = local(storage);
    a.upsert("sessions", session());
    a.upsert("sets", set());
    a.upsert("sets", set({ id: uuid(41), setIndex: 1 }));
    b.upsert("bodyweight", weighIn());
    assert.deepEqual(stored(storage, LOCAL), { programs: 0, sessions: 1, sets: 2, bodyweight: 1 });
    assert.deepEqual(counts(b.getSnapshot()), { programs: 0, sessions: 1, sets: 2, bodyweight: 1 });
    a.upsert("sets", set({ id: uuid(42), setIndex: 2 }));
    assert.deepEqual(stored(storage, LOCAL), { programs: 0, sessions: 1, sets: 3, bodyweight: 1 });
    a.dispose();
    b.dispose();
  });

  it("a save the browser refused leaves this tab's rows in memory", () => {
    const storage = memoryStorage();
    const a = local(storage);
    a.upsert("sessions", session());
    const real = storage.setItem.bind(storage);
    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    a.upsert("sets", set());
    a.upsert("sets", set({ id: uuid(41), setIndex: 1 }));
    assert.equal(Object.keys(a.getSnapshot().sets).length, 2);
    storage.setItem = real;
    a.upsert("bodyweight", weighIn());
    assert.deepEqual(stored(storage, LOCAL), { programs: 0, sessions: 1, sets: 2, bodyweight: 1 });
    a.dispose();
  });
});

describe("a stored log that cannot be read", () => {
  it("is recognised", () => {
    const good = serializeSnapshot(history());
    assert.equal(isUnreadableSnapshot(good), false);
    assert.equal(isUnreadableSnapshot(null), false);
    assert.equal(isUnreadableSnapshot(""), false);
    assert.equal(isUnreadableSnapshot(good.slice(0, -5)), true);
    assert.equal(isUnreadableSnapshot("12"), true);
  });

  it("is kept aside and reported before anything overwrites it", () => {
    const damaged = serializeSnapshot(history()).slice(0, -5);
    const storage = memoryStorage({ [LOCAL.snapshot]: damaged });
    const store = local(storage);
    assert.equal(storage.getItem(LOCAL.corrupt), damaged);
    assert.match(store.getStatus().lastError ?? "", /could not be read/);
    store.dispose();
  });
});

describe("a session finished on another device", () => {
  it("is not overwritten by this device's stale auto-close", async () => {
    const started = at(-7 * 60);
    const cached = session({ startedAt: started, updatedAt: started });
    const storage = memoryStorage({ [HOME.writer]: OWNER, [HOME.snapshot]: serializeSnapshot(applyUpsert(emptySnapshot(), "sessions", cached), OWNER) });
    const db = fakeSupabase();
    seedProfile(db);
    const finished = session({ startedAt: started, status: "finished", endedAt: at(-6 * 60) });
    db.seed("fitness_sessions", { ...toRemote("sessions", finished, { userId: OWNER }).record });
    const store = synced({ db, storage });
    store.attach({ user: ownerUser, isAdmin: true, loading: false });
    await drain();
    await store.flush();
    await drain();
    assert.deepEqual(db.tables.fitness_sessions.map((s) => [s.status, s.ended_at]), [["finished", at(-6 * 60)]]);
    assert.equal(store.getSnapshot().sessions[cached.id].status, "finished");
    store.dispose();
  });

  it("still closes here when the server cannot be asked", async () => {
    const started = at(-7 * 60);
    const cached = session({ startedAt: started, updatedAt: started });
    const storage = memoryStorage({ [HOME.writer]: OWNER, [AUTH]: authSession(ownerUser, NOW + 3_600_000), [HOME.snapshot]: serializeSnapshot(applyUpsert(emptySnapshot(), "sessions", cached), OWNER) });
    const db = fakeSupabase({ authStorage: storage, authKey: AUTH });
    seedProfile(db);
    db.offline = true;
    const store = synced({ db, storage, online: false });
    store.attach({ user: ownerUser, isAdmin: true, loading: false });
    await drain();
    assert.equal(store.getSnapshot().sessions[cached.id].status, "auto_closed");
    store.dispose();
  });
});

describe("adoption cut short by a full storage", () => {
  it("queues the rows on the retry instead of stranding them unsent", () => {
    let snap = applyUpsert(emptySnapshot(), "sessions", session({ status: "finished", endedAt: at(-100) }));
    snap = applyUpsert(snap, "sets", set());
    const storage = memoryStorage({ [LOCAL.snapshot]: serializeSnapshot(snap) });
    const real = storage.setItem.bind(storage);
    let full = true;
    storage.setItem = (k, v) => {
      if (full && k === HOME.snapshot) throw new Error("QuotaExceededError");
      real(k, v);
    };
    const first = adoptCopies(storage, PROJECT, { uid: OWNER, nowIso: at(0) });
    assert.equal(first.error, "QuotaExceededError");
    assert.notEqual(storage.getItem(LOCAL.snapshot), null);
    full = false;
    const retry = adoptCopies(storage, PROJECT, { uid: OWNER, nowIso: at(1) });
    assert.equal(retry.adopted, 2);
    assert.equal(parseOutbox(storage.getItem(HOME.outbox)).length, 2);
    assert.deepEqual(stored(storage, HOME), { programs: 0, sessions: 1, sets: 1, bodyweight: 0 });
  });
});

describe("gym inventory conflicts", () => {
  const id = uuid(9);
  const item = { id: "tower", name: "Tower", source: "Initial", visibleCount: 1, confidence: "unknown", exerciseIds: [] };
  const latest = { ...item, source: "Reinspection", visibleCount: 4, confidence: "probable", exerciseIds: ["pull-up"] };
  const draft = { ...item, source: "Draft" };
  const gym = { ...newGym("Example", at(0), id), inventory: [item], notes: "Test note", checked: ["press"] };
  const change = (store, after) => store.updateGym(id, g => changeItem(g, item, after, at(1)));
  const prepare = () => {
    const db = fakeSupabase();
    seedProfile(db);
    db.seed("fitness_gyms", { id, spec: gym, updated_at: "2026-11-10T01:02:03.123456+00:00" });
    return db;
  };
  const device = async (db, storage = memoryStorage()) => {
    const store = synced({ db, storage });
    store.attach({ user: ownerUser, isAdmin: true, loading: false });
    await drain();
    return store;
  };

  const station = { id: "first", categoryId: "bench-press-incline", name: "Bench 4", source: "Test floor",
    visibleCount: 1, confidence: "confirmed", exerciseIds: [] };
  const add = (s, value) => s.updateGym(id, g => changeItem(g, undefined, value, at(1)));

  it("holds a stale addition before rebasing even if another device chose a different identifier or label", async () => {
    const db = prepare(), storage = memoryStorage();
    const a = await device(db), b = await device(db, storage);
    const other = { ...station, id: "second", name: "Other label" };
    assert.ok(add(b, other));
    assert.ok(add(a, station));
    await a.flush();
    await b.flush();
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [station, item]);
    assert.equal(db.calls.filter(c => c.rpc === "fitness_write_gym_reviewed").length, 1);
    assert.equal(b.gymConflicts()[0].reason, "inventory");
    b.dispose();
    const c = await device(db, storage);
    const [review] = c.gymConflicts();
    assert.deepEqual(review.local.inventory, [other, item]);
    assert.equal(await c.acceptRemoteGym(review), true);
    assert.equal(add(c, other), false);
    assert.equal(add(c, { ...other, name: " BENCH-4 ", categoryId: "flat-bench" }), false);
    const separate = { ...other, distinctFrom: [station.id] };
    assert.ok(add(c, separate));
    await c.flush();
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [separate, station, item]);
    const unrelated = { ...separate, categoryId: "flat-bench", name: "Flat unit" };
    assert.ok(c.updateGym(id, g => changeItem(g, separate, unrelated, at(2))));
    await c.flush();
    const [changed] = db.tables.fitness_gyms[0].spec.inventory;
    assert.equal(changed.distinctFrom, undefined);
    assert.equal(c.updateGym(id, g => changeItem(g, changed, other, at(3))), false);
    assert.ok(c.updateGym(id, g => changeItem(g, changed, separate, at(3))));
    await c.flush();
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [separate, station, item]);
    assert.equal(c.getSnapshot().pending, 0);
    a.dispose();
    c.dispose();
  });

  it("recognises imports, repeat file keys and Notes-derived equipment without changing the gym", () => {
    const { id: ignored, ...value } = station;
    assert.ok(ignored);
    const file = { format: "fitness-inventory-v1", key: "example-station", gym: gym.name, item: value };
    const review = (g, data = file) => reviewInventoryFile(JSON.stringify(data), g);
    const before = structuredClone(gym);
    const { candidate } = review(gym);
    const applied = changeItem(gym, undefined, candidate, at(1));
    assert.equal(review(applied).status, "present");
    assert.equal(review(applied, { ...file, key: "another-key" }).status, "collision");
    assert.equal(review(applied, { ...file, item: { ...value, source: "Changed" } }).status, "collision");
    assert.equal(review({ ...gym, name: "Different" }).status, "gym");
    assert.equal(review({ ...gym, notes: "Photo-based inventory. Confirmed: incline bench press station." }).status, "collision");
    assert.equal(similarItems(applied, { ...candidate, id: "different" }).length, 1);
    for (const patch of [{ categoryId: "bench-rack-incline" }, { exerciseIds: ["pull-up"] }, { id: "injected" },
      { distinctFrom: ["anything"] }, { categoryId: "unlisted" }, { visibleCount: -1 }, { source: "" },
      { name: "Invisible\u0000suffix" }, { name: "Bad\ud800" }, { source: "Line\nTwo" }, { source: "\udc00" }]) {
      assert.equal(review(gym, { ...file, item: { ...value, ...patch } }).status, "invalid");
    }
    assert.deepEqual(gym, before);
  });

  for (const via of ["notes", "rename"]) {
    it("holds a duplicate introduced by " + via + " across replicas and in the same tab", async () => {
      const db = prepare(), a = await device(db), b = await device(db);
      const edit = g => via === "notes"
        ? { ...g, notes: "Photo-based inventory. Confirmed: incline bench press station." }
        : changeItem(g, item, { ...item, name: station.name }, at(1));
      assert.ok(b.updateGym(id, edit));
      assert.ok(add(a, station));
      await a.flush();
      assert.equal(a.updateGym(id, edit), false);
      await b.flush();
      assert.equal(b.gymConflicts()[0].reason, "inventory");
      assert.deepEqual(b.gymConflicts()[0].local, edit(gym));
      assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [station, item]);
      assert.equal(db.tables.fitness_gyms[0].spec.notes, gym.notes);
      a.dispose();
      b.dispose();
    });
  }

  for (const missingId of [false, true]) {
    it("does not verify on retry with unchanged revision, missing raw id = " + missingId, async () => {
      const db = prepare(), a = await device(db);
      db.interceptors.push(c => {
        if (c.rpc !== "fitness_write_gym_reviewed") return;
        const raw = structuredClone(c.args.next_spec);
        if (missingId) delete raw.id;
        db.tables.fitness_gyms[0].spec = raw;
        return { data: true, error: null, status: 200 };
      });
      assert.ok(change(a, latest));
      await a.flush();
      assert.ok(a.retryGymVerification(a.gymConflicts()[0]));
      await a.flush();
      assert.equal(a.gymConflicts()[0].reason, "verification");
      assert.equal(a.gymWriteState(id).verified, false);
      assert.equal(a.getSnapshot().pending, 1);
      a.dispose();
    });
  }

  it("never converts a refused inventory change into a receipt after unrelated successful saves", async () => {
    const db = prepare(), storage = memoryStorage(), a = await device(db, storage);
    db.interceptors.push(c => c.rpc === "fitness_write_gym_reviewed"
      ? { data: null, error: { code: "22P05", message: "invalid text" }, status: 400 } : undefined);
    assert.ok(add(a, station));
    const token = a.gymWriteState(id).operation;
    for (let n = 0; n < 7; n++) {
      a.upsert("gyms", newGym("Different " + n, at(2), uuid(100 + n)));
      await a.flush();
    }
    assert.equal(db.tables.fitness_gyms.length, 8);
    assert.deepEqual(db.tables.fitness_gyms[0].spec, gym);
    assert.deepEqual(a.gymWriteState(id), { operation: token, verified: false });
    assert.equal(a.gymConflicts()[0].reason, "rejected");
    assert.equal(a.getSnapshot().pending, 1);
    a.dispose();
    const b = await device(db, storage);
    assert.deepEqual(b.gymConflicts()[0].local.inventory, [station, item]);
    assert.equal(b.gymWriteState(id).verified, false);
    b.dispose();
  });

  for (const operation of ["add", "change", "delete", "create"]) {
    it("does not settle a false acknowledgement for " + operation + " and verifies a reviewed retry after restart", async () => {
      const db = prepare(), storage = memoryStorage();
      const a = await device(db, storage);
      const prior = structuredClone(db.tables.fitness_gyms);
      let pretend = true;
      db.interceptors.push(c => pretend && c.rpc?.startsWith("fitness_write_gym")
        ? { data: true, error: null, status: 200 } : undefined);
      if (operation === "add") assert.ok(add(a, station));
      if (operation === "change") assert.ok(change(a, latest));
      if (operation === "delete") assert.ok(a.deleteGym(gym));
      if (operation === "create") a.upsert("gyms", { ...gym, id: uuid(99) });
      await a.flush();
      assert.equal(a.getSnapshot().pending, 1);
      assert.deepEqual(db.tables.fitness_gyms, prior);
      const [review] = a.gymConflicts();
      assert.equal(review.reason, "verification");
      a.dispose();
      const b = await device(db, storage);
      assert.deepEqual(b.gymConflicts()[0], review);
      pretend = false;
      assert.ok(b.retryGymVerification(review));
      await b.flush();
      assert.equal(b.getSnapshot().pending, 0);
      const c = await device(db);
      assert.deepEqual(c.getSnapshot().gyms[review.id] ?? null, review.local);
      assert.equal(b.retryGymVerification(review), false);
      b.dispose();
      c.dispose();
    });
  }

  it("never replays a reviewed retry over a newer remote edit", async () => {
    const db = prepare(), a = await device(db), b = await device(db);
    db.interceptors.push(c => c.rpc?.startsWith("fitness_write_gym") ? { data: true, error: null } : undefined);
    change(a, draft);
    await a.flush();
    const [review] = a.gymConflicts();
    db.interceptors.pop();
    change(b, latest);
    await b.flush();
    assert.ok(a.retryGymVerification(review));
    await a.flush();
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [latest]);
    assert.deepEqual(a.gymConflicts()[0].local.inventory, [draft]);
    a.dispose();
    b.dispose();
  });

  it("requires a complete independent read, retains the attempt on failure and avoids repeat writes", async () => {
    const db = prepare(), a = await device(db);
    let sent = false;
    db.interceptors.push(c => {
      if (c.rpc === "fitness_write_gym_reviewed") sent = true;
      if (sent && c.table === "fitness_gyms" && c.op === "select") return { data: [], count: null, error: null };
    });
    assert.ok(add(a, station));
    await a.flush();
    assert.ok(sent);
    assert.equal(a.getSnapshot().pending, 1);
    db.interceptors.pop();
    await a.flush();
    assert.equal(a.getSnapshot().pending, 0);
    assert.equal(db.calls.filter(c => c.rpc === "fitness_write_gym_reviewed").length, 1);
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [station, item]);
    a.dispose();
  });

  for (const key of ["source", "visibleCount", "confidence", "exerciseIds"]) {
    it(`rejects a stale edit or removal after a change to ${key} even without storage events`, () => {
      const storage = memoryStorage();
      const a = local(storage);
      a.upsert("gyms", gym);
      const b = local(storage);
      const newer = { ...item, [key]: latest[key] };
      assert.equal(change(a, newer), true);
      assert.equal(change(b, draft), false);
      assert.equal(change(b, undefined), false);
      assert.deepEqual(b.getSnapshot().gyms[id].inventory, [newer]);
      a.dispose();
      b.dispose();
    });
  }

  for (const [first, second, description] of [[latest, draft, "edit/edit"], [latest, undefined, "edit/remove"], [undefined, draft, "remove/edit"]]) {
    it(`rejects the losing ${description} at the write even if both devices read before either writes`, async () => {
      const db = prepare();
      const a = await device(db), b = await device(db);
      assert.ok(change(a, first));
      assert.ok(change(b, second));
      const rpc = db.rpc.bind(db);
      let release, entered;
      const blocked = new Promise(resolve => { entered = resolve; });
      const ready = new Promise(resolve => { release = resolve; });
      let pause = true;
      db.rpc = async (name, args) => {
        if (pause && name.startsWith("fitness_write_gym")) {
          pause = false;
          entered();
          await ready;
        }
        return rpc(name, args);
      };
      const losing = b.flush();
      await blocked;
      await a.flush();
      release();
      await losing;
      assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, first ? [first] : []);
      assert.deepEqual(b.getSnapshot().gyms[id].inventory, second ? [second] : []);
      assert.equal(b.getSnapshot().pending, 1);
      assert.match(b.getStatus().lastError, /^gym-conflict:/);
      assert.equal(db.calls.some(c => c.table === "fitness_gyms" && c.op === "upsert"), false);
      a.dispose();
      b.dispose();
    });
  }

  it("keeps a conflicting offline removal queued after a restart, flushing other rows", async () => {
    const db = prepare(), storage = memoryStorage();
    const a = await device(db), b = await device(db, storage);
    db.offline = true;
    change(b, undefined);
    b.updateGym(id, g => ({ ...g, name: "Draft name" }));
    b.upsert("bodyweight", weighIn());
    await b.flush();
    b.dispose();
    db.offline = false;
    change(a, latest);
    await a.flush();
    const c = await device(db, storage);
    await c.refresh();
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [latest]);
    assert.equal(db.tables.fitness_bodyweight.length, 1);
    const [queued] = parseOutbox(storage.getItem(HOME.outbox));
    assert.deepEqual(queued.gymBase, gym);
    assert.deepEqual(queued.row.inventory, []);
    assert.equal(queued.row.name, "Draft name");
    assert.match(c.getStatus().lastError, /^gym-conflict:/);
    a.dispose();
    c.dispose();
  });

  it("keeps a newer edit queued when the first reply arrives late, even with an identical client clock", async () => {
    const db = prepare();
    const a = await device(db);
    const rpc = db.rpc.bind(db);
    let saved, release;
    const wrote = new Promise(resolve => { saved = resolve; });
    const resume = new Promise(resolve => { release = resolve; });
    db.rpc = async (name, args) => {
      const result = await rpc(name, args);
      if (name.startsWith("fitness_write_gym")) {
        saved();
        await resume;
      }
      return result;
    };
    change(a, latest);
    const first = a.flush();
    await wrote;
    a.updateGym(id, g => changeItem(g, latest, draft, at(1)));
    release();
    await first;
    assert.equal(a.getSnapshot().pending, 1);
    assert.deepEqual(a.getSnapshot().gyms[id].inventory, [draft]);
    await a.flush();
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [draft]);
    assert.equal(a.getSnapshot().pending, 0);
    a.dispose();
  });

  it("keeps gym writes local if the gate is absent without holding other tables or trying direct writes", async () => {
    const db = prepare();
    const a = await device(db);
    db.interceptors.push(call => call.rpc?.startsWith("fitness_write_gym")
      ? { error: { code: "PGRST202", message: "function unavailable" }, status: 404 } : undefined);
    change(a, draft);
    a.upsert("bodyweight", weighIn());
    await a.flush();
    assert.deepEqual(db.tables.fitness_gyms[0].spec, gym);
    assert.deepEqual(a.getSnapshot().gyms[id].inventory, [draft]);
    assert.equal(db.tables.fitness_bodyweight.length, 1);
    assert.equal(a.getSnapshot().pending, 1);
    assert.equal(db.calls.some(c => c.table === "fitness_gyms" && c.op !== "select"), false);
    a.dispose();
  });

  it("merges different item IDs while retaining concurrent marks, sources, Notes, and hidden imports", async () => {
    const db = prepare();
    const a = await device(db), b = await device(db);
    const other = { ...draft, id: "bench", name: "Bench" };
    a.updateGym(id, g => ({ ...changeItem(g, undefined, other, at(1)), notes: "Updated", hiddenInventoryIds: ["note:x"], unverified: ["x"] }));
    change(b, latest);
    await a.flush();
    await b.flush();
    const saved = db.tables.fitness_gyms[0].spec;
    assert.deepEqual(inventoryItems(saved), [latest, other]);
    assert.deepEqual(saved.hiddenInventoryIds, ["note:x"]);
    assert.deepEqual(saved.unverified, ["x"]);
    assert.deepEqual(saved.checked, gym.checked);
    assert.equal(saved.notes, "Updated");
    assert.deepEqual(b.getSnapshot().gyms[id], saved);
    assert.equal(b.getSnapshot().pending, 0);
    a.dispose();
    b.dispose();
  });

  it("rejects stale whole-gym deletion, prevents resurrection, and never upserts a colliding creation", async () => {
    const db = prepare();
    const a = await device(db), b = await device(db);
    change(a, latest);
    await a.flush();
    b.remove("gyms", id);
    await b.flush();
    assert.equal(b.getSnapshot().pending, 1);
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [latest]);
    const c = await device(db);
    a.remove("gyms", id);
    await a.flush();
    c.updateGym(id, g => ({ ...g, name: "Late" }));
    await c.flush();
    assert.equal(c.getSnapshot().pending, 1);
    assert.equal(db.tables.fitness_gyms.length, 0);
    const d = await device(db);
    db.seed("fitness_gyms", { id, spec: gym });
    d.upsert("gyms", { ...gym, name: "Duplicate" });
    await d.flush();
    assert.deepEqual(db.tables.fitness_gyms[0].spec, gym);
    assert.equal(d.getSnapshot().pending, 1);
    for (const s of [a, b, c, d]) s.dispose();
  });

  it("refuses a stale whole-gym confirmation after a missed event and leaves the active gym alone", () => {
    const storage = memoryStorage();
    const first = local(storage);
    first.upsert("gyms", gym);
    first.bootstrapSettings();
    first.upsert("settings", { ...first.getSnapshot().settings, activeGymId: id });
    const second = local(storage);
    const before = first.getSnapshot().gyms[id];
    change(second, latest);
    assert.equal(first.deleteGym(before), false);
    assert.equal(first.getSnapshot().settings.activeGymId, id);
    assert.deepEqual(first.getSnapshot().gyms[id].inventory, [latest]);
    first.dispose();
    second.dispose();
  });

  it("does not accept an edit or deletion when the outbox alone is full, even after a restart", async () => {
    const db = prepare(), storage = memoryStorage();
    const a = await device(db, storage);
    const setItem = storage.setItem.bind(storage);
    const before = a.getSnapshot().gyms[id];
    storage.setItem = (key, value) => {
      if (key === HOME.outbox) throw Error("quota");
      setItem(key, value);
    };
    assert.equal(change(a, draft), false);
    assert.equal(a.deleteGym(before), false);
    assert.equal(a.getSnapshot().pending, 0);
    assert.match(a.getStatus().lastError, /^storage:/);
    assert.deepEqual(a.getSnapshot().gyms[id], before);
    a.dispose();
    storage.setItem = setItem;
    const b = await device(db, storage);
    assert.deepEqual(b.getSnapshot().gyms[id], before);
    assert.deepEqual(db.tables.fitness_gyms[0].spec, before);
    assert.ok(change(b, draft));
    await b.flush();
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [draft]);
    b.dispose();
  });

  it("requires the submitted version to be durable before sending, then recovers on retry", async () => {
    const db = prepare(), storage = memoryStorage();
    const a = await device(db, storage);
    const setItem = storage.setItem.bind(storage);
    assert.ok(change(a, draft));
    storage.setItem = (key, value) => {
      if (key === HOME.outbox && value.includes("gymFlight")) throw Error("quota");
      setItem(key, value);
    };
    await a.flush();
    assert.equal(db.calls.some(c => c.rpc?.startsWith("fitness_write_gym")), false);
    assert.equal(a.getSnapshot().pending, 1);
    storage.setItem = setItem;
    await a.flush();
    assert.equal(a.getSnapshot().pending, 0);
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [draft]);
    a.dispose();
  });

  it("preserves conflicting drafts over restart and requires current consent for either remote updates or deletion", async () => {
    const db = prepare(), storage = memoryStorage();
    const a = await device(db), b = await device(db, storage);
    change(a, latest);
    await a.flush();
    change(b, draft);
    await b.flush();
    const [review] = b.gymConflicts();
    assert.deepEqual(review.remote.inventory, [latest]);
    assert.deepEqual(review.local.inventory, [draft]);
    b.dispose();
    const c = await device(db, storage);
    assert.deepEqual(c.gymConflicts(), [review]);
    assert.equal(c.updateGym(id, g => ({ ...g, notes: "Do not replace conflict" })), false);
    a.deleteGym(a.getSnapshot().gyms[id]);
    await a.flush();
    assert.equal(await c.acceptRemoteGym(review), false);
    const [changed] = c.gymConflicts();
    assert.equal(changed.remote, null);
    assert.deepEqual(changed.local.inventory, [draft]);
    assert.equal(c.getSnapshot().pending, 1);
    const calls = db.calls.filter(v => v.rpc?.startsWith("fitness_write_gym")).length;
    assert.equal(await c.acceptRemoteGym(changed), true);
    assert.equal(c.getSnapshot().pending, 0);
    assert.equal(c.getSnapshot().gyms[id], undefined);
    assert.equal(db.calls.filter(v => v.rpc?.startsWith("fitness_write_gym")).length, calls);
    a.dispose();
    c.dispose();
  });

  it("does not prune gyms on malformed or truncated responses", async () => {
    const db = prepare();
    const storage = memoryStorage();
    const a = await device(db, storage);
    db.tables.fitness_gyms = [];
    for (const reply of [{ data: [], count: 1 }, { data: [{ id, spec: null }], count: 1 }, { data: [], count: null }]) {
      db.interceptors.push(call => call.table === "fitness_gyms" && call.op === "select"
        ? { ...reply, status: 200, error: null } : undefined);
      await a.refresh();
      assert.deepEqual(a.getSnapshot().gyms[id], gym);
      assert.ok(a.getSnapshot().syncedGymIds.includes(id));
      db.interceptors.pop();
    }
    await a.refresh();
    assert.equal(a.getSnapshot().gyms[id], undefined, "the next complete response reconciles the delete");
    a.dispose();
    const b = await device(db, storage);
    assert.equal(b.getSnapshot().gyms[id], undefined);
    b.dispose();
  });

  it("projects a durable queued gym over a stale snapshot before another tab deletes or edits", async () => {
    const db = prepare(), storage = memoryStorage();
    const a = await device(db, storage), b = await device(db, storage);
    const old = b.getSnapshot().gyms[id];
    const set = storage.setItem.bind(storage);
    storage.setItem = (key, value) => {
      if (key === HOME.snapshot) throw Error("Only the larger snapshot is full");
      set(key, value);
    };
    assert.ok(change(a, latest));
    storage.setItem = set;
    assert.equal(b.deleteGym(old), false);
    assert.deepEqual(b.getSnapshot().gyms[id].inventory, [latest]);
    assert.ok(b.updateGym(id, g => ({ ...g, notes: "Second tab" })));
    await b.flush();
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [latest]);
    assert.equal(db.tables.fitness_gyms[0].spec.notes, "Second tab");
    a.dispose();
    b.dispose();
  });

  it("a rejected duplicate replay cannot erase the other tab's lost success before an offline undo", async () => {
    const db = prepare(), storage = memoryStorage();
    const a = await device(db, storage), b = await device(db, storage);
    const extra = { ...draft, id: "station", name: "Station" };
    const rpc = db.rpc.bind(db);
    let sent, release, first = true;
    const paused = new Promise(resolve => { sent = resolve; });
    const ready = new Promise(resolve => { release = resolve; });
    db.rpc = async (name, args) => {
      if (name !== "fitness_write_gym_reviewed") return rpc(name, args);
      if (first) {
        first = false;
        sent();
        await ready;
        const result = await rpc(name, args);
        assert.equal(result.data, false);
        return result;
      }
      assert.equal((await rpc(name, args)).data, true);
      return { data: null, error: { message: "reply lost" }, status: 0 };
    };
    assert.ok(a.updateGym(id, g => changeItem(g, undefined, extra, at(1))));
    const replay = b.refresh();
    await paused;
    await a.flush();
    release();
    await replay;
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [extra, item]);
    db.offline = true;
    assert.ok(a.updateGym(id, g => changeItem(g, extra, undefined, at(2))));
    assert.ok(parseOutbox(storage.getItem(HOME.outbox))[0].gymFlight);
    a.dispose();
    b.dispose();
    db.offline = false;
    db.rpc = rpc;
    const c = await device(db, storage);
    await c.refresh();
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [item]);
    assert.deepEqual(c.getSnapshot().gyms[id].inventory, [item]);
    assert.equal(c.getSnapshot().pending, 0);
    c.dispose();
  });

  it("retains a timed-out submission that commits in between the same client's retry read and write", async () => {
    const db = prepare(), storage = memoryStorage();
    const a = await device(db, storage);
    const rpc = db.rpc.bind(db);
    let delayed;
    db.rpc = async (name, args) => {
      if (!name.startsWith("fitness_write_gym")) return rpc(name, args);
      if (!delayed) {
        delayed = args;
        return { data: null, error: { message: "timeout" }, status: 0 };
      }
      assert.equal((await rpc(name, delayed)).data, true);
      const retried = await rpc(name, args);
      assert.equal(retried.data, false);
      return retried;
    };
    assert.ok(change(a, latest));
    await a.flush();
    await a.flush();
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [latest]);
    db.offline = true;
    assert.ok(a.updateGym(id, g => changeItem(g, latest, item, at(2))));
    a.dispose();
    db.offline = false;
    db.rpc = rpc;
    const next = await device(db, storage);
    await next.refresh();
    assert.deepEqual(db.tables.fitness_gyms[0].spec.inventory, [item]);
    assert.equal(next.getSnapshot().pending, 0);
    next.dispose();
  });
});
