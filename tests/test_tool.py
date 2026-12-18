"""Tests: open-folder scan, arrange by date/people/location, preview->copy,
search gating, incremental Deep Scan skip by hash. Run: python tests/test_tool.py"""
import json, shutil, sys, tempfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from tool_core import LibraryIndex, scan_folder, plan_arrange, apply_plan, search_description

DEMO = Path(__file__).resolve().parent.parent / "examples" / "demo-roll"

def main():
    tmp = Path(tempfile.mkdtemp())
    # nested folder = subfolders are scanned too
    src = tmp / "pics"; (src / "sub").mkdir(parents=True)
    files = sorted(DEMO.glob("*.jpg"))[:12]
    for i, f in enumerate(files):
        shutil.copy2(f, (src if i % 2 == 0 else src / "sub") / f.name)
    shutil.copy2(files[0], src / "copy-of-first.jpg")  # exact duplicate
    photos = scan_folder(src)
    ok = [p for p in photos if "sha256" in p]
    assert len(ok) == 13, len(ok)
    assert any(p.get("dup_of") for p in ok), "duplicate not flagged"
    print(f"scan: {len(ok)} photos incl. subfolder, duplicates flagged")

    idx = LibraryIndex(tmp / "index-store.json")
    idx.attach(photos)
    assert len(idx.needs_scan(photos)) == 13
    # stub labels (clearly a test stub, not AI) for half the photos
    stub = {p["sha256"]: {"description": "A dog in a yellow jacket", "people": "Mom smiling",
            "people_names": ["Mom"], "tags": ["dog", "yellow jacket"], "place": "Beach house",
            "cat": "pets"} for p in ok[:6]}
    assert idx.import_labels(stub) == len(stub)
    idx.attach(photos)
    need = idx.needs_scan(photos)
    assert len(need) == sum(1 for p in ok if p['sha256'] not in stub), f'incremental skip failed: {len(need)}'
    # re-import same labels: still 7 — already-indexed are never re-scanned
    idx.import_labels(stub); assert len(idx.needs_scan(photos)) == len(need)
    print(f"deep scan incremental: {len(stub)} indexed skipped, {len(need)} remain, re-import changes nothing")

    hits = search_description(photos, "dog yellow jacket")
    assert hits and all("yellow" in h["description"] for h in hits)
    print(f"search by description: {len(hits)} hits")

    for mode, rules in [("date", {"mode": "date", "date_granularity": "year-month"}),
                        ("people", {"mode": "people", "people_names": ["Mom"]}),
                        ("location", {"mode": "location"})]:
        plan = plan_arrange(photos, rules)
        assert plan["total"] == 13 and sum(plan["folders"].values()) == 13
        print(mode, "plan:", plan["folders"])
    people_plan = plan_arrange(photos, {"mode": "people", "people_names": ["Mom"]})
    assert any(k.startswith("People/Mom") for k in people_plan["folders"])
    assert any("Needs Deep Scan" in k for k in people_plan["folders"]), "honest unlabelled bucket"

    plan = plan_arrange(photos, {"mode": "date", "date_granularity": "year-month"})
    dest = tmp / "arranged"
    res = apply_plan(photos, plan, dest, action="copy", write_xmp=True)
    assert res["done"] == 13 and (dest / "index.json").exists()
    assert len(list(src.rglob("*.jpg"))) == 13, "copy must leave originals"
    index = json.loads((dest / "index.json").read_text())
    assert index["photos"][0]["tags"] and index["action"] == "copy"
    assert list(dest.rglob("*.xmp")), "xmp sidecars written"
    print(f"apply copy: {res['done']} photos, index.json + xmp tags, originals intact")
    try:
        apply_plan(photos, plan, dest, action="delete"); assert False
    except ValueError:
        print("delete action refused")
    print("ALL TESTS PASSED")

if __name__ == "__main__":
    main()
