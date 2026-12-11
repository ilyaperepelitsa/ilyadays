"""Source-grounded English editing, independent review and offline validation."""

from batch import RUN, read
from pathlib import Path
import re

FORM = """Return JSON only. For each requested ID produce a row {"id":"...","t":"final reading text","parts":[{"words":"exact contiguous phrase of this t","ids":["existing quote ID", "..."]}],"why":"short editorial reason, naming any single-source detail or limit"}. For a single-source item, use an empty parts list and the item's own supplied quote. A claim uses only its own quote IDs. An opening may use any quoted ID in the article. Every meaning-bearing phrase needs an accurate anchor. Map a common phrase to IDs from both witnesses together; each ordinary opening phrase needs two distinct passage numbers. For a fused claim at least one actual phrase must have joint support from two different numbered passages. An explanatory detail may have a single witness. Article 29 is an explicit unfused set: the opening juxtaposes separate sayings with one witness each; preserve its actual structure. Keep words nonempty and unique within the line. Never make a quotation support what its words do not say. If needed, narrow a claim until the available quote IDs warrant it."""
VOICE = """Write a personal constitution of guiding principles in plain, memorable English. State what I govern, judge, accept or do. Read each line alone and aloud. Pronouns and qualifications must have clear referents. Avoid filler, moral slogans, generic advice, anecdote as an opening, copied modern authors, overlong sentences, semicolons and editorial commentary in the reading text. The opening is first-person, 30 to 140 characters including punctuation. Keep clauses distinct. Use typographic apostrophes and curly quotation marks. Avoid parenthetical pause dashes, including in editorial explanations. Do not turn permission into duty, a warning into a vow, a comparison into identity or a single-source detail into joint doctrine. Preserve beautiful precise images when they explain the idea. Distinguish a judgement about what happened from denial of the event, and primary evidence from our editorial interpretation. Each subordinate claim must add something beyond the opening and the other claims. A single-source saying can stand on its own as the speaker framed it, including an image in third person. Make no new promise about other people. Prefer the wording from the approved pilot where it is supplied and still warranted."""
WRITE = (
    VOICE
    + "\n"
    + FORM
    + """
Use the frozen independent passage reading, the complete translations, and the article's existing structure. Write every requested opening, supporting claim and separately attributed point. For the pilot alternatives, preserve the merits of the clarified version, especially Article 1's community and order of nature, Article 7's restraint about hostile speech, and Article 18's governing one's mind and conduct in an unchosen place. Reconsider every line. A warranted original with distinctive language may stand verbatim. Keep any unique idea lost by fusion available as an attributed margin. Output {"rows":[...],"margin":[{"ref":"source number","quote":"exact contiguous words of that source","why":"what this detail adds or qualifies"}],"limit":"important limit of the synthesis"}. Include only salient details in the margin. No artificial quota."""
)
REVIEW = (
    VOICE
    + "\n"
    + FORM
    + """
You are a fresh independent editor. Judge the submitted wording against the full numbered passages, source-only inventory, quotation IDs and the other lines. Check every requested row in both directions: clause to evidence, source to final article. Check the anchors themselves and consider whether keeping a lost image or qualification in a margin would be better than forcing it into a claim. Test first-hearing clarity (name the actor, action, consequence), independent work, and source fidelity. If a required idea is missing, a phrase is mapped to a wrong witness or a line really needs a rewrite, give a complete corrected row. Retain good text without superficial rephrasing. For earlier technical flags, fix each flagged row even if the prose itself is fine. Return {"review":[{"id":"...","decision":"keep or repair","reason":"one specific reason"}],"repairs":[...complete replacement rows for repair only...],"margin":[...full resulting list of source margins, each ref/quote/why...],"limit":"final accurate limit"}. Review every ID in required, exactly once. Use double quotes for valid JSON. Fix any invalid margin with an exact substring. If review is restricted to repaired lines, use all neighbouring lines as context and independently validate each requested repair. Refrain from wordsmithing a line already fit for purpose."""
)


def article(n):
    a = next(a for a in read(RUN / "source.json")["articles"] if a["number"] == n)
    prior = read(RUN / "pilot.json").get(str(n))
    if prior:
        # Keep every published item; also carry forward non-conflicting pilot evidence and attributed sayings.
        used = {s["id"] for c in a["claims"] for s in c["support"]} | {s["id"] for s in a["single"]}
        for c, other in zip(a["claims"], prior["claims"], strict=True):
            assert c["id"] == other["id"]
            own = {s["id"]: s for s in c["support"]}
            for piece in other["support"]:
                ident = piece["id"]
                if ident in own:
                    own[ident].update(quote=piece["quote"], follows=piece["follows"])
                elif ident not in used:
                    c["support"].append(piece)
                    used.add(ident)
        for piece in prior["single"]:
            if piece["id"] not in used:
                a["single"].append(piece)
                group = next(g for g, ids in prior["groups"].items() if piece["id"] in ids)
                a["groups"][group].append(piece["id"])
                a["empty"].pop(group, None)
                used.add(piece["id"])
    return a


