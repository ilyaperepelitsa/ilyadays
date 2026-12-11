"""Build and verify a local Marcus-only candidate, including an offline comparison."""

import argparse
import hashlib
import importlib.util
import os
import re
import subprocess
import sys

from batch import FIRST, ROOT, RUN, ledger, read, save
from editorial import article, lines, problems

sys.path.insert(0, str(ROOT / "scripts"))
from aurelius_editorial_report import STYLE, e, redline

spec = importlib.util.spec_from_file_location("stoic_qa", ROOT / "scripts/aurelius-qa.py")
qa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qa)


def typeset(s):
    # Apply the same typography to displayed words and their literal anchors.
    s = re.sub(r"(?<=\w)'", "’", s)
    s = re.sub(r'"([^"]+)"', r"“\1”", s)
    s = re.sub(r"'([^']+)'", r"‘\1’", s)
    s = re.sub(r"(?<!\w)'(?=\S)", "‘", s).replace("'", "’")
    return re.sub(r"\s*[—]\s*| [–] ", ", ", s)


def apply(n, work):
    a = article(n)
    bad = problems(n, work)
    if bad:
        raise ValueError(f"Article {n}: {bad}")
    rows = {r["id"]: r for r in work["rows"]}
    opening = rows["statement"]
    a["voices"] = {}
    a["statement"].update(
        t=typeset(opening["t"]),
        parts=[dict(words=typeset(p["words"]), ids=p["ids"]) for p in opening["parts"]],
        form=typeset(opening["why"]),
    )
    a["statement"].pop("inferences", None)
    for c in a["claims"]:
        row = rows[c["id"]]
        anchors = {}
        for p in row["parts"]:
            for i in p["ids"]:
                anchors.setdefault(i, []).append(typeset(p["words"]))
        c.update(t=typeset(row["t"]), shared=typeset(row["why"]))
        c.pop("inferences", None)
        c.pop("changed", None)
        for s in c["support"]:
            s.pop("note", None)
            s.pop("gives", None)
            if s["id"] in anchors:
                s["gives"] = anchors[s["id"]]
            else:
                s["note"] = s["follows"]
    for s in a["single"]:
        row = rows[s["id"]]
        s.update(t=typeset(row["t"]), why=typeset(row["why"]))
        if n == 1 and s["id"] == "5.15d":
            # The pilot gloss also described a later example outside this excerpt.
            s["follows"] = (
                "Repeated impressions colour the soul, so Marcus urges the reader to choose the impressions they repeat."
            )
    a["limit"] = typeset(work["limit"])
    a["decisions"] = [a["decisions"][0], typeset(opening["why"])]
    return a


def comparison(folder, n, old, a, work, refs, all_ns):
    prev = lines(old)
    after = lines(a)
    all_evidence = {s["id"]: s for c in a["claims"] for s in c["support"]}
    all_evidence.update({s["id"]: s for s in a["single"]})
    rows = {r["id"]: r for r in work["rows"]}
    headings = {
        "why": "Why",
        "action": "In action",
        "practice": "Practice",
        "breaks": "When it breaks",
        "doubt": "If I doubt it",
    }

    def paragraph(key):
        row = rows[key]
        left, right = redline(prev.get(key, ""), after[key])
        evidence_ids = dict.fromkeys(i for part in row["parts"] for i in part["ids"])
        if key in all_evidence:
            evidence_ids = {key: None}
        quotes = []
        for i in evidence_ids:
            ref = i.rstrip("abcdefghijklmnopqrstuvwxyz")
            item = all_evidence[i]
            words = " · ".join(p["words"] for p in row["parts"] if i in p["ids"])
            quotes.append(
                f'<p><a href="#p-{e(ref)}">{e(ref)}</a> {e(words)}</p><blockquote>{e(item["quote"])}</blockquote>'
            )
        label = (
            "Opening"
            if key == "statement"
            else (
                f"Claim {key[1:]}"
                if key.startswith("c")
                else key.rstrip("abcdefghijklmnopqrstuvwxyz") + " · " + all_evidence[key]["label"]
            )
        )
        return f'<section><h4>{e(label)}</h4><div class="pair"><div class="reading"><small>Published</small><p>{left or "Added in the local pilot"}</p></div><div class="reading"><small>Regenerated</small><p>{right}</p></div></div><details><summary>Wording and evidence</summary><p>{e(row["why"])}</p>{"".join(quotes)}</details></section>'

    body = paragraph("statement")
    for group, ids in a["groups"].items():
        if ids:
            body += f"<h3>{e(headings[group])}</h3>" + "".join(paragraph(i) for i in ids)
    margin = "".join(
        f'<p><a href="#p-{e(m["ref"])}">{e(m["ref"])}</a></p><blockquote>{e(m["quote"])}</blockquote><p>{e(m["why"])}</p>'
        for m in work["margin"]
    )
    if margin:
        body += "<h3>Details retained from individual passages</h3>" + margin
    body += (
        "<h3>Where the synthesis ends</h3><p>"
        + e(work["limit"])
        + "</p><h3>Full passages</h3>"
        + "".join(
            f'<details id="p-{e(r)}"><summary>{e(r)}</summary><p>{e(t)}</p></details>'
            for r, t in refs.items()
        )
    )
    settled_folder = (
        "editor-settled"
        if work.get("editor_checked")
        else "read-aloud-settled"
        if work.get("language_checked")
        else "settled"
    )
    body += f'<p><a href="../inventory/a{n}.json">Source-only reading</a> · <a href="../draft/a{n}.json">First draft</a> · <a href="../review/a{n}.json">Independent verdicts</a> · <a href="../{settled_folder}/a{n}.json">Settled wording and anchors</a></p>'
    idx = all_ns.index(n)
    nav = '<a href="comparison.html">All articles</a>'
    for target, label in ((idx - 1, "Previous"), (idx + 1, "Next")):
        if 0 <= target < len(all_ns):
            nav += f'<a href="article-{all_ns[target]}.html">{label}</a>'
    page(folder / f"article-{n}.html", f"Article {n} · {a['title']}", f"<nav>{nav}</nav>", body)


