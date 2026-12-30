"""First-viewport and persistence checks against a fresh, browser-only fitness store."""
import pytest
from playwright.sync_api import expect

from conftest import no_horizontal_scroll
from test_gym_session import SCROLL_SETTLED, log_all, log_current, stored, tid


def on_screen(control, above=None):
    box = control.bounding_box()
    size = control.page.viewport_size
    bottom = above.bounding_box()["y"] if above else size["height"]
    assert 0 <= box["x"] and box["x"] + box["width"] <= size["width"] + 1, box
    assert 0 <= box["y"] and box["y"] + box["height"] <= bottom + 1, box


@pytest.mark.parametrize("prefix,scheme", [("", "light"), ("/ru", "dark")])
def test_overview_to_first_set_and_back(phone, fake_backend, base_url, prefix, scheme):
    page, probe = phone
    page.emulate_media(color_scheme=scheme, reduced_motion="reduce")
    overview = base_url + prefix + "/fitness"
    page.goto(overview)
    start = tid(page, "start-session")
    expect(start).to_be_enabled()
    nav = page.locator(".fit-nav")
    on_screen(start, nav)
    on_screen(tid(page, "adjust-session"), nav)
    on_screen(tid(page, "target-minutes"), nav)
    assert not stored(page, "sessions")
    start.focus()
    page.keyboard.press("Enter")
    expect(page).to_have_url(overview + "/train")
    session = tid(page, "session")
    expect(session.locator("h2").first).to_be_focused()
    page.keyboard.press("Tab")
    rules = session.locator(".trk-safety summary")
    expect(rules).to_be_focused()
    page.keyboard.press("Enter")
    expect(session.locator(".trk-pain .is-red").first).to_be_visible()
    page.keyboard.press("Enter")
    done = tid(page, "set-done")
    expect(done).to_be_enabled()
    page.evaluate(SCROLL_SETTLED)
    on_screen(session.locator(".trk-card-title h3").first)
    on_screen(done, session.locator(".trk-bar"))
    assert done.bounding_box()["height"] >= 56
    expect(page.locator(".trk-bar-stats")).to_contain_text("0/22")
    no_horizontal_scroll(page)
    session_id = session.get_attribute("data-session-id")
    assert list(stored(page, "sessions")) == [session_id]
    assert not stored(page, "sets")
    log_current(page)
    page.goto(overview)
    expect(start).to_have_text("Продолжить" if prefix else "Resume")
    expect(page.locator(".fh-next.is-live")).to_contain_text("0/22")
    start.tap()
    expect(session).to_have_attribute("data-session-id", session_id)
    assert list(stored(page, "sessions")) == [session_id]
    assert len(stored(page, "sets")) == 1
    page.goto(overview + "/progress")
    log = tid(page, "workout-list")
    expect(log).to_be_visible()
    on_screen(log.locator("summary").first, nav)
    expect(page.locator(".fitp-jump a").first).to_have_attribute("href", "#history")
    assert log.bounding_box()["y"] < page.locator("#weight").bounding_box()["y"]
    expect(tid(page, "delete-session")).to_have_count(0)
    no_horizontal_scroll(page)
    probe.assert_clean()


