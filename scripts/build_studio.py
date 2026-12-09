"""Step 3: the animated studio. A wall of every photo, one button, and they fly into albums.

Also carries the ALO index into the studio: each photo's description goes into data.js, and
index.json is copied next to the studio, so "Ask ALO" works offline and your own Claude/ChatGPT
can read the index and answer questions about the gallery.

Creates RUN/studio/index.html, which opens in a browser (no server). Record the screen and you have a video.
Up to 1,200 photos go into the studio (a random sample when there are more), so it stays smooth on any computer.
The counters show the numbers for the whole gallery: each tile then stands for several photos.
Photos the model marked as sensitive (IDs, bank details, private chats) are blurred in the studio, so nothing private shows up on camera.

  python scripts/build_studio.py --run RUN [--title "My gallery"]
"""
import argparse
import json
import random
import shutil
import webbrowser
from collections import Counter, defaultdict
from pathlib import Path

from PIL import Image, ImageFilter

from common import album_name

HERE = Path(__file__).resolve().parent.parent
TILE, COLS, MAX = 160, 40, 1200
MAX_CARDS = 13  # past this, the cards are too crowded for one screen


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--title", default="My gallery")
    ap.add_argument("--no-open", action="store_true")
    args = ap.parse_args()
    run = Path(args.run).expanduser()
    meta = json.loads((run / "sorted.json").read_text(encoding="utf-8"))
    total_all = len(meta)
    if len(meta) > MAX:
        random.Random(7).shuffle(meta)
        meta = meta[:MAX]
    meta.sort(key=lambda m: m["date"])  # oldest at the top, newest at the bottom, like a camera roll

    # Albums that are too small join "Miscellaneous"; small trips join "Trips"
    sizes = Counter(m["album"] for m in meta)
    for m in meta:
        a = m["album"]
        if a.startswith("trip:") and sizes[a] < 10:
            m["viz"] = "trip"
        elif a not in ("dupes", "blurry") and not a.startswith("trip") and sizes[a] < 6:
            m["viz"] = "other"
        else:
            m["viz"] = a
    sizes = Counter(m["viz"] for m in meta)
    keep = [a for a, _ in sizes.most_common() if a not in ("dupes", "blurry")]
    if len(keep) > MAX_CARDS:
        spill = set(keep[MAX_CARDS - 1:])
        for m in meta:
            if m["viz"] in spill:
                m["viz"] = "other"
        sizes = Counter(m["viz"] for m in meta)
        keep = [a for a, _ in sizes.most_common() if a not in ("dupes", "blurry")]
    review = [a for a in ("dupes", "blurry") if sizes.get(a)]
    if len(review) == 2:  # the studio shows a single review card
        for m in meta:
            if m["viz"] == "blurry":
                m["viz"] = "dupes"
        review = ["dupes"]
        sizes = Counter(m["viz"] for m in meta)
    albums = [{"id": a, "name": album_name(a), "kind": "keep", "n": sizes[a]} for a in keep]
    albums += [{"id": a, "name": "Duplicates and blurry" if a == "dupes" else album_name(a), "kind": "del", "n": sizes[a]} for a in review]

    out = run / "studio"
    out.mkdir(exist_ok=True)
    rows = (len(meta) + COLS - 1) // COLS
    atlas = Image.new("RGB", (COLS * TILE, rows * TILE), (10, 18, 38))
    for k, m in enumerate(meta):
        im = Image.open(run / "thumbs" / f"{m['i']:05d}.jpg").convert("RGB").resize((TILE, TILE), Image.LANCZOS)
        if m.get("sensitive"):
            im = im.filter(ImageFilter.GaussianBlur(18))
        atlas.paste(im, ((k % COLS) * TILE, (k // COLS) * TILE))
    atlas.save(out / "atlas.jpg", quality=82)

    # "d" is the ALO description: what the photo shows, in plain words. The studio's Ask ALO box
    # searches it (keyword matching, no key). "fn" is the file name, shown with each match.
    items = [{"i": k, "a": m["viz"], "tag": m.get("tag", ""), "mb": round((m.get("bytes") or 0) / 1e6, 2),
              "s": 1 if m.get("sensitive") else 0,
              "d": " ".join(str(m.get(k2) or "") for k2 in
                            ("description", "people", "animals", "clothing", "event", "place", "objects", "text")),
              "fn": m.get("filename", ""),
              "date": (m.get("date") or "")[:10]} for k, m in enumerate(meta)]
    # Opening photos shown large: one from each of the biggest albums, and one from the duplicates
    intro = [a["id"] for a in albums if a["kind"] == "keep"][:5] + review[:1]
    n = len(meta)
    sub = f"{total_all:,} photos"
    # hasDescriptions: True only when the Deep AI Scan wrote descriptions into
    # the index. A basic sort leaves them empty — then the studio's Ask ALO
    # panel is LOCKED (no trick) and only year/name search works.
    has_desc = any(m.get("description") or m.get("tag") for m in meta)
    data = {"cols": COLS, "tile": TILE, "albums": albums, "items": items, "total": n, "intro": intro,
            "eyebrow": args.title, "sub": sub, "displayTotal": total_all, "hasDescriptions": has_desc,
            "freedMB": round(sum(x["mb"] for x in items if x["a"] in review), 1)}
    (out / "data.js").write_text("window.SORT_DATA=" + json.dumps(data, ensure_ascii=False) + ";", encoding="utf-8")
    shutil.copy(HERE / "studio" / "studio.html", out / "index.html")
    shutil.copy(HERE / "studio" / "logo.png", out / "logo.png")
    shutil.copy(HERE / "studio" / "transformaiton-logo.png", out / "transformaiton-logo.png")
    shutil.copy(HERE / "studio" / "alo-magician.png", out / "alo-magician.png")
    if (run / "index.json").exists():
        shutil.copy(run / "index.json", out / "index.json")
    print("albums:")
    for a in albums:
        print(f"  {a['n']:5d}  {a['name']}")
    page = (out / "index.html").resolve()
    print("->", page)
    if not args.no_open:
        webbrowser.open(page.as_uri())


if __name__ == "__main__":
    main()
