"""Step 2: sort the photos into folders — and, only if the user asks for it,
learn what is in each photo (the Deep AI Scan).

TWO MODES — the basic sort is the main job, the scan is an optional bonus:

- BASIC SORT (default: just `classify.py --run RUN`). Fast, local, no AI, no
  key, no tokens. It sorts into folders by DATE (year-month, e.g. 2024-06),
  finds trips from GPS, and finds duplicates (local dHash) and blurry shots
  (local sharpness). Those go to "Review before deleting". Topic folders
  (Family, Food, Pets...) need the Deep AI Scan — without it, there is no
  model call at all, and index.json has dates and folders only, no
  descriptions.
- DEEP AI SCAN (`--deep-scan`, or `--labels FILE`). A one-time scan that
  writes one plain sentence per photo — what/who is in it, people, animals,
  clothing, event, place, objects, readable text — into a local index
  (index.json), so ALO can find a photo from a plain-English question. It
  can take hours for thousands of photos and it uses the user's AI plan
  tokens (own Claude/ChatGPT via --labels, or a Gemini/OpenAI key). If it
  runs out of tokens it stops, saves everything already done, and resumes
  with the same command after the plan resets — photos already done are
  never charged again.

- Duplicates: a local visual signature (dHash) plus a capture time within 10 minutes. The sharpest photo in each group is kept.
- Blurry shots: a local sharpness score. In the Deep AI Scan the model must also agree; in the basic sort the sharpness score alone decides.
- Trips: from the GPS stored in the photo. "Home" is the area with the most photos; consecutive days away from it are a trip.

Progress is saved after every batch (gemini.json in the run folder), so a
stopped run resumes where it left off instead of starting over.

  python scripts/classify.py --run ~/.tnet-photos-magician/runs/run1
  python scripts/classify.py --run ~/.tnet-photos-magician/runs/run1 --deep-scan --labels labels.json
"""
import argparse
import base64
import json
import math
import time
from collections import Counter
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

import numpy as np
from PIL import Image

from common import MONTHS, provider

CATS = {
    "trip": "a trip or vacation: travel scenery, a landmark, a hotel, an airport, a street in another city",
    "family": "family, children, babies, moments at home",
    "friends": "friends, events, weddings, birthdays, parties",
    "food": "food, restaurants, cafes, drinks",
    "pets": "a dog, cat, or other pet",
    "nature": "scenery and nature close to home: a sunset, the sea, a park, the sky",
    "work": "work: an office, a talk, a slide, a team, a whiteboard, a computer screen",
    "receipt": "a receipt, invoice, payment confirmation, order, or boarding pass",
    "docs": "a photo of a paper document, certificate, contract, note, or notice board",
    "saved": "a screenshot saved to come back to: a recipe, tip, post, article, idea, or product",
    "screens": "any other screenshot: a chat, settings, a map, an app screen",
    "memes": "a meme, a joke, or a funny picture from the internet",
    "shopping": "a product in a store, shopping, comparing prices",
    "other": "none of the above",
}
PROMPT = f"""You sort a person's phone camera roll. For EACH image (numbered in order), return:
- "cat": exactly one key from this list:
{json.dumps(CATS, ensure_ascii=False, indent=1)}
- "tag": 2-4 English words naming what is in the image, specific (e.g. "beach at sunset", "grocery receipt", "cake recipe").
- "description": one plain sentence saying what is in the image, e.g. "A golden retriever dog sitting on green grass in a garden."
- "people": who is in it, if anyone (e.g. "two children", "no people"), or "".
- "animals": animals in it, if any (e.g. "golden retriever dog", "orange cat"), or "".
- "clothing": clothing colours/items worth remembering (e.g. "blue sweater with apples"), or "".
- "event": the occasion, if any (e.g. "birthday", "Christmas", "trip"), or "".
- "place": where it was taken, if you can tell (e.g. "coastal street by the sea", "kitchen"), or "".
- "objects": a short comma list of the main objects (e.g. "birthday cake, candles, bunting").
- "text": any readable text in the image (e.g. "SAMPLE RECEIPT, Total 12.00"), or "".
- "blurry": true only if the image is clearly out of focus or motion-blurred.
- "accidental": true if it is an accidental shot (pocket, floor, black frame, finger).
- "sensitive": true if it shows private data (ID card, bank details, phone numbers in a private chat, passwords, nudity).
Return ONLY a JSON array with one object per image, in the same order, each with keys n,cat,tag,description,people,animals,clothing,event,place,objects,text,blurry,accidental,sensitive.
The description fields are what ALO searches later, so be specific about colours, animals, clothes and occasions — that is how a question like "find me the picture from Christmas that I wore the blue sweater with the apples" can ever be answered."""