@pytest.mark.parametrize("width,height", [(320, 640), (360, 780), (390, 844), (430, 932)])
def test_bottom_navigation_and_session_controls(phone, fake_backend, base_url, width, height):
    page, probe = phone
    page.set_viewport_size({"width": width, "height": height})
    page.goto(base_url + "/ru/fitness/train")
    start = tid(page, "start-session")
    expect(start).to_be_enabled()
    nav = page.locator(".fit-nav")
    expect(nav.locator("a")).to_have_count(10)
    assert nav.evaluate("el => getComputedStyle(el).position") == "fixed"
    assert abs(nav.bounding_box()["y"] + nav.bounding_box()["height"] - height) <= 1
    for i, name in enumerate(["train", "program", "progress"]):
        link = nav.locator(":scope > a").nth(i)
        expect(link).to_have_attribute("href", "/ru/fitness/" + name)
        on_screen(link)
        assert min(link.bounding_box()[key] for key in ("width", "height")) >= 44
    more = nav.locator("summary")
    more.focus()
    page.keyboard.press("Enter")
    on_screen(nav.locator(".fit-nav-menu"), nav)
    page.keyboard.press("Escape")
    expect(more).to_be_focused()
    on_screen(start, nav)
    no_horizontal_scroll(page)
    start.tap()
    done = tid(page, "set-done")
    expect(done).to_be_enabled()
    page.evaluate(SCROLL_SETTLED)
    bar = page.locator(".trk-bar.is-session")
    on_screen(done, bar)
    assert nav.bounding_box()["y"] + nav.bounding_box()["height"] <= 1
    if height < 740:
        on_screen(page.locator(".trk-row-exercise"))
    else:
        on_screen(page.locator(".trk-card-title h3").first)
    log_current(page)
    timer = tid(page, "rest-timer")
    expect(timer).to_be_visible()
    assert timer.evaluate("""el => {
        const [minus, , plus, close] = [...el.children].map(c => c.getBoundingClientRect());
        const labels = el.querySelectorAll('.trk-rest-clock, .trk-bar-stats');
        return [minus, plus, close].every(r => r.width >= 44 && r.height >= 44) &&
            [...labels].every(l => l.getBoundingClientRect().left >= minus.right &&
                                   l.getBoundingClientRect().right <= plus.left);
    }""")
    on_screen(tid(page, "end-session"))
    # The first full work row adds effort controls above a live rest timer.
    log_current(page)
    expect(done).to_be_enabled()
    page.evaluate(SCROLL_SETTLED)
    on_screen(done, bar)
    on_screen(tid(page, "skip-exercise"), bar)
    no_horizontal_scroll(page)
    probe.assert_clean()


@pytest.mark.parametrize("prefix,adjust", [("", True), ("/ru", False)])
def test_visit_duration_preview_start_resume(phone, fake_backend, base_url, prefix, adjust):
    page, probe = phone
    page.emulate_media(color_scheme="dark" if prefix else "light", reduced_motion="reduce")
    overview = base_url + prefix + "/fitness"
    page.goto(overview)
    target = tid(page, "target-minutes")
    expect(target).to_be_visible()
    expect(target).to_have_value("60")
    expect(target).to_have_attribute("type", "range")
    expect(target).to_have_attribute("min", "30")
    expect(target).to_have_attribute("max", "120")
    expect(target).to_have_attribute("step", "30")
    stops = page.locator(".trk-duration-stops button")
    expect(stops.locator("span")).to_have_text(["30", "60", "90", "120"])
    unit = "мин" if prefix else "min"
    expect(stops.locator("small")).to_have_text([f"~{n} {unit}" for n in (31, 61, 92, 119)])
    assert all(min(b.bounding_box()[k] for k in ("width", "height")) >= 44 for b in stops.all())
    expect(target).to_have_accessible_name("Время силовой" if prefix else "Strength time")
    assert target.bounding_box()["height"] >= 44
    original = stored(page, "programs")
    changes = tid(page, "visit-changes")
    expect(changes).to_contain_text("22")
    expect(changes).to_contain_text("~61")
    target.press("ArrowRight")
    expect(target).to_have_value("90")
    expect(changes).to_contain_text("35")
    expect(changes).to_contain_text("~92")
    expect(changes).not_to_contain_text("по желанию" if prefix else "optional")
    expect(tid(page, "visit-free")).to_have_count(0)
    expect(tid(page, "include-walk")).to_have_count(0)
    expect(tid(page, "visit-split")).to_have_count(0)
    expect(changes.locator('[data-delta="3"]')).to_contain_text("+3")
    expect(changes.locator('[data-delta="0"]')).to_have_count(0)  # half an hour more adds sets to every exercise
    target.press("End")
    expect(target).to_have_value("120")
    expect(changes).to_contain_text("46")
    expect(changes).to_contain_text("~119")
    expect(tid(page, "visit-free")).to_have_count(0)
    expect(changes.locator('[data-delta="5"]').first).to_contain_text("+5")
    target.press("Home")
    expect(target).to_have_value("30")
    expect(page.locator(".trk-plan-list li")).to_have_count(2)
    expect(changes.locator('[data-delta="-3"]')).to_be_visible()
    stops.nth(1).tap()
    expect(page.locator(".trk-plan-list li")).to_have_count(6)
    stops.first.tap()
    if adjust:
        tid(page, "adjust-session").tap()
        page.locator('[data-testid="day-pick"][data-value="C"]').tap()
        expect(target).to_have_value("30")
        expect(changes).to_contain_text("14 sets")
        page.locator('[data-testid="day-pick"][data-value="A"]').tap()
        expect(page.locator(".trk-plan-list li")).to_have_count(2)
    assert not stored(page, "sessions")
    assert stored(page, "programs") == original
    no_horizontal_scroll(page)
    tid(page, "start-session").tap()
    expect(tid(page, "visit-target")).to_contain_text("30")
    sid = tid(page, "session").get_attribute("data-session-id")
    saved = stored(page, "sessions")[sid]["plan"]
    assert len(saved["program"]["days"][0]["slots"]) == 6
    assert saved["prescription"]["targetMinutes"] == 30
    assert len(saved["prescription"]["exercises"]) == 2
    page.reload()
    expect(tid(page, "visit-target")).to_contain_text("30")
    expect(tid(page, "exercise-card")).to_have_count(2)
    expect(tid(page, "set-done")).to_be_enabled()
    no_horizontal_scroll(page)
    probe.assert_clean()


