"""Open-Meteo deniz: kıyı noktalarında dalga, periyot ve deniz suyu sıcaklığı.

Anahtarsız, model tabanlı. Noktalar sabittir; saatlik veriden o anki saat
seçilir.
"""
from __future__ import annotations

from datetime import datetime, timezone

from collector import http, schema

URL = "https://marine-api.open-meteo.com/v1/marine"

COASTS = [
    ("İstanbul Boğazı", 41.12, 29.07),
    ("Marmara (Tekirdağ)", 40.97, 27.51),
    ("Çanakkale", 40.15, 26.40),
    ("İzmir Körfezi", 38.44, 27.14),
    ("Kuşadası", 37.86, 27.26),
    ("Bodrum", 37.03, 27.43),
    ("Fethiye", 36.62, 29.11),
    ("Antalya", 36.88, 30.70),
    ("Alanya", 36.54, 31.99),
    ("Mersin", 36.79, 34.63),
    ("Karataş (Adana)", 36.57, 35.38),
    ("İskenderun", 36.58, 36.17),
    ("Samsun", 41.29, 36.33),
    ("Sinop", 42.02, 35.15),
    ("Trabzon", 41.00, 39.72),
    ("Rize", 41.02, 40.52),
    ("Zonguldak", 41.45, 31.79),
]
FIELDS = "wave_height,wave_period,wave_direction,sea_surface_temperature"


def _pick_hour(times: list, now: datetime) -> int:
    """Şimdiki saate en yakın (geleceğe taşmayan) indeks."""
    if not times:
        return -1
    target = now.strftime("%Y-%m-%dT%H:00")
    index = -1
    for i, value in enumerate(times):
        if value <= target:
            index = i
        else:
            break
    return index if index >= 0 else 0


def collect() -> dict:
    payload = http.get_json(
        URL,
        params={
            "latitude": ",".join(f"{lat:.4f}" for _, lat, _ in COASTS),
            "longitude": ",".join(f"{lon:.4f}" for _, _, lon in COASTS),
            "hourly": FIELDS,
            "timezone": "UTC",
            "forecast_days": 1,
        },
        timeout=25,
    )
    if isinstance(payload, dict):
        payload = [payload]
    if not isinstance(payload, list):
        raise RuntimeError("Open-Meteo Marine beklenmeyen yanıt")

    now = datetime.now(timezone.utc)
    features = []
    for (name, lat, lon), item in zip(COASTS, payload):
        hourly = (item or {}).get("hourly") or {}
        times = hourly.get("time") or []
        idx = _pick_hour(times, now)
        if idx < 0:
            continue
        wave = schema.as_float((hourly.get("wave_height") or [None])[idx] if idx < len(hourly.get("wave_height") or []) else None)
        if wave is None:
            continue
        when = times[idx] if idx < len(times) else None
        if when and len(when) == 16:
            when += ":00Z"
        features.append(schema.point(lon, lat, {
            "place": name,
            "label": name,
            "wave_height": wave,
            "wave_period": schema.as_float((hourly.get("wave_period") or [None])[idx] if idx < len(hourly.get("wave_period") or []) else None),
            "wave_direction": schema.as_float((hourly.get("wave_direction") or [None])[idx] if idx < len(hourly.get("wave_direction") or []) else None),
            "sea_temp": schema.as_float((hourly.get("sea_surface_temperature") or [None])[idx] if idx < len(hourly.get("sea_surface_temperature") or []) else None),
            "time": when,
            "source": "Open-Meteo Marine",
            "updated_at": schema.iso(),
            "url": "https://open-meteo.com/en/docs/marine-weather-api",
        }))

    if not features:
        raise RuntimeError("Deniz verisi boş döndü")
    data = schema.collection(features, source="Open-Meteo Marine",
                             source_url="https://open-meteo.com/en/docs/marine-weather-api")
    return {
        "data": data,
        "count": len(features),
        "note": f"{len(features)} kıyı noktası, saatlik model verisi",
        "source_url": "https://open-meteo.com/en/docs/marine-weather-api",
    }
