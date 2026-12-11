"""Run the selected cohort through dependent batches, repairing only flagged rows."""

import argparse
import subprocess
import sys
import time
from pathlib import Path

from batch import FIRST, RUN, ledger, save
from editorial import problems, settlement

CLI = Path(__file__).with_name("batch.py")


def stage_run(name, stage, ns):
    if not ns:
        return

    def run(*args):
        subprocess.run([sys.executable, str(CLI), *args], check=True)

    if name not in ledger():
        run("submit", name, stage, *map(str, ns))
    while ledger()[name]["state"] != "ended":
        run("collect", name)
        if ledger()[name]["state"] != "ended":
            time.sleep(35)
    failed = [n for n in ns if not (RUN / stage / f"a{n}.json").is_file()]
    if failed and "-retry" not in name:
        stage_run(name + "-retry", stage, failed)
        return
    if failed:
        raise RuntimeError(f"{stage} needs a recovery request for {failed}; see the saved response.")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("cohort", choices=("first", "remaining"))
    args = p.parse_args()
    first = args.cohort == "first"
    if not first and not (RUN / "first-verified.json").is_file():
        raise ValueError(
            "Review the first-six quality and actual usage before releasing the remaining batch."
        )
    ns = list(FIRST) if first else [n for n in range(1, 39) if n not in FIRST]
    for stage in ("inventory", "draft", "review"):
        stage_run(f"{args.cohort}-{stage}", stage, ns)
    for level in range(5):
        unsettled = []
        for n in ns:
            final, needs = settlement(n, level)
            if not needs and not problems(n, final):
                save(RUN / "settled" / f"a{n}.json", dict(level=level, **final))
            else:
                unsettled.append(n)
        if not unsettled:
            return
        if level == 4:
            raise RuntimeError(f"Editorial adjudication needed for {unsettled}.")
        ns = unsettled
        stage = f"check{level + 1}"
        stage_run(f"{args.cohort}-{stage}", stage, ns)


if __name__ == "__main__":
    main()
