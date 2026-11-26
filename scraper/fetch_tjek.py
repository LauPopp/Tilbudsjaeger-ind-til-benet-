"""Henter tilbudsaviser, tilbud og butikker fra Tjek (den kilde eTilbudsavis.dk bruger).

Bemærk: API'et er ikke officielt dokumenteret. Vi kalder det roligt (1 kald/sek),
henter kun det nødvendige én gang om ugen, og linker altid tilbage til eTilbudsavis.
"""
import re

from common import get_json, parse_time, now_utc

API = "https://squid-api.tjek.com/v2"
PAGE = 100


def _paged(path, params):
    out, offset = [], 0
    while True:
        batch = get_json(f"{API}{path}", {**params, "limit": PAGE, "offset": offset})
        out.extend(batch)
        if len(batch) < PAGE:
            return out
        offset += PAGE


def fetch_stores(chain_key, chain):
    rows = []
    for s in _paged("/stores", {"dealer_ids": chain["dealer"]}):
        if s.get("latitude") is None:
            continue
        rows.append({
            "id": s["id"], "chain": chain_key, "name": s.get("name") or chain["name"],
            "street": s.get("street") or "", "zip": s.get("zip_code") or "", "city": s.get("city") or "",
            "lat": round(s["latitude"], 5), "lng": round(s["longitude"], 5),
        })
    return rows


# Aviser uden dagligvarer springes over (legetøj, skønhed, elektronik osv.). Sparer kald og plads.
_NONFOOD_CATALOG = re.compile(r"legetøj|skønhed|beauty|prosonic|trend|non-?food|julegave|elektronik|"
                              r"opskrift|magasin|spisetid|ud af huset|bolig|have|tekstil", re.I)


def fetch_catalogs(chain_key, chain):
    """Aktuelle og kommende aviser. Hvis en avis kun gælder visse butikker, hentes deres ID'er."""
    now = now_utc()
    cats = []
    for c in get_json(f"{API}/catalogs", {"dealer_ids": chain["dealer"], "limit": 50}):
        if parse_time(c["run_till"]) < now or _NONFOOD_CATALOG.search(c.get("label") or ""):
            continue
        store_ids = None
        if not c.get("all_stores", True):
            store_ids = [s["id"] for s in _paged(f"/catalogs/{c['id']}/stores", {})]
        cats.append({
            "id": c["id"], "chain": chain_key, "label": c.get("label") or "",
            "from": c["run_from"], "till": c["run_till"],
            "all_stores": bool(c.get("all_stores", True)), "store_ids": store_ids,
            "url": f"https://etilbudsavis.dk/{chain['slug']}/?publication={c['id']}",
        })
    return cats


_PER_UNIT = re.compile(r"pr\.?\s*(kg|ltr|liter|l|stk)\.?\s*(?:maks\.?\s*)?(\d+(?:[.,]\d+)?)", re.I)


_NORMAL = re.compile(r"(?:normalpris|normal pris|før-?pris|før)\s*:?\s*(\d+(?:[.,]\d{1,2})?)", re.I)


def _stated_unit_price(description):
    """Læser fx 'Pr. kg maks. 64,95' eller 'Pr. stk. 3,00' fra avisteksten."""
    m = _PER_UNIT.search(description or "")
    if not m:
        return None
    unit = {"kg": "kg", "ltr": "l", "liter": "l", "l": "l", "stk": "stk"}[m.group(1).lower()]
    return unit, float(m.group(2).replace(",", "."))


def normalize_offer(o, chain_key, catalog):
    p = o.get("pricing") or {}
    price = p.get("price")
    if price is None:
        return None
    q = o.get("quantity") or {}
    unit = ((q.get("unit") or {}).get("si") or {})
    si_sym, factor = unit.get("symbol"), unit.get("factor") or 1
    size = q.get("size") or {}
    pieces = q.get("pieces") or {}
    pcs = pieces.get("from") or 1

    u, amin, amax = None, None, None
    if si_sym in ("kg", "l") and size.get("from"):
        u = si_sym
        amin = size["from"] * factor * pcs
        amax = (size.get("to") or size["from"]) * factor * pcs
    elif si_sym == "pcs":
        u = "stk"
        amin = (size.get("from") or 1) * pcs
        amax = (size.get("to") or size.get("from") or 1) * pcs

    up_min = up_max = None
    if u and amin:
        up_min, up_max = price / amax, price / amin
    stated = _stated_unit_price(o.get("description"))
    if stated and (u is None or stated[0] == u or (u == "stk" and stated[0] in ("kg", "l"))):
        # Avisens egen pr.-pris er det mest pålidelige (typisk den højeste/"maks").
        if u != stated[0]:
            u, up_min = stated[0], None
        up_max = stated[1]
        if up_min is None or up_min > up_max:
            up_min = up_max

    pre = p.get("pre_price")
    if not pre:
        # Nogle kæder skriver "Normalpris 12.-" eller "Før 19,95" i teksten i stedet.
        m = _NORMAL.search(o.get("description") or "")
        if m:
            pre = float(m.group(1).replace(",", "."))
    p = {**p, "pre_price": pre}

    page = o.get("catalog_page")
    return {
        "id": o["id"], "chain": chain_key, "catalog": catalog["id"],
        "heading": (o.get("heading") or "").strip(),
        "desc": (o.get("description") or "").strip(),
        "price": round(float(price), 2),
        "pre_price": round(float(p["pre_price"]), 2) if p.get("pre_price") else None,
        "unit": u,
        "amount": round((amin + amax) / 2, 4) if amin else None,
        "up_min": round(up_min, 2) if up_min else None,
        "up_max": round(up_max, 2) if up_max else None,
        "from": o.get("run_from") or catalog["from"],
        "till": o.get("run_till") or catalog["till"],
        "url": catalog["url"] + (f"&page={page}" if page else ""),
        # Billedet hentes direkte fra eTilbudsavis' billedserver, når siden vises. Vi gemmer det ikke selv.
        "img": ((o.get("images") or {}).get("thumb")),
    }


def fetch_offers(chain_key, catalogs):
    rows, seen, seen_same = [], set(), {}
    for cat in catalogs:
        for o in _paged("/offers", {"catalog_ids": cat["id"]}):
            if o["id"] in seen:
                continue
            seen.add(o["id"])
            n = normalize_offer(o, chain_key, cat)
            # Samme vare kan stå i flere aviser fra samme kæde – vis den kun én gang.
            same = (n["heading"].lower(), n["price"], n["desc"].lower()) if n else None
            if n and same in seen_same:
                # Samme tilbud i en anden avis (fx én avis pr. butik): husk at det også gælder dér.
                seen_same[same]["catalogs"].append(cat["id"])
                continue
            if n:
                n["catalogs"] = [cat["id"]]
                seen_same[same] = n
                n["catalog_label"] = cat["label"]
                rows.append(n)
    return rows
