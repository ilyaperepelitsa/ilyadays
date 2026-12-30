// Looping exercise videos (scripts/fitness-videos.py): every exercise has its three views, current and small.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import vm from "node:vm";
import { EXERCISES, exerciseStill, exerciseVideos } from "../../src/lib/fitness/catalog.mjs";
import { extractAssetUrls } from "../../src/lib/offline/assets.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const DIR = path.join(ROOT, "public/media/fitness/videos");
const index = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fitness/videos.json"), "utf8"));
const FILES = ["1.mp4", "1.webp", "2.mp4", "2.webp", "3.mp4", "3.webp", "thumb.webp"];

describe("exercise videos", () => {
  it("exist for every exercise in the catalog, three views each, with no leftovers", () => {
    const ids = EXERCISES.map((e) => e.id).sort();
    assert.deepEqual(Object.keys(index).sort(), ids);
    assert.deepEqual(fs.readdirSync(DIR).filter((f) => !f.startsWith(".")).sort(), ids);
    for (const id of ids) {
      assert.deepEqual(fs.readdirSync(path.join(DIR, id)).filter((f) => !f.startsWith(".")).sort(), FILES, id);
      const views = exerciseVideos(id);
      assert.equal(views.length, 3, id);
      assert.equal(new Set(views.map((v) => v.label.en)).size, 3, `${id}: three different views`);
      for (const v of views) assert.match(v.label.ru, /[а-я]/, `${id}: ${v.label.en} has a Russian name`);
      assert.match(exerciseStill(id) ?? "", /thumb\.webp\?v=[0-9a-f]{8}$/);
    }
  });

  it("are MP4 files that start playing before they are complete, and stay small", () => {
    let total = 0;
    for (const id of Object.keys(index)) {
      const files = FILES.map((f) => fs.readFileSync(path.join(DIR, id, f)));
      assert.equal(createHash("sha1").update(Buffer.concat(files)).digest("hex").slice(0, 8), index[id].v, `${id}: ?v= is current`);
      for (const [i, f] of FILES.entries()) {
        total += files[i].length;
        if (!f.endsWith(".mp4")) continue;
        assert.ok(files[i].indexOf("moov") > 0 && files[i].indexOf("moov") < files[i].indexOf("mdat"), `${id}/${f}: index first`);
        assert.ok(files[i].length > 4_000 && files[i].length < 300_000, `${id}/${f}: ${files[i].length} bytes`);
      }
    }
    assert.ok(total < 40_000_000, `${total} bytes in all`);
  });

  it("are found by the offline copy in a page, with their first frames", () => {
    assert.deepEqual(extractAssetUrls('<video src="/media/a/1.mp4?v=12345678" poster="/media/a/1.webp?v=12345678">'),
      ["/media/a/1.mp4?v=12345678", "/media/a/1.webp?v=12345678"]);
  });
});

describe("the service worker's video answers", () => {
  const body = Uint8Array.from({ length: 100 }, (_, i) => i);
  function worker({ online = true } = {}) {
    const stores = new Map();
    const open = async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return { match: async (key) => store.get(String(key))?.clone(), put: async (key, value) => void store.set(String(key), value) };
    };
    const state = { online, fetches: 0 };
    const listeners = {};
    const self = { addEventListener: (type, fn) => (listeners[type] = fn), location: { origin: "https://x.test" } };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, "public/sw.js"), "utf8"), {
      self, importScripts() {}, URL, Response, console, setTimeout, caches: { open, keys: async () => [...stores.keys()] },
      fetch: async () => { state.fetches++; if (!state.online) throw new TypeError("offline"); return new Response(body, { status: 200 }); },
    });
    const get = async (range) => {
      let answer; const waits = [];
      listeners.fetch({ request: new Request("https://x.test/media/fitness/videos/a/1.mp4?v=12345678", { headers: range ? { range } : {} }), respondWith: (r) => (answer = r), waitUntil: (p) => waits.push(p) });
      const response = await answer; await Promise.all(waits); return response;
    };
    return { get, state };
  }

  it("cut the asked bytes, keep the whole file and answer with no signal", async () => {
    const { get, state } = worker();
    const probe = await get("bytes=0-1");
    assert.equal(probe.status, 206);
    assert.equal(probe.headers.get("content-range"), "bytes 0-1/100");
    assert.deepEqual([...new Uint8Array(await probe.arrayBuffer())], [0, 1]);
    state.online = false;
    const rest = await get("bytes=90-");
    assert.equal(rest.headers.get("content-range"), "bytes 90-99/100");
    assert.equal((await rest.arrayBuffer()).byteLength, 10);
    assert.equal((await get("bytes=-5")).headers.get("content-range"), "bytes 95-99/100");
    assert.equal((await get("bytes=100-")).status, 416);
    assert.equal((await get()).status, 200);
    assert.equal(state.fetches, 1);
  });

  it("fail like the network does when nothing is kept", async () => {
    await assert.rejects(worker({ online: false }).get("bytes=0-1"));
  });
});
