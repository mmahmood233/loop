from __future__ import annotations

import asyncio
import logging
import re
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import Depends, FastAPI, File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ValidationError

from .auth import authenticate
from .config import Settings
from .errors import ServiceError, service_error_handler, unexpected_error_handler, validation_error_handler
from .images import process_uploads
from .limits import DailyLimits
from .pricing import PriceModel
from .prompts import ANSWER_TASK, LISTING_TASK, REPLY_TASK, SEARCH_TASK, structured_prompt
from .providers.codex import CodexProvider
from .providers.fake import FakeProvider
from .providers.openai import OpenAIProvider, strict_schema
from .ranking import FeedModel, first_feed
from .schemas import (
    AssistantRequest,
    AssistantResponse,
    Category,
    FeedResponse,
    Filters,
    ListingDraft,
    PhotoSearchResponse,
    PriceQuestion,
    PriceRequest,
    PriceResponse,
    ReplyRequest,
    ReplyResponse,
)
from .vision import PhotoModel, open_photo
from .worker import Worker

log = logging.getLogger("uvicorn.error")


def provider_schema(model: type[BaseModel]) -> dict:
    return strict_schema(model.model_json_schema())


async def generate_valid(provider, prompt: str, model: type[BaseModel], images: list[Path] | None = None):
    last_error = None
    for _ in range(2):
        try:
            raw = await provider.generate(prompt, provider_schema(model), images or [])
            return model.model_validate(raw)
        except ValidationError as exc:
            last_error = exc
        except ServiceError as exc:
            if exc.code == "bad_provider_output":
                last_error = exc
                continue
            raise
        except Exception:  # noqa: BLE001 - provider boundary must hide provider details
            raise ServiceError("provider_unavailable", 503, "AI provider is unavailable.") from None
    raise ServiceError("bad_provider_output", 502, "AI provider returned an invalid response.") from last_error


def load_price_model() -> PriceModel | None:
    try:
        return PriceModel()
    except (ImportError, OSError, ValueError, KeyError) as exc:
        log.warning("Price model not loaded, so price ranges are off: %s", str(exc)[:200])
        return None


def load_feed_model(prices: PriceModel | None) -> FeedModel | None:
    try:
        return FeedModel(prices.tables) if prices else None
    except (ImportError, OSError, ValueError) as exc:
        log.warning("Feed model not loaded, so the feed shows newest items first: %s", str(exc)[:200])
        return None


def load_photo_model() -> PhotoModel | None:
    try:
        return PhotoModel()
    except Exception as exc:  # noqa: BLE001 - the model file is optional
        log.warning("Photo model not loaded, so similar items and photo search are off: %s", str(exc)[:200])
        return None


def answer_price(question: PriceQuestion | None, prices: PriceModel | None) -> str:
    """The price model writes the numbers here, so the AI can't invent one."""
    if prices is None:
        return "I can’t look up prices right now. Please try again later."
    if question is None or question.category is None:
        return "What kind of item is it? Tell me the type, brand and condition, and I’ll look up what similar ones are listed for."
    condition = question.condition or "good"
    found = prices.estimate(question.title[:80], question.category, question.brand, question.size, condition)
    if found["status"] != "estimate":
        return "I don’t have enough similar items to give you a fair price for that."
    low, middle, high = (f"${found[k] / 100:,.0f}" for k in ("low_cents", "middle_cents", "high_cents"))
    name = f"{question.brand} {question.category}" if question.brand and found["brand_known"] else question.category
    extra = "" if question.condition else " I assumed good condition, so tell me if it’s better or worse."
    unknown = f" I don’t know {question.brand} well enough, so this covers all brands." if question.brand and not found["brand_known"] else ""
    return f"{name[0].upper()}{name[1:]}, {condition.replace('_', ' ')} condition: sellers usually ask {low} to {high}, with {middle} in the middle.{unknown}{extra}"


