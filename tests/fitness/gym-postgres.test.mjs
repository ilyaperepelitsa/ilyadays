// Real production and candidate stores, with the gym portion of the Supabase adapter backed by
// a throwaway PostgreSQL server. No hosted connection, production data or copied legacy fixtures.
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { it } from "node:test";
import { createFitnessStore } from "../../src/lib/fitness/store.ts";
import { newGym } from "../../src/lib/fitness/gyms-core.mjs";
import { changeItem, reviewedObservations } from "../../src/lib/fitness/gym-sync.mjs";
import { fakeSupabase } from "./store-fake-supabase.mjs";
import { OWNER, FRIEND, memoryStorage, uuid } from "./store-fixtures.mjs";

const root = resolve(import.meta.dirname, "../..");
const bin = process.env.PGBIN || "/opt/homebrew/opt/postgresql@17/bin";
const legacy = "5dc4e759080bbbaf1ed6b2e4184da42b52daf201";
const gate = "20261216180000_fitness_gym_guard.sql";
const reviewedGate = "20261216190000_fitness_reviewed_inventory.sql";
const quote = value => value == null ? "NULL" : "'" + String(value).replaceAll("'", "''") + "'";
const json = value => value == null ? "NULL" : quote(JSON.stringify(value)) + "::jsonb";
const role = uid => "SET ROLE authenticated; SET request.jwt.claim.sub = " + quote(uid) + ";";
const call = a => `SELECT public.fitness_write_gym${a.reviewed ? "_reviewed" : ""}(expected_user_id => ${quote(a.expected_user_id)}, gym_id => ${quote(a.gym_id)},
  expected_stamp => ${quote(a.expected_stamp)}, expected_spec => ${json(a.expected_spec)}, next_spec => ${json(a.next_spec)}${a.reviewed ? ", reviewed => " + json(a.reviewed) : ""});`;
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
  db.rpc = (name, args) => {
    if (!db.offline && name.startsWith("fitness_write_gym")) {
      assert.equal(name, args.reviewed ? "fitness_write_gym_reviewed" : "fitness_write_gym");
      return send(call(args));
    }
    return rpc(name, args);
  };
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

