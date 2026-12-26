"""Trains and tests the feed ranker. Run: python -m training.feed

The question it learns: after a shopper's earlier visits, which of 100 items will they save, offer on or
buy on their next visit? August trains the model, September tunes it, October is only used for the final test.
Reads about 1 GB of MerRec into memory. Nothing from it is written to disk.
"""
from __future__ import annotations

import json
import time
from concurrent.futures import ThreadPoolExecutor

import lightgbm as lgb
import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from app.pricing import MODEL_DIR as PRICE_DIR
from app.pricing import Tables, brand_key
from app.ranking import FEATURES, MAX_HISTORY, MODEL_DIR, Items, describe, features

from .clean import CONDITIONS, category
from .merrec import RemoteFile, list_files

COLUMNS = ["user_id", "stime", "event_id", "item_id", "name", "price", "c0_name", "c1_name", "c2_name", "brand_name",
           "item_condition_name", "size_name"]
FILES = {"20230801": 14, "20230901": 5, "20231001": 10}
STRONG = {"item_like", "item_add_to_cart_tap", "offer_make", "buy_start", "buy_comp"}
VISIT_GAP = np.timedelta64(6, "h")
WINDOW = np.timedelta64(7, "D")
CANDIDATES, POOL = 100, 150_000


def read(path: str) -> tuple[pa.Table, int]:
    remote = RemoteFile(path)
    t = pq.ParquetFile(remote, pre_buffer=False).read(columns=COLUMNS, use_threads=False)
    return t.filter(pc.is_in(t["c0_name"], pa.array(["Women", "Men"]))).drop_columns(["c0_name"]), remote.fetched


def load(files=FILES, workers: int = 6, log=print) -> dict[str, pa.Table]:
    listed, out, fetched = list_files(), {}, 0
    for month, count in files.items():
        paths = [listed[month][int(i * len(listed[month]) / count)] for i in range(count)]
        with ThreadPoolExecutor(workers) as pool:
            parts = list(pool.map(read, paths))
        fetched += sum(b for _, b in parts)
        out[month] = pa.concat_tables([t for t, _ in parts]).combine_chunks()
        log(f"{month}: {out[month].num_rows:,} events, {fetched / 1e9:.2f} GB read so far", flush=True)
    return out


def tidy(t: pa.Table) -> dict:
    """One dictionary of items the app could sell, and the events on them sorted by shopper and time."""
    ids = t["item_id"].to_numpy()
    _, first = np.unique(ids, return_index=True)
    cols = {c: t[c].take(pa.array(first)).to_pylist() for c in ("item_id", "name", "price", "c1_name", "c2_name", "brand_name", "item_condition_name", "size_name")}
    items, position = [], {}
    for i, item in enumerate(cols["item_id"]):
        name, price, condition = cols["name"][i], cols["price"][i], CONDITIONS.get(cols["item_condition_name"][i])
        if not name or condition is None or price is None or not 1 <= price <= 5000:
            continue
        brand = brand_key(cols["brand_name"][i])
        kind = category(cols["c1_name"][i], cols["c2_name"][i], name, brand)
        if kind:
            position[item] = len(items)
            items.append({"id": item, "title": name, "category": kind, "brand": brand, "size": cols["size_name"][i], "condition": condition, "price": float(price)})
    at = np.array([position.get(i, -1) for i in ids.tolist()])
    keep = np.flatnonzero(at >= 0)
    user, when = t["user_id"].to_numpy()[keep], t["stime"].cast(pa.timestamp("s")).to_numpy()[keep]
    strong = pc.is_in(t["event_id"], pa.array(sorted(STRONG))).to_numpy(zero_copy_only=False)[keep]
    order = np.lexsort((when, user))
    return {"items": items, "user": user[order], "when": when[order], "strong": strong[order], "item": at[keep][order]}


