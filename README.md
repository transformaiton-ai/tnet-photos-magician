# TNet Photos Magician

**Years of photos. Sorted into folders. In minutes.**

## v3.1.0 — Transformaiton brand format + ALO chat

![Photos Magician v3.1 desktop app](assets/v3.1-desktop-app.png)

Warm Cream, navy chunky cards, ALO guiding you with a speech bubble and a
chat panel on the right. Header tabs, Settings gear (top right), footer
with the Transformaiton logo, "Saved on this device", **UPDATE TO LATEST**
and **HELP**. Real Desktop icon, **no command prompt** — double-click
**Photos Magician** on your Desktop.

Install: tell your AI `Setup github.com/transformaiton-ai/tnet-photos-magician`
— or run `install.bat` on Windows (`./install.sh` on Mac/Linux). Setup
downloads **everything** — Electron, the face engine, and the YuNet+SFace
face models (38.9 MB from OpenCV Zoo, size + SHA-256 verified, one retry)
into `app/models/` — so the app works **offline on first open**. No
in-app download spinner, ever; if models are ever missing, Face
Recognition says so plainly and **Settings → Repair face models**
re-downloads them with progress. It opens as its own app window. No
browser, no localhost, no slash command, no skill.

**Ask ALO (chat panel):** type `sort by dates`, `find yellow jacket`,
`scan faces`, `deep scan`, `settings`, `update`, or `help` and ALO does
it for real. Free-form questions are written to `alo-request.json` for
your own Claude/GPT (Settings explains the 1-minute setup); when it
writes `alo-reply.json`, ALO shows the answer. **Never fake AI.**

**Sort Images tab — the workflow:**
1. **Choose the folder** where all your images are. Just a location
   setting — nothing is scanned or moved yet. (Remembered in Settings.)
2. **Decide how to arrange them** — Dates, Locations, Names, or Topics.
3. Click **SORT IMAGES** — photos fly into folder cards that fill with
   counts while ALO scans, but he only **plans**: a plan file saying
   where every image would go. Nothing moves.
4. **Preview** the folders and the images inside them. **Approve**
   (confetti!) and it actually copies (or moves, only if you choose and
   confirm). **Reject**, adjust step 2, and click SORT IMAGES again.

**Find by Description tab:** press **Deep Scan** and watch ALO read your
photos — thumbnails flying, counter "X of Y", progress bar. He writes
`deep-scan-queue.json`; give it to your Claude/GPT (one click copies the
instructions), it returns `labels.json`, you **Import labels.json…** —
then search "yellow jacket 1970s" and ALO finds it instantly. Once per
image, only new images ever scan again, your own membership, no API key.
If anything fails, the error is shown in the tab — never a silent no-op.

**Face Recognition tab:** models already installed by setup. ALO finds
every person and groups them visually, per person — **no files move**,
he writes a people index. Merge people who are the same, delete random
strangers you don't care about, name the people you know. Scan again and
new photos join the people he already knows. Faces never leave this
computer.

**Settings (gear):** photo/destination folders, default arrange mode and
copy/move, face strictness slider, face-model status + Repair, Deep Scan
status + reset, text size A-/A+, your Claude/GPT connection, update
check, version. Saved on this device (`settings.json` in the app data
folder, untouched by updates).

**UPDATE TO LATEST** (footer): `git pull --ff-only` in a git checkout,
or downloads the latest zip from GitHub and installs it over the app
folder — preserving `node_modules`, settings, and indexes — then offers
a restart. **HELP** opens the tool page.

Every scan shows a progress bar with count, percent, and current file,
and can be cancelled. Nothing is ever deleted.

Plan file format (`sort-plan.json` in the app data folder): tool, version,
status `planned-not-executed`, source/destination, rules, folder counts, and
`items[]` — one entry per image with `src`, `filename`, `sha256`, planned
`folder`, date, GPS. Approving executes exactly that plan and writes
`index.json` in the destination.


## v2.1.0 — local face clustering: name them once

**Same person in 300 photos? Name them once.** ALO finds faces and groups
the same person together **entirely on your computer** — faces never leave
it, no cloud, no account, no API key. In the **People** section you see a
card per person (face photos + count), type their name once, and every
photo of them is tagged (index.json + optional .xmp). Merge two groups
that are the same person, or tap "not them" to split a wrong face out.
Unnamed groups stay "Person 1", "Person 2"… Arrange-by-people uses these
names. Each photo is processed once (cached by fingerprint); re-runs only
touch new photos.

