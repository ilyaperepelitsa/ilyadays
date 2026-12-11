"""Static, offline reading copy of the editorial pilot. All quoted text comes from the review."""
from difflib import SequenceMatcher
from html import escape
import json
from pathlib import Path
import re


def e(value):
    return escape(str(value))


# Keep punctuation, case and whitespace in the token stream so each side is lossless.
TOKENS = re.compile(r"\w+(?:[’']\w+)*|\s+|[^\w\s]")


def redline(before, after):
    old, new = TOKENS.findall(before), TOKENS.findall(after)
    left, right = [], []
    matcher = SequenceMatcher(str.isspace, old, new, autojunk=False)
    for kind, i, j, k, l in matcher.get_opcodes():
        old_span, new_span = e(''.join(old[i:j])), e(''.join(new[k:l]))
        if kind == 'equal':
            left.append(old_span)
            right.append(new_span)
        else:
            if old_span:
                left.append(f'<del>{old_span}</del>')
            if new_span:
                right.append(f'<ins>{new_span}</ins>')
    return ''.join(left), ''.join(right)


def compare_wording(note, before, after, where, labels=('Before', 'After')):
    units = note.get('comparison_units')
    if units is None:
        units = [dict(title='Full wording', before=before, after=after, reason='')]
    for side, text in [('before', before), ('after', after)]:
        if ' '.join(unit[side] for unit in units if unit[side]) != text:
            raise ValueError(f'{where}: comparison units must reproduce the complete {side} text.')
    blocks = []
    for unit in units:
        left, right = redline(unit['before'], unit['after'])
        if unit['before'] == unit['after']:
            wording = f'<div class="reading shared"><div class="label">Identical in both versions</div><p data-side="both">{left}</p></div>'
        else:
            cells = []
            for side, label, span, empty in [('before', labels[0], left, 'No previous wording'),
                                             ('after', labels[1], right, 'Removed here')]:
                body = f'<p data-side="{side}">{span}</p>' if span else f'<small class="empty">{empty}</small>'
                cells.append(f'<div class="reading"><div class="label">{label}</div>{body}</div>')
            wording = '<div class="pair">' + ''.join(cells) + '</div>'
        reason = f'<p class="unit-note">{e(unit["reason"])}</p>' if unit['reason'] else ''
        blocks.append(f'<section class="unit"><h4>{e(unit["title"])}</h4>{wording}{reason}</section>')
    return ''.join(blocks)