def lines(a):
    return {
        "statement": a["statement"]["t"],
        **{c["id"]: c["t"] for c in a["claims"]},
        **{s["id"]: s["t"] for s in a["single"]},
    }


def context(n):
    a = article(n)
    return dict(
        title=a["title"],
        rows=lines(a),
        groups=a["groups"],
        claim_evidence={c["id"]: {s["id"]: s["quote"] for s in c["support"]} for c in a["claims"]},
        single_evidence={s["id"]: s["quote"] for s in a["single"]},
        aside=a["aside"],
        unfused=a.get("unfused"),
    )


def make_request(stage, n, sources):
    c = context(n)
    if stage == "draft":
        pilot = read(RUN / "pilot.json").get(str(n))
        return (
            WRITE,
            dict(
                article=n,
                required=list(c["rows"]),
                sources=sources,
                inventory=read(RUN / "inventory" / f"a{n}.json"),
                existing=c,
                pilot_wording=lines(pilot) if pilot else {},
            ),
            min(26000, 12000 + len(c["rows"]) * 600),
        )
    data, required, errors = review_input(n, stage)
    instruction = REVIEW
    if stage == "language":
        instruction += "\nAn editor reading the complete draft aloud has identified specific ambiguities in the required rows. Address those findings directly. Preserve the source images in attributed evidence when the short principle cannot also explain them. Produce fresh, idiomatic writing the first time reader can understand. In the opening use 30–140 characters. Check that a qualification in the notes is present in the text if omitting it would change the doctrine."
    if stage.startswith(("check", "confirm", "proof")):
        instruction += "\nThis is the final verification of the specified repaired rows. KEEP every row that now meets the standard. Further repairs require a specific material defect, not a preference between equally faithful phrasings. Do not revise other IDs."
    pilot = read(RUN / "pilot.json").get(str(n))
    if pilot:
        instruction += "\nThe owner found the preceding pilot clearer. Check the revised lines against pilot_wording. Restore its plain, concrete virtues, especially Article 1 Claims 4 and 5, Article 7 Claim 5 and Article 18 opening. Reject a regression to an unclear metaphor, generic rule, or the earlier scenario about being thrown somewhere. Retain an approved wording verbatim when it passes the source test."
    return (
        instruction,
        dict(
            article=n,
            required=required,
            sources=sources,
            pilot_wording=lines(pilot) if pilot else {},
            inventory=read(RUN / "inventory" / f"a{n}.json"),
            existing=c,
            draft=data,
            technical_findings=errors,
        ),
        min(32000, 22000 + len(required) * 470),
    )


def review_input(n, stage):
    if stage.startswith("proof"):
        level = int(stage.removeprefix("proof"))
        if level:
            data, required = proof_settlement(n, level - 1)
        else:
            data = read(RUN / "read-aloud-settled" / f"a{n}.json")
            proposal = read(Path(__file__).with_name("final-reading.json"))[str(n)]
            old = next(r for r in data["rows"] if r["id"] == proposal["id"])
            if old["t"] != proposal["before"]:
                raise ValueError("The editor proposal belongs to a different reading.")
            old.update({k: proposal[k] for k in ("t", "parts", "why")})
            required = [old["id"]]
        return data, required, problems(n, data)
    if stage == "language":
        data = read(RUN / "settled" / f"a{n}.json")
        notes = read(Path(__file__).with_name("read-aloud.json"))[str(n)]
        return data, list(notes), notes
    if stage.startswith("confirm"):
        idx = int(stage.removeprefix("confirm"))
        data, required = language_settlement(n, idx - 1)
        return data, required, problems(n, data)
    if stage == "review":
        data = read(RUN / "draft" / f"a{n}.json")
        required = list(lines(article(n)))
    else:
        previous = stage_number(stage) - 1
        data, required = settlement(n, previous)
    return data, required, problems(n, data)


def stage_number(stage):
    if stage == "review":
        return 0
    if not stage.startswith("check") or not stage[5:].isdigit():
        raise ValueError(f"Unknown editorial stage {stage}")
    return int(stage[5:])


def settlement(n, level):
    stage = "review" if level == 0 else f"check{level}"
    draft, required, _ = (
        review_input(n, stage)
        if level
        else (read(RUN / "draft" / f"a{n}.json"), list(lines(article(n))), {})
    )
    return apply_verdict(n, draft, required, stage)