Engine: OpenCV YuNet + SFace ONNX models (38.9 MB one-time download,
button in the People section, stored on your computer only) plus the free
add-on `pip install opencv-python-headless` (see
`requirements-faces.txt`). Without them, everything else works as before.

## v2.0.0 — now a tool, not a skill

No more opening Claude Code inside your photo folder, no slash commands.
Start the tool and click:

```
python scripts/app.py
```

1. **Open Folder** — choose the folder with your pictures. ALO scans it and
   every subfolder.
2. **Answer how to arrange them** — by **dates**, by **people's names**, by
   **locations**, or by **topics**; copy (default) or move (only if you
   confirm); where the folders go; optional `.xmp` tag sidecars. Tags always
   go into `index.json` in the destination.
3. **Preview the plan**, then arrange. Duplicates and blurry shots go to
   "Review before deleting". Nothing is ever deleted.
4. **Search by description of the image** — clicking it first asks your
   permission for the **Deep Scan** and warns it may take a long time. The
   scan looks at every photo once, learns and indexes it (your own Claude/GPT
   membership, no API key), and then search works. **It only has to be done
   once on those images** — each photo is indexed by its fingerprint, so
   later runs scan only new photos.

People's names: use the People section (v2.1 local face groups, name once).
Names you list for the Deep Scan are also matched by your own Claude/GPT.


Your camera roll has 10,000 photos from years of birthdays, trips, receipts, screenshots and everything in between, and you cannot find anything by scrolling. TNet Photos Magician sorts the whole roll into folders on your computer — by date, with trips together and duplicates and blurry shots set aside for review. That is the main job, and it is fast, free, and local: no AI, no key, no tokens.

Then, only if you want it, there is a bonus: the **Deep AI Scan**. ALO learns what is in every photo and writes it into one index file in your photo folder — and then he can find any photo for you, like a card trick.

![TNet Photos Magician: the studio sorts 73 sample photos into albums](assets/studio-sorted.png)

The clip is the real studio, run on the generated sample photos in [`examples/demo-roll`](examples/demo-roll). Nothing in that roll is a personal photo.

Before you click, the roll is one wall:

![73 sample photos on the opening wall, with the Watch the magic button](assets/studio-opening.png)

## 1. The sort — the main job

The basic sort runs on your computer only. No photo is uploaded, no model is called, no key is needed, and no tokens are used.

- **Folders by date.** Every photo lands in a folder for its month — `2024-06`, `2024-05`, `2023-12` — so years of photos become a tidy calendar you can browse.
- **Trips stay together.** Photos taken far from home on consecutive days become a trip folder, named with the month and year — `Trip · June 2024`.
- **Duplicates and blurry shots, set aside.** From each burst, the sharpest photo stays. The others, and the blurry and pocket shots, wait in `Review before deleting`. Nothing is deleted, ever.
- **Search by year or name.** In the studio, type `2024`, `June 2024`, or a file name, and the matching photos appear. That works on the basic sort — no AI needed.

A basic sort of the sample roll produces this:

```
TNet Photos Magician/
├── 2024-02/
├── 2024-03/
├── 2024-04/
├── 2024-05/
├── 2025-08/
├── 2026-12/
├── Trip · June 2024/
└── Review before deleting/
    ├── Blurry/
    └── Duplicates/
```

## 2. The Deep AI Scan — the optional bonus

This is an extra, and only if you choose it. ALO looks at every photo and writes one plain sentence about it — what is in it, who is in it, the animals, the clothing colours, the occasion, the place, the objects, any readable text — into one file, `index.json`, in your photo folder. One file that knows every image: where it is, what it is.

**Before you say yes, know the price:**

- **It can take hours** for thousands of photos. It is a one-time scan.
- **It uses your AI plan tokens** — your own Claude or ChatGPT labelling the photos, or a Gemini/OpenAI key. That is the cost of learning every image.
- **If the tokens run out, it stops and saves what is done.** Run the same command again after your plan resets, and it resumes where it stopped. Photos already done are never charged again.

Run it like this (your assistant runs it for you — see `SKILL.md`):

