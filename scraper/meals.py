"""Madplan og pristrends.

* recipes.json: opskrifterne + Rema 1000's normalpris for hver ingrediens (reserve, når intet er på tilbud).
* trends.json:  ugentlig laveste tilbudspris og Rema-normalpris for basisvarer (fra prishistorikken).
Søgeordene matches på samme måde her og i browseren (docs/meals.js: matchSpec).
"""
import json
import math
import re

from common import DATA, ROOT, read_json

RECIPES_SRC = ROOT / "scraper" / "opskrifter.json"
_SIZE = re.compile(r"(\d+(?:[.,]\d+)?)\s*(kg|gr|g|ltr|l|cl|ml|stk)\b", re.I)
# omregning til opskriftens enheder (g, ml, stk)
_TO = {"kg": ("g", 1000), "gr": ("g", 1), "g": ("g", 1), "ltr": ("ml", 1000), "l": ("ml", 1000),
       "cl": ("ml", 10), "ml": ("ml", 1), "stk": ("stk", 1)}
_LETTER = "a-zæøåéü"


def compile_spec(spec):
    """'kartof*|=løg|-chips' -> (regex for ord der skal matche, regex for ord der udelukker)."""
    inc, exc = [], []
    for w in spec.split("|"):
        w = w.strip().lower()
        if not w:
            continue
        target = exc if w.startswith("-") else inc
        w = w.lstrip("-")
        if w.startswith("="):
            pat = rf"(?<![{_LETTER}]){re.escape(w[1:])}(?![{_LETTER}])"
        else:
            pat = rf"(?<![{_LETTER}]){re.escape(w.rstrip('*'))}"
        target.append(pat)
    rx = lambda parts: re.compile("|".join(parts)) if parts else None
    return rx(inc), rx(exc)


def matches(text, compiled):
    inc, exc = compiled
    t = (text or "").lower()
    return bool(inc and inc.search(t)) and not (exc and exc.search(t))


def head_match(heading, compiled):
    """Strengere match til trends: varen skal stå blandt de første 3 ord (ikke 'baguette med hvidløg')."""
    words = (heading or "").lower().split()
    # Spring et mærke i VERSALER over (fx 'FRESHONA Helbladet spinat')
    if words and (heading or "").split()[0].isupper() and len(words) > 1:
        words = words[1:]
    return matches(" ".join(words[:3]), compiled) and " med " not in " ".join(words[:3]) + " "


def pack_amount(underline, unit):
    m = _SIZE.search(underline or "")
    if not m:
        return None
    u, f = _TO[m.group(2).lower()]
    return float(m.group(1).replace(",", ".")) * f if u == unit else None


def rema_fallback(ing_qty, ing_unit, pattern, rema):
    rx = re.compile(pattern, re.I)
    best = None
    for p in rema:
        if not rx.search(p["name"]):
            continue
        price = p.get("campaign_price") or p["price"]
        amt = pack_amount(p.get("underline"), ing_unit)
        packs = math.ceil(ing_qty / amt) if amt else 1
        cost = packs * price
        if best is None or cost < best["cost"]:
            best = {"n": p["name"].capitalize(), "s": p.get("underline", ""), "p": price, "amt": amt,
                    "packs": packs, "cost": round(cost, 2), "camp": bool(p.get("campaign_price"))}
    return best


def build_recipes(rema):
    src = read_json(RECIPES_SRC)
    out = []
    for r in src["retter"]:
        ings = []
        for row in r["ing"]:
            name, qty, unit, spec, rema_pat = row[:5]
            basis = len(row) > 5 and row[5] == "basis"
            ings.append({"n": name, "q": qty, "u": unit, "s": spec, "b": 1 if basis else 0,
                         "r": rema_fallback(qty, unit, rema_pat, rema)})
        out.append({"id": r["id"], "n": r["navn"], "tid": r["tid"], "type": r["type"], "tags": r["tags"],
                    "m": r.get("maaltid", "aften"), "ing": ings})
    return out