STYLE = """
:root{color-scheme:light;--ink:#272820;--muted:#5c6055;--edge:#d8d7c9;--green:#265842;--orange:#83501b;--paper:#faf9f3}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main,header,footer{max-width:1120px;margin:auto;padding:0 clamp(18px,4vw,56px)}header{padding-top:40px}
h1,h2,h3,blockquote,.reading p{font-family:Georgia,serif;font-weight:normal}h1{font-size:clamp(40px,6vw,70px);letter-spacing:-.055em;line-height:1.06;margin:16px 0}
h2{font-size:clamp(30px,4vw,46px);letter-spacing:-.035em;line-height:1.15;margin:12px 0}h3{font-size:27px;line-height:1.25;margin:12px 0}
p{margin:8px 0 14px}header>p,.measure{max-width:78ch}a{color:var(--green);text-underline-offset:.2em}
nav{display:flex;gap:20px;flex-wrap:wrap;padding:13px 0;border-block:1px solid var(--edge);margin:24px 0}
article,section.method,footer{margin-top:42px;border-top:2px solid var(--ink);padding-top:18px}footer{padding-bottom:50px}
.label,dt{font-size:12px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--muted)}
.flow{display:flex;align-items:stretch;gap:6px;margin:17px 0 6px}.node{display:flex;flex:1;flex-direction:column;justify-content:center;text-decoration:none;background:#f1f0e7;border:1px solid var(--edge);padding:12px;min-width:0}.node strong{font-size:16px}.node small{color:var(--muted);line-height:1.35}.node.change{background:#e1ecdf;border:2px solid var(--green)}.inputs{display:grid;gap:7px;flex:1.55}.inputs .node{position:relative}.inputs .node::after{content:"→";position:absolute;right:-24px;color:var(--green);font-size:20px}.inputs+.arrow{visibility:hidden}.arrow{align-self:center;color:var(--green);font-size:22px}.node:focus-visible,summary:focus-visible,a:focus-visible{outline:3px solid #a65d15;outline-offset:2px}.point{margin:5px 0 15px;color:var(--green);font-weight:650}
.review-row{border-top:1px solid var(--edge);padding-top:16px;margin-top:23px;scroll-margin-top:12px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}.reading{padding:15px 20px;border:1px solid var(--edge);background:#f4f2e9}.reading.new{background:#f2f6ee}
.reading p{font-size:clamp(18px,2vw,23px);line-height:1.47;margin:8px 0}del,ins{color:inherit;box-decoration-break:clone;-webkit-box-decoration-break:clone}del{background:#f3dfcd;text-decoration:line-through;text-decoration-color:#96532d}ins{background:#d6e8ce;text-decoration:underline;text-decoration-color:#326642;text-underline-offset:.15em}.reading{background:#fffef9}.reading.shared{background:#efeee6}.empty{display:block;margin-top:10px;color:var(--muted);font-style:italic}.unit{margin:18px 0 24px}.unit h4{margin:0 0 6px;font-size:16px}.unit-note{max-width:80ch;font-size:15px;margin:7px 0;color:#484b40}.key{padding:12px 16px;background:#f1f0e9;border:1px solid var(--edge)}.review-row>details{margin-bottom:22px}
details{margin:12px 0}summary{cursor:pointer;color:var(--green);font-weight:600}blockquote{border-left:3px solid #95ab94;padding-left:14px;margin:8px 0;font-size:19px}
.witness{padding:12px 0;border-bottom:1px dotted var(--edge)}.witness small{color:var(--muted)}.callout{padding:12px 18px;border-left:3px solid var(--green);background:#eff3e9}.articlegraph{display:grid;grid-template-columns:minmax(85px,.7fr) auto minmax(0,4fr);align-items:center;gap:10px;margin:18px 0}.targets{display:grid;gap:5px}.targets a{padding:5px 12px;text-decoration:none;border-left:3px solid var(--green);background:#e8eee4}.targets a.keep{background:#f1f0e7;border-color:#8c9085}.targets a:hover,.node:hover{text-decoration:underline}dl{margin:0}dd{margin:3px 0 13px}code{overflow-wrap:anywhere}footer li{margin:5px 0}
@media(max-width:700px){.pair{grid-template-columns:1fr;gap:4px}.flow{flex-direction:column}.arrow{transform:rotate(90deg);line-height:1}.articlegraph .arrow{transform:none}.inputs .node::after{display:none}.inputs+.arrow{visibility:visible}.reading{padding:12px 15px}nav{gap:12px}.node{padding:8px 12px}}
.pipeline{margin:18px 0 32px}.pipeline h2{font-size:clamp(28px,4vw,40px)}.dag-panel{display:grid;grid-template-columns:minmax(300px,1.1fr) minmax(240px,1fr);align-items:start;gap:clamp(18px,3vw,40px)}.dag-panel svg{width:100%;height:auto}.dag-guide{padding:0 14px;border-left:2px solid var(--edge)}.dag-guide h3{margin-top:0}.dag-guide p{font-size:15px}.pipeline dl{max-width:84ch}.warrant{margin:28px 0}.warrant blockquote{margin:6px 0}.warrant .reading{margin:0}.warrant .conclusion,.warrant .inferred{padding:8px 16px;border-left:3px solid #527059;margin-top:12px}.warrant .inferred{border-color:#855321}.sectionlinks{display:flex;gap:12px;flex-wrap:wrap;margin:8px 0 14px}@media(max-width:700px){.dag-panel{display:block}.dag-panel svg{max-width:470px;display:block;margin:auto}.dag-guide{margin-top:12px}}
@media print{body{font-size:11pt}nav{display:none}.pair{grid-template-columns:1fr 1fr}.review-row,.articlegraph,.flow{break-inside:avoid}}
"""


