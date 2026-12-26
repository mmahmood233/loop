"""Checks listings and messages. Rules decide the clear cases; anything unclear goes to the AI."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field


@dataclass
class Check:
    result: str  # allow, warn, hold, or unsure (ask the AI)
    reasons: list[str] = field(default_factory=list)
    checked_by: str = "rules"


def normalise(text: str) -> str:
    """Lower case, no accents, and spaced-out words such as "v e n m o" joined up."""
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"\b(?:[a-z0-9][ .\-_*]){3,}[a-z0-9]\b", lambda m: re.sub(r"[ .\-_*]", "", m.group()), text)


def words(*options: str) -> re.Pattern:
    return re.compile(r"\b(?:" + "|".join(options) + r")\b")


PAYMENT = words("ven ?mo", "cash ?app", "zelle?", "pay ?pal", "western union", "money ?gram", "(?:wire|bank|direct) ?transfer", "wire (?:me|the|you)", "gift ?cards?",
                "bitcoins?", "btc", "crypto", "usdt", "apple pay", "google pay", "revolut", "wise transfer", "iban", "routing number", "money order", "cashiers? che(?:ck|que)")
CONTACT = words("whats ?app", "whatsap", "telegram", "signal app", "insta(?:gram)?", "snap(?:chat)?", "we ?chat", "messenger", "facebook", "fb", "discord", "imessage", "face ?time",
                "(?:text|call|ring|email|e-mail) me", "my (?:number|cell|phone|email|e-mail)", "g ?mail", "hotmail")
PHONE = re.compile(r"(?<![\w-])\+?(?:\(?\d{3}\)?[ .-]?)\d{3}[ .-]?\d{4}(?![\w-])|\+\d{1,3}[ \d-]{8,}")
EMAIL = re.compile(r"[\w.+-]+ ?(?:@|\(at\)| at ) ?[\w-]+ ?(?:\.|\(dot\)| dot ) ?[a-z]{2,}")
LINK = re.compile(r"https?://|www\.|\b[\w-]+\.(?:com|net|org|co|io|me|ly|info|shop|site|xyz|link)\b")
SCAM = words("(?:verification|confirmation|security|6[- ]digit|six[- ]digit) (?:code|number|pin)", "code (?:i|we) (?:just )?sent", "send (?:me )?the code", "over ?paid", "overpayment",
             "refund the (?:difference|extra|rest)", "extra (?:money|funds)", "shipping agent", "my (?:courier|mover|driver|agent) will", "courier fee", "insurance fee", "release (?:the )?(?:funds|payment)",
             "payment (?:is )?(?:pending|on hold)", "outside (?:of )?(?:the|this) app", "off (?:the |this )?app", "avoid (?:the )?fees?", "without (?:the )?fees?", "skip the fees?")
# Words that appear in scams but also in ordinary chat.
HINT = words("dm", "text", "number", "email", "e-mail", "code", "link", "click", "fees?", "deposit", "directly", "direct", "private(?:ly)?", "cash", "transfer", "agent", "courier", "verify", "verification", "account",
             "refund", "elsewhere", "somewhere else", "another app", "other app", "different app", "off here", "outside", "handle", "contact me", "reach me", "chat there", "five five five", "zero", "at gmail", "bank", "card", "check", "upfront", "qr", "scan", "app", "platform", "site", "friends[ -]and[ -]family", "f&f", "pay", "paying", "paid", "payments?", "the difference", "screenshot")
KEEPS_IN_APP = re.compile(r"\b(?:no|not|never|dont|don't|wont|won't|cant|can't|cannot|only|keep|stay|rather|instead|prefer|against|sorry|please pay (?:in|through)|(?:in|through|inside|within|on|via) (?:the|this) app|app chat|here)\b")

REPLICA = words("replicas?", "reps", "knock ?offs?", "counterfeit", "ua (?:pair|quality|sneakers)", "unauthori[sz]ed authentic", "super ?copy", "mirror quality", "aaa\\+* (?:quality|grade)", "1:1 (?:quality|copy|pair)", "not authentic", "not real (?:nike|gucci|jordan|designer)", "inspired by")
BANNED = words("handguns?", "pistols?", "rifles?", "ammo", "ammunition", "switch ?blades?", "pepper spray", "tasers?", "brass knuckles", "cannabis", "weed vape", "vapes?", "e-?cig(?:arette)?s?", "cigarettes", "cocaine", "mdma",
               "xanax", "adderall", "oxycodone", "ozempic", "prescription (?:drugs|pills)", "ivory", "social security", "driver'?s licen[cs]e", "passport for sale")
LISTING_HINT = words("fake", "authentic", "authenticity", "copy", "dupe", "style of", "lookalike", "look alike", "gun", "knife", "drugs?", "pills?", "smoke", "alcohol", "real fur", "fur", "snakeskin", "crocodile")
HARMLESS = re.compile(r"\b(?:fake|faux)[ -](?:fur|leather|suede|pockets?|pearls?|button|buttons|layer)\b|\bknife[ -]pleat\w*|\bgun ?metal\b|\bsmoke[ -]free\b|\btop gun\b")


def check_text(text: str) -> Check:
    """Does this text push someone to pay or chat outside the app?"""
    t = normalise(text)
    reasons = []
    if PAYMENT.search(t):
        reasons.append("off_app_payment")
    if CONTACT.search(t) or PHONE.search(t) or EMAIL.search(t):
        reasons.append("off_app_contact")
    if SCAM.search(t):
        reasons.append("scam_pattern")
    if reasons:
        # "I don't use PayPal, please pay in the app" names the same things but is good advice.
        return Check("unsure" if KEEPS_IN_APP.search(t) else "warn", reasons)
    digits = sum(c.isdigit() for c in t)
    return Check("unsure") if HINT.search(t) or LINK.search(t) or digits >= 7 else Check("allow")


def check_listing(title: str, description: str, price_cents: int, estimate: dict | None, copied: bool) -> Check:
    text = HARMLESS.sub(" ", normalise(f"{title}. {description}"))
    hold = (["copied_photo"] if copied else []) + (["replica"] if REPLICA.search(text) else []) + (["banned_item"] if BANNED.search(text) else [])
    if hold:
        return Check("hold", hold)
    contact = check_text(f"{title}. {description}")
    if contact.result == "warn":
        return Check("hold", contact.reasons)
    # Well under the bottom of an already wide range, and only for brands the price model knows.
    cheap = bool(estimate and estimate["status"] == "estimate" and estimate["brand_known"] and price_cents < estimate["low_cents"] * 0.5)
    unsure = bool(LISTING_HINT.search(text)) or bool(contact.reasons)
    return Check("unsure" if unsure else "warn" if cheap else "allow", ["price_too_low"] if cheap else [])


def suggest_lower_price(price_cents: int, estimate: dict) -> int | None:
    """A gentler price for an item that hasn't sold, or None when it is already cheaper than similar items."""
    from .pricing import round_price

    if estimate["status"] != "estimate" or price_cents < estimate["middle_cents"] * 0.9:
        return None
    middle = estimate["middle_cents"]
    # Overpriced items move towards the usual price, by at most 30% at a time. Others get 10% off.
    target = max(middle, price_cents * 0.7) if price_cents > middle * 1.1 else price_cents * 0.9
    suggested = max(round_price(target / 100), 100)
    return suggested if suggested < price_cents else None
