# TNet Photos Magician — agent instructions

Version 3.0.0. A **desktop app** (Electron), not a browser page, not a
skill, not a slash command. Never tell the user to open Claude Code inside
their photo folder, and never open http://127.0.0.1:8765 (that was v2,
retired — it scanned synchronously with no progress and looked stuck).

## Install / upgrade (user said `Setup github.com/transformaiton-ai/tnet-photos-magician`)

1. Clone/pull into a permanent folder, e.g. `C:\TNetPhotosMagician` on
   Windows (never Downloads/temp).
2. Run `install.bat` (Windows) or `./install.sh` (Mac/Linux). It installs
   Node.js via winget if missing, then Electron + the optional face engine
   (`onnxruntime-node`), and puts a **Photos Magician** shortcut on the
   Desktop. Walk the user through any installer clicks in baby steps.
3. Launch it (`start.bat` / `./start.sh`) and confirm the app window opens
   with ALO and the three tabs: Sort Images, Find by Description,
   Face Recognition.
4. First run: Face Recognition tab → "Download face models (38.9 MB, one
   time)" if they want people grouping.

Never delete the app data folder (Electron userData: library-index.json,
faces.json, sort-plan.json, people-index.json, models/) on upgrade — it
holds the one-time Deep Scan index and named people.

## The workflow (exactly as Royal specified)

1. Choose folder = location setting only. Nothing scanned/moved yet.
2. Arrange mode: Dates / Locations / Names / Topics.
3. SORT IMAGES scans (progress bar, cancellable) and only PLANS — writes
   `sort-plan.json`, moves nothing. Images fly into folders in the UI.
4. Visual preview per folder. Approve = copy (default) or move (explicit
   confirm). Reject = adjust, SORT again, new plan.
5. Find by Description: Deep Scan indexes what each image shows, once per
   photo hash, progress bar, user's own Claude/GPT membership via
   deep-scan-queue.json → labels.json import. No API key.
6. Face Recognition: local YuNet+SFace (onnxruntime-node), people grouped
   visually, merge / delete strangers / name once, rescan is incremental
   and joins existing named people. Writes people-index.json, moves no files.
   Faces never leave the computer. Never guess a name.

Safety: never delete originals. Every scan shows progress (count, percent,
current file) and can be cancelled; per-file errors surface, never hang.

Branding: Transformaiton logo + ALO the Magician, Inter, tool page
https://www.transformaiton.net/tools/tnet-photos-magician

Legacy Python pipeline (scripts/, studio/) remains for reference; the
desktop app in `app/` is the product. Tests: `npm test` (tests/test_v3.js).
