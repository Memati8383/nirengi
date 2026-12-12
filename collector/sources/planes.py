"""adsb.lol uçak arşivi, yedek olarak OpenSky.

Tarayıcı CORS başlığı alamadığı için uçak konumları Actions içinde toplanır.
Bu dosya 15 dakikalık arşivdir; arayüz bunu "arşiv" olarak etiketler ve
her uçağın görülme yaşını popup'ta gösterir.

adsb.lol tamamen düşerse anahtarsız OpenSky anonim uç noktası denenir.
Merkezlerin çoğu yanıt vermezse yedek daha erken devreye girer; yedek de
yoksa main.py son iyi dosyayı silmez.
"""
from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone

from collector import http, schema

URL = "https://api.adsb.lol/v2/point/{lat}/{lon}/{radius}"
CENTERS = [
    ("İstanbul", 41.01, 28.97),
    ("Ankara", 39.93, 32.86),
    ("İzmir", 38.42, 27.14),
    ("Antalya", 36.90, 30.71),
    ("Adana", 37.00, 35.32),
    ("Trabzon", 41.00, 39.72),
    ("Diyarbakır", 37.91, 40.24),
    ("Van", 38.49, 43.38),
    ("Bodrum", 37.03, 27.43),
    ("Gaziantep", 37.07, 37.38),
]
RADIUS_NM = 180
# adsb.lol tamamen düşükken 10 merkez x 15 sn x 2 deneme koşuyu uzatmasın.
ADSB_BUDGET_SECONDS = 75

OPENSKY_URL = "https://opensky-network.org/api/states/all"
OPENSKY_BBOX = {"lamin": 35.8, "lomin": 25.6, "lamax": 42.3, "lomax": 44.8}


def _adsb_seen(errors: list[str]) -> dict:
    seen = {}
    deadline = time.monotonic() + ADSB_BUDGET_SECONDS
    for name, lat, lon in CENTERS:
        remaining = deadline - time.monotonic()
        if remaining <= 2:
            errors.append("adsb.lol: süre bütçesi doldu")
            break
        try:
            payload = http.get_json(
                URL.format(lat=f"{lat:.3f}", lon=f"{lon:.3f}", radius=RADIUS_NM),
                timeout=int(min(15, max(3, remaining))),
                retries=1,
            )
        except Exception as exc:  # noqa: BLE001 - tek merkez düşerse diğerleri sürer
            errors.append(f"{name}: {exc}")
            continue
        for aircraft in payload.get("ac") or []:
            hex_code = str(aircraft.get("hex") or "").lower()
            if not hex_code:
                continue
            seen_pos = schema.as_float(aircraft.get("seen_pos"), 0) or 0
            old = seen.get(hex_code)
            if old is None or seen_pos < old[0]:
                seen[hex_code] = (seen_pos, aircraft)
    return seen


def _opensky_seen() -> dict:
    """OpenSky states_all: [icao24, callsign, ülke, zaman, temas, boylam, enlem, ...]."""
    payload = http.get_json(OPENSKY_URL, params=OPENSKY_BBOX, timeout=25)
    seen = {}
    for state in payload.get("states") or []:
        if not isinstance(state, list) or len(state) < 17:
            continue
        hex_code = str(state[0] or "").lower()
        lon, lat = schema.as_float(state[5]), schema.as_float(state[6])
        altitude = schema.as_float(state[7])
        if not hex_code or lon is None or lat is None or altitude is None or state[8] is True:
            continue  # yerdeki veya konumu bilinmeyen kayıtlar haritaya girmez
        contacted = schema.as_float(state[4]) or 0
        seen_pos = max(0.0, datetime.now(timezone.utc).timestamp() - contacted)
        seen[hex_code] = (seen_pos, {
            "hex": hex_code,
            "flight": str(state[1] or "").strip(),
            "lat": lat,
            "lon": lon,
            "alt_baro": altitude,
            "gs": schema.as_float(state[9]),
            "track": schema.as_float(state[10]),
            "squawk": state[14],
            "seen_at": schema.iso(datetime.fromtimestamp(contacted, tz=timezone.utc))
            if contacted else None,
        })
    return seen


def collect() -> dict:
    cached_at = schema.iso()
    errors: list[str] = []
    seen = _adsb_seen(errors)
    source = "adsb.lol"
    source_url = "https://adsb.lol/"

    # Merkezlerin yarısından fazlası düştüyse kısmi sonuçla yetinme; yedeği
    # dene. Yedek de düşerse elimizdeki kısmi veri yine yayınlanır.
    partial = bool(seen) and len(errors) >= max(1, len(CENTERS) // 2)
    if not seen or partial:
        try:
            fallback = _opensky_seen()
            if fallback:
                seen = fallback
                source = "OpenSky"
                source_url = "https://opensky-network.org/"
        except Exception as exc:  # noqa: BLE001 - yedeğin de düşmesi normal hata yoludur
            errors.append(f"OpenSky: {exc}")

    if not seen:
        raise RuntimeError("uçak verisi alınamadı: " + "; ".join(errors[:3]))

    features = []
    now = datetime.now(timezone.utc)
    for seen_pos, aircraft in seen.values():
        lat = schema.as_float(aircraft.get("lat"))
        lon = schema.as_float(aircraft.get("lon"))
        altitude = schema.as_float(aircraft.get("alt_baro"))
        if lat is None or lon is None or altitude is None:
            continue
        callsign = str(aircraft.get("flight") or "").strip() or None
        registration = str(aircraft.get("r") or "").strip() or None
        hex_code = str(aircraft.get("hex") or "").lower()
        features.append(schema.point(lon, lat, {
            "hex": hex_code,
            "label": callsign or registration or hex_code,
            "callsign": callsign,
            "registration": registration,
            "type": str(aircraft.get("t") or "").strip() or None,
            "altitude": altitude,
            "speed": schema.as_float(aircraft.get("gs")),
            "track": schema.as_float(aircraft.get("track")),
            "squawk": str(aircraft.get("squawk") or "").strip() or None,
            "seen_at": aircraft.get("seen_at") or schema.iso(now - timedelta(seconds=seen_pos)),
            "updated_at": cached_at,
            "source": source,
            "url": source_url,
        }))

    features.sort(key=lambda f: f["properties"]["callsign"] or "zzz")
    data = schema.collection(
        features,
        source=source,
        cached_at=cached_at,
        note="15 dakikalık arşiv; tarayıcıda canlı çekim CORS nedeniyle kapalı",
        stale_seconds=1800,
    )
    note = None
    if source == "OpenSky":
        note = "adsb.lol yedeği: OpenSky kullanıldı"
    elif errors:
        note = f"{len(errors)} merkez alınamadı; diğerleri kullanıldı"
    return {
        "data": data,
        "count": len(features),
        "note": note,
        "source_url": source_url,
    }
