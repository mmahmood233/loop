"""Price ranges for clothes and sneakers. Training and the live service both build features here."""
from __future__ import annotations

import itertools
import json
import math
import re
import unicodedata
from collections.abc import Iterable
from pathlib import Path

MODEL_DIR = Path(__file__).resolve().parent.parent / "models" / "price"
CATEGORY_ORDER = ["t-shirt", "top", "shirt", "sweater", "hoodie", "jacket", "coat", "dress", "skirt", "trousers",
                  "jeans", "shorts", "activewear", "sneakers"]
CONDITION_ORDER = ["poor", "fair", "good", "like_new", "new"]
FEATURES = ["category", "condition", "brand_level", "brand_count", "brand_category_level", "brand_category_count",
            "size", "title_score", "title_known", "title_words", "category_title_score"]
MEANING = 40  # numbers that place a title near titles with similar words
FEATURES += [f"meaning_{i}" for i in range(MEANING)]
CATEGORICAL = ["category"]
LETTER_SIZES = {"xxs": -3, "xs": -2, "s": -1, "small": -1, "m": 0, "medium": 0, "l": 1, "large": 1, "xl": 2,
                "xxl": 3, "2xl": 3, "3xl": 4, "xxxl": 4, "4xl": 5, "5xl": 6}
NO_BRAND = {"", "none", "no brand", "unbranded", "unknown", "n a", "na", "other", "generic", "handmade"}
WORD = re.compile(r"[a-z0-9]+")


def plain(text: str | None) -> str:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower().replace("'", "")
    return " ".join(WORD.findall(text))


def brand_key(brand: str | None) -> str:
    key = plain(brand)
    return "" if key in NO_BRAND else key


def title_tokens(title: str | None) -> list[str]:
    words = [w for w in plain(title).split() if len(w) > 1 or w.isdigit()]
    return list(dict.fromkeys(words + [f"{a} {b}" for a, b in itertools.pairwise(words)]))


def size_number(size: str | None, category: str) -> float:
    """Letter sizes become -3 to 6. Shoe sizes keep their US number. Anything else is unknown."""
    text = (size or "").lower().strip()
    if category == "sneakers":
        found = re.search(r"\d{1,2}(?:\.\d)?", text.removeprefix("us").removeprefix("uk"))
        return float(found.group()) if found and not text.startswith(("uk", "eu")) and 3 <= float(found.group()) <= 18 else math.nan
    first = re.match(r"[0-9]?[a-z]+", text)
    return float(LETTER_SIZES[first.group()]) if first and first.group() in LETTER_SIZES else math.nan


class Tables:
    """Average log prices and title word weights learned in training."""

    def __init__(self, data: dict, vectors=None):
        self.mean, self.brand, self.brand_category = data["mean"], data["brand"], data["brand_category"]
        self.category, self.words = data["category"], data["words"]
        self.category_words, self.category_base = data.get("category_words", {}), data.get("category_base", 0.0)
        self.vectors, self.position = vectors, {w: i for i, w in enumerate(self.words)}

    def brand_features(self, brand: str, category: str) -> tuple[float, int, float, int]:
        base = self.category[category][0] if category in self.category else self.mean
        level, count = self.brand.get(brand, (0.0, 0)) if brand else (0.0, 0)
        both, both_count = self.brand_category.get(f"{brand}|{category}", (level, 0)) if brand else (0.0, 0)
        return level, count, base + both, both_count

    def category_title_score(self, tokens: list[str], category: str) -> float:
        """Words can mean different things per category: "air" matters for sneakers, not for dresses."""
        known = [self.category_words[k] for t in tokens for k in (t, f"{category}|{t}") if k in self.category_words]
        return self.category_base + (sum(known) / math.sqrt(len(known)) if known else 0.0)

    def meaning(self, tokens: list[str]) -> list[float]:
        rows = [self.position[t] for t in tokens if t in self.position]
        return (self.vectors[rows].astype("float64").sum(0) / math.sqrt(len(rows))).tolist() if rows else [0.0] * MEANING

    def title_features(self, tokens: Iterable[str]) -> tuple[float, int, int]:
        tokens = list(tokens)
        known = [self.words[t] for t in tokens if t in self.words]
        return sum(known) / math.sqrt(len(known)) if known else 0.0, len(known), len(tokens)

    def row(self, title: str, category: str, brand: str | None, size: str | None, condition: str) -> list[float]:
        key = brand_key(brand)
        level, count, both, both_count = self.brand_features(key, category)
        tokens = title_tokens(title)
        score, known, words = self.title_features(tokens)
        return [CATEGORY_ORDER.index(category), CONDITION_ORDER.index(condition), level, math.log1p(count), both,
                math.log1p(both_count), size_number(size, category), score, known, words,
                self.category_title_score(tokens, category), *self.meaning(tokens)]