```
python scripts/classify.py --run RUN --deep-scan --labels labels.json
```

Your own Claude labels the photos, on your plan — no key. Or leave off `--labels` and use a Gemini/OpenAI key instead.

After the scan, the folders become topic folders instead of date folders — Family, Friends and events, Food, Work, Receipts and documents, Things I saved, Screenshots, Trips, and the rest — and `index.json` in your photo folder knows what is in every photo.

## 3. Ask ALO — the magic find (only after the scan)

Only after the Deep AI Scan, ALO the Magician can find a photo for you, like a card trick:

1. **Ask in plain English.** In the studio, type *"find me the picture of the dog"* or *"find the receipt from the shop"*. The photos fly at ALO like cards, and he catches one from the air — your chosen card.
2. **The trick.** Sometimes ALO first shows you the WRONG card and asks, *"Is this the image you were thinking of?"* — with Yes and No buttons. Say No, and the card flips, sparkles, and turns into the RIGHT photo, while ALO asks, *"How about now?"* — and the crowd applauds (confetti, and applause made in your browser).
3. **He knew it all along.** ALO finds the right photo FIRST, before the trick starts. The wrong card is a deliberate show trick — a real photo from the same album — never a real miss. If ALO genuinely cannot find a photo, there is no trick: he says so plainly. Try it from the terminal: `python scripts/ask_alo.py --run RUN --trick "find me the picture of the dog"`.
4. **Ask the hard ones to your own Claude or ChatGPT.** Hand `index.json` to your assistant (your plan tokens, no new key) and ask: *"Find me the picture from Christmas that I wore the blue sweater with the apples."* It reads the descriptions and answers. ALO's own box is keyword search — for a long question like that, it will say it couldn't find it rather than show you the wrong photo.

![The magic trick: cards fly, the wrong card, then the right one](assets/demo-magic-v2.gif)

The clip shows the trick on the demo photos — the question ("find me the picture of the dog"), the wrong card (the orange cat, from the same Pets album) and the right card (the golden retriever) are the real results of `scripts/ask_alo.py --trick` on the demo index. The earlier, faster clip is still in [`assets/demo-magic.gif`](assets/demo-magic.gif).

**If you have not run the scan, Ask ALO is locked.** The studio says so plainly — "ALO hasn't learned your photos yet" — and shows you the scan command. There is no trick to play until the scan is done, and that is by design: the trick is the bonus, not the main job.

| What it does | What you get |
|---|---|
| Sorts by date (basic sort) | Folders by year-month: `2024-06`, `2024-05`… |
| Finds trips from location | Consecutive days away from home become a trip folder named with the month and year |
| Finds duplicates | From each burst, the sharpest photo stays. The others go to "Review before deleting" |
| Finds blurry shots and pocket photos | Those wait in the same review folder. Nothing is deleted |
| Search by year or name | Type `2024` or `June 2024` in the studio — no AI needed |
| Deep AI Scan (bonus, opt-in) | Topic folders + `index.json`: one plain-English description per photo, on your computer |
| Ask ALO the Magician (after the scan) | Type a question in the studio, photos fly like cards, ALO catches your chosen card. No key, no upload |
| The magic trick (after the scan) | A deliberate wrong card first ("Is this the image you were thinking of?"), then it turns into the right one — "How about now?" — with applause |
| Opens an animated studio | Every photo flies into an album in the browser. Record the screen if you want a video |

## Who it is for

- A shop, clinic, or studio that photographs receipts, products, and the work itself on the same phone.
- Anyone with an iPhone or Android whose camera roll has grown past the point of scrolling.
- People who want a second, tidy copy on the computer and want the phone left alone.

You do not need to be comfortable with the terminal. Claude Code runs the commands and asks you only for the steps a person has to do: connect a phone, and say yes before anything is copied. A key is only needed if you choose the Deep AI Scan with a vision model — your own Claude can do it instead, on your plan.

## Install — baby steps

The short version, if Claude Code is already installed:

1. Open Claude Code.
2. Paste this and send it:

> Install the "TNet Photos Magician" skill from https://github.com/transformaiton-ai/tnet-photos-magician : clone the repo into my skills folder, ~/.claude/skills/tnet-photos-magician (if git is not available, download the zip of the repo and extract it there). Then start the skill, tell me what you are doing, and walk me through sorting my gallery one step at a time. Talk to me in English.