@pytest.mark.parametrize("prefix,width", [("", 390), ("/ru", 320)])
def test_rest_preview_and_frozen_countdown(phone, fake_backend, base_url, prefix, width):
    page, probe = phone
    page.set_viewport_size({"width": width, "height": 844 if width == 390 else 640})
    page.emulate_media(color_scheme="dark" if prefix else "light", reduced_motion="reduce")
    page.goto(base_url + prefix + "/fitness/train")
    controls = page.locator(".trk-duration-stops button")
    settings = tid(page, "rest-settings")
    settings.locator("summary").tap()
    page.evaluate(SCROLL_SETTLED)
    on_screen(tid(page, "save-rest"), page.locator(".trk-bar"))
    assert tid(page, "rest-limit").bounding_box()["height"] >= 44
    before = {k: stored(page, k) for k in ("settings", "programs", "gyms", "sets", "sessions")}
    tid(page, "rest-limit").select_option("60")
    expect(controls.nth(1)).to_contain_text("~61")
    no_horizontal_scroll(page)
    tid(page, "save-rest").tap()
    expect(settings.locator("summary")).to_be_focused()
    unit = "мин" if prefix else "min"
    expect(controls.locator("small")).to_have_text([f"~{n} {unit}" for n in (33, 61, 91, 106)])
    for index, estimate in enumerate([33, 61, 91, 106]):
        controls.nth(index).tap()
        expect(tid(page, "visit-changes")).to_contain_text(f"~{estimate} {unit}")
        assert str(estimate) in tid(page, "target-minutes").get_attribute("aria-valuetext")
        no_horizontal_scroll(page)
    assert {k: stored(page, k) for k in before} == before
    controls.nth(1).tap()
    tid(page, "start-session").tap()
    expect(tid(page, "set-done")).to_be_enabled()
    sid = tid(page, "session").get_attribute("data-session-id")
    frozen = stored(page, "sessions")[sid]["plan"]
    assert frozen["prescription"]["restLimitSec"] == 60
    assert frozen["prescription"]["estimatedMinutes"] == 61
    assert frozen["program"]["days"][0]["slots"][0]["restSec"] == 150
    for _ in range(3):
        log_current(page)
    timer = tid(page, "rest-timer")
    expect(timer).to_be_visible()
    ends = timer.get_attribute("data-ends-at")
    last = max(s["doneAt"] for s in stored(page, "sets").values())
    assert page.evaluate("([a,b]) => Date.parse(a) - Date.parse(b)", [ends, last]) == 60000
    page.reload()
    expect(timer).to_have_attribute("data-ends-at", ends)
    no_horizontal_scroll(page)
    probe.assert_clean()


def test_visit_extra_rows_stay_with_their_exercise(phone, fake_backend, base_url):
    page, probe = phone
    page.goto(base_url + "/fitness/train")
    page.locator(".trk-duration-stops button").nth(2).tap()
    changes = tid(page, "visit-changes")
    expect(changes.locator('[data-delta="2"]')).to_contain_text("Chest press", ignore_case=True)
    tid(page, "start-session").tap()
    expect(tid(page, "set-done")).to_be_enabled()
    first = tid(page, "exercise-card").first
    added = first.locator('[data-kind="backoff"]')
    expect(added).to_have_count(3)
    assert page.locator('[data-kind="working"],[data-kind="backoff"]').count() == 35
    first.get_by_role("button", name="+ Set", exact=True).tap()
    expect(added).to_have_count(4)
    tid(first, "swap-open").tap()
    tid(page, "swap-option").first.tap()
    expect(first).not_to_have_attribute("data-exercise-id", "machine-chest-press")
    expect(added.last.locator(".trk-badge").first).to_have_text("8")  # numbered like every other set, not "+"
    expect(tid(page, "visit-target")).to_contain_text("90")
    probe.assert_clean()