def process_diagram():
    stages = [
        (10, 10, 190, "Translated passages", "Full text, numbered"),
        (218, 10, 200, "Published article", "All rows and quote IDs"),
        (10, 87, 190, "Source-only reading", "Article hidden"),
        (87, 164, 254, "Complete English draft", "Each line mapped to passages"),
        (87, 241, 254, "Independent review", "Test wording, losses and warrant"),
        (210, 326, 208, "Flagged wording", "Repair and independently recheck"),
        (40, 409, 348, "Settled English candidate", "Check every line, quote and article"),
        (40, 486, 348, "Built English Marcus edition", "Opening and all supporting points"),
    ]
    boxes = []
    for i, (x, y, w, title, sub) in enumerate(stages):
        dark = i == len(stages) - 1
        fill, ink = ("#234b39", "white") if dark else ("#ebf2e9", "#1f392d")
        boxes.append(
            f'<g><rect x="{x}" y="{y}" width="{w}" height="48" rx="4" fill="{fill}" stroke="#557362"/><text x="{x + w / 2}" y="{y + 20}" fill="{ink}" font-size="14" font-weight="bold">{title}</text><text x="{x + w / 2}" y="{y + 36}" fill="{ink}" font-size="11">{sub}</text></g>'
        )
    edges = [
        "M105 58 V85",
        "M105 135 V148 H159 V162",
        "M318 58 V148 H269 V162",
        "M214 212 V239",
        "M284 289 V324",
        "M147 289 V407",
        "M314 374 V407",
        "M214 457 V484",
    ]
    arrows = "".join(f'<path d="{edge}"/>' for edge in edges)
    return f"""<details><summary>How the English edition was generated</summary><svg role="img" aria-label="Translated passages feed an independent reading. The original wording and that reading feed a draft. A new reviewer checks it, flagged lines are repaired and rechecked, and a local build produces the edition." viewBox="0 0 428 545" style="width:100%;max-width:475px;height:auto"><defs><marker id="flow-tip" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6Z" fill="#476550"/></marker></defs><g fill="none" stroke="#476550" stroke-width="1.5" marker-end="url(#flow-tip)">{arrows}</g><g text-anchor="middle" font-family="system-ui,sans-serif">{"".join(boxes)}</g></svg><p>Each article gets a separate request. The independent reviewer checks every draft line against the translations. Only flagged lines go back for changes. The read-aloud pass targets specific ambiguities and its changes receive a fresh check.</p><a href="instructions.json">Model instructions by stage and article</a></details>"""


