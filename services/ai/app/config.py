from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    provider: str = "fake"
    model: str = "gpt-6-luna"
    app_env: str = "development"
    host: str = "127.0.0.1"
    codex_timeout: float = 60
    codex_concurrency: int = 2
    codex_allowed_user_ids: frozenset[str] = frozenset()
    openai_api_key: str | None = None
    supabase_url: str = ""
    supabase_anon_key: str = ""
    auth_timeout: float = 3
    max_images: int = 4
    max_image_bytes: int = 8 * 1024 * 1024
    listing_limit: int = 20
    assistant_limit: int = 50
    reply_limit: int = 50
    price_limit: int = 300
    feed_limit: int = 500
    photo_search_limit: int = 100
    push_url: str = "https://exp.host/--/api/v2/push/send"
    supabase_secret_key: str | None = None  # turns on the background worker
    safety_ai_limit: int = 200

    @classmethod
    def from_env(cls) -> Settings:
        ids = os.getenv("CODEX_ALLOWED_USER_IDS", "")
        return cls(
            provider=os.getenv("AI_PROVIDER", "fake").lower(), model=os.getenv("AI_MODEL", "gpt-6-luna"),
            app_env=os.getenv("APP_ENV", "development"), host=os.getenv("HOST", "127.0.0.1"),
            codex_timeout=float(os.getenv("CODEX_TIMEOUT", "60")),
            codex_concurrency=int(os.getenv("CODEX_CONCURRENCY", "2")),
            codex_allowed_user_ids=frozenset(x.strip() for x in ids.split(",") if x.strip()),
            openai_api_key=os.getenv("OPENAI_API_KEY"), supabase_url=os.getenv("SUPABASE_URL", "").rstrip("/"),
            supabase_anon_key=os.getenv("SUPABASE_ANON_KEY", ""), auth_timeout=float(os.getenv("AUTH_TIMEOUT", "3")),
            listing_limit=int(os.getenv("LISTING_DAILY_LIMIT", "20")),
            assistant_limit=int(os.getenv("ASSISTANT_DAILY_LIMIT", "50")),
            reply_limit=int(os.getenv("REPLY_DAILY_LIMIT", "50")),
            price_limit=int(os.getenv("PRICE_DAILY_LIMIT", "300")),
            feed_limit=int(os.getenv("FEED_DAILY_LIMIT", "500")),
            photo_search_limit=int(os.getenv("PHOTO_SEARCH_DAILY_LIMIT", "100")),
            push_url=os.getenv("PUSH_URL", cls.push_url),
            supabase_secret_key=os.getenv("SUPABASE_SECRET_KEY") or None,
            safety_ai_limit=int(os.getenv("SAFETY_AI_DAILY_LIMIT", "200")),
        )

    def validate(self) -> None:
        if self.provider not in {"fake", "codex", "openai"}:
            raise ValueError("unsupported provider")
        if self.provider == "codex":
            import ipaddress
            try:
                loopback = ipaddress.ip_address(self.host).is_loopback
            except ValueError:
                loopback = self.host.lower() == "localhost"
            if self.app_env != "development" or not loopback:
                raise ValueError("codex is restricted to local development")
        if self.provider == "openai" and not self.openai_api_key:
            raise ValueError("OPENAI_API_KEY is required")

