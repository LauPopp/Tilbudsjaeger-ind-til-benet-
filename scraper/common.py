"""Fælles hjælpefunktioner: stier, rolig HTTP-klient, uge-id og JSON-filer."""
import datetime as dt
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"                 # rå historik (gemmes i repoet)
SITE_DATA = ROOT / "docs" / "data"   # det hjemmesiden læser

USER_AGENT = "Tilbudsjagt/1.0 (privat, ikke-kommerciel tilbudsoversigt; 1 kald/sek)"
PAUSE_SECONDS = 1.0                  # roligt tempo mellem kald

_last_call = 0.0


def get_json(url, params=None, retries=3):
    """Henter JSON med pause mellem kald og få genforsøg ved fejl."""
    global _last_call
    if params:
        url = url + ("&" if "?" in url else "?") + urllib.parse.urlencode(params)
    for attempt in range(1, retries + 1):
        wait = PAUSE_SECONDS - (time.time() - _last_call)
        if wait > 0:
            time.sleep(wait)
        _last_call = time.time()
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=40) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt < retries:
                time.sleep(10 * attempt)
                continue
            raise
        except urllib.error.URLError:
            if attempt < retries:
                time.sleep(10 * attempt)
                continue
            raise


def now_utc():
    return dt.datetime.now(dt.timezone.utc)


def week_id(day=None):
    """ISO-uge som '2026-W48'."""
    day = day or now_utc().date()
    y, w, _ = day.isocalendar()
    return f"{y}-W{w:02d}"


def parse_time(s):
    """Tjek-tid '2026-11-27T22:59:59+0000' -> datetime."""
    return dt.datetime.strptime(s, "%Y-%m-%dT%H:%M:%S%z")


def read_json(path, default=None):
    path = Path(path)
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, obj, compact=False):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    else:
        text = json.dumps(obj, ensure_ascii=False, indent=1)
    path.write_text(text, encoding="utf-8")