@pytest.mark.parametrize("prefix", ["", "/ru"])
def test_extend_visit_repeatedly_without_ending(phone, fake_backend, base_url, prefix):
    page, probe = phone
    page.goto(base_url + prefix + "/fitness/train")
    tid(page, "start-session").tap()
    expect(tid(page, "set-done")).to_be_enabled()
    sid = tid(page, "session").get_attribute("data-session-id")
    log_current(page)
    saved = stored(page, "sessions")[sid]
    sets = stored(page, "sets")
    for more, minutes, count in [(15, 75, 29), (30, 105, 41), (15, 120, 46), (15, 135, 50)]:
        tid(page, "end-session").press("Enter")
        button = tid(page, f"extend-{more}")
        expect(button).to_contain_text(str(minutes))
        expect(tid(page, "end-confirm")).to_be_visible()
        assert button.bounding_box()["height"] >= 44
        expect(button).to_contain_text("работы" if prefix else "added work")
        no_horizontal_scroll(page)
        button.press("Enter")
        expect(tid(page, "visit-target")).to_contain_text(str(minutes))
        page.reload()
        expect(tid(page, "visit-target")).to_contain_text(str(minutes))
        expect(tid(page, "session")).to_have_attribute("data-status", "active")
        assert page.locator('[data-kind="working"],[data-kind="backoff"]').count() == count
        active = stored(page, "sessions")[sid]
        assert active["startedAt"] == saved["startedAt"]
        assert active["plan"]["program"] == saved["plan"]["program"]
        assert stored(page, "sets") == sets
        no_horizontal_scroll(page)
    tid(page, "end-session").press("Enter")
    expect(tid(page, "extension-limit").locator('[data-limit="cap"]')).to_be_visible()
    expect(tid(page, "extend-15")).to_have_count(0)
    expect(tid(page, "extend-30")).to_have_count(0)
    assert stored(page, "sessions")[sid] == active
    probe.assert_clean()


def test_extend_after_the_last_set_then_finish(phone, fake_backend, base_url):
    page, probe = phone
    page.goto(base_url + "/fitness/train")
    page.locator(".trk-duration-stops button").first.tap()
    tid(page, "start-session").tap()
    expect(tid(page, "set-done")).to_be_enabled()
    sid = tid(page, "session").get_attribute("data-session-id")
    log_all(page)
    prior = stored(page, "sets")
    expect(page.locator(".trk-bar-stats")).to_contain_text("8/8")
    tid(page, "extend-session").tap()
    expect(page.locator(".trk-end")).to_contain_text("8 of 8 working sets")
    expect(tid(page, "extend-30")).not_to_contain_text("Finisher")
    expect(tid(page, "extend-30")).not_to_contain_text("walk")
    tid(page, "extend-30").press("Enter")
    expect(tid(page, "visit-target")).to_contain_text("60")
    expect(tid(page, "set-done")).to_be_enabled()
    expect(tid(page, "exercise-card")).to_have_count(6)
    expect(page.locator(".trk-bar-stats")).to_contain_text("8/22")
    assert stored(page, "sets") == prior
    log_all(page)
    before = stored(page, "sets")
    assert len(before) > len(prior)
    tid(page, "extend-session").tap()
    expect(tid(page, "extend-30")).to_be_visible()
    tid(page, "extend-15").tap()
    expect(tid(page, "visit-target")).to_contain_text("75")
    expect(tid(page, "set-done")).to_be_enabled()
    assert stored(page, "sets") == before
    log_all(page)
    assert len(stored(page, "sets")) == len(before) + 7
    expect(page.locator(".trk-bar-stats")).to_contain_text("29/29")
    tid(page, "end-session").press("Enter")
    tid(page, "end-confirm").press("Enter")
    expect(tid(page, "session")).to_have_count(0)
    assert stored(page, "sessions")[sid]["status"] == "finished"
    probe.assert_clean()


