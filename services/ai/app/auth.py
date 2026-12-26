from __future__ import annotations

import ipaddress

import httpx
from fastapi import Request

from .config import Settings
from .errors import ServiceError


def is_loopback(host: str) -> bool:
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


async def authenticate(request: Request) -> str:
    settings: Settings = request.app.state.settings
    # Settings can't see the address uvicorn really bound to, so check each caller too.
    if settings.provider == "codex" and not is_loopback(request.client.host if request.client else ""):
        raise ServiceError("unauthorized", 401, "The development AI only accepts requests from this computer.")
    header = request.headers.get("authorization", "")
    if not header.startswith("Bearer ") or not header[7:].strip():
        raise ServiceError("unauthorized", 401, "A valid bearer token is required.")
    token = header[7:].strip()
    client: httpx.AsyncClient = request.app.state.auth_client
    try:
        response = await client.get(f"{settings.supabase_url}/auth/v1/user", headers={"apikey": settings.supabase_anon_key, "Authorization": f"Bearer {token}"}, timeout=settings.auth_timeout)
    except (httpx.HTTPError, TimeoutError):
        raise ServiceError("provider_unavailable", 503, "Authentication is temporarily unavailable.") from None
    if response.status_code == 401 or response.status_code == 403:
        raise ServiceError("unauthorized", 401, "A valid bearer token is required.")
    if response.status_code >= 500 or response.status_code >= 400:
        raise ServiceError("provider_unavailable", 503, "Authentication is temporarily unavailable.")
    try:
        user_id = response.json()["id"]
    except (ValueError, KeyError, TypeError):
        raise ServiceError("provider_unavailable", 503, "Authentication is temporarily unavailable.") from None
    if settings.provider == "codex" and settings.codex_allowed_user_ids and user_id not in settings.codex_allowed_user_ids:
        raise ServiceError("unauthorized", 401, "A valid bearer token is required.")
    return user_id

