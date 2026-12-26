"""Background jobs: prepares new listings, checks messages, and works out price tips.

Jobs come from the `jobs` table. Every job can safely run twice, and the database retries failures.
"""
from __future__ import annotations

import asyncio
import logging
from urllib.parse import quote

import httpx

from .config import Settings
from .errors import ServiceError
from .limits import DailyLimits
from .prompts import LISTING_CHECK_TASK, MESSAGE_CHECK_TASK, structured_prompt
from .safety import Check, check_listing, check_text, suggest_lower_price
from .schemas import SafetyVerdicts
from .vision import MODEL_NAME, fingerprint, open_photo, photo_problems

log = logging.getLogger("uvicorn.error")
POLL_SECONDS = 1.0


class Worker:
    def __init__(self, settings: Settings, provider, price_model, client: httpx.AsyncClient | None = None, photo_model=None):
        self.settings, self.provider, self.prices = settings, provider, price_model
        key = settings.supabase_secret_key or ""
        self.http = client or httpx.AsyncClient(timeout=20)
        self.http.headers.update({"apikey": key, "Authorization": f"Bearer {key}"})
        self.ai_limit = DailyLimits({"safety": settings.safety_ai_limit})
        self.photo_model = photo_model

    async def rpc(self, name: str, **args):
        r = await self.http.post(f"{self.settings.supabase_url}/rest/v1/rpc/{name}", json=args)
        r.raise_for_status()
        return r.json() if r.content else None

    async def rows(self, table: str, **query) -> list[dict]:
        r = await self.http.get(f"{self.settings.supabase_url}/rest/v1/{table}", params=query)
        r.raise_for_status()
        return r.json()

    async def upsert(self, table: str, rows) -> None:
        r = await self.http.post(f"{self.settings.supabase_url}/rest/v1/{table}", json=rows, headers={"Prefer": "resolution=merge-duplicates"})
        r.raise_for_status()

    async def run(self) -> None:
        log.info("Background worker started.")
        while True:
            try:
                busy = await self.step()
            except httpx.HTTPError as exc:
                log.warning("Worker can't reach the database: %s", type(exc).__name__)
                busy = False
                await asyncio.sleep(5)
            if not busy:
                await asyncio.sleep(POLL_SECONDS)

    async def step(self) -> bool:
        jobs = await self.rpc("claim_jobs", p_limit=10)
        messages = [j for j in jobs if j["kind"] == "check_message"]
        tasks = {"process_listing": self.process_listing, "price_tip": self.seller_tip, "push_alert": self.push_alert, "push_message": self.push_message}
        work = [self.settle([j], tasks[j["kind"]]) for j in jobs if j["kind"] != "check_message"]
        if messages:
            work.append(self.settle(messages, self.check_messages))
        await asyncio.gather(*work)
        return bool(jobs)

    async def settle(self, jobs: list[dict], task) -> None:
        error = None
        try:
            await task([j["target"] for j in jobs])
        except ServiceError as exc:
            error = exc.code
        except Exception as exc:  # noqa: BLE001 - one bad job must not stop the others
            error = f"{type(exc).__name__}: {exc}"
        if error:
            log.warning("Job %s failed: %s", jobs[0]["kind"], error[:200])
        for job in jobs:
            await self.rpc("finish_job", p_job=job["id"], p_error=error)

    async def ask_ai(self, task: str, name: str, texts: list) -> list[Check]:
        from .main import generate_valid

        self.ai_limit.take("server", "safety")
        found = await generate_valid(self.provider, structured_prompt(task, {name: [{"index": i, **t} for i, t in enumerate(texts)]}), SafetyVerdicts)
        verdicts = {v.index: v for v in found.verdicts}
        if set(verdicts) != set(range(len(texts))):
            raise ServiceError("bad_provider_output", 502, "AI provider returned an invalid response.")
        return [Check("problem" if v.result == "problem" else "allow", [v.reason] if v.result == "problem" and v.reason != "none" else [], "ai")
                for _, v in sorted(verdicts.items())]

    def estimate(self, listing: dict) -> dict | None:
        return self.prices.estimate(listing["title"], listing["category"], listing["brand"], listing["size"], listing["condition"]) if self.prices else None

    async def photo(self, path: str):
        r = await self.http.get(f"{self.settings.supabase_url}/storage/v1/object/public/listing-photos/{quote(path)}")
        r.raise_for_status()
        return await asyncio.to_thread(open_photo, r.content)

    async def process_listing(self, targets: list[str]) -> None:
        found = await self.rows("listings", id=f"eq.{targets[0]}", select="id,title,description,category,brand,size,condition,price_cents,status,photos:listing_photos(id,path,position)")
        if not found or found[0]["status"] not in ("checking", "active", "held"):
            return
        listing = found[0]
        photos = sorted(listing["photos"], key=lambda p: p["position"])
        prints = []
        for photo in photos:
            image = await self.photo(photo["path"])
            prints.append({"photo_id": photo["id"], "listing_id": listing["id"], "fingerprint": await asyncio.to_thread(fingerprint, image)})
            if photo is photos[0] and self.photo_model:
                vector = await asyncio.to_thread(self.photo_model.embed, image)
                await self.upsert("listing_embeddings", {"listing_id": listing["id"], "embedding": str(vector), "model": MODEL_NAME})
        if prints:
            await self.upsert("photo_fingerprints", prints)
        copied = bool(await self.rpc("copied_photos", p_listing=listing["id"]))
        estimate = await asyncio.to_thread(self.estimate, listing)
        check = check_listing(listing["title"], listing["description"], listing["price_cents"], estimate, copied)
        if check.result == "unsure":
            answer = (await self.ask_ai(LISTING_CHECK_TASK, "listings", [{"title": listing["title"], "description": listing["description"], "category": listing["category"], "brand": listing["brand"]}]))[0]
            cheap = [r for r in check.reasons if r == "price_too_low"]
            check = Check("hold", answer.reasons, "ai") if answer.result == "problem" else Check("warn" if cheap else "allow", cheap, "ai")
        await self.rpc("finish_listing_check", p_listing=listing["id"], p_result=check.result, p_reasons=check.reasons, p_checked_by=check.checked_by)

    async def check_messages(self, targets: list[str]) -> None:
        found = await self.rows("messages", id=f"in.({','.join(targets)})", select="id,body")
        checks = {m["id"]: check_text(m["body"]) for m in found}
        unsure = [m for m in found if checks[m["id"]].result == "unsure"]
        if unsure:
            for message, answer in zip(unsure, await self.ask_ai(MESSAGE_CHECK_TASK, "messages", [{"text": m["body"]} for m in unsure]), strict=True):
                checks[message["id"]] = Check("warn" if answer.result == "problem" else "allow", answer.reasons, "ai")
        for key, check in checks.items():
            await self.rpc("finish_message_check", p_message=key, p_result=check.result, p_reasons=check.reasons, p_checked_by=check.checked_by)

    async def seller_tip(self, targets: list[str]) -> None:
        """For an item that hasn't sold: a lower price if it's above the usual one, otherwise better photos."""
        found = await self.rows("listings", id=f"eq.{targets[0]}", status="eq.active", select="id,title,category,brand,size,condition,price_cents,photos:listing_photos(path,position)")
        if not found:
            return
        listing = found[0]
        estimate = await asyncio.to_thread(self.estimate, listing)
        if estimate and (lower := suggest_lower_price(listing["price_cents"], estimate)):
            await self.rpc("save_price_tip", p_listing=listing["id"], p_suggested_cents=lower, p_usual_cents=estimate["middle_cents"])
        elif listing["photos"]:
            first = min(listing["photos"], key=lambda p: p["position"])
            problems = await asyncio.to_thread(photo_problems, await self.photo(first["path"]), len(listing["photos"]))
            if problems:
                await self.rpc("save_photo_tip", p_listing=listing["id"], p_reasons=problems)

    async def push_alert(self, targets: list[str]) -> None:
        await self.push("push_alert", targets[0])

    async def push_message(self, targets: list[str]) -> None:
        await self.push("push_message", targets[0])

    async def push(self, kind: str, target: str) -> None:
        """Sends a notification to every phone the person is signed in on. The database decides what it says."""
        details = await self.rpc("push_details", p_kind=kind, p_target=target)
        if not details or not details["tokens"]:
            return
        notes = [{"to": token, "title": details["title"], "body": details["body"], "sound": "default", "channelId": "default", "data": {"url": details["url"]}} for token in details["tokens"]]
        # A separate client: the database key must never leave for another service.
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.post(self.settings.push_url, json=notes)
        r.raise_for_status()
        for note, ticket in zip(notes, r.json()["data"], strict=True):
            if (ticket.get("details") or {}).get("error") == "DeviceNotRegistered":
                gone = await self.http.delete(f"{self.settings.supabase_url}/rest/v1/devices", params={"token": f"eq.{note['to']}"})
                gone.raise_for_status()
            elif ticket.get("status") == "error":
                log.warning("Push not accepted: %s", str(ticket.get("message"))[:200])
