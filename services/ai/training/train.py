"""Trains and tests the price model. Run: python -m training.train

May to August 2023 trains the model, September tunes it, and October is only used for the final test.
"""
from __future__ import annotations

import json
import time
from collections import Counter

import lightgbm as lgb
import numpy as np
from scipy import sparse
from sklearn.linear_model import Ridge
from sklearn.utils.extmath import randomized_svd

from app.pricing import (
    CATEGORICAL,
    CATEGORY_ORDER,
    CONDITION_ORDER,
    FEATURES,
    MEANING,
    MODEL_DIR,
    Tables,
    size_number,
    title_tokens,
)

QUANTILES = {"low": 0.1, "middle": 0.5, "high": 0.9}
PARAMS = {"learning_rate": 0.1, "num_leaves": 63, "min_data_in_leaf": 80, "feature_fraction": 0.9, "bagging_fraction": 0.8,
          "bagging_freq": 1, "lambda_l2": 5.0, "cat_smooth": 20, "verbose": -1, "num_threads": 6, "seed": 7}
MIN_WORD_COUNT, MAX_WORDS = 20, 20_000
MIN_CATEGORY_WORD_COUNT = 10
BASE = FEATURES.index("category_title_score")  # the columns before the title text models


def codes(values: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    uniq, inv = np.unique(values.astype(str), return_inverse=True)
    return uniq, inv


class Words:
    """Which title words and word pairs appear in each row."""

    def __init__(self, titles, vocab: list[str] | None = None, categories=None, train=None):
        tokens = [title_tokens(t) for t in titles]
        if categories is not None:
            tokens = [row + [f"{c}|{t}" for t in row] for row, c in zip(tokens, categories, strict=True)]
            counts = Counter(t for i in train for t in tokens[i])
            vocab = [t for t, n in counts.items() if n >= MIN_CATEGORY_WORD_COUNT]
        self.total = np.array([len(t) for t in tokens], np.float64)
        if vocab is None:
            counts = Counter(t for row in tokens for t in row)
            vocab = sorted((t for t, n in counts.items() if n >= MIN_WORD_COUNT), key=lambda t: (-counts[t], t))[:MAX_WORDS]
        self.vocab, index = vocab, {t: i for i, t in enumerate(vocab)}
        rows, cols = [], []
        for i, row in enumerate(tokens):
            for t in row:
                if (j := index.get(t)) is not None:
                    rows.append(i)
                    cols.append(j)
        self.matrix = sparse.csr_matrix((np.ones(len(rows)), (rows, cols)), shape=(len(tokens), len(vocab)))
        self.known = np.asarray(self.matrix.sum(1)).ravel()
        self.scaled = sparse.diags(1 / np.sqrt(np.maximum(self.known, 1))) @ self.matrix


class Encoder:
    """Learns average prices per category, brand and title word from the given rows only."""

    def fit(self, d: dict, words: Words, y: np.ndarray, w: np.ndarray, rows: np.ndarray) -> Encoder:
        y, w = y[rows], w[rows]
        cat, brand = d["category"][rows].astype(str), d["brand"][rows].astype(str)
        self.mean = float(np.average(y, weights=w))
        cu, ci = codes(cat)
        level = np.bincount(ci, w * y) / np.bincount(ci, w)
        self.category = {c: (float(v), int(k)) for c, v, k in zip(cu, level, np.bincount(ci), strict=True)}
        r = y - level[ci]
        bu, bi = codes(brand)
        n = np.bincount(bi)
        bw = np.bincount(bi, w)
        effect = np.bincount(bi, w * r) / (bw + 20 * w.mean())
        self.brand = {b: (float(e), int(k)) for b, e, k in zip(bu, effect, n, strict=True) if b and k >= 3}
        pu, pi = codes(np.char.add(np.char.add(brand, "|"), cat))
        pn, pw = np.bincount(pi), np.bincount(pi, w)
        prior = np.array([self.brand.get(p.split("|")[0], (0.0, 0))[0] for p in pu])
        both = (np.bincount(pi, w * r) + 10 * w.mean() * prior) / (pw + 10 * w.mean())
        self.brand_category = {p: (float(e), int(k)) for p, e, k in zip(pu, both, pn, strict=True) if k >= 3 and not p.startswith("|")}
        left = r - np.array([self.brand_category.get(p, self.brand.get(p.split("|")[0], (0.0, 0)))[0] for p in pu])[pi]
        _, ki = codes(d["condition"][rows])
        left = left - (np.bincount(ki, w * left) / np.bincount(ki, w))[ki]
        self.weights = Ridge(alpha=20 * w.mean(), fit_intercept=False, solver="sparse_cg", tol=1e-3).fit(words.scaled[rows], left, sample_weight=w).coef_
        self.vocab = words.vocab
        return self

    def matrix(self, d: dict, words: Words, rows: np.ndarray) -> np.ndarray:
        cat, brand = d["category"][rows], d["brand"][rows]
        t = Tables(self.data())
        cache = {k: t.brand_features(*k) for k in set(zip(brand, cat, strict=True))}
        b = np.array([cache[k] for k in zip(brand, cat, strict=True)])
        return np.column_stack([
            [CATEGORY_ORDER.index(c) for c in cat], [CONDITION_ORDER.index(c) for c in d["condition"][rows]],
            b[:, 0], np.log1p(b[:, 1]), b[:, 2], np.log1p(b[:, 3]),
            [size_number(s, c) for s, c in zip(d["size"][rows], cat, strict=True)],
            words.scaled[rows] @ self.weights, words.known[rows], words.total[rows]])

    def data(self) -> dict:
        return {"mean": self.mean, "category": self.category, "brand": self.brand, "brand_category": self.brand_category,
                "words": dict(zip(self.vocab, map(float, self.weights), strict=True))}


def out_of_fold(d, words, y, w, rows, folds=5) -> np.ndarray:
    """Each training row is described by averages that don't include its own price."""
    part = np.random.default_rng(7).integers(0, folds, len(rows))
    x = np.empty((len(rows), BASE))
    for f in range(folds):
        x[part == f] = Encoder().fit(d, words, y, w, rows[part != f]).matrix(d, words, rows[part == f])
    return x


class TitleText:
    """Category-specific words, and a compact description of each title. Learned from the training rows only."""

    def __init__(self, d, words: Words, y, w, rows, x, folds=5):
        self.pairs = Words(d["title"], categories=d["category"], train=rows)
        left = y[rows] - x[:, FEATURES.index("brand_category_level")]
        m = self.pairs.scaled[rows]
        part = np.random.default_rng(7).integers(0, folds, len(rows))
        self.train_score = np.empty(len(rows))
        for f in range(folds):
            self.train_score[part == f] = self._ridge(m[part != f], left[part != f], w[rows][part != f]).predict(m[part == f])
        self.model = self._ridge(m, left, w[rows])
        self.words = words
        _, _, v = randomized_svd(words.scaled[rows], n_components=MEANING, n_iter=3, random_state=7)
        self.vectors = v.T.astype(np.float16)

    @staticmethod
    def _ridge(x, y, w):
        return Ridge(alpha=8, solver="sparse_cg", tol=1e-3).fit(x, y, sample_weight=w)

    def columns(self, rows, score=None) -> np.ndarray:
        score = self.model.predict(self.pairs.scaled[rows]) if score is None else score
        return np.column_stack([score, self.words.scaled[rows] @ self.vectors.astype(np.float64)])

    def data(self) -> dict:
        return {"category_base": float(self.model.intercept_), "category_words": dict(zip(self.pairs.vocab, map(float, self.model.coef_), strict=True))}


def fit_models(x, y, w, xv, yv, rounds=900) -> dict[str, lgb.Booster]:
    models = {}
    for name, q in QUANTILES.items():
        train = lgb.Dataset(x, y, weight=w, feature_name=FEATURES, categorical_feature=CATEGORICAL)
        models[name] = lgb.train({**PARAMS, "objective": "quantile", "alpha": q}, train, rounds,
                                 valid_sets=[lgb.Dataset(xv, yv, reference=train)], callbacks=[lgb.early_stopping(30, verbose=False)])
    return models


def predict(models, x) -> np.ndarray:
    return np.sort(np.column_stack([models[n].predict(x) for n in QUANTILES]), axis=1)


def baseline(d, train, test) -> np.ndarray:
    """Median price for the same brand, category and condition, falling back to broader groups."""
    keys = [("brand", "category", "condition"), ("brand", "category"), ("category", "condition"), ("category",)]
    out = np.full(len(test), np.nan)
    for key in keys:
        groups: dict = {}
        for k, p in zip(zip(*(d[c][train] for c in key), strict=True), d["price"][train].astype(float), strict=True):
            groups.setdefault(k, []).append(p)
        medians = {k: float(np.median(v)) for k, v in groups.items() if len(v) >= 5}
        found = np.array([medians.get(k, np.nan) if (key[0] != "brand" or k[0]) else np.nan
                          for k in zip(*(d[c][test] for c in key), strict=True)], float)
        out = np.where(np.isnan(out), found, out)
    return out


def score(price, middle, low=None, high=None) -> dict:
    error = np.abs(middle - price) / price
    out = {"items": len(price), "median_error_pct": round(float(np.median(error)) * 100, 1)}
    if low is not None:
        out |= {"inside_range_pct": round(float(np.mean((price >= low) & (price <= high))) * 100, 1),
                "typical_high_over_low": round(float(np.median(high / low)), 2)}
    return out


def split(d) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    m = d["month"].astype(str)
    return np.flatnonzero(m <= "20230831"), np.flatnonzero(m == "20230901"), np.flatnonzero(m == "20231001")


def save(encoder: Encoder, text: TitleText, models, shift, report: dict) -> None:
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    data = encoder.data() | text.data()

    def short(v):
        return round(v, 6) if isinstance(v, float) else [round(v[0], 6), v[1]]

    tables = {"mean": short(data["mean"]), "category_base": short(data["category_base"]), **{k: {a: short(b) for a, b in data[k].items()} for k in ("category", "brand", "brand_category", "words", "category_words")}}
    (MODEL_DIR / "tables.json").write_text(json.dumps(tables, separators=(",", ":")))
    np.save(MODEL_DIR / "meaning.npy", text.vectors)
    for name, model in models.items():
        model.save_model(MODEL_DIR / f"{name}.txt", num_iteration=model.best_iteration)
    (MODEL_DIR / "report.json").write_text(json.dumps({"version": time.strftime("%Y-%m-%d"), "range_shift": shift, **report}, indent=2) + "\n")


def evaluate(d, rows, middle, low, high, base) -> dict:
    """Scores on items the model has never seen. Sold items are the main test."""
    price, sold = d["price"][rows].astype(float), d["sold"][rows].astype(bool)
    shoes, branded = d["category"][rows] == "sneakers", d["brand"][rows] != ""
    groups = {"sold": sold, "sold_clothes": sold & ~shoes, "sold_sneakers": sold & shoes, "sold_with_brand": sold & branded,
              "sold_without_brand": sold & ~branded, "all_listings": np.ones(len(rows), bool), "listed_sneakers": shoes}
    out = {}
    for name, g in groups.items():
        model, simple = score(price[g], middle[g], low[g], high[g]), score(price[g], base[g])
        out[name] = model | {"baseline_error_pct": simple["median_error_pct"],
                             "lower_error_than_baseline_pct": round((1 - model["median_error_pct"] / simple["median_error_pct"]) * 100, 1)}
    return out


def range_shift(y, low, high, target=0.8) -> float:
    """How much to widen (or narrow) the range so it holds the target share of September sales."""
    miss = np.maximum(low - y, y - high)
    return float(np.quantile(miss, min(1.0, target * (1 + 1 / len(y)))))


def train(d: dict, sold_weight: float = 5.0, log=print) -> dict:
    fit, tune, test = split(d)
    y, sold = np.log(d["price"].astype(float)), d["sold"].astype(bool)
    w = np.where(sold, sold_weight, 1.0)
    vocab = Words(d["title"][fit]).vocab
    words = Words(d["title"], vocab)
    log("title words ready", flush=True)
    x = out_of_fold(d, words, y, w, fit)
    encoder = Encoder().fit(d, words, y, w, fit)
    tune_sold = tune[sold[tune]]
    text = TitleText(d, words, y, w, fit, x)
    x = np.column_stack([x, text.columns(fit, text.train_score)])
    xt, xs = (np.column_stack([encoder.matrix(d, words, r), text.columns(r)]) for r in (tune, test))
    log("features ready", flush=True)
    # Stopping is judged on every September item, which is steadier than the few that sold.
    models = fit_models(x, y[fit], w[fit], xt, y[tune])
    log({n: m.best_iteration for n, m in models.items()}, flush=True)
    p = predict(models, xt[sold[tune]])
    shift = range_shift(y[tune_sold], p[:, 0], p[:, 2])
    p = predict(models, xs)
    low, middle, high = np.minimum(p[:, 0] - shift, p[:, 1]), p[:, 1], np.maximum(p[:, 2] + shift, p[:, 1])
    results = evaluate(d, test, np.exp(middle), np.exp(low), np.exp(high), baseline(d, fit, test))
    counts = {"train_items": len(fit), "train_sold": int(sold[fit].sum()), "tune_items": len(tune), "test_items": len(test),
              "train_sneakers": int((d["category"][fit] == "sneakers").sum())}
    return {"encoder": encoder, "models": models, "shift": shift, "text": text, "test_rows": test, "test_features": xs,
            "report": {"data": "MerRec (Mercari, 2023, CC BY-NC 4.0, non-commercial)", "months": "train May-Aug, tune Sep, test Oct",
                       **counts, "sold_weight": sold_weight, "test": results}}


def main() -> None:
    from .clean import clean
    from .merrec import load

    data, dropped = clean(load())
    print(dict(dropped))
    run = train(data)
    save(run["encoder"], run["text"], run["models"], run["shift"], run["report"])
    print(json.dumps(run["report"], indent=2))


if __name__ == "__main__":
    main()
