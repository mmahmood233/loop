from pathlib import Path
from typing import Protocol


class Provider(Protocol):
    async def generate(self, prompt: str, schema: dict, images: list[Path]) -> dict: ...

