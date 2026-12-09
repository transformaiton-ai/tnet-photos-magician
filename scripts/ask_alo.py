"""Ask ALO the Magician: find a photo from a plain-English question, using only the local index.

No API key, no upload, no model call. The index (run/index.json) was written by
scripts/classify.py from the vision model's descriptions — or by your own Claude/ChatGPT
(see --labels in classify.py). ALO matches the words in your question against each photo's
description, people, animals, clothing, event, place, objects, readable text and date,
and can sort the gallery by date, people, place or topic.

  python scripts/ask_alo.py --run RUN "find me the picture of the dog"
  python scripts/ask_alo.py --run RUN "photos from June 2024"
  python scripts/ask_alo.py --run RUN "sort my photos by date"
  python scripts/ask_alo.py --run RUN --trick "find me the picture of the dog"

THE GATE: the magic trick and finding a photo by what is in it only work AFTER
the Deep AI Scan wrote descriptions into the index. A basic sort has no
descriptions — only filename, date and folder. When the index has no
descriptions, Ask ALO says so plainly (locked) and tells you the scan command;
it never pretends to search descriptions that are not there. Searching by YEAR
or NAME ("photos from June 2024", "sort my photos by date") works without a
scan, because the date and the filename are facts from the basic sort.

The studio (studio/index.html) uses the same matching in JavaScript, on the same index.
For a harder question — "Find me the picture from Christmas that I wore the blue sweater
with the apples" — hand index.json to your own Claude/ChatGPT and ask it: it reads the
descriptions and answers in plain English, on your plan tokens.

THE MAGIC TRICK (honesty rule): ALO always finds the right photo FIRST. The trick
(trick(), --trick, and the studio) then shows a DELIBERATE wrong card — a real photo
from the same album as the right one — and asks "Is this the image you were thinking
of?". On "No" it reveals the right photo it had found all along. The wrong card is
part of the show, never a real miss: if ALO cannot find a photo, it says so plainly.
"""
import argparse
import json
import re
from pathlib import Path

# Words that mean the same thing in a photo question. ALO expands your question with these.
SYNONYMS = {
    "dog": ["dog", "puppy", "golden retriever", "retriever"],
    "puppy": ["dog", "puppy", "golden retriever"],
    "cat": ["cat", "kitten", "orange cat", "tabby"],
    "kitten": ["cat", "kitten"],
    "receipt": ["receipt", "invoice", "bill", "payment", "total"],
    "invoice": ["receipt", "invoice", "bill"],
    "cake": ["cake", "birthday cake", "candles"],
    "birthday": ["birthday", "cake", "candles", "bunting"],
    "pasta": ["pasta", "spaghetti", "bowl"],
    "coffee": ["coffee", "croissant", "cup"],
    "trip": ["trip", "travel", "street", "sea", "mountain", "coast"],
    "sea": ["sea", "coast", "beach", "sunset"],
    "sunset": ["sunset", "sea", "shore"],
    "laptop": ["laptop", "computer", "desk", "notebook"],
}

STOP = {"find", "me", "the", "a", "an", "of", "from", "in", "on", "with", "that", "i", "picture",
        "photo", "photos", "image", "please", "show", "is", "there", "it", "my", "and", "to", "for"}

MONTHS = {"january": 1, "february": 2, "march": 3, "april": 4, "may": 5, "june": 6,
          "july": 7, "august": 8, "september": 9, "october": 10, "november": 11, "december": 12}
DATE_WORDS = set(MONTHS) | {"jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec"}
SHORT_MONTHS = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "jun": 6, "jul": 7, "aug": 8,
                "sep": 9, "sept": 9, "oct": 10, "nov": 11, "dec": 12}


def has_descriptions(index):
    """True when the Deep AI Scan has written descriptions into the index.
    A basic sort leaves every description and tag empty — then Ask ALO is
    locked for content questions, and only year/name search works."""
    return any((r.get("description") or r.get("tag")) for r in index)


def needs_descriptions(question):
    """Does this question need descriptions, or is it answerable from the
    basic sort alone (date, filename, folder)?"""
    m = re.search(r"sort(?: my photos| the photos| my gallery)? by (date|people|place|topic|album)", question.lower())
    if m:
        return m.group(1) != "date"
    content = [w for w in re.findall(r"[a-z0-9]+", question.lower())
               if w not in STOP and w not in DATE_WORDS and not re.fullmatch(r"(19|20)\d\d", w)]
    return bool(content)


