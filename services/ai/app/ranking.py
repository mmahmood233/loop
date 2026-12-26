"""Orders items for one shopper. Training and the live service both build features here."""
from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .pricing import CATEGORY_ORDER, CONDITION_ORDER, Tables, brand_key, plain, size_number

MODEL_DIR = Path(__file__).resolve().parent.parent / "models" / "feed"
FEATURES = ["category_share", "category_share_saved", "category_is_latest", "brand_share", "brand_known", "brand_category_share",
            "price_gap", "price_difference", "size_match", "title_closest", "title_top3", "title_words_seen",
            "condition", "condition_difference", "history_items"]
MAX_HISTORY = 50
HALF_LIFE = 10  # an item 10 places further back in the history counts half as much


@dataclass
class Items:
    """Columns describing a set of items, in the order given."""
    category: np.ndarray
    brand: np.ndarray
    log_price: np.ndarray
    size: np.ndarray
    condition: np.ndarray
    title: np.ndarray  # one unit-length row per item
    words: list[frozenset[str]]

    def take(self, rows) -> Items:
        return Items(self.category[rows], self.brand[rows], self.log_price[rows], self.size[rows], self.condition[rows],
                     self.title[rows], [self.words[i] for i in rows])


def describe(items: list[dict], tables: Tables) -> Items:
    """Each item needs title, category, brand, size, condition and price (in dollars)."""
    words = [plain(i["title"]).split() for i in items]
    vectors = np.array([tables.meaning([w for w in row if len(w) > 1 or w.isdigit()]) for row in words], np.float32).reshape(len(items), -1)
    length = np.linalg.norm(vectors, axis=1, keepdims=True)
    return Items(
        np.array([CATEGORY_ORDER.index(i["category"]) if i["category"] in CATEGORY_ORDER else -1 for i in items]),
        np.array([brand_key(i["brand"]) for i in items], object),
        np.array([math.log(i["price"]) for i in items]),
        np.array([size_number(i["size"], i["category"]) for i in items], float),
        np.array([CONDITION_ORDER.index(i["condition"]) for i in items], float),
        vectors / np.where(length > 0, length, 1), [frozenset(row) for row in words])


def features(history: Items, saved: np.ndarray, items: Items) -> np.ndarray:
    """One row per item. `history` is newest first; `saved` marks items the shopper saved, offered on or bought."""
    n = len(history.log_price)
    weight = 0.5 ** (np.arange(n) / HALF_LIFE)
    share = weight / weight.sum()
    strong = weight * saved
    strong = strong / strong.sum() if strong.sum() else strong
    same_category = items.category[:, None] == history.category[None]
    same_brand = (items.brand[:, None] == history.brand[None]) & (items.brand != "")[:, None]
    # Compare prices within the same category when the shopper has looked at it, otherwise overall.
    in_category = same_category * weight
    total = in_category.sum(1)
    usual = np.where(total > 0, (in_category @ history.log_price) / np.where(total > 0, total, 1), share @ history.log_price)
    difference = items.log_price - usual
    # Sizes only compare within sneakers or within clothes.
    shoe = CATEGORY_ORDER.index("sneakers")
    comparable = ((items.category == shoe)[:, None] == (history.category == shoe)[None]) & ~np.isnan(items.size)[:, None] & ~np.isnan(history.size)[None]
    close = np.abs(np.nan_to_num(items.size)[:, None] - np.nan_to_num(history.size)[None]) <= 0.5
    size_weight = (comparable * weight).sum(1)
    size_match = np.where(size_weight > 0, (comparable * close * weight).sum(1) / np.where(size_weight > 0, size_weight, 1), np.nan)
    alike = items.title @ history.title.T
    top = -np.sort(-alike, axis=1)[:, :3]
    seen = frozenset().union(*history.words)
    return np.column_stack([
        same_category @ share, same_category @ strong, same_category[:, 0], same_brand @ share, items.brand != "",
        (same_brand & same_category) @ share, np.abs(difference), difference, size_match, top[:, 0], top.mean(1),
        [len(w & seen) / len(w) if w else 0 for w in items.words],
        items.condition, items.condition - share @ history.condition, np.full(len(items.log_price), n)]).astype(np.float32)


def mix(order: list[int], category: list[str], seller: list[str], newest: list[int], every: int = 5) -> list[int]:
    """Keeps the feed varied: no more than two in a row alike, and every fifth place goes to a new arrival."""
    left, fresh, out = list(order), list(newest), []
    while left:
        if len(out) % every == every - 1:
            fresh = [i for i in fresh if i in left]
            pick = fresh[0]
        else:
            last = out[-2:]
            pick = next((i for i in left if len(last) < 2 or not (
                all(category[i] == category[j] for j in last) or all(seller[i] == seller[j] for j in last))), left[0])
        left.remove(pick)
        out.append(pick)
    return out


def first_feed(likes: dict, items: list[dict]) -> list[int]:
    """Order for someone with no history yet, from what they picked on the welcome screens. A simple rule, not the model."""
    brands, sizes = {brand_key(b) for b in likes["brands"]}, {s.strip().lower() for s in likes["sizes"]}
    score = [2 * (i["category"] in likes["categories"]) + 1.5 * (brand_key(i["brand"]) in brands if i["brand"] else 0)
             + ((i["size"] or "").strip().lower() in sizes) for i in items]
    unseen = [i for i in sorted(range(len(items)), key=lambda i: -score[i]) if not items[i].get("seen")]
    return mix(unseen, [i["category"] for i in items], [i["seller_id"] for i in items], sorted(unseen)) + [i for i, x in enumerate(items) if x.get("seen")]


class FeedModel:
    def __init__(self, tables: Tables, folder: Path = MODEL_DIR):
        import lightgbm

        self.tables, self.model = tables, lightgbm.Booster(model_file=folder / "ranker.txt")

    def rank(self, history: list[dict], items: list[dict]) -> list[int]:
        """Positions of `items`, best first, with items the shopper already opened at the end. `items` must arrive newest first."""
        if not history or not items:
            return list(range(len(items)))
        history = history[:MAX_HISTORY]
        x = features(describe(history, self.tables), np.array([bool(h["saved"]) for h in history]), describe(items, self.tables))
        order = np.argsort(-self.model.predict(x), kind="stable").tolist()
        category, seller = [i["category"] for i in items], [i["seller_id"] for i in items]
        unseen = [i for i in order if not items[i].get("seen")]
        return mix(unseen, category, seller, sorted(unseen)) + [i for i in order if items[i].get("seen")]
