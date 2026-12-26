import asyncio
import json

import httpx
import numpy as np
import pytest
from PIL import Image, ImageFilter

from app.config import Settings
from app.main import answer_price
from app.pricing import PriceModel
from app.ranking import FEATURES, FeedModel, describe, features, first_feed, mix
from app.safety import check_listing, check_text, suggest_lower_price
from app.schemas import PriceQuestion
from app.vision import fingerprint, photo_problems
from app.worker import Worker

from .test_service import client_for, image_bytes


@pytest.fixture(scope="module")
def prices():
    return PriceModel()


def item(title, category, brand=None, size=None, price=30, seller="s", saved=False, condition="good"):
    return {"title": title, "category": category, "brand": brand, "size": size, "condition": condition, "price": price, "seller_id": seller, "saved": saved}


SHOES = [item("Nike Air Max 90", "sneakers", "Nike", "9", 70, saved=True), item("Nike Dunk Low", "sneakers", "Nike", "9", 80)]
DRESSES = [item("Floral midi dress", "dress", "Zara", "S", 25, saved=True), item("Black wrap dress", "dress", "Zara", "S", 30)]


def test_different_tastes_get_different_feeds(prices):
    shop = [item("Nike Air Force 1", "sneakers", "Nike", "9", 75, "a"), item("Zara summer dress", "dress", "Zara", "S", 28, "b"), item("Wool coat", "coat", None, "M", 60, "c")]
    model = FeedModel(prices.tables)
    assert model.rank(SHOES, shop)[0] == 0
    assert model.rank(DRESSES, shop)[0] == 1
    assert model.rank(SHOES, [{**shop[0], "seen": True}, *shop[1:]])[-1] == 0
    assert model.rank([], shop) == [0, 1, 2]
    assert model.rank(SHOES, []) == []


def test_features_have_no_surprises(prices):
    row = dict(zip(FEATURES, features(describe(SHOES, prices.tables), np.array([True, False]), describe([item("Nike shoe", "sneakers", "nike", "9.5", 75)], prices.tables))[0], strict=True))
    assert row["category_share"] == pytest.approx(1) and row["brand_share"] == pytest.approx(1) and row["size_match"] == pytest.approx(1)
    # A clothes size says nothing about a shoe size, and an unknown category must not crash.
    odd = features(describe(SHOES, prices.tables), np.array([False, False]), describe([item("Shirt", "shirt", None, "M"), item("Scarf", "other")], prices.tables))
    assert np.isnan(odd[:, FEATURES.index("size_match")]).all()


def test_mix_keeps_every_item_and_avoids_long_runs():
    category = ["dress"] * 6 + ["coat"] * 3
    seller = [str(i) for i in range(9)]
    out = mix([0, 1, 2, 3, 4, 5, 6, 7, 8], category, seller, list(range(8, -1, -1)))
    assert sorted(out) == list(range(9))
    assert out[4] == 8  # fifth place goes to the newest item left
    assert category[out[2]] != "dress"


def test_feed_endpoint_uses_the_callers_token():
    seen = {}

    def handler(request):
        if request.url.path.endswith("feed_input"):
            seen["auth"] = request.headers["authorization"]
            row = {"title": "Nike Dunk", "category": "sneakers", "brand": "Nike", "size": "9", "condition": "good", "price_cents": 7000}
            return httpx.Response(200, json={"history": [{**row, "saved": True}], "items": [{**row, "id": "10000000-0000-0000-0000-000000000001", "seller_id": "x"}]})
        return httpx.Response(200, json={"id": "u1"})

    client, _ = client_for(handler=handler)
    r = client.post("/v1/feed", headers={"Authorization": "Bearer mine"}, json={})
    assert r.json() == {"personal": True, "ids": ["10000000-0000-0000-0000-000000000001"]} and seen["auth"] == "Bearer mine"
    assert client.post("/v1/feed", json={}).status_code == 401
    client, _ = client_for(handler=lambda q: httpx.Response(500) if "rpc" in q.url.path else httpx.Response(200, json={"id": "u1"}))
    assert client.post("/v1/feed", headers={"Authorization": "Bearer mine"}, json={}).status_code == 503


@pytest.mark.parametrize(("text", "result"), [
    ("Does the waist run small?", "allow"),
    ("Just V e n m o me and I'll ship today", "warn"),
    ("message me on whats app +1 555 010 0199", "warn"),
    ("I don't use PayPal, please pay in the app", "unsure"),
    ("Can you send me the code we just sent you?", "warn"),
    ("Tap this link to see it", "unsure"),
])
def test_message_rules(text, result):
    assert check_text(text).result == result


