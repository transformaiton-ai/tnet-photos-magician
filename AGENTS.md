# TNet Photos Magician — agent instructions

Version 2.0.0. This is a **tool**, not a skill. Do not tell the user to open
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

People: never fake face recognition and never guess a name. Names come from
the user's list, matched by their LLM's vision labels during the Deep Scan.

Safety: never delete originals. Copy is the default; move only on explicit
confirmation. Duplicates/blurry go to "Review before deleting". Preview the
plan before arranging. Local/private: the basic sort uploads nothing.

Branding: Transformaiton logo + ALO the Magician in the UI, Inter font,
tool page https://www.transformaiton.net/tools/tnet-photos-magician

Legacy pipeline (gather/classify/build_studio/organize/ask_alo) still works
for the animated studio and phone-library sources; `SKILL.md` documents it.
