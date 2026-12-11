"""CelesTrak TLE arşivi. Tarayıcı TLE'yi canlı çeker; bu dosya yedektir."""
from __future__ import annotations

from collector import http, schema

URL = "https://celestrak.org/NORAD/elements/gp.php"
PARAMS = {"GROUP": "stations", "FORMAT": "tle"}


def parse_tle(text: str) -> list[dict]:
    lines = [line.rstrip() for line in text.splitlines()]
    satellites = []
    for index in range(1, len(lines) - 1):
        line1, line2 = lines[index].strip(), lines[index + 1].strip()
        if line1.startswith("1 ") and line2.startswith("2 "):
            name = lines[index - 1].strip() or "uydu"
            satellites.append({"name": name, "line1": line1, "line2": line2})
    return satellites


def collect() -> dict:
    text = http.get_text(URL, params=PARAMS, timeout=20)
    satellites = parse_tle(text)
    if not satellites:
        raise RuntimeError("TLE listesi boş")

    data = {
        "updated_at": schema.iso(),
        "source": "CelesTrak",
        "note": "stations grubu; tarayıcı canlı TLE çekemezse kullanılır",
        "satellites": satellites,
    }
    return {
        "data": data,
        "count": len(satellites),
        "note": f"{len(satellites)} uydu TLE",
        "source_url": "https://celestrak.org/NORAD/elements/",
    }
