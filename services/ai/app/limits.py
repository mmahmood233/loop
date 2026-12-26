from collections import defaultdict
from datetime import UTC, datetime
from threading import Lock

from .errors import ServiceError


class DailyLimits:
    def __init__(self, caps: dict[str, int]):
        self.caps = caps
        self.counts: dict[tuple[str, str, str], int] = defaultdict(int)
        self.lock = Lock()

    def take(self, user_id: str, kind: str) -> None:
        day = datetime.now(UTC).date().isoformat()
        key = (day, user_id, kind)
        with self.lock:
            for old_key in tuple(self.counts):
                if old_key[0] != day:
                    del self.counts[old_key]
            if self.counts[key] >= self.caps[kind]:
                raise ServiceError("rate_limited", 429, "Daily AI request limit reached.")
            self.counts[key] += 1

