"""NASA EONET: anahtarsız doğa olayları (yangın, volkan, fırtına, sel).

Türkiye kutusuyla sınırlanır. FIRMS anahtar istediği için yangın tarafında
olay bazlı, anahtarsız bir tamamlayıcıdır; piksel bazlı sıcak nokta değildir.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from collector import http, schema

URL = "https://eonet.gsfc.nasa.gov/api/v3/events"
# Türkiye + çevresi; EONET bbox kesişimine göre olay döndürür.
BBOX = "25.5,35.5,45.0,42.5"
MAX_AGE_DAYS = 30

CATEGORY_LABELS = {
    "wildfires": "Yangın",
    "severeStorms": "Fırtına",
    "volcanoes": "Volkan",
    "floods": "Sel",
    "drought": "Kuraklık",
    "dustHaze": "Toz",
    "seaLakeIce": "Buz",
    "temperatureExtremes": "Sıcaklık uç değeri",
    "waterColor": "Su rengi",
    "manmade": "İnsan kaynaklı",
}


def _last_geometry(event: dict) -> dict | None:
    items = event.get("geometry") or []
    return items[-1] if items else None


def _center(geom: dict) -> tuple[float, float] | None:
    """Nokta veya poligonun merkezini döndürür; geçersizse None."""
    if not isinstance(geom, dict):
        return None
    kind = geom.get("type")
    coords = geom.get("coordinates")
    if kind == "Point" and isinstance(coords, list) and len(coords) >= 2:
        lon, lat = schema.as_float(coords[0]), schema.as_float(coords[1])
        if lon is not None and lat is not None:
            return lon, lat
        return None
    if kind in ("Polygon", "MultiPolygon") and coords:
        ring = coords[0] if kind == "Polygon" else (coords[0][0] if coords[0] else None)
        if not ring:
            return None
        lons = [schema.as_float(p[0]) for p in ring if isinstance(p, list) and len(p) >= 2]
        lats = [schema.as_float(p[1]) for p in ring if isinstance(p, list) and len(p) >= 2]
        lons = [v for v in lons if v is not None]
        lats = [v for v in lats if v is not None]
        if not lons or not lats:
            return None
        return sum(lons) / len(lons), sum(lats) / len(lats)
    return None


def collect() -> dict:
    payload = http.get_json(
        URL,
        params={"status": "open", "bbox": BBOX, "limit": 200, "days": MAX_AGE_DAYS},
        timeout=25,
    )
    if not isinstance(payload, dict) or "events" not in payload:
        raise RuntimeError("EONET beklenmeyen yanıt")
    events = payload.get("events") or []
    if not isinstance(events, list):
        raise RuntimeError("EONET beklenmeyen yanıt")

    cutoff = datetime.now(timezone.utc) - timedelta(days=MAX_AGE_DAYS)
    features = []
    for event in events:
        geom = _last_geometry(event)
        center = _center(geom or {})
        if not center:
            continue
        when = (geom or {}).get("date")
        parsed = None
        if when:
            try:
                parsed = datetime.fromisoformat(str(when).replace("Z", "+00:00"))
            except ValueError:
                parsed = None
        # EONET bazı eski olayları "açık" tutuyor; 30 günden eskisini gösterme.
        if not parsed or parsed < cutoff:
            continue
        lon, lat = center
        categories = [c.get("id") for c in event.get("categories") or [] if isinstance(c, dict)]
        category = categories[0] if categories else "other"
        title = (event.get("title") or "Doğa olayı").strip()
        link = event.get("link") or ""
        sources = event.get("sources") or []
        if sources and isinstance(sources[0], dict) and sources[0].get("url"):
            link = sources[0]["url"]
        props = {
            "id": event.get("id"),
            "title": title,
            "label": title,
            "category": category,
            "category_label": CATEGORY_LABELS.get(category, category),
            "time": geom.get("date") if geom else None,
            "magnitude": schema.as_float((geom or {}).get("magnitudeValue")),
            "magnitude_unit": (geom or {}).get("magnitudeUnit"),
            "source": "NASA EONET",
            "updated_at": schema.iso(),
            "url": link or "https://eonet.gsfc.nasa.gov/",
        }
        features.append(schema.point(lon, lat, props))

    features.sort(key=lambda f: f["properties"].get("time") or "", reverse=True)
    data = schema.collection(features, source="NASA EONET", source_url="https://eonet.gsfc.nasa.gov/")
    note = f"Son {MAX_AGE_DAYS} gün, Türkiye ve çevresi"
    if features:
        note += " · olay bazlı; piksel yangın tespiti değildir"
    else:
        note += " · açık olay yok"
    return {
        "data": data,
        "count": len(features),
        "note": note,
        "source_url": "https://eonet.gsfc.nasa.gov/",
    }
