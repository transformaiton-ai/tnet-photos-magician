#!/usr/bin/env python3
"""TNet Photos Magician — demo-magic-v2.gif
Slow, high-quality GIF built from the real studio screenshots and the
high-res demo-roll photos (1280x960). No low-res atlas tiles for close-ups.
Local Chromium is blocked in this VM, so frames are composed with PIL.
"""
import math, random, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

BASE = "/home/hatch/workspace/tnet-photos-magician"
OUT = "/tmp/demo-magic-v2-test.gif"
W, H = 1280, 720
S = W / 1280.0  # scale factor for fonts/sizes
BG = (6, 11, 23)
AQUA = (119, 206, 191)
BLUE = (124, 156, 240)
WHITE = (255, 255, 255)
MUTE = (143, 163, 191)
DARK = (13, 22, 44)

def font(sz, bold=True):
    p = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
    return ImageFont.truetype(p, max(8, int(sz * S)))

def load(path):
    return Image.open(f"{BASE}/{path}").convert("RGB")

def fit(img, box_w, box_h):
    """Resize img to fit inside box, keeping aspect."""
    iw, ih = img.size
    f = min(box_w / iw, box_h / ih)
    return img.resize((max(1, int(iw * f)), max(1, int(ih * f))), Image.LANCZOS)

def crop169(img):
    w, h = img.size
    target = w * 9 / 16
    if h > target:
        top = int((h - target) / 2)
        img = img.crop((0, top, w, top + int(target)))
    return img.resize((W, H), Image.LANCZOS)

