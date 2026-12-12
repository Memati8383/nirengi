"""Veri biçimi yardımcıları: ISO zaman, GeoJSON FeatureCollection, atomik yazma."""
from __future__ import annotations

import json
import math
import os
import tempfile
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime | None = None) -> str:
    """ISO 8601 UTC, saniye duyarlığında, 'Z' son ekli."""
    dt = dt or now_utc()
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def as_float(value, default=None):
    """Sayısal alanlar her zaman number olsun; bozuk değer default'a düşer."""
    if value is None or value == "":
        return default
    try:
        num = float(str(value).replace(",", "."))
    except (TypeError, ValueError):
        return default
    if not math.isfinite(num):
        return default
    return num


def as_int(value, default=None):
    num = as_float(value)
    if num is None:
        return default
    return int(round(num))


def point(lon, lat, properties: dict) -> dict:
    return {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [round(float(lon), 5), round(float(lat), 5)]},
        "properties": properties,
    }


def collection(features: list, **extra) -> dict:
    payload = {
        "type": "FeatureCollection",
        "updated_at": iso(),
        "features": features,
    }
    payload.update(extra)
    return payload


def count_features(payload) -> int:
    if isinstance(payload, dict):
        if isinstance(payload.get("features"), list):
            return len(payload["features"])
        if isinstance(payload.get("satellites"), list):
            return len(payload["satellites"])
    return 0


def safe_url(value, base: str | None = None) -> str:
    """Yalnızca http(s) bağlantısı döndürür; diğer şemalar boş döner.

    Kaynaktan gelen bağlantılar doğrudan `href` olarak yayınlanmadan önce
    buradan geçer. `javascript:`, `data:` ve kimlik bilgisi taşıyan URL'ler
    reddedilir; göreli bağlantılar verilen `base` ile mutlaklaştırılır.
    """
    text = str(value or "").strip()
    if not text:
        return ""
    try:
        absolute = urllib.parse.urljoin(base, text) if base else text
        parsed = urllib.parse.urlsplit(absolute)
    except ValueError:
        return ""
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return ""
    if parsed.username or parsed.password:
        return ""
    return absolute


def reject_xml_entities(raw: bytes) -> None:
    """XML gövdesindeki entity tanımlarını reddeder (billion laughs).

    ElementTree dış DTD'yi indirmez ama iç entity tanımlarını genişletir;
    kaynaktan gelen XML bu yüzden ham bayt üzerinde denetlenir.
    """
    upper = raw.upper()
    if b"<!DOCTYPE" in upper or b"<!ENTITY" in upper:
        raise RuntimeError("XML beklenmeyen DTD/entity içeriyor")


def read_json(path: Path, default=None):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, json.JSONDecodeError):
        return default


def write_json(path: Path, payload) -> bool:
    """Dosyayı atomik yazar. İçerik değişmediyse dokunmaz; değiştiyse True döner."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    try:
        old = path.read_text(encoding="utf-8")
        # Dosya her zaman sonunda "\n" ile yazılır; karşılaştırmada bunu
        # yok say, aksi halde içerik aynı olsa da her turda yeniden yazılır.
        if old.rstrip("\n") == text:
            return False
    except OSError:
        pass
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=".tmp-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
            fh.write("\n")
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    return True