def create_app(settings: Settings | None = None, provider=None, auth_client: httpx.AsyncClient | None = None, price_model: PriceModel | None = None, photo_model=None) -> FastAPI:
    settings = settings or Settings.from_env()
    settings.validate()
    if provider is None:
        provider = {"fake": FakeProvider, "codex": lambda: CodexProvider(settings.model, settings.codex_timeout, settings.codex_concurrency), "openai": lambda: OpenAIProvider(settings.openai_api_key or "", settings.model)}[settings.provider]()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if auth_client is None:
            app.state.auth_client = httpx.AsyncClient(transport=httpx.AsyncHTTPTransport(retries=1))  # Retries only failed connections.
        else:
            app.state.auth_client = auth_client
        if app.state.photo_model is None:
            app.state.photo_model = await asyncio.to_thread(load_photo_model)
        worker = asyncio.create_task(Worker(settings, provider, app.state.price_model, photo_model=app.state.photo_model).run()) if settings.supabase_secret_key else None
        yield
        if worker:
            worker.cancel()
            await asyncio.gather(worker, return_exceptions=True)
        if auth_client is None:
            await app.state.auth_client.aclose()

    app = FastAPI(lifespan=lifespan)
    app.state.settings, app.state.provider = settings, provider
    app.state.price_model = price_model or load_price_model()
    app.state.feed_model = load_feed_model(app.state.price_model)
    app.state.photo_model = photo_model
    if settings.app_env == "development":
        # Phones don't need this. It lets the browser preview on this computer call the service.
        app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:8081"], allow_methods=["POST"], allow_headers=["authorization", "content-type"])
    if auth_client is not None:
        app.state.auth_client = auth_client
    app.state.limits = DailyLimits({"listing": settings.listing_limit, "assistant": settings.assistant_limit, "reply": settings.reply_limit, "price": settings.price_limit, "feed": settings.feed_limit, "photo_search": settings.photo_search_limit})
    app.add_exception_handler(ServiceError, service_error_handler)
    app.add_exception_handler(ValidationError, validation_error_handler)
    app.add_exception_handler(RequestValidationError, validation_error_handler)
    app.add_exception_handler(Exception, unexpected_error_handler)

    @app.get("/health")
    async def health():
        return {"status": "ok", "provider": settings.provider}

    @app.post("/v1/listing-draft")
    async def listing_draft(request: Request, photos: list[UploadFile] = File(...), user_id: str = Depends(authenticate)):  # noqa: B008
        app.state.limits.take(user_id, "listing")
        paths = await process_uploads(photos, settings.max_images, settings.max_image_bytes)
        try:
            result = await generate_valid(provider, structured_prompt(LISTING_TASK, {"task": "listing_draft"}), ListingDraft, paths)
            return result.model_dump(mode="json")
        finally:
            for path in paths:
                path.unlink(missing_ok=True)

    @app.post("/v1/assistant/next")
    async def assistant_next(body: AssistantRequest, user_id: str = Depends(authenticate)):
        app.state.limits.take(user_id, "assistant")
        result = await generate_valid(provider, structured_prompt(ANSWER_TASK if body.items is not None else SEARCH_TASK, body.model_dump(mode="json")), AssistantResponse)
        supplied = body.items is not None
        if result.action == "price" and not supplied:
            result.action, result.filters, result.item_ids = "answer", None, []
            result.message = await asyncio.to_thread(answer_price, result.price_question, app.state.price_model)
        if supplied:
            result.action = "answer"
            result.filters = None
            allowed = {item.id for item in body.items or []}
            result.item_ids = [item_id for item_id in result.item_ids if item_id in allowed]
            if not result.message or not result.message.strip():
                result.message = "Here’s what I found." if result.item_ids else "I couldn’t find a match. Try a higher price or fewer details."
        elif result.action == "answer" and result.message and result.message.strip():
            result.filters = None
            result.item_ids = []
        else:
            result.action = "search"
            if result.filters is None:
                result.filters = Filters(query=None, category=None, max_price_cents=None, size=None, brand=None)
            result.message = None
            result.item_ids = []
        return result.model_dump(mode="json", exclude={"price_question"})

    @app.post("/v1/reply-suggestions")
    async def reply_suggestions(body: ReplyRequest, user_id: str = Depends(authenticate)):
        app.state.limits.take(user_id, "reply")
        result = await generate_valid(provider, structured_prompt(REPLY_TASK, body.model_dump(mode="json")), ReplyResponse)
        unsafe = re.compile(r"venmo|cash\s*app|zelle|paypal|wire transfer|outside (?:the )?app|off[- ]platform", re.IGNORECASE)
        result.suggestions = [
            "Thanks for your message. Let’s keep payment and conversation in the app."
            if unsafe.search(s) else s[:200]
            for s in result.suggestions
        ]
        return result.model_dump(mode="json")

    @app.post("/v1/price-estimate")
    async def price_estimate(body: PriceRequest, user_id: str = Depends(authenticate)):
        app.state.limits.take(user_id, "price")
        if app.state.price_model is None:
            raise ServiceError("provider_unavailable", 503, "Price estimates are unavailable.")
        result = await asyncio.to_thread(app.state.price_model.estimate, **body.model_dump())
        return PriceResponse.model_validate(result).model_dump(mode="json")

    async def database(request: Request, name: str, args: dict, problem: str):
        """Calls a database function with the caller's own token, so it can only see what they can."""
        try:
            response = await app.state.auth_client.post(f"{settings.supabase_url}/rest/v1/rpc/{name}", json=args, timeout=10, headers={"apikey": settings.supabase_anon_key, "Authorization": request.headers["authorization"]})
            response.raise_for_status()
            return response.json()
        except (httpx.HTTPError, ValueError) as e:
            log.warning("%s failed: %s", name, type(e).__name__)
            raise ServiceError("provider_unavailable", 503, problem) from None

    @app.post("/v1/photo-search")
    async def photo_search(request: Request, photos: list[UploadFile] = File(...), category: Category | None = Form(None), user_id: str = Depends(authenticate)):  # noqa: B008
        """Ids of open items, closest look first. There is always a closest item, so these are not promised to match. The photo isn't kept."""
        app.state.limits.take(user_id, "photo_search")
        if app.state.photo_model is None:
            raise ServiceError("provider_unavailable", 503, "Photo search is unavailable.")
        path = (await process_uploads(photos, 1, settings.max_image_bytes))[0]
        try:
            vector = await asyncio.to_thread(lambda: app.state.photo_model.embed(open_photo(path.read_bytes())))
        finally:
            path.unlink(missing_ok=True)
        found = await database(request, "search_by_photo", {"p_embedding": str(vector), "p_category": category}, "Photo search is unavailable.")
        return PhotoSearchResponse(ids=[row["id"] for row in found]).model_dump(mode="json")

    @app.post("/v1/feed")
    async def feed(request: Request, user_id: str = Depends(authenticate)):
        """Ids of open items, best first for this person. Reads the database with their own token."""
        app.state.limits.take(user_id, "feed")
        if app.state.feed_model is None:
            raise ServiceError("provider_unavailable", 503, "The personal feed is unavailable.")
        data = await database(request, "feed_input", {}, "The personal feed is unavailable.")
        history, items = ([{**row, "price": row["price_cents"] / 100} for row in data[k]] for k in ("history", "items"))
        likes = data.get("likes")
        if likes and not history:
            order = first_feed(likes, items)
        else:
            order = await asyncio.to_thread(app.state.feed_model.rank, history, items)
        return FeedResponse(personal=bool(history or likes), ids=[items[i]["id"] for i in order]).model_dump(mode="json")

    return app


app = create_app()

