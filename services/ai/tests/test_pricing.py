import math

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.pricing import MODEL_DIR, PriceModel, Tables, brand_key, round_price, size_number, title_tokens

NIKE = {"title": "Nike Air Force 1 white", "category": "sneakers", "brand": "Nike", "size": "9", "condition": "good"}


@pytest.fixture(scope="module")
def model():
    pytest.importorskip("lightgbm", exc_type=OSError)
    if not (MODEL_DIR / "tables.json").exists():
        pytest.skip("price model not trained")
    return PriceModel()


def client(price_model=None):
    auth = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"id": "u1"})))
    app = create_app(Settings(supabase_url="https://auth.test", supabase_anon_key="anon"), None, auth, price_model)
    app.state.price_model = price_model
    return TestClient(app)


def test_text_is_normalised():
    assert brand_key("Levi's®") == brand_key("levis") == "levis"
    assert brand_key("No brand") == brand_key(None) == ""
    assert title_tokens("Nike Air a 1") == ["nike", "air", "1", "nike air", "air 1"]


def test_sizes():
    assert size_number("M (8-10)", "dress") == 0 and size_number("2XL", "hoodie") == 3
    assert size_number("US 9.5", "sneakers") == 9.5 and size_number("9.5 (42.5)", "sneakers") == 9.5
    assert math.isnan(size_number("EU 42", "sneakers")) and math.isnan(size_number("UK 8", "sneakers"))
    assert math.isnan(size_number(None, "dress")) and math.isnan(size_number("28 in.", "jeans"))


def test_round_price():
    assert [round_price(p) for p in (0.2, 17.6, 63, 214, 1240)] == [100, 1800, 6500, 21000, 125000]


def test_unknown_brand_falls_back_to_category():
    t = Tables({"mean": 3.0, "category": {"dress": [3.2, 10]}, "brand": {"zara": [0.1, 9]}, "brand_category": {}, "words": {"silk": 0.4}})
    assert t.brand_features("nobody", "dress") == (0.0, 0, 3.2, 0)
    assert t.brand_features("zara", "dress") == (0.1, 9, 3.2 + 0.1, 0)
    assert t.title_features(["silk", "slip"]) == (0.4, 1, 2)


def test_estimate_is_ordered_and_sensible(model):
    new = model.estimate(**{**NIKE, "condition": "new"})
    worn = model.estimate(**{**NIKE, "condition": "poor"})
    for e in (new, worn):
        assert e["status"] == "estimate" and 100 <= e["low_cents"] <= e["middle_cents"] <= e["high_cents"]
    assert new["middle_cents"] > worn["middle_cents"]
    assert new["brand_known"] and new["similar_count"] > 100


def test_short_brand_names_are_matched(model):
    assert model.known_brand("Lululemon") == "lululemon athletica"
    assert model.known_brand("North Face") == model.known_brand("The North Face")
    assert model.known_brand("Nobrandxyz") == "nobrandxyz" and model.known_brand(None) == ""


def test_other_items_get_no_price(model):
    e = model.estimate("Leather belt", "other", None, None, "good")
    assert e["status"] == "not_enough_data" and e["middle_cents"] is None


def test_endpoint(model):
    c, h = client(model), {"Authorization": "Bearer ok"}
    assert c.post("/v1/price-estimate", json=NIKE).status_code == 401
    assert c.post("/v1/price-estimate", headers=h, json=NIKE).json()["status"] == "estimate"
    assert c.post("/v1/price-estimate", headers=h, json={**NIKE, "category": "car"}).status_code == 422
    assert client(None).post("/v1/price-estimate", headers=h, json=NIKE).json()["error"]["code"] == "provider_unavailable"