def page(path, title, lead, body):
    path.write_text(
        f'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{e(title)}</title><style>{STYLE}</style><header><h1>{e(title)}</h1>{lead}</header><main>{body}</main></html>'
    )


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--first", action="store_true")
    args = p.parse_args()
    ns = sorted(FIRST) if args.first else list(range(1, 39))
    folder = RUN / ("first-six" if args.first else "edition")
    folder.mkdir(exist_ok=True)
    corpus = read(RUN / "source.json")
    refs = read(RUN / "packets.json")
    out = []
    findings = []
    links = []
    manifest = {}
    for old in corpus["articles"]:
        n = old["number"]
        if n not in ns:
            out.append(old)
            continue
        latest = RUN / "editor-settled" / f"a{n}.json"
        if not latest.exists():
            latest = RUN / "read-aloud-settled" / f"a{n}.json"
        work = read(latest if latest.exists() else RUN / "settled" / f"a{n}.json")
        a = apply(n, work)
        out.append(a)
        comparison(folder, n, old, a, work, refs[str(n)], ns)
        links.append(f'<li><a href="article-{n}.html">Article {n}. {e(a["title"])}</a></li>')
        manifest[n] = dict(
            rows=len(work["rows"]),
            published=len(lines(old)),
            changed=sum(lines(old).get(k) != t for k, t in lines(a).items()),
            source_margins=len(work["margin"]),
            review_level=work["level"],
        )
    for a in out:
        if a["number"] in ns:
            findings += qa.check_article(a, [other for other in out if other["number"] != a["number"]])
    save(folder / "qa.json", findings)
    save(folder / "candidate.json", dict(corpus, articles=out))
    env = dict(
        os.environ,
        PYTHONHASHSEED="0",
        OMP_NUM_THREADS="1",
        OPENBLAS_NUM_THREADS="1",
        VECLIB_MAXIMUM_THREADS="1",
    )
    proc = subprocess.run(
        [
            str(ROOT / "apps/aurelius/.venv/bin/python"),
            str(ROOT / "scripts/aurelius-constitution.py"),
            "--lang",
            "en",
            "--authored",
            str(folder / "candidate.json"),
            "--out-dir",
            str(folder / "build"),
        ],
        env=env,
        capture_output=True,
        text=True,
    )
    (folder / "build.log").write_text(proc.stdout + proc.stderr)
    if proc.returncode:
        raise RuntimeError((proc.stderr or proc.stdout)[-1500:])
    built = {}
    for chapter in (folder / "build/stoic-constitution").glob("*.json"):
        built.update({a["number"]: a for a in read(chapter)["articles"] if "claims" in a})
    for n in ns:
        a = out[n - 1]
        b = built[n]
        assert a["statement"]["t"] == b["statement"]["t"]
        assert {k["id"]: k["t"] for k in a["claims"]} == {k["id"]: k["t"] for k in b["claims"]}
        assert {k["id"]: k["t"] for k in a["single"]} == {k["id"]: k["t"] for k in b["single"]}
    block = [finding for finding in findings if finding["level"] == "BLOCKING"]
    if block:
        raise RuntimeError(f"{len(block)} quality blockers: {block[:4]}; inspect qa.json.")
    batches = {name: b for name, b in ledger().items() if not args.first or name.startswith("first-")}
    cost = sum(b.get("cost", 0) for b in batches.values()) / 1e6
    paths = [RUN / "source.json", RUN / "pilot.json", RUN / "packets.json", folder / "candidate.json"]
    paths.extend(RUN / "settled" / f"a{n}.json" for n in ns)
    paths.extend(p for n in ns if (p := RUN / "read-aloud-settled" / f"a{n}.json").is_file())
    paths.extend(p for n in ns if (p := RUN / "editor-settled" / f"a{n}.json").is_file())
    paths.extend(sorted((folder / "build").rglob("*.json")))
    digests = {str(p.relative_to(RUN)): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}
    save(
        folder / "verification.json",
        dict(
            articles=manifest,
            qa_blockers=len(block),
            usd=cost,
            usd_cap=96,
            sha256=digests,
            batch_ids=[b["id"] for b in batches.values() if "id" in b],
        ),
    )
    instructions = {}
    for name, batch in ledger().items():
        request_path = RUN / "batches" / name / "requests.json"
        if not request_path.is_file():
            continue
        for job in read(request_path):
            n = int(job["custom_id"][1:])
            if n not in ns:
                continue
            variants = instructions.setdefault(batch["stage"], {})
            variants.setdefault(job["params"]["system"], []).append(dict(article=n, batch=name))
    save(
        folder / "instructions.json",
        {
            stage: [dict(instruction=prompt, requests=jobs) for prompt, jobs in variants.items()]
            for stage, variants in instructions.items()
        },
    )
    title = f"English Marcus constitution · {len(ns)} articles"
    page(
        folder / "comparison.html",
        title,
        "<p>Compare the published wording with the locally reviewed English edition. Each revision opens onto its source passages.</p>",
        f'<ol>{"".join(links)}</ol>{process_diagram()}<p><a href="verification.json">Build and review record</a> · <a href="instructions.json">Exact model instructions</a> · <a href="../ledger.json">Batch charges</a> · <a href="candidate.json">English candidate</a></p>',
    )
    if not args.first:
        # The pilot's stable bookmark now opens this corpus. Keep all receipt links relative to the run.
        (RUN / "comparison.html").write_text(
            '<!doctype html><html lang="en"><meta charset="utf-8"><title>English Marcus constitution</title><meta http-equiv="refresh" content="0;url=edition/comparison.html"><a href="edition/comparison.html">Open the 38-article comparison</a></html>'
        )
        records = RUN / "candidate.json"
        if not records.exists():
            records.symlink_to("edition/candidate.json")
        pointer = RUN.parent / f".latest-{os.getpid()}"
        pointer.symlink_to(RUN.name, target_is_directory=True)
        pointer.replace(RUN.parent / "latest")
    print(folder / "comparison.html")


if __name__ == "__main__":
    main()
