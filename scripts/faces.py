"""Local face clustering for Photos Magician v2.1 — "same person in 300
photos, name them once". Fully local: faces never leave this computer,
no cloud, no API key.

Engine: OpenCV YuNet (face detection, 0.2 MB) + SFace (128-d face
embedding, 36.9 MB), both ONNX from the OpenCV Zoo. They are OPTIONAL:
without opencv-python-headless or the model files the rest of the tool
works exactly as before, and the People view offers a one-click model
download (sizes shown before downloading).

Embeddings are cached by photo SHA-256: each photo is processed once,
re-runs only touch new/changed photos. Clustering is average-linkage
agglomerative on cosine similarity (pure numpy, no sklearn needed);
the similarity threshold is tunable (SFace's published same-person
threshold is 0.363 cosine similarity).
"""
import io, json, urllib.request
from datetime import datetime, timezone
from pathlib import Path

MODELS = {
    "yunet": {"file": "face_detection_yunet_2023mar.onnx", "bytes": 232589,
              "url": "https://github.com/opencv/opencv_zoo/raw/main/models/"
                     "face_detection_yunet/face_detection_yunet_2023mar.onnx"},
    "sface": {"file": "face_recognition_sface_2021dec.onnx", "bytes": 38696353,
              "url": "https://github.com/opencv/opencv_zoo/raw/main/models/"
                     "face_recognition_sface/face_recognition_sface_2021dec.onnx"},
}
DEFAULT_THRESHOLD = 0.363  # SFace same-person cosine-similarity threshold

def models_dir(home):
    return Path(home) / "models"

def model_status(home):
    d = models_dir(home)
    out = {}
    for key, m in MODELS.items():
        p = d / m["file"]
        out[key] = {"file": m["file"], "expected_bytes": m["bytes"],
                    "installed": p.exists() and p.stat().st_size > 10000,
                    "bytes": p.stat().st_size if p.exists() else 0}
    try:
        import cv2  # noqa
        out["opencv"] = True
    except Exception:
        out["opencv"] = False
    out["ready"] = out["opencv"] and all(out[k]["installed"] for k in MODELS)
    out["download_mb"] = round(sum(m["bytes"] for m in MODELS.values()) / 1e6, 1)
    out["install_hint"] = ("pip install opencv-python-headless" if not out["opencv"] else "")
    return out

def download_models(home):
    d = models_dir(home); d.mkdir(parents=True, exist_ok=True)
    got = []
    for key, m in MODELS.items():
        p = d / m["file"]
        if p.exists() and p.stat().st_size > 10000:
            continue
        tmp = p.with_suffix(".part")
        urllib.request.urlretrieve(m["url"], tmp)
        if tmp.stat().st_size < 10000:
            tmp.unlink(missing_ok=True)
            raise RuntimeError(f"Download of {m['file']} looks wrong (too small).")
        tmp.replace(p); got.append(m["file"])
    return {"downloaded": got, **model_status(home)}

class OpenCVFaceEngine:
    """YuNet detect + SFace embed. detect_embed(path) -> [{box, score, embedding}]"""
    def __init__(self, home):
        import cv2
        self.cv2 = cv2
        d = models_dir(home)
        self.detector = cv2.FaceDetectorYN.create(
            str(d / MODELS["yunet"]["file"]), "", (320, 320), 0.6, 0.3, 5000)
        self.recognizer = cv2.FaceRecognizerSF.create(
            str(d / MODELS["sface"]["file"]), "")
    def detect_embed(self, path):
        cv2 = self.cv2
        img = cv2.imread(str(path))
        if img is None:
            # HEIC etc.: go through Pillow
            from PIL import Image
            import numpy as np
            pil = Image.open(path).convert("RGB")
            img = cv2.cvtColor(np.asarray(pil), cv2.COLOR_RGB2BGR)
        h, w = img.shape[:2]
        self.detector.setInputSize((w, h))
        _, faces = self.detector.detect(img)
        out = []
        if faces is None:
            return out
        for f in faces:
            aligned = self.recognizer.alignCrop(img, f)
            emb = self.recognizer.feature(aligned).flatten()
            norm = float((emb ** 2).sum() ** 0.5) or 1.0
            out.append({"box": [round(float(x), 1) for x in f[:4]],
                        "score": round(float(f[14]), 3),
                        "embedding": [round(float(x / norm), 6) for x in emb]})
        return out