3. Claude takes it from there. It finds the photos, prepares Python, and starts with a trial of 200 photos — the basic sort, no key needed.

The full version, including a manual install without pasting that prompt, is in the [install guide](docs/install.md).

## Use it

After the trial, Claude shows how many photos landed in each folder and opens the studio in your browser. The button says **Watch the magic**. Press R to play it again.

In the studio you can search by year or name right away — type `2024` or `June 2024`. Ask ALO stays locked until you choose the Deep AI Scan.

When the trial looks right, say yes and Claude runs the rest. It then prints a folder plan and waits. Only after you approve a destination (the default is `~/Pictures/TNet Photos Magician`) does it copy the files — and it writes `index.json` into that folder too, so the sorted gallery carries its own index with it.

A worked example, the folder list, and what to do when a run stops are in the [usage guide](docs/usage.md).

On the sample roll, the copy step after a Deep AI Scan produced this tree. Your names will differ. The review folder is always there when there is something to check.

```
TNet Photos Magician/
├── Family/
├── Food/
├── Friends and events/
├── Memes/
├── Nature and scenery/
├── Pets/
├── Receipts and documents/
├── Screenshots/
├── Shopping/
├── Things I saved/
├── Trip · June 2024/
├── Work/
├── index.json
└── Review before deleting/
    ├── Blurry/
    └── Duplicates/
```

## Privacy

The basic sort sends nothing anywhere. It runs entirely on your computer.

Only the Deep AI Scan sends anything off the machine — and only a 384-pixel copy of each photo, never the original.

On Gemini's free tier, Google may use what you send to improve its products. On an account with billing turned on, it does not. For a camera roll that includes children or personal documents, use a billed Gemini account, an OpenAI key, or your own Claude on your plan. Confirm the provider's current terms before you start, because those terms change.

The photo index (`index.json`) stays on your computer — in the run folder, and in your sorted photo folder after the copy. Ask ALO's search in the studio reads that file only — nothing is uploaded to search.

Photos the model marks as sensitive (an ID, bank details, a private chat, a password, nudity) are blurred in the studio, so a screen recording does not show them. The file copied into a folder is still the original. The review folder is for you to look through yourself.

## FAQ

**Do I need the Deep AI Scan?**
No. The sort — date folders, trips, duplicates and blurry review, search by year or name — works without it, free, on your computer. The scan only adds topic folders and finding a photo by what is in it. It is a bonus, and it is your choice.

**How long does the Deep AI Scan take?**
It can take hours for thousands of photos. It is a one-time scan: once a photo is described, it is never scanned again.

**What if I run out of tokens in the middle of the scan?**
It stops and saves everything already done. Run the same command again after your plan resets, and it resumes where it stopped. Photos already done are never charged again. If your own Claude is doing the labelling, label in batches and stop any time — the labels file keeps what is done.

**Where is index.json?**
Two places: in the run folder (`RUN/index.json`), and — after you copy the folders — in your sorted photo folder (`~/Pictures/TNet Photos Magician/index.json`). One file that knows every image: where it is in the folders, where it came from, the date, the folder, and (after a scan) what is in it.

**Will it delete my photos?**
No. It only copies. Duplicates and blurry shots are copied into `Review before deleting`. You delete on the phone, by hand, and only if you decide to.

**Does it work on my phone and my computer?**
Yes. iPhone and Android, Mac and Windows. The easiest paths are in the table below, and the detail is in [devices](reference/devices.md).

