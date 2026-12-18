"""Tests v2.1 face clustering. Synthetic embeddings via a STUB detector
(clearly stubbed — no real faces, no faked recognition): two people with
tight embedding clusters + one loner. Run: python tests/test_faces.py"""
import sys, tempfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import numpy as np
from faces import FaceStore, cluster_embeddings, model_status

rng = np.random.default_rng(7)
def person_vec(seed):
    r = np.random.default_rng(seed); v = r.normal(size=128)
    return v / np.linalg.norm(v)
BASE = {"mom": person_vec(1), "dad": person_vec(2), "kid": person_vec(3)}
def near(base, noise=0.25):
    v = base + rng.normal(scale=noise / np.sqrt(128), size=128) * 4
    return (v / np.linalg.norm(v)).tolist()

class StubEngine:
    """STUB: returns synthetic embeddings keyed by filename prefix."""
    def __init__(self): self.calls = []
    def detect_embed(self, path):
        name = Path(path).name; self.calls.append(name)
        who = name.split("-")[0]
        if who not in BASE: return []
        return [{"box": [10, 10, 50, 50], "score": 0.99, "embedding": near(BASE[who])}]

def photos(names):
    return [{"src": f"/x/{n}", "filename": n, "sha256": (n * 8)[:64].ljust(64, "0")}
            for n in names]

def main():
    # pure clustering
    items = [(f"mom{i}", near(BASE["mom"])) for i in range(5)] + \
            [(f"dad{i}", near(BASE["dad"])) for i in range(4)] + \
            [("kid0", near(BASE["kid"]))]
    assign = cluster_embeddings(items, 0.363)
    assert len({assign[f"mom{i}"] for i in range(5)}) == 1, assign
    assert len({assign[f"dad{i}"] for i in range(4)}) == 1
    assert assign["mom0"] != assign["dad0"] != assign["kid0"]
    print("clustering: 5 mom + 4 dad + 1 kid -> 3 clusters")

    tmp = Path(tempfile.mkdtemp())
    store = FaceStore(tmp / "faces.json")
    names = [f"mom-{i}.jpg" for i in range(5)] + [f"dad-{i}.jpg" for i in range(3)] + ["dog-1.jpg"]
    ph = photos(names); eng = StubEngine()
    r = store.process(ph, eng)
    assert r["processed"] == 9 and r["faces_found_new"] == 8, r
    # incremental: same photos again -> nothing reprocessed
    r2 = store.process(ph, eng)
    assert r2["processed"] == 0 and r2["skipped_cached"] == 9, r2
    # one new photo -> only it is processed
    ph2 = ph + photos(["mom-99.jpg"])
    r3 = store.process(ph2, eng)
    assert r3["processed"] == 1 and eng.calls[-1] == "mom-99.jpg", r3
    print("incremental cache: 9 processed, re-run 0, +1 new -> 1")

    cards = store.cluster(ph2)
    assert len(cards) == 2, cards
    assert cards[0]["photos"] == 6 and cards[0]["label"] == "Person 1"
    # name once -> propagates to every photo in the cluster
    store.name_cluster(cards[0]["cluster"], "Mom")
    store.attach(ph2)
    tagged = [p for p in ph2 if "Mom" in p["people_names"]]
    assert len(tagged) == 6 and all("Mom" in p["tags"] for p in tagged)
    assert all(p["people_cluster_labels"] for p in ph2 if p["filename"] != "dog-1.jpg")
    print("name once: 'Mom' tagged on all 6 photos + tags")

    # merge dad cluster into mom, then split one face back out
    dad = next(c for c in store.people(ph2) if not c["name"])
    store.merge_clusters(cards[0]["cluster"], dad["cluster"])
    merged = store.people(ph2)
    assert len(merged) == 1 and merged[0]["photos"] == 9, merged
    fid = merged[0]["members"][0]["face_id"]
    store.split_face(fid)
    after = store.people(ph2)
    assert len(after) == 2 and min(c["faces"] for c in after) == 1, after
    print("merge -> 1 group of 9 photos; split -> face in own group")

    # persistence + graceful missing-model status
    store2 = FaceStore(tmp / "faces.json")
    assert store2.data["names"], "names persisted"
    st = model_status(tmp / "nohome")
    assert st["ready"] is False and st["download_mb"] > 30 and "opencv" in st
    print(f"model status graceful when missing: ready=False, download {st['download_mb']} MB")
    print("ALL FACE TESTS PASSED")

if __name__ == "__main__":
    main()