def visits(d: dict, seed: int = 7) -> list[tuple]:
    """At most one test question per shopper: (history newest first, saved flags, items they went on to save)."""
    rng, out = np.random.default_rng(seed), []
    edges = np.flatnonzero(np.diff(d["user"])) + 1
    for a, b in zip(np.r_[0, edges], np.r_[edges, len(d["user"])], strict=True):
        when, strong, item = d["when"][a:b], d["strong"][a:b], d["item"][a:b]
        cuts = np.flatnonzero(np.diff(when) >= VISIT_GAP) + 1
        for cut in rng.permutation(cuts):
            seen, saved = {}, {}
            for i in range(cut - 1, -1, -1):
                seen.setdefault(item[i], None)
                saved[item[i]] = saved.get(item[i], False) or bool(strong[i])
            if len(seen) < 3:
                continue
            later = [i for i in range(cut, b - a) if strong[i] and item[i] not in seen and when[i] <= when[cut] + WINDOW]
            wanted = list(dict.fromkeys(item[later].tolist()))[:10]
            if wanted:
                history = list(seen)[:MAX_HISTORY]
                out.append((np.array(history), np.array([saved[i] for i in history]), np.array(wanted), int(d["user"][a])))
                break
    return out


def build(d: dict, questions: list[tuple], tables: Tables, seed: int, same_category: bool = False, popularity: str = "item") -> dict:
    """Mixes each shopper's saved items with random other items, up to 100, and describes them all."""
    rng = np.random.default_rng(seed)
    pool = rng.permutation(len(d["items"]))[:POOL]
    kinds = np.array([i["category"] for i in d["items"]])
    by_kind = {k: pool[kinds[pool] == k] for k in np.unique(kinds)}
    users_per_item = np.bincount(np.unique(np.column_stack([d["item"], d["user"]]), axis=0)[:, 0], minlength=len(d["items"]))
    _, pair = np.unique([f"{i['brand']}|{i['category']}" if i["brand"] else "" for i in d["items"]], return_inverse=True)
    brand_visits = np.bincount(pair, users_per_item)[pair] * np.array([bool(i["brand"]) for i in d["items"]])
    needed = np.unique(np.concatenate([pool] + [np.r_[h, w] for h, _, w, _ in questions]))
    place = np.full(len(d["items"]), -1)
    place[needed] = np.arange(len(needed))
    table: Items = describe([d["items"][i] for i in needed], tables)
    x, y, group, popular, simple = [], [], [], [], []
    for history, saved, wanted, _ in questions:
        source = by_kind[kinds[wanted[0]]] if same_category else pool
        others = rng.choice(source, min(CANDIDATES * 2, len(source)), replace=False)
        others = others[~np.isin(others, np.r_[history, wanted])][:CANDIDATES - len(wanted)]
        shown = rng.permutation(np.r_[wanted, others])
        label = np.isin(shown, wanted)
        h = table.take(place[history])
        f = features(h, saved, table.take(place[shown]))
        x.append(f)
        y.append(label)
        group.append(len(shown))
        # Baselines. Every item is here because at least one person opened it (for saved items, this shopper),
        # so one visitor is taken off all of them. Most second-hand items then tie, and ties go to the
        # brand most people look at in that category.
        names, counts = np.unique(kinds[history], return_counts=True)
        favourite = np.isin(kinds[shown], names[np.argsort(-counts, kind="stable")[:2]])
        popular.append({
            "item": favourite * 1e6 + (users_per_item[shown] - 1) * 10 + brand_visits[shown] / brand_visits.max(),
            "brand": favourite * 1e6 + brand_visits[shown] + rng.random(len(shown)) * 0.5}[popularity])
        simple.append(f[:, FEATURES.index("category_share")] + f[:, FEATURES.index("brand_share")] + rng.random(len(shown)) * 1e-6)
    return {"x": np.concatenate(x), "y": np.concatenate(y).astype(int), "group": np.array(group),
            "popular": np.concatenate(popular), "simple": np.concatenate(simple)}


def ndcg(y: np.ndarray, score: np.ndarray, group: np.ndarray, k: int = 20) -> np.ndarray:
    discount, out, at = 1 / np.log2(np.arange(2, k + 2)), [], 0
    for n in group:
        labels = y[at:at + n][np.argsort(-score[at:at + n], kind="stable")][:k]
        out.append(labels @ discount[:len(labels)] / discount[:min(k, y[at:at + n].sum())].sum())
        at += n
    return np.array(out)


