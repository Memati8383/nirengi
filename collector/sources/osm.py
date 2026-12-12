"""OpenStreetMap noktaları: hastane, acil ve ulaşım tesisleri.

Overpass API anahtarsız çalışır. Sorgular ağırdır; başarılı çalışmadan sonra
7 gün beklenir. OSM verisi ODbL lisanslıdır.

Sorgular Türkiye'nin OSM idari sınırına kısıtlanır; dikdörtgen koordinat
aralığı sınır komşularının tesislerini de kapsayacağı için kullanılmaz.

Overpass zaman zaman 502 döndüğü için her sorgu üç uçta denenir. Sorgular
küçük parçalara ayrılır: düğüm ve yol sorguları ayrı ayrı çekilip birleştirilir.
"""
from __future__ import annotations

import sys
import time
import urllib.parse

from collector import http, schema

URL = "https://overpass-api.de/api/interpreter"
FALLBACK_URL = "https://overpass.kumi.systems/api/interpreter"
FALLBACK_URL_2 = "https://overpass.private.coffee/api/interpreter"
# Dikdörtgen sınır komşularının tesislerini de kapsar; bu yüzden sorgular
# Türkiye'nin OSM idari sınırına (ISO3166-1=TR) kısıtlanır.
AREA = 'area["ISO3166-1"="TR"][admin_level=2]->.tr;'

# Her sorgunun kendi tavanı vardır. Overpass yanıtı bu sayıya ulaşırsa
# sonuç kesilmiş sayılır ve manifest notuna "üst sınır" yazılır; tavan,
# sorgudaki `out` sayısıyla aynı olmalıdır.
HOSPITAL_CAP = 4000
FIRE_CAP = 4000
POLICE_NODE_CAP = 5000
POLICE_WAY_CAP = 5000
AMBULANCE_CAP = 3000
TRANSPORT_CAP = 8000

# Overpass yoğun saatlerde dakikalarca bekletir. Üç OSM kaynağı aynı grup
# kilidiyle sırayla çalıştığı için toplam süre bütçesi paylaşılır; böylece
# 20 dakikalık iş akışı sınırı aşılmaz ve son kaynak açlığa düşmez.
BUDGET_SECONDS = 200
GROUP_BUDGET_SECONDS = 540
ENDPOINT_TIMEOUT = 120
ATTEMPTS = 2

_group_deadline: float | None = None


def _source_deadline() -> float:
    """Grup içindeki kaynaklara paylaşılan, kaynak başına üst sınırlı bütçe."""
    global _group_deadline
    now = time.monotonic()
    if _group_deadline is None:
        _group_deadline = now + GROUP_BUDGET_SECONDS
    return min(_group_deadline, now + BUDGET_SECONDS)

HOSPITAL_QUERY = (
    "[out:json][timeout:180];" + AREA +
    'nwr["amenity"="hospital"](area.tr);'
    f"out center {HOSPITAL_CAP};"
)

FIRE_QUERY = (
    "[out:json][timeout:180];" + AREA +
    'nwr["amenity"="fire_station"](area.tr);'
    f"out center {FIRE_CAP};"
)

POLICE_NODES_QUERY = (
    "[out:json][timeout:180];" + AREA +
    'node["amenity"="police"](area.tr);'
    f"out {POLICE_NODE_CAP};"
)

POLICE_WAYS_QUERY = (
    "[out:json][timeout:180];" + AREA +
    'way["amenity"="police"](area.tr);'
    f"out center {POLICE_WAY_CAP};"
)

AMBULANCE_QUERY = (
    "[out:json][timeout:180];" + AREA + "("
    'node["emergency"="ambulance_station"](area.tr);'
    'node["amenity"="ambulance_station"](area.tr);'
    'way["emergency"="ambulance_station"](area.tr);'
    'way["amenity"="ambulance_station"](area.tr);'
    f");out center {AMBULANCE_CAP};"
)