def test_decide_on_more_sets_at_end_of_exercise(phone, fake_backend, base_url):
    page, probe = phone
    page.goto(base_url + "/fitness/train")
    page.locator(".trk-duration-stops button").first.tap()
    tid(page, "start-session").tap()
    expect(tid(page, "set-done")).to_be_enabled()
    for _ in range(10):
        log_current(page)
        if tid(page, "more-sets").count():
            break
    expect(tid(page, "more-sets")).to_contain_text("Chest press")
    no_horizontal_scroll(page)
    prior = stored(page, "sets")
    tid(page, "more-2").press("Enter")
    expect(tid(page, "more-sets")).to_have_count(0)
    first = tid(page, "exercise-card").first
    expect(first.locator('[data-kind="backoff"]')).to_have_count(3)
    expect(tid(first, "set-done")).to_be_enabled()
    page.reload()
    expect(first.locator('[data-kind="backoff"]')).to_have_count(3)
    assert stored(page, "sets") == prior
    tid(page, "end-session").press("Enter")
    expect(page.locator(".trk-end")).to_contain_text("5 of 10 working sets")
    expect(page.locator(".trk-end")).to_contain_text("5 not done. Only logged sets count.")
    probe.assert_clean()


@pytest.mark.parametrize("prefix", ["", "/ru"])
def test_walk_controls_persist_through_reload_and_history(phone, fake_backend, base_url, prefix):
    page, probe = phone
    page.emulate_media(color_scheme="dark" if prefix else "light", reduced_motion="reduce")
    page.goto(base_url + prefix + "/fitness/train")
    page.locator(".trk-duration-stops button").nth(2).tap()
    tid(page, "start-session").tap()
    expect(tid(page, "set-done")).to_be_enabled()
    sid = tid(page, "session").get_attribute("data-session-id")
    tid(page, "walk-jump").tap()
    expect(tid(page, "walk-card")).to_contain_text("Финишер" if prefix else "Finisher")
    expect(page.locator(".trk-finisher")).to_have_count(0)
    assert "walkMinutes" not in stored(page, "sessions")[sid]["plan"]["prescription"]
    tid(page, "walk-start").tap()
    expect(tid(page, "walk-stop")).to_be_visible()
    page.reload()
    tid(page, "end-session").press("Enter")
    expect(tid(page, "end-confirm")).to_contain_text("ходьбе" if prefix else "Return to walk")
    tid(page, "end-confirm").press("Enter")
    tid(page, "walk-stop").tap()
    expect(tid(page, "walk-min")).to_be_visible()
    tid(page, "walk-min").fill("18")
    tid(page, "walk-sec").fill("75")
    tid(page, "walk-save").tap()
    expect(tid(page, "walk-card").get_by_role("alert")).to_be_visible()
    tid(page, "walk-sec").fill("25")
    tid(page, "walk-incline").fill("6,5")
    tid(page, "incline-unit").select_option("°" if prefix else "%")
    tid(page, "walk-speed").fill("4.5")
    tid(page, "speed-unit").select_option("mph" if prefix else "km/h")
    tid(page, "walk-kcal").fill("161")
    no_horizontal_scroll(page)
    page.reload()
    expect(tid(page, "walk-kcal")).to_have_value("161")
    tid(page, "walk-save").tap()
    expect(tid(page, "walk-stats")).to_contain_text("18:25")
    log = stored(page, "sessions")[sid]["plan"]["inclineWalk"]
    assert log["durationSec"] == 1105 and log["machineKcal"] == 161
    assert log["incline"] == 6.5 and log["inclineUnit"] == ("°" if prefix else "%")
    assert log["speed"] == 4.5 and log["speedUnit"] == ("mph" if prefix else "km/h")
    assert not stored(page, "sets")
    tid(page, "end-session").press("Enter")
    tid(page, "end-confirm").press("Enter")
    expect(tid(page, "session-summary")).to_be_visible()
    expect(tid(page, "walk-stats")).to_contain_text("161")
    assert stored(page, "sessions")[sid]["status"] == "finished"
    page.goto(base_url + prefix + "/fitness/progress")
    tid(page, "workout-log").first.locator("summary").first.tap()
    expect(tid(page, "walk-stats")).to_contain_text("18:25")
    no_horizontal_scroll(page)
    probe.assert_clean()


