"""Postnummer -> omtrentlig placering, så brugeren kan skrive sit postnummer.

Opslaget sker i browseren mod en lille fil på selve siden – intet sendes ud.
Placeringen er gennemsnittet af alle supermarkeder (alle kæder) i postnummeret.
DAWA (Dataforsyningen) er lukket (svarer 410), så vi bygger tabellen selv.
"""
import datetime as dt

from chains import CHAINS
from common import DATA, read_json, write_json
from fetch_tjek import fetch_stores

CACHE = DATA / "stores_all.json"
MAX_AGE_DAYS = 28


def all_stores(force=False):
    cache = read_json(CACHE)
    if cache and not force:
        age = dt.date.today() - dt.date.fromisoformat(cache["fetched"])
        if age.days < MAX_AGE_DAYS:
            return cache["stores"]
    stores = []
    for key, chain in CHAINS.items():
        print(f"  butikker: {chain['name']} ...")
        stores.extend(fetch_stores(key, chain))
    write_json(CACHE, {"fetched": dt.date.today().isoformat(), "stores": stores}, compact=True)
    return stores


def build_postcodes(stores):
    acc = {}
    for s in stores:
        z = (s.get("zip") or "").strip()
        if not (len(z) == 4 and z.isdigit()):
            continue
        a = acc.setdefault(z, {"lat": 0.0, "lng": 0.0, "n": 0, "city": s.get("city", "")})
        a["lat"] += s["lat"]
        a["lng"] += s["lng"]
        a["n"] += 1
    return {z: [round(a["lat"] / a["n"], 4), round(a["lng"] / a["n"], 4), a["city"]]
            for z, a in sorted(acc.items())}