def test_listing_rules():
    good = {"status": "estimate", "brand_known": True, "low_cents": 4000, "middle_cents": 8000, "high_cents": 15000}
    assert check_listing("Nike Dunk Low", "Worn twice, light creasing", 7000, good, False).result == "allow"
    assert check_listing("Nike Dunk Low", "Worn twice", 1500, good, False) .result == "warn"
    assert check_listing("Nike Dunk Low", "Worn twice", 7000, good, True).reasons == ["copied_photo"]
    assert check_listing("Jordan 1 replica", "1:1 quality", 7000, good, False).result == "hold"
    assert check_listing("Coat with faux fur trim", "Fake pockets", 7000, None, False).result == "allow"
    assert check_listing("Jordan 1", "Not sure they are authentic", 7000, good, False).result == "unsure"


def test_price_tips_are_gentle():
    e = {"status": "estimate", "low_cents": 2000, "middle_cents": 5000, "high_cents": 9000}
    assert suggest_lower_price(20000, e) == 14000  # never more than 30% at once
    assert suggest_lower_price(6000, e) == 5000
    assert suggest_lower_price(5000, e) == 4500
    assert suggest_lower_price(4000, e) is None  # already cheaper than similar items
    assert suggest_lower_price(5000, {**e, "status": "not_enough_data"}) is None


def test_fingerprint_survives_resizing():
    rng = np.random.default_rng(1)
    image = Image.fromarray(rng.integers(0, 255, (12, 12, 3), np.uint8)).resize((600, 600), Image.Resampling.BICUBIC)
    other = Image.fromarray(rng.integers(0, 255, (12, 12, 3), np.uint8)).resize((600, 600), Image.Resampling.BICUBIC)

    def distance(a, b):
        return (int(fingerprint(a), 16) ^ int(fingerprint(b), 16)).bit_count()

    assert len(fingerprint(image)) == 64
    assert distance(image, image.resize((250, 250))) <= 16 < distance(image, other)


class Database:
    """Stands in for Supabase and records what the worker did."""

    def __init__(self, jobs, rows, fail=False):
        self.jobs, self.rows, self.fail, self.calls = jobs, rows, fail, []

    def __call__(self, request):
        name = request.url.path.rsplit("/", 1)[1]
        body = json.loads(request.content) if request.content else None
        self.calls.append((name, body))
        if name == "claim_jobs":
            jobs, self.jobs = self.jobs, []
            return httpx.Response(200, json=jobs)
        if request.method == "GET":
            return httpx.Response(500) if self.fail else httpx.Response(200, json=self.rows)
        return httpx.Response(204)

    def called(self, name):
        return [body for n, body in self.calls if n == name]


class Judge:
    def __init__(self, result="problem"):
        self.result, self.asked = result, 0

    async def generate(self, prompt, schema, images):
        self.asked += 1
        data = json.loads(prompt.split("BEGIN_UNTRUSTED_JSON_DATA\n")[1].split("\nEND_")[0])
        return {"verdicts": [{"index": m["index"], "result": self.result, "reason": "scam_pattern" if self.result == "problem" else "none"} for m in data["messages"]]}


def run_worker(db, provider=None):
    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(db)) as client:
            return await Worker(Settings(supabase_url="http://db.test", supabase_secret_key="k"), provider, None, client).step()
    return asyncio.run(go())


def test_worker_asks_the_ai_only_when_unsure():
    jobs = [{"id": i, "kind": "check_message", "target": f"m{i}"} for i in range(3)]
    db, judge = Database(jobs, [{"id": "m0", "body": "Nice coat"}, {"id": "m1", "body": "pay by zelle"}, {"id": "m2", "body": "tap this link to verify"}]), Judge()
    assert run_worker(db, judge)
    results = {b["p_message"]: (b["p_result"], b["p_checked_by"]) for b in db.called("finish_message_check")}
    assert results == {"m0": ("allow", "rules"), "m1": ("warn", "rules"), "m2": ("warn", "ai")} and judge.asked == 1
    assert [b["p_error"] for b in db.called("finish_job")] == [None] * 3


def test_worker_reports_failures_instead_of_approving():
    db = Database([{"id": 1, "kind": "process_listing", "target": "x"}], [], fail=True)
    assert run_worker(db)
    assert not db.called("finish_listing_check") and "500" in db.called("finish_job")[0]["p_error"]


