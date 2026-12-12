"""CelesTrak TLE arşivi; CelesTrak düşerse SatNOGS yedeği.

Tarayıcı TLE'yi canlı çeker; bu dosya yedektir. Yedek yalnızca istasyon
grubunun sabit NORAD kimliklerini alır, böylece tarayıcıya binlerce kayıt
gitmez.
"""
from __future__ import annotations

from collector import http, schema

URL = "https://celestrak.org/NORAD/elements/gp.php"
PARAMS = {"GROUP": "stations", "FORMAT": "tle"}

SATNOGS_URL = "https://db.satnogs.org/api/tle/"
# ISS (Zarya), ISS (Nauka), CSS (Tianhe-1). CelesTrak istasyon grubunun
# anahtarsız erişilebilen çekirdeği.
STATION_NORAD = {"25544", "49044", "48274"}


def parse_tle(text: str) -> list[dict]:
    lines = [line.rstrip() for line in text.splitlines()]
    satellites = []
    for index in range(1, len(lines) - 1):
        line1, line2 = lines[index].strip(), lines[index + 1].strip()
        if line1.startswith("1 ") and line2.startswith("2 "):
            name = lines[index - 1].strip() or "uydu"
            satellites.append({"name": name, "line1": line1, "line2": line2})
    return satellites


def _satnogs() -> list[dict]:
    rows = http.get_json(SATNOGS_URL, params={"format": "json"}, timeout=45)
    satellites = []
    for row in rows if isinstance(rows, list) else []:
        if str(row.get("norad_cat_id") or "") not in STATION_NORAD:
            continue
        name = (row.get("tle0") or "").strip()
        if name.startswith("0 "):
            name = name[2:].strip()
        line1 = (row.get("tle1") or "").strip()
        line2 = (row.get("tle2") or "").strip()
        if name and line1.startswith("1 ") and line2.startswith("2 "):
            satellites.append({"name": name, "line1": line1, "line2": line2})
    if not satellites:
        raise RuntimeError("SatNOGS yedek listesi boş")
    return satellites


def collect() -> dict:
    source = "CelesTrak"
    try:
        text = http.get_text(URL, params=PARAMS, timeout=20, retries=1)
        satellites = parse_tle(text)
        if not satellites:
            raise RuntimeError("TLE listesi boş")
    except Exception:  # noqa: BLE001 - CelesTrak düşerse yedeğe geç
        satellites = _satnogs()
        source = "SatNOGS"

    data = {
        "updated_at": schema.iso(),
        "source": source,
        "note": "stations grubu; tarayıcı canlı TLE çekemezse kullanılır",
        "satellites": satellites,
    }
    return {
        "data": data,
        "count": len(satellites),
        "note": f"{len(satellites)} uydu TLE" + (" · SatNOGS yedeği" if source == "SatNOGS" else ""),
        "source_url": "https://celestrak.org/NORAD/elements/" if source == "CelesTrak"
        else "https://db.satnogs.org/",
    }