def locked_message(run):
    return (
        "ALO hasn't learned your photos yet — this gallery was sorted with the basic sort only,\n"
        "so there are no descriptions for him to search. The magic trick (and finding a photo by\n"
        "what is in it) needs the Deep AI Scan first. The scan is optional: it can take hours for\n"
        "thousands of photos and uses your AI plan tokens.\n"
        "To run it, with your own Claude labelling the photos (your plan, no key):\n"
        f"  python scripts/classify.py --run {run} --deep-scan --labels labels.json\n"
        "Or with a Gemini/OpenAI key:\n"
        f"  python scripts/classify.py --run {run} --deep-scan\n"
        "If it runs out of tokens it stops and saves what is done — run the same command again\n"
        "after your plan resets. Until then you can still search by year or name:\n"
        '  "photos from June 2024"   "sort my photos by date"'
    )


def parse_date_filter(question):
    """Return (year, month-or-None) if the question names a date, else None.

    Understands "June 2024", "photos from June 2024", "in 2024", "2024-06".
    The index stores each photo's date as YYYY-MM-DD (EXIF date when the photo
    has one, otherwise the file date)."""
    q = question.lower()
    m = re.search(r"(20\d\d)-(\d{1,2})", q)
    if m:
        return int(m.group(1)), int(m.group(2))
    year = None
    m = re.search(r"\b(19\d\d|20\d\d)\b", q)
    if m:
        year = int(m.group(1))
    for name, num in {**MONTHS, **SHORT_MONTHS}.items():
        if re.search(rf"\b{name}\b", q):
            return year, num
    return (year, None) if year else None


def sort_by(index, criterion):
    """Group the gallery by date, people, place or topic (album). Returns
    a list of (group name, count, [photos]) sorted biggest first."""
    groups = {}
    for rec in index:
        if criterion == "date":
            key = (rec.get("date") or "")[:7] or "no date"
        elif criterion == "people":
            key = rec.get("people") or "no named people yet"
        elif criterion == "place":
            key = rec.get("place") or "no place noted"
        else:  # topic
            key = rec.get("album") or "other"
        groups.setdefault(key, []).append(rec)
    return sorted(groups.items(), key=lambda kv: -len(kv[1]))


def trick(index, question, limit=8):
    """The magic trick. ALO finds the right photo first (search), then picks a
    DELIBERATE wrong card: a real photo from the SAME album as the right one,
    with a different description, so it is plausible but clearly not the one
    asked for. Returns (right, wrong, matches) or (None, None, []) if ALO
    cannot find a photo at all — then there is no trick, only an honest miss."""
    matches, words = search(index, question, limit)
    if not matches:
        return None, None, []
    # The right card is the best match that is a real photo, not a duplicate
    # or blurry shot held for review — the review pile is never the answer.
    review = {"dupes", "blurry"}
    right = next((m for m in matches if m.get("album") not in review), matches[0])
    same_album = [r for r in index
                  if r.get("album") == right.get("album")
                  and r.get("filename") != right.get("filename")]
    # Prefer a wrong card whose description differs (a cat when you asked for
    # a dog, a different receipt) over one that looks almost identical.
    same_album.sort(key=lambda r: (r.get("description") == right.get("description"),
                                   r.get("filename", "")))
    wrong = same_album[0] if same_album and same_album[0].get("description") != right.get("description") else None
    if wrong is None:
        # Every photo in the album looks the same (e.g. six identical birthday
        # cakes) — then the wrong card must come from another album, or the
        # trick is invisible. Pick a clearly different photo instead.
        others = [r for r in index
                  if r.get("album") not in review
                  and r.get("album") != right.get("album")
                  and r.get("description") != right.get("description")]
        wrong = others[0] if others else None
    return right, wrong, matches


def tokens(question):
    words = re.findall(r"[a-z0-9]+", question.lower())
    out = []
    for w in words:
        if w in STOP:
            continue
        out.append(w)
        out.extend(SYNONYMS.get(w, []))
    # Keep order, drop duplicates
    seen, uniq = set(), []
    for w in out:
        if w not in seen:
            seen.add(w)
            uniq.append(w)
    return uniq


