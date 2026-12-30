"""The gym flow on a phone, end to end: start, one tap per set, steppers, reload, swap, end, the next day, progression,
visitors and no signal (plans/fitness/12-qa-and-launch.md); then the QA fixes of 2026-11-09 (plans/fitness/
04-session-tracker-ui.md): the rest timer and a session left open, the gym page's missing machines, goal and days,
reopening a session and the way back from the summary.

Run through `bash scripts/fitness-e2e.sh` (production build + server), or against a running server:

    FITNESS_E2E_BASE=http://localhost:3123 python -m pytest tests/fitness/e2e/test_gym_session.py -q

Elements are found only by the data-testid hooks of plans/fitness/00-master-plan.md §15 and their data-* attributes,
never by visible text (the UI is bilingual) or CSS classes. FakeBackend (conftest.py) plays the backend: "missing" =
the fitness tables do not exist (production today), "public" = the owner's log seen by a visitor, "down" = no signal.

FITNESS_E2E_SHOTS=<folder> saves numbered phone screenshots of the main steps of the first test (NN-step.png) and the
taps it took (taps.json: one entry per logged set, plus start, swap and end).
"""
import json
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from playwright.sync_api import expect

from conftest import OWNER_ID, FakeBackend, PageProbe, no_horizontal_scroll

SHOTS = os.environ.get("FITNESS_E2E_SHOTS")
STEPPERS = ("reps-minus", "reps-plus", "kg-minus", "kg-plus")
MAX_SETS = 80  # more sets than any planned day has; a loop that reaches it is stuck
expect.set_options(timeout=10_000)

LOGGED = "[data-testid='set-row'][data-state='done'], [data-testid='set-row'][data-state='failed']"
CURRENT = """el => ({
  slot: el.closest("[data-testid='exercise-card']").dataset.slotId,
  kind: el.dataset.kind, index: el.dataset.index, state: el.dataset.state,
  kg: Number(el.dataset.kg), reps: Number(el.dataset.reps),
})"""
PLAN = """() => Object.fromEntries([...document.querySelectorAll("[data-testid='exercise-card']")].map((card) => [
  card.dataset.slotId,
  [...card.querySelectorAll("[data-testid='set-row'][data-kind='working']")]
    .sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index))
    .map((row) => [Number(row.dataset.kg), Number(row.dataset.reps)]),
]))"""
STORED_SETS = """(sessionId) => {
  const byId = new Map();
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!/^ilyadays-fitness:[^:]+:snapshot$/.test(key)) continue;
    let data = null;
    try { data = JSON.parse(localStorage.getItem(key)); } catch { continue; }
    const sets = ((data && data.snapshot) || data || {}).sets || {};
    for (const s of Object.values(sets)) {
      if (s && s.sessionId === sessionId) byId.set(s.id, { slot: s.slotId, kind: s.kind, index: String(s.setIndex), kg: s.kg, reps: s.reps });
    }
  }
  return [...byId.values()];
}"""
# after its tap a row is done; the warm-ups of every exercise but the first fold away once the last one is logged
DONE_OR_FOLDED = """([slot, kind, index]) => {
  const card = document.querySelector(`[data-testid='exercise-card'][data-slot-id='${slot}']`);
  const row = card && card.querySelector(`[data-testid='set-row'][data-kind='${kind}'][data-index='${index}']`);
  if (!row) return kind === 'warmup' ? 'folded' : null;
  return ['done', 'failed'].includes(row.dataset.state) ? row.dataset.state : null;
}"""
SCROLL_SETTLED = """() => new Promise((resolve) => {
  let y = window.scrollY, still = 0;
  const tick = () => { if (window.scrollY === y) still += 1; else { y = window.scrollY; still = 0; } if (still > 8) resolve(y); else requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
})"""
# one table of the stored snapshot (every project's copy), by id
STORED = """(table) => {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!/^ilyadays-fitness:[^:]+:snapshot$/.test(key)) continue;
    let data = null;
    try { data = JSON.parse(localStorage.getItem(key)); } catch { continue; }
    Object.assign(out, ((data && data.snapshot) || data || {})[table] || {});
  }
  return out;
}"""
# move a session and its sets back in time in the stored copy (snapshot and outbox): a phone left in a pocket
SHIFT_SESSION = """([sessionId, ms]) => {
  const back = (iso) => (typeof iso === 'string' && !Number.isNaN(Date.parse(iso)) ? new Date(Date.parse(iso) - ms).toISOString() : iso);
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x));
    if (!v || typeof v !== 'object') return;
    if (v.id === sessionId && 'startedAt' in v) for (const k of ['startedAt', 'endedAt', 'updatedAt']) v[k] = back(v[k]);
    if (v.sessionId === sessionId && 'doneAt' in v) for (const k of ['doneAt', 'updatedAt']) v[k] = back(v[k]);
    Object.values(v).forEach((x) => walk(x));
  };
  let n = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!/^ilyadays-fitness:[^:]+:(snapshot|outbox)$/.test(key)) continue;
    const data = JSON.parse(localStorage.getItem(key));
    walk(data);
    localStorage.setItem(key, JSON.stringify(data));
    n += 1;
  }
  return n;
}"""


# ------------------------------------------------------------------ helpers


def tid(scope, name):
    return scope.locator(f"[data-testid='{name}']")


def card(page, slot):
    return page.locator(f"[data-testid='exercise-card'][data-slot-id='{slot}']")


def row_at(page, slot, kind, index):
    return card(page, slot).locator(f"[data-testid='set-row'][data-kind='{kind}'][data-index='{index}']")


def num(v):
    """A number as React writes it into a data-* attribute (20 → "20", 12.5 → "12.5")."""
    return str(int(v)) if float(v).is_integer() else str(v)


def block_realtime(page):
    """The conftest's HTTP route for /realtime/v1/ does not catch WebSockets: mock the socket so no test reaches the
    real project (the mocked socket never answers; the store keeps its pulled rows)."""
    page.context.route_web_socket(re.compile(r".*/realtime/v1/.*"), lambda ws: None)


class Taps:
    """Every tap of a test, grouped per step: how many taps one logged set took (master plan rule 2)."""

    def __init__(self):
        self.log, self._since = [], 0

    def tap(self, locator):
        locator.tap()
        self._since += 1

    def mark(self, step):
        self.log.append({"step": step, "taps": self._since})
        self._since = 0


class Shots:
    """Numbered viewport screenshots (what the thumb sees) when FITNESS_E2E_SHOTS names a folder."""

    def __init__(self, folder):
        self.dir, self.n = (Path(folder) if folder else None), 0
        if self.dir:
            self.dir.mkdir(parents=True, exist_ok=True)
            for old in self.dir.glob("[0-9][0-9]-*.png"):
                old.unlink()

    def __call__(self, page, step):
        if self.dir:
            self.n += 1
            page.evaluate(SCROLL_SETTLED)  # smooth scrolls and the sheet's slide-in finish first
            page.wait_for_timeout(350)
            page.screenshot(path=str(self.dir / f"{self.n:02d}-{step}.png"))

    def write(self, name, data):
        if self.dir:
            (self.dir / name).write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")


def current_set(page):
    """The set the set-done button belongs to: its card's slot, kind, index, state and the kg / reps it shows."""
    row = page.locator("[data-testid='set-row']").filter(has=tid(page, "set-done"))
    expect(row).to_have_count(1)
    return row.evaluate(CURRENT)


def stored_sets(page, session_id):
    """This session's sets in the stored snapshot (localStorage), deduplicated by id."""
    return page.evaluate(STORED_SETS, session_id)


def log_current(page, taps=None, reps_plus=0):
    """Log the current set with ONE tap on set-done (after `reps_plus` taps on its reps-plus): its row turns done at
    once with the shown numbers (a finished warm-up group may fold away instead), and the stored snapshot holds exactly
    one set for that row with those numbers. Returns the set (slot, kind, index, kg, reps as logged)."""
    s = current_set(page)
    assert s["state"] == "planned", s
    session_id = tid(page, "session").get_attribute("data-session-id")
    row = row_at(page, s["slot"], s["kind"], s["index"])
    tap = taps.tap if taps else (lambda loc: loc.tap())
    if reps_plus:
        # Done sits at the bottom of the current card, so the next card's steppers can arrive where the thumb just
        # tapped: the double-tap shield drops a tap there for a moment. Done is enabled again once the shield is over.
        expect(tid(row, "set-done")).to_be_enabled()
    for i in range(reps_plus):
        tap(tid(row, "reps-plus"))
        expect(row).to_have_attribute("data-reps", num(s["reps"] + i + 1))
    tap(tid(row, "set-done"))
    shown = page.wait_for_function(DONE_OR_FOLDED, arg=[s["slot"], s["kind"], s["index"]], timeout=10_000).json_value()
    if shown in ("done", "failed"):
        expect(row).to_have_attribute("data-reps", num(s["reps"] + reps_plus))
        expect(row).to_have_attribute("data-kg", num(s["kg"]))
    mine = [x for x in stored_sets(page, session_id) if (x["slot"], x["kind"], x["index"]) == (s["slot"], s["kind"], s["index"])]
    assert [(x["kg"], x["reps"]) for x in mine] == [(s["kg"], s["reps"] + reps_plus)], (s, mine)
    if taps:
        taps.mark(f"set {s['slot']} {s['kind']} #{s['index']}")
    return {**s, "state": "done", "reps": s["reps"] + reps_plus}


def log_until_working(page, n):
    """Log sets in the app's order (warm-ups first) until `n` working sets are done."""
    done = []
    for _ in range(MAX_SETS):
        s = log_current(page)
        if s["kind"] == "working":
            done.append(s)
            if len(done) == n:
                return done
    raise AssertionError(f"{n} working sets not reached")


def log_all(page, report_effort=False):
    """Log every planned set as planned, until no set-done button is left."""
    logged = []
    for _ in range(MAX_SETS):
        if tid(page, "set-done").count() == 0:
            return logged
        if report_effort:
            s = current_set(page)
            if s["kind"] != "warmup":
                row = row_at(page, s["slot"], s["kind"], s["index"])
                rir = row.get_attribute("data-target-rir")
                row.locator(f"[data-testid='rir-choice'][data-value='{rir}']").tap()
        logged.append(log_current(page))
    raise AssertionError("set-done never went away")


def start_session(page, taps=None):
    """Tap the train page's start-session; returns the new session's id."""
    button = tid(page, "start-session")
    expect(button).to_be_enabled()
    (taps.tap if taps else (lambda loc: loc.tap()))(button)
    session = tid(page, "session")
    expect(session).to_be_visible()
    expect(session).to_have_attribute("data-status", "active")
    return session.get_attribute("data-session-id")


