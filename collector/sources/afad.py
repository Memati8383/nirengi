"""AFAD deprem akışı; erişilemezse USGS yedeğine düşer."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from collector import http, schema
from collector.sources import usgs

# Eski deprem.afad.gov.tr adresi yeni ağ geçidine yönlendiriyor; doğrudan
# servisnet kullanılır, böylece fazladan yönlendirme ve zaman aşımı olmaz.
URL = "https://servisnet.afad.gov.tr/apigateway/deprem/apiv2/event/filter"
# AFAD zaman damgaları ve start/end parametreleri Türkiye yerel saatidir
# (yaz saati uygulaması yok, sabit UTC+3).
TR = timezone(timedelta(hours=3))


def _parse_date(value: str | None) -> str | None:
    if not value:
        return None
    try:
        local = datetime.fromisoformat(value.replace("Z", ""))
    except ValueError:
        return None
    if local.tzinfo is None:
        local = local.replace(tzinfo=TR)
    return schema.iso(local.astimezone(timezone.utc))


def collect(days: int = 2) -> dict:
    end = datetime.now(TR)
    start = end - timedelta(days=days)
    try:
        rows = http.get_json(
            URL,
            params={
                "start": start.strftime("%Y-%m-%d %H:%M:%S"),
                "end": end.strftime("%Y-%m-%d %H:%M:%S"),
                "limit": 1000,
            },
            timeout=20,
            headers={"Accept": "application/json"},
        )
        if not isinstance(rows, list):
            raise RuntimeError("beklenmeyen yanıt biçimi")

        features = []
        for row in rows:
            lat = schema.as_float(row.get("latitude"))
            lon = schema.as_float(row.get("longitude"))
            magnitude = schema.as_float(row.get("magnitude"))
            when = _parse_date(row.get("date"))
            if lat is None or lon is None or magnitude is None or not when:
                continue
            location = (row.get("location") or "").strip()
            province = (row.get("province") or "").strip() or None
            district = (row.get("district") or "").strip() or None
            label = location or " ".join(part for part in (district, province) if part) or "Türkiye"
            features.append(schema.point(lon, lat, {
                "id": str(row.get("eventID") or row.get("eventId") or ""),
                "magnitude": magnitude,
                "depth": schema.as_float(row.get("depth")),
                "place": location or label,
                "label": label,
                "province": province,
                "district": district,
                "type": (row.get("type") or "").strip() or None,
                "time": when,
                "source": "AFAD",
                "updated_at": schema.iso(),
                "url": "https://deprem.afad.gov.tr/depremdetay?eventID=" + str(row.get("eventID") or ""),
            }))

        if not features:
            raise RuntimeError("AFAD boş liste döndürdü")

        features.sort(key=lambda f: f["properties"]["time"], reverse=True)
        data = schema.collection(features, source="AFAD", source_url="https://deprem.afad.gov.tr/")
        return {
            "data": data,
            "count": len(features),
            "note": None,
            "source_url": "https://deprem.afad.gov.tr/",
        }
    except Exception as exc:  # noqa: BLE001 - yedek zinciri
        fallback = usgs.collect(days=days)
        fallback["note"] = f"AFAD'a erişilemedi ({type(exc).__name__}: {exc}); USGS verisi kullanıldı"
        return fallback
