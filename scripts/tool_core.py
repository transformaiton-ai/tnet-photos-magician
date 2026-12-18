"""Core for the Photos Magician TOOL (not a skill).

Open a folder -> scan it and its subfolders -> answer arrange questions ->
preview the plan -> copy (default) or move (explicit) into folders + tags.
Search by description is gated behind a one-time, incremental Deep Scan:
each photo is indexed once, keyed by its SHA-256 hash, so re-running only
ever scans new/changed photos. No API key: labelling is done by the user's
own Claude/GPT membership (labels file), or an optional Gemini/OpenAI key.
People (v2.1): real LOCAL face clustering (scripts/faces.py, YuNet+SFace
ONNX on this computer — faces never leave it, no cloud, no API key).
"Same person in 300 photos, name them once": name a cluster and every
photo in it is tagged. Deep Scan people_names still work alongside it.
"""
import hashlib, json, math, os, re, shutil
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp"}
REVIEW = "Review before deleting"
VERSION = "2.1.0"

def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

def _exif(im):
    date = lat = lon = None
    try:
        ex = im.getexif(); sub = ex.get_ifd(0x8769)
        raw = sub.get(36867) or sub.get(36868) or ex.get(306)
        if raw:
            date = datetime.strptime(str(raw)[:19], "%Y:%m:%d %H:%M:%S").replace(tzinfo=timezone.utc)
        gps = ex.get_ifd(0x8825)
        if gps and 2 in gps and 4 in gps:
            def deg(v):
                d, m, s = [float(x) for x in v]; return d + m / 60 + s / 3600
            lat, lon = deg(gps[2]), deg(gps[4])
            if gps.get(1) == "S": lat = -lat
            if gps.get(3) == "W": lon = -lon
            if abs(lat) < 1e-6 and abs(lon) < 1e-6: lat = lon = None
    except Exception:
        pass
    return date, lat, lon

def _sharp_dhash(path):
    try:
        import numpy as np
        from PIL import Image
        im = Image.open(path).convert("L"); im.thumbnail((384, 384))
        a = np.asarray(im, dtype=np.float32)
        lap = a[1:-1,1:-1]*-4 + a[:-2,1:-1] + a[2:,1:-1] + a[1:-1,:-2] + a[1:-1,2:]
        sharp = float(lap.var()) if lap.size else 0.0
        small = np.asarray(Image.open(path).convert("L").resize((9, 8)), dtype=np.int16)
        dh = int("".join("1" if b else "0" for b in (small[:,1:] > small[:,:-1]).flatten()), 2)
        return sharp, dh
    except Exception:
        return 999.0, None

def scan_folder(root):
    """Scan root + all subfolders. Returns list of photo dicts (originals untouched)."""
    from PIL import Image
    try:
        from pillow_heif import register_heif_opener; register_heif_opener()
    except Exception:
        pass
    root = Path(root).expanduser().resolve()
    if not root.is_dir():
        raise ValueError(f"Not a folder: {root}")
    photos = []
    for p in sorted(root.rglob("*")):
        if not p.is_file() or p.suffix.lower() not in IMAGE_EXT:
            continue
        if any(part.startswith(".") for part in p.relative_to(root).parts):
            continue
        try:
            st = p.stat()
            with Image.open(p) as im:
                date, lat, lon = _exif(im); w, h = im.size
            date = date or datetime.fromtimestamp(st.st_mtime, timezone.utc)
            sharp, dh = _sharp_dhash(p)
            photos.append({
                "src": str(p), "filename": p.name, "rel": str(p.relative_to(root)),
                "sha256": sha256_file(p), "mtime": st.st_mtime, "bytes": st.st_size,
                "date": date.isoformat(), "lat": lat, "lon": lon, "w": w, "h": h,
                "sharp": round(sharp, 1), "dh": dh, "blurry": sharp < 120,
            })
        except Exception as e:
            photos.append({"src": str(p), "filename": p.name, "error": str(e)})
    # duplicates: same hash, or near-identical dHash within 10 minutes; sharpest kept
    ok = [p for p in photos if "sha256" in p]
    by_hash = defaultdict(list)
    for p in ok: by_hash[p["sha256"]].append(p)
    for group in by_hash.values():
        if len(group) > 1:
            keep = max(group, key=lambda x: x["sharp"])
            for p in group:
                if p is not keep: p["dup_of"] = keep["filename"]
    by_time = sorted(ok, key=lambda x: x["date"])
    for i, a in enumerate(by_time):
        if a.get("dh") is None or a.get("dup_of"): continue
        for b in by_time[i+1:]:
            if (datetime.fromisoformat(b["date"]) - datetime.fromisoformat(a["date"])).total_seconds() > 600:
                break
            if b.get("dh") is not None and not b.get("dup_of") and bin(a["dh"] ^ b["dh"]).count("1") <= 4:
                keep, dup = (a, b) if a["sharp"] >= b["sharp"] else (b, a)
                dup["dup_of"] = keep["filename"]
    for p in ok: p.pop("dh", None)
    return photos