def card_photo(img, w, h):
    """Photo as a playing card: white border, soft shadow."""
    ph = fit(img, w - 16, h - 16)
    card = Image.new("RGB", (w, h), (20, 30, 55))
    d = ImageDraw.Draw(card)
    d.rounded_rectangle([0, 0, w - 1, h - 1], radius=int(14 * S), fill=(255, 255, 255))
    card.paste(ph, ((w - ph.width) // 2, (h - ph.height) // 2))
    return card

def caption(img, text, sub=None):
    d = ImageDraw.Draw(img, "RGBA")
    bar_h = int((96 if sub is None else 130) * S)
    d.rectangle([0, H - bar_h, W, H], fill=(0, 0, 0, 170))
    f = font(40)
    # wrap to two lines if needed
    words, lines, cur = text.split(), [], ""
    for wd in words:
        t = (cur + " " + wd).strip()
        if d.textlength(t, font=f) > W - 80 and cur:
            lines.append(cur); cur = wd
        else:
            cur = t
    lines.append(cur)
    y = H - bar_h + int(14 * S)
    for ln in lines[:2]:
        d.text((W // 2, y), ln, font=f, fill=WHITE, anchor="ma")
        y += int(46 * S)
    if sub:
        d.text((W // 2, y + int(2 * S)), sub, font=font(26, bold=False), fill=MUTE, anchor="ma")
    return img

def title_bar(img, text):
    d = ImageDraw.Draw(img)
    d.text((W // 2, int(26 * S)), text, font=font(44), fill=WHITE, anchor="ma")
    return img

def ease(t):
    return 1 - (1 - t) ** 3

frames, durations = [], []
def add(img, ms):
    frames.append(img.copy())
    durations.append(int(ms))

ROLL = "examples/demo-roll/"
PH = {n: load(f"{ROLL}{n}") for n in
      ["family-01.jpg", "family-02.jpg", "food-01.jpg", "food-02.jpg",
       "pets-01.jpg", "pets-02.jpg", "pets-03.jpg", "trip-01.jpg",
       "trip-02.jpg", "receipt-01.jpg", "receipt-02.jpg", "work-01.jpg",
       "work-02.jpg", "nature-01.jpg", "friends-01.jpg", "shopping-01.jpg"]}
ALO = load("studio/alo-magician.png")
OPENING = crop169(load("assets/studio-opening.png"))
SORTED = crop169(load("assets/studio-sorted.png"))

# ---- 1. Opening wall ----
f = OPENING.copy()
caption(f, "73 photos. One messy gallery.")
add(f, 2600)

# ---- 2. Sort fly-in, 7s @ 6fps ----
albums = [
    ("Family", ["family-01.jpg", "family-02.jpg"]),
    ("Food", ["food-01.jpg", "food-02.jpg"]),
    ("Pets", ["pets-01.jpg", "pets-03.jpg"]),
    ("Trip · June 2024", ["trip-01.jpg", "trip-02.jpg"]),
    ("Receipts", ["receipt-01.jpg", "receipt-02.jpg"]),
    ("Work", ["work-01.jpg", "work-02.jpg"]),
]
slot_w, slot_h = 330, 210
slots = []
for i, (name, _) in enumerate(albums):
    col, row = i % 3, i // 3
    x = 90 + col * 380
    y = 130 + row * 250
    slots.append((x, y, name))
random.seed(7)
fly = []  # (photo, album_idx, slot_pos, start, from_xy)
k = 0
for ai, (name, photos) in enumerate(albums):
    for j, pn in enumerate(photos):
        sx = 60 + random.randint(0, 500)
        sy = 90 + random.randint(0, 420)
        tx = slots[ai][0] + 20 + j * 150
        ty = slots[ai][1] + 55
        fly.append((pn, ai, (tx, ty), 0.4 + k * 0.45, (sx, sy)))
        k += 1
FPS = 6
for fi in range(42):
    t = fi / FPS
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    title_bar(img, "Sort my gallery")
    landed = [0] * 6
    for (pn, ai, (tx, ty), start, (sx, sy)) in fly:
        if t < start:
            continue
        p = min(1.0, (t - start) / 1.4)
        e = ease(p)
        x = int(sx + (tx - sx) * e)
        y = int(sy + (ty - sy) * e)
        w = int(230 - (230 - 140) * e)
        h = int(w * 0.75)
        thumb = fit(PH[pn], w, h)
        img.paste(thumb, (x, y))
        if p >= 1:
            landed[ai] += 1
    # slot outlines + labels drawn AFTER the photos, so labels stay readable
    for (x, y, name) in slots:
        d.rounded_rectangle([x, y, x + slot_w, y + slot_h], radius=16, outline=AQUA, width=2)
        d.text((x + slot_w // 2, y + 8), name, font=font(26), fill=WHITE, anchor="ma")
    # album counts
    for ai, (x, y, name) in enumerate(slots):
        if landed[ai]:
            d.text((x + slot_w - 14, y + slot_h - 34), f"{landed[ai]} photos", font=font(22), fill=AQUA, anchor="ra")
    caption(img, "ALO waves his wand — every photo flies home.")
    add(img, 1000 // FPS)

# ---- 3. Sorted view ----
f = SORTED.copy()
caption(f, "Sorted. Family, Food, Pets, Trips, Receipts…")
add(f, 2600)

# ---- 4. Ask ALO, typing ----
def ask_frame(text, ms):
    img = Image.new("RGB", (W, H), BG)
    alo = fit(ALO, 400, 400)
    img.paste(alo, (70, 150))
    d = ImageDraw.Draw(img, "RGBA")
    d.rounded_rectangle([520, 180, 1210, 420], radius=22, fill=(255, 255, 255, 255))
    d.text((560, 205), "Ask ALO", font=font(30), fill=(6, 16, 31))
    # wrap the question so it stays inside the bubble (bubble text area is 560..1180)
    qf = font(38)
    words, lines, cur = text.split(), [], ""
    for wd in words:
        t = (cur + " " + wd).strip()
        if d.textlength(t, font=qf) > 600 and cur:
            lines.append(cur); cur = wd
        else:
            cur = t
    lines.append(cur)
    y = 255
    for ln in lines[:2]:
        d.text((560, y), ln, font=qf, fill=(6, 16, 31))
        y += int(48 * S)
    d.text((865, 445), "Nothing leaves your computer.",
           font=font(24, bold=False), fill=MUTE, anchor="ma")
    caption(img, "Ask ALO to find a picture — in plain English.")
    add(img, ms)

ask_frame("Find me the", 450)
ask_frame("Find me the picture of the", 450)
ask_frame("Find me the picture of the dog", 1900)

# ---- 5. Card storm, 3.5s @ 6fps ----
storm_photos = ["family-01.jpg", "food-01.jpg", "trip-01.jpg", "nature-01.jpg",
                "friends-01.jpg", "shopping-01.jpg", "receipt-01.jpg", "work-01.jpg",
                "pets-03.jpg", "food-02.jpg"]
random.seed(11)
storm = []
for i, pn in enumerate(storm_photos):
    # fly in from the left/right edges only, staying below the title,
    # and stop in a ring around ALO — never covering his face
    sx = random.choice([-220, W + 20])
    sy = random.randint(200, 560)
    ang = (i / len(storm_photos)) * 2 * math.pi
    ex = int(W // 2 + 300 * math.cos(ang))
    ey = int(400 + 240 * math.sin(ang))
    storm.append((pn, 0.25 * i, (sx, sy), (ex, ey), random.randint(-28, 28)))
alo_c = fit(ALO, 380, 380)
for fi in range(21):
    t = fi / FPS
    img = Image.new("RGB", (W, H), BG)
    title_bar(img, "Photos fly at ALO like playing cards…")
    img.paste(alo_c, (W // 2 - 190, 210))
    for (pn, start, (sx, sy), (ex, ey), rot) in storm:
        if t < start:
            continue
        p = min(1.0, (t - start) / 1.1)
        e = ease(p)
        x = int(sx + (ex - sx) * e)
        y = int(sy + (ey - sy) * e)
        w = int(200 - 60 * e)
        thumb = fit(PH[pn], w, int(w * 0.75)).rotate(rot * (1 - e), expand=True, resample=Image.BICUBIC, fillcolor=BG)
        img.paste(thumb, (x - thumb.width // 2, y - thumb.height // 2))
    add(img, 1000 // FPS)

# ---- 6. Wrong card, large, hold 3s ----
def big_card(photo, cap, sub=None, highlight_no=False, show_buttons=True):
    img = Image.new("RGB", (W, H), BG)
    c = card_photo(PH[photo], 640, 440)
    img.paste(c, (W // 2 - 320, 80))
    d = ImageDraw.Draw(img)
    if show_buttons:
        # buttons sit above the caption bar (bar starts at H-130 when a sub is given)
        d.rounded_rectangle([W // 2 - 260, 536, W // 2 - 30, 580], radius=22, fill=(16, 120, 80))
        d.text((W // 2 - 145, 545), "Yes", font=font(28), fill=WHITE, anchor="ma")
        fill_no = (220, 40, 70) if highlight_no else (120, 30, 45)
        d.rounded_rectangle([W // 2 + 30, 536, W // 2 + 260, 580], radius=22, fill=fill_no)
        d.text((W // 2 + 145, 545), "No", font=font(28), fill=WHITE, anchor="ma")
    caption(img, cap, sub)
    return img

add(big_card("pets-02.jpg", "Is this the image you were thinking of?",
             "ALO caught a card — the orange cat. (This is the trick.)", highlight_no=True), 3000)

# ---- 7. Flip / sparkle, 1.5s @ 6fps ----
random.seed(3)
stars = [(random.randint(300, 980), random.randint(100, 580), random.randint(4, 12)) for _ in range(26)]
for fi in range(9):
    t = fi / 8  # 0..1
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    # card width shrinks to 0 then grows back, swapping photo at the middle
    if t < 0.5:
        photo, f = "pets-02.jpg", 1 - t * 2
    else:
        photo, f = "pets-01.jpg", (t - 0.5) * 2
    w = max(8, int(640 * f))
    c = card_photo(PH[photo], w, 440)
    img.paste(c, (W // 2 - w // 2, 80))
    for (sx, sy, r) in stars:
        if random.random() < 0.7:
            d.ellipse([sx - r, sy - r, sx + r, sy + r], fill=(255, 220, 120))
    caption(img, "Watch closely… the card transforms!")
    add(img, 1000 // FPS)

# ---- 8. Right card, hold 3s (no buttons — the question is answered) ----
add(big_card("pets-01.jpg", "How about now?",
             "The golden retriever — the photo you asked for. ALO knew it all along.",
             show_buttons=False), 3000)

# ---- 9. Applause / confetti, 2s @ 6fps ----
random.seed(5)
conf = [(random.randint(0, W), random.randint(-720, 0), random.choice([(255, 220, 120), AQUA, (255, 90, 122), WHITE]), random.randint(8, 16)) for _ in range(60)]
for fi in range(12):
    img = big_card("pets-01.jpg", "Applause! The crowd goes wild!",
                   "That's the one — ALO the Magician found it.", show_buttons=False)
    d = ImageDraw.Draw(img)
    for (cx, cy, col, s) in conf:
        y = (cy + fi * 90) % (H + 40) - 20
        if y > 560:
            continue  # keep confetti off the caption bar
        d.rectangle([cx, y, cx + s, y + s // 2], fill=col)
    # repaint the caption bar + text on top, so confetti never covers the words
    caption(img, "Applause! The crowd goes wild!",
            "That's the one — ALO the Magician found it.")
    add(img, 1000 // FPS)

# ---- 10. End card, hold 3s ----
img = Image.new("RGB", (W, H), BG)
alo = fit(ALO, 560, 560)
img.paste(alo, (60, 80))
d = ImageDraw.Draw(img)
d.text((680, 180), "TNet Photos", font=font(72), fill=WHITE)
d.text((680, 260), "Magician", font=font(72), fill=AQUA)
d.text((680, 380), "Your AI Advisor is", font=font(34), fill=WHITE)
d.text((680, 425), "waiting for you.", font=font(34), fill=WHITE)
d.text((680, 500), "transformaiton.net", font=font(36), fill=AQUA)
add(img, 3000)

print(f"frames: {len(frames)}, total duration: {sum(durations)/1000:.1f}s")
# save at 960x600 (downscaled from the 1280x720 masters) to keep the file
# under ~10 MB while staying sharp — 1280x720 rendered 13.1 MB
small = [fr.resize((960, 600), Image.LANCZOS) for fr in frames]
pal = [fr.convert("P", palette=Image.ADAPTIVE, colors=192) for fr in small]
pal[0].save(OUT, save_all=True, append_images=pal[1:], duration=durations,
            loop=0, optimize=True, disposal=2)
import os
print("saved", OUT, os.path.getsize(OUT) / 1e6, "MB")
