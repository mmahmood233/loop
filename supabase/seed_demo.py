"""Adds demo sellers and items to the LOCAL database.

Photos: Nauman, F. (2024), Clothing Dataset for Second-Hand Fashion v3, CC BY 4.0,
https://doi.org/10.5281/zenodo.13788681. Prices are made up for the demo.
Run: services/ai/.venv/bin/python supabase/seed_demo.py [--reset]
"""
import io
import json
import subprocess
import sys
import uuid
from concurrent.futures import ThreadPoolExecutor

import httpx
from PIL import Image, ImageChops, ImageStat

env = dict(l.split("=", 1) for l in subprocess.run(["supabase", "status", "-o", "env"], capture_output=True, text=True, check=True).stdout.splitlines() if "=" in l)
API, KEY = env["API_URL"].strip('"'), env["SECRET_KEY"].strip('"') if "SECRET_KEY" in env else env["SERVICE_ROLE_KEY"].strip('"')
assert "127.0.0.1" in API or "localhost" in API, "Demo data is for the local database only."

TYPES = {"T-shirt": ("t-shirt", 9), "Top": ("top", 10), "Tank Top": ("top", 8), "Shirt": ("shirt", 16), "Blouse": ("shirt", 15), "Sweater": ("sweater", 22), "Cardigan": ("sweater", 20), "Hoodie": ("hoodie", 25), "Jacket": ("jacket", 38), "Denim Jacket": ("jacket", 36), "Blazer": ("jacket", 34), "Winter Jacket": ("coat", 55), "Outerwear": ("coat", 48), "Dress": ("dress", 24), "Skirt": ("skirt", 14), "Trousers": ("trousers", 18), "Jeans": ("jeans", 26), "Shorts": ("shorts", 12), "Training Top": ("activewear", 13)}
CONDITION = {5: "like_new", 4: "good", 3: "fair"}
http = httpx.Client(timeout=30, headers={"apikey": KEY, "Authorization": f"Bearer {KEY}"})


def ok(r):
    if r.is_error:
        raise SystemExit(f"{r.request.method} {r.request.url.path}: {r.status_code} {r.text[:300]}")
    return r


def rows(offset):
    r = httpx.get("https://datasets-server.huggingface.co/rows", timeout=30, params={"dataset": "fnauman/fashion-second-hand-front-only-rgb", "config": "default", "split": "train", "offset": offset, "length": 60})
    return [x["row"] for x in ok(r).json()["rows"]]


PALETTE = {"Black": (30, 30, 34), "White": (232, 230, 226), "Grey": (135, 137, 142), "Blue": (62, 92, 145), "Red": (178, 32, 45), "Green": (72, 105, 72), "Pink": (222, 140, 160), "Brown": (112, 78, 56), "Beige": (200, 180, 150), "Yellow": (220, 185, 60), "Purple": (105, 70, 125)}
NO_BRAND = {"none", "unknown", "no brand", "not applicable", "unreadable", "missing", "nan"}


def cut_out(row):
    """Finds the garment on its pure white background and checks its colour label."""
    image = Image.open(io.BytesIO(ok(httpx.get(row["image"]["src"], timeout=30)).content)).convert("RGB")
    difference = ImageChops.difference(image, Image.new("RGB", image.size, "white"))
    r, g, b = difference.split()
    mask = ImageChops.lighter(ImageChops.lighter(r, g), b).point(lambda v: 255 if v > 6 else 0)
    box = mask.getbbox()
    if not box or (box[2] - box[0]) < 200:
        return None
    image, mask = image.crop(box), mask.crop(box)
    mean = ImageStat.Stat(image, mask).mean
    nearest = min(PALETTE, key=lambda n: sum((a - b) ** 2 for a, b in zip(PALETTE[n], mean, strict=True)))
    return image, mask, nearest


if "--reset" in sys.argv:
    for user in ok(http.get(f"{API}/auth/v1/admin/users?per_page=200")).json()["users"]:
        if user["email"].endswith(".demo@example.test"):
            ok(http.delete(f"{API}/auth/v1/admin/users/{user['id']}"))

