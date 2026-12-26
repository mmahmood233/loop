from __future__ import annotations

import base64
import mimetypes
from pathlib import Path

from openai import AsyncOpenAI, OpenAIError

from app.errors import ServiceError


def strict_schema(schema: dict) -> dict:
    result = {key: value for key, value in schema.items() if key != "default"}  # strict mode has no defaults
    if "$defs" in result:
        result["$defs"] = {key: strict_schema(value) for key, value in result["$defs"].items()}
    if "anyOf" in result:
        result["anyOf"] = [strict_schema(value) for value in result["anyOf"]]
    if result.get("type") == "object":
        props = result.get("properties", {})
        result["required"] = list(props)
        result["additionalProperties"] = False
        result["properties"] = {key: strict_schema(value) for key, value in props.items()}
    elif result.get("type") == "array":
        result["items"] = strict_schema(result["items"])
    elif isinstance(result.get("items"), list):
        result["items"] = [strict_schema(value) for value in result["items"]]
    return result


class OpenAIProvider:
    def __init__(self, api_key: str, model: str):
        self.client, self.model = AsyncOpenAI(api_key=api_key, timeout=60, max_retries=1), model

    async def generate(self, prompt: str, schema: dict, images: list[Path]) -> dict:
        content = [{"type": "input_text", "text": prompt}]
        for path in images:
            mime = mimetypes.guess_type(path.name)[0] or "image/jpeg"
            encoded = base64.b64encode(path.read_bytes()).decode("ascii")
            content.append({"type": "input_image", "image_url": f"data:{mime};base64,{encoded}"})
        try:
            response = await self.client.responses.create(model=self.model, input=[{"role": "user", "content": content}], text={"format": {"type": "json_schema", "name": "ai_response", "strict": True, "schema": strict_schema(schema)}}, store=False)
            import json
            try:
                return json.loads(response.output_text)
            except ValueError:
                raise ServiceError("bad_provider_output", 502, "AI provider returned an invalid response.") from None
        except ServiceError:
            raise
        except (OpenAIError, OSError):
            raise ServiceError("provider_unavailable", 503, "AI provider is unavailable.") from None