def authoring_dag():
    """One connected graph; each node carries the accumulated evidence and edition record forward."""
    spec_path = Path(__file__).resolve().parents[1] / 'plan/stoicism/editorial-pilot/authoring-method.json'
    spec = json.loads(spec_path.read_text())
    # x, y, width, height on a phone-readable canvas. Edges terminate at the node boundary.
    layout = {'sources': (54, 8, 322, 58), 'ledger': (3, 101, 205, 62),
              'blind': (223, 101, 204, 62), 'article': (3, 198, 205, 62)}
    for i, name in enumerate(('audit', 'candidate', 'decision', 'accepted', 'edition')):
        layout[name] = (30, 298 + i * 88, 370, 60)
    colours = {'existing': ('#eeeee4', '#636858'), 'pilot': ('#dfeee4', '#2a624b'),
               'proposed': ('#eee7f5', '#704789'), 'output': ('#234b39', '#234b39')}
    statuses = {'existing':'Existing rule', 'pilot':'Run in pilot', 'proposed':'Proposed change', 'output':'Final output'}
    edges = []
    for start, finish in spec['edges']:
        x, y, w, h = layout[start]
        nx, ny, nw, _ = layout[finish]
        sx, tx = x + w/2, nx + nw/2
        mid = ny - 16
        edges.append(f'<path data-edge="{start} {finish}" d="M{sx} {y+h} V{mid} H{tx} V{ny-2}"/>')
    boxes, rules = [], []
    for node in spec['nodes']:
        name = node['id']
        x,y,w,h = layout[name]
        bg,stroke = colours[node['status']]
        ink = '#fff' if name == 'edition' else '#182f25'
        boxes.append(f'<g data-node="{name}"><rect x="{x}" y="{y}" width="{w}" height="{h}" rx="5" fill="{bg}" stroke="{stroke}" stroke-width="1.8"/><text x="{x+w/2}" y="{y+16}" fill="{ink}" font-size="10" letter-spacing=".7">{statuses[node["status"]].upper()}</text><text x="{x+w/2}" y="{y+34}" fill="{ink}" font-size="15" font-weight="bold">{e(node["title"])}</text><text x="{x+w/2}" y="{y+50}" fill="{ink}" font-size="12">{e(node["caption"])}</text></g>')
        rules.append(f'<dt>{e(node["title"])}</dt><dd>{e(node["rule"])}</dd>')
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="dag-title dag-desc" viewBox="0 0 430 720">
<title id="dag-title">One authoring process ending in the English Stoic Constitution</title>
<desc id="dag-desc">The source packet feeds the original article and an independent reading. They meet in a clause audit. A revision, paired editorial decision and accepted article feed the English builder.</desc>
<defs><marker id="dag-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path fill="#315744" d="M0 0L10 5L0 10Z"/></marker></defs>
<g fill="none" stroke="#315744" stroke-width="1.8" marker-end="url(#dag-arrow)">{''.join(edges)}</g>
<g font-family="system-ui, sans-serif" text-anchor="middle">{''.join(boxes)}</g></svg>"""
    rule = """<div class="dag-guide"><h3>What the revision changes</h3>
<p><b>At fusion.</b> Two numbered passages must support the same proposition. Keep single-witness details and inferences visible. The opening is built from those claims.</p>
<p><b>At comparison.</b> On the left is V0, its wording and quote links. On the right is a reading written from the passages before seeing V0. A discrepancy must point to actual words before it can justify an edit.</p>
<p><b>At revision.</b> Repair the specific defect. Restore a qualification, remove an unsupported causal link, or give a well-supported duty first-person force. A stronger verb needs evidence of that stronger duty. Trace the other direction too: where did each passage’s purpose, distinctive detail and meaning-bearing image go in the opening or the supporting material?</p>
<p><b>At acceptance.</b> The proposed change tests the original and revised phrases on equal terms. The initial conduct test assessed V1 and returned eight keeps and one suggested note. The later Article 1 preservation audit compared both drafts and reopened Claim 5. An editor still has to accept any change.</p>
<p><b>Example.</b> Article 18’s “I assign my own lot” comes from 5.30. Passage 8.43 supports acting well in an imposed place. It supplies no second witness for assigning oneself a lot. Keep the shared thought in the opening and consider the definition for “said once”. This is an open editorial decision.</p>
<a href="#rule">Exact rule sent to Fable</a> · <a href="constitution-process.svg">Open the graph on its own</a><p><a href="../../../plan/stoicism/editorial-pilot/revision-strategy.md">Revision criteria and rule changes</a> · <a href="../../../plan/stoicism/editorial-pilot/timeline.md">Discussion timeline</a> · <a href="../../../plan/stoicism/editorial-pilot/conversation.md">Conversation transcript</a></p></div>"""
    section = f'<section id="process" class="pipeline"><h2>{e(spec["title"])}</h2><p>The proposed authoring method. Each node names its output. Colour and labels identify the status of each step.</p><div class="dag-panel">{svg}{rule}</div><details><summary>Inputs, rules and outputs for every step</summary><dl>{"".join(rules)}</dl></details></section>'
    return svg, section


def process():
    return """
