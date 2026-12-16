// Real production and candidate stores, with the gym portion of the Supabase adapter backed by
// a throwaway PostgreSQL server. No hosted connection, production data or copied legacy fixtures.
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { it } from "node:test";
import { createFitnessStore } from "../../src/lib/fitness/store.ts";
import { newGym } from "../../src/lib/fitness/gyms-core.mjs";
import { changeItem } from "../../src/lib/fitness/gym-sync.mjs";
import { fakeSupabase } from "./store-fake-supabase.mjs";
import { OWNER, FRIEND, memoryStorage, uuid } from "./store-fixtures.mjs";

const root = resolve(import.meta.dirname, "../..");
const bin = process.env.PGBIN || "/opt/homebrew/opt/postgresql@17/bin";
const legacy = "5dc4e759080bbbaf1ed6b2e4184da42b52daf201";
const gate = "20261216180000_fitness_gym_guard.sql";
const quote = value => value == null ? "NULL" : "'" + String(value).replaceAll("'", "''") + "'";
const json = value => value == null ? "NULL" : quote(JSON.stringify(value)) + "::jsonb";
const role = uid => "SET ROLE authenticated; SET request.jwt.claim.sub = " + quote(uid) + ";";
const call = a => `SELECT public.fitness_write_gym(expected_user_id => ${quote(a.expected_user_id)}, gym_id => ${quote(a.gym_id)},
  expected_stamp => ${quote(a.expected_stamp)}, expected_spec => ${json(a.expected_spec)}, next_spec => ${json(a.next_spec)});`;
const id = uuid(11);
const date = "2026-12-01T00:00:00.000Z";
const item = { id: "bench", name: "Bench", confidence: "unknown", exerciseIds: [] };
const gym = { ...newGym("Example", date, id), notes: "Synthetic", inventory: [item] };
const fresh = { ...item, source: "Latest", confidence: "confirmed", visibleCount: 3, exerciseIds: ["pull-up"] };
const draft = { ...item, source: "Offline draft" };
const drain = async () => { for (let i = 0; i < 100; i++) await new Promise(r => setImmediate(r)); };

function postgres(t) {
  const dir = mkdtempSync("/tmp/fit-gym-");
  const port = String(55300 + process.pid % 500);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("PG")));
  const run = (tool, args, input) => spawnSync(join(bin, tool), args, { encoding: "utf8", env, input });
  const ok = result => { assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); };
  const args = ["-XqAt", "-h", dir, "-p", port, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"];
  const raw = sql => run("psql", args, sql);
  const sql = query => ok(raw(query));
  const migrate = name => sql(readFileSync(join(root, "supabase/migrations", name), "utf8"));
  const start = () => spawn(join(bin, "psql"), args, { env });
  t.after(() => {
    run("pg_ctl", ["-D", dir + "/data", "-m", "immediate", "stop"]);
    rmSync(dir, { recursive: true, force: true });
  });
  ok(run("initdb", ["-D", dir + "/data", "-A", "trust", "-U", "postgres"]));
  ok(run("pg_ctl", ["-D", dir + "/data", "-o", `-h '' -p ${port} -k ${dir}`, "-l", dir + "/log", "-w", "start"]));
  sql(readFileSync(join(root, "tests/fitness/sql/supabase-stub.sql"), "utf8"));
  for (const name of ["20261006110000_ilyadays_admin.sql", "20261108120000_fitness.sql", "20261109142245_fitness_profiles_self_service.sql"]) migrate(name);
  sql(`INSERT INTO auth.users(id) VALUES ('${OWNER}'), ('${FRIEND}'), ('${uuid(83)}');
    INSERT INTO public.fitness_profiles(user_id,display_name) VALUES ('${OWNER}','Owner'), ('${FRIEND}','Other');`);
  const read = () => JSON.parse(sql(role(OWNER) + "SELECT coalesce(json_agg(g),'[]') FROM public.fitness_gyms g;"));
  return { dir, read, sql, raw, migrate, start };
}

