"""USGS deprem yedeği. AFAD erişilemezse aynı şemada GeoJSON üretir."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from collector import http, schema

URL = "https://earthquake.usgs.gov/fdsnws/event/1/query"
BBOX = {"minlatitude": 35.8, "maxlatitude": 42.2, "minlongitude": 25.6, "maxlongitude": 44.8}


def collect(days: int = 2) -> dict:
    end = schema.now_utc()
    start = end - timedelta(days=days)
    payload = http.get_json(
        URL,
        params={
            "format": "geojson",
            "starttime": start.strftime("%Y-%m-%dT%H:%M:%S"),
            "endtime": end.strftime("%Y-%m-%dT%H:%M:%S"),
            "limit": 500,
            "orderby": "time",
            **BBOX,
        },
        timeout=20,
    )

    features = []
    for raw in payload.get("features", []) or []:
        props = raw.get("properties") or {}
        geom = raw.get("geometry") or {}
        coords = geom.get("coordinates") or []
        if len(coords) < 2:
            continue
        lon, lat = schema.as_float(coords[0]), schema.as_float(coords[1])
        magnitude = schema.as_float(props.get("mag"))
        epoch = props.get("time")
        if lon is None or lat is None or magnitude is None or not isinstance(epoch, (int, float)):
            continue
        when = datetime.fromtimestamp(epoch / 1000.0, tz=timezone.utc)
        place = (props.get("place") or "Türkiye").strip()
        features.append(schema.point(lon, lat, {
            "id": f"usgs-{props.get('ids') or props.get('code') or epoch}",
            "magnitude": magnitude,
            "depth": schema.as_float(coords[2]) if len(coords) > 2 else None,
            "place": place,
            "label": place,
            "province": None,
            "district": None,
            "time": schema.iso(when),
            "source": "USGS",
            "updated_at": schema.iso(),
            "url": props.get("url") or "https://earthquake.usgs.gov/earthquakes/map/",
        }))

    features.sort(key=lambda f: f["properties"]["time"], reverse=True)
    data = schema.collection(features, source="USGS", source_url="https://earthquake.usgs.gov/")
    return {
        "data": data,
        "count": len(features),
        "note": "AFAD yedeği: USGS",
        "source_url": "https://earthquake.usgs.gov/",
    }