TRANSPORT_QUERY = (
    "[out:json][timeout:180];" + AREA + "("
    'nwr["aeroway"="aerodrome"](area.tr);'
    'nwr["railway"="station"](area.tr);'
    'nwr["amenity"="bus_station"](area.tr);'
    'nwr["amenity"="ferry_terminal"](area.tr);'
    f");out center {TRANSPORT_CAP};"
)

EMERGENCY_KINDS = {
    "fire_station": ("İtfaiye", "fire_station"),
    "police": ("Polis", "police"),
    "ambulance": ("Ambulans", "ambulance"),
}

TRANSPORT_KINDS = {
    "airport": ("Havalimanı", "airport"),
    "rail": ("Tren istasyonu", "rail"),
    "bus": ("Otogar", "bus"),
    "ferry": ("İskele", "ferry"),
}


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


def _overpass(query: str, label: str, cap: int, deadline: float) -> tuple[list[dict], bool]:
    """Sorguyu iki turda, üç uçta dener. (elements, kesildi) döner.

    `deadline` `time.monotonic()` cinsinden mutlak süredir. Overpass yoğun
    saatlerde 502 döndürür; başarısız turdan sonra beklenir ve sıradaki uç
    denenir. Bütçe dolunca hata verilir, böylece tek kaynak tüm koşuyu
    bekletmez.
    """
    body = ("data=" + urllib.parse.quote(query)).encode()
    headers = {"Content-Type": "application/x-www-form-urlencoded"}
    last_error = "bilinmeyen hata"
    for attempt in range(ATTEMPTS):
        for endpoint in (URL, FALLBACK_URL, FALLBACK_URL_2):
            remaining = deadline - time.monotonic()
            if remaining < 20:
                raise RuntimeError(
                    f"Overpass {label} alınamadı (süre bütçesi doldu; {last_error})"
                )
            try:
                payload = http.get_json(
                    endpoint,
                    data=body,
                    headers=headers,
                    timeout=int(min(ENDPOINT_TIMEOUT, remaining)),
                    retries=1,
                )
            except Exception as exc:  # noqa: BLE001 - FetchError ve ağ hataları
                last_error = str(exc)
                time.sleep(2)
                continue
            elements = (payload or {}).get("elements")
            if isinstance(elements, list):
                time.sleep(2)
                return elements, len(elements) >= cap
            last_error = "yanıt elements içermiyor"
            time.sleep(2)
        # Turlar arası bekleme yalnızca bütçe yeterliyse yapılır.
        pause = deadline - time.monotonic()
        if pause > 40:
            time.sleep(min(12 + attempt * 8, pause - 30))
    raise RuntimeError(f"Overpass {label} alınamadı ({last_error})")


def _kind_of(tags: dict, table: dict) -> str | None:
    if tags.get("amenity") == "hospital":
        return "hospital"
    if tags.get("amenity") == "fire_station":
        return "fire_station"
    if tags.get("amenity") == "police":
        return "police"
    if tags.get("emergency") == "ambulance_station" or tags.get("amenity") == "ambulance_station":
        return "ambulance"
    if tags.get("aeroway") == "aerodrome":
        return "airport"
    if tags.get("railway") == "station":
        return "rail"
    if tags.get("amenity") == "bus_station":
        return "bus"
    if tags.get("amenity") == "ferry_terminal":
        return "ferry"
    return None


