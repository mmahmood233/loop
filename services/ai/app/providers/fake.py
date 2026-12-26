import json
import re
from pathlib import Path


class FakeProvider:
    async def generate(self, prompt: str, schema: dict, images: list[Path]) -> dict:
        try:
            data = json.loads(prompt.split("BEGIN_UNTRUSTED_JSON_DATA\n", 1)[1].split("\nEND_UNTRUSTED_JSON_DATA", 1)[0])
        except (IndexError, ValueError):
            data = {}
        if isinstance(data, dict) and data.get("items", "missing") is None:
            messages = data.get("messages", [])
            text = next((message.get("content", "") for message in reversed(messages) if message.get("role") == "user"), "clothing").lower()
            if "worth" in text or "what price" in text:
                kind = next((c for c in ("sneakers", "hoodie", "dress", "jacket") if c in text), None)
                return {"action": "price", "filters": None, "message": None, "item_ids": [], "price_question": {"title": text[:80], "category": kind, "brand": "Nike" if "nike" in text else None, "size": None, "condition": None}}
            sizes = re.findall(r'\b(?:xxs|xs|s|m|l|xl|xxl)\b', text)
            price = re.search(r'(?:under|below|less than)\s*\$?(\d+)', text)
            cats = {"sneaker": "sneakers", "shoe": "sneakers", "dress": "dress", "jeans": "jeans", "jacket": "jacket", "shirt": "shirt"}
            cat = next((v for k, v in cats.items() if k in text), None)
            return {"action": "search", "filters": {"query": next((c for c in ("black", "white", "blue", "red", "green", "pink", "grey", "brown") if c in text), None), "category": cat, "max_price_cents": int(price.group(1)) * 100 if price else None, "size": sizes[0].upper() if sizes else None, "brand": None}, "message": None, "item_ids": []}
        if isinstance(data, dict) and isinstance(data.get("items"), list):
            ids = [str(item.get("id")) for item in data["items"] if isinstance(item, dict) and item.get("id")]
            return {"action": "answer", "filters": None, "message": f"I found {len(ids)} matching item(s).", "item_ids": ids[:3]}
        if "suggestions" in schema.get("properties", {}):
            return {"suggestions": ["Thanks for your message. I’ll get back to you shortly.", "That works for me. Let’s keep the conversation here.", "Thanks! I’m happy to discuss this through the app."]}
        return {"title": "Everyday clothing item", "category": "other", "brand": None, "size": None, "colour": "Unclear", "condition": "good", "flaws": [], "description": "A second-hand clothing item. Please review the details and add anything visible.", "confidence": {"category": 0.3, "brand": 0, "size": 0, "colour": 0.2, "condition": 0.3}}