<section class="method" id="process"><h2>Where the review fits</h2>
<div class="flow" aria-label="Process from source to English preview">
<div class="inputs"><div class="node"><small>First input · read blind</small><strong>Translated passages</strong></div><div class="node"><small>Second input · reveal after reading</small><strong>Existing article &amp; claims</strong></div></div><span class="arrow" aria-hidden="true">→</span>
<a class="node change" href="#new-stage"><small>Add this stage</small><strong>Source-first editorial review</strong></a><span class="arrow" aria-hidden="true">→</span>
<div class="node"><small>Existing builder</small><strong>English preview</strong></div></div>
<p class="point" id="new-stage">↳ Add a second reading before rebuilding the article.</p>
<p class="measure">Give the reader only the numbered passages, including those the article leaves aside. Save that reading before revealing the article. Then compare each claim with the passages, flag any step supplied by the editor, and record the smallest revision worth trying. The article diagrams below link to those decisions.</p>
<details><summary>What makes this repeatable?</summary><ol>
<li><strong>Prepare.</strong> From the section membership and English translation, export one anonymous packet per article. The packet contains passage numbers and full texts.</li>
<li><strong>Judge.</strong> Record an independent reading. Reveal the existing article and test each proposed change against an exact quotation, a qualification, and any nearby article that might make it redundant. Save the proposed text, source mappings, decisions, and objections in the review file.</li>
<li><strong>Replay.</strong> Check the frozen input hashes, apply the saved decisions to a copy, run the English builder, and verify the other articles against the current English build. A stale input stops the run. Fresh editorial judgment may differ. The saved review can be replayed without calling a model.</li></ol></details></section>"""


def worked_fusion(review, original, proposed, packets):
    example = review['worked_example']
    number, key = example['article'], example['key']
    def claim_text(articles):
        return next(c['t'] for c in articles[number]['claims'] if c['id'] == key)
    if example['earlier'] not in claim_text(original) or example['application'] not in claim_text(proposed):
        raise ValueError('Worked example no longer matches the two claim texts.')
    sources = []
    for item in example['sources']:
        if item['quote'] not in packets[number][item['ref']]:
            raise ValueError(f'Worked example quotation missing in {item["ref"]}')
        sources.append(f'<div class="reading"><b>Marcus {e(item["ref"])}</b><blockquote>{e(item["quote"])}</blockquote><small>{e(item["point"])}</small></div>')
    case = next(case for case in review['cases'] if case['n'] == number)
    common = case['annotations'][key]['common_ground']
    return f"""<section class="warrant" id="worked-fusion"><h2>What do two passages actually support?</h2>
<p>Article {number}, Claim {int(key[1:])} · Source audit of the proposed duty.</p>
<div class="pair">{''.join(sources)}</div>
<div class="conclusion"><b>Shared claim</b><p>{e(common)}</p></div>
<div class="inferred"><b>Editorial inference</b><blockquote>{e(example['application'])}</blockquote><p>{e(example['why'])}</p></div>
<p><a href="#a{number}-{key}">Compare the full wordings and source notes</a></p></section>"""


def preservation_section(audit, proposed, packets):
    """The historical KEEP verdict and the later loss audit answer different questions."""
    n = audit['article']
    article = proposed[n]
    witnesses = {w['ref']: w for w in audit['inventory']}
    result = audit['comparison']
    expected_refs = set(packets[n])
    expected_lines = {'statement', *(c['id'] for c in article['claims'])}
    for records, field, expected in ((audit['inventory'], 'ref', expected_refs),
                                     (result['passages'], 'ref', expected_refs),
                                     (result['lines'], 'key', expected_lines)):
        if len(records) != len(expected) or {r[field] for r in records} != expected:
            raise ValueError(f'Article {n}: incomplete or duplicate preservation records for {field}')
    passages = []
    for row in result['passages']:
        ref = row['ref']
        w = witnesses[ref]
        if not w['quote'] or w['quote'] not in packets[n][ref]:
            raise ValueError(f'Article {n}: source inventory quotation mismatch for {ref}')
        passages.append(f"""<details><summary>{e(ref)} · {e(w['core'])}</summary>
<p><b>Reading of the passage’s purpose.</b> {e(w['purpose'])}</p><blockquote>{e(w['quote'])}</blockquote>
<p><b>Image or saying.</b> {e(w['image_role'])}</p><p><b>Distinctive detail.</b> {e(w['distinctive'])}</p>
<div class="pair"><div class="reading"><b>Earlier pilot</b><p>{e(row['a'])}</p></div><div class="reading"><b>Fable revision</b><p>{e(row['b'])}</p></div></div>
<p><b>Suggested placement.</b> {e(row['destination'])}</p></details>""")
    texts = {'statement': article['statement']['t'], **{c['id']:c['t'] for c in article['claims']}}
    lines = []
    for row in result['lines']:
        key = row['key']
        label = 'Opening' if key == 'statement' else f'Claim {key[1:]}'
        lines.append(f'<details><summary>{label} · {e(row["action"])}</summary><blockquote>{e(texts[key])}</blockquote><p>{e(row["reason"])}</p></details>')
    return f"""<section id="preservation" class="method"><h2>What survived the fusion?</h2>
