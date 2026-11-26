"""Kæderne. 'dealer' er kædens ID hos Tjek/eTilbudsavis.

Sæt enabled=True for at tage en kæde med i den ugentlige opdatering.
'slug' bruges til links til eTilbudsavis (https://etilbudsavis.dk/<slug>/).
"""

CHAINS = {
    "netto":        {"name": "Netto",          "dealer": "9ba51",  "slug": "Netto",        "color": "#FFD950", "enabled": True},
    "foetex":       {"name": "Føtex",          "dealer": "bdf5A",  "slug": "fotex",        "color": "#0A3A78", "enabled": True},
    "bilka":        {"name": "Bilka",          "dealer": "93f13",  "slug": "Bilka",        "color": "#00A3E0", "enabled": True},
    "rema":         {"name": "Rema 1000",      "dealer": "11deC",  "slug": "REMA-1000",    "color": "#002D72", "enabled": True},
    "lidl":         {"name": "Lidl",           "dealer": "71c90",  "slug": "Lidl",         "color": "#0050AA", "enabled": True},
    "coop365":      {"name": "Coop 365",       "dealer": "DWZE1w", "slug": "365discount",  "color": "#00A650", "enabled": True},
    "kvickly":      {"name": "Kvickly",        "dealer": "c1edq",  "slug": "Kvickly",      "color": "#E30613", "enabled": True},
    "superbrugsen": {"name": "SuperBrugsen",   "dealer": "0b1e8",  "slug": "SuperBrugsen", "color": "#E2001A", "enabled": True},
    "brugsen":      {"name": "Dagli'Brugsen",  "dealer": "d311fg", "slug": "Brugsen",      "color": "#D6001C", "enabled": True},
    "meny":         {"name": "Meny",           "dealer": "267e1m", "slug": "MENY",         "color": "#C8102E", "enabled": True},
    "spar":         {"name": "Spar",           "dealer": "88ddE",  "slug": "SPAR",         "color": "#00843D", "enabled": True},
    "lovbjerg":     {"name": "Løvbjerg",       "dealer": "65caN",  "slug": "Lovbjerg",     "color": "#E4002B", "enabled": True},
    "minkobmand":   {"name": "Min Købmand",    "dealer": "603dfL", "slug": "Min-Kobmand",  "color": "#E2231A", "enabled": True},
    # Ny i 2026 (Dagrofa købte kæden i juli 2026). Kan slås til, hvis ønsket.
    "abc":          {"name": "ABC Lavpris",    "dealer": "70d42L", "slug": "ABC-Lavpris",  "color": "#FFCC00", "enabled": True},
}


def enabled_chains():
    return {k: v for k, v in CHAINS.items() if v["enabled"]}