# People to sign in as when showing the app. Rae can review held and reported items. This password only works on your own computer's database.
people = {u["email"] for u in ok(http.get(f"{API}/auth/v1/admin/users?per_page=200")).json()["users"]}
for name in ("Maya", "Sam", "Rae"):
    if f"{name.lower()}@example.test" not in people:
        ok(http.post(f"{API}/auth/v1/admin/users", json={"email": f"{name.lower()}@example.test", "password": "loop-demo-2026", "email_confirm": True, "user_metadata": {"display_name": name}}))
for user in ok(http.get(f"{API}/auth/v1/admin/users?per_page=200")).json()["users"]:
    if user["email"] == "rae@example.test":
        ok(http.post(f"{API}/rest/v1/moderators", json={"user_id": user["id"]}, headers={"Prefer": "resolution=ignore-duplicates"}))

if ok(http.get(f"{API}/rest/v1/listings?is_demo=eq.true&select=id&limit=1")).json():
    raise SystemExit("Demo items already exist.")

with ThreadPoolExecutor(4) as pool:
    pages = list(pool.map(rows, (0, 6000, 13000, 21000)))
picked, per_type = [], {}
for row in (r for group in zip(*pages) for r in group):
    colours = [c for c in json.loads((row["colors"] or "[]").replace("'", '"')) if c]
    if row["type"] in TYPES and row["condition"] in CONDITION and colours and per_type.get(row["type"], 0) < 14:
        per_type[row["type"]] = per_type.get(row["type"], 0) + 1
        picked.append((row, colours[0]))
with ThreadPoolExecutor(8) as pool:
    cut = list(pool.map(lambda job: cut_out(job[0]), picked))
# Some labels in the dataset are wrong, so keep only items whose photo agrees.
good, per_type = [], {}
for (row, colour), found in zip(picked, cut, strict=True):
    if found and found[2] == colour and per_type.get(row["type"], 0) < 4:
        per_type[row["type"]] = per_type.get(row["type"], 0) + 1
        good.append((row, colour, found))
picked = good[:36]

sellers = []
for name in ("Mina", "Theo", "Ade"):
    user = {"email": f"{name.lower()}.demo@example.test", "password": uuid.uuid4().hex, "email_confirm": True, "user_metadata": {"display_name": name}}
    sellers.append(ok(http.post(f"{API}/auth/v1/admin/users", json=user)).json()["id"])


def add(job):
    i, (row, colour, (image, mask, _)) = job
    category, base = TYPES[row["type"]]
    side_w = max(image.width, int(image.height * 0.8))
    side_h = int(side_w / 0.8)
    canvas = Image.new("RGB", (int(side_w * 1.14), int(side_h * 1.14)), "#ECEDEF")
    canvas.paste(image, ((canvas.width - image.width) // 2, (canvas.height - image.height) // 2), mask)
    canvas.thumbnail((1000, 1250))
    data = io.BytesIO()
    canvas.save(data, "JPEG", quality=85)
    seller, listing = sellers[i % 3], str(uuid.uuid4())
    path = f"{seller}/{listing}/demo.jpg"
    ok(http.post(f"{API}/storage/v1/object/listing-photos/{path}", content=data.getvalue(), headers={"Content-Type": "image/jpeg"}))
    brand = row["brand"] if row["brand"] and row["brand"].strip().lower() not in NO_BRAND else None
    price = round(base * {"like_new": 1.2, "good": 1, "fair": 0.7}[CONDITION[row["condition"]]]) * 100
    ok(http.post(f"{API}/rest/v1/listings", json={"id": listing, "seller_id": seller, "title": f"{colour} {row['type'].lower()}", "description": f"Material: {row['material']}." if row["material"] else "", "category": category, "brand": brand, "colour": colour, "condition": CONDITION[row["condition"]], "price_cents": price, "is_demo": True}))
    ok(http.post(f"{API}/rest/v1/listing_photos", json={"listing_id": listing, "path": path, "position": 0}))
    ok(http.patch(f"{API}/rest/v1/listings?id=eq.{listing}", json={"status": "active", "published_at": f"2026-12-24T{i % 24:02d}:{i:02d}:00Z"}))


with ThreadPoolExecutor(6) as pool:
    list(pool.map(add, enumerate(picked)))
print(f"Added {len(picked)} demo items.")