def end_session(page, session_id, taps=None):
    page.wait_for_timeout(800)  # last Done's double-tap shield must expire before a distinct End tap
    tap = taps.tap if taps else (lambda loc: loc.tap())
    tap(tid(page, "end-session"))
    tap(tid(page, "end-confirm"))
    summary = tid(page, "session-summary")
    expect(summary).to_be_visible()
    expect(summary).to_have_attribute("data-session-id", session_id)


def open_train(page, base_url, day_key, path="/fitness/train"):
    page.goto(base_url + path)
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    expect(tid(page, "next-session")).to_have_attribute("data-day-key", day_key)


def eventually(check):
    """True when an expect(...) check passes within its timeout, False when it times out."""
    try:
        check()
        return True
    except AssertionError:
        return False


def missing_tables(page):
    backend = FakeBackend(page)
    backend.state = "missing"
    block_realtime(page)
    return backend


def stored(page, table):
    """One table of the stored snapshot (localStorage: sessions, exerciseState, …), by id."""
    return page.evaluate(STORED, table)


def without(states, *fields):
    """Exercise states without some fields (their write times): what the next session plans from."""
    return {k: {f: v for f, v in s.items() if f not in fields} for k, s in states.items()}


def iso(text):
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def js_iso(moment):
    """A datetime as Date#toISOString writes it (UTC, milliseconds)."""
    moment = moment.astimezone(timezone.utc)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


def blank_page(page, base_url):
    """A page of the site's origin without the app (robots.txt): the stored copy can change while no store runs."""
    page.goto(base_url + "/robots.txt")