class LibraryIndex:
    """One-time Deep Scan index, keyed by photo hash: scan once, skip forever."""
    def __init__(self, path):
        self.path = Path(path).expanduser()
        self.data = {"version": VERSION, "photos": {}}
        if self.path.exists():
            try: self.data = json.loads(self.path.read_text(encoding="utf-8"))
            except Exception: pass
        self.data.setdefault("photos", {})
    def save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, ensure_ascii=False, indent=1), encoding="utf-8")
    def label(self, photo):
        return self.data["photos"].get(photo.get("sha256", ""))
    def needs_scan(self, photos):
        return [p for p in photos if "sha256" in p and not self.label(p)]
    def import_labels(self, labels):
        """labels: {sha256_or_filename: {description, people, people_names, tags, ...}}"""
        n = 0
        for key, lab in labels.items():
            if not isinstance(lab, dict): continue
            rec = {k: lab.get(k, "") for k in
                   ("cat","tag","description","people","animals","clothing","event","place","objects","text")}
            rec["people_names"] = lab.get("people_names") or []
            rec["tags"] = lab.get("tags") or ([lab["tag"]] if lab.get("tag") else [])
            rec["scanned_at"] = datetime.now(timezone.utc).isoformat()
            self.data["photos"][key] = rec; n += 1
        self.save(); return n
    def attach(self, photos):
        for p in photos:
            lab = self.label(p)
            if lab: p.update({k: lab.get(k, "") for k in
                ("cat","tag","description","people","animals","clothing","event","place","objects","text")})
            p["people_names"] = (lab or {}).get("people_names", [])
            p["tags"] = (lab or {}).get("tags", [])
            p["indexed"] = bool(lab)
        return photos

def _safe(name):
    return re.sub(r'[\\/:*?"<>|]+', "-", str(name)).strip() or "Unknown"

def folder_for(photo, rules):
    if photo.get("dup_of"): return f"{REVIEW}/Duplicates"
    if photo.get("blurry"): return f"{REVIEW}/Blurry"
    mode = rules.get("mode", "date")
    if mode == "people":
        names = [n for n in (photo.get("people_names") or []) if n]
        if not names and photo.get("people"):
            wanted = [w.strip() for w in rules.get("people_names", []) if w.strip()]
            names = [w for w in wanted if w.lower() in photo["people"].lower()]
        if names: return "People/" + _safe(names[0])
        labels = photo.get("people_cluster_labels") or []
        if labels: return "People/" + _safe(labels[0])
        if photo.get("faces_processed"): return "People/No face found"
        return "People/Needs Deep Scan" if not photo.get("indexed") else "People/No named person"
    if mode == "location":
        if photo.get("place"): return "Places/" + _safe(photo["place"])
        if photo.get("lat") is not None:
            return f"Places/Location {photo['lat']:.1f}, {photo['lon']:.1f}"
        return "Places/No location in photo"
    if mode == "topic":
        return _safe(photo.get("cat") or "Needs Deep Scan") if photo.get("indexed") else "Needs Deep Scan"
    # date (default)
    d = (photo.get("date") or "")[:10]
    if len(d) < 7: return "Undated"
    gran = rules.get("date_granularity", "year-month")
    if gran == "year": return d[:4]
    if gran == "year/month": return f"{d[:4]}/{d[5:7]}"
    return d[:7]

