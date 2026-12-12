"""OpenStreetMap hastaneleri: Overpass ile anahtarsız.

Türkiye kutusu tek sorguda çekilir. Sorgu ağırdır; başarılı çalışmadan sonra
7 gün beklenir ve yalnızca overpass-api.de denenir. OSM verisi ODbL lisanslıdır.
"""
from __future__ import annotations

import urllib.parse

from collector import http, schema

URL = "https://overpass-api.de/api/interpreter"
QUERY = (
    "[out:json][timeout:180];"
    'nwr["amenity"="hospital"](35.5,25.5,42.5,45.0);'
    "out center 4000;"
)
MAX_ITEMS = 4000


def _element_point(element: dict) -> tuple[float, float] | None:
    lat = schema.as_float(element.get("lat"))
    lon = schema.as_float(element.get("lon"))
    if lat is not None and lon is not None:
        return lon, lat
    center = element.get("center") or {}
    lat = schema.as_float(center.get("lat"))
    lon = schema.as_float(center.get("lon"))
    if lat is not None and lon is not None:
        return lon, lat
    return None


def collect() -> dict:
    payload = http.get_json(
        URL,
        data=("data=" + urllib.parse.quote(QUERY)).encode(),
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        timeout=240,
        retries=1,
    )
    elements = (payload or {}).get("elements")
    if not isinstance(elements, list) or not elements:
        raise RuntimeError("Overpass boş yanıt döndürdü")

    features = []
    seen = set()
    for element in elements:
        tags = element.get("tags") or {}
        if tags.get("amenity") != "hospital":
            continue
        point = _element_point(element)
        if not point:
            continue
        lon, lat = point
        name = (tags.get("name") or tags.get("operator") or "").strip()
        key = (name, round(lon, 3), round(lat, 3))
        if key in seen:
            continue
        seen.add(key)
        osm_type = element.get("type") or "node"
        osm_id = element.get("id")
        features.append(schema.point(lon, lat, {
            "osm_id": osm_id,
            "name": name or None,
            "label": name or "Hastane",
            "kind": "hospital",
            "category": "Hastane",
            "source": "OpenStreetMap",
            "updated_at": schema.iso(),
            "url": f"https://www.openstreetmap.org/{osm_type}/{osm_id}" if osm_id else "https://www.openstreetmap.org/",
        }))

    if not features:
        raise RuntimeError("OSM sorgusu hastane döndürmedi")
    data = schema.collection(features, source="OpenStreetMap", source_url="https://www.openstreetmap.org/")
    truncated = len(elements) >= MAX_ITEMS
    note = f"{len(features)} hastane · OSM ODbL"
    if truncated:
        note += " · ilk 4000 kayıt"
    return {
        "data": data,
        "count": len(features),
        "note": note,
        "source_url": "https://www.openstreetmap.org/copyright",
    }
