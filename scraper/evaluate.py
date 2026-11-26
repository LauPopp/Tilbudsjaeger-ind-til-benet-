"""Vurderer hvert tilbud: er det reelt billigt?

Referencer (i prioriteret rækkefølge for 'reel besparelse'):
  1. Kædens før-pris i avisen. Efter prismærkningsbekendtgørelsens § 9 a skal den være kædens
     laveste pris de seneste 30 dage (14 dage for letfordærvelige varer). Vi tjekker det mod
     vores egen historik og mod markedsprisen; ser den pustet ud, bruges den ikke.
  2. Kædens egen laveste pris i samme periode (fra vores historik) – den 'rigtige' før-pris.
  3. Normalpris fra webshop (Rema 1000's webshop bruges som markedspris for alle kæder).
  4. Prishistorik (gennemsnit af tidligere uger, kræver mindst 3 målinger).
Et tilbud må højst vare 10 dage (5 for letfordærvelige). Varer det længere, er det reelt en fast pris.
Tjek mod andre kæder i nærheden sker i browseren, fordi 'i nærheden' afhænger af brugerens placering.
"""
import datetime as dt
import re

from common import parse_time

from categories import categorize
from fetch_rema_prices import DEPT_CATEGORY
from matching import Index, brand_of, tokens, variants

GOOD, OK, NOTREAL, UNKNOWN = "good", "ok", "notreal", "unknown"
GOOD_PCT, OK_PCT = 0.20, 0.05
MARKET_MIN_SCORE = 0.70   # vises som "lignende vare"
MARKET_BASIS_SCORE = 0.85 # bruges til at beregne reel besparelse (strengt: mærkevare != discountvare)
# "stk"-priser er kun sammenlignelige for løsvarer (agurk, æg ...), ikke for pakker (tusser, servietter).
STK_OK_CATEGORIES = {"Frugt & grønt", "Mejeri & ost", "Brød & bager"}
# Prismærkningsbekendtgørelsen § 9 a: før-pris = laveste pris i perioden før nedsættelsen.
LOW_WINDOW_DAYS, LOW_WINDOW_PERISHABLE = 30, 14
# Forbrugerombudsmandens retningslinjer: et tilbud bør højst vare 10 dage (5 for letfordærvelige).
# Ugeaviser kører 7 dage, også for kød, så vi bruger kun 10-dages-grænsen for ikke at give falsk alarm.
MAX_OFFER_DAYS = 10
PERISHABLE = {"Kød & fisk", "Frugt & grønt", "Brød & bager", "Køl & pålæg"}
HIST_MIN_SCORE = 0.80
ALT_MIN_SCORE = 0.70

_SIZE = re.compile(r"(\d+(?:[.,]\d+)?)\s*(kg|gr|g|ltr|l|cl|ml|stk)\b", re.I)
_FACT = {"kg": ("kg", 1), "gr": ("kg", 0.001), "g": ("kg", 0.001), "ltr": ("l", 1), "l": ("l", 1),
         "cl": ("l", 0.01), "ml": ("l", 0.001), "stk": ("stk", 1)}


def dk(x):
    return f"{x:.2f}".replace(".", ",")


def rema_item(p):
    amount = None
    m = _SIZE.search(p.get("underline") or "")
    if m:
        unit, f = _FACT[m.group(2).lower()]
        if unit == p.get("cu"):
            amount = float(m.group(1).replace(",", ".")) * f
    return {"tokens": tokens(p["name"]), "brand": None, "unit": p.get("cu"), "amount": amount, "p": p}


def offer_item(o, heading=None):
    h = heading or o["heading"]
    return {"tokens": tokens(h), "brand": brand_of(h), "unit": o.get("unit"), "amount": o.get("amount"), "o": o}