def round_price(dollars: float) -> int:
    """A price a person would type, in cents."""
    step = 1 if dollars < 50 else 5 if dollars < 200 else 10 if dollars < 1000 else 50
    return max(1, round(dollars / step) * step) * 100


class PriceModel:
    def __init__(self, folder: Path = MODEL_DIR):
        import lightgbm  # imported here so the rest of the service runs without it
        import numpy

        self.tables = Tables(json.loads((folder / "tables.json").read_text()), numpy.load(folder / "meaning.npy", allow_pickle=False))
        self.report = json.loads((folder / "report.json").read_text())
        self.models = [lightgbm.Booster(model_file=folder / f"{n}.txt") for n in ("low", "middle", "high")]

    def known_brand(self, brand: str | None) -> str:
        """Matches what people type to the data's names, such as "Lululemon" to "lululemon athletica"."""
        key, brands = brand_key(brand), self.tables.brand
        if not key or key in brands:
            return key
        short = key.removeprefix("the ")
        near = [b for b in brands if b == short or b.startswith(f"{short} ") or b == f"the {short}"] if len(short) >= 3 else []
        return max(near, key=lambda b: brands[b][1]) if near else key

    def estimate(self, title: str, category: str, brand: str | None, size: str | None, condition: str) -> dict:
        if category not in CATEGORY_ORDER:
            return {"status": "not_enough_data", "low_cents": None, "middle_cents": None, "high_cents": None, "similar_count": 0,
                    "brand_known": False, "reasons": []}
        key = self.known_brand(brand)
        row = self.tables.row(title, category, key, size, condition)
        low, middle, high = sorted(float(m.predict([row])[0]) for m in self.models)
        shift = self.report["range_shift"]
        low, high = min(low - shift, middle), max(high + shift, middle)
        brand_count = self.tables.brand_category.get(f"{key}|{category}", (0, 0))[1] if key else 0
        return {
            "status": "estimate", "low_cents": round_price(math.exp(low)), "middle_cents": round_price(math.exp(middle)),
            "high_cents": round_price(math.exp(high)),
            "similar_count": brand_count or self.tables.category[category][1],
            "brand_known": brand_count > 0, "reasons": self.reasons(row, title, category, brand, key, condition),
        }

    def reasons(self, row: list[float], title: str, category: str, brand: str | None, key: str, condition: str) -> list[str]:
        effect = dict(zip(FEATURES, self.models[1].predict([row], pred_contrib=True)[0], strict=False))
        found = []
        name = category if category in {"sneakers", "trousers", "jeans", "shorts", "activewear"} else category + ("es" if category == "dress" else "s")
        if key and (pair := self.tables.brand_category.get(f"{key}|{category}")) and abs(pair[0]) >= 0.15:
            found.append((abs(pair[0]), f"{brand.strip()} {name} {'is' if category == 'activewear' else 'are'} usually priced {'higher' if pair[0] > 0 else 'lower'} than other {name}."))
        if abs(effect["condition"]) >= 0.05:
            found.append((abs(effect["condition"]), f"“{condition.replace('_', ' ').capitalize()}” condition {'raises' if effect['condition'] > 0 else 'lowers'} the price."))
        title_effect = sum(v for k, v in effect.items() if k.startswith(("title", "category_title", "meaning")))
        if title_effect >= 0.05:
            # Only single words that clearly add value. A seller can't act on "this word lowers your price".
            skip = set(key.split()) | set(brand_key(brand).split())
            words = [(self.tables.words.get(t, 0), t) for t in title_tokens(title) if " " not in t and t not in skip]
            if words and max(words)[0] >= 0.3:
                found.append((title_effect, f"“{max(words)[1]}” in the title points to a higher price."))
        return [text for _, text in sorted(found, reverse=True)]
