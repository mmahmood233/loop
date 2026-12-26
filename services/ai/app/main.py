from __future__ import annotations

import asyncio
import logging
import re
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import Depends, FastAPI, File, Request, UploadFile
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
from .providers.openai import OpenAIProvider
from .ranking import FeedModel
from .schemas import (
    AssistantRequest,
    AssistantResponse,
    FeedResponse,
    Filters,
    ListingDraft,
    PriceRequest,
    PriceResponse,
    ReplyRequest,
    ReplyResponse,
)
from .worker import Worker


def provider_schema(model: type[BaseModel]) -> dict:
    return model.model_json_schema()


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
        logging.getLogger("uvicorn.error").warning("Price model not loaded, so price ranges are off: %s", str(exc)[:200])
        return None


def load_feed_model(prices: PriceModel | None) -> FeedModel | None:
    try:
        return FeedModel(prices.tables) if prices else None
    except (ImportError, OSError, ValueError) as exc:
        logging.getLogger("uvicorn.error").warning("Feed model not loaded, so the feed shows newest items first: %s", str(exc)[:200])
        return None


def create_app(settings: Settings | None = None, provider=None, auth_client: httpx.AsyncClient | None = None, price_model: PriceModel | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    settings.validate()
    if provider is None:
        provider = {"fake": FakeProvider, "codex": lambda: CodexProvider(settings.model, settings.codex_timeout, settings.codex_concurrency), "openai": lambda: OpenAIProvider(settings.openai_api_key or "", settings.model)}[settings.provider]()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if auth_client is None:
            app.state.auth_client = httpx.AsyncClient()
        else:
            app.state.auth_client = auth_client
        worker = asyncio.create_task(Worker(settings, provider, app.state.price_model).run()) if settings.supabase_secret_key else None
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
    if settings.app_env == "development":
        # Phones don't need this. It lets the browser preview on this computer call the service.
        app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:8081"], allow_methods=["POST"], allow_headers=["authorization", "content-type"])
    if auth_client is not None:
        app.state.auth_client = auth_client
    app.state.limits = DailyLimits({"listing": settings.listing_limit, "assistant": settings.assistant_limit, "reply": settings.reply_limit, "price": settings.price_limit, "feed": settings.feed_limit})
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
        return result.model_dump(mode="json")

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

    @app.post("/v1/feed")
    async def feed(request: Request, user_id: str = Depends(authenticate)):
        """Ids of open items, best first for this person. Reads the database with their own token."""
        app.state.limits.take(user_id, "feed")
        if app.state.feed_model is None:
            raise ServiceError("provider_unavailable", 503, "The personal feed is unavailable.")
        try:
            response = await app.state.auth_client.post(f"{settings.supabase_url}/rest/v1/rpc/feed_input", json={}, timeout=10, headers={"apikey": settings.supabase_anon_key, "Authorization": request.headers["authorization"]})
            response.raise_for_status()
            data = response.json()
        except (httpx.HTTPError, ValueError):
            raise ServiceError("provider_unavailable", 503, "The personal feed is unavailable.") from None
        history, items = ([{**row, "price": row["price_cents"] / 100} for row in data[k]] for k in ("history", "items"))
        order = await asyncio.to_thread(app.state.feed_model.rank, history, items)
        return FeedResponse(personal=bool(history), ids=[items[i]["id"] for i in order]).model_dump(mode="json")

    return app


app = create_app()