<p class="measure">Article 1 · A source-only reader first inventoried all ten passages. A second Fable request compared the first pilot with the Fable revision, including the opening, all five claims, attributed sayings and notes. These are editorial readings of Marcus’s purposes.</p>
<h3>Does Marcus say “I do not make a habit of leaving”?</h3>
<p class="measure">That is the editor’s resolution. Marcus describes a consequence in 11.7. “Having turned away from someone” paraphrases how the separation begins. “I offer the repair myself” turns permission to rejoin into a duty to initiate. The earlier pilot’s words about rejoining someone and taking up one’s part in common life are closer to the shared movement of both passages.</p>
<div class="pair"><div class="reading"><b>8.32 · modern 8.34</b><blockquote>{e(audit['reunion']['8.32'])}</blockquote></div><div class="reading"><b>11.7 · modern 11.8</b><blockquote>{e(audit['reunion']['11.7'])}</blockquote></div></div>
<p class="measure"><b>The cost of the rewrite.</b> The body loses growing together and taking up one’s place. Both passages describe reunion as a divine gift. The graft in 11.7 also qualifies the return: a regrafted branch differs from one that grew there from the start. The warning about repeated breaks is already printed separately as “The more often I cut myself off, the harder the return.”</p>
<div class="callout"><b>Editor’s proposed Claim 5 · a first-person paraphrase</b><blockquote>{e(audit['recommended'])}</blockquote><p>Keep the warning with its one witness. Place the branch and the divine gift beside the claim so that the reader can hear why the possibility of return struck Marcus as remarkable. This recommendation reopens the earlier KEEP verdict.</p></div>
<h3>The shared principle and its limits</h3><p class="measure">{e(result['synthesis'])}</p><p class="measure">{e(result['limits'])}</p>
<h3>Does each supporting claim earn its place?</h3>{''.join(lines)}
<h3>What does each source contribute?</h3>{''.join(passages)}
<p><a href="model/inventory.request.json">Exact source-only request</a> · <a href="model/preservation.request.json">Exact comparison request</a> · <a href="model/preservation.response.json">Comparison response</a></p></section>"""


def rule_history(note):
    decision = note['rule_test']
    explanations = [('Obligation', 'obligation'), ('Warrant', 'warrant'), ('Independent work', 'overlap')]
    findings = ''.join(f'<dt>{label}</dt><dd>{e(decision[key])}</dd>' for label, key in explanations)
    lineage = f'<dt>Writer’s proposal</dt><dd>{e(note["writer_text"])}</dd><dt>Fresh reviewer’s wording</dt><dd>{e(note["reader_text"])}</dd><dt>Reviewer’s reason</dt><dd>{e(note["reader_reason"])}</dd>'
    if note['polish_reason']:
        lineage += f'<dt>Final wording pass</dt><dd>{e(note["polish_reason"])}</dd>'
    return f'<section class="callout"><h4>Rule result · {e(decision["verdict"].replace("_", " ").title())}</h4><dl>{findings}</dl></section><details><summary>Trace this line through the model calls</summary><dl>{lineage}</dl></details>'


def instruction_record(generation):
    instructions = generation['instructions']
    labels = {'writer':'Writer’s brief', 'reader':'Independent reviewer’s brief', 'polish':'Four targeted repairs', 'test':'The common acceptance rule'}
    records = []
    for stage in ('test', 'writer', 'reader', 'polish'):
        prompt = '<p>' + '</p><p>'.join(e(instructions[stage]).split('\n\n')) + '</p>'
        files = f'<a href="model/{stage}.request.json">Full request</a> · <a href="model/{stage}.response.json">Response and usage</a>'
        if stage == 'test':
            records.append(f'<div class="callout"><div class="label">Exact instruction sent to Fable 5.2</div><div style="white-space:pre-line">{prompt}</div><p>{files}</p></div>')
        else:
            records.append(f'<details><summary>{labels[stage]} · exact instruction</summary><div style="white-space:pre-line">{prompt}</div><p>{files}</p></details>')
    return '<section class="method" id="rule"><h2>The rule every clause faced</h2><p class="measure">A separate request saw the proposed clauses, their neighbours and the source passages. The same instruction governed all nine decisions. Its verdicts appear next to the lines below.</p>' + ''.join(records) + '</section>'


def comparison(case, old, new, packet_label):
    n = case['n']
    old_items = {'statement': old['statement'], **{c['id']: c for c in old['claims']}}
    new_items = {'statement': new['statement'], **{c['id']: c for c in new['claims']}}
    rows = []
    pointers = []
    for key, (action, label, target) in zip(case['rows'], case['nodes'], strict=True):
        a = case['annotations'][key]
        anchor = f'a{n}-{key}'
        pointers.append(f'<a class="{("keep" if action=="Keep" else "")}" href="#{anchor}"><b>{e(action)} · {e(label)}</b> &nbsp; {e(target)}</a>')
        witnesses = []
        for x in a['evidence']:
            witnesses.append(f'<div class="witness"><b>{e(x["ref"])} · {e(x["component"])}</b><blockquote>{e(x["quote"])}</blockquote><p>{e(x["reading"])}</p></div>')
        previous = a.get('previous_pilot')
        if previous is None:
            comparison_text = compare_wording(a, old_items[key]['t'], new_items[key]['t'], anchor)
        else:
            comparison_text = compare_wording(a, previous, new_items[key]['t'], anchor, ('Previous pilot', 'Fable revision'))
            published = compare_wording({}, old_items[key]['t'], new_items[key]['t'], anchor, ('Published English', 'Fable revision'))
            comparison_text += f'<p class="measure"><strong>In practice</strong> · {e(a["test"])}</p>'
            comparison_text += f'<p class="measure"><strong>Limit of the claim</strong> · {e(a["limit"])}</p>'
            comparison_text += f'<details><summary>Compare with the published English</summary>{published}</details>'
        if ground := a.get('common_ground'):
            comparison_text = f'<div class="conclusion"><strong>What the passages share</strong><p class="measure">{e(ground)}</p></div>' + comparison_text
        if 'rule_test' in a:
            comparison_text += rule_history(a)
        rows.append(f"""<section class="review-row" id="{anchor}"><div class="label">{e(label)}</div><h3>{e(a['label'])}</h3>