@pytest.mark.parametrize("adjust", [True, False])
def test_adjustment_and_quick_start_use_saved_gym(phone, fake_backend, base_url, adjust):
    page, probe = phone
    page.goto(base_url + "/fitness/gyms")
    tid(page, "gym-create-name").fill("Studio")
    tid(page, "gym-create").tap()
    expect(tid(page, "gym-card")).to_have_attribute("data-active", "true")
    gyms = stored(page, "gyms")
    page.goto(base_url + "/fitness")
    expect(page.locator(".fh-gym")).to_contain_text("Studio")
    if adjust:
        tid(page, "adjust-session").tap()
        day = page.locator('[data-testid="day-pick"][data-value="B"]')
        expect(day).to_be_visible()
        on_screen(day)
        gym = page.locator(".trk-gym button").first
        on_screen(gym)
        expect(gym).to_have_attribute("aria-pressed", "true")
        day.tap()
        expect(tid(page, "next-session")).to_have_attribute("data-day-key", "B")
        assert not stored(page, "sessions")
    tid(page, "start-session").tap()
    session = tid(page, "session")
    expect(session).to_be_visible()
    record = stored(page, "sessions")[session.get_attribute("data-session-id")]
    assert record["dayKey"] == ("B" if adjust else "A")
    assert record["plan"]["gym"] == gyms[record["gymId"]]
    assert stored(page, "gyms") == gyms
    probe.assert_clean()


@pytest.mark.parametrize("prefix", ["", "/ru"])
def test_skip_without_zero_and_extend_from_active_controls(phone, fake_backend, base_url, prefix):
    page, probe = phone
    page.goto(base_url + prefix + "/fitness/train")
    expect(tid(page, "visit-range")).to_be_visible()
    tid(page, "start-session").tap()
    sid = tid(page, "session").get_attribute("data-session-id")
    skip = tid(page, "skip-exercise")
    expect(skip).to_be_enabled()
    page.evaluate(SCROLL_SETTLED)
    on_screen(skip, page.locator(".trk-bar"))
    assert min(skip.bounding_box()[key] for key in ("width", "height")) >= 44
    skip.tap()
    first = tid(page, "exercise-card").first
    expect(first.locator('[data-state="skipped"]').first).to_be_visible()
    assert not stored(page, "sets")
    page.reload()
    undo = first.locator('[aria-pressed="true"].trk-act')
    expect(undo).to_be_enabled()
    undo.tap()
    expect(tid(first, "set-done")).to_be_enabled()
    for _ in range(5):
        if log_current(page)["kind"] == "working":
            break
    prior = stored(page, "sets")
    extend = tid(page, "extend-session")
    expect(extend).to_be_visible()
    on_screen(extend)
    extend.press("Enter")
    expect(tid(page, "extend-15")).to_contain_text("75")
    tid(page, "extend-15").press("Enter")
    expect(tid(page, "visit-target")).to_contain_text("75")
    assert stored(page, "sets") == prior
    abs_card = page.locator('[data-slot-id="A6"]')
    tid(abs_card, "swap-open").press("Enter")
    on_screen(tid(page, "swap-skip"))
    expect(tid(page, "swap-option").first).to_have_attribute("data-exercise-id", "standing-cable-crunch")
    tid(page, "swap-skip").press("Enter")
    page.reload()
    expect(abs_card.locator('[data-state="skipped"]').first).to_be_visible()
    tid(page, "end-session").press("Enter")
    expect(tid(page, "end-skips")).to_be_visible()
    tid(page, "end-confirm").press("Enter")
    expect(tid(page, "session-summary")).to_be_visible()
    assert stored(page, "sets") == prior
    session = stored(page, "sessions")[sid]
    assert session["plan"]["prescription"]["skipped"] == {"A6": "machine-crunch"}
    page.goto(base_url + prefix + "/fitness/progress")
    tid(page, "workout-log").locator("summary").first.tap()
    expect(tid(page, "history-skip")).to_be_visible()
    no_horizontal_scroll(page)
    probe.assert_clean()


