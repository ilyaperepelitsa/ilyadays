"""Metered, resumable Fable batch requests for the local English Marcus edition.

Run with the Anthropic Python SDK environment. No paid submission is retried.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import fcntl
import json
from pathlib import Path
import time

ROOT = Path(__file__).resolve().parents[2]
RUN = ROOT / ".aurelius/editorial-pilot/english-96"
MODEL = "claude-fable-5-2"
CAP = 96_000_000  # microdollars
FIRST = (1, 7, 9, 18, 29, 34)


def read(path):
    return json.loads(path.read_text())


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")
    temp.replace(path)


def initialize():
    if (RUN / "source.json").exists():
        return
    content = ROOT / "content/aurelius"
    corpus = read(content / "constitution.json")
    sections = {s["id"]: s for c in read(content / "topics.json")["chapters"] for s in c["sections"]}
    translations = {
        p["casaubon_revision"]: p["english"]
        for p in read(content / "translation/project-v1.json")["passages"]
    }
    packets = {
        str(a["number"]): {
            m["reference"]: translations[m["revision_id"]] for m in sections[a["section"]]["members"]
        }
        for a in corpus["articles"]
    }
    pilot = read(ROOT / ".aurelius/editorial-pilot/replay-b55bb09cef05c2b4/candidate.json")
    save(
        RUN / "pilot.json",
        {str(a["number"]): a for a in pilot["articles"] if a["number"] in (1, 7, 18)},
    )
    save(RUN / "packets.json", packets)
    save(RUN / "source.json", corpus)


INVENTORY = """Read only the supplied numbered passages in our project translation of Marcus Aurelius. You have not seen the proposed constitution. For every passage, identify the practical or philosophical point Marcus makes, any distinctive image or saying that carries it, and any qualification that could be lost in a fusion. Read these together: what genuinely follows from multiple passages, and where would an editor be imposing an implication? Use only this material. Return compact JSON {"passages":{"reference":"1–3 precise sentences", ...},"shared":"the strongest common thought and limits"}. Cover every reference exactly once. Do not draft an article."""


def request(stage, n):
    src = read(RUN / "packets.json")[str(n)]
    if stage == "inventory":
        system, payload, limit = INVENTORY, src, min(12500, 4800 + 350 * len(src))
    else:
        from editorial import make_request

        system, payload, limit = make_request(stage, n, src)
    return dict(
        model=MODEL,
        max_tokens=limit,
        output_config={"effort": "medium"},
        system=system,
        messages=[dict(role="user", content=json.dumps(payload, ensure_ascii=False))],
    )


def ledger():
    path = RUN / "ledger.json"
    return read(path) if path.exists() else {}


def total(records):
    return sum(b.get("cost", b["reserved"]) for b in records.values())


def submit(client, name, stage, numbers):
    records = ledger()
    if name in records:
        print(name, records[name], flush=True)
        return
    # A separate batch can review finished articles while a peer retries an incomplete draft.
    # Join those requests instead of billing the same stage and article twice.
    peers = {
        k: v
        for k, v in records.items()
        if v["stage"] == stage and set(v["numbers"]).intersection(numbers)
    }
    for peer, record in peers.items():
        while record["state"] != "ended":
            collect(client, peer)
            records = ledger()
            record = records[peer]
            if record["state"] != "ended":
                time.sleep(35)
    numbers = [n for n in numbers if not (RUN / stage / f"a{n}.json").is_file()]
    if not numbers:
        records[name] = dict(stage=stage, numbers=[], state="ended", reserved=0, cost=0, errors=[])
        save(RUN / "ledger.json", records)
        return
    folder = RUN / "batches" / name
    jobs = [dict(custom_id=f"a{n}", params=request(stage, n)) for n in numbers]
    if "-retry" in name:
        for job in jobs:
            params = job["params"]
            params["max_tokens"] = max(params["max_tokens"] * 2, 18000)

    def estimate(job):
        p = job["params"]
        tokens = client.messages.count_tokens(
            model=MODEL, system=p["system"], messages=p["messages"]
        ).input_tokens
        return (int(tokens * 1.1) + 512) * 4 + p["max_tokens"] * 20

    with ThreadPoolExecutor(max_workers=5) as pool:
        bounds = list(pool.map(estimate, jobs))
    reserved = sum(bounds)
    if total(records) + reserved > CAP:
        raise ValueError(
            f"Cap would be exceeded. Available ${(CAP - total(records)) / 1e6:.2f}, requested upper bound ${reserved / 1e6:.2f}."
        )
    save(folder / "requests.json", jobs)
    records[name] = dict(
        reserved=reserved,
        stage=stage,
        numbers=numbers,
        state="submitting",
        maximum_by_id={j["custom_id"]: v for j, v in zip(jobs, bounds, strict=True)},
        at=int(time.time()),
    )
    save(RUN / "ledger.json", records)
    # On ambiguous network failure reserve the full amount and reconcile server IDs before proceeding.
    batch = client.messages.batches.create(requests=jobs)
    records[name].update(id=batch.id, state=batch.processing_status)
    save(RUN / "ledger.json", records)
    print(name, batch.id, "reserved USD", round(reserved / 1e6, 2), flush=True)


def collect(client, name):
    records = ledger()
    item = records[name]
    if item["state"] == "ended":
        return
    batch = client.messages.batches.retrieve(item["id"])
    print(name, batch.processing_status, batch.request_counts.model_dump(), flush=True)
    if batch.processing_status != "ended":
        return
    results = list(client.messages.batches.results(item["id"]))
    if {r.custom_id for r in results} != set(item["maximum_by_id"]) or len(results) != len(
        item["numbers"]
    ):
        raise ValueError("Results incomplete.")
    cost, errors = 0, []
    for row in results:
        r = row.result
        out = RUN / "batches" / name / (row.custom_id + ".json")
        save(out, r.model_dump(mode="json"))
        if r.type != "succeeded":
            # An errored/expired request has no usage receipt. Keep its ceiling reserved conservatively.
            cost += item["maximum_by_id"][row.custom_id]
            errors.append(row.custom_id + ":" + r.type)
            continue
        m = r.message
        u = m.usage
        cost += u.input_tokens * 4 + u.output_tokens * 20
        if getattr(u, "cache_creation_input_tokens", 0) or getattr(u, "cache_read_input_tokens", 0):
            raise ValueError("Unexpected cache usage. Inspect pricing before releasing reservation.")
        try:
            if m.stop_reason != "end_turn":
                raise ValueError(m.stop_reason)
            raw = "".join(b.text for b in m.content if b.type == "text").strip()
            value = json.loads(raw.removeprefix("```json").removesuffix("```").strip())
            n = int(row.custom_id[1:])
            if item["stage"] == "inventory" and set(value["passages"]) != set(
                read(RUN / "packets.json")[str(n)]
            ):
                raise ValueError("Inventory missing passages")
            save(RUN / item["stage"] / (row.custom_id + ".json"), value)
        except (KeyError, TypeError, ValueError) as exc:
            errors.append(row.custom_id + ":" + str(exc))
    item.update(cost=cost, errors=errors, state="ended")
    save(RUN / "ledger.json", records)
    print("USD settled", round(cost / 1e6, 3), "errors", errors, flush=True)


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("command", choices=("submit", "collect", "status"))
    cli.add_argument("name", nargs="?")
    cli.add_argument("stage", nargs="?")
    cli.add_argument("numbers", nargs="*", type=int)
    args = cli.parse_args()
    RUN.mkdir(parents=True, exist_ok=True)
    with (RUN / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        initialize()
        if args.command == "status":
            for k, b in ledger().items():
                print(
                    k,
                    b["state"],
                    len(b["numbers"]),
                    round(b.get("cost", b["reserved"]) / 1e6, 3),
                    b.get("errors", []),
                )
            print("Paid + reserved USD", round(total(ledger()) / 1e6, 3))
            return
        import anthropic

        client = anthropic.Anthropic(max_retries=0, timeout=180)
        if args.command == "submit":
            if not args.name or not args.numbers or len(set(args.numbers)) != len(args.numbers):
                cli.error("Name and distinct article numbers required.")
            submit(client, args.name, args.stage, args.numbers)
        else:
            collect(client, args.name)


if __name__ == "__main__":
    main()