def plan_arrange(photos, rules):
    plan = []
    for p in photos:
        if "sha256" not in p: continue
        plan.append({"src": p["src"], "filename": p["filename"], "sha256": p["sha256"],
                     "folder": folder_for(p, rules)})
    counts = Counter(x["folder"] for x in plan)
    return {"rules": rules, "total": len(plan),
            "folders": dict(sorted(counts.items())), "items": plan}

def _xmp(photo, tags):
    items = "".join(f"<rdf:li>{t}</rdf:li>" for t in tags)
    desc = (photo.get("description") or "").replace("&","&amp;").replace("<","&lt;")
    return ('<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF '
      'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
      '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">'
      f'<dc:description><rdf:Alt><rdf:li xml:lang="x-default">{desc}</rdf:li></rdf:Alt></dc:description>'
      f'<dc:subject><rdf:Bag>{items}</rdf:Bag></dc:subject>'
      '</rdf:Description></rdf:RDF></x:xmpmeta>\n<?xpacket end="w"?>')

def apply_plan(photos, plan, dest, action="copy", write_xmp=False):
    """Copy by default. Move only when action == 'move' (explicit user choice). Never deletes."""
    if action not in ("copy", "move"):
        raise ValueError("action must be 'copy' or 'move'")
    dest = Path(dest).expanduser().resolve(); dest.mkdir(parents=True, exist_ok=True)
    by_src = {p["src"]: p for p in photos}
    entries, done = [], 0
    for item in plan["items"]:
        src = Path(item["src"]); photo = by_src.get(item["src"], {})
        if not src.exists(): continue
        d = dest / item["folder"]; d.mkdir(parents=True, exist_ok=True)
        target = d / src.name; k = 1
        while target.exists() and target.resolve() != src.resolve():
            target = d / f"{src.stem} ({k}){src.suffix}"; k += 1
        if target.resolve() != src.resolve():
            (shutil.copy2 if action == "copy" else shutil.move)(src, target)
        tags = list(photo.get("tags") or [])
        for t in [item["folder"].split("/")[-1], (photo.get("date") or "")[:4]]:
            if t and t not in tags: tags.append(t)
        if write_xmp:
            Path(str(target) + ".xmp").write_text(_xmp(photo, tags), encoding="utf-8")
        entries.append({"filename": src.name, "path": str(target.relative_to(dest)),
                        "original": str(src), "sha256": item["sha256"],
                        "date": photo.get("date",""), "lat": photo.get("lat"), "lon": photo.get("lon"),
                        "folder": item["folder"], "tags": tags,
                        "people_names": photo.get("people_names", []),
                        "description": photo.get("description",""), "people": photo.get("people",""),
                        "place": photo.get("place",""), "indexed": bool(photo.get("indexed"))})
        done += 1
    (dest / "index.json").write_text(json.dumps(
        {"tool": "TNet Photos Magician", "version": VERSION, "action": action,
         "rules": plan["rules"], "photos": entries}, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"dest": str(dest), "done": done, "action": action,
            "index": str(dest / "index.json")}

def search_description(photos, query):
    """Keyword search over Deep Scan labels. Caller must gate on needs_scan first."""
    words = [w for w in re.findall(r"[a-z0-9]+", query.lower())
             if w not in ("find","me","the","picture","photo","of","a","in","with","from")]
    hits = []
    for p in photos:
        text = " ".join(str(p.get(k) or "") for k in
            ("description","people","animals","clothing","event","place","objects","text","tag","filename")).lower()
        text += " " + " ".join(p.get("people_names") or []).lower()
        score = sum(1 for w in words if w in text)
        if words and score == len(words):
            hits.append({"filename": p["filename"], "src": p["src"], "date": p.get("date",""),
                         "description": p.get("description",""), "score": score})
    return sorted(hits, key=lambda x: -x["score"])
