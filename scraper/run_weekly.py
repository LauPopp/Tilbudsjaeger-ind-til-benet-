"""Ugentlig kørsel: hent -> vurder -> skriv data til hjemmesiden.

Kør lokalt:   python scraper/run_weekly.py
Kun vurdering igen (uden at hente nyt):   python scraper/run_weekly.py --reuse
GitHub Actions kører den samme fil hver uge.
"""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from chains import CHAINS, enabled_chains  # noqa: E402
from common import DATA, SITE_DATA, now_utc, parse_time, read_json, week_id, write_json  # noqa: E402
from evaluate import evaluate  # noqa: E402
from fetch_rema_prices import fetch_rema_products  # noqa: E402
from fetch_tjek import fetch_catalogs, fetch_offers  # noqa: E402
from meals import build_recipes, build_trends  # noqa: E402
from postcodes import all_stores, build_postcodes  # noqa: E402

HIST_OFFERS = DATA / "history" / "offers"
HIST_REMA = DATA / "history" / "rema"
HIST_KEEP = ("id", "chain", "heading", "price", "pre_price", "unit", "amount", "up_min", "up_max", "from", "till")


def main():
    week = week_id()
    chains = enabled_chains()
    print(f"Uge {week}. Kæder: {', '.join(c['name'] for c in chains.values())}")

    print("1/5 Butikker og postnumre ...")
    stores_all = all_stores()
    postcodes = build_postcodes(stores_all)
    stores = [s for s in stores_all if s["chain"] in chains]

    reuse = "--reuse" in sys.argv
    cache = DATA / "latest_fetch.json"
    print("2/5 Tilbudsaviser og tilbud ...")
    catalogs, offers = [], []
    if reuse:
        c = read_json(cache)
        catalogs, offers = c["catalogs"], c["offers"]
        print(f"  genbruger {len(offers)} tilbud fra sidste hentning")
    for key, chain in ({} if reuse else chains).items():
        cats = fetch_catalogs(key, chain)
        offs = fetch_offers(key, cats)
        print(f"  {chain['name']}: {len(cats)} aviser, {len(offs)} tilbud")
        catalogs += cats
        offers += offs
    if not offers:
        raise SystemExit("Ingen tilbud hentet – stopper, så siden ikke bliver tom.")
    write_json(cache, {"catalogs": catalogs, "offers": offers}, compact=True)

    print("3/5 Normalpriser (Rema 1000 webshop) ...")
    try:
        if reuse:
            raise RuntimeError("--reuse: genbruger sidste hentede normalpriser")
        rema = fetch_rema_products()
        write_json(HIST_REMA / f"{week}.json",
                   [[p["id"], p["name"], p["underline"], p["dept"], p["price"], p["cu"], p["cup"], p["campaign_price"]]
                    for p in rema], compact=True)
    except Exception as e:  # siden skal stadig opdateres, selvom én kilde fejler
        print(f"  Rema-priser ikke hentet ({e}). Bruger sidste gemte.")
        rema = _last_rema()
    print(f"  {len(rema)} varer med normalpris")

    print("4/5 Vurderer tilbud ...")
    history = [read_json(p) for p in sorted(HIST_OFFERS.glob("*.json")) if p.stem != week]
    evaluated = evaluate(offers, rema, history)
    write_json(HIST_OFFERS / f"{week}.json", [{k: o.get(k) for k in HIST_KEEP} for o in offers], compact=True)

    print("5/5 Skriver data til hjemmesiden ...")
    now = now_utc()
    # Non-food (tøj, legetøj, pynt ...) vises ikke – siden handler om dagligvarer.
    site_offers = _site_offers([o for o in evaluated if parse_time(o["till"]) > now and o["cat"] != "Non-food"],
                               catalogs)
    used_cats = {c for o in evaluated for c in (o.get("catalogs") or [o["catalog"]])}
    write_json(SITE_DATA / "offers.json", site_offers, compact=True)
    # Billed-links i en separat fil, så tilbuddene vises hurtigt, og billederne kommer lige efter.
    shown_ids = {o["id"] for o in site_offers}
    # Fælles start på billed-links skrives kun én gang (mindre fil).
    prefix = "https://image-transformer-api.tjek.com/?u="
    write_json(SITE_DATA / "images.json",
               {"_p": prefix, **{o["id"]: o["img"].replace(prefix, "", 1) for o in evaluated if o["id"] in shown_ids and o.get("img")}},
               compact=True)
    write_json(SITE_DATA / "catalogs.json",
               [{"id": c["id"], "c": c["chain"], "l": c["label"], "f": c["from"], "t": c["till"],
                 "all": c["all_stores"], "s": c["store_ids"], "u": c["url"]} for c in catalogs if c["id"] in used_cats],
               compact=True)
    write_json(SITE_DATA / "stores.json",
               [[s["id"], s["chain"], s["name"], s["street"], s["zip"], s["city"], s["lat"], s["lng"]] for s in stores],
               compact=True)
    write_json(SITE_DATA / "postcodes.json", postcodes, compact=True)
    # Madplan og pristrends
    write_json(SITE_DATA / "recipes.json", build_recipes(rema), compact=True)
    write_json(SITE_DATA / "trends.json",
               build_trends(sorted(HIST_OFFERS.glob("*.json")), sorted(HIST_REMA.glob("*.json"))), compact=True)
    write_json(SITE_DATA / "meta.json", {
        "updated": now.isoformat(timespec="minutes"), "week": week,
        "chains": {k: {"name": v["name"], "color": v["color"]} for k, v in CHAINS.items() if k in chains},
        "history_weeks": len(history) + 1,
        "counts": {k: sum(1 for o in site_offers if o["c"] == k) for k in chains},
    })
    labels = {}
    for o in site_offers:
        labels[o["lb"]] = labels.get(o["lb"], 0) + 1
    print(f"Færdig: {len(site_offers)} tilbud. Mærker: {labels}")


