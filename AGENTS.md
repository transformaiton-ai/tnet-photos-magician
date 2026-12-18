# TNet Photos Magician — agent instructions

Version 2.1.0. This is a **tool**, not a skill. Do not tell the user to open
Claude Code inside their photo folder or to type a slash command. Start the
tool and let them click:

```
python scripts/app.py
```

That opens the local app (127.0.0.1 only): **Open Folder** button → scans the
folder and all subfolders → arrange questions (dates / people's names /
locations / topics, copy or move) → preview plan → arrange. Tags go into
`index.json` in the destination (optional `.xmp` sidecars).

**Search by description of the image** is gated: clicking it asks permission
for the Deep Scan and warns it may take a long time. The Deep Scan labels each
photo once, keyed by SHA-256 in `~/.tnet-photos-magician/library-index.json`;
re-runs queue only new/changed photos. Labelling uses the user's own
Claude/GPT membership via the queue/labels file — no API key required
(Gemini/OpenAI key remains an optional fallback in `classify.py`).

People (v2.1): REAL local face clustering — scripts/faces.py, OpenCV
YuNet+SFace ONNX on the user's computer only (faces never leave it, no
cloud, no API key). "Same person in 300 photos, name them once": People
view cards, name/merge/split, unnamed = Person 1/2…, arrange-by-people
uses cluster names, embeddings cached by photo hash (incremental).
Models are a one-click 38.9 MB download in the UI; opencv-python-headless
is optional (requirements-faces.txt) — degrade gracefully without it.
Never guess a name: only the user names a cluster.

Safety: never delete originals. Copy is the default; move only on explicit
confirmation. Duplicates/blurry go to "Review before deleting". Preview the
plan before arranging. Local/private: the basic sort uploads nothing.

Branding: Transformaiton logo + ALO the Magician in the UI, Inter font,
tool page https://www.transformaiton.net/tools/tnet-photos-magician

Legacy pipeline (gather/classify/build_studio/organize/ask_alo) still works
for the animated studio and phone-library sources; `SKILL.md` documents it.
