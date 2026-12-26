"""Turns MerRec rows into the app's own categories and conditions."""
from __future__ import annotations

import collections

import numpy as np
import pyarrow as pa

from app.pricing import brand_key

CONDITIONS = {"New": "new", "Like new": "like_new", "Good": "good", "Fair": "fair", "Poor": "poor"}
SNEAKER_BRANDS = {"nike", "jordan", "air jordan", "adidas", "new balance", "vans", "converse", "puma", "reebok", "asics",
                  "saucony", "brooks", "hoka", "hoka one one", "on", "on running", "under armour", "fila", "yeezy", "skechers",
                  "veja", "golden goose", "k swiss", "salomon", "mizuno", "diadora", "onitsuka tiger", "allbirds", "keds", "superga"}
NOT_SNEAKERS = ("sandal", "slide", "crocs", "clog", "cleat", "slipper", "boot", "flip flop", "foam runner", "heels", "loafer")


def category(c1: str | None, c2: str | None, name: str, brand: str) -> str | None:
    """The app category, or None when the item isn't something the app sells."""
    c1, c2, name = (c1 or "").lower(), (c2 or "").lower(), name.lower()
    if c1 == "shoes":
        if any(w in name for w in NOT_SNEAKERS) or brand == "crocs":
            return None
        if c2 == "fashion sneakers" or (c2 == "athletic" and (brand in SNEAKER_BRANDS or "sneaker" in name)):
            return "sneakers"
        return None
    if c1 == "athletic apparel":
        return None if c2 in ("socks", "other", "") else "activewear"
    if c1 in ("tops & blouses", "tops"):
        if c2 in ("t-shirts",):
            return "t-shirt"
        if c2 in ("button down shirt", "button-front", "dress shirts", "polos", "polo shirt", "polo, rugby", "rugby shirts", "hawaiian"):
            return "shirt"
        return "top"
    if c1 == "sweaters":
        return "hoodie" if c2 == "hooded" else "sweater"
    if c1 == "sweats & hoodies":
        return {"hoodie": "hoodie", "sweatshirt, pullover": "sweater", "sweat pants": "trousers", "track jacket": "jacket"}.get(c2)
    if c1 == "coats & jackets":
        return "coat" if c2 in ("trench", "peacoat", "parka", "wool", "raincoat", "rainwear", "cape", "overcoat") else "jacket"
    if c1 in ("suits & blazers", "blazers & sport coats"):
        return "jacket" if c2 in ("blazer", "one button", "two button", "three button", "double breasted") else None
    return {"dresses": None if "jumpsuits" in c2 else "dress", "skirts": "skirt", "pants": "trousers", "jeans": "jeans",
            "shorts": "shorts"}.get(c1)


def clean(raw: pa.Table) -> tuple[dict[str, np.ndarray], collections.Counter]:
    """One row per item: its sale price if it sold, otherwise the first price seen."""
    dropped, items = collections.Counter(), {}
    cols = {c: raw[c].to_pylist() for c in raw.column_names if c != "stime"}
    order = raw["stime"].cast(pa.int64()).to_numpy()
    for i in np.argsort(order, kind="stable"):
        name, price, cond = cols["name"][i], cols["price"][i], CONDITIONS.get(cols["item_condition_name"][i])
        if not name or cond is None or price is None or not 1 <= price <= 5000:
            dropped["missing or odd value"] += 1
            continue
        brand = brand_key(cols["brand_name"][i])
        cat = category(cols["c1_name"][i], cols["c2_name"][i], name, brand)
        if cat is None:
            dropped["not sold in the app"] += 1
            continue
        lowered = f" {name.lower()} "
        if any(w in lowered for w in (" bundle", " lot of", " lot ", "reserved", " set of", " pack", "custom order", " pcs", " pieces")):
            dropped["bundle or reserved"] += 1
            continue
        item, sold, month = cols["item_id"][i], cols["sold"][i], cols["month"][i]
        old = items.get(item)
        if old is None or (sold and not old[6]):
            # An item belongs to the first month it was seen in, so it can't be in both training and test.
            items[item] = (name, cat, brand, cols["size_name"][i], cond, float(price), sold, old[7] if old else month)
    fields = ["title", "category", "brand", "size", "condition", "price", "sold", "month"]
    return {f: np.array([v[j] for v in items.values()], dtype=object if j < 5 or j == 7 else None) for j, f in enumerate(fields)}, dropped