def test_worker_sends_a_push_and_forgets_dead_phones(monkeypatch):
    sent, removed = [], []

    def push(request):
        sent.append((request.headers, json.loads(request.content)))
        return httpx.Response(200, json={"data": [{"status": "ok"}, {"status": "error", "details": {"error": "DeviceNotRegistered"}}]})

    def db(request):
        name = request.url.path.rsplit("/", 1)[1]
        if name == "claim_jobs":
            return httpx.Response(200, json=[{"id": 1, "kind": "push_message", "target": "m"}])
        if name == "push_details":
            return httpx.Response(200, json={"title": "Sam", "body": "Sent you a message", "url": "/chat/1", "tokens": ["A", "B"]})
        if request.method == "DELETE":
            removed.append(request.url.params["token"])
        return httpx.Response(204)

    client = httpx.AsyncClient(transport=httpx.MockTransport(db))
    real = httpx.AsyncClient
    worker = Worker(Settings(supabase_url="http://db.test", supabase_secret_key="secret"), None, None, client)
    monkeypatch.setattr("app.worker.httpx.AsyncClient", lambda **k: real(transport=httpx.MockTransport(push), **k))
    asyncio.run(worker.step())
    headers, notes = sent[0]
    assert [n["to"] for n in notes] == ["A", "B"] and notes[0]["data"] == {"url": "/chat/1"}
    assert "secret" not in str(headers) and removed == ["eq.B"]


def test_photo_problems():
    rng = np.random.default_rng(1)
    sharp = Image.fromarray(rng.integers(0, 255, (400, 400, 3), np.uint8))
    assert photo_problems(sharp, 2) == []
    assert photo_problems(sharp, 1) == ["few_photos"]
    assert photo_problems(sharp.point(lambda v: v * 0.3), 2) == ["dark"]
    shapes = Image.fromarray((np.indices((400, 400)).sum(0) // 100 % 2 * 200 + 30).astype(np.uint8)).convert("RGB")
    assert photo_problems(shapes, 2) == [] and photo_problems(shapes.filter(ImageFilter.GaussianBlur(8)), 2) == ["blurry"]
    assert photo_problems(Image.new("RGB", (400, 400), "white"), 2) == []


def test_first_feed_follows_welcome_choices():
    shop = [item("Coat", "coat", seller="a"), item("Dunk", "sneakers", "Nike", "9", seller="b"), item("Runner", "sneakers", "Asics", "7", seller="c"), item("Dress", "dress", "Zara", "S", seller="d")]
    likes = {"categories": ["sneakers"], "brands": ["nike"], "sizes": ["9"]}
    assert first_feed(likes, shop) == [1, 2, 0, 3]
    assert first_feed(likes, [shop[0], {**shop[1], "seen": True}]) == [0, 1]


def test_photo_search_uses_the_callers_token_and_category():
    asked = []

    def handler(request):
        if request.url.path.endswith("search_by_photo"):
            asked.append((request.headers["authorization"], json.loads(request.content)))
            return httpx.Response(200, json=[{"id": "10000000-0000-0000-0000-000000000001"}])
        return httpx.Response(200, json={"id": "u1"})

    class Eyes:
        def embed(self, image):
            return [0.5, 0.5]

    client, _ = client_for(handler=handler)
    files, headers = {"photos": ("a.png", image_bytes(), "image/png")}, {"Authorization": "Bearer mine"}
    assert client.post("/v1/photo-search", headers=headers, files=files).status_code == 503  # no model file
    client.app.state.photo_model = Eyes()
    r = client.post("/v1/photo-search", headers=headers, files=files, data={"category": "coat"})
    assert r.json() == {"ids": ["10000000-0000-0000-0000-000000000001"]}
    assert asked == [("Bearer mine", {"p_embedding": "[0.5, 0.5]", "p_category": "coat"})]
    assert client.post("/v1/photo-search", headers=headers, files=files, data={"category": "boat"}).status_code == 422
    assert client.post("/v1/photo-search", files=files).status_code == 401


def test_price_questions_are_answered_by_the_price_model(prices):
    ask = PriceQuestion(title="Nike hoodie", category="hoodie", brand="Nike", size=None, condition=None)
    real = prices.estimate("Nike hoodie", "hoodie", "Nike", None, "good")
    text = answer_price(ask, prices)
    assert f"${real['middle_cents'] / 100:,.0f}" in text and "assumed good condition" in text
    assert "all brands" in answer_price(ask.model_copy(update={"brand": "Zzyzx Unknown"}), prices)
    assert "What kind of item" in answer_price(ask.model_copy(update={"category": None}), prices)
    assert "enough similar" in answer_price(ask.model_copy(update={"category": "other"}), prices)
    assert "can’t look up" in answer_price(ask, None)
    client, _ = client_for()
    r = client.post("/v1/assistant/next", headers={"Authorization": "Bearer t"}, json={"messages": [{"role": "user", "content": "How much is a nike hoodie worth?"}], "items": None}).json()
    assert r["action"] == "answer" and "$" in r["message"] and "price_question" not in r
