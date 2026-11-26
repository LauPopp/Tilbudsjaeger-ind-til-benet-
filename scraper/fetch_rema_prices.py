"""Henter normalpriser fra Rema 1000's webshop (shop.rema1000.dk, robots.txt tillader det).

Bruges som 'normalpris i markedet' for alle kæder, og som Rema's egen normalpris.
Vi gemmer kun navn, pris, sammenligningspris og afdeling – aldrig billeder.
"""
from common import get_json

API = "https://api.digital.rema1000.dk/api/v3"

# Rema-afdeling -> vores kategori
DEPT_CATEGORY = {
    10: "Brød & bager", 20: "Frugt & grønt", 30: "Kød & fisk", 40: "Køl & pålæg",
    50: "Frost", 60: "Mejeri & ost", 70: "Mejeri & ost", 80: "Kolonial", 90: "Drikkevarer",
    100: "Husholdning", 110: "Baby", 120: "Personlig pleje", 130: "Slik & snacks",
    140: "Slik & snacks", 160: "Køl & pålæg",
}

UNIT_MAP = {"kg": "kg", "ltr": "l", "l": "l", "liter": "l", "stk": "stk"}


def fetch_rema_products():
    rows = []
    for dept in get_json(f"{API}/departments")["data"]:
        page, last = 1, 1
        while page <= last:
            res = get_json(f"{API}/departments/{dept['id']}/products", {"page": page, "per_page": 100})
            last = res.get("meta", {}).get("pagination", {}).get("last_page", 1)
            for p in res.get("data", []):
                prices = p.get("prices") or []
                normal = next((x for x in prices if not x.get("is_campaign")), None)
                campaign = next((x for x in prices if x.get("is_campaign")), None)
                if not normal:
                    continue
                rows.append({
                    "id": p["id"],
                    "name": p.get("name", ""),
                    "underline": p.get("underline", ""),
                    "dept": dept["id"],
                    "price": normal["price"],
                    "cu": UNIT_MAP.get((normal.get("compare_unit") or "").lower()),
                    "cup": normal.get("compare_unit_price"),
                    "campaign_price": campaign["price"] if campaign else None,
                })
            page += 1
    return rows