def _last_rema():
    files = sorted(HIST_REMA.glob("*.json"))
    if not files:
        return []
    return [{"id": r[0], "name": r[1], "underline": r[2], "dept": r[3], "price": r[4], "cu": r[5], "cup": r[6],
             "campaign_price": r[7]} for r in read_json(files[-1])]


def _r(x):
    return None if x is None else round(x, 2)


def _site_offers(offers, catalogs):
    """Korte nøgler og ingen gentagelser holder filen lille (hurtig på mobildata).
    app.js pakker det ud igen (se unpack() dér)."""
    cats = {c["id"]: c for c in catalogs}
    index = {o["id"]: i for i, o in enumerate(offers)}
    out = []
    for o in offers:
        cat = cats[o["catalog"]]
        b, refs = o["basis"], o["refs"]
        m = refs.get("market")
        page = re.search(r"[?&]page=(\d+)", o["url"])
        d = {
            "id": o["id"], "c": o["chain"], "k": o.get("catalogs") or [o["catalog"]],
            "h": o["heading"], "d": o["desc"][:110], "p": o["price"], "pp": o["pre_price"],
            "u": o["unit"], "a": _r(o["amount"]), "u1": o["up_min"], "u2": o["up_max"],
            # Gyldighed og link arves fra avisen, medmindre tilbuddet har sine egne.
            "f": o["from"] if o["from"] != cat["from"] else None,
            "t": o["till"] if o["till"] != cat["till"] else None,
            "pg": int(page.group(1)) if page else None,
            "cat": o["cat"], "lb": o["label"],
            "b": {"k": b["kind"], "pct": round(b["pct"], 3), "kr": _r(b["kr"])} if b else None,
            "m": {"n": m["name"], "s": m["under"], "up": m["up"], "un": m["unit"],
                  "cf": round(m["conf"] * 100), "ok": 1 if m["basis"] else 0} if m else None,
            "hi": refs.get("hist"), "lo": refs.get("low"),
            "n": o["notes"] or None,
            "alt": [[index[i], round(s * 100)] for i, s in o["alts"] if i in index] or None,
            "fx": 1 if o["fixed"] else None,
        }
        out.append({k: v for k, v in d.items() if v is not None})
    return out


if __name__ == "__main__":
    main()
