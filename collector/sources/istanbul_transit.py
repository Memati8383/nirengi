"""İBB raylı sistem istasyon noktaları (Metro İstanbul).

İETT'nin canlı araç servisi 2026-12 itibarıyla abonelik anahtarı istiyor
("Policy Falsified"); anahtarsız kalma ilkesi gereği araç konumu alınmaz.
Onun yerine anahtarsız ve küçük olan raylı sistem istasyon noktaları kullanılır.

Yalnızca mevcut hattaki istasyonlar alınır; inşaat aşamasındakiler atlanır.
"""
from __future__ import annotations

import json

from collector import http, schema

URL = (
    "https://data.ibb.gov.tr/dataset/04ec9805-2483-46c7-914f-30c50857a846/"
    "resource/3dc8203f-3613-48a8-85e9-24fffb7821ad/download/rayli_sistem_istasyon_poi_verisi.geojson"
)
SOURCE_URL = "https://data.ibb.gov.tr/dataset/rayli-sistem-istasyon-noktalari-verisi"


def collect() -> dict:
    payload = json.loads(http.get_bytes(URL, timeout=40).decode("utf-8-sig"))
    rows = payload.get("features") or []
    if not rows:
        raise RuntimeError("raylı sistem istasyon listesi boş")

    updated = schema.iso()
    features = []
    for row in rows:
        props = row.get("properties") or {}
        geom = row.get("geometry") or {}
        coords = geom.get("coordinates") or []
        if len(coords) < 2:
            continue
        if "İnşaat" in (props.get("PROJE_ASAMA") or ""):
            continue
        name = (props.get("ISTASYON") or "").strip()
        lon, lat = schema.as_float(coords[0]), schema.as_float(coords[1])
        if not name or lon is None or lat is None:
            continue
        features.append(schema.point(lon, lat, {
            "name": name,
            "label": name,
            "mode": (props.get("HAT_TURU") or "raylı sistem").strip().lower(),
            "line": (props.get("PROJE_ADI") or "").strip() or None,
            "source": "İBB / Metro İstanbul",
            "updated_at": updated,
            "url": SOURCE_URL,
        }))

    if not features:
        raise RuntimeError("raylı sistem istasyonları süzüldükten sonra boş kaldı")

    features.sort(key=lambda f: (f["properties"]["mode"], f["properties"]["name"]))
    data = schema.collection(
        features,
        source="İBB / Metro İstanbul",
        source_url=SOURCE_URL,
        note="Mevcut hattaki metro, tramvay, banliyö, füniküler ve teleferik istasyonları.",
    )
    return {
        "data": data,
        "count": len(features),
        "note": f"{len(features)} istasyon · İETT canlı araç servisi anahtarsız çalışmıyor",
        "source_url": SOURCE_URL,
    }