| You have | What to do |
|---|---|
| iPhone + Mac, with iCloud photos | Nothing to export. The skill reads the Photos library |
| iPhone + Windows | iCloud for Windows downloads a folder, or copy over a cable |
| Google Photos, on Android or anywhere | [takeout.google.com](https://takeout.google.com), Google Photos only, download the zip files. **Do not unzip them** |
| Android over a cable | Copy `DCIM/Camera` to the computer |

**Do I need an API key?**
Not for the sort, and not if your own Claude labels the photos for the scan — that uses your Claude plan. A Gemini or OpenAI key is the fallback for the scan. Searching with Ask ALO never needs a key.

**Why did ALO show me the wrong photo first?**
It was a trick — he knew the right one all along. ALO finds the right photo first, then deliberately shows you a different card from the same album and asks, "Is this the image you were thinking of?" Say No, and it turns into the right photo. If ALO genuinely cannot find a photo, there is no trick: he says so plainly instead of guessing. And if you have not run the Deep AI Scan, there is no trick at all — Ask ALO tells you it is locked.

**Can ALO really find "the picture from Christmas that I wore the blue sweater with the apples"?**
Yes — if the scan described the sweater, and only after the scan. That is exactly what the description fields are for (clothing, occasion, people, place). Ask that question to your own Claude or ChatGPT with `index.json`; the studio's Ask ALO box is keyword search, for short questions like "find me the picture of the dog".

**It says the key is invalid, or that credit has run out.**
The script stops and keeps every photo it has already labeled. Fix the key or the billing, then run the same command again. You are not charged a second time for photos already labeled.

**It says no photos were found.**
The folder is wrong, or a Takeout zip did not finish downloading. Point `--folder` at the folder that actually contains the photos or the zip files.

**A HEIC photo will not open.**
Install the dependencies again inside the virtualenv. `pillow-heif` is what reads HEIC. The [install guide](docs/install.md) has the command.

**More problems.**
The [usage guide](docs/usage.md) covers Takeout disk space, Mac Photos permissions, and photos that exist only in iCloud.

## What is in this repo

```
scripts/app.py           THE TOOL: Open Folder, arrange questions, preview, search by description
scripts/tool_core.py     Scan/plan/apply/search core + incremental Deep Scan index (by photo hash)
studio/tool.html         The tool UI (Transformaiton + ALO the Magician)
tests/test_tool.py       Tool tests on the demo roll
AGENTS.md / tnet.json    Agent instructions + tool manifest (v2.0.0)
SKILL.md                 Legacy pipeline instructions (animated studio, phone sources)
docs/install.md          Install, step by step
docs/usage.md            Running a sort, the Deep AI Scan, folders, and troubleshooting
reference/devices.md     How to get photos off each phone
examples/demo-roll/      Generated sample photos used for the figures above
examples/demo-run/       A demo run on the sample roll (meta, sorted, index, studio)
scripts/find_sources.py  Looks for a Photos library, iCloud, Takeout, or DCIM
scripts/gather.py        Small copies, dates, and locations. Originals stay put
scripts/classify.py      The basic sort (date folders, trips, duplicates, blur) — and, with
                         --deep-scan, the Deep AI Scan that writes index.json. Resumable.
scripts/ask_alo.py       Ask ALO from the terminal: search index.json, no key needed; --trick performs
                         the magic trick. Locked until the Deep AI Scan has run.
scripts/build_studio.py  The animated studio, with the Ask ALO index inside
scripts/organize.py      A plan, then a copy into folders after you say so — and index.json
                         written into the destination folder
studio/studio.html       The studio (Transformaiton logo, slogan, Help, Find a photo,
                         Deep AI Scan panel, Ask ALO the Magician, the card trick)
studio/alo-magician.png  ALO as a stage magician: top hat, cape, bow tie, wand
studio/transformaiton-logo.png  The Transformaiton logo, on a white pill in the studio header
assets/demo-magic-v2.gif The magic trick: cards fly, wrong card, right card, applause
```

## Built by Transformaiton.com

[Transformaiton.com](https://transformaiton.com/) is an AI consultancy for small businesses. TNet Photos Magician is one of the practical tools we share with customers: a camera roll you can actually find things in, without sending the originals away and without deleting anything.

- Website: [https://transformaiton.com/](https://transformaiton.com/)
- Tool page: [https://www.transformaiton.net/tools/tnet-photos-magician](https://www.transformaiton.net/tools/tnet-photos-magician)
- Email: [info@transformaiton.com](mailto:info@transformaiton.com)
- GitHub: [https://github.com/transformaiton-ai](https://github.com/transformaiton-ai)

## Credits

TNet Photos Magician is based on [gallery-sorter](https://github.com/Brain-ai-biz/gallery-sorter) by Eden Bibas. It is used here with permission, under the MIT license. This copy is maintained by Transformaiton.com. The original copyright is preserved in [LICENSE](LICENSE), which also records Transformaiton.com as a copyright holder for these modifications.

## License

[MIT](LICENSE). Copyright (c) 2026 Eden Bibas / Brain. Copyright (c) 2026 Transformaiton.com.