def compare(b: dict, score: np.ndarray, seed: int = 7) -> dict:
    model, popular, simple = (ndcg(b["y"], s, b["group"]) for s in (score, b["popular"], b["simple"]))
    rng = np.random.default_rng(seed)
    picks = rng.integers(0, len(model), (1000, len(model)))

    def gain(base):
        low, high = np.percentile(model[picks].mean(1) / base[picks].mean(1) - 1, [2.5, 97.5]) * 100
        return {"better_by_pct": round(float(model.mean() / base.mean() - 1) * 100, 1), "interval_pct": [round(float(low), 1), round(float(high), 1)]}

    return {"shoppers": len(model), "ndcg20": round(float(model.mean()), 3), "popular_in_favourite_categories": {"ndcg20": round(float(popular.mean()), 3), **gain(popular)},
            "simple_category_and_brand_rule": {"ndcg20": round(float(simple.mean()), 3), **gain(simple)}}


PARAMS = {"objective": "lambdarank", "metric": "ndcg", "eval_at": [20], "learning_rate": 0.05, "num_leaves": 31, "min_data_in_leaf": 100,
          "lambda_l2": 5.0, "feature_fraction": 0.8, "bagging_fraction": 0.8, "bagging_freq": 1, "lambdarank_truncation_level": 30,
          "verbose": -1, "num_threads": 6, "seed": 7}


def price_tables() -> Tables:
    return Tables(json.loads((PRICE_DIR / "tables.json").read_text()), np.load(PRICE_DIR / "meaning.npy", allow_pickle=False))


def prepare(raw: dict[str, pa.Table], log=print) -> dict:
    """Questions per month. Shoppers and items seen in an earlier month are left out of later ones."""
    tables, out, users, items = price_tables(), {}, set(), set()
    for month in sorted(raw):
        d = tidy(raw[month])
        kept = []
        for history, saved, wanted, user in visits(d):
            wanted = np.array([w for w in wanted if d["items"][w]["id"] not in items], int)
            if user not in users and len(wanted):
                kept.append((history, saved, wanted, user))
        users |= set(d["user"].tolist())
        items |= {i["id"] for i in d["items"]}
        out[month] = (d, kept)
        log(f"{month}: {len(d['items']):,} items, {len(kept):,} shoppers with a later visit", flush=True)
    return {"tables": tables, "months": out}


def fit(train: dict, tune: dict, params=PARAMS, rounds: int = 800) -> lgb.Booster:
    a = lgb.Dataset(train["x"], train["y"], group=train["group"], feature_name=FEATURES)
    return lgb.train(params, a, rounds, valid_sets=[lgb.Dataset(tune["x"], tune["y"], group=tune["group"], reference=a)],
                     callbacks=[lgb.early_stopping(40, verbose=False)])


def train_and_test(ready: dict) -> dict:
    (train_d, train_q), (tune_d, tune_q), (test_d, test_q) = (ready["months"][m] for m in FILES)
    train, tune = build(train_d, train_q, ready["tables"], 1), build(tune_d, tune_q, ready["tables"], 2)
    model = fit(train, tune)
    report = {"version": time.strftime("%Y-%m-%d"), "data": "MerRec (Mercari, 2023, CC BY-NC 4.0, non-commercial)", "months": "train Aug, tune Sep, test Oct",
              "train_shoppers": len(train_q), "tune_shoppers": len(tune_q), "rounds": model.best_iteration}
    for name, same in (("all_categories", False), ("same_category_only", True)):
        test = build(test_d, test_q, ready["tables"], 3, same)
        report[name] = compare(test, model.predict(test["x"]))
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    model.save_model(MODEL_DIR / "ranker.txt", num_iteration=model.best_iteration)
    (MODEL_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    return report


def main() -> None:
    print(json.dumps(train_and_test(prepare(load())), indent=2))


if __name__ == "__main__":
    main()
