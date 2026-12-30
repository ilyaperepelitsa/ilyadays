#!/usr/bin/env python3
"""Record the looping exercise videos from the 3D studio page (local only; the site build never runs this).

  python scripts/fitness-videos.py [--force] [id ...]     # default: every catalog exercise without a video

The studio is one offline HTML page (~/Downloads/Hammer-curl-studio.html, or $FITNESS_STUDIO). For each exercise it
draws three views. They are recorded together over exactly one repetition, so the loops close, into
public/media/fitness/videos/<id>/:
  1.mp4 (main view, 640 px), 2.mp4 and 3.mp4 (480 px), 1-3.webp (their first frames), thumb.webp (360 px, mid-rep)
and content/fitness/videos.json gets { "<id>": { "v": hash of the files, "views": [caption keys] } }.
"""
import base64, hashlib, io, json, os, subprocess, sys
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
STUDIO = Path(os.environ.get("FITNESS_STUDIO", "~/Downloads/Hammer-curl-studio.html")).expanduser()
OUT = Path(os.environ.get("FITNESS_VIDEO_OUT", ROOT / "public/media/fitness/videos"))
INDEX = Path(os.environ.get("FITNESS_VIDEO_INDEX", ROOT / "content/fitness/videos.json"))
# The first movements were made under short names.
ALIAS = {"hammer-curl": "curl", "dumbbell-lateral-raise": "raise", "lat-pulldown": "pull", "barbell-rdl": "hinge", "standing-cable-crunch": "crunch"}
# Where the studio calls two different views "Side".
NAMES = {"four-way-neck-machine": ["side34", "side", "back34"],
         "glute-kickback-machine": ["side34", "side", "back34"],
         "lying-leg-curl": ["side34", "side", "back34"],
         "neck-extension": ["back34", "side", "close"],
         "neck-flexion": ["side34", "side", "up34"]}
FPS, SIDE, SIZES = 24, 480, (640, 480, 480)
CRF = os.environ.get("CRF", "27")
CSS = f"""main{{max-width:none!important;padding:0!important;margin:0!important}}
#stage{{position:fixed!important;inset:0 auto auto 0!important;width:{SIDE*3}px!important;height:{SIDE}px!important;display:grid!important;
grid-template:{SIDE}px/repeat(3,{SIDE}px)!important;gap:0!important;z-index:9}}
#mainView{{grid-row:auto!important}}.view{{outline:0!important;box-shadow:none!important}}.view .cap,#reset{{visibility:hidden!important}}"""
# Positions between the page's 30 stored steps a second, and the page's own drawing over its own background.
JS = """()=>{
 sample=()=>{const a=Math.floor(frame)%count,b=(a+1)%count,t=frame-Math.floor(frame),x=clip.u(a);let y=clip.u(b);if(clip.h.loop&&y<x)y=1;const u=x+(y-x)*t;return {f:Math.round(frame)%count,u,...clip.at(u)}};
 const c=document.createElement('canvas'),d=c.getContext('2d');
 window.shot=(f,bg)=>{frame=f;paint();c.width=canvas.width;c.height=canvas.height;d.drawImage(bg,0,0,c.width,c.height);d.drawImage(canvas,0,0);return c.toDataURL('image/jpeg',.95).slice(23)};
 window.load=async s=>{const i=new Image();i.src='data:image/png;base64,'+s;await i.decode();window.bg=i};
}"""


def record(page, name, out):
    page.evaluate("k=>choose(k)", name)
    page.wait_for_function("k=>key===k&&want===k", arg=name)
    page.wait_for_timeout(250)
    page.evaluate("()=>{run(false);fit()}")
    page.evaluate("()=>{canvas.style.visibility='hidden'}")
    back = page.screenshot(clip=dict(x=0, y=0, width=SIDE * 3, height=SIDE))
    page.evaluate("()=>{canvas.style.visibility=''}")
    page.evaluate("s=>load(s)", base64.b64encode(back).decode())
    count = page.evaluate("count")
    n = max(2, round(count / 30 * FPS))
    out.mkdir(parents=True, exist_ok=True)
    graph = "[0:v]split=3[a][b][c];" + ";".join(
        f"[{s}]crop=iw/3:ih:{i}*iw/3:0,scale={px}:{px}:flags=lanczos,format=yuv420p[v{i}]" for i, (s, px) in enumerate(zip("abc", SIZES)))
    cmd = ["ffmpeg", "-v", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", str(FPS), "-i", "-", "-filter_complex", graph]
    for i in range(3):
        cmd += ["-map", f"[v{i}]", "-c:v", "libx264", "-preset", "veryslow", "-crf", CRF, "-pix_fmt", "yuv420p", "-color_range", "tv",
                "-g", "600", "-threads", "3", "-movflags", "+faststart", "-map_metadata", "-1", str(out / f"{i+1}.mp4")]
    enc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    third = round(n / 3)
    for i in range(n):
        jpg = base64.b64decode(page.evaluate("f=>shot(f,bg)", i * count / n))
        enc.stdin.write(jpg)
        if i in (0, third):
            im = Image.open(io.BytesIO(jpg)).convert("RGB")
            w = im.width // 3
            tiles = [im.crop((k * w, 0, (k + 1) * w, im.height)) for k in range(3)]
            if i == 0:
                for k, (tile, px) in enumerate(zip(tiles, SIZES)):
                    tile.resize((px, px), Image.LANCZOS).save(out / f"{k+1}.webp", quality=62, method=6)
            if i == third:
                tiles[0].resize((360, 360), Image.LANCZOS).save(out / "thumb.webp", quality=68, method=6)
    enc.stdin.close()
    if enc.wait():
        raise SystemExit(f"{name}: ffmpeg failed")
    v = hashlib.sha1(b"".join(f.read_bytes() for f in sorted(out.iterdir()))).hexdigest()[:8]
    return {"v": v, "views": page.evaluate("CLIPS[key].v.map(v=>v[3])")}, n


def main():
    force = "--force" in sys.argv
    ids = [a for a in sys.argv[1:] if not a.startswith("--")]
    every = [e["id"] for f in ("exercises", "swap-variants") for e in json.loads((ROOT / f"content/fitness/{f}.json").read_text())]
    index = json.loads(INDEX.read_text()) if INDEX.exists() else {}
    todo = ids or [i for i in every if force or i not in index]
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--use-gl=angle", "--use-angle=metal", "--enable-gpu"])
        page = browser.new_context(viewport=dict(width=1500, height=700), device_scale_factor=2, color_scheme="light", reduced_motion="reduce", locale="en-US").new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(STUDIO.as_uri())
        page.wait_for_selector("html[data-ready]", state="attached", timeout=120000)
        page.add_style_tag(content=CSS)
        page.evaluate(JS)
        for k, i in enumerate(todo):
            index[i], n = record(page, ALIAS.get(i, i), OUT / i)
            index[i]["views"] = NAMES.get(i, index[i]["views"])
            INDEX.write_text(json.dumps({x: index[x] for x in every if x in index}, separators=(",", ":")).replace("},", "},\n") + "\n")
            size = sum(f.stat().st_size for f in (OUT / i).iterdir())
            print(f"{k+1}/{len(todo)} {i} {n} frames {size//1000} KB", errors[:2] or "", flush=True)
        browser.close()


main()