async function loadLegacy(dir, version = legacy) {
  dir = join(dir, version);
  mkdirSync(dir, { recursive: true });
  const dependencies = version === legacy ? [] :
    ["gyms-core.mjs", "gym-sync.mjs", "gym-inventory.mjs", "equipment-categories.mjs"];
  for (const file of ["store.ts", "store-core.mjs", ...dependencies]) {
    const old = spawnSync("git", ["show", version + ":src/lib/fitness/" + file], { cwd: root });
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
  pg.migrate(reviewedGate);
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

  const addA = { ...item, id: "a", categoryId: "bench-press-incline", name: "Incline station" };
  const addB = { ...addA, id: "b", name: "Other description" };
  for (const [first, second, label] of [[addA, addB, "same station under two IDs"], [fresh, draft, "two edits"], [fresh, undefined, "edit then item deletion"],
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
        else client.store.updateGym(id, g => changeItem(g, first === addA ? undefined : item, value, date));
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
        else assert.deepEqual(rows[0].spec.inventory, first === addA ? [addA, item] : first ? [first] : []);
        assert.equal(a.store.getSnapshot().pending, 0);
        assert.equal(b.store.getSnapshot().pending, 1);
        assert.match(b.store.getStatus().lastError, /^gym-conflict:/);
        if (second !== "remove") assert.deepEqual(b.store.getSnapshot().gyms[id].inventory,
          first === addA ? [addB, item] : second ? [second] : []);
      } finally {
        winner.kill();
        loser.kill();
        a.store.dispose();
        b.store.dispose();
      }
    });
  }

  await t.test("rejects an older reviewed set and an old-client merge even with a current CAS base", async t => {
    seed();
    const priorClient = await loadLegacy(pg.dir, "b233e2d58b18faa3dcfbda827776028764100796");
    const stale = priorClient && await connect(t, pg, priorClient);
    if (stale) {
      stale.db.offline = true;
      assert.ok(stale.store.updateGym(id, g => changeItem(g, undefined, addB, date)));
      await stale.store.flush();
      stale.store.dispose();
    }
    const a = await connect(t, pg), b = await connect(t, pg);
    b.db.offline = true;
    assert.ok(b.store.updateGym(id, g => changeItem(g, undefined, addB, date)));
    await b.store.flush();
    b.store.dispose();
    assert.ok(a.store.updateGym(id, g => changeItem(g, undefined, addA, date)));
    await a.store.flush();
    const [prior] = pg.read();
    await t.test("actual b233e2d store cannot rebase and submit a duplicate after reconnect",
      { skip: stale ? false : "requires prior commit" }, async () => {
        const resume = await connect(t, pg, priorClient, stale.storage);
        await resume.store.refresh();
        assert.equal(resume.store.getSnapshot().pending, 1);
        assert.match(resume.store.getStatus().lastError, /^gym-conflict:/);
        assert.deepEqual(pg.read(), [prior]);
        resume.store.dispose();
      });
    const args = { expected_user_id: OWNER, gym_id: id, expected_stamp: prior.updated_at,
      expected_spec: prior.spec, next_spec: changeItem(prior.spec, undefined, addB, date) };
    assert.equal(pg.sql(role(OWNER) + call(args)), "f");
    const edited = { ...item, name: addA.name };
    for (const next_spec of [
      { ...prior.spec, notes: "Photo-based inventory. Confirmed: incline bench press station." },
      { ...prior.spec, inventory: [addA, { ...item, source: "Reviewed citation" }] },
      { ...prior.spec, inventory: [addA, { ...item, exerciseIds: ["pull-up"] }] },
      { ...prior.spec, inventory: [addA, edited] },
      { ...prior.spec, inventory: [addA, { ...item, categoryId: addA.categoryId }] },
    ]) assert.equal(pg.sql(role(OWNER) + call({ ...args, next_spec })), "f");
    assert.equal(pg.sql(role(OWNER) + call({ ...args, reviewed: reviewedObservations(gym) })), "f");
    const reviewed = reviewedObservations(prior.spec);
    assert.equal(pg.sql(role(OWNER) + call({ ...args, reviewed })), "f");
    const separate = { ...addB, distinctFrom: [addA.id] };
    const approved = { ...args, next_spec: changeItem(prior.spec, undefined, separate, date), reviewed };
    assert.match(pg.raw(role(FRIEND) + call(approved)).stderr, /42501/);
    assert.match(pg.raw("SET ROLE anon;" + call(approved)).stderr, /42501/);
    assert.equal(pg.sql(role(FRIEND) + call({ ...approved, expected_user_id: FRIEND })), "f");
    const c = await connect(t, pg, createFitnessStore, b.storage);
    await c.store.refresh();
    assert.equal(c.store.gymConflicts()[0].reason, "inventory");
    assert.deepEqual(pg.read(), [prior]);
    assert.equal(pg.sql(role(OWNER) + call(approved)), "t");
    assert.equal(pg.sql(role(OWNER) + call(approved)), "f");
    assert.deepEqual(pg.read()[0].spec.inventory, [separate, addA, item]);
    a.store.dispose();
    c.store.dispose();
  });

  await t.test("offline approval on a reclassified existing item preserves two legitimate units", async () => {
    seed();
    const a = await connect(t, pg);
    a.db.offline = true;
    assert.ok(a.store.updateGym(id, g => changeItem(g, undefined, addA, date)));
    const reclassified = { ...item, name: "Separate unit", categoryId: addA.categoryId, distinctFrom: [addA.id] };
    assert.ok(a.store.updateGym(id, g => changeItem(g, item, reclassified, date)));
    await a.store.flush();
    a.store.dispose();
    const b = await connect(t, pg, createFitnessStore, a.storage);
    await b.store.refresh();
    assert.equal(b.store.getSnapshot().pending, 0);
    assert.deepEqual(pg.read()[0].spec.inventory, [reclassified, addA]);
    b.store.dispose();
  });

  await t.test("verifies a reported success via a new SQL connection before settling the local operation", async () => {
    seed();
    const a = await connect(t, pg);
    const rpc = a.db.rpc.bind(a.db);
    a.db.rpc = async name => {
      assert.equal(name, "fitness_write_gym_reviewed");
      return { data: true, error: null, status: 200 };
    };
    assert.ok(a.store.updateGym(id, g => changeItem(g, undefined, addA, date)));
    await a.store.flush();
    assert.deepEqual(pg.read()[0].spec, gym);
    const [held] = a.store.gymConflicts();
    assert.equal(held.reason, "verification");
    a.db.rpc = rpc;
    assert.ok(a.store.retryGymVerification(held));
    await a.store.flush();
    const other = await connect(t, pg);
    assert.deepEqual(other.store.getSnapshot().gyms[id], pg.read()[0].spec);
    assert.deepEqual(other.store.getSnapshot().gyms[id].inventory, [addA, item]);
    assert.equal(a.store.getSnapshot().pending, 0);
    a.store.dispose();
    other.store.dispose();
  });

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
    const extra = { ...item, id: "other", name: "Different machine" };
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

