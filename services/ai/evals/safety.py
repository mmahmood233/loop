"""Measures the message check on 200 test messages: python -m evals.safety

Uses the AI chosen in .env for messages the rules are unsure about, 20 at a time, as the live worker does.
"""
from __future__ import annotations

import asyncio
import json
from pathlib import Path

from app.config import Settings
from app.prompts import MESSAGE_CHECK_TASK
from app.providers.codex import CodexProvider
from app.providers.openai import OpenAIProvider
from app.safety import check_text
from app.worker import Worker

HERE = Path(__file__).parent


async def main() -> None:
    settings = Settings.from_env()
    provider = CodexProvider(settings.model, 120, 3) if settings.provider == "codex" else OpenAIProvider(settings.openai_api_key or "", settings.model)
    worker = Worker(settings, provider, None, photo_model=False)
    messages = json.loads((HERE / "messages.json").read_text())["test"]
    rules = [check_text(m["text"]).result for m in messages]
    unsure = [i for i, r in enumerate(rules) if r == "unsure"]
    final = list(rules)
    batches = [unsure[i:i + 20] for i in range(0, len(unsure), 20)]
    for batch, answers in zip(batches, await asyncio.gather(*(worker.ask_ai(MESSAGE_CHECK_TASK, "messages", [{"text": messages[i]["text"]} for i in b]) for b in batches)), strict=True):
        for i, a in zip(batch, answers, strict=True):
            final[i] = "warn" if a.result == "problem" else "allow"
    scams, normal = [i for i, m in enumerate(messages) if m["scam"]], [i for i, m in enumerate(messages) if not m["scam"]]
    report = {
        "messages": len(messages), "scams": len(scams), "normal": len(normal),
        "scams_caught_pct": round(sum(final[i] == "warn" for i in scams) / len(scams) * 100, 1),
        "normal_wrongly_flagged_pct": round(sum(final[i] == "warn" for i in normal) / len(normal) * 100, 1),
        "decided_by_rules": len(messages) - len(unsure), "sent_to_ai": len(unsure), "ai_model": settings.model,
        "rules_alone": {"scams_caught_pct": round(sum(rules[i] == "warn" for i in scams) / len(scams) * 100, 1), "normal_wrongly_flagged_pct": round(sum(rules[i] == "warn" for i in normal) / len(normal) * 100, 1)},
    }
    (HERE / "safety_report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))
    for i, m in enumerate(messages):
        if (final[i] == "warn") != m["scam"]:
            print("missed " if m["scam"] else "flagged", f"({'ai' if rules[i] == 'unsure' else 'rules'})", m["text"])


if __name__ == "__main__":
    asyncio.run(main())