<p class="measure">{e(a['why'])}</p>
{comparison_text}
<details><summary>Check the original passages · {len(set(x['ref'] for x in a['evidence']))} sources</summary>{''.join(witnesses)}</details></section>""")
    return f"""<article id="a{n}"><div class="label">Article {n} · {e(old['title'])}</div><h2>{e(case['question'])}</h2>
<p class="measure">{e(case['finding'])}</p><div class="sectionlinks"> {''.join(pointers)}</div>
<p class="point">↳ {e(case['decision'])}</p>
<details><summary>What the reader found before seeing the article</summary><p class="measure">{e(case['source_first'])}</p><a href="packets/{packet_label}.txt">Open the full source-only packet</a></details>
{''.join(rows)}
<div class="callout"><strong>What the revision costs</strong><p>{e(case['trade'])}</p><p>{e(case['reviewer'])}</p></div></article>"""


def render(review, original, proposed, differences, packets):
    links = ''.join(f'<a href="#a{c["n"]}">Article {c["n"]}</a>' for c in review['cases'])
    title = 'A second reading'
    intro = 'Each claim is divided into the decisions that changed it. Read across for the exact wording, then underneath for the reason and passage numbers.'
    first = ''
    if generation := review.get('generation'):
        title = 'The constitution revision pilot'
        intro = 'The deliverable is the English constitution, with each opening and supporting claim traceable to its passages. This local report shows how an edit would earn its place in the next edition.'
        excerpts = []
        for case in review['cases']:
            article = proposed[case['n']]
            items = {'statement': article['statement']['t'], **{c['id']: c['t'] for c in article['claims']}}
            lines, margin = '', ''
            for key in case['rows']:
                test = case['annotations'][key].get('rule_test')
                link = f'<a href="#a{case["n"]}-{key}">{e(items[key])}</a>'
                if test and test['verdict'] != 'KEEP':
                    category = 'Illustration moved to the notes' if test['verdict'] == 'MOVE_TO_NOTE' else 'Held for revision'
                    margin += f'<aside class="callout"><strong>{category}</strong><p>{link}</p><small>{e(test["overlap"])}</small></aside>'
                else:
                    lines += f'<p>{link}</p>' 
            excerpts.append(f'<section class="reading"><div class="label">Article {case["n"]} · {e(article["title"])}</div>{lines}{margin}</section>')
        first = '<section><h2>The proposed wording</h2>' + ''.join(excerpts) + '</section>'
        first += f'<p class="measure">{e(generation["method"])}</p>'
        if 'instructions' in generation:
            first += '<p><a href="reviewed-reading.json">Reading copy with rule dispositions</a> · <a href="candidate.json">Full candidate before the rule test</a></p>'
        if 'instructions' in generation:
            first = instruction_record(generation) + first
    rule_link = '<a href="#rule">Exact model instructions</a>' if review.get('generation', {}).get('instructions') else ''
    method = authoring_dag()[1] if generation else process()
    preservation_link = ''
    if audit := review.get('preservation_result'):
        method += preservation_section(audit, proposed, packets)
        preservation_link = '<a href="#preservation">What survived the fusion?</a>'
    if review.get('worked_example'):
        method += worked_fusion(review, original, proposed, packets)
    parts = [f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Source-first review · Stoic Constitution</title><style>{STYLE}</style></head>
<body><header><div class="label">Stoic Constitution · English editorial pilot</div><h1>{title}</h1>
<p>{intro}</p>
<nav aria-label="On this page"><a href="#process">Process graph</a>{preservation_link}{rule_link}{links}<a href="#rebuild">Regeneration</a></nav></header><main>""",method,first,'<p class="key"><strong>Reading the comparison</strong><br><del>Struck through</del> means removed here. <ins>Underlined</ins> means added here. Plain text matches exactly in that pair.</p>']
    for i, c in enumerate(review['cases']):
        n = c['n']
        parts.append(comparison(c, original[n], proposed[n], chr(65+i)))
        if merge := c.get('merge'):
            neighbors = {int(key): value for key, value in merge['neighbors'].items()}
            lines = ''.join(f'<dt>Article {i} · {e(original[i]["title"])}</dt><dd>“{e(original[i]["statement"]["t"])}”<br>{e(note)}</dd>' for i,note in neighbors.items())
            parts.append(f"""<section><h3>What if Article {n} were folded into Article {e(merge["target"])}?</h3>
<div class="pair"><div class="reading"><div class="label">Standalone proposal · Article {n}</div><p>{e(proposed[n]['statement']['t'])}</p></div>
<div class="reading"><div class="label">Alternative · add to Article {e(merge["target"])}</div><p>{e(merge["draft"])}</p></div></div>
<p class="measure">{e(merge["trade"])}</p>
<details><summary>Compare the neighbouring articles</summary><dl>{lines}</dl></details></section>""")
    parts.append(f"""</main><footer id="rebuild"><h2>What needs regenerating</h2>
<dl><dt>Built locally</dt><dd>The candidate English record, statement and claim anchors, quote offsets, passage colours, chapter data, and index. The builder reported changes in {', '.join('<code>'+e(x)+'</code>' for x in differences)}. Other articles were checked against the published English data.</dd>
<dt>Dependent editorial work</dt><dd>{e(review["downstream_note"])}</dd>
<dt>Reused inputs</dt><dd>The packets contain {sum(len(p) for p in packets.values())} passage entries. Existing source translations, section membership and vectors were reused. Replay uses the local Python builder. Replaying this review incurs $0 in generation API charges.</dd></dl>
<p><a href="candidate.json">Candidate record</a> · <a href="manifest.json">Input and output hashes</a> · <a href="#process">Back to the process</a></p></footer></body></html>""")
    return '\n'.join(parts)


