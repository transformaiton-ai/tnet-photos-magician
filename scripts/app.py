"""TNet Photos Magician — the TOOL. Double-click / one command, no skill, no slash command.

  python scripts/app.py            # opens http://127.0.0.1:8765 in your browser

Open Folder -> scans the folder and subfolders -> answer how to arrange
(by date / people's names / locations / topics) -> preview -> copy or move.
"Search by description of the image" asks permission for the one-time Deep
Scan first (warns it may take a long time), then searches the local index.
Deep Scan labelling uses your own Claude/GPT membership (labels file, no API
key) or an optional Gemini/OpenAI key. Each photo is scanned once, by hash.
Local only: the server binds 127.0.0.1 and nothing is uploaded by the sort.
"""
import argparse, json, os, sys, threading, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import HOME
from tool_core import LibraryIndex, scan_folder, plan_arrange, apply_plan, search_description, VERSION
from faces import FaceStore, OpenCVFaceEngine, model_status, download_models, face_crop_bytes

HERE = Path(__file__).resolve().parent.parent
STATE = {"root": None, "photos": [], "plan": None}
INDEX = LibraryIndex(HOME / "library-index.json")
FACES = FaceStore(HOME / "faces.json")
def attach_all(photos):
    return FACES.attach(INDEX.attach(photos))

def pick_folder_native():
    try:
        import tkinter as tk
        from tkinter import filedialog
        root = tk.Tk(); root.withdraw(); root.attributes("-topmost", True)
        path = filedialog.askdirectory(title="Choose the folder with your pictures")
        root.destroy(); return path or None
    except Exception:
        return None