def search(index, question, limit=8):
    """Score each photo by how many of the question's words appear in its search text.

    A long question ("the picture from Christmas that I wore the blue sweater with the
    apples") must match at least two of its own words — one stray word like "blue" is
    not enough, and ALO says so instead of showing the wrong photo. That kind of
    question belongs to your own Claude/ChatGPT, reading index.json."""
    words = tokens(question)
    base = [w for w in re.findall(r"[a-z0-9]+", question.lower()) if w not in STOP]
    if not words:
        return [], words
    # A date in the question ("photos from June 2024") filters the gallery
    # first: the date is a fact from the index, not a word to match.
    pool = index
    df = parse_date_filter(question)
    if df:
        year, month = df

        def in_date(rec):
            d = rec.get("date") or ""
            if year and not d.startswith(str(year)):
                return False
            if month and d[5:7] != f"{month:02d}":
                return False
            return True

        pool = [r for r in index if in_date(r)]
        content_base = [w for w in base if w not in DATE_WORDS and not re.fullmatch(r"(19|20)\d\d", w)]
        if not content_base:
            pool.sort(key=lambda r: r.get("date", ""))
            return pool[:limit], words
    scored = []
    for rec in pool:
        text = rec.get("search_text", "").lower()
        hits = [w for w in words if w in text]
        base_hits = [w for w in base if w in text]
        if len(base) >= 3 and len(set(base_hits)) < 2:
            continue
        # A phrase hit ("golden retriever", "birthday cake") counts double
        phrase = sum(1 for w in words if " " in w and w in text)
        score = len(set(hits)) + phrase
        if score:
            scored.append((score, rec))
    # Best score first; a duplicate or blurry shot held for review never
    # outranks the real photo it duplicates.
    review = {"dupes", "blurry"}
    scored.sort(key=lambda s: (-s[0], s[1].get("album") in review, s[1].get("filename", "")))
    return [rec for _, rec in scored[:limit]], words


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("question", nargs="+")
    ap.add_argument("--limit", type=int, default=8)
    ap.add_argument("--trick", action="store_true",
                    help="Perform the magic trick: show a deliberate wrong card first, then the right one.")
    args = ap.parse_args()
    run = Path(args.run).expanduser()
    index_f = run / "index.json"
    if not index_f.exists():
        raise SystemExit(f"No index yet: {index_f} is missing. Run scripts/classify.py --run {run} first.")
    index = json.loads(index_f.read_text(encoding="utf-8"))
    question = " ".join(args.question)
    scanned = has_descriptions(index)
    if not scanned and needs_descriptions(question):
        # The gate: no descriptions, no trick. Say so plainly and tell them the scan command.
        print(locked_message(run))
        return
    # "sort my photos by date / people / place / topic" — a grouping, not a search.
    m = re.search(r"sort(?: my photos| the photos| my gallery)? by (date|people|place|topic|album)", question.lower())
    if m:
        criterion = {"album": "topic"}.get(m.group(1), m.group(1))
        print(f"ALO sorted your photos by {criterion}:")
        for name, recs in sort_by(index, criterion):
            print(f"  - {name}: {len(recs)} photo(s)")
        return
    if args.trick:
        right, wrong, matches = trick(index, question, args.limit)
        if not right:
            print("ALO could not find a photo like that in this gallery — so no trick, just an honest miss.")
            return
        print("ALO the Magician found the right photo first — then, as part of the trick,")
        print("he shows you a different card from the same album and asks:")
        if wrong:
            print(f'  WRONG CARD: {wrong.get("filename","")}  [{wrong.get("album","")}]  '
                  f'{wrong.get("description","") or wrong.get("tag","")}')
            print('  ALO: "Is this the image you were thinking of?"  (you say No)')
        print(f'  RIGHT CARD: {right.get("filename","")}  [{right.get("album","")}]  '
              f'{right.get("description","") or right.get("tag","")}')
        print('  ALO: "How about now?"  *applause*')
        return
    matches, words = search(index, question, args.limit)
    print(f'ALO looked for: {", ".join(words) or question}')
    if not matches:
        print("ALO could not find a photo like that in this gallery.")
        print('Try a simpler word from what you remember — "dog", "receipt", "birthday cake", "trip", "pasta".')
        print("Or hand index.json to your own Claude/ChatGPT and ask it the full question.")
        return
    print(f"ALO found {len(matches)} photo(s):")
    for m in matches:
        print(f"  - {m.get('filename','')}  [{m.get('album','')}]  {m.get('description','') or m.get('tag','')}")


if __name__ == "__main__":
    main()
