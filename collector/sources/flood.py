"""Open-Meteo sel: model tabanlı nehir debisi, anahtarsız.

Resmî uyarı değildir; yalnızca model çıktısıdır. Noktalar büyük nehirlerin
yakınında sabittir, günlük 7 günlük tahmin çekilir.
"""
from __future__ import annotations

from collector import http, schema

URL = "https://flood-api.open-meteo.com/v1/flood"

RIVERS = [
    ("Kızılırmak (Bafra)", 41.57, 35.90),
    ("Yeşilırmak (Çarşamba)", 41.20, 36.72),
    ("Sakarya (Adapazarı)", 40.78, 30.40),
    ("Susurluk", 40.20, 28.15),
    ("Meriç (Edirne)", 41.68, 26.55),
    ("Büyük Menderes (Aydın)", 37.85, 27.84),
    ("Seyhan (Adana)", 36.99, 35.33),
    ("Ceyhan", 36.95, 35.80),
    ("Fırat (Birecik)", 37.03, 37.98),
    ("Dicle (Diyarbakır)", 37.91, 40.23),
    ("Aras (Iğdır)", 39.92, 44.05),
    ("Çoruh (Artvin)", 41.18, 41.82),
]


def collect() -> dict:
    payload = http.get_json(
        URL,
        params={
            "latitude": ",".join(f"{lat:.4f}" for _, lat, _ in RIVERS),
            "longitude": ",".join(f"{lon:.4f}" for _, _, lon in RIVERS),
            "daily": "river_discharge",
            "forecast_days": 7,
            "timezone": "UTC",
        },
        timeout=25,
    )
    if isinstance(payload, dict):
        payload = [payload]
    if not isinstance(payload, list):
        raise RuntimeError("Open-Meteo Flood beklenmeyen yanıt")

    features = []
    for (name, lat, lon), item in zip(RIVERS, payload):
        daily = (item or {}).get("daily") or {}
        values = daily.get("river_discharge") or []
        dates = daily.get("time") or []
        series = [(dates[i] if i < len(dates) else None, schema.as_float(values[i]))
                  for i in range(len(values))]
        series = [(d, v) for d, v in series if v is not None]
        if not series:
            continue
        today = series[0]
        peak = max(series, key=lambda pair: pair[1])
        features.append(schema.point(lon, lat, {
            "place": name,
            "label": name,
            "discharge": today[1],
            "peak": peak[1],
            "peak_date": peak[0],
            "time": today[0],
            "source": "Open-Meteo Flood (model)",
            "updated_at": schema.iso(),
            "url": "https://open-meteo.com/en/docs/flood-api",
        }))

    if not features:
        raise RuntimeError("Sel verisi boş döndü")
    data = schema.collection(features, source="Open-Meteo Flood",
                             source_url="https://open-meteo.com/en/docs/flood-api")
    return {
        "data": data,
        "count": len(features),
        "note": f"{len(features)} nehir noktası, model debisi; resmî uyarı değildir",
        "source_url": "https://open-meteo.com/en/docs/flood-api",
    }
