"""Resolve specific ambiguities found on reading the corpus, then independently verify."""

from pathlib import Path
import time
from batch import RUN, read, save
from cohort import stage_run
from editorial import language_settlement, proof_settlement


def main():
    notes = read(Path(__file__).with_name("read-aloud.json"))
    ns = list(map(int, notes))
    while not all((RUN / "settled" / f"a{n}.json").is_file() for n in ns):
        time.sleep(20)
    for level in range(5):
        stage = "language" if level == 0 else f"confirm{level}"
        stage_run("read-aloud-" + stage, stage, ns)
        pending = []
        for n in ns:
            data, needs = language_settlement(n, level)
            if needs:
                pending.append(n)
            else:
                base = read(RUN / "settled" / f"a{n}.json")
                save(
                    RUN / "read-aloud-settled" / f"a{n}.json",
                    dict(level=base["level"], language_checked=True, language_level=level, **data),
                )
        ns = pending
        if not ns:
            return
    raise RuntimeError(f"Unsettled clarity decisions: {ns}")


if __name__ == "__main__":
    main()
    targets = list(map(int, read(Path(__file__).with_name("final-reading.json"))))
    for level in range(4):
        stage = f"proof{level}"
        stage_run("editor-proof" if level == 0 else f"editor-{stage}", stage, targets)
        pending = []
        for n in targets:
            data, needs = proof_settlement(n, level)
            if needs:
                pending.append(n)
            else:
                base = read(RUN / "read-aloud-settled" / f"a{n}.json")
                save(
                    RUN / "editor-settled" / f"a{n}.json",
                    dict(
                        level=base["level"],
                        language_checked=True,
                        language_level=base["language_level"],
                        editor_checked=True,
                        **data,
                    ),
                )
        targets = pending
        if not targets:
            break
    else:
        raise RuntimeError(f"Unsettled editor proofs: {targets}")