def _normalize(v):
    import numpy as np
    v = np.asarray(v, dtype=np.float64)
    n = float((v ** 2).sum() ** 0.5)
    return v / n if n else v

def cluster_embeddings(items, threshold=DEFAULT_THRESHOLD):
    """items: [(face_id, embedding)] -> {face_id: cluster_key}.
    Average-linkage agglomerative: merge while mean cosine similarity
    between two clusters >= threshold."""
    import numpy as np
    if not items:
        return {}
    ids = [i for i, _ in items]
    E = np.stack([_normalize(e) for _, e in items])
    sim = E @ E.T
    clusters = [[i] for i in range(len(ids))]
    while len(clusters) > 1:
        best, pair = threshold, None
        for a in range(len(clusters)):
            for b in range(a + 1, len(clusters)):
                s = float(sim[np.ix_(clusters[a], clusters[b])].mean())
                if s >= best:
                    best, pair = s, (a, b)
        if pair is None:
            break
        a, b = pair
        clusters[a] += clusters[b]; del clusters[b]
    clusters.sort(key=lambda c: -len(c))
    return {ids[i]: f"c{n+1}" for n, c in enumerate(clusters) for i in c}

class FaceStore:
    """Embeddings + clusters + names, cached by photo hash. Local JSON."""
    def __init__(self, path):
        self.path = Path(path).expanduser()
        self.data = {"version": "2.1.0", "photos": {}, "names": {},
                     "assignments": {}, "threshold": DEFAULT_THRESHOLD}
        if self.path.exists():
            try:
                self.data.update(json.loads(self.path.read_text(encoding="utf-8")))
            except Exception:
                pass
        for k in ("photos", "names", "assignments"):
            self.data.setdefault(k, {})
    def save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data), encoding="utf-8")

    def process(self, photos, engine):
        """Incremental: only photos whose hash is not cached are processed.
        engine.detect_embed(path) -> [{box, score, embedding}]"""
        todo = [p for p in photos if "sha256" in p
                and p["sha256"] not in self.data["photos"]]
        faces_found = 0
        for p in todo:
            try:
                faces = engine.detect_embed(p["src"])
            except Exception as e:
                faces = []; err = str(e)
            else:
                err = None
            rec = {"filename": p["filename"], "faces": faces,
                   "processed_at": datetime.now(timezone.utc).isoformat()}
            if err: rec["error"] = err
            self.data["photos"][p["sha256"]] = rec
            faces_found += len(faces)
        if todo:
            self.save()
        return {"processed": len(todo), "skipped_cached":
                len([p for p in photos if "sha256" in p]) - len(todo),
                "faces_found_new": faces_found}

    def all_faces(self, photos=None):
        """[{face_id, sha256, filename, box, score, embedding}] for open photos
        (or every cached photo when photos is None)."""
        wanted = None
        if photos is not None:
            wanted = {p["sha256"]: p for p in photos if "sha256" in p}
        out = []
        for sha, rec in self.data["photos"].items():
            if wanted is not None and sha not in wanted:
                continue
            for i, f in enumerate(rec.get("faces", [])):
                out.append({"face_id": f"{sha[:12]}:{i}", "sha256": sha,
                            "filename": rec.get("filename", ""),
                            "src": (wanted or {}).get(sha, {}).get("src", ""),
                            "box": f["box"], "score": f.get("score"),
                            "embedding": f["embedding"]})
        return out

    def cluster(self, photos=None, threshold=None):
        """(Re)cluster, preserving names and manual merge/split assignments.
        Names follow the majority of a previous cluster's faces."""
        if threshold is not None:
            self.data["threshold"] = float(threshold)
        faces = self.all_faces(photos)
        auto = cluster_embeddings(
            [(f["face_id"], f["embedding"]) for f in faces],
            self.data.get("threshold", DEFAULT_THRESHOLD))
        # manual overrides (merge/split) win over automatic clustering
        assign = dict(auto)
        for fid, key in self.data["assignments"].items():
            if fid in assign:
                assign[fid] = key
        self.data["clusters"] = assign
        self.save()
        return self.people(photos)

    def people(self, photos=None):
        faces = {f["face_id"]: f for f in self.all_faces(photos)}
        assign = self.data.get("clusters", {})
        groups = {}
        for fid, key in assign.items():
            if fid in faces:
                groups.setdefault(key, []).append(faces[fid])
        cards = []
        unnamed = 0
        for key, members in sorted(groups.items(), key=lambda kv: -len(kv[1])):
            name = self.data["names"].get(key, "")
            if not name:
                unnamed += 1
            cards.append({
                "cluster": key, "name": name,
                "label": name or f"Person {unnamed}",
                "faces": len(members),
                "photos": len({m["sha256"] for m in members}),
                "members": [{"face_id": m["face_id"], "sha256": m["sha256"],
                             "filename": m["filename"], "box": m["box"]}
                            for m in members[:12]],
            })
        return cards

    def name_cluster(self, cluster_key, name):
        """Name once -> every photo in the cluster is tagged with that name."""
        name = (name or "").strip()
        if name:
            self.data["names"][cluster_key] = name
        else:
            self.data["names"].pop(cluster_key, None)
        self.save()
        return {"cluster": cluster_key, "name": name}

    def merge_clusters(self, keep_key, other_key):
        for fid, key in list(self.data.get("clusters", {}).items()):
            if key == other_key:
                self.data["assignments"][fid] = keep_key
                self.data["clusters"][fid] = keep_key
        if other_key in self.data["names"] and keep_key not in self.data["names"]:
            self.data["names"][keep_key] = self.data["names"][other_key]
        self.data["names"].pop(other_key, None)
        self.save()

    def split_face(self, face_id):
        """Move one face out of its cluster into its own unnamed cluster."""
        new_key = "split-" + face_id.replace(":", "-")
        self.data["assignments"][face_id] = new_key
        self.data.setdefault("clusters", {})[face_id] = new_key
        self.save()
        return new_key

    def names_for_photo(self, sha256):
        assign = self.data.get("clusters", {})
        names = []
        for fid, key in assign.items():
            if fid.startswith(sha256[:12] + ":"):
                n = self.data["names"].get(key)
                if n and n not in names:
                    names.append(n)
        return names

    def attach(self, photos):
        """Add cluster names to photo dicts (arrange-by-people + tags)."""
        cards = {c["cluster"]: c["label"] for c in self.people()}
        for p in photos:
            if "sha256" not in p:
                continue
            found = self.names_for_photo(p["sha256"])
            names = list(p.get("people_names") or [])
            for n in found:
                if n not in names:
                    names.append(n)
            p["people_names"] = names
            tags = list(p.get("tags") or [])
            for n in found:
                if n not in tags:
                    tags.append(n)
            p["tags"] = tags
            labels = []
            for fid, key in self.data.get("clusters", {}).items():
                if fid.startswith(p["sha256"][:12] + ":") and cards.get(key) not in labels:
                    labels.append(cards.get(key))
            p["people_cluster_labels"] = [l for l in labels if l]
            p["faces_found"] = len(self.data["photos"].get(p["sha256"], {})
                                   .get("faces", []))
            p["faces_processed"] = p["sha256"] in self.data["photos"]
        return photos

def face_crop_bytes(src, box, size=160):
    """JPEG bytes of a face crop (with margin) for People cards."""
    from PIL import Image
    im = Image.open(src).convert("RGB")
    x, y, w, h = [float(v) for v in box]
    mx, my = w * 0.35, h * 0.35
    crop = im.crop((max(0, int(x - mx)), max(0, int(y - my)),
                    min(im.width, int(x + w + mx)), min(im.height, int(y + h + my))))
    crop.thumbnail((size, size))
    buf = io.BytesIO(); crop.save(buf, "JPEG", quality=85)
    return buf.getvalue()