def best_match(index, o, min_score, limit=1):
    """Prøver hele navnet og hver variant ("A eller B") og tager de bedste."""
    found = {}
    for v in variants(o["heading"]):
        for s, it in index.best(offer_item(o, v), min_score, limit):
            key = id(it)
            if key not in found or found[key][0] < s:
                found[key] = (s, it)
    return sorted(found.values(), key=lambda x: -x[0])[:limit]


def _up(o):
    """Konservativ pr.-enhedspris (den højeste i intervallet)."""
    return o.get("up_max") or o.get("up_min")


def evaluate(offers, rema_products, history_weeks):
    rema_idx = Index([rema_item(p) for p in rema_products if p.get("cup") and p.get("cu")])

    hist_by_chain = {}
    for week in history_weeks:
        for h in week:
            hist_by_chain.setdefault(h["chain"], []).append(offer_item(h))
    hist_idx = {c: Index(items) for c, items in hist_by_chain.items()}

    all_items = [offer_item(o) for o in offers]
    week_idx = Index(all_items)

    out = []
    for it in all_items:
        o = it["o"]
        up = _up(o)
        ev = {"refs": {}, "notes": []}

        # 1) Markedspris fra Rema 1000's webshop
        market = None
        if up and o.get("unit"):
            best = best_match(rema_idx, o, MARKET_MIN_SCORE)
            if best:
                score, r = best[0]
                p = r["p"]
                market = {"name": p["name"].title(), "under": p.get("underline", ""), "up": p["cup"],
                          "unit": p["cu"], "price": p["price"], "conf": score, "dept": p["dept"], "amount": r["amount"],
                          "own": o["chain"] == "rema"}
                ev["refs"]["market"] = market

        # 2) Før-pris
        if o.get("pre_price"):
            ev["refs"]["pre"] = {"price": o["pre_price"]}

        # Kategori (bruges også til stk-priser og til lovens frister for letfordærvelige varer)
        cat = categorize(o["heading"], o.get("desc", ""), o.get("catalog_label", ""))
        if cat == "Andet" and market and market["conf"] >= 0.75:
            cat = DEPT_CATEGORY.get(market["dept"], cat)
        perishable = cat in PERISHABLE
        start = parse_time(o["from"])

        # 3) Historik (samme kæde, tidligere uger, ikke samme tilbud)
        hist_vals, window_low = [], None
        window = LOW_WINDOW_PERISHABLE if perishable else LOW_WINDOW_DAYS
        if up and o["chain"] in hist_idx:
            for score, h in best_match(hist_idx[o["chain"]], o, HIST_MIN_SCORE, limit=30):
                ho = h["o"]
                if ho["id"] == o["id"] or not _up(ho):
                    continue
                hist_vals.append(_up(ho))
                # Var varen til en lavere pris i kæden inden for lovens periode før dette tilbud?
                h_from, h_till = parse_time(ho["from"]), parse_time(ho["till"])
                if h_till > start - dt.timedelta(days=window) and h_from < start:
                    if window_low is None or _up(ho) < window_low["up"]:
                        window_low = {"up": _up(ho), "price": ho["price"], "date": ho["from"][:10]}
        if hist_vals:
            ev["refs"]["hist"] = {"n": len(hist_vals), "min": round(min(hist_vals), 2),
                                  "avg": round(sum(hist_vals) / len(hist_vals), 2)}
        if window_low:
            ev["refs"]["low"] = {**window_low, "days": window}

        # Et tilbud må højst vare 10 dage (5 for letfordærvelige varer). Længere = reelt en normalpris.
        days = (parse_time(o["till"]) - start).days + 1
        max_days = MAX_OFFER_DAYS
        long_running = days > max_days
        if long_running:
            ev["notes"].append("fixed")  # teksten laves i browseren (app.js: NOTE_TEXT)

        market_ok = bool(market) and market["up"] > 0 and market["conf"] >= MARKET_BASIS_SCORE and cat != "Non-food"
        if market_ok and o["unit"] == "stk" and cat not in STK_OK_CATEGORIES:
            market_ok = False
        if market_ok and o.get("up_min") and o.get("up_max") and o["up_max"] > o["up_min"] * 1.5:
            market_ok = False  # "A eller B" med meget forskellige priser
        if market_ok:
            # Pakningerne skal være nogenlunde lige store (1,5 l sodavand er ikke 25 cl dåse)
            a, b = o.get("amount"), market.get("amount")
            if not a or not b or min(a, b) / max(a, b) < 0.5:
                market_ok = False
        if market_ok and not (1 / 3 <= up / market["up"] <= 3):
            market_ok = False  # mere end 3x forskel: sandsynligvis ikke samme slags vare
        if market:
            market["basis"] = market_ok

        # Vælg grundlag for reel besparelse
        # Kædens egen før-/normalpris bruges først – medmindre den ser pustet ud ift. markedsprisen.
        basis = None
        pre_basis = None
        if o.get("pre_price") and o["pre_price"] > o["price"]:
            pre_basis = {"kind": "pre", "pct": 1 - o["price"] / o["pre_price"], "kr": o["pre_price"] - o["price"]}
        inflated = False
        if pre_basis and long_running:
            inflated = True
        if pre_basis and window_low and o.get("amount"):
            # Loven: før-prisen skal være kædens laveste pris i de seneste 30 dage (14 for letfordærvelige).
            if o["pre_price"] / o["amount"] > window_low["up"] * 1.02:
                inflated = True
                ev["notes"].append("pre_law")
        if pre_basis and market_ok and o.get("amount") and not inflated:
            if o["pre_price"] / o["amount"] > market["up"] * 1.15:
                inflated = True
                ev["notes"].append("pre_market")
        if pre_basis and not inflated:
            basis = pre_basis
        elif window_low and up:
            # Sammenlign med kædens egen laveste pris i lovens periode – det er den 'rigtige' før-pris.
            basis = {"kind": "low", "pct": 1 - up / window_low["up"],
                     "kr": (window_low["up"] - up) * o["amount"] if o.get("amount") else None}
        elif market_ok:
            pct = 1 - up / market["up"]
            kr = (market["up"] - up) * o["amount"] if o.get("amount") else None
            basis = {"kind": "market", "pct": pct, "kr": kr}
        elif hist_vals and len(hist_vals) >= 3:
            avg = sum(hist_vals) / len(hist_vals)
            basis = {"kind": "hist", "pct": 1 - up / avg,
                     "kr": (avg - up) * o["amount"] if o.get("amount") else None}

        # Mærke
        if basis is None:
            label = UNKNOWN
            pass  # mærket "Ukendt" siger det hele
        else:
            pct = basis["pct"]
            label = GOOD if pct >= GOOD_PCT else OK if pct >= OK_PCT else NOTREAL
            if label == NOTREAL:
                ev["notes"].append("not_lower")

        # Historik-tjek
        if hist_vals and up and len(hist_vals) >= 3:
            if up >= (sum(hist_vals) / len(hist_vals)) * 0.98:
                label = NOTREAL
                ev["notes"].append("hist_often")
            elif up <= min(hist_vals):
                ev["notes"].append("hist_low")

        # Tilsvarende varer hos andre kæder samme uge (vurderes endeligt i browseren)
        alts = []
        if up:
            seen_chains = set()
            for score, a in best_match(week_idx, o, ALT_MIN_SCORE, limit=12):
                ao = a["o"]
                # én pr. kæde (den bedste), og kun hvis prisen pr. enhed er sammenlignelig
                if ao["chain"] != o["chain"] and ao["chain"] not in seen_chains and _up(ao) \
                        and 1 / 3 <= _up(ao) / up <= 3:
                    seen_chains.add(ao["chain"])
                    alts.append([ao["id"], score])

        out.append({**o, "cat": cat, "label": label, "basis": basis, "refs": ev["refs"],
                    "notes": ev["notes"], "alts": alts[:5], "fixed": long_running})
    return out
