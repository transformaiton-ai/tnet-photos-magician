"""Step 4: sort the photos into folders. Copy only: the originals are not moved, changed, or deleted.

  python scripts/organize.py --run RUN                       # a plan: how many land in each folder, nothing is touched
  python scripts/organize.py --run RUN --dest "~/Pictures/TNet Photos Magician" --apply

The result:
  <dest>/2024-06/...  <dest>/Trip · June 2024/...  <dest>/Family/...  <dest>/Receipts and documents/...
  <dest>/Review before deleting/Duplicates/...   <dest>/Review before deleting/Blurry/...
  <dest>/index.json   one file that knows every photo: where it is in these folders, where it came from,
                      the date, the folder, and — after a Deep AI Scan — what is in it.

In a basic sort the folders are by date (year-month) plus trips; topic folders
(Family, Food, Pets...) only exist after a Deep AI Scan. index.json is written
on --apply, next to the folders, so ALO and your own Claude/ChatGPT can search
the sorted gallery without the run folder.

Deleting, if you choose to, is done by hand on the phone or in the gallery, after you look through the review folder.
"""
import argparse
import json
import shutil
from collections import Counter
from pathlib import Path

from common import REVIEW_FOLDER, album_name


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--dest", default=str(Path.home() / "Pictures" / "TNet Photos Magician"))
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    run, dest = Path(args.run).expanduser(), Path(args.dest).expanduser()
    meta = json.loads((run / "sorted.json").read_text(encoding="utf-8"))

    def folder(m):
        if m["album"] in ("dupes", "blurry"):
            return Path(REVIEW_FOLDER) / album_name(m["album"])
        return Path(album_name(m["album"]))

    plan = Counter(str(folder(m)) for m in meta)
    print(f"{'Will place' if not args.apply else 'Copying'} {len(meta)} photos into {dest}:")
    for k, v in sorted(plan.items(), key=lambda kv: (kv[0].startswith(REVIEW_FOLDER), -kv[1])):
        print(f"  {v:6d}  {k}")
    if not args.apply:
        print("\nThis is a plan only. To copy the files, run the same command with --apply")
        print("On --apply, an index.json is written into the destination folder too:")
        print("one file that knows every photo — where it is in these folders, where it came from,")
        print("the date, the folder, and (after a Deep AI Scan) what is in it.")
        return

    copied = 0
    index_entries = []
    for m in meta:
        src = Path(m["src"])
        if not src.exists():
            print("missing", src)
            continue
        d = dest / folder(m)
        d.mkdir(parents=True, exist_ok=True)
        target = d / (m.get("filename") or src.name)
        k = 1
        while target.exists():  # identical names from different folders: add a number, do not overwrite
            target = d / f"{Path(m.get('filename') or src.name).stem} ({k}){src.suffix}"
            k += 1
        shutil.copy2(src, target)
        copied += 1
        # One record per photo: where it now lives, where it came from, what it is.
        index_entries.append({
            "filename": m.get("filename") or src.name,
            "path": str(target.relative_to(dest)),
            "original": str(src),
            "date": m.get("date", ""),
            "album": m.get("album", ""),
            "cat": m.get("cat", ""),
            "tag": m.get("tag", ""),
            "description": m.get("description", ""),
            "people": m.get("people", ""),
            "animals": m.get("animals", ""),
            "clothing": m.get("clothing", ""),
            "event": m.get("event", ""),
            "place": m.get("place", ""),
            "objects": m.get("objects", ""),
            "text": m.get("text", ""),
        })
        if copied % 200 == 0:
            print(f"  {copied}/{len(meta)}", flush=True)
    (run / "organized.json").write_text(json.dumps({"dest": str(dest), "copied": copied}, ensure_ascii=False))
    (dest / "index.json").write_text(json.dumps(index_entries, ensure_ascii=False, indent=1), encoding="utf-8")
    n_desc = sum(1 for e in index_entries if e.get("description"))
    print(f"\nCopied {copied} photos to {dest}. The originals were not touched.")
    print(f"index.json written into {dest}: {len(index_entries)} photos, {n_desc} with a description.")
    if n_desc == 0:
        print("No descriptions yet — this was a basic sort. Run the optional Deep AI Scan,")
        print("then organize again, and index.json will know what is in every photo.")


if __name__ == "__main__":
    main()