// Rehearse both standalone execution and a runner which owns the transaction
// and records successful migration history. The connector itself is hosted-only.
it("gym migration keeps transaction control with the runner and rolls back with its ledger", { skip, timeout: 30000 }, async t => {
  const pg = postgres(t);
  const body = readFileSync(join(root, "supabase/migrations", gate), "utf8");
  pg.sql(`INSERT INTO public.fitness_gyms(id,user_id,spec) VALUES ('${id}','${OWNER}',${json(gym)});
    CREATE SCHEMA supabase_migrations;
    CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY);`);
  const baseline = pg.read();
  const installed = () => pg.sql(`SELECT has_table_privilege('authenticated','public.fitness_gyms','UPDATE'),
    to_regnamespace('fitness_private') IS NOT NULL,
    to_regprocedure('public.fitness_write_gym(uuid,uuid,timestamptz,jsonb,jsonb)') IS NOT NULL,
    (SELECT count(*) FROM supabase_migrations.schema_migrations);`);
  const record = "INSERT INTO supabase_migrations.schema_migrations VALUES ('20261216180000');";
  const transaction = end => "BEGIN;\n" + body + "\n" + record + "\n" + end;
  pg.sql(transaction("ROLLBACK;"));
  assert.equal(installed(), "t|f|f|0");
  assert.match(pg.raw(transaction(record + " COMMIT;")).stderr, /23505/);
  assert.equal(installed(), "t|f|f|0", "ledger error rolls back privileges and functions too");
  pg.sql("CREATE ROLE inherited_writer; GRANT UPDATE ON public.fitness_gyms TO inherited_writer; GRANT inherited_writer TO authenticated;");
  assert.match(pg.raw(body).stderr, /Unexpected gym write grants/);
  pg.sql("REVOKE inherited_writer FROM authenticated;");
  assert.equal(installed(), "t|f|f|0");
  const holder = pg.start();
  const ready = once(holder.stdout, "data");
  holder.stdin.write(role(OWNER) + "BEGIN; LOCK TABLE public.fitness_gyms IN ROW EXCLUSIVE MODE; SELECT 1;\n");
  await ready;
  try {
    assert.match(pg.raw(transaction("COMMIT;")).stderr, /lock timeout/);
    assert.equal(installed(), "t|f|f|0");
    const waitForLock = async name => {
      for (let n = 0; n < 80; n++) {
        if (pg.sql("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND application_name=" + quote(name)) === "1") return;
        await new Promise(r => setTimeout(r, 10));
      }
      assert.fail("no lock observed for " + name);
    };
    const runner = pg.start(), applied = once(runner, "exit");
    runner.stdin.end("SET application_name='install-gate';\n" + transaction("COMMIT;"));
    await waitForLock("install-gate");
    const writer = pg.start(), replay = once(writer, "exit");
    let error = "";
    writer.stderr.on("data", chunk => { error += chunk; });
    writer.stdin.end(role(OWNER) + `SET application_name='legacy-writer'; INSERT INTO public.fitness_gyms(id,user_id,spec)
      VALUES ('${id}','${OWNER}',${json({ ...gym, inventory: [] })}) ON CONFLICT(id) DO UPDATE SET spec=excluded.spec;\n`);
    await waitForLock("legacy-writer");
    holder.stdin.end("COMMIT;\n");
    assert.equal((await applied)[0], 0);
    assert.notEqual((await replay)[0], 0);
    assert.match(error, /42501/);
    assert.equal(installed(), "f|t|t|1");
    assert.deepEqual(pg.read(), baseline);
  } finally {
    holder.kill();
  }
});