def test_more_sets_reappears_after_using_it_and_explains_a_miss(phone, fake_backend, base_url):
    page, probe = phone
    page.goto(base_url + "/fitness/train")
    tid(page, "start-session").tap()
    expect(tid(page, "set-done")).to_be_enabled()
    for _ in range(10):
        log_current(page)
        if tid(page, "more-sets").count():
            break
    tid(page, "more-1").press("Enter")
    expect(tid(page, "remove-set")).to_be_enabled()
    expect(tid(page, "skip-exercise")).to_have_count(0)
    tid(page, "remove-set").press("Enter")
    expect(tid(page, "remove-set")).to_have_count(0)
    expect(tid(page, "exercise-card").first.locator('[data-state="skipped"]')).to_have_count(0)
    tid(tid(page, "exercise-card").first, "swap-open").press("Enter")
    expect(tid(page, "swap-skip")).to_have_count(0)
    page.get_by_role("button", name="Cancel", exact=True).press("Enter")
    tid(page, "exercise-card").first.get_by_role("button", name="+ Set").press("Enter")
    assert log_current(page)["kind"] == "backoff"
    tid(page, "more-sets").get_by_role("button", name="Done").press("Enter")
    for _ in range(8):
        log_current(page)
        if tid(page, "more-sets").count():
            break
    expect(tid(page, "more-sets")).to_contain_text("Lat pulldown")
    # The swap dialog must not offer to skip an already completed exercise.
    tid(tid(page, "exercise-card").first, "swap-open").press("Enter")
    expect(tid(page, "swap-option").first).to_be_visible()
    expect(tid(page, "swap-skip")).to_have_count(0)
    page.get_by_role("button", name="Cancel", exact=True).press("Enter")
    tid(page, "more-1").press("Enter")
    expect(tid(page, "set-done")).to_be_enabled()
    tid(page, "reps-minus").tap()
    tid(page, "set-done").tap()
    # the reason is advice: adding sets stays the lifter's choice
    expect(tid(page, "more-limit")).to_contain_text("Below target reps")
    expect(tid(page, "more-1")).to_be_enabled()
    expect(tid(page, "extend-session")).to_be_visible()
    no_horizontal_scroll(page)
    probe.assert_clean()


@pytest.mark.parametrize("prefix,width", [("", 390), ("/ru", 360)])
def test_decide_on_more_sets_in_the_middle_of_an_exercise(phone, fake_backend, base_url, prefix, width):
    """On set 3 the lifter asks for a few more: the rows appear at once, survive a reload and stay extendable."""
    page, probe = phone
    page.set_viewport_size({"width": width, "height": 780})
    page.goto(base_url + prefix + "/fitness/train")
    tid(page, "start-session").tap()
    expect(tid(page, "set-done")).to_be_enabled()
    expect(tid(page, "extend-session")).to_be_visible()  # from the first minute, not only after a working set
    expect(tid(page, "more-now")).to_have_count(0)
    while log_current(page)["kind"] == "warmup" or len([s for s in stored(page, "sets").values() if s["kind"] == "working"]) < 2:
        pass
    more = tid(page, "more-now")
    expect(more).to_contain_text("3 из 5" if prefix else "Set 3 of 5")
    page.evaluate(SCROLL_SETTLED)
    for n in (1, 2):
        button = tid(page, f"more-now-{n}")
        on_screen(button, page.locator(".trk-bar"))
        assert min(button.bounding_box()[k] for k in ("width", "height")) >= 44
    no_horizontal_scroll(page)
    prior = stored(page, "sets")
    current = page.locator(".trk-row.is-current").get_attribute("data-row-key")
    tid(page, "more-now-2").tap()
    expect(more).to_contain_text("3 из 7" if prefix else "Set 3 of 7")
    expect(page.locator(".trk-bar-stats")).to_contain_text("2/24")
    assert page.locator(".trk-row.is-current").get_attribute("data-row-key") == current
    page.reload()
    expect(more).to_contain_text("3 из 7" if prefix else "Set 3 of 7")
    assert stored(page, "sets") == prior
    # a miss: the sets already asked for stay, and more can still be added, with the reason in view
    expect(tid(page, "set-done")).to_be_enabled()
    tid(page, "reps-minus").tap()
    tid(page, "set-done").tap()
    expect(more).to_contain_text("4 из 7" if prefix else "Set 4 of 7")
    expect(more.locator("button")).to_have_count(2)
    expect(more).to_contain_text("Меньше повторов" if prefix else "Below target reps")
    tid(page, "extend-session").press("Enter")
    expect(tid(page, "extend-15")).to_be_visible()
    no_horizontal_scroll(page)
    probe.assert_clean()