class Fatal(Exception):
    """An error that should not be retried (bad key, out of credit)."""


def fatal_reason(msg):
    m = msg.lower()
    if "api key" in m or "api_key_invalid" in m or "permission_denied" in m or "incorrect api key" in m or " 401" in m:
        return "The API key is not valid. Create a new key and save it again."
    if "credits are depleted" in m or "insufficient_quota" in m or "billing" in m or " 402" in m:
        return "The model provider account is out of credit. Add credit (or switch keys) and run again: everything already classified is saved."
    return None


def ask_gemini(key, model, idxs, run):
    from google import genai
    from google.genai import types
    cl = genai.Client(api_key=key, http_options=types.HttpOptions(timeout=120000))
    parts = []
    for k, i in enumerate(idxs, 1):
        parts.append(types.Part.from_text(text=f"Image {k}:"))
        parts.append(types.Part.from_bytes(data=(run / "cls" / f"{i:05d}.jpg").read_bytes(), mime_type="image/jpeg"))
    parts.append(types.Part.from_text(text=PROMPT))
    r = cl.models.generate_content(model=model, contents=parts, config=types.GenerateContentConfig(
        response_mime_type="application/json", temperature=0.2))
    return json.loads(r.text)


def ask_openai(key, model, idxs, run):
    content = []
    for k, i in enumerate(idxs, 1):
        b64 = base64.b64encode((run / "cls" / f"{i:05d}.jpg").read_bytes()).decode()
        content += [{"type": "input_text", "text": f"Image {k}:"},
                    {"type": "input_image", "image_url": f"data:image/jpeg;base64,{b64}", "detail": "low"}]
    content.append({"type": "input_text", "text": PROMPT + '\nWrap the array as {"items": [...]}.'})
    body = {"model": model, "input": [{"role": "user", "content": content}],
            "text": {"format": {"type": "json_object"}}, "reasoning": {"effort": "low"}}
    req = urllib.request.Request("https://api.openai.com/v1/responses", data=json.dumps(body).encode(),
                                 headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            out = json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{e.code} {e.read().decode()[:300]}")
    text = "".join(c.get("text", "") for o in out.get("output", []) if o.get("type") == "message"
                   for c in o.get("content", []) if c.get("type") == "output_text")
    j = json.loads(text)
    return j.get("items", j) if isinstance(j, dict) else j


def classify_batch(prov, model, run, idxs):
    name, key = prov
    for attempt in range(5):
        try:
            arr = (ask_gemini if name == "gemini" else ask_openai)(key, model, idxs, run)
            if len(arr) == len(idxs):
                return {i: a for i, a in zip(idxs, arr)}
            got = {idxs[a["n"] - 1]: a for a in arr if isinstance(a.get("n"), int) and 1 <= a["n"] <= len(idxs)}
            if got:
                return got
        except Exception as e:
            why = fatal_reason(str(e))
            if why:
                raise Fatal(why)
            print("retry", attempt, str(e)[:160], flush=True)
            time.sleep(5 * (attempt + 1))  # rate limit (especially on the free tier): wait and try again
    return {}


def dhash(path, size=8):
    a = np.asarray(Image.open(path).convert("L").resize((size + 1, size), Image.LANCZOS), dtype=np.int16)
    return int("".join("1" if b else "0" for b in (a[:, 1:] > a[:, :-1]).flatten()), 2)


def sharpness(path):
    a = np.asarray(Image.open(path).convert("L"), dtype=np.float32)
    lap = a[1:-1, 1:-1] * -4 + a[:-2, 1:-1] + a[2:, 1:-1] + a[1:-1, :-2] + a[1:-1, 2:]
    return float(lap.var())


def km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--model", help="default: gemini-3-flash-preview, or gpt-5.4-mini when the key is for OpenAI")
    ap.add_argument("--local-only", action="store_true",
                    help="Basic sort only: date folders, trips, duplicates and blurry — no AI, no key, no tokens. This is the default when no scan flag is given.")
    ap.add_argument("--deep-scan", action="store_true",
                    help="OPT-IN bonus: a vision model (or your own Claude, with --labels) learns what is in every photo and writes it into index.json. Can take hours for thousands of photos and uses your AI plan tokens. Resumable: run the same command again after your plan resets.")
    ap.add_argument("--labels", help="JSON file of labels written by the user's own Claude/ChatGPT (their plan tokens, no key needed): {\"<i>\": {cat, tag, description, people, animals, clothing, event, place, objects, text, blurry, accidental, sensitive}} — see SKILL.md 'Ask your assistant'. When given, no vision model is called. Implies --deep-scan.")
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()
    run = Path(args.run).expanduser()
    meta = json.loads((run / "meta.json").read_text(encoding="utf-8"))

    # Mode: the basic sort is the default. The Deep AI Scan is opt-in only.
    deep = bool(args.deep_scan or args.labels or args.model)
    if args.local_only and deep:
        raise SystemExit("Pick one: --local-only (basic sort, no AI) or --deep-scan (the optional scan). Not both.")
    if not deep:
        print("Basic sort: date folders, trips, duplicates and blurry — local only, no AI, no key, no tokens.", flush=True)
        print("Topic folders (Family, Food, Pets...) need the optional Deep AI Scan:", flush=True)
        print("  python scripts/classify.py --run " + str(run) + " --deep-scan", flush=True)
        print("That scan can take hours and uses your AI plan tokens — it is your choice, not a requirement.", flush=True)

    # 1. Classify content — only in a Deep AI Scan. The basic sort skips this whole section.
    cache_f = run / "gemini.json"
    cache = {int(k): v for k, v in json.loads(cache_f.read_text()).items()} if cache_f.exists() else {}
    cache = {k: v for k, v in cache.items() if v.get("tag")}
    if not deep:
        cache = {}
    elif args.labels:
        # Claude-first path: labels were written by the user's own assistant from the 384px copies.
        lab = json.loads(Path(args.labels).expanduser().read_text(encoding="utf-8"))
        new = {int(k): v for k, v in lab.items() if isinstance(v, dict) and v.get("tag")}
        already = len(cache)
        cache.update(new)
        added = len(cache) - already
        # Persist immediately: if this run stops part-way, the labels already
        # written are kept and the next run does not pay for them again.
        cache_f.write_text(json.dumps(cache, ensure_ascii=False))
        print(f"labels: {added} new labels from your assistant ({already} already saved from before), {len(cache)} of {len(meta)} photos labelled in total — no model call, no key needed", flush=True)
        prov = None
    else:
        try:
            prov = provider()
        except SystemExit:
            raise SystemExit("Deep AI Scan: no API key found. Either save a key in ~/.tnet-photos-magician/.env (GEMINI_API_KEY=... or OPENAI_API_KEY=...), or let your own Claude label the photos instead: classify.py --run RUN --deep-scan --labels labels.json (your Claude plan tokens, no key). Run without --deep-scan for the basic sort, which needs no key at all.")
    model = args.model or ("gemini-3-flash-preview" if deep and not args.labels and prov and prov[0] == "gemini" else "gpt-5.4-mini")
    if deep and not args.labels:
        print(f"Deep AI Scan with model: {prov[0]} / {model}", flush=True)
        print("This can take hours for thousands of photos and uses your AI plan tokens.", flush=True)
        print("If it stops (tokens run out, or you stop it), run the SAME command again after your plan resets —", flush=True)
        print("photos already done are saved and are not charged again.", flush=True)
    for size in ((10, 4, 1) if deep and not args.labels else (1,)):  # anything missed in a large batch is tried again in smaller batches
        todo = [m["i"] for m in meta if m["i"] not in cache]
        if not todo:
            break
        if args.labels:
            if todo:
                print(f"labels: {len(todo)} photos had no label in {args.labels} — left unlabelled for now.", flush=True)
                print("Label them with your assistant (in batches — stop any time, the labels file keeps what is done),", flush=True)
                print("then run the same command again. Or run the scan with a key instead.", flush=True)
            break
        if not deep:
            break
        batches = [todo[k:k + size] for k in range(0, len(todo), size)]
        print(f"classify: {len(todo)} images, batch {size}", flush=True)
        done = 0
        try:
            with ThreadPoolExecutor(args.workers) as ex:
                for res in ex.map(lambda b: classify_batch(prov, model, run, b), batches):
                    cache.update(res); done += 1
                    # Save after EVERY batch: if the run is interrupted, nothing
                    # already classified is lost or charged again.
                    cache_f.write_text(json.dumps(cache, ensure_ascii=False))
                    if done % 10 == 0:
                        print(f"  {min(done * size, len(todo))}/{len(todo)}", flush=True)
        except Fatal as e:
            cache_f.write_text(json.dumps(cache, ensure_ascii=False))
            raise SystemExit(f"Stopped: {e}\nStopped at photo {len(cache)} of {len(meta)} — run the same command again after your plan resets; photos already done are saved and are not charged again.")
        except KeyboardInterrupt:
            cache_f.write_text(json.dumps(cache, ensure_ascii=False))
            raise SystemExit(f"\nStopped by you at photo {len(cache)} of {len(meta)} — run the same command again to resume; photos already done are saved and are not charged again.")
        cache_f.write_text(json.dumps(cache, ensure_ascii=False))
    if deep and not args.labels:
        missing = [m["i"] for m in meta if m["i"] not in cache]
        if missing:
            print(f"Deep AI Scan: {len(missing)} of {len(meta)} photos are still unlabelled (rate limit or a batch that failed).", flush=True)
            print("Run the same command again to finish them — the labelled ones are saved and will not be charged again.", flush=True)

    # 2. Sharpness, signatures, and a first assignment
    for m in meta:
        p = run / "cls" / f"{m['i']:05d}.jpg"
        g = cache.get(m["i"], {})
        m["sharp"] = sharpness(p)
        m["dh"] = dhash(p)
        m["cat"] = g.get("cat") if g.get("cat") in CATS else "other"
        m["tag"] = g.get("tag", "")
        # ALO index fields: plain words about the photo, so a plain-English question can find it later.
        m["description"] = str(g.get("description") or "").strip()
        m["people"] = str(g.get("people") or "").strip()
        m["animals"] = str(g.get("animals") or "").strip()
        m["clothing"] = str(g.get("clothing") or "").strip()
        m["event"] = str(g.get("event") or "").strip()
        m["place"] = str(g.get("place") or "").strip()
        m["objects"] = str(g.get("objects") or "").strip()
        m["text"] = str(g.get("text") or "").strip()
        m["sensitive"] = bool(g.get("sensitive"))
        if deep:
            m["blurry"] = bool(g.get("blurry")) and m["sharp"] < 120
        else:
            # Basic sort: no model, so the local sharpness score alone decides.
            m["blurry"] = m["sharp"] < 120
        m["accidental"] = bool(g.get("accidental"))
        m["ts"] = datetime.fromisoformat(m["date"]).timestamp()

    # 3. Duplicates: only neighbors in time are compared (fast even at 10,000 photos). The sharpest in each group is kept
    by_time = sorted(meta, key=lambda m: m["ts"])
    keep_of = {}
    for k, a in enumerate(by_time):
        for b in by_time[k + 1:]:
            if b["ts"] - a["ts"] > 600:
                break
            lim = 1 if (a["screenshot"] or b["screenshot"]) else 4  # screenshots of the same app look alike even when they differ
            if bin(a["dh"] ^ b["dh"]).count("1") <= lim:
                ra, rb = keep_of.get(a["i"], a["i"]), keep_of.get(b["i"], b["i"])
                if ra == rb:
                    continue
                best = max((ra, rb), key=lambda i: meta[i]["sharp"])
                worse = rb if best == ra else ra
                for x, r in list(keep_of.items()):
                    if r == worse:
                        keep_of[x] = best
                keep_of[worse] = best
    for m in meta:
        m["dup_of"] = keep_of.get(m["i"])

    # 4. Trips from GPS: home = the cell (about 50 km) with the most photos
    geo = [m for m in meta if m.get("lat") is not None]
    trip_of = {}
    if len(geo) >= 10:
        cells = Counter((round(m["lat"] * 2) / 2, round(m["lon"] * 2) / 2) for m in geo)
        home = cells.most_common(1)[0][0]
        away = sorted([m for m in geo if km((m["lat"], m["lon"]), home) > 80], key=lambda m: m["ts"])
        groups, cur = [], []
        for m in away:  # a gap of more than three days starts a new trip
            if cur and m["ts"] - cur[-1]["ts"] > 3 * 86400:
                groups.append(cur); cur = []
            cur.append(m)
        if cur:
            groups.append(cur)
        names = Counter()
        for g in groups:
            if len(g) < 8:
                for m in g:
                    trip_of[m["i"]] = "*"
                continue
            d = datetime.fromtimestamp(g[len(g) // 2]["ts"])
            name = f"{MONTHS[d.month - 1]} {d.year}"
            names[name] += 1
            if names[name] > 1:
                name += f" ({names[name]})"
            for m in g:
                trip_of[m["i"]] = name
        print("home cell:", home, "| trips:", sorted(set(trip_of.values())))
    for m in meta:
        m["trip"] = trip_of.get(m["i"]) or ("*" if m["cat"] == "trip" else None)

    # 5. Final assignment
    for m in meta:
        if m["dup_of"] is not None:
            m["album"] = "dupes"
        elif m["blurry"] or m["accidental"]:
            m["album"] = "blurry"
        elif m["trip"]:
            m["album"] = "trip" if m["trip"] == "*" else "trip:" + m["trip"]
        elif not deep:
            # Basic sort: folders by date (year-month). Topic folders need the scan.
            m["album"] = (m.get("date") or "")[:7] or "undated"
        else:
            m["album"] = "receipt" if m["cat"] == "docs" else m["cat"]
        m.pop("dh", None)
    (run / "sorted.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    # ALO index: one searchable record per photo, kept local in the run folder. Ask ALO searches this file —
    # no key, no upload. Your own Claude/ChatGPT can also read it and answer questions about the gallery.
    # In a basic sort the descriptions are empty (no scan ran yet) — only filename, date and album are known.
    # organize.py --apply copies this index into the destination folder too, with each photo's new path in it.
    index = []
    for m in meta:
        search_text = " ".join(str(m.get(k) or "") for k in
                               ("cat", "tag", "description", "people", "animals", "clothing",
                                "event", "place", "objects", "text", "album", "filename"))
        index.append({"i": m["i"], "filename": m.get("filename", ""), "src": m.get("src", ""),
                      "date": m.get("date", ""),
                      "album": m.get("album", ""), "cat": m.get("cat", ""), "tag": m.get("tag", ""),
                      "description": m.get("description", ""), "people": m.get("people", ""),
                      "animals": m.get("animals", ""), "clothing": m.get("clothing", ""),
                      "event": m.get("event", ""), "place": m.get("place", ""),
                      "objects": m.get("objects", ""), "text": m.get("text", ""),
                      "search_text": search_text})
    (run / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"index: {len(index)} photos in index.json — ask ALO, or your assistant, to search it")
    if not deep:
        print("Basic sort done — no AI, no key, no tokens used. Topic folders and Ask ALO need the optional Deep AI Scan:")
        print(f"  python scripts/classify.py --run {run} --deep-scan")
        print("It can take hours and uses your AI plan tokens. It is your choice.")
    else:
        n_desc = sum(1 for m in meta if m.get("description"))
        print(f"Deep AI Scan: {n_desc} of {len(meta)} photos have a description in index.json.")
    c = Counter(m["album"] for m in meta)
    for k, v in c.most_common():
        print(f"{v:6d}  {k}")
    freed = sum(m.get("bytes") or 0 for m in meta if m["album"] in ("dupes", "blurry"))
    print(f"review before delete: {c['dupes'] + c['blurry']} images, {freed / 1e6:.0f}MB")


if __name__ == "__main__":
    main()
