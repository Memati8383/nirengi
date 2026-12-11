"""İzmir açık veri: metro, banliyö, tramvay ve vapur iskeleleri.

Dört ayrı kaynak birleştirilir; biri düşerse diğerleri yine yayınlanır.
Tümü nokta verisidir ve seyrek değişir; 6 saatte bir tazelenir.
"""
from __future__ import annotations

import csv
import io
import json

from collector import http, schema

SOURCE_URL = "https://acikveri.bizizmir.com/"

METRO_URL = (
    "https://acikveri.bizizmir.com/dataset/d5c5522a-d6f6-4758-a2ec-0dd520e06f55/"
    "resource/e34f03e4-610e-4260-8e5b-8cffd2233310/download/metroistasyonlar.json"
)
IZBAN_URL = (
    "https://acikveri.bizizmir.com/dataset/e3854620-a776-47d4-a63c-9180fc1d4e9e/"
    "resource/0187172e-45e1-465f-bb0c-1c4f2c75eed3/download/izban-istasyonlar.json"
)
TRAM_URLS = {
    "Karşıyaka Tramvayı": "https://acikveri.bizizmir.com/dataset/9447be73-ecc1-4715-b6be-f0cbe915aed9/"
                          "resource/0ed1ecba-8d75-46b5-8cd8-cdd6e0aa91cd/download/tramvay-karsiyaka-konumlar.csv",
    "Konak Tramvayı": "https://acikveri.bizizmir.com/dataset/9447be73-ecc1-4715-b6be-f0cbe915aed9/"
                      "resource/0385dc35-9b9f-4f95-9369-5e5af4cf83ed/download/tramvay-konak-konumlar.csv",
    "Çiğli Tramvayı": "https://acikveri.bizizmir.com/dataset/9447be73-ecc1-4715-b6be-f0cbe915aed9/"
                      "resource/3bb87281-7aa2-403d-8ca9-c9a61a717316/download/tramvay-cigili-konumlar.csv",
}
FERRY_URL = (
    "https://acikveri.bizizmir.com/dataset/4eefe2dd-2d67-4e78-889e-61b4d6258e9f/"
    "resource/9e4097db-40a3-434f-adb3-ddbba72a931c/download/izdeniz-vapur-iskeleleri.csv"
)


def _read_csv(text: str) -> list[dict]:
    head = text.splitlines()[0] if text.splitlines() else ""
    delimiter = ";" if head.count(";") >= head.count(",") else ","
    return list(csv.DictReader(io.StringIO(text), delimiter=delimiter))


def _json_list(url: str) -> list[dict]:
    payload = json.loads(http.get_bytes(url, timeout=40).decode("utf-8-sig"))
    return payload if isinstance(payload, list) else []


def collect() -> dict:
    updated = schema.iso()
    features: list[dict] = []
    errors: list[str] = []

    def add(name: str | None, lon, lat, mode: str, url: str) -> None:
        lon, lat = schema.as_float(lon), schema.as_float(lat)
        name = (name or "").strip()
        if not name or lon is None or lat is None:
            return
        features.append(schema.point(lon, lat, {
            "name": name,
            "label": name,
            "mode": mode,
            "source": "İzmir Açık Veri",
            "updated_at": updated,
            "url": url,
        }))

    try:
        for row in _json_list(METRO_URL):
            if str(row.get("AKTIF_MI", "True")).lower() in ("false", "0"):
                continue
            add(row.get("ISTASYON_ADI"), row.get("BOYLAM"), row.get("ENLEM"), "metro", METRO_URL)
    except Exception as exc:  # noqa: BLE001 - kaynak bazlı bağımsızlık
        errors.append(f"metro: {exc}")

    try:
        for row in _json_list(IZBAN_URL):
            add(row.get("IstasyonAdi"), row.get("Boylam"), row.get("Enlem"), "banliyö (İZBAN)", IZBAN_URL)
    except Exception as exc:  # noqa: BLE001
        errors.append(f"izban: {exc}")

    for line, url in TRAM_URLS.items():
        try:
            for row in _read_csv(http.get_text(url, timeout=30)):
                add(row.get("ISTASYON_ADI"), row.get("BOYLAM"), row.get("ENLEM"), "tramvay · " + line, url)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{line}: {exc}")

    try:
        for row in _read_csv(http.get_text(FERRY_URL, timeout=30)):
            if str(row.get("ISKELE_AKTIF_MI", "True")).lower() in ("false", "0"):
                continue
            add(row.get("ISKELE_ADI"), row.get("BOYLAM"), row.get("ENLEM"), "vapur iskelesi", FERRY_URL)
    except Exception as exc:  # noqa: BLE001
        errors.append(f"vapur: {exc}")

    if not features:
        raise RuntimeError("İzmir ulaşım verisi alınamadı: " + "; ".join(errors[:3]))

    # Aynı durak birden çok kaynakta geçebilir; isim + koordinat ile tekilleştir.
    unique = {}
    for feature in features:
        key = (
            feature["properties"]["mode"],
            feature["properties"]["name"],
            tuple(feature["geometry"]["coordinates"]),
        )
        unique.setdefault(key, feature)
    features = sorted(unique.values(), key=lambda f: (f["properties"]["mode"], f["properties"]["name"]))

    data = schema.collection(
        features,
        source="İzmir Açık Veri",
        source_url=SOURCE_URL,
        note="Metro, İZBAN, tramvay ve vapur iskeleleri tek katmanda.",
    )
    note = f"{len(features)} durak/istasyon"
    if errors:
        note += f" · {len(errors)} kaynak alınamadı"
    return {
        "data": data,
        "count": len(features),
        "note": note,
        "source_url": SOURCE_URL,
    }
