"""Open-Meteo hava durumu: 81 il merkezi, tek istekte toplu."""
from __future__ import annotations

from datetime import datetime, timezone

from collector import http, schema
from collector.provinces import PROVINCES

URL = "https://api.open-meteo.com/v1/forecast"
FIELDS = "temperature_2m,apparent_temperature,wind_speed_10m,wind_direction_10m,precipitation,weather_code"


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
        temperature = schema.as_float(current.get("temperature_2m"))
        if temperature is None:
            continue
        when = _iso(current.get("time")) or schema.iso()
        features.append(schema.point(lon, lat, {
            "place": name,
            "label": name,
            "temperature": temperature,
            "apparent": schema.as_float(current.get("apparent_temperature")),
            "wind_speed": schema.as_float(current.get("wind_speed_10m")),
            "wind_direction": schema.as_float(current.get("wind_direction_10m")),
            "precipitation": schema.as_float(current.get("precipitation")),
            "weather_code": schema.as_int(current.get("weather_code")),
            "source": "Open-Meteo",
            "updated_at": when,
            "url": "https://open-meteo.com/",
        }))

    data = schema.collection(features, source="Open-Meteo", source_url="https://open-meteo.com/")
    return {
        "data": data,
        "count": len(features),
        "note": "81 il merkezi, saatlik güncellenen model verisi",
        "source_url": "https://open-meteo.com/",
    }