// Use actual SQL for the gym commands from each store. Other tables and session discovery are
// simulated. A successful unconditional writer before the gate is the negative control.
function backend(pg) {
  const db = fakeSupabase();
  db.seed("fitness_profiles", { user_id: OWNER, display_name: "Owner", is_owner: true, is_public: true, settings: {} });
  const execute = db.execute.bind(db);
  const rpc = db.rpc.bind(db);
  const denied = [];
  const send = sql => {
    const result = pg.raw(role(OWNER) + sql);
    if (result.status === 0) return { data: result.stdout.trim() === "t", status: 200, error: null };
    assert.match(result.stderr, /42501/);
    denied.push(sql.split(" ")[0]);
    return { data: null, status: 403, error: { code: "42501", message: "permission denied" } };
  };
  db.execute = q => {
    if (q.table === "fitness_gyms" && !db.offline) {
      if (q.op === "upsert") return send(`INSERT INTO public.fitness_gyms(id,user_id,spec) VALUES ${q.records.map(r =>
        `(${quote(r.id)},${quote(r.user_id)},${json(r.spec)})`).join(",")}
        ON CONFLICT (id) DO UPDATE SET user_id = excluded.user_id, spec = excluded.spec;`);
      if (q.op === "delete") return send(`DELETE FROM public.fitness_gyms WHERE id = '${id}' AND user_id = '${OWNER}';`);
      assert.equal(q.op, "select");
      db.tables.fitness_gyms = pg.read();
    }
    return execute(q);
  };
  db.rpc = (name, args) => name === "fitness_write_gym" && !db.offline ? send(call(args)) : rpc(name, args);
  return { db, denied };
}

async function connect(t, pg, create = createFitnessStore, storage = memoryStorage()) {
  const { db, denied } = backend(pg);
  const store = create({ getSupabase: async () => db, configured: true, project: "test", storage,
    now: () => Date.parse(date), isOnline: () => !db.offline, warn: () => {} });
  t.after(() => store.dispose());
  store.attach({ user: { id: OWNER, email: "owner@example.invalid", user_metadata: {} }, isAdmin: true, loading: false });
  await drain();
  assert.equal(store.mode(), "synced");
  return { store, db, denied, storage };
}

async function loadLegacy(dir) {
  for (const file of ["store.ts", "store-core.mjs"]) {
    const old = spawnSync("git", ["show", legacy + ":src/lib/fitness/" + file], { cwd: root });
    if (old.status !== 0) return null;
    writeFileSync(join(dir, file), old.stdout);
  }
  return (await import(join(dir, "store.ts"))).createFitnessStore;
}

