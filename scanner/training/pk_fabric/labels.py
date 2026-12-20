"""Fabric-type labels from Pakistani shop listings (khaddar, lawn, karandi, cambric ...).

A women's suit lists a fabric per piece ("Shirt: Printed Khaddar 1.75M / Dupatta: Chiffon /
Trouser: Dyed Cambric"). The label is the shirt's fabric, because the shirt is the piece a crop
of the front of the outfit shows. A listing that names no shirt fabric falls back to its title,
then to a description that names exactly one fabric; anything else is dropped, never guessed.
Tags are not used: shops tag products with other brands' and other fabrics' names for search.
"""

from __future__ import annotations

import html
import re

#: canonical class -> the names shops write for it. Longer names are matched first, so
#: "raw silk" is silk and "cotton satin" is satin before "cotton" can claim either.
SYNONYMS: dict[str, tuple[str, ...]] = {
    "lawn": ("lawn",),
    "khaddar": ("khaddar", "khadar", "khaddr"),
    "karandi": ("karandi", "karandi"),
    "cambric": ("cambric", "cambrik"),
    "marina": ("marina",),
    "linen": ("linen",),
    "chiffon": ("chiffon",),
    "organza": ("organza",),
    "net": ("net",),
    "silk": ("silk", "raw silk", "korean silk", "tussar silk", "tissue silk", "masoori"),
    "satin": ("satin", "cotton satin", "charmeuse"),
    "velvet": ("velvet",),
    "jacquard": ("jacquard", "self jacquard"),
    "dobby": ("dobby", "dobbi"),
    "slub": ("slub",),
    "wash_and_wear": (
        "wash & wear",
        "wash and wear",
        "wash-and-wear",
        "wash n wear",
        "washnwear",
        "wash-n-wear",
    ),
    "boski": ("boski",),
    "dhanak": ("dhanak",),
    "cottel": ("cottel", "cotel"),
    "viscose": ("viscose", "grip"),
    "wool": ("wool", "pashmina", "woolen", "woollen"),
    "crepe": ("crepe",),
    "georgette": ("georgette",),
    "denim": ("denim",),
    "jersey": ("jersey",),
    "fleece": ("fleece",),
    "cotton": ("cotton", "pure cotton", "printed cotton"),
}
#: Cotton is the fibre, not the weave: "cotton cambric", "pure cotton khaddar" and "printed cotton
#: lawn" are cambric, khaddar and lawn. These spellings make the weave win over "cotton".
_WEAVES_OF_COTTON = (
    "lawn", "khaddar", "karandi", "cambric", "marina", "jacquard", "dobby", "slub", "wash_and_wear",
    "boski", "dhanak", "cottel", "velvet", "denim", "jersey", "fleece", "organza", "crepe",
)  # fmt: skip
SYNONYMS = {
    cls: names
    + (
        tuple(f"{pre} {n}" for pre in ("cotton", "pure cotton", "printed cotton") for n in names)
        if cls in _WEAVES_OF_COTTON
        else ()
    )
    for cls, names in SYNONYMS.items()
}
#: Names that look like a fabric but are a blend or a finish we can't place on one class.
AMBIGUOUS = ("cotton silk", "cotton net", "cotton linen", "linen blend", "silk blend", "poly")

_TERMS = sorted(
    ((name, cls) for cls, names in SYNONYMS.items() for name in names),
    key=lambda t: -len(t[0]),
)
_PIECE = re.compile(
    r"\b(shirt|kameez|kurta|kurti|top|tunic|front|back|sleeves?|yoke|pishwas|frock|"
    r"gown|dress|fabric)\b",
    re.I,
)
_OTHER_PIECE = re.compile(
    r"\b(dupatta|shawl|stole|trousers?|shalwar|pants?|bottoms?|lining|lace|border|patch)\b",
    re.I,
)


def _plain(body_html: str) -> str:
    text = html.unescape(re.sub(r"<[^>]+>", "\n", body_html or ""))
    return re.sub(r"[ \t\xa0]+", " ", text)