def summary():
    photos = STATE["photos"]
    need = INDEX.needs_scan(photos)
    return {"root": STATE["root"], "total": len([p for p in photos if "sha256" in p]),
            "errors": len([p for p in photos if "error" in p]),
            "duplicates": sum(1 for p in photos if p.get("dup_of")),
            "blurry": sum(1 for p in photos if p.get("blurry")),
            "with_gps": sum(1 for p in photos if p.get("lat") is not None),
            "indexed": len(photos) - len(need) - len([p for p in photos if "error" in p]),
            "needs_scan": len(need), "version": VERSION,
            "faces_processed": sum(1 for p in photos if p.get("faces_processed")),
            "faces_found": sum(p.get("faces_found", 0) for p in photos)}

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body))); self.end_headers()
        self.wfile.write(body)
    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}") if n else {}
    def do_GET(self):
        u = urlparse(self.path)
        files = {"/": ("studio/tool.html", "text/html"),
                 "/alo-magician.png": ("studio/alo-magician.png", "image/png"),
                 "/transformaiton-logo.png": ("studio/transformaiton-logo.png", "image/png")}
        if u.path in files:
            rel, ctype = files[u.path]; data = (HERE / rel).read_bytes()
            self.send_response(200); self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data))); self.end_headers()
            self.wfile.write(data); return
        if u.path == "/api/state": return self._json(summary())
        if u.path == "/api/people/status":
            return self._json({**model_status(HOME), "people": FACES.people(STATE["photos"]),
                               "threshold": FACES.data.get("threshold")})
        if u.path == "/api/face-crop":
            q = parse_qs(u.query); sha = (q.get("sha") or [""])[0]
            i = int((q.get("i") or ["0"])[0])
            photo = next((p for p in STATE["photos"] if p.get("sha256") == sha), None)
            rec = FACES.data["photos"].get(sha, {})
            if not photo or i >= len(rec.get("faces", [])):
                return self._json({"error": "no such face"}, 404)
            data = face_crop_bytes(photo["src"], rec["faces"][i]["box"])
            self.send_response(200); self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(data))); self.end_headers()
            self.wfile.write(data); return
        self._json({"error": "not found"}, 404)
    def do_POST(self):
        u = urlparse(self.path)
        try:
            b = self._body()
            if u.path == "/api/pick-folder":
                path = pick_folder_native()
                return self._json({"path": path, "native": bool(path)})
            if u.path == "/api/open-folder":
                root = (b.get("path") or "").strip()
                if not root: return self._json({"error": "Choose a folder first."}, 400)
                STATE["photos"] = attach_all(scan_folder(root))
                STATE["root"] = str(Path(root).expanduser().resolve()); STATE["plan"] = None
                return self._json(summary())
            if u.path == "/api/plan":
                if not STATE["photos"]: return self._json({"error": "Open a folder first."}, 400)
                STATE["plan"] = plan_arrange(STATE["photos"], b.get("rules") or {})
                p = STATE["plan"]
                return self._json({"total": p["total"], "folders": p["folders"]})
            if u.path == "/api/apply":
                if not STATE["plan"]: return self._json({"error": "Preview the plan first."}, 400)
                action = b.get("action", "copy")
                if action == "move" and not b.get("confirm_move"):
                    return self._json({"error": "Move needs explicit confirmation."}, 400)
                dest = (b.get("dest") or "").strip() or str(Path.home() / "Pictures" / "TNet Photos Magician")
                return self._json(apply_plan(STATE["photos"], STATE["plan"], dest,
                                             action=action, write_xmp=bool(b.get("xmp"))))
            if u.path == "/api/search":
                # Gate: description search needs the Deep Scan. Ask permission first.
                need = INDEX.needs_scan(STATE["photos"])
                if need and not b.get("allow_partial"):
                    return self._json({"needs_deep_scan": True, "unscanned": len(need),
                        "total": summary()["total"],
                        "warning": "ALO has not learned these photos yet. The Deep Scan looks at "
                                   "every photo once and indexes it. It may take a long time for "
                                   "thousands of photos and uses your own Claude/GPT plan tokens. "
                                   "It only has to be done once per photo — later runs scan only new photos."})
                return self._json({"hits": search_description(STATE["photos"], b.get("query", "")),
                                   "unscanned": len(need)})
            if u.path == "/api/people/download-models":
                return self._json(download_models(HOME))
            if u.path == "/api/people/find":
                # Local only: faces never leave this computer. Incremental by hash.
                if not STATE["photos"]: return self._json({"error": "Open a folder first."}, 400)
                st = model_status(HOME)
                if not st["ready"]:
                    return self._json({"error": "Face models not ready yet.", "status": st}, 400)
                res = FACES.process(STATE["photos"], OpenCVFaceEngine(HOME))
                people = FACES.cluster(STATE["photos"], b.get("threshold"))
                STATE["photos"] = attach_all(STATE["photos"])
                return self._json({**res, "people": people, **summary()})
            if u.path == "/api/people/cluster":
                people = FACES.cluster(STATE["photos"], b.get("threshold"))
                STATE["photos"] = attach_all(STATE["photos"])
                return self._json({"people": people})
            if u.path == "/api/people/name":
                r = FACES.name_cluster(b.get("cluster", ""), b.get("name", ""))
                STATE["photos"] = attach_all(STATE["photos"])
                return self._json({**r, "people": FACES.people(STATE["photos"])})
            if u.path == "/api/people/merge":
                FACES.merge_clusters(b.get("keep", ""), b.get("other", ""))
                STATE["photos"] = attach_all(STATE["photos"])
                return self._json({"people": FACES.people(STATE["photos"])})
            if u.path == "/api/people/split":
                FACES.split_face(b.get("face_id", ""))
                STATE["photos"] = attach_all(STATE["photos"])
                return self._json({"people": FACES.people(STATE["photos"])})
            if u.path == "/api/deep-scan/queue":
                # Permission granted in the UI. Write the labelling queue for the
                # user's own Claude/GPT (no key): only photos never scanned before.
                if not b.get("permission"):
                    return self._json({"error": "Deep Scan needs your permission first."}, 400)
                need = INDEX.needs_scan(STATE["photos"])
                queue = {"instructions": "Label each photo with your own Claude/GPT vision (your plan, "
                         "no API key). Return labels.json keyed by sha256 with: cat, tag, description, "
                         "people, people_names (only names the user gave you — never guess a name), "
                         "animals, clothing, event, place, objects, text, tags. Then POST it to "
                         "/api/deep-scan/import or save it next to this file and import in the app. "
                         "Photos already indexed are not in this queue and are never scanned again.",
                         "people_names_wanted": b.get("people_names") or [],
                         "photos": [{"sha256": p["sha256"], "src": p["src"],
                                     "filename": p["filename"], "date": p["date"]} for p in need]}
                out = HOME / "deep-scan-queue.json"; out.parent.mkdir(parents=True, exist_ok=True)
                out.write_text(json.dumps(queue, ensure_ascii=False, indent=1), encoding="utf-8")
                return self._json({"queued": len(need), "queue_file": str(out),
                                   "already_indexed": summary()["indexed"]})
            if u.path == "/api/deep-scan/import":
                labels = b.get("labels") or {}
                # allow filename keys by mapping to hashes of the open folder
                by_name = {p["filename"]: p["sha256"] for p in STATE["photos"] if "sha256" in p}
                labels = {by_name.get(k, k): v for k, v in labels.items()}
                n = INDEX.import_labels(labels)
                STATE["photos"] = attach_all(STATE["photos"])
                return self._json({"imported": n, **summary()})
            self._json({"error": "not found"}, 404)
        except Exception as e:
            self._json({"error": str(e)}, 500)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-open", action="store_true")
    ap.add_argument("--folder", help="open this folder on start")
    args = ap.parse_args()
    if args.folder:
        STATE["photos"] = attach_all(scan_folder(args.folder))
        STATE["root"] = str(Path(args.folder).expanduser().resolve())
    url = f"http://127.0.0.1:{args.port}"
    print(f"TNet Photos Magician v{VERSION} — {url}  (Ctrl+C to stop)")
    if not args.no_open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()

if __name__ == "__main__":
    main()