const skip = existsSync(join(bin, "initdb")) ? false : "Set PGBIN for local PostgreSQL";
it("gym migration gates legacy clients and compares the expected row at the durable write", { skip, timeout: 90000 }, async t => {
  const pg = postgres(t);
  const old = await loadLegacy(pg.dir);
  const seed = () => pg.sql(`TRUNCATE public.fitness_gyms; INSERT INTO public.fitness_gyms(id,user_id,spec) VALUES ('${id}','${OWNER}',${json(gym)});`);
  seed();
  const before = pg.read();
  const queued = [];
  if (old) {
    const control = await connect(t, pg, old);
    control.store.upsert("gyms", { ...gym, inventory: [draft] });
    await control.store.flush();
    assert.deepEqual(pg.read()[0].spec.inventory, [draft]);
    control.store.dispose();
    seed();
    for (const mode of ["suspended", "restart", "upgraded", "remove"]) {
      const device = await connect(t, pg, old);
      device.db.offline = true;
      if (mode === "remove") device.store.remove("gyms", id);
      else device.store.upsert("gyms", { ...gym, inventory: mode === "suspended" ? [] : [draft] });
      await device.store.flush();
      assert.equal(device.store.getSnapshot().pending, 1);
      if (mode === "restart" || mode === "upgraded") device.store.dispose();
      queued.push([mode, device]);
    }
  }
  const baseline = pg.read();
  pg.migrate(gate);
  pg.migrate(gate);
  assert.deepEqual(pg.read(), baseline);
  assert.deepEqual(baseline[0].spec, before[0].spec);

  await t.test("only a registered writer on their own row can mutate via the guarded function", () => {
    const expected = { expected_user_id: OWNER, gym_id: id, expected_stamp: baseline[0].updated_at, expected_spec: gym, next_spec: { ...gym, inventory: [fresh] } };
    for (const s of ["INSERT INTO public.fitness_gyms(id,spec) VALUES (gen_random_uuid(),'{}');",
      "UPDATE public.fitness_gyms SET spec='{}';", "DELETE FROM public.fitness_gyms;", "TRUNCATE public.fitness_gyms;"]) {
      assert.match(pg.raw(role(OWNER) + s).stderr, /42501/);
    }
    assert.match(pg.raw("SET ROLE anon;" + call(expected)).stderr, /42501/);
    assert.match(pg.raw(role(FRIEND) + call(expected)).stderr, /42501/);
    assert.match(pg.raw(role(uuid(83)) + call({ ...expected, expected_user_id: uuid(83) })).stderr, /42501/);
    for (const next_spec of [expected.next_spec, null]) {
      assert.equal(pg.sql(role(FRIEND) + call({ ...expected, expected_user_id: FRIEND, next_spec })), "f");
    }
    assert.equal(pg.sql(role(OWNER) + call({ ...expected, expected_spec: { ...gym, notes: "Different" } })), "f");
    assert.equal(pg.sql(role(OWNER) + call({ ...expected, expected_stamp: date })), "f");
    assert.match(pg.raw(role(OWNER) + call({ ...expected, next_spec: { ...gym, id: uuid(72) } })).stderr, /22023/);
    assert.deepEqual(pg.read(), baseline);
  });

  await t.test("production store before and after the gate, suspended delete, cold replay, whole gym removal and upgraded queue",
    { skip: old ? false : "requires git history for " + legacy }, async () => {
      const live = await connect(t, pg, old);
      const writer = await connect(t, pg);
      writer.store.updateGym(id, g => changeItem(g, item, fresh, date));
      await writer.store.flush();
      const saved = pg.read();
      assert.deepEqual(saved[0].spec.inventory, [fresh]);
      live.store.upsert("gyms", { ...gym, inventory: [draft] });
      queued.push(["live", live]);
      for (const [mode, device] of queued) {
        const client = ["restart", "upgraded"].includes(mode) ?
          await connect(t, pg, mode === "restart" ? old : createFitnessStore, device.storage) : device;
        client.db.offline = false;
        await client.store.refresh();
        await drain();
        assert.equal(client.store.getSnapshot().pending, 1, mode);
        if (mode === "upgraded") {
          assert.match(client.store.getStatus().lastError, /^gym-conflict:/);
          assert.deepEqual(client.denied, []);
        } else assert.ok(client.denied.includes(mode === "remove" ? "DELETE" : "INSERT"), mode);
        assert.deepEqual(pg.read(), saved, mode);
        if (mode !== "remove") assert.deepEqual(client.store.getSnapshot().gyms[id].inventory, mode === "suspended" ? [] : [draft]);
        client.store.dispose();
      }
      writer.store.dispose();
    });

  for (const [first, second, label] of [[fresh, draft, "two edits"], [fresh, undefined, "edit then item deletion"],
    [undefined, draft, "item deletion then edit"], [fresh, "remove", "edit then gym deletion"], ["remove", draft, "gym deletion then edit"]]) {
    await t.test("PostgreSQL row lock, " + label, { timeout: 15000 }, async () => {
      seed();
      const a = await connect(t, pg), b = await connect(t, pg);
      // Pause after both clients have read the same gym. Keep the winner's transaction
      // open until pg_stat_activity confirms the other statement is waiting on its lock.
      let arrived = 0;
      const operations = [];
      const pending = [[a, first], [b, second]].map(([client, value], index) => {
        client.db.rpc = (_, args) => new Promise(resolve => {
          operations[index] = { args, resolve };
          arrived++;
        });
        if (value === "remove") client.store.remove("gyms", id);
        else client.store.updateGym(id, g => changeItem(g, item, value, date));
        return client.store.flush();
      });
      await drain();
      assert.equal(arrived, 2);
      assert.deepEqual(operations[0].args.expected_spec, gym);
      assert.equal(operations[0].args.expected_stamp, operations[1].args.expected_stamp);
      const winner = pg.start(), loser = pg.start();
      try {
        const ready = once(winner.stdout, "data");
        winner.stdin.write(role(OWNER) + "BEGIN;" + call(operations[0].args) + "\n");
        assert.equal(String((await ready)[0]).trim(), "t");
        const done = once(loser, "exit");
        let response = "";
        loser.stdout.on("data", s => { response += s; });
        loser.stderr.on("data", s => { response += s; });
        loser.stdin.end(role(OWNER) + "SET application_name = 'waiting-gym';" + call(operations[1].args) + "\n");
        let waiting = false;
        for (let i = 0; i < 50 && !waiting; i++) {
          await new Promise(r => setTimeout(r, 5));
          waiting = pg.sql("SELECT count(*) FROM pg_stat_activity WHERE application_name='waiting-gym' AND wait_event_type='Lock';") === "1";
        }
        assert.ok(waiting, "expected a blocked second database session, got " + response +
          pg.sql("SELECT application_name,state,wait_event_type,wait_event FROM pg_stat_activity WHERE backend_type='client backend';"));
        const committed = once(winner, "exit");
        winner.stdin.end("COMMIT;\n");
        assert.equal((await committed)[0], 0);
        assert.equal((await done)[0], 0);
        assert.equal(response.trim(), "f");
        operations[0].resolve({ data: true, error: null });
        operations[1].resolve({ data: false, error: null });
        await Promise.all(pending);
        const rows = pg.read();
        if (first === "remove") assert.equal(rows.length, 0);
        else assert.deepEqual(rows[0].spec.inventory, first ? [first] : []);
        assert.equal(a.store.getSnapshot().pending, 0);
        assert.equal(b.store.getSnapshot().pending, 1);
        assert.match(b.store.getStatus().lastError, /^gym-conflict:/);
        if (second !== "remove") assert.deepEqual(b.store.getSnapshot().gyms[id].inventory, second ? [second] : []);
      } finally {
        winner.kill();
        loser.kill();
        a.store.dispose();
        b.store.dispose();
      }
    });
  }

  await t.test("new clients create, merge unrelated offline work, retain an overlapping draft on reconnect, and delete", async () => {
    pg.sql("TRUNCATE public.fitness_gyms;");
    const a = await connect(t, pg);
    a.store.upsert("gyms", gym);
    await a.store.flush();
    assert.deepEqual(pg.read()[0].spec, gym);
    const b = await connect(t, pg), c = await connect(t, pg);
    for (const client of [b, c]) client.db.offline = true;
    b.store.updateGym(id, g => changeItem(g, item, fresh, date));
    c.store.updateGym(id, g => changeItem(g, item, draft, date));
    for (const client of [b, c]) {
      await client.store.flush();
      assert.equal(client.store.getSnapshot().pending, 1);
      client.store.dispose();
    }
    const extra = { ...item, id: "other" };
    a.store.updateGym(id, g => ({ ...changeItem(g, undefined, extra, date), notes: "New note", checked: ["press"], preferred: { a: "b" } }));
    await a.store.flush();
    const resumed = await connect(t, pg, createFitnessStore, b.storage);
    await resumed.store.refresh();
    const [saved] = pg.read();
    assert.deepEqual(saved.spec, { ...gym, inventory: [fresh, extra], notes: "New note", checked: ["press"], preferred: { a: "b" } });
    assert.deepEqual(resumed.store.getSnapshot().gyms[id], saved.spec);
    const conflict = await connect(t, pg, createFitnessStore, c.storage);
    await conflict.store.refresh();
    assert.equal(conflict.store.getSnapshot().pending, 1);
    assert.deepEqual(conflict.store.getSnapshot().gyms[id].inventory, [draft]);
    assert.deepEqual(pg.read(), [saved]);
    resumed.store.remove("gyms", id);
    await resumed.store.flush();
    assert.deepEqual(pg.read(), []);
    for (const client of [a, resumed, conflict]) client.store.dispose();
  });
});