def redraft_page(previous, current, corrections):
    """Lead with the newly built article and render each side from its candidate record."""
    correction_link = ' · <a href="model/anchor-corrections.json">Editor’s quote attribution correction</a>' if corrections else ''
    old_claims = {c['id']:c for c in previous['claims']}
    claims = {c['id']:c for c in current['claims']}
    sections = []
    for key in ('c5', 'c1', 'c4'):
        claim = claims[key]
        label = f'Claim {key[1:]} · {claim["role"]}'
        pair = compare_wording({}, old_claims[key]['t'], claim['t'], label,
                               ('Previous Fable draft', 'Regenerated after the source review'))
        evidence = []
        for item in claim['support']:
            if item.get('gives'):
                ref = item['id'].rstrip('abcdefghijklmnopqrstuvwxyz')
                spans = ' · '.join(item['gives'])
                evidence.append(f'<p><b>{e(ref)}</b> · {e(spans)}</p><blockquote>{e(item["quote"])}</blockquote>')
        sections.append(f'<section id="new-{key}"><h3>{e(label)}</h3>{pair}<p>{e(claim["changed"])}</p><details><summary>Which passages support the new words?</summary><p>{e(claim["shared"])}</p>{"".join(evidence)}</details></section>')
    old_single = {s['id'] for s in previous['single']}
    additions = []
    for item in current['single']:
        if item['id'] in old_single:
            continue
        ref = item['id'].rstrip('abcdefghijklmnopqrstuvwxyz')
        additions.append(f'<section><h4>{e(ref)} · {e(item["label"])}</h4><p><ins>{e(item["t"])}</ins></p><blockquote>{e(item["quote"])}</blockquote><p>{e(item["why"])}</p></section>')
    notes = []
    for title, before, after in [('Limits of the article',previous['limit'],current['limit']),
                                 ('Why 8.52 is set aside',previous['aside']['8.52'],current['aside']['8.52'])]:
        notes.append(f'<h4>{e(title)}</h4>'+compare_wording({}, before, after, title, ('Previous note','Revised note')))
    reading = []
    single = {s['id']:s for s in current['single']}
    labels = {'why':'Why','action':'In action','practice':'Practice','breaks':'When it breaks','doubt':'If I doubt it'}
    for group, ids in current['groups'].items():
        items = []
        for key in ids:
            if key in claims:
                items.append(f'<p><small>Claim {e(key[1:])}</small><br>{e(claims[key]["t"])}</p>')
            else:
                ref = key.rstrip('abcdefghijklmnopqrstuvwxyz')
                items.append(f'<p><small>{e(ref)} · {e(single[key]["label"])}</small><br>{e(single[key]["t"])}</p>')
        reading.append(f'<h3>{e(labels[group])}</h3>{"".join(items)}')
    graph = authoring_dag()[1].replace('href="#rule"', 'href="earlier-review.html#rule"')
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Article 1 · Regenerated English draft</title><style>{STYLE}</style></head><body>
<header><p>Stoic Constitution · Local English pilot</p><h1>Article 1, regenerated</h1>
<p>Three supporting claims have new wording. The opening and Claims 2 and 3 carry forward. Three attributed passages return under the article.</p>
<nav><a href="#new-c5">Claim 5 comparison</a><a href="#reading">Read the whole draft</a><a href="#process">Process graph</a><a href="earlier-review.html#preservation">Earlier drafts and source audit</a></nav></header>
<main><section id="revision"><h2>What changed in the text?</h2>{''.join(sections)}
<h3>New attributed material</h3>{''.join(additions)}<details><summary>Two revised editorial notes</summary>{''.join(notes)}</details></section>
<section id="reading"><h2>The regenerated Article 1</h2><blockquote>{e(current['statement']['t'])}</blockquote>{''.join(reading)}</section>
{graph}</main><footer><a href="candidate.json">Regenerated English candidate</a> · <a href="previous-candidate.json">Previous candidate</a> · <a href="model/redraft.request.json">Exact redraft instruction and inputs</a> · <a href="model/redraft.response.json">First expanded redraft</a> · <a href="model/condense.request.json">Final wording instruction</a> · <a href="model/condense.response.json">Final Fable response</a>{correction_link} · <a href="manifest.json">Rebuild record</a></footer></body></html>"""


def clarity_page(rows, previous, current, readings):
    """Show every pilot article with its changed line, witnesses and full reading."""
    groups = {'why':'Why', 'action':'In action', 'practice':'Practice',
              'breaks':'When it breaks', 'doubt':'If I doubt it'}
    sections, links = [], []
    for row in rows:
        n, key = row['article'], row['key']
        article = current[n]
        lines = {'statement':article['statement'], **{c['id']:c for c in article['claims']}}
        old = previous[n]
        before = old['statement'] if key == 'statement' else next(c for c in old['claims'] if c['id'] == key)
        label = 'Opening' if key == 'statement' else f'Claim {key[1:]}'
        pair = compare_wording({}, before['t'], lines[key]['t'], f'Article {n} {label}',
                               ('Previous local draft', 'Editorial revision of the Fable draft' if row.get('settled') else 'Revised Fable wording'))
        pieces = {s['id']:s for c in article['claims'] for s in c['support']}
        quotes = []
        for i in dict.fromkeys(i for part in row['parts'] for i in part['ids']):
            quotes.append(f'<p><b>{e(i.rstrip("abcdefghijklmnopqrstuvwxyz"))}</b></p><blockquote>{e(pieces[i]["quote"])}</blockquote>')
        singles = {s['id']:s for s in article['single']}
        earlier_notes = {s['key'] for s in readings[n]['notes']}
        full = [f'<blockquote>{e(article["statement"]["t"])}</blockquote>']
        for group, items in article['groups'].items():
            if not items:
                continue
            full.append(f'<h4>{e(groups[group])}</h4>')
            for i in items:
                if i in lines:
                    status = ' · earlier reviewer suggested moving this to a note' if i in earlier_notes else ''
                    full.append(f'<p><small>Claim {e(i[1:])}{status}</small><br>{e(lines[i]["t"])}</p>')
                else:
                    item = singles[i]
                    full.append(f'<p><small>{e(i.rstrip("abcdefghijklmnopqrstuvwxyz"))} · {e(item["label"])}</small><br>{e(item["t"])}</p>')
        historic = f'<a href="earlier-review.html#a{n}">Earlier pilot comparisons for Article {n}</a>'
        if n == 1:
            historic += ' · <a href="article-1-redraft.html">Previous Article 1 redraft and preservation audit</a>'
        links.append(f'<a href="#a{n}">Article {n} · {e(article["title"])}</a>')
        sections.append(f"""<article id="a{n}"><h2>Article {n} · {e(article['title'])}</h2><h3>{label}</h3>{pair}
<p>{e(row['why'])}</p><details><summary>Passages behind the revision</summary><p>{e(row['shared'])}</p>{''.join(quotes)}</details>
<details><summary>Read Article {n} in full</summary>{''.join(full)}</details><p>{historic}</p></article>""")
    graph = authoring_dag()[1].replace('href="#rule"', 'href="earlier-review.html#rule"')
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>English constitution pilot · Articles {', '.join(str(r['article']) for r in rows)}</title><style>{STYLE}</style></head><body>
<header><p>Stoic Constitution · Local English pilot</p><h1>Three articles, before and after</h1>
<p>Read the latest revision in each article alongside the wording it replaces. The earlier in-depth review of lost ideas and imagery covered Article 1.</p>
<nav>{''.join(links)}<a href="#process">Process graph</a></nav></header><main>{''.join(sections)}{graph}</main>
<footer><a href="model/clarity.request.json">Exact instruction and sources</a> · <a href="model/clarity.response.json">Fable response</a> · <a href="model/clarity-settlements.json">Final editorial changes</a> · <a href="pre-clarity-candidate.json">Before</a> · <a href="candidate.json">After</a> · <a href="manifest.json">Build record</a></footer></body></html>"""
