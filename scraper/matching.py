"""Regelbaseret + fuzzy matching af varer på tværs af kilder.

Score 0–1 bygger på:
  * navneord der passer (også sammensatte ord: 'kyllingebryst' ~ 'kyllingebrystfilet')
  * mærke (første ord med STORE bogstaver i avisen)
  * samme enhed (kg/l/stk) og lignende pakningsstørrelse
"""
import re
from difflib import SequenceMatcher

STOP = set("""
og eller med i pr pr. stk stk. flere varianter frit valg dansk danske fx ca maks min
til af fra på uden den det de en et nye ny fersk friske frisk pakke pk bakke ps
str gram g kg l ltr cl ml dl x oeko
""".split())

_WORD = re.compile(r"[a-zæøåéü]+")


def tokens(text):
    text = (text or "").lower().replace("øko", " øko ").replace("-", " ")
    return [t for t in _WORD.findall(text) if len(t) > 1 and t not in STOP]


def brand_of(heading):
    """Avisens overskrift starter ofte med mærket i versaler: 'MADVÆRKET Kyllingebryst'."""
    first = (heading or "").split(" ")[0]
    if len(first) >= 2 and first.isupper() and first.isalpha():
        return first.lower()
    return None


def _tok_match(a, b):
    if a == b:
        return 1.0
    if len(a) >= 4 and len(b) >= 4 and (a in b or b in a):
        return 0.85
    if abs(len(a) - len(b)) <= 3 and SequenceMatcher(None, a, b).ratio() >= 0.85:
        return 0.8
    return 0.0


def name_score(ta, tb):
    if not ta or not tb:
        return 0.0
    def cover(x, y):
        return sum(max((_tok_match(t, u) for u in y), default=0) for t in x) / len(x)
    # gennemsnit af begge retninger, så korte navne ikke matcher alt
    return (cover(ta, tb) + cover(tb, ta)) / 2


def size_score(amount_a, amount_b):
    if not amount_a or not amount_b:
        return 0.5
    r = min(amount_a, amount_b) / max(amount_a, amount_b)
    return 1.0 if r >= 0.8 else 0.7 if r >= 0.5 else 0.2


def match_score(a, b):
    """a, b: dicts med 'tokens', 'brand', 'unit', 'amount'."""
    if a.get("unit") and b.get("unit") and a["unit"] != b["unit"]:
        return 0.0
    ns = name_score(a["tokens"], b["tokens"])
    if ns < 0.4:
        return 0.0
    if a.get("brand") and b.get("brand"):
        bs = 1.0 if a["brand"] == b["brand"] else 0.3
    elif a.get("brand") or b.get("brand"):
        bs = 0.6
    else:
        bs = 0.7
    return round(0.65 * ns + 0.15 * bs + 0.20 * size_score(a.get("amount"), b.get("amount")), 2)


def variants(heading):
    """'Faxe Kondi eller Pepsi Max sodavand' -> ['Faxe Kondi', 'Pepsi Max sodavand'] (plus hele navnet)."""
    parts = re.split(r"\s+eller\s+|,\s*", heading or "")
    parts = [p.strip() for p in parts if len(p.strip()) > 2]
    return [heading] + parts if len(parts) > 1 else [heading]


class Index:
    """Hurtigt opslag: kun varer, der deler et ords første 4 bogstaver, sammenlignes."""

    def __init__(self, items):
        self.items = items
        self.by_key = {}
        for i, it in enumerate(items):
            for t in set(it["tokens"]):
                self.by_key.setdefault(t[:4], set()).add(i)

    def best(self, item, min_score=0.6, limit=1):
        cand = set()
        for t in set(item["tokens"]):
            cand |= self.by_key.get(t[:4], set())
        scored = []
        for i in cand:
            s = match_score(item, self.items[i])
            if s >= min_score:
                scored.append((s, self.items[i]))
        scored.sort(key=lambda x: -x[0])
        return scored[:limit]
