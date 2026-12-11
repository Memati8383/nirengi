"""Open-Meteo hava kalitesi: 81 il merkezi, tek istekte toplu."""
from __future__ import annotations

from datetime import datetime, timezone

from collector import http, schema
from collector.provinces import PROVINCES

URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
FIELDS = "pm10,pm2_5,european_aqi"


def _iso(value: str | None) -> str | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", ""))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return schema.iso(dt)


def collect() -> dict:
    payload = http.get_json(
        URL,
        params={
            "latitude": ",".join(f"{lat:.4f}" for _, lat, _ in PROVINCES),
            "longitude": ",".join(f"{lon:.4f}" for _, _, lon in PROVINCES),
            "current": FIELDS,
            "timezone": "UTC",
        },
        timeout=25,
    )
    if isinstance(payload, dict):
        payload = [payload]
    if not isinstance(payload, list):
        raise RuntimeError("Open-Meteo beklenmeyen yanıt")

    features = []
    for (name, lat, lon), item in zip(PROVINCES, payload):
        current = (item or {}).get("current") or {}
        aqi = schema.as_float(current.get("european_aqi"))
        if aqi is None:
            continue
        features.append(schema.point(lon, lat, {
            "place": name,
            "label": name,
            "aqi": aqi,
            "pm10": schema.as_float(current.get("pm10")),
            "pm2_5": schema.as_float(current.get("pm2_5")),
            "source": "Open-Meteo Air Quality",
            "updated_at": _iso(current.get("time")) or schema.iso(),
            "url": "https://open-meteo.com/en/docs/air-quality-api",
        }))

    if not features:
        raise RuntimeError("hava kalitesi boş")

    data = schema.collection(features, source="Open-Meteo Air Quality", source_url="https://open-meteo.com/")
    return {
        "data": data,
        "count": len(features),
        "note": "Avrupa AQI, 81 il merkezi",
        "source_url": "https://open-meteo.com/en/docs/air-quality-api",
    }
