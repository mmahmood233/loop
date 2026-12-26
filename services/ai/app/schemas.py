from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

CATEGORIES = ["t-shirt", "top", "shirt", "sweater", "hoodie", "jacket", "coat", "dress", "skirt", "trousers", "jeans", "shorts", "activewear", "sneakers", "other"]
Category = Literal["t-shirt", "top", "shirt", "sweater", "hoodie", "jacket", "coat", "dress", "skirt", "trousers", "jeans", "shorts", "activewear", "sneakers", "other"]
Condition = Literal["new", "like_new", "good", "fair", "poor"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Confidence(StrictModel):
    category: float = Field(ge=0, le=1)
    brand: float = Field(ge=0, le=1)
    size: float = Field(ge=0, le=1)
    colour: float = Field(ge=0, le=1)
    condition: float = Field(ge=0, le=1)


class ListingDraft(StrictModel):
    title: str = Field(min_length=3, max_length=80)
    category: Category
    # Lengths match the database columns.
    brand: str | None = Field(max_length=60)
    size: str | None = Field(max_length=20)
    colour: str = Field(min_length=1, max_length=30)
    condition: Condition
    flaws: list[str]
    description: str = Field(max_length=1000)
    confidence: Confidence


class Message(StrictModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=2000)


class Item(StrictModel):
    id: UUID
    title: str
    price_cents: int = Field(ge=0)
    size: str | None
    condition: Condition
    description: str


class AssistantRequest(StrictModel):
    messages: list[Message] = Field(min_length=1, max_length=20)
    items: list[Item] | None = Field(default=None, max_length=20)


class Filters(StrictModel):
    query: str | None
    category: Category | None
    max_price_cents: int | None = Field(ge=0)
    size: str | None
    brand: str | None


class PriceQuestion(StrictModel):
    """What the user wants a price for. The service answers it with its own price model."""
    title: str
    category: Category | None
    brand: str | None
    size: str | None
    condition: Condition | None


class AssistantResponse(StrictModel):
    action: Literal["search", "answer", "price"]
    filters: Filters | None
    price_question: PriceQuestion | None = None
    message: str | None
    item_ids: list[UUID]


class ReplyMessage(StrictModel):
    mine: bool
    content: str = Field(max_length=2000)


class ReplyRequest(StrictModel):
    role: Literal["buyer", "seller"]
    item_title: str
    price_cents: int = Field(ge=0)
    messages: list[ReplyMessage] = Field(min_length=1, max_length=20)


class ReplyResponse(StrictModel):
    suggestions: list[str] = Field(min_length=3, max_length=3)



class PriceRequest(StrictModel):
    title: str = Field(min_length=3, max_length=80)
    category: Category
    brand: str | None = Field(default=None, max_length=60)
    size: str | None = Field(default=None, max_length=20)
    condition: Condition


class PriceResponse(StrictModel):
    status: Literal["estimate", "not_enough_data"]
    low_cents: int | None
    middle_cents: int | None
    high_cents: int | None
    similar_count: int
    brand_known: bool
    reasons: list[str]


class SafetyVerdict(StrictModel):
    index: int
    result: Literal["ok", "problem"]
    reason: Literal["none", "off_app_payment", "off_app_contact", "scam_pattern", "replica", "banned_item"]


class SafetyVerdicts(StrictModel):
    verdicts: list[SafetyVerdict]


class PhotoSearchResponse(StrictModel):
    ids: list[UUID]


class FeedResponse(StrictModel):
    personal: bool
    ids: list[UUID]
