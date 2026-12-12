"""İBB İstanbul trafik indeksi (TKM servisi).

Servis 5 dakikalık indeks geçmişi döndürür (XML). Tek bir şehir geneli değer
olduğu için haritada İstanbul merkezinde tek bir nokta olarak gösterilir;
geçmiş, popup içindeki mini grafikte kullanılır.

Not: eski `turktelekom` uç noktası 2026-12 itibarıyla "Policy Falsified"
döndürdüğü için güncel `tkmservices` uç noktası kullanılır.
"""
from __future__ import annotations

import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone

from collector import http, schema

URL = "https://api.ibb.gov.tr/tkmservices/api/TrafficData/v1/TrafficIndexHistory/1/5M"
TR = timezone(timedelta(hours=3))
MAX_POINTS = 288  # 24 saat x 12 ölçüm/saat
CENTER = (28.9784, 41.0082)


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _parse_time(value: str | None) -> str | None:
    """Servis yerel saat (UTC+3) verir; ISO UTC'ye çevrilir."""
    if not value:
        return None
    try:
        local = datetime.fromisoformat(value.strip())
    except ValueError:
        return None
    if local.tzinfo is None:
        local = local.replace(tzinfo=TR)
    return schema.iso(local.astimezone(timezone.utc))


def _level(index: float) -> str:
    """"İBB indeksi 0-100 aralığındadır; yükseldikçe yoğunluk artar."""
    if index <= 25:
        return "akıcı"
    if index <= 45:
        return "rahat"
    if index <= 65:
        return "yoğun"
    if index <= 80:
        return "çok yoğun"
    return "kilitli"


def collect() -> dict:
    raw = http.get_bytes(URL, timeout=25, headers={"Accept": "application/xml"})
    schema.reject_xml_entities(raw)
    root = ET.fromstring(raw)

    history: list[dict] = []
    seen: set[str] = set()
    for node in root.iter():
        if _local(node.tag) != "ResponseTrafficIndexHistory":
            continue
        index = None
        when = None
        for child in node:
            name = _local(child.tag)
            if name == "TrafficIndex":
                index = schema.as_float(child.text)
            elif name == "TrafficIndexDate":
                when = _parse_time(child.text)
        if index is None or not when or when in seen:
            continue
        seen.add(when)
        history.append({"time": when, "index": round(index, 1)})

    if not history:
        raise RuntimeError("trafik indeksi boş")

    history.sort(key=lambda item: item["time"])
    history = history[-MAX_POINTS:]
    latest = history[-1]
    level = _level(latest["index"])

    feature = schema.point(CENTER[0], CENTER[1], {
        "label": "İstanbul trafik indeksi",
        "place": "İstanbul",
        "index": latest["index"],
        "level": level,
        "measured_at": latest["time"],
        "updated_at": latest["time"],
        "source": "İBB",
        "url": "https://data.ibb.gov.tr/dataset/istanbul-trafik-indeksi",
    })
    data = schema.collection(
        [feature],
        source="İBB",
        source_url="https://data.ibb.gov.tr/dataset/istanbul-trafik-indeksi",
        note="5 dakikalık indeks geçmişi; haritada tek nokta, popup'ta son 24 saat.",
        history=history,
    )
    return {
        "data": data,
        "count": len(history),
        "note": f"son ölçüm {level} ({latest['index']:g}) · {len(history)} nokta geçmiş",
        "source_url": "https://data.ibb.gov.tr/dataset/istanbul-trafik-indeksi",
    }
