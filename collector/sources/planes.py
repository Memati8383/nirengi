"""adsb.lol uçak arşivi.

Tarayıcı CORS başlığı alamadığı için uçak konumları Actions içinde toplanır.
Bu dosya 15 dakikalık arşivdir; arayüz bunu "arşiv" olarak etiketler ve
her uçağın görülme yaşını popup'ta gösterir.
"""
from __future__ import annotations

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


def collect() -> dict:
    cached_at = schema.iso()
    seen = {}
    errors = []

    for name, lat, lon in CENTERS:
        try:
            payload = http.get_json(URL.format(lat=f"{lat:.3f}", lon=f"{lon:.3f}", radius=RADIUS_NM),
                                    timeout=15)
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

    if not seen:
        raise RuntimeError("uçak verisi alınamadı: " + "; ".join(errors[:3]))

    features = []
    now = datetime.now(timezone.utc)
    for seen_pos, aircraft in seen.values():
        lat = schema.as_float(aircraft.get("lat"))
        lon = schema.as_float(aircraft.get("lon"))
        altitude = schema.as_float(aircraft.get("alt_baro"))
        if lat is None or lon is None or altitude is None:
            continue  # yerdeki veya konumu bilinmeyen kayıtlar haritaya girmez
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
            "seen_at": schema.iso(now - timedelta(seconds=seen_pos)),
            "updated_at": cached_at,
            "source": "adsb.lol",
            "url": "https://globe.adsb.lol/",
        }))

    features.sort(key=lambda f: f["properties"]["callsign"] or "zzz")
    data = schema.collection(
        features,
        source="adsb.lol",
        cached_at=cached_at,
        note="15 dakikalık arşiv; tarayıcıda canlı çekim CORS nedeniyle kapalı",
        stale_seconds=1800,
    )
    note = None
    if errors:
        note = f"{len(errors)} merkez alınamadı; diğerleri kullanıldı"
    return {
        "data": data,
        "count": len(features),
        "note": note,
        "source_url": "https://adsb.lol/",
    }