def wait_until(page, check, what, timeout_ms=10_000):
    """Poll a Python check (storage written by an effect) until it holds."""
    for _ in range(timeout_ms // 100):
        if check():
            return
        page.wait_for_timeout(100)
    raise AssertionError(f"timed out waiting until {what}")


def mark_missing(page, exercise_id):
    """Explicitly exclude a machine without confirming anything else."""
    chip = page.locator(f"[data-testid='machine-toggle'][data-exercise-id='{exercise_id}']")
    expect(chip).to_have_count(1)
    chip.select_option("missing")
    expect(chip).to_have_attribute("data-available", "false")


# ------------------------------------------------------------------ tests


def test_logging_works_when_the_fitness_tables_are_missing(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "missing"
    block_realtime(page)
    shots, taps = Shots(SHOTS), Taps()

    page.goto(base_url + "/fitness")
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    expect(tid(page, "next-session")).to_have_attribute("data-day-key", "A")
    shots(page, "home-local")
    session_id = start_session(page, taps)
    expect(page).to_have_url(re.compile(r"/fitness/train/?$"))
    assert stored(page, "sessions")[session_id]["dayKey"] == "A"
    taps.mark("start from Overview")
    shots(page, "session-started")

    logged, working = [], []
    for _ in range(MAX_SETS):
        s = log_current(page, taps)
        logged.append(s)
        if s["kind"] == "working":
            working.append(s)
            if len(working) == 1:
                shots(page, "first-working-set-done")
            if len(working) == 3:
                break
    assert len(working) == 3, working

    adjusted = log_current(page, taps, reps_plus=1)  # asserts data-reps rose by one
    logged.append(adjusted)
    shots(page, "reps-plus-then-done")
    assert len(stored_sets(page, session_id)) == len(logged)

    page.reload()
    expect(tid(page, "session")).to_have_attribute("data-session-id", session_id)
    for s in [*working, adjusted]:
        row = row_at(page, s["slot"], s["kind"], s["index"])
        expect(row).to_have_attribute("data-state", "done")
        expect(row).to_have_attribute("data-reps", num(s["reps"]))
        expect(row).to_have_attribute("data-kg", num(s["kg"]))
    expect(page.locator(LOGGED)).to_have_count(len(logged))
    shots(page, "after-reload")

    # The time-aware default may include a removable extra before the next exercise.
    if current_set(page)["kind"] == "backoff":
        tid(page, "remove-set").tap()
    # the machine of the next exercise is taken: swap it for today
    slot = current_set(page)["slot"]
    target = card(page, slot)
    expect(target.locator(LOGGED)).to_have_count(0)
    before, planned = target.get_attribute("data-exercise-id"), target.get_attribute("data-slot-exercise-id")
    taps.tap(tid(target, "swap-open"))
    options = tid(page, "swap-option")
    expect(options.first).to_be_visible()
    shots(page, "swap-sheet")
    choice = next(i for i in (o.get_attribute("data-exercise-id") for o in options.all()) if i != before)
    taps.tap(page.locator(f"[data-testid='swap-option'][data-exercise-id='{choice}']"))
    taps.mark(f"swap {slot}")
    expect(target).to_have_attribute("data-exercise-id", choice)
    expect(target).to_have_attribute("data-slot-exercise-id", planned)
    shots(page, "swapped")
    page.reload()
    expect(target).to_have_attribute("data-exercise-id", choice)  # today's swap survives a reload on this phone

    taps.tap(tid(page, "end-session"))
    expect(tid(page, "end-confirm")).to_be_visible()
    shots(page, "end-sheet")
    taps.tap(tid(page, "end-confirm"))
    taps.mark("end")
    expect(tid(page, "session-summary")).to_have_attribute("data-session-id", session_id)
    shots(page, "summary")

    page.goto(base_url + "/fitness")
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    expect(tid(page, "next-session")).to_have_attribute("data-day-key", "B")
    shots(page, "home-next-B")
    shots.write("taps.json", taps.log)
    print("taps:", json.dumps(taps.log, ensure_ascii=False))
    per_set = [t["taps"] for t in taps.log if t["step"].startswith("set ")]
    assert per_set == [1] * (len(logged) - 1) + [2], per_set  # as planned: 1 tap; one adjustment: 2
    probe.assert_clean()


def test_progression_after_a_full_rotation(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "missing"
    block_realtime(page)
    probes = [probe]

    def next_day_tab(current):
        """The next gym day: a new tab on the same phone (same localStorage, no summary in sessionStorage)."""
        tab = current.context.new_page()
        probes.append(PageProbe(tab))
        current.close()
        return tab

    open_train(page, base_url, "A")
    first_id = start_session(page)
    first_plan = page.evaluate(PLAN)
    logged = log_all(page, report_effort=True)
    assert {s["slot"] for s in logged if s["kind"] == "working"} == set(first_plan), "every slot of A was logged"
    end_session(page, first_id)

    for day in ("B", "C"):
        page = next_day_tab(page)
        open_train(page, base_url, day)
        session_id = start_session(page)
        log_until_working(page, 1)
        end_session(page, session_id)

    page = next_day_tab(page)
    open_train(page, base_url, "A")
    start_session(page)
    next_plan = page.evaluate(PLAN)

    def higher(before, after):
        return all(k2 > k1 or (k2 == k1 and r2 > r1) for (k1, r1), (k2, r2) in zip(before, after)) and len(before) == len(after)

    first_slot = next(iter(first_plan))
    assert higher(first_plan[first_slot], next_plan[first_slot]), f"{first_slot}: {first_plan[first_slot]} → {next_plan[first_slot]}"
    flat = {slot: (first_plan[slot], next_plan.get(slot)) for slot in first_plan if not higher(first_plan[slot], next_plan.get(slot, []))}
    assert not flat, f"slots done as planned that did not progress: {flat}"
    for p in probes:
        p.assert_clean()


def test_fast_double_tap_logs_one_set(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "missing"
    block_realtime(page)
    open_train(page, base_url, "A")
    session_id = start_session(page)

    # a fast double click on set-done
    s = current_set(page)
    row = row_at(page, s["slot"], s["kind"], s["index"])
    tid(row, "set-done").dblclick()
    expect(row).to_have_attribute("data-state", "done")
    page.wait_for_timeout(400)  # room for a second set to land if the second click logged one
    expect(page.locator(LOGGED)).to_have_count(1)
    assert len(stored_sets(page, session_id)) == 1

    # the same with a thumb mid-way through an exercise: two taps 100 ms apart on the same spot of the screen
    for _ in range(2):
        log_current(page)
        page.evaluate(SCROLL_SETTLED)
    s = current_set(page)
    assert s["kind"] == "working", s
    row = row_at(page, s["slot"], s["kind"], s["index"])
    # Right after a set is logged, the next Done stays disabled for under a second (the double-tap shield, plan 04
    # "QA fixes 2026-11-09"); a real thumb comes back after resting, so wait until it is armed again, then tap twice.
    expect(tid(row, "set-done")).to_be_enabled()
    page.evaluate(SCROLL_SETTLED)
    box = tid(row, "set-done").bounding_box()
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.touchscreen.tap(x, y)
    page.wait_for_timeout(100)
    page.touchscreen.tap(x, y)
    expect(row).to_have_attribute("data-state", "done")
    page.wait_for_timeout(400)
    logged = stored_sets(page, session_id)
    assert len(logged) == 4, f"a double tap logged {len(logged) - 3} sets: {logged[3:]}"
    expect(page.locator(LOGGED)).to_have_count(4)
    probe.assert_clean()


def owner_session(day_key, start, plan, finished=True):
    """One session of the owner and its sets as PostgREST returns them (column names of
    supabase/migrations/20261108120000_fitness.sql). `plan` = [(slot, exercise, [(kind, kg, reps), ...]), ...]."""
    session_id = str(uuid.uuid4())
    sets, t = [], start + timedelta(minutes=8)
    for slot, exercise, rows in plan:
        for index, (kind, kg, reps) in enumerate(rows):
            t += timedelta(minutes=3)
            sets.append({"id": str(uuid.uuid4()), "user_id": OWNER_ID, "session_id": session_id, "slot_id": slot,
                         "exercise_id": exercise, "set_index": index, "kind": kind, "planned_kg": kg,
                         "planned_reps": reps, "kg": kg, "reps": reps, "rir": None if kind == "warmup" else 2,
                         "done_at": t.isoformat(), "created_at": t.isoformat(), "updated_at": t.isoformat()})
    end = t + timedelta(minutes=5)
    session = {"id": session_id, "user_id": OWNER_ID, "program_id": None, "gym_id": None, "day_key": day_key,
               "started_at": start.isoformat(), "ended_at": end.isoformat() if finished else None,
               "status": "finished" if finished else "active", "bodyweight_kg": 82.4, "readiness": {}, "notes": "",
               "created_at": start.isoformat(), "updated_at": (end if finished else t).isoformat()}
    return session, sets


def owner_log():
    """The owner's public rows: yesterday's finished day A with the warm-ups and working sets of A1 and A2, a weigh-in
    and the owner's profile with settings."""
    start = (datetime.now(timezone.utc) - timedelta(days=1)).replace(hour=15, minute=0, second=0, microsecond=0)
    session, sets = owner_session("A", start, [
        ("A1", "machine-chest-press", [("warmup", 10, 8), ("warmup", 15, 4)] + [("working", 20, 6)] * 4),
        ("A2", "lat-pulldown", [("warmup", 15, 8), ("warmup", 20, 4)] + [("working", 25, 6)] * 3),
    ])
    settings = {"goal": "recomp", "daysPerWeek": 3, "bodyweightKg": 82.4, "activeGymId": None, "unit": "kg",
                "restTimer": True, "autoCloseHours": 6, "updatedAt": start.isoformat()}
    profile = {"user_id": OWNER_ID, "display_name": "Ilya", "is_owner": True, "settings": settings,
               "created_at": start.isoformat(), "updated_at": start.isoformat()}
    weigh_in = {"id": str(uuid.uuid4()), "user_id": OWNER_ID, "measured_at": start.isoformat(), "weight_kg": 82.4,
                "body_fat_pct": None, "note": "", "created_at": start.isoformat(), "updated_at": start.isoformat()}
    return {"fitness_profiles": [profile], "fitness_sessions": [session], "fitness_sets": sets,
            "fitness_bodyweight": [weigh_in]}


def write_controls(page):
    """Logging controls present on the page: start-session, set-done and any stepper (train or program)."""
    found = {name: tid(page, name).count() for name in ("start-session", "set-done", *STEPPERS)}
    found["*-minus / *-plus"] = page.locator("[data-testid$='-minus'], [data-testid$='-plus']").count()
    return {k: v for k, v in found.items() if v}


def test_visitor_cannot_log(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "public"
    fake_backend.rows = owner_log()
    gym_id = str(uuid.uuid4())
    fake_backend.rows["fitness_gyms"] = [{
        "id": gym_id, "user_id": OWNER_ID, "updated_at": datetime.now(timezone.utc).isoformat(),
        "spec": {"id": gym_id, "name": "Public gym", "available": ["pec-deck"], "missing": [], "preferred": {},
                 "notes": "Photo-based inventory. Confirmed: 7 skipping ropes."},
    }]
    block_realtime(page)

    seen = {}
    for path in ("/fitness", "/fitness/train", "/fitness/program", "/fitness/gyms"):
        page.goto(base_url + path)
        expect(tid(page, "mode-note")).to_have_attribute("data-mode", "viewer")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(300)
        seen[path] = write_controls(page)
        if path == "/fitness/gyms":
            expect(tid(page, "inventory-item")).to_have_count(1)
            for control in ("inventory-add", "item-edit", "item-remove"):
                expect(tid(page, control)).to_have_count(0)
        if path == "/fitness/program":
            tid(page, "program-gym").tap()
            expect(tid(page, "program-gym-use")).to_have_count(0)
            expect(tid(page, "machine-toggle").first).to_be_disabled()
            tid(page, "program-settings-toggle").click()
            expect(tid(page, "goal-select")).to_be_visible()
            pressable = page.locator("[data-testid='goal-select'] input:enabled, [data-testid='days-select'] button:enabled").count()
            if pressable:
                seen[path]["goal / days buttons"] = pressable
    assert not any(seen.values()), f"a visitor sees logging controls: {seen}"

    # the owner's finished day A: the visitor's train page shows the rotation moved on to B (the owner's log was read),
    # or the progress page charts it
    page.goto(base_url + "/fitness/train")
    shows_on_train = eventually(lambda: expect(tid(page, "next-session")).to_have_attribute("data-day-key", "B"))
    page.goto(base_url + "/fitness/progress")
    expect(tid(page, "mode-note").first).to_have_attribute("data-mode", "viewer")
    shows_on_progress = not shows_on_train and eventually(lambda: expect(tid(page, "chart").first).to_be_visible())
    assert shows_on_train or shows_on_progress, "the owner's session is visible to a visitor on train or progress"
    assert write_controls(page) == {}, write_controls(page)
    assert fake_backend.writes == [], fake_backend.writes
    expect(tid(page, "mode-note")).to_have_count(1)  # one store note per page (master plan §14)
    probe.assert_clean()


def test_visitor_watches_the_live_session(phone, fake_backend, base_url):
    page, probe = phone
    rows = owner_log()
    start = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(minutes=25)
    live, live_sets = owner_session("B", start, [("B1", "assisted-pull-up", [("warmup", 65, 8), ("working", 55, 8), ("working", 55, 8)])],
                                    finished=False)
    rows["fitness_sessions"].append(live)
    rows["fitness_sets"] += live_sets
    fake_backend.state = "public"
    fake_backend.rows = rows
    block_realtime(page)

    page.goto(base_url + "/fitness/train")
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "viewer")
    session = tid(page, "session")
    expect(session).to_have_attribute("data-session-id", live["id"])
    expect(session).to_have_attribute("data-status", "active")
    expect(card(page, "B1").locator(LOGGED)).to_have_count(len(live_sets))
    page.wait_for_load_state("networkidle")
    controls = write_controls(page)
    controls.update({name: n for name in ("end-session", "swap-open", "end-confirm") if (n := tid(page, name).count())})
    assert controls == {}, f"a visitor watching a live session sees logging controls: {controls}"
    assert fake_backend.writes == [], fake_backend.writes
    probe.assert_clean()


def test_no_signal_keeps_logging(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "missing"
    block_realtime(page)
    open_train(page, base_url, "A")
    session_id = start_session(page)
    first = log_current(page)

    fake_backend.state = "down"
    page.reload()
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    expect(tid(page, "session")).to_have_attribute("data-session-id", session_id)
    expect(row_at(page, first["slot"], first["kind"], first["index"])).to_have_attribute("data-state", "done")
    second = log_current(page)
    assert (second["slot"], second["index"]) != (first["slot"], first["index"])
    expect(page.locator(LOGGED)).to_have_count(2)
    assert len(stored_sets(page, session_id)) == 2
    probe.assert_clean()


def test_russian_small_phone_first_set(small_phone, base_url):
    page, probe = small_phone
    missing_tables(page)
    open_train(page, base_url, "A", path="/ru/fitness/train")
    assert page.evaluate("() => document.documentElement.lang") == "ru"
    no_horizontal_scroll(page)
    start_session(page)
    no_horizontal_scroll(page)
    log_current(page)
    expect(tid(page, "rest-timer")).to_be_visible()
    no_horizontal_scroll(page)
    probe.assert_clean()


def done_box(page):
    page.evaluate(SCROLL_SETTLED)
    return tid(page, "set-done").bounding_box()


def bar_top(page):
    """Top of the sticky bottom bar: the rest timer while it shows, else the End button's row."""
    timer = tid(page, "rest-timer")
    box = (timer if timer.count() else tid(page, "end-session")).bounding_box()
    return box["y"]


def test_done_is_big_and_the_bar_never_covers_a_row(small_phone, base_url):
    page, probe = small_phone
    missing_tables(page)
    open_train(page, base_url, "A")
    start_session(page)
    for _ in range(3):  # before the first set, then with the rest timer making the bar taller
        box = done_box(page)
        assert box["width"] >= 56 and box["height"] >= 56, f"Done is {box['width']}×{box['height']} px"
        assert box["y"] >= 0 and box["y"] + box["height"] <= bar_top(page) + 0.5, f"Done {box} is under the bar at {bar_top(page)}"
        log_current(page)
    # the last row of the day can always be scrolled above the bar
    page.evaluate("() => window.scrollTo(0, document.documentElement.scrollHeight)")
    page.evaluate(SCROLL_SETTLED)
    last = page.locator("[data-testid='set-row']").last.bounding_box()
    assert last["y"] + last["height"] <= bar_top(page) + 0.5, f"the last set row {last} is under the bar at {bar_top(page)}"
    probe.assert_clean()


def test_rest_timer_survives_a_reload(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "missing"
    block_realtime(page)
    open_train(page, base_url, "A")
    session_id = start_session(page)
    log_until_working(page, 1)
    timer = tid(page, "rest-timer")
    expect(timer).to_be_visible()
    ends = iso(timer.get_attribute("data-ends-at"))
    assert ends > datetime.now(timezone.utc), f"the rest after a working set is still running: {ends}"
    expect(tid(page, "set-done")).to_be_enabled()  # past the double-tap shield
    timer.locator("[data-testid='rest-adjust'][data-delta='30']").tap()
    longer = js_iso(ends + timedelta(seconds=30))
    expect(timer).to_have_attribute("data-ends-at", longer)
    page.reload()
    expect(tid(page, "session")).to_have_attribute("data-session-id", session_id)
    expect(tid(page, "rest-timer")).to_have_attribute("data-ends-at", longer)  # same end, +30 s kept
    probe.assert_clean()


def test_a_session_left_open_for_6_hours_is_closed_on_load(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "missing"
    block_realtime(page)
    open_train(page, base_url, "A")
    session_id = start_session(page)
    worked = log_until_working(page, 2)
    exercise = card(page, worked[0]["slot"]).get_attribute("data-exercise-id")
    assert exercise not in stored(page, "exerciseState"), "a first session: no targets before it ends"

    # the phone stayed in the pocket, the tab open: seven hours later the train page opens again
    blank_page(page, base_url)
    assert page.evaluate(SHIFT_SESSION, [session_id, 7 * 3600_000]) >= 1
    page.goto(base_url + "/fitness/train")
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    expect(tid(page, "auto-closed")).to_have_attribute("data-session-id", session_id)
    expect(tid(page, "next-session")).to_have_attribute("data-day-key", "B")  # it counts as trained: the rotation moves on
    expect(tid(page, "session")).to_have_count(0)
    wait_until(page, lambda: exercise in stored(page, "exerciseState"), f"the close-out wrote the targets of {exercise}")
    session = stored(page, "sessions")[session_id]
    assert session["status"] == "auto_closed", session
    assert iso(session["endedAt"]) - iso(session["startedAt"]) == timedelta(hours=6), session
    state = stored(page, "exerciseState")[exercise]
    assert iso(state["lastAt"]) >= iso(session["startedAt"]), state  # its sets were applied
    page.reload()
    expect(tid(page, "next-session")).to_have_attribute("data-day-key", "B")
    page.wait_for_load_state("networkidle")
    assert stored(page, "exerciseState")[exercise] == state, "applied once"
    probe.assert_clean()


def test_structured_inventory_and_photo_notes(small_phone, base_url):
    page, probe = small_phone
    missing_tables(page)
    page.goto(base_url + "/fitness/gyms")
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    tid(page, "gym-create-name").fill("A")
    tid(page, "gym-create").tap()
    note = ("Photo-based inventory (example). Confirmed: 6+ ski trainers, 2+ lat pulldown, cones, "
            "multiple weighted vests. Probable: seated cable row. End of test list.")
    tid(page, "gym-notes").fill(note)
    tid(page, "gym-notes").blur()
    tid(page, "inventory-expand").tap()
    expect(tid(page, "inventory-item")).to_have_count(5)
    tid(page, "inventory-filter").select_option("probable")
    expect(tid(page, "inventory-item")).to_have_count(1)
    tid(page, "inventory-add").tap()
    tid(page, "item-name").fill("Custom station")
    expect(tid(page, "item-confidence")).to_have_value("unknown")
    tid(page, "item-count").fill("2")
    tid(page, "item-source").fill("In person")
    tid(page, "item-exercise").select_option("pec-deck")
    no_horizontal_scroll(page)
    tid(page, "item-save").tap()
    expect(tid(page, "item-form")).to_have_count(0)
    expect(tid(page, "inventory-item")).to_have_count(6)
    tid(page, "inventory-search").fill("Custom")
    tid(page, "item-edit").tap()
    expect(tid(page, "item-count")).to_have_value("2")
    tid(page, "item-confidence").select_option("confirmed")
    tid(page, "item-save").tap()
    expect(tid(page, "item-form")).to_have_count(0)
    first_id = stored(page, "settings")["activeGymId"]
    first = stored(page, "gyms")[first_id]
    assert first["notes"] == note and first["inventory"][0]["source"] == "In person"
    tid(page, "gym-add").tap()
    tid(page, "gym-create-name").fill("B")
    tid(page, "gym-create").tap()
    expect(tid(page, "inventory-item")).to_have_count(0)
    tid(page, "inventory-add").tap()
    tid(page, "item-name").fill("Ski trainer")
    tid(page, "item-save").tap()
    expect(tid(page, "item-form")).to_have_count(0)
    assert stored(page, "gyms")[first_id] == first
    page.goto(base_url + "/fitness/program")
    a = page.locator(f"[data-testid='program-gym'][data-gym-id='{first_id}']")
    expect(a).to_contain_text("2/20")
    expect(page.locator("[data-testid='program-gym'][data-active='false']")).to_contain_text("0/20")
    a.tap()
    expect(tid(page, "gym-evidence")).to_have_count(3)
    no_horizontal_scroll(page)
    page.goto(base_url + "/fitness/gyms")
    expect(tid(page, "gym-notes")).to_have_value(note)
    for query in ("Custom", "lat pulldown"):
        tid(page, "inventory-search").fill(query)
        tid(page, "item-edit").tap()
        tid(page, "item-remove").tap()
        tid(page, "item-confirm-remove").tap()
        expect(tid(page, "item-form")).to_have_count(0)
    page.reload()
    expect(tid(page, "inventory-item")).to_have_count(4)
    expect(tid(page, "gym-notes")).to_have_value(note)
    page.goto(base_url + "/fitness/program")
    expect(a).to_contain_text("0/20")
    expect(a).to_have_attribute("data-coverage", "unknown")
    assert stored(page, "settings")["activeGymId"] == first_id
    probe.assert_clean()


def test_gym_coverage_comparison_switch_and_reload(small_phone, base_url):
    page, probe = small_phone
    missing_tables(page)
    page.goto(base_url + "/fitness/gyms")
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    tid(page, "gym-create-name").fill("Central")
    tid(page, "gym-create").tap()
    pec = page.locator("[data-testid='machine-toggle'][data-exercise-id='pec-deck']")
    expect(pec).to_have_value("unknown")
    expect(pec).to_have_attribute("data-available", "true")
    pec.select_option("has")
    expect(pec).to_have_value("has")
    tid(page, "gym-add").tap()
    tid(page, "gym-create-name").fill("Hotel")
    tid(page, "gym-create").tap()
    expect(tid(page, "gym-card")).to_have_count(2)
    before = stored(page, "gyms")
    ids = {g["name"]: g["id"] for g in before.values()}
    page.goto(base_url + "/fitness/program")
    central, hotel = [page.locator(f"[data-testid='program-gym'][data-gym-id='{ids[name]}']") for name in ("Central", "Hotel")]
    expect(central).to_contain_text("1/20")
    expect(central).to_have_attribute("data-active", "true")
    expect(hotel).to_contain_text("0/20")
    expect(hotel).to_have_attribute("data-coverage", "unknown")
    programs = stored(page, "programs")
    hotel.tap()
    expect(tid(page, "gym-requirement")).to_have_count(20)
    assert stored(page, "settings")["activeGymId"] == ids["Central"]
    assert stored(page, "gyms") == before
    mark_missing(page, "pec-deck")
    expect(hotel).to_have_attribute("data-coverage", "missing")
    tid(page, "gym-report").locator("button[data-mark='missing']").tap()
    expect(tid(page, "gym-requirement")).to_have_count(1)
    expect(tid(page, "gym-requirement")).to_have_attribute("data-exercise-id", "pec-deck")
    no_horizontal_scroll(page)
    tid(page, "program-gym-use").tap()
    expect(hotel).to_have_attribute("data-active", "true")
    page.reload()
    expect(hotel).to_have_attribute("data-active", "true")
    hotel.tap()
    expect(pec).to_have_value("missing")
    assert stored(page, "gyms")[ids["Central"]] == before[ids["Central"]]
    assert stored(page, "programs") == programs
    open_train(page, base_url, "A")
    expect(page.get_by_role("button", name="Hotel", exact=True)).to_have_attribute("aria-pressed", "true")
    page.get_by_role("button", name="Central", exact=True).tap()
    page.goto(base_url + "/fitness/program")
    expect(central).to_have_attribute("data-active", "true")
    central.tap()
    expect(pec).to_have_value("has")
    tid(page, "program-gym-use").tap()
    expect(central).to_have_attribute("data-active", "false")
    assert stored(page, "settings")["activeGymId"] is None
    probe.assert_clean()


def test_gym_inventory_partial_legacy_and_program_draft(phone, base_url):
    page, probe = phone
    missing_tables(page)
    open_train(page, base_url, "A")
    gym = dict(id=str(uuid.uuid4()), name="Photo list", available=["pec-deck"], missing=["machine-row"],
               preferred={"A3": "pec-deck"}, increments={"cable": 5}, notes="Photo import",
               updatedAt=datetime.now(timezone.utc).isoformat())
    page.evaluate(r"""gym => {
      for (const key of Object.keys(localStorage).filter(k => /^ilyadays-fitness:[^:]+:snapshot$/.test(k))) {
        const data = JSON.parse(localStorage[key]), snapshot = data.snapshot || data;
        snapshot.gyms[gym.id] = gym;
        localStorage.setItem(key, JSON.stringify(data));
      }
    }""", gym)
    page.goto(base_url + "/fitness/program")
    bubble = tid(page, "program-gym")
    expect(bubble).to_contain_text("1/20")
    expect(bubble).to_have_attribute("data-coverage", "missing")
    bubble.tap()
    report = tid(page, "gym-report")
    report.locator("button[data-mark='unknown']").tap()
    expect(tid(report, "gym-requirement")).to_have_count(18)
    assert stored(page, "gyms")[gym["id"]] == gym
    programs = stored(page, "programs")
    tid(page, "slot-edit").first.tap()
    tid(page, "slot-remove").first.tap()
    expect(bubble).to_contain_text("1/19")
    tid(page, "compare-options").tap()
    expect(tid(page, "option-slot")).to_have_count(19)
    tid(page, "option-program").select_option("saved")
    expect(tid(page, "option-slot")).to_have_count(20)
    tid(page, "show-coverage").tap()
    expect(bubble).to_contain_text("1/19")
    tid(report, "machine-toggle").first.select_option("has")
    expect(bubble).to_contain_text("2/19")
    expect(tid(page, "program-save")).to_be_visible()
    page.reload()
    expect(bubble).to_contain_text("2/19")
    saved = stored(page, "gyms")[gym["id"]]
    assert "pec-deck" in saved["available"] and len(saved["available"]) == 2
    for key in ("id", "name", "missing", "preferred", "notes", "increments"):
        assert saved[key] == gym[key]
    assert stored(page, "programs") == programs
    probe.assert_clean()


def test_a_machine_marked_missing_swaps_the_plan_and_the_sheet_explains(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "missing"
    block_realtime(page)
    page.goto(base_url + "/fitness/gyms")
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    tid(page, "gym-create-name").fill("Gym near home")
    tid(page, "gym-create").tap()
    expect(tid(page, "gym-card")).to_have_attribute("data-active", "true")
    a3 = page.locator("[data-testid='plan-slot'][data-slot-id='A3']")
    expect(a3).to_have_attribute("data-exercise-id", "pec-deck")
    mark_missing(page, "pec-deck")
    expect(a3).to_have_attribute("data-exercise-id", "cable-fly")  # the plan swaps at once
    expect(a3).to_have_attribute("data-status", "swapped")

    page.goto(base_url + "/fitness/train")
    expect(tid(page, "next-session")).to_have_attribute("data-day-key", "A")
    session_id = start_session(page)
    target = card(page, "A3")
    expect(target).to_have_attribute("data-exercise-id", "cable-fly")
    expect(target).to_have_attribute("data-slot-exercise-id", "pec-deck")
    tid(target, "swap-open").tap()
    options = tid(page, "swap-option")
    expect(options.first).to_be_visible()
    assert [o.get_attribute("data-exercise-id") for o in options.all()] == ["dumbbell-fly", "high-to-low-cable-fly", "low-to-high-cable-fly"]
    saved_programs = stored(page, "programs")
    tid(page, "swap-skip").tap()
    expect(options).to_have_count(0)
    expect(target).to_have_class(re.compile(r"is-skipped"))
    page.reload()
    expect(tid(page, "session")).to_have_attribute("data-session-id", session_id)
    expect(target).to_have_class(re.compile(r"is-skipped"))
    assert stored(page, "programs") == saved_programs
    target.get_by_role("button", name="Unskip", exact=True).tap()
    expect(target).not_to_have_class(re.compile(r"is-skipped"))

    # mid-session: this gym has no fly machine at all
    page.goto(base_url + "/fitness/gyms")
    page.locator("[data-testid='group-toggle'][data-group='chest']").tap()
    for exercise_id in ("cable-fly", "dumbbell-fly", "high-to-low-cable-fly", "low-to-high-cable-fly"):
        mark_missing(page, exercise_id)
    expect(a3).to_have_attribute("data-status", "stuck")
    expect(a3).to_have_attribute("data-exercise-id", "pec-deck")

    page.goto(base_url + "/fitness/train")
    expect(tid(page, "session")).to_have_attribute("data-session-id", session_id)
    expect(target).to_have_attribute("data-exercise-id", "pec-deck")
    tid(target, "swap-open").tap()
    empty = tid(page, "swap-empty")
    expect(empty).to_be_visible()
    expect(empty).to_have_attribute("data-missing", "4")
    expect(tid(page, "swap-option")).to_have_count(0)
    tid(page, "swap-skip").tap()
    expect(empty).to_have_count(0)
    rows = target.locator("[data-testid='set-row'][data-kind='working']")
    expect(rows).to_have_count(3)
    for i in range(3):
        expect(rows.nth(i)).to_have_attribute("data-state", "skipped")
    probe.assert_clean()


def test_goal_and_days_survive_a_reload(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "missing"
    block_realtime(page)
    page.goto(base_url + "/fitness/program")
    tid(page, "program-settings-toggle").click()
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    summary, goal, days = tid(page, "program-summary"), tid(page, "goal-select"), tid(page, "days-select")
    expect(summary).to_have_attribute("data-editable", "true")
    expect(goal).to_have_attribute("data-value", "recomp")
    expect(days).to_have_attribute("data-value", "3")

    goal.locator("[data-value='strength']").tap()
    expect(goal).to_have_attribute("data-value", "strength")
    tid(page, "program-save").tap()
    expect(tid(page, "program-saved")).to_be_visible()
    page.reload()
    tid(page, "program-settings-toggle").click()
    expect(summary).to_have_attribute("data-editable", "true")
    expect(goal).to_have_attribute("data-value", "strength")

    days.locator("[data-value='2']").tap()
    expect(days).to_have_attribute("data-value", "2")
    tid(page, "program-save").tap()
    expect(tid(page, "program-saved")).to_be_visible()
    page.reload()
    tid(page, "program-settings-toggle").click()
    expect(summary).to_have_attribute("data-editable", "true")
    expect(days).to_have_attribute("data-value", "2")
    expect(goal).to_have_attribute("data-value", "strength")
    expect(tid(page, "program-day")).to_have_count(2)

    page.goto(base_url + "/fitness/train")  # the train page plans the saved version
    expect(tid(page, "next-session")).to_have_attribute("data-day-key", "A")
    expect(tid(page, "day-pick")).to_have_count(2)
    probe.assert_clean()


def test_reopen_restores_the_next_targets(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "missing"
    block_realtime(page)
    # day A once as planned: its exercises get their first targets
    open_train(page, base_url, "A")
    first_id = start_session(page)
    log_all(page)
    end_session(page, first_id)
    tid(page, "summary-done").tap()
    expect(tid(page, "next-session")).to_have_attribute("data-day-key", "B")

    # day A again (picked on the start panel), every set as planned: End moves the targets on
    tid(page, "adjust-session").tap()
    page.locator("[data-testid='day-pick'][data-value='A']").tap()
    expect(tid(page, "next-session")).to_have_attribute("data-day-key", "A")
    session_id = start_session(page)
    before = stored(page, "exerciseState")
    assert before, "the first End wrote targets"
    logged = log_all(page)
    end_session(page, session_id)
    after = stored(page, "exerciseState")
    assert without(after, "updatedAt", "lastAt") != without(before, "updatedAt", "lastAt"), "End moved the targets on"

    # Reopen: the session runs again with its sets, and the targets are the ones from before this End
    tid(page, "session-reopen").tap()
    session = tid(page, "session")
    expect(session).to_have_attribute("data-session-id", session_id)
    expect(session).to_have_attribute("data-status", "active")
    working = [s for s in logged if s["kind"] == "working"]
    expect(page.locator("[data-testid='set-row'][data-kind='working']").and_(page.locator(LOGGED))).to_have_count(len(working))
    assert len(stored_sets(page, session_id)) == len(logged), "every set is still there (folded warm-ups included)"
    assert without(stored(page, "exerciseState"), "updatedAt") == without(before, "updatedAt")
    # ending again works the same targets out from the same sets
    end_session(page, session_id)
    assert without(stored(page, "exerciseState"), "updatedAt", "lastAt") == without(after, "updatedAt", "lastAt")
    probe.assert_clean()


def test_done_on_the_summary_leads_to_the_next_day(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "missing"
    block_realtime(page)
    open_train(page, base_url, "A")
    session_id = start_session(page)
    log_until_working(page, 1)
    end_session(page, session_id)
    page.reload()
    expect(tid(page, "session-summary")).to_have_attribute("data-session-id", session_id)  # a reload keeps the summary
    tid(page, "summary-done").tap()
    expect(page).to_have_url(re.compile(r"/fitness/?$"))
    expect(tid(page, "next-session")).to_have_attribute("data-day-key", "B")
    tid(page, "adjust-session").tap()
    expect(page).to_have_url(re.compile(r"/fitness/train/?$"))
    expect(tid(page, "next-session")).to_have_attribute("data-day-key", "B")
    expect(tid(page, "session-summary")).to_have_count(0)
    page.reload()
    expect(tid(page, "next-session")).to_have_attribute("data-day-key", "B")
    expect(tid(page, "session-summary")).to_have_count(0)
    start_session(page)
    probe.assert_clean()


def test_missed_reps_are_preserved_and_advice_survives_reload(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "missing"
    block_realtime(page)
    open_train(page, base_url, "A")
    session_id = start_session(page)
    shots = Shots(os.environ.get("FITNESS_CALIBRATION_SHOTS"))
    no_horizontal_scroll(page)
    shots(page, "baseline-guide")
    # Seed an established 20 × 10 prescription in the saved workout context.
    page.evaluate("""(sessionId) => {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!/^ilyadays-fitness:[^:]+:snapshot$/.test(key)) continue;
        const data = JSON.parse(localStorage.getItem(key));
        const snap = data.snapshot || data;
        const session = snap.sessions?.[sessionId];
        if (!session?.plan) continue;
        const p = session.plan.prescription.exercises[0];
        p.calibration = false; p.repRange = [6, 10]; p.loadStep = 5;
        for (const s of p.sets) if (s.kind === 'working') { s.weightKg = 20; s.reps = 10; s.rir = 2; }
        const state = { exerciseId:p.exerciseId, workingKg:20, targetReps:10, repRange:[6,10], rir:2,
          e1rm:25, lastOutcome:'held', fails:0, sessions:3, lastAt:new Date(Date.now()-86400000).toISOString(), updatedAt:session.startedAt };
        snap.exerciseState[p.exerciseId] = state;
        session.plan.states[p.exerciseId] = state;
        localStorage.setItem(key, JSON.stringify(data));
      }
    }""", session_id)
    page.reload()
    expect(tid(page, "session")).to_be_visible()
    while current_set(page)["kind"] == "warmup":
        log_current(page)
    first = current_set(page)
    assert (first["kg"], first["reps"]) == (20, 10)
    row = row_at(page, first["slot"], first["kind"], first["index"])
    tid(row, "reps-minus").tap()
    tid(row, "reps-minus").tap()
    row.locator("[data-testid='rir-choice'][data-value='2']").tap()
    tid(row, "set-done").tap()
    expect(row).to_have_attribute("data-state", "failed")
    target = card(page, first["slot"])
    pending = target.locator("[data-testid='set-row'][data-kind='working'][data-state='planned']").first
    expect(pending).to_have_attribute("data-kg", "20")
    expect(pending).to_have_attribute("data-reps", "8")
    expect(tid(pending, "set-advice")).to_be_visible()
    shots(page, "actual-eight-next-eight")
    page.reload()
    expect(pending).to_have_attribute("data-reps", "8")
    actual = next(s for s in stored(page, "sets").values() if s["sessionId"] == session_id and s["kind"] == "working")
    assert (actual["plannedReps"], actual["reps"], actual["kg"]) == (10, 8, 20)
    assert actual["prescription"]["rirReported"] is True
    log_all(page)
    end_session(page, session_id)
    state = stored(page, "exerciseState")[actual["exerciseId"]]
    assert state["workingKg"] <= 20
    assert state["lastOutcome"] != "progressed"
    no_horizontal_scroll(page)
    probe.assert_clean()


def test_option_coverage_categories_preview_and_switching(small_phone, base_url):
    page, probe = small_phone
    backend = missing_tables(page)
    page.goto(base_url + "/fitness/gyms")
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    tid(page, "gym-create-name").fill("Sample hall")
    tid(page, "gym-create").tap()
    tid(page, "inventory-add").tap()
    tid(page, "category-search").fill("assisted tower")
    expect(tid(page, "item-category").locator("option")).to_have_count(2)
    tid(page, "item-category").select_option("assisted-pull-dip")
    expect(tid(page, "item-unlink")).to_have_count(2)
    tid(page, "item-name").fill("Unit 42")
    tid(page, "item-source").fill("Demo survey")
    tid(page, "item-confidence").select_option("confirmed")
    no_horizontal_scroll(page)
    tid(page, "item-save").tap()
    expect(tid(page, "item-form")).to_have_count(0)
    tid(page, "inventory-add").tap()
    tid(page, "item-category").select_option("leg-press")
    expect(tid(page, "item-unlink")).to_have_count(0)
    tid(page, "item-confidence").select_option("confirmed")
    tid(page, "item-save").tap()
    expect(tid(page, "item-form")).to_have_count(0)
    page.reload()
    expect(tid(page, "inventory-item")).to_have_count(2)
    tid(page, "inventory-category").select_option("assisted-pull-dip")
    expect(tid(page, "inventory-item")).to_have_count(1)
    expect(tid(page, "inventory-item")).to_contain_text("Unit 42")
    tid(page, "item-edit").tap()
    expect(tid(page, "item-category")).to_have_value("assisted-pull-dip")
    expect(tid(page, "item-source")).to_have_value("Demo survey")
    tid(page, "item-save").tap()
    expect(tid(page, "item-form")).to_have_count(0)
    first = stored(page, "settings")["activeGymId"]
    tid(page, "gym-add").tap()
    tid(page, "gym-create-name").fill("Annex")
    tid(page, "gym-create").tap()
    tid(page, "inventory-add").tap()
    tid(page, "item-name").fill("Assisted pull-up and dip tower")
    tid(page, "item-confidence").select_option("confirmed")
    tid(page, "item-save").tap()
    expect(tid(page, "item-form")).to_have_count(0)
    page.goto(base_url + "/fitness/program")
    hall = page.locator(f"[data-testid='program-gym'][data-gym-id='{first}']")
    expect(hall).to_contain_text("1/20")
    other = page.locator("[data-testid='program-gym'][data-active='false']")
    expect(other).to_contain_text("0/20")
    other.tap()
    mark_missing(page, "assisted-pull-up")
    before = {k: stored(page, k) for k in ("programs", "settings", "gyms")}
    tid(page, "compare-options").tap()
    expect(tid(page, "option-slot")).to_have_count(20)

    def expand(slot):
        row = page.locator(f"[data-testid='option-slot'][data-slot-id='{slot}']")
        row.get_by_role("button").tap()
        return row

    row = expand("B1")
    direct = tid(row, "option-choice").first
    expect(direct.locator("[data-state='has'][data-testid='option-match']")).to_contain_text("Unit 42")
    expect(direct.locator("[data-state='missing'][data-testid='option-match']")).to_contain_text("Annex")
    no_horizontal_scroll(page)
    row = expand("C1")
    dip = row.locator("[data-testid='option-choice'][data-exercise-id='assisted-dip']")
    expect(tid(dip, "gym-evidence")).to_have_count(1)
    expect(tid(dip, "gym-evidence")).to_contain_text("Demo survey")
    expect(dip.locator("[data-state='unknown'][data-testid='option-match']")).to_contain_text("Annex")
    tid(page, "option-gym").select_option(first)
    expect(tid(dip, "option-match")).to_have_count(1)
    for template in ("upper-2day", "upper-4day", "owner-3day-upper", "legs-addon"):
        tid(page, "option-program").select_option(template)
        expect(tid(page, "option-slot").first).to_be_visible()
    expect(tid(page, "option-slot")).to_have_count(5)
    leg = expand("L1")
    expect(tid(leg, "option-match").first).to_have_attribute("data-state", "unknown")
    expect(tid(leg, "option-match").nth(1)).to_have_attribute("data-state", "unknown")
    no_horizontal_scroll(page)
    tid(page, "show-coverage").tap()
    assert before == {k: stored(page, k) for k in before}
    expect(tid(page, "gym-report")).to_contain_text("Annex")
    tid(page, "program-gym-use").tap()
    expect(hall).to_have_attribute("data-active", "false")
    page.reload()
    expect(hall).to_have_attribute("data-active", "false")
    assert stored(page, "programs") == before["programs"]
    assert stored(page, "gyms") == before["gyms"]
    assert not backend.writes
    probe.assert_clean()


def test_gym_upgrade_prompt_and_legacy_classification(small_phone, base_url):
    page, probe = small_phone
    backend = missing_tables(page)
    endpoint = base_url + "/api/fitness/version"
    page.goto(base_url + "/fitness/gyms")
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    tid(page, "gym-create-name").fill("Survey")
    tid(page, "gym-create").tap()
    note = "Photo-based inventory. Confirmed: 8 treadmills, cable crossover. Probable: hack squat."
    tid(page, "gym-notes").fill(note)
    tid(page, "gym-notes").blur()
    before = stored(page, "gyms")
    settings = stored(page, "settings")
    programs = stored(page, "programs")
    expect(tid(page, "suggested-category")).to_have_count(3)
    tid(page, "inventory-category").select_option("crossover")
    expect(tid(page, "inventory-item")).to_have_count(1)
    tid(page, "item-edit").tap()
    expect(tid(page, "item-category")).to_have_value("crossover")
    expect(tid(page, "item-unlink")).to_have_count(0)
    tid(page, "item-name").fill("Unfinished edit")
    prompt = tid(page, "gym-upgrade")
    expect(prompt).to_have_count(0)

    # Simulate a tab returning after a deployment. Never replace a form in progress.
    page.route(endpoint, lambda route: route.fulfill(json={"version": "abcdef1234567890"}))
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(prompt).to_be_visible()
    refresh = tid(prompt, "gym-refresh")
    expect(refresh).to_be_disabled()
    expect(prompt).to_be_in_viewport()
    assert prompt.bounding_box()["y"] >= page.locator("header").first.evaluate("el => el.getBoundingClientRect().bottom")
    expect(tid(page, "item-name")).to_have_value("Unfinished edit")
    tid(page, "item-form").get_by_role("button", name="Cancel", exact=True).tap()
    expect(refresh).to_be_enabled()
    no_horizontal_scroll(page)
    assert stored(page, "gyms") == before
    page.unroute(endpoint)
    with page.expect_navigation():
        refresh.tap()
    expect(tid(page, "suggested-category")).to_have_count(3)
    expect(prompt).to_have_count(0)
    assert stored(page, "gyms") == before

    tid(page, "inventory-category").select_option("treadmill")
    tid(page, "item-edit").tap()
    expect(tid(page, "item-count")).to_have_value("8")
    tid(page, "item-accept-category").tap()
    tid(page, "item-save").tap()
    expect(tid(page, "item-form")).to_have_count(0)
    page.reload()
    expect(tid(page, "inventory-item")).to_have_count(3)
    expect(tid(page, "suggested-category")).to_have_count(2)
    gym = stored(page, "gyms")[settings["activeGymId"]]
    assert gym["notes"] == note
    assert len(gym["inventory"]) == 1 and gym["inventory"][0]["categoryId"] == "treadmill"
    assert gym["inventory"][0]["visibleCount"] == 8
    tid(page, "inventory-category").select_option("crossover")
    tid(page, "item-edit").tap()
    tid(page, "item-category").select_option("")
    tid(page, "item-save").tap()
    expect(tid(page, "item-form")).to_have_count(0)
    page.reload()
    expect(tid(page, "suggested-category")).to_have_count(1)
    assert stored(page, "programs") == programs
    assert stored(page, "settings") == settings
    assert not backend.writes
    probe.assert_clean()


def test_gym_upgrade_offline_and_draft_guards(phone, base_url):
    page, probe = phone
    missing_tables(page)
    endpoint = base_url + "/api/fitness/version"
    page.route(endpoint, lambda route: route.fulfill(json={"version": "invalid"}))
    page.goto(base_url + "/fitness/program")
    tid(page, "slot-edit").first.tap()
    tid(page, "slot-remove").first.tap()
    prompt = tid(page, "gym-upgrade")
    expect(prompt).to_have_count(0)
    page.unroute(endpoint)
    page.route(endpoint, lambda route: route.fulfill(json={"version": "abcdef1234567890"}))
    page.evaluate("window.dispatchEvent(new Event('pageshow'))")
    expect(tid(prompt, "gym-refresh")).to_be_disabled()
    expect(tid(page, "program-save")).to_be_visible()
    tid(page, "program-discard").tap()
    expect(tid(prompt, "gym-refresh")).to_be_enabled()
    # Let the restored exercise thumbnail finish before disconnecting the browser.
    tid(page, "slot-edit").first.locator("img").evaluate("image => image.decode()")
    page.wait_for_load_state("networkidle")
    page.context.set_offline(True)
    expect(tid(prompt, "gym-refresh")).to_be_disabled()
    page.unroute(endpoint)
    page.context.set_offline(False)
    expect(prompt).to_have_count(0)
    probe.assert_clean()


def test_stale_inventory_edits_and_deletes_keep_drafts(small_phone, base_url):
    page, probe = small_phone
    missing_tables(page)
    page.goto(base_url + "/fitness/gyms")
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    tid(page, "gym-create-name").fill("Studio")
    tid(page, "gym-create").tap()
    note = "Photo-based inventory. Confirmed: 3 treadmills."
    tid(page, "gym-notes").fill(note)
    tid(page, "gym-notes").blur()
    tid(page, "item-edit").tap()
    tid(page, "item-accept-category").tap()
    tid(page, "item-source").fill("My draft")
    tid(page, "item-count").fill("9")
    tid(page, "item-exercise").select_option("dip")
    settings, plans = stored(page, "settings"), stored(page, "programs")
    other = page.context.new_page()
    missing_tables(other)
    other.goto(base_url + "/fitness/gyms")
    expect(tid(other, "mode-note")).to_have_attribute("data-mode", "local")
    tid(other, "item-edit").tap()
    tid(other, "item-source").fill("Reinspection")
    tid(other, "item-count").fill("4")
    tid(other, "item-confidence").select_option("probable")
    tid(other, "item-exercise").select_option("pull-up")
    tid(other, "item-save").tap()
    expect(tid(page, "item-conflict")).to_contain_text("Reinspection")
    expect(tid(page, "item-save")).to_be_disabled()
    expect(tid(page, "item-remove")).to_be_disabled()
    expect(tid(page, "item-source")).to_have_value("My draft")
    expect(tid(page, "item-count")).to_have_value("9")
    expect(tid(page, "item-confidence")).to_have_value("confirmed")
    expect(tid(page, "item-unlink")).to_have_count(1)
    gym = next(iter(stored(page, "gyms").values()))
    assert gym["notes"] == note
    item, = gym["inventory"]
    assert [item[k] for k in ("source", "visibleCount", "confidence", "exerciseIds")] == ["Reinspection", 4, "probable", ["pull-up"]]
    no_horizontal_scroll(page)

    # Even a confirmation already on screen must observe the new version.
    tid(page, "item-discard").tap()
    tid(page, "item-edit").tap()
    tid(page, "item-remove").tap()
    tid(other, "item-edit").tap()
    tid(other, "item-count").fill("5")
    tid(other, "item-save").tap()
    expect(tid(page, "item-confirm-remove")).to_be_disabled()
    expect(tid(page, "item-count")).to_have_value("4")
    tid(page, "item-discard").tap()
    tid(page, "item-edit").tap()
    expect(tid(page, "item-count")).to_have_value("5")
    tid(page, "item-source").fill("Keep until discarded")
    tid(other, "item-edit").tap()
    tid(other, "item-remove").tap()
    tid(other, "item-confirm-remove").tap()
    expect(tid(page, "item-conflict")).to_be_visible()
    expect(tid(page, "item-save")).to_be_disabled()
    expect(tid(page, "item-source")).to_have_value("Keep until discarded")
    tid(page, "item-discard").tap()
    expect(tid(page, "inventory-item")).to_have_count(0)
    gym = next(iter(stored(page, "gyms").values()))
    assert gym["inventory"] == [] and gym["hiddenInventoryIds"] == [item["id"]] and gym["notes"] == note
    assert settings == stored(page, "settings") and plans == stored(page, "programs")
    other.close()
    probe.assert_clean()


def test_inventory_reload_during_pending_save_keeps_draft(small_phone, base_url):
    page, probe = small_phone
    missing_tables(page)
    page.goto(base_url + "/fitness/gyms")
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    tid(page, "gym-create-name").fill("Sample")
    tid(page, "gym-create").tap()
    tid(page, "inventory-add").tap()
    tid(page, "item-name").fill("New station")
    # Delay browser dispatch before acquiring the real Web Lock. A navigation attempt
    # during this gap must ask before leaving and keep the current form on dismissal.
    page.evaluate("""() => {
      const request = navigator.locks.request.bind(navigator.locks);
      navigator.locks.request = (...args) => args[0] !== 'fitness-inventory' ? request(...args)
        : new Promise(resolve => { window.resumeSave = () => resolve(request(...args)); });
    }""")
    tid(page, "item-save").tap()
    expect(tid(page, "item-form")).to_have_attribute("aria-busy", "true")
    dialogs = []

    def stay(dialog):
        dialogs.append(dialog.type)
        dialog.dismiss()

    page.once("dialog", stay)
    with page.expect_event("dialog"):
        page.evaluate("() => { setTimeout(() => location.reload(), 0); }")
    expect(tid(page, "item-name")).to_have_value("New station")
    assert dialogs == ["beforeunload"]
    page.evaluate("window.resumeSave()")
    expect(tid(page, "item-form")).to_have_count(0)
    page.reload()
    expect(tid(page, "inventory-item")).to_have_count(1)
    expect(tid(page, "inventory-item")).to_contain_text("New station")
    probe.assert_clean()


def _editing_tabs(page, base_url):
    missing_tables(page)
    page.goto(base_url + "/fitness/gyms")
    expect(tid(page, "mode-note")).to_have_attribute("data-mode", "local")
    tid(page, "gym-create-name").fill("Sample")
    tid(page, "gym-create").click()
    tid(page, "gym-notes").fill("Photo-based inventory. Confirmed: 3 treadmills.")
    tid(page, "gym-notes").blur()
    expect(tid(page, "inventory-item")).to_have_count(1)
    other = page.context.new_page()
    missing_tables(other)
    other.goto(base_url + "/fitness/gyms")
    expect(tid(other, "inventory-item")).to_have_count(1)
    return other


def test_stale_whole_gym_confirmation_and_orphaned_inventory_draft(small_phone, base_url):
    page, probe = small_phone
    other = _editing_tabs(page, base_url)
    settings = stored(page, "settings")
    tid(page, "gym-delete").click()
    tid(other, "item-edit").click()
    tid(other, "item-source").fill("Later inspection")
    tid(other, "item-save").click()
    expect(tid(page, "inventory-item")).to_contain_text("Later inspection")
    expect(tid(page, "gym-delete-blocked")).to_be_visible()
    expect(tid(page, "gym-delete-confirm")).to_be_disabled()
    assert stored(page, "settings") == settings
    tid(page, "item-edit").click()
    tid(page, "item-source").fill("Local draft")
    tid(page, "item-count").fill("7")
    tid(other, "gym-delete").click()
    tid(other, "gym-delete-confirm").click()
    expect(tid(page, "gym-orphan")).to_be_visible()
    page.reload()
    orphan = tid(page, "gym-orphan")
    expect(orphan).to_be_visible()
    value = json.loads(orphan.locator("textarea").input_value())
    assert value["source"] == "Local draft" and value["visibleCount"] == 7
    assert not stored(page, "gyms")
    no_horizontal_scroll(page)
    other.close()
    probe.assert_clean()


def test_stale_notes_autosave_retains_both_versions_across_reload(small_phone, base_url):
    page, probe = small_phone
    other = _editing_tabs(page, base_url)
    tid(page, "gym-notes").fill("Earlier draft")
    tid(other, "gym-notes").fill("Newer saved note")
    tid(other, "gym-notes").blur()
    expect(tid(page, "notes-conflict")).to_contain_text("Newer saved note")
    page.wait_for_timeout(1000)  # pass the original 800 ms debounce
    tid(page, "gym-notes").blur()
    expect(tid(page, "gym-notes")).to_have_value("Earlier draft")
    assert next(iter(stored(page, "gyms").values()))["notes"] == "Newer saved note"
    page.reload()
    expect(tid(page, "notes-conflict")).to_contain_text("Newer saved note")
    expect(tid(page, "gym-notes")).to_have_value("Earlier draft")
    tid(page, "notes-discard").click()
    expect(tid(page, "gym-notes")).to_have_value("Newer saved note")
    other.close()
    probe.assert_clean()


def test_snapshot_quota_keeps_item_open_until_durable(phone, base_url):
    page, probe = phone
    other = _editing_tabs(page, base_url)
    other.close()
    original = stored(page, "gyms")
    tid(page, "item-edit").click()
    tid(page, "item-source").fill("Pending observation")
    page.evaluate("""() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k,v) {
        if (k.endsWith(':snapshot')) throw new DOMException('Full','QuotaExceededError');
        return original.call(this,k,v);
      };
    }""")
    tid(page, "item-save").click()
    expect(tid(page, "item-form").get_by_role("alert")).to_be_visible()
    assert stored(page, "gyms") == original
    page.reload()
    expect(tid(page, "item-source")).to_have_value("Pending observation")
    tid(page, "item-save").click()
    expect(tid(page, "item-form")).to_have_count(0)
    page.reload()
    expect(tid(page, "inventory-item")).to_contain_text("Pending observation")
    probe.assert_clean()


def test_stale_rename_survives_reload_without_overwriting_new_name(small_phone, base_url):
    page, probe = small_phone
    other = _editing_tabs(page, base_url)
    for tab, name in ((page, "Earlier draft"), (other, "Latest saved name")):
        tid(tab, "gym-rename").click()
        tid(tab, "gym-rename-input").fill(name)
    tid(other, "gym-rename-save").click()
    expect(tid(page, "gym-rename-save")).to_be_disabled()
    page.reload()
    expect(tid(page, "gym-rename-input")).to_have_value("Earlier draft")
    expect(tid(page, "gym-rename-save")).to_be_disabled()
    assert next(iter(stored(page, "gyms").values()))["name"] == "Latest saved name"
    other.close()
    probe.assert_clean()


def test_workout_history_heatmap_drilldown_and_delete(small_phone, base_url):
    page, probe = small_phone
    missing_tables(page)
    open_train(page, base_url, "A")
    session_id = start_session(page)
    log_until_working(page, 2)
    end_session(page, session_id)
    count = len(stored(page, "sets"))
    assert count > 2
    page.goto(base_url + "/fitness/progress#history")
    cell = page.locator("[data-testid='history-cell'][data-exercise-id='machine-chest-press']").first
    expect(cell).to_be_visible()
    expect(cell).to_have_attribute("title", re.compile("240 kg"))
    tid(page, "history-range").last.tap()
    expect(tid(page, "muscle-heatmap").first.locator("thead time")).to_have_count(28)
    month = tid(page, "muscle-heatmap").first.locator("tbody tr").first
    dates = month.locator("td")
    expect(dates).to_have_count(28)
    assert dates.last.bounding_box()["y"] > dates.first.bounding_box()["y"]
    assert dates.evaluate_all("cells => cells.every(c => c.getBoundingClientRect().left >= 0 && c.getBoundingClientRect().right <= innerWidth)")
    no_horizontal_scroll(page)
    page.set_viewport_size({"width": 1280, "height": 860})
    assert month.locator("th").bounding_box()["width"] >= 170
    assert dates.last.bounding_box()["y"] == dates.first.bounding_box()["y"]
    page.set_viewport_size({"width": 360, "height": 780})
    cell.tap()
    expect(tid(page, "history-machine")).to_have_value("machine-chest-press")
    expect(tid(page, "logged-set")).to_have_count(count)
    expect(tid(page, "logged-set").last).to_contain_text("20 kg")
    tid(page, "delete-session").tap()
    page.keyboard.press("Escape")
    expect(tid(page, "confirm-delete-session")).to_have_count(0)
    assert session_id in stored(page, "sessions")
    tid(page, "delete-session").tap()
    tid(page, "confirm-delete-session").tap()
    expect(tid(page, "workout-log")).to_have_count(0)
    assert session_id not in stored(page, "sessions")
    assert not stored(page, "sets")
    assert not stored(page, "adjustments")
    assert not stored(page, "exerciseState")
    page.reload()
    expect(tid(page, "history-machine")).to_be_visible()
    expect(tid(page, "muscle-heatmap")).to_have_count(0)
    open_train(page, base_url, "A")
    probe.assert_clean()


def test_live_machine_history_link_and_active_workout_protection(phone, base_url):
    page, probe = phone
    missing_tables(page)
    open_train(page, base_url, "A")
    start_session(page)
    log_until_working(page, 1)
    page.wait_for_timeout(850)
    tid(card(page, "A1"), "set-history").tap()
    expect(tid(page, "history-machine")).to_have_value("machine-chest-press")
    expect(tid(page, "workout-list")).to_be_in_viewport()
    expect(tid(page, "logged-set").last).to_contain_text("20 kg")
    expect(tid(page, "delete-session")).to_have_count(0)
    probe.assert_clean()


def test_workout_and_exercise_images_span_full_width_on_mobile(small_phone, base_url):
    page, probe = small_phone
    missing_tables(page)
    open_train(page, base_url, "A")
    start_session(page)
    vw = page.evaluate("innerWidth")
    for slot in ("A1", "A3"):
        c = card(page, slot)
        c.get_by_role("button", name="Technique").tap()
        expect(c.locator(".trk-tech video")).to_have_count(3)
        img = c.locator(".trk-tech video").first
        expect(img).to_be_visible()
        box = img.bounding_box()
        assert abs(box["x"]) <= 1 and abs(box["width"] - vw) <= 1, (slot, box, vw)
    no_horizontal_scroll(page)
    page.goto(base_url + "/fitness/exercises/machine-chest-press")
    for selector in (".fx-figures video", ".fx-section .fx-machine img"):
        img = page.locator(selector).first
        expect(img).to_be_visible()
        box = img.bounding_box()
        assert abs(box["x"]) <= 1 and abs(box["width"] - vw) <= 1, (selector, box, vw)
    no_horizontal_scroll(page)
    page.goto(base_url + "/fitness/program")
    expect(tid(page, "program-summary")).to_have_attribute("data-editable", "true")
    tid(page, "slot-edit").first.tap()
    slot_img = page.locator(".fpr-slot-body video").first
    expect(slot_img).to_be_visible()
    box = slot_img.bounding_box()
    left, right = box["x"], vw - (box["x"] + box["width"])
    assert left >= 20 and right >= 20 and abs(left - right) <= 3, ("program-slot-inset", box, vw)
    assert abs(box["width"] / box["height"] - 1) <= 0.05, ("program-slot-ratio", box)
    no_horizontal_scroll(page)
    probe.assert_clean()


def test_program_swap_sheet_near_fullscreen_with_moving_options_on_mobile(small_phone, base_url):
    page, probe = small_phone
    missing_tables(page)
    page.goto(base_url + "/fitness/program")
    expect(tid(page, "program-summary")).to_have_attribute("data-editable", "true")
    vw, vh = page.evaluate("[innerWidth, innerHeight]")
    first_slot = tid(page, "slot-row").first
    original_id = first_slot.get_attribute("data-exercise-id")
    tid(first_slot, "slot-edit").tap()
    tid(first_slot, "slot-swap-open").tap()

    sheet = page.locator("dialog.fpr-swap-sheet[open]")
    expect(sheet).to_be_visible()
    sheet_box = sheet.bounding_box()
    assert sheet_box["height"] >= vh * 0.9 and abs(sheet_box["width"] - vw) <= 2, (sheet_box, vw, vh)

    selected = tid(sheet, "slot-swap-selected")
    expect(selected).to_be_visible()
    options = tid(sheet, "slot-swap-option")
    assert options.count() >= 2
    assert options.count() == sheet.locator("[data-testid='slot-swap-option'] video").count()
    # what is replaced and what is picked both move at the top, whatever is picked
    expect(tid(sheet, "slot-swap-current")).to_have_attribute("data-exercise-id", original_id)
    expect(selected.locator("video")).to_have_count(2)
    assert f"/{original_id}/" in selected.locator("video").first.get_attribute("src")
    confirm = tid(sheet, "slot-swap-confirm").bounding_box()
    assert confirm["y"] + confirm["height"] <= vh
    second_id = options.nth(1).get_attribute("data-exercise-id")
    options.nth(1).tap()
    expect(selected).to_have_attribute("data-exercise-id", second_id)
    assert f"/{second_id}/" in selected.locator("video").nth(1).get_attribute("src")
    expect(options.nth(1)).to_have_attribute("aria-pressed", "true")

    tid(sheet, "slot-swap-back").tap()
    expect(sheet).to_have_count(0)
    expect(first_slot).to_have_attribute("data-exercise-id", original_id)

    tid(first_slot, "slot-swap-open").tap()
    expect(sheet).to_be_visible()
    tid(sheet, "slot-swap-close").tap()
    expect(sheet).to_have_count(0)
    expect(first_slot).to_have_attribute("data-exercise-id", original_id)

    tid(first_slot, "slot-swap-open").tap()
    expect(sheet).to_be_visible()
    options.nth(1).tap()
    tid(sheet, "slot-swap-confirm").tap()
    expect(sheet).to_have_count(0)
    expect(first_slot).to_have_attribute("data-exercise-id", second_id)

    no_horizontal_scroll(page)
    probe.assert_clean()


def test_lumbar_swaps_are_explicit_and_survive_session_reload(phone, fake_backend, base_url):
    page, probe = phone
    fake_backend.state = "missing"
    block_realtime(page)
    open_train(page, base_url, "A")
    page.locator("[data-testid='day-pick'][data-value='B']").tap()
    session_id = start_session(page)
    before = {table: stored(page, table) for table in ("programs", "gyms", "sets", "exerciseState")}
    target = card(page, "B6")
    tid(target, "swap-open").tap()
    dual = page.locator("[data-testid='swap-option'][data-exercise-id='dual-back-extension']")
    expect(dual).to_be_visible()
    expect(tid(target, "setup-notice")).to_contain_text("Unverified setup")
    expect(dual).to_contain_text("restraint")
    expect(dual).to_contain_text("unverified")
    expect(page.locator("[data-testid='swap-option'][data-exercise-id='bird-dog']")).to_contain_text("hands and knees")
    expect(page.locator("[data-testid='swap-option'][data-exercise-id='prone-chest-lift']")).to_contain_text("Partial")
    expect(tid(page, "swap-today")).not_to_be_checked()
    tid(page, "swap-today").check()
    expect(tid(page, "swap-skip")).to_be_enabled()
    assert dual.bounding_box()["height"] >= 44
    no_horizontal_scroll(page)
    page.wait_for_timeout(800)  # Swap can open the option inside the 700 ms double-tap shield.
    dual.tap()
    expect(target).to_have_attribute("data-exercise-id", "dual-back-extension")
    page.reload()
    expect(tid(page, "session")).to_have_attribute("data-session-id", session_id)
    expect(target).to_have_attribute("data-exercise-id", "dual-back-extension")
    assert {table: stored(page, table) for table in before} == before
    no_horizontal_scroll(page)
    probe.assert_clean()


def test_ru_practical_swap_preview_keeps_saved_program(small_phone, base_url):
    page, probe = small_phone
    missing_tables(page)
    page.emulate_media(color_scheme="dark")
    page.goto(base_url + "/ru/fitness/program")
    expect(tid(page, "program-summary")).to_have_attribute("data-editable", "true")
    before = {table: stored(page, table) for table in ("programs", "gyms", "sets")}
    slot = page.locator("[data-testid='slot-row'][data-slot-id='B6']")
    tid(slot, "slot-edit").tap()
    tid(slot, "slot-swap-open").tap()
    sheet = page.locator("dialog.fpr-swap-sheet[open]")
    expect(sheet).to_contain_text("Тренажёр только для пресса не подходит")
    option = sheet.locator("[data-testid='slot-swap-option'][data-exercise-id='dual-back-extension']")
    expect(option).to_contain_text("фиксатор")
    expect(option).to_contain_text("не проверено")
    option.tap()
    expect(tid(sheet, "slot-swap-selected")).to_have_attribute("data-exercise-id", "dual-back-extension")
    expect(slot).to_have_attribute("data-exercise-id", "lower-back-machine")
    assert sheet.evaluate("d => d.scrollWidth <= d.clientWidth + 1")
    tid(sheet, "slot-swap-confirm").tap()
    expect(slot).to_have_attribute("data-exercise-id", "dual-back-extension")
    expect(slot.locator(".fpr-why")).to_contain_text("подберите вес заново")
    expect(tid(page, "program-save").first).to_be_enabled()
    assert {table: stored(page, table) for table in before} == before
    no_horizontal_scroll(page)
    probe.assert_clean()


def test_a_swap_stays_for_the_next_sessions_and_only_today_does_not(phone, base_url):
    page, probe = phone
    missing_tables(page)

    def start_a():
        page.goto(base_url + "/fitness/train")
        page.locator("[data-testid='day-pick'][data-value='A']").tap()
        return start_session(page)

    def swap(today):
        session_id = start_a()
        page.wait_for_timeout(800)
        target = card(page, "A3")
        used = target.get_attribute("data-exercise-id")
        tid(target, "swap-open").tap()
        options = tid(page, "swap-option")
        expect(options.first).to_be_visible()
        expect(tid(page, "swap-current")).to_have_attribute("data-exercise-id", used)
        expect(tid(page, "swap-current").locator("video")).to_have_count(1)
        # every option moves: its own video, playing while it is on screen
        assert options.count() == page.locator("[data-testid='swap-option'] video").count()
        if page.evaluate("document.createElement('video').canPlayType('video/mp4; codecs=\"avc1.640020\"')"):  # not in bare Chromium
            page.wait_for_function("() => { const v = document.querySelector(\"[data-testid='swap-option'] video\"); return !v.paused && v.currentTime > 0; }")
        if today:
            tid(page, "swap-today").check()
        page.wait_for_timeout(800)
        choice = next(i for i in (o.get_attribute("data-exercise-id") for o in options.all()) if i not in (used, "pec-deck"))
        page.locator(f"[data-testid='swap-option'][data-exercise-id='{choice}']").tap()
        expect(target).to_have_attribute("data-exercise-id", choice)
        page.wait_for_timeout(800)
        log_current(page)
        end_session(page, session_id)
        tid(page, "summary-done").tap()
        expect(tid(page, "session-summary")).to_have_count(0)
        return used, choice

    planned, kept = swap(today=False)
    assert planned == "pec-deck"
    used, tried = swap(today=True)
    assert used == kept, "the next session starts with the chosen exercise"
    assert tried != kept
    start_a()
    expect(card(page, "A3")).to_have_attribute("data-exercise-id", kept)
    # the plan itself is not rewritten, and choosing the planned exercise brings it back for good
    expect(card(page, "A3")).to_have_attribute("data-slot-exercise-id", "pec-deck")
    page.wait_for_timeout(800)
    tid(card(page, "A3"), "swap-open").tap()
    page.wait_for_timeout(800)
    page.locator("[data-testid='swap-option'][data-exercise-id='pec-deck']").tap()
    expect(card(page, "A3")).to_have_attribute("data-exercise-id", "pec-deck")
    assert all(not gym["preferred"] for gym in stored(page, "gyms").values())
    probe.assert_clean()


def test_exercises_outside_the_plan_can_be_added_now_and_after_the_workout(phone, base_url):
    page, probe = phone
    shots = Shots(os.environ.get("FITNESS_ADD_SHOTS"))
    missing_tables(page)
    page.goto(base_url + "/fitness/train")
    page.locator("[data-testid='day-pick'][data-value='A']").tap()
    session_id = start_session(page)
    page.wait_for_timeout(800)
    planned = tid(page, "exercise-card").count()

    def add(query, exercise_id):
        tid(page, "add-exercise").tap()
        tid(page, "picker-search").fill(query)
        option = page.locator(f"[data-testid='picker-option'][data-exercise-id='{exercise_id}']")
        expect(option).to_be_visible()
        no_horizontal_scroll(page)
        shots(page, f"add-{exercise_id}")
        option.tap()
        expect(tid(page, "exercise-card")).to_have_count(planned + 1)
        page.wait_for_timeout(900)
        return card(page, "+1")

    # a wrong pick goes away again
    wrong = add("diamond", "diamond-push-up")
    wrong.get_by_role("button", name=re.compile("Remove|Убрать")).first.tap()
    expect(tid(page, "exercise-card")).to_have_count(planned)
    page.wait_for_timeout(900)
    curl = add("cable curl", "cable-curl")
    expect(curl).to_be_in_viewport()
    shots(page, "added")
    tid(curl, "set-done").first.tap()
    page.wait_for_timeout(900)
    page.reload()
    expect(card(page, "+1").locator("[data-testid='set-row'][data-state='done']")).to_have_count(1)
    end_session(page, session_id)
    tid(page, "summary-done").tap()

    # the past workout takes what was forgotten, with no invented time, and gives it back
    page.goto(base_url + "/fitness/progress")
    log = tid(page, "workout-log").first
    log.locator("summary").tap()
    tid(log, "late-open").tap()
    tid(page, "picker-search").fill("decline sit")
    page.locator("[data-testid='picker-option'][data-exercise-id='decline-sit-up']").tap()
    tid(page, "late-reps").fill("15")
    tid(page, "late-add-set").tap()
    tid(page, "late-reps").nth(1).fill("12")
    no_horizontal_scroll(page)
    shots(page, "late")
    tid(page, "late-save").tap()
    late = [s for s in stored(page, "sets").values() if s["slotId"] == "late"]
    assert sorted(s["reps"] for s in late) == [12, 15] and all(s["sessionId"] == session_id for s in late)
    expect(tid(log, "logged-set")).to_have_count(3)
    shots(page, "log")
    log.locator(".fitp-unlog").first.tap()
    expect(tid(log, "logged-set")).to_have_count(2)
