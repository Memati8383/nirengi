"""EMSC depremleri: Avrupa-Akdeniz sismik portalı, anahtarsız.

AFAD'ın bölgesel tamamlayıcısıdır; son 7 gün, M>=2.0, Türkiye kutusu.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from collector import http, schema

URL = "https://www.seismicportal.eu/fdsnws/event/1/query"
BBOX = (25.5, 35.5, 45.0, 42.5)


def collect(days: int = 7, min_magnitude: float = 2.0) -> dict:
    end = datetime.now(timezone.utc)
    start = end - timedelta(days=days)
    payload = http.get_json(
        URL,
        params={
            "format": "json",
            "start": start.strftime("%Y-%m-%d"),
            "minmagnitude": f"{min_magnitude:.1f}",
            "minlatitude": BBOX[1],
            "maxlatitude": BBOX[3],
            "minlongitude": BBOX[0],
            "maxlongitude": BBOX[2],
            "limit": 500,
        },
        timeout=30,
    )
    rows = (payload or {}).get("features") or []
    if not isinstance(rows, list):
        raise RuntimeError("EMSC beklenmeyen yanıt")

    features = []
    for row in rows:
        props = row.get("properties") or {}
        geom = row.get("geometry") or {}
        coords = geom.get("coordinates") or []
        if len(coords) < 2:
            continue
        lon, lat = schema.as_float(coords[0]), schema.as_float(coords[1])
        magnitude = schema.as_float(props.get("mag"))
        when = props.get("time")
        if lon is None or lat is None or magnitude is None or not when:
            continue
        region = (props.get("flynn_region") or "").strip() or "Bölge bilinmiyor"
        unid = props.get("unid") or row.get("id")
        features.append(schema.point(lon, lat, {
            "id": unid,
            "magnitude": magnitude,
            "depth": schema.as_float(props.get("depth"), schema.as_float(coords[2] if len(coords) > 2 else None)),
            "place": region,
            "label": region,
            "type": props.get("evtype"),
            "time": when,
            "source": "EMSC",
            "updated_at": schema.iso(),
            "url": "https://www.seismicportal.eu/eventdetails.html?unid=" + str(unid or ""),
        }))

    if not features:
        raise RuntimeError("EMSC boş liste döndürdü")

    features.sort(key=lambda f: f["properties"].get("time") or "", reverse=True)
    data = schema.collection(features, source="EMSC", source_url="https://www.seismicportal.eu/")
    return {
        "data": data,
        "count": len(features),
        "note": f"Son {days} gün, M>={min_magnitude:.1f}, bölgesel",
        "source_url": "https://www.seismicportal.eu/",
    }