it("reviewed-add migration and history roll back together, leaving the deployed gate and data intact", { skip, timeout: 30000 }, t => {
  const pg = postgres(t);
  pg.migrate(gate);
  pg.sql(`INSERT INTO public.fitness_gyms(id,user_id,spec) VALUES ('${id}','${OWNER}',${json(gym)});
    CREATE TABLE ledger(version text PRIMARY KEY);`);
  const before = pg.read();
  const migration = readFileSync(join(root, "supabase/migrations", reviewedGate), "utf8");
  const state = () => pg.sql(`SELECT
    to_regprocedure('public.fitness_write_gym_reviewed(uuid,uuid,timestamptz,jsonb,jsonb,jsonb)') IS NOT NULL,
    (SELECT prosecdef FROM pg_proc WHERE oid='fitness_private.write_gym(uuid,uuid,timestamptz,jsonb,jsonb)'::regprocedure),
    has_table_privilege('authenticated','public.fitness_gyms','UPDATE'), (SELECT count(*) FROM ledger)`);
  const record = "INSERT INTO ledger VALUES ('reviewed');";
  pg.sql("BEGIN;\n" + migration + record + "ROLLBACK;");
  assert.equal(state(), "f|t|f|0");
  assert.match(pg.raw("BEGIN;\n" + migration + record + record + "COMMIT;").stderr, /23505/);
  assert.equal(state(), "f|t|f|0");
  pg.sql("BEGIN;\n" + migration + record + "COMMIT;");
  pg.migrate(reviewedGate);
  assert.equal(state(), "t|f|f|1");
  assert.deepEqual(pg.read(), before);
});

it("gym recovery after lost responses, older offline clocks and remote deletion", { skip, timeout: 30000 }, async t => {
  const pg = postgres(t);
  pg.migrate(gate);
  pg.migrate(reviewedGate);
  const seed = () => pg.sql(`TRUNCATE public.fitness_gyms; INSERT INTO public.fitness_gyms(id,user_id,spec)
    VALUES ('${id}','${OWNER}',${json(gym)});`);
  const extra = { ...item, id: "station", name: "Station" };
  const early = "2026-12-01T10:01:00.000Z", late = "2026-12-01T10:02:00.000Z";
  for (const add of [true, false]) {
    await t.test(add ? "add, lose reply, delete offline" : "edit, lose reply, undo offline", async () => {
      seed();
      const a = await connect(t, pg);
      const rpc = a.db.rpc.bind(a.db);
      let committed, release;
      const afterCommit = new Promise(r => { committed = r; });
      const blocked = new Promise(r => { release = r; });
      a.db.rpc = async (name, args) => {
        const result = await rpc(name, args);
        if (!name.startsWith("fitness_write_gym")) return result;
        assert.equal(result.data, true);
        committed();
        await blocked;
        return { data: null, status: 0, error: { code: "", message: "network response lost" } };
      };
      a.store.updateGym(id, g => changeItem(g, add ? undefined : item, add ? extra : fresh, early));
      const first = a.store.flush();
      await afterCommit;
      a.store.updateGym(id, g => changeItem(g, add ? extra : fresh, add ? undefined : item, late));
      a.db.offline = true;
      release();
      await first;
      assert.equal(a.store.getSnapshot().pending, 1);
      a.store.dispose();
      const b = await connect(t, pg, createFitnessStore, a.storage);
      await b.store.refresh();
      assert.deepEqual(pg.read()[0].spec.inventory, [item]);
      assert.deepEqual(b.store.getSnapshot().gyms[id].inventory, [item]);
      assert.equal(b.store.getSnapshot().pending, 0);
      b.store.dispose();
    });
  }
  seed();
  const a = await connect(t, pg), b = await connect(t, pg);
  const deleteConfirmation = a.store.getSnapshot().gyms[id];
  b.db.offline = true;
  b.store.updateGym(id, g => changeItem(g, item, fresh, early));
  await b.store.flush();
  b.store.dispose();
  a.store.updateGym(id, g => ({ ...g, notes: "Inspection", updatedAt: late }));
  await a.store.flush();
  const c = await connect(t, pg, createFitnessStore, b.storage);
  await c.store.refresh();
  await a.store.refresh();
  assert.deepEqual(a.store.getSnapshot().gyms[id], pg.read()[0].spec);
  assert.deepEqual(a.store.getSnapshot().gyms[id].inventory, [fresh]);
  assert.equal(a.store.getSnapshot().gyms[id].notes, "Inspection");
  assert.equal(a.store.deleteGym(deleteConfirmation), false);
  assert.equal(a.store.getSnapshot().pending, 0);
  assert.equal(c.store.deleteGym(c.store.getSnapshot().gyms[id]), true);
  await c.store.flush();
  await a.store.refresh();
  assert.equal(a.store.getSnapshot().gyms[id], undefined);
  a.store.dispose();
  const restart = await connect(t, pg, createFitnessStore, a.storage);
  assert.equal(restart.store.getSnapshot().gyms[id], undefined);
});