def _facilities(elements: list[dict], table: dict, *, require_name: bool = False) -> list[dict]:
    features = []
    seen = set()
    for element in elements:
        tags = element.get("tags") or {}
        # Askeri alanlar kapsam dışıdır; etiketli nesneler hiçbir katmana girmez.
        if tags.get("military") or tags.get("landuse") == "military":
            continue
        kind = _kind_of(tags, table)
        if not kind or kind not in table:
            continue
        point = _element_point(element)
        if not point:
            continue
        lon, lat = point
        name = (tags.get("name") or tags.get("operator") or "").strip()
        if require_name and not name:
            continue
        key = (kind, name, round(lon, 3), round(lat, 3))
        if key in seen:
            continue
        seen.add(key)
        osm_type = element.get("type") or "node"
        osm_id = element.get("id")
        label, category = table[kind]
        features.append(schema.point(lon, lat, {
            "osm_id": osm_id,
            "name": name or None,
            "label": name or label,
            "kind": kind,
            "category": category,
            "operator": (tags.get("operator") or "").strip() or None,
            "source": "OpenStreetMap",
            "updated_at": schema.iso(),
            "url": f"https://www.openstreetmap.org/{osm_type}/{osm_id}" if osm_id else "https://www.openstreetmap.org/",
        }))
    return features


def _result(features: list[dict], *, note: str, source_url: str = "https://www.openstreetmap.org/copyright") -> dict:
    if not features:
        raise RuntimeError("OSM sorgusu sonuç döndürmedi")
    return {
        "data": schema.collection(features, source="OpenStreetMap", source_url=source_url),
        "count": len(features),
        "note": note,
        "source_url": source_url,
    }


def collect() -> dict:
    """Hastaneler."""
    deadline = _source_deadline()
    elements, truncated = _overpass(HOSPITAL_QUERY, "hastane", HOSPITAL_CAP, deadline)
    features = _facilities(elements, {"hospital": ("Hastane", "Hastane")})
    if not features:
        raise RuntimeError("OSM sorgusu hastane döndürmedi")
    note = f"{len(features)} hastane · OSM ODbL"
    if truncated:
        note += f" · ilk {HOSPITAL_CAP} kayıt"
    return _result(features, note=note)


def collect_emergency() -> dict:
    """İtfaiye, polis ve ambulans noktaları.

    Dört sorgu ayrı çalışır; biri başarısız olursa diğerleri korunur. Yalnızca
    hiçbir parça sonuç vermezse kaynak hata sayılır ve son iyi veri silinmez.
    """
    features = []
    truncated = False
    failed = []
    deadline = _source_deadline()

    parts = (
        (FIRE_QUERY, "itfaiye", FIRE_CAP),
        (POLICE_NODES_QUERY, "polis düğümleri", POLICE_NODE_CAP),
        (POLICE_WAYS_QUERY, "polis binaları", POLICE_WAY_CAP),
        (AMBULANCE_QUERY, "ambulans", AMBULANCE_CAP),
    )
    for query, label, cap in parts:
        try:
            elements, cut = _overpass(query, label, cap, deadline)
        except RuntimeError as exc:
            failed.append(label)
            print(f"uyarı: {exc}", file=sys.stderr)
            continue
        features.extend(_facilities(elements, EMERGENCY_KINDS))
        truncated = truncated or cut

    # Farklı sorgularda aynı tesis dönebilir; konum + ad ile tekilleştir.
    unique = []
    seen = set()
    for feature in features:
        props = feature["properties"]
        key = (props.get("kind"), props.get("name"), tuple(feature["geometry"]["coordinates"][:2]))
        if key in seen:
            continue
        seen.add(key)
        unique.append(feature)

    note = f"{len(unique)} acil nokta · itfaiye, polis, ambulans · OSM ODbL"
    if truncated:
        note += " · üst sınır"
    if failed:
        note += " · eksik: " + ", ".join(failed)
    return _result(unique, note=note)


def collect_transport() -> dict:
    """Havalimanı, tren istasyonu, otogar ve iskeleler."""
    deadline = _source_deadline()
    elements, truncated = _overpass(TRANSPORT_QUERY, "ulaşım tesisleri", TRANSPORT_CAP, deadline)
    features = _facilities(elements, TRANSPORT_KINDS)
    if not features:
        raise RuntimeError("OSM sorgusu ulaşım tesisi döndürmedi")
    note = f"{len(features)} ulaşım tesisi · OSM ODbL"
    if truncated:
        note += " · üst sınır"
    return _result(features, note=note)
