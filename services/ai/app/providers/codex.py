from __future__ import annotations

import asyncio
import json
import os
import shutil
import signal
import tempfile
from pathlib import Path

from app.errors import ServiceError


class CodexProvider:
    def __init__(self, model: str, timeout: float = 60, concurrency: int = 2):
        self.model, self.timeout = model, timeout
        self.semaphore = asyncio.Semaphore(concurrency)

    async def generate(self, prompt: str, schema: dict, images: list[Path]) -> dict:
        async with self.semaphore:
            with tempfile.TemporaryDirectory(prefix="ai-codex-") as temp:
                root = Path(temp)
                schema_path, output_path = root / "schema.json", root / "output.json"
                schema_path.write_text(json.dumps(schema))
                env = {k: os.environ[k] for k in ("PATH", "HOME", "TMPDIR", "LANG", "CODEX_HOME") if k in os.environ}
                executable = shutil.which("codex", path=env.get("PATH")) or "codex"
                args = [executable, "exec", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check", "-s", "read-only", "-C", temp, "-m", self.model, "-c", "model_reasoning_effort=low", "--output-schema", str(schema_path), "-o", str(output_path)]
                for image in images:
                    args.extend(["-i", str(image)])
                args.append("-")
                try:
                    proc = await asyncio.create_subprocess_exec(*args, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL, cwd=temp, env=env, start_new_session=True)
                    try:
                        await asyncio.wait_for(proc.communicate(prompt.encode()), timeout=self.timeout)
                    except TimeoutError:
                        try:
                            os.killpg(proc.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                        await proc.wait()
                        raise ServiceError("provider_timeout", 504, "AI request timed out.") from None
                    except asyncio.CancelledError:
                        try:
                            os.killpg(proc.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                        await proc.wait()
                        raise
                    if proc.returncode != 0:
                        raise ServiceError("provider_unavailable", 503, "AI provider is unavailable.")
                    try:
                        return json.loads(output_path.read_text())
                    except json.JSONDecodeError:
                        raise ServiceError("bad_provider_output", 502, "AI provider returned an invalid response.") from None
                except ServiceError:
                    raise
                except asyncio.CancelledError:
                    raise
                except (OSError, ValueError):
                    raise ServiceError("provider_unavailable", 503, "AI provider is unavailable.") from None