# Basisvarer til pristrends: (navn, enhed, søgeord i tilbud, Rema 1000-navn). Hold søgeordene stramme.
TREND_ITEMS = [
    ("Hakket oksekød", "kg", "hakket oksekød|hakket okse|hakket dansk okse|-grise", r"hakket kødkvæg|hakket (dansk )?oksekød"),
    ("Hakket grisekød", "kg", "hakket grisekød|hakket svinekød|hakket dansk grise", r"hakket.*(gris|svin)"),
    ("Kyllingebryst", "kg", "kyllingebryst*|kyllingeinderfilet|-lår|-pålæg", r"^kyllingebrystfilet"),
    ("Kyllingelår", "kg", "kyllingelår|kyllingeoverlår|kyllingeunderlår", r"kyllinge(over|under)?lår"),
    ("Bacon i skiver", "kg", "=bacon|bacon i skiver|baconskiver|-postej|-tern", r"^bacon( i skiver)?$|^bacon skiver"),
    ("Laksefilet", "kg", "laksefilet*|-røget|-gravad", r"^laksefilet"),
    ("Mælk", "l", "letmælk|minimælk|sødmælk|skummetmælk|-kakao|-lactofree", r"^(letmælk|minimælk)"),
    ("Smør", "kg", "=smør|-smørbar", r"^smør$|^lurpak smør$"),
    ("Æg", "stk", "skrabeæg|frilandsæg|økologiske æg|=æg", r"^skrabeæg"),
    ("Revet ost", "kg", "revet ost|revet mozzarella|pizzatopping", r"^revet (hård ost|pizzatopping)"),
    ("Skyr", "kg", "=skyr", r"^skyr"),
    ("Formalet kaffe", "kg", "formalet kaffe|kaffe formalet|-instant|-bønner|-kapsler", r"formalet"),
    ("Kartofler", "kg", "=kartofler|danske kartofler|bagekartofler|-søde|-chips|-mos", r"kartofler$"),
    ("Løg", "kg", "=løg|gule løg|danske løg", r"^løg$"),
    ("Gulerødder", "kg", "=gulerødder|danske gulerødder", r"^gulerødder"),
    ("Agurk", "stk", "=agurk|økologisk agurk", r"^(øko\. )?agurk$"),
    ("Broccoli", "stk", "=broccoli", r"^broccoli$"),
    ("Æbler", "kg", "=æbler|danske æbler|-juice|-most|-skiver", r"^(danske )?æbler"),
    ("Bananer", "kg", "=bananer|=banan|-chips", r"^(øko\. )?bananer?$"),
    ("Cherrytomater", "kg", "cherrytomat*|snacktomat*", r"cherrytomat|snacktomat"),
    ("Spaghetti / pasta", "kg", "spaghetti|penne|fusilli|=pasta|-sauce|-salat|-ret", r"^(spaghetti|penne|fusilli|pasta)\b"),
    ("Ris", "kg", "basmati*|jasminris|langkornet ris|-cuisine", r"^basmati ris"),
    ("Havregryn", "kg", "havregryn", r"havregryn"),
    ("Hakkede tomater", "kg", "hakkede tomater|flåede tomater", r"^hakkede tomater$"),
    ("Kokosmælk", "l", "kokosmælk", r"^kokosmælk$"),
    ("Røde linser", "kg", "røde linser|splitlinser", r"splitlinser"),
    ("Kikærter", "kg", "=kikærter", r"^kikærter"),
    ("Hvedemel", "kg", "hvedemel", r"^hvedemel"),
    ("Sukker", "kg", "=sukker|dansk sukker|-rør|-flor|-kandis", r"^sukker"),
    ("Frosne ærter", "kg", "=ærter|fine ærter|-snack", r"^(grønne )?ærter"),
]


def build_trends(history_files, rema_files):
    """Pr. basisvare: laveste tilbudspris pr. kg/l/stk pr. uge, og Rema-normalpris pr. uge."""
    items = {name: {"spec": spec, "rema": rema, "unit": unit} for name, unit, spec, rema in TREND_ITEMS}
    weeks = sorted({p.stem for p in history_files} | {p.stem for p in rema_files})
    hist = {p.stem: read_json(p) for p in history_files}
    remah = {p.stem: read_json(p) for p in rema_files}
    out = {}
    for key, it in items.items():
        comp = compile_spec(it["spec"])
        rrx = re.compile(it["rema"], re.I)
        offer_series, normal_series = [], []
        for w in weeks:
            norm = [r[6] for r in remah.get(w, []) if r[6] and r[5] == it["unit"] and rrx.search(r[1])]
            normal = round(min(norm), 2) if norm else None
            normal_series.append(normal)
            best = None
            for o in hist.get(w, []):
                upv = o.get("up_max") or o.get("up_min")
                if not (upv and o.get("unit") == it["unit"] and head_match(o["heading"], comp)):
                    continue
                # Mere end 50 % dyrere end normalprisen = sandsynligvis en anden vare (fx hvidløgsbaguette).
                if normal and upv > normal * 1.5:
                    continue
                if best is None or upv < best[0]:
                    best = (upv, o["chain"], o["heading"][:40])
            offer_series.append([round(best[0], 2), best[1], best[2]] if best else None)
        if any(offer_series) or any(normal_series):
            out[key] = {"u": it["unit"], "o": offer_series, "r": normal_series}
    return {"weeks": weeks, "items": out}