def language_settlement(n, level):
    stage = "language" if level == 0 else f"confirm{level}"
    draft, required, _ = review_input(n, stage)
    return apply_verdict(n, draft, required, stage)


def proof_settlement(n, level):
    stage = f"proof{level}"
    draft, required, _ = review_input(n, stage)
    return apply_verdict(n, draft, required, stage)


def apply_verdict(n, draft, required, stage):
    verdict = read(RUN / stage / f"a{n}.json")
    votes = {v["id"]: v["decision"] for v in verdict["review"]}
    if (
        set(votes) != set(required)
        or len(votes) != len(verdict["review"])
        or set(votes.values()) - {"keep", "repair"}
    ):
        raise ValueError(f"Article {n}: incomplete review decisions in {stage}")
    fixes = {r["id"]: r for r in verdict["repairs"]}
    if set(fixes) != {key for key, decision in votes.items() if decision == "repair"} or len(
        fixes
    ) != len(verdict["repairs"]):
        raise ValueError(f"Article {n}: missing or duplicate repairs in {stage}")
    records = {r["id"]: r for r in draft["rows"]}
    records.update(fixes)
    order = lines(article(n))
    final = dict(rows=[records[k] for k in order], margin=verdict["margin"], limit=verdict["limit"])
    issues = problems(n, final)
    revisit = set(fixes) | set(issues).intersection(order)
    if "_article" in issues:
        revisit.update(order)
    return final, [k for k in order if k in revisit]


def problems(n, draft):
    c = context(n)
    keys = c["rows"]
    refs = read(RUN / "packets.json")[str(n)]
    all_ids = set(c["single_evidence"])
    for ids in c["claim_evidence"].values():
        all_ids.update(ids)
    issues = {}
    rows = draft.get("rows", [])
    if len(rows) != len(keys) or {r["id"] for r in rows} != set(keys):
        issues["_article"] = "Missing, extra or repeated row IDs. Return the full required inventory."
    for row in rows:
        k, t = row["id"], row.get("t", "")
        if k not in keys or not isinstance(t, str) or not t.strip() or not row.get("why"):
            issues[k] = "Provide a complete line and reason."
            continue
        if k == "statement" and (
            not 30 <= len(t) <= 140 or not re.search(r"\b(I|me|my|mine|myself|we|us|our)\b", t)
        ):
            issues[k] = "The opening must be first-person and 30 to 140 characters long."
        if (
            n == 1
            and k == "c4"
            and any(
                phrase in t.lower()
                for phrase in (
                    "as far as i can",
                    "i do the same",
                    "do not want what happens",
                    "as far as separation",
                )
            )
        ):
            issues[k] = (
                "The owner expressly rejected this wording. Use the clear preceding pilot line in pilot_wording or name both relationships equally plainly. Keep the hand image in the quotation if needed; anchor the common act “I cut myself off” in both 11.7 and 8.32."
            )
        spans = row.get("parts", [])
        if k in c["single_evidence"]:
            if spans:
                issues[k] = "A single-source item has its own quotation. Leave parts empty."
            continue
        known = all_ids if k == "statement" else set(c["claim_evidence"][k])
        anchored = set()
        shared = False
        for part in spans:
            words, ids = part.get("words", ""), part.get("ids", [])
            numbers = {i.rstrip("abcdefghijklmnopqrstuvwxyz") for i in ids}
            if not words or t.count(words) != 1 or not ids or not set(ids) <= known:
                issues[k] = f"Phrase must occur exactly once and use available IDs: {part}."
                break
            if k == "statement" and not c["unfused"] and len(numbers) < 2:
                issues[k] = f"Opening phrase needs two actual witnesses or narrower wording: {part}."
                break
            anchored.update(numbers)
            shared |= len(numbers) > 1
        if len(anchored) < 2 and k not in issues:
            issues[k] = "Provide accurate anchors from at least two different passages."
        if k != "statement" and not shared and k not in issues:
            # Separate overlapping spans can also jointly support a component.
            covered = [set() for _ in t]
            for part in spans:
                start = t.find(part["words"])
                for j in range(start, start + len(part["words"])):
                    covered[j].update(i.rstrip("abcdefghijklmnopqrstuvwxyz") for i in part["ids"])
            if not any(len(refs) > 1 for refs in covered):
                issues[k] = (
                    "Find a true common proposition. At least one set of words must have two actual witnesses."
                )
    if len(draft.get("limit", "")) < 40:
        issues["_article"] = "Give a grounded article limit."
    for m in draft.get("margin", []):
        if not m.get("why") or not m.get("quote") or m["quote"] not in refs.get(m.get("ref"), ""):
            issues["_article"] = f"Use an exact source quote in this margin: {m}."
    return issues
