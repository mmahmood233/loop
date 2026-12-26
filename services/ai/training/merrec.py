"""Reads part of the MerRec dataset straight into memory. Nothing from it is written to disk.

MerRec (Mercari, 2023) is CC BY-NC 4.0: non-commercial use only.
"""
from __future__ import annotations

import io
import json
import time
import urllib.error
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

REPO = "mercari-us/merrec"
API = f"https://huggingface.co/api/datasets/{REPO}/tree/main?recursive=true&limit=1000"
FILE = f"https://huggingface.co/datasets/{REPO}/resolve/main/"
COLUMNS = ["event_id", "item_id", "stime", "name", "price", "c0_name", "c1_name", "c2_name", "brand_name",
           "item_condition_name", "size_name"]
# Listings people only looked at are kept 1 in VIEW_SAMPLE, chosen by item, to fit in memory.
STRONG_EVENTS = ["buy_comp"]
VIEW_SAMPLE = 10


class RemoteFile(io.RawIOBase):
    """A read-only file that fetches only the byte ranges it is asked for."""

    def __init__(self, path: str):
        self.path, self.pos, self.fetched = path, 0, 0
        self.url = FILE + path
        with self._open("bytes=0-3") as r:
            self.url = r.geturl()  # reuse the storage address instead of asking the hub every time
            self.size = int(r.headers["Content-Range"].rsplit("/", 1)[1])
            r.read()

    def _open(self, byte_range: str):
        for attempt in range(5):
            try:
                r = urllib.request.urlopen(urllib.request.Request(self.url, headers={"Range": byte_range}), timeout=60)
                if r.status != 206:
                    raise OSError(f"expected a partial reply, got {r.status}")
                return r
            except (urllib.error.URLError, OSError):
                if attempt == 4:
                    raise
                time.sleep(2 ** attempt)

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, whence=0):
        self.pos = offset + (0, self.pos, self.size)[whence]
        return self.pos

    def read(self, n=-1):
        n = self.size - self.pos if n is None or n < 0 else min(n, self.size - self.pos)
        if n <= 0:
            return b""
        for attempt in range(4):
            with self._open(f"bytes={self.pos}-{self.pos + n - 1}") as r:
                data = r.read()
            if len(data) == n:
                break
        else:
            raise OSError(f"short read from {self.path}")
        self.pos += n
        self.fetched += n
        return data


def list_files() -> dict[str, list[str]]:
    months, url = defaultdict(list), API
    while url:
        with urllib.request.urlopen(url, timeout=60) as r:
            for f in json.load(r):
                if f["path"].endswith(".parquet"):
                    months[f["path"].split("/")[0]].append(f["path"])
            link = r.headers.get("Link", "")
            url = link.split("<", 1)[1].split(">", 1)[0] if 'rel="next"' in link else None
    return {m: sorted(p) for m, p in sorted(months.items())}


def read_file(path: str, departments=("Women", "Men")) -> tuple[pa.Table, int, int]:
    remote = RemoteFile(path)
    table = pq.ParquetFile(remote, pre_buffer=False).read(columns=COLUMNS, use_threads=False)
    rows = table.num_rows
    sold = pc.is_in(table["event_id"], pa.array(STRONG_EVENTS))
    ids = table["item_id"]
    sampled = pc.equal(pc.subtract(ids, pc.multiply(pc.divide(ids, VIEW_SAMPLE), VIEW_SAMPLE)), 0)
    keep = pc.and_(pc.is_in(table["c0_name"], pa.array(departments)), pc.or_(sold, sampled))
    table = table.append_column("sold", sold).filter(keep).drop_columns(["event_id"])
    # One row per item and price in this file.
    table = dedupe(table)
    month = pa.array([path.split("/")[0]] * table.num_rows, pa.string())
    return table.append_column("month", month).combine_chunks(), rows, remote.fetched


def dedupe(table: pa.Table) -> pa.Table:
    keys = [c for c in table.column_names if c not in ("stime", "sold")]
    return table.group_by(keys).aggregate([("stime", "min"), ("sold", "max")]).rename_columns([*keys, "stime", "sold"])


def load(per_month: int = 25, workers: int = 8, log=print) -> pa.Table:
    """Evenly spaced files from every month, filtered as they arrive."""
    paths = []
    for files in list_files().values():
        step = len(files) / per_month
        paths += [files[int(i * step)] for i in range(per_month)]
    tables, rows, fetched, start = [], 0, 0, time.time()
    with ThreadPoolExecutor(workers) as pool:
        for i, job in enumerate(as_completed([pool.submit(read_file, p) for p in paths]), 1):
            t, r, b = job.result()
            tables.append(t)
            rows, fetched = rows + r, fetched + b
            if i % 10 == 0 or i == len(paths):
                log(f"{i}/{len(paths)} files, {rows:,} rows read, {fetched / 1e9:.2f} GB, {time.time() - start:.0f}s", flush=True)
    return pa.concat_tables(tables).combine_chunks()