def fabrics_in(text: str) -> list[str]:
    """Classes named in ``text``, in order of appearance, longest name first at each place.
    A span that holds an ambiguous blend name ("cotton silk") yields nothing for that span."""
    low = f" {text.lower()} "
    taken = [False] * len(low)
    hits: list[tuple[int, str | None]] = []
    for amb in AMBIGUOUS:
        for m in re.finditer(rf"(?<![a-z]){re.escape(amb)}(?![a-z])", low):
            hits.append((m.start(), None))
            for i in range(m.start(), m.end()):
                taken[i] = True
    for name, cls in _TERMS:
        for m in re.finditer(rf"(?<![a-z]){re.escape(name)}(?![a-z])", low):
            if any(taken[m.start() : m.end()]):
                continue
            hits.append((m.start(), cls))
            for i in range(m.start(), m.end()):
                taken[i] = True
    return [c for _, c in sorted(hits, key=lambda h: h[0]) if c is not None]


def _segments(text: str) -> list[str]:
    """Lines, further cut where a new piece starts ("... Shirt: Lawn Dupatta: Chiffon ...")."""
    out = []
    for line in re.split(r"[\n|;•]+|\.\s+", text):
        parts = re.split(
            r"(?=\b(?:shirt|kameez|kurta|top|tunic|dupatta|shawl|trousers?|shalwar|pants?)\s*:)",
            line,
            flags=re.I,
        )
        out += [p.strip() for p in parts if p.strip()]
    return out


def shirt_fabric(text: str) -> str | None:
    """The fabric of the shirt (or the one garment) a listing describes, or None."""
    votes: dict[str, int] = {}
    for seg in _segments(text):
        if not _PIECE.search(seg) or _OTHER_PIECE.search(seg.split(":")[0]):
            continue
        found = fabrics_in(seg)
        if found:
            votes[found[0]] = votes.get(found[0], 0) + 1
    if not votes:
        return None
    best = max(votes.values())
    winners = [c for c, n in votes.items() if n == best]
    return winners[0] if len(winners) == 1 else None


_BOTTOM = re.compile(
    r"\b(pants?|trousers?|shalwar|culottes?|tights|palazzo|skirt|jeans|bottoms?)\b", re.I
)
_TOP = re.compile(
    r"\b(shirt|kameez|kurta|kurti|top|tunic|suit|\d\s*-?\s*(pc|piece)|frock|dress)\b", re.I
)
_WRAP = re.compile(r"\b(dupatta|shawl|stole|scarf|hijab|abaya)\b", re.I)


def piece(title: str) -> str:
    """Which garment a listing's photos show: "top" (the shirt, or a suit worn), "bottom" (only
    trousers or a skirt), or "wrap" (a dupatta or shawl alone, not used)."""
    if _TOP.search(title):
        return "top"
    if _BOTTOM.search(title):
        return "bottom"
    if _WRAP.search(title):
        return "wrap"
    return "top"


def label(product: dict) -> dict | None:
    """{fabric, uniform, source, piece} for a Shopify product; None without one stated fabric.

    ``uniform`` is True when every fabric the listing names is the label's: then a flat photo of
    all its pieces shows only that fabric. ``source`` says where the label came from."""
    text = _plain(product.get("body_html", ""))
    title = str(product.get("title", ""))
    every = set(fabrics_in(text)) | set(fabrics_in(title))
    fabric, source = shirt_fabric(text), "shirt"
    if fabric is None:
        in_title = list(dict.fromkeys(fabrics_in(title)))
        if len(in_title) == 1:
            fabric, source = in_title[0], "title"
    if fabric is None:
        in_text = list(dict.fromkeys(fabrics_in(text)))
        if len(in_text) == 1:
            fabric, source = in_text[0], "description"
    if fabric is None:
        return None
    return {
        "fabric": fabric,
        "uniform": every == {fabric},
        "source": source,
        "piece": piece(title),
    }
