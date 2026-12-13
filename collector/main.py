"""Nirengi veri toplayıcı.

Her kaynak bağımsızdır: biri çökerse yalnızca manifest'teki durumu bozulur,
o kaynağın son iyi JSON dosyası korunur, diğer kaynaklar çalışmaya devam eder.

Depo kökünden paket olarak çalıştırılır (collector/http.py stdlib http ile
karışmasın diye):

    python -m collector.main              # zamanlanmış çalışma (min_interval'a uyar)
    python -m collector.main --force      # bekleme sürelerini yok say
    python -m collector.main --only afad,tcmb
    python -m collector.main --dry-run    # diske yazmadan dene
    python -m collector.main --jobs 1     # kaynakları sırayla topla
"""
from __future__ import annotations

import argparse
import json
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from collector import schedule, schema
from collector.sources import (
    afad,
    airquality,
    emsc,
    eonet,
    flood,
    gazete,
    ibb_traffic,
    istanbul_transit,
    izmir,
    marine,
    osm,
    planes,
    radar,
    satellites,
    tcmb,
    weather,
)

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "docs" / "data"
MANIFEST_PATH = DATA_DIR / "manifest.json"

# Kaynaklar paralel toplanır; aynı grubu paylaşanlar (ör. Overpass uçları)
# birbirini bekler, böylece tek bir sunucuya eşzamanlı yük binmez.
DEFAULT_JOBS = 6
_GROUP_LOCKS: dict[str, threading.Lock] = {}
_GROUP_GUARD = threading.Lock()


def _group_lock(name: str) -> threading.Lock:
    with _GROUP_GUARD:
        lock = _GROUP_LOCKS.get(name)
        if lock is None:
            lock = threading.Lock()
            _GROUP_LOCKS[name] = lock
        return lock

# ---------------------------------------------------------------------------
# Kaynak kayıtları.
# collector: () -> {"data": ..., "count": int, "note": str|None, "source_url": str|None}
# min_interval: iki başarılı çalışma arasındaki en kısa süre (saniye)
# stale_after: bu yaştan sonra arayüz "eski veri" etiketi basar
#
# İş akışı 20 dakikada bir çalışsa da her kaynak yalnızca kendi aralığı
# dolunca çağrılır. Aralıklar 20 dakikanın katıdır; böylece tabloda yazan
# değer gerçek çekim sıklığıdır. Kaynakların çoğu zaten saatte bir veya daha
# seyrek güncellenir, ücretsiz uç noktaları gereksiz yüklemek IP kısıtlaması
# riskini artırır. Bu tablo günde ~335 kaynak çekimi (uçak taraması 10 nokta
# içerdiği için toplam ~650 HTTP isteği) üretir. stale_after her zaman
# min_interval'den büyük olmalıdır, aksi halde taze veri arayüzde "eski"
# görünür (test bunu doğrular).
# ---------------------------------------------------------------------------
SOURCE_SPECS: list[dict] = [
    {
        "id": "afad",
        "name": "Depremler (AFAD, yedek USGS)",
        "file": "afad.json",
        "layer": "earthquakes",
        "collector": afad.collect,
        "min_interval": 1200,
        "stale_after": 3600,
        "url": "https://deprem.afad.gov.tr/",
        "license": "AFAD açık veri",
    },
    {
        "id": "weather",
        "name": "Hava durumu (Open-Meteo)",
        "file": "weather.json",
        "layer": "weather",
        "collector": weather.collect,
        "min_interval": 3600,
        "stale_after": 10800,
        "url": "https://open-meteo.com/",
        "license": "CC BY 4.0 (Open-Meteo)",
    },
    {
        "id": "airquality",
        "name": "Hava kalitesi (Open-Meteo)",
        "file": "airquality.json",
        "layer": "airquality",
        "collector": airquality.collect,
        "min_interval": 3600,
        "stale_after": 10800,
        "url": "https://open-meteo.com/en/docs/air-quality-api",
        "license": "CC BY 4.0 (Open-Meteo)",
    },
    {
        "id": "planes",
        "name": "Uçak arşivi (adsb.lol)",
        "file": "planes.json",
        "layer": "planes",
        "collector": planes.collect,
        "min_interval": 2400,
        "stale_after": 3600,
        "url": "https://adsb.lol/",
        "license": "adsb.lol açık veri (ODbL veri kaynağı)",
    },
    {
        "id": "satellites",
        "name": "Uydu TLE arşivi (CelesTrak)",
        "file": "satellites.json",
        "layer": "satellites",
        "collector": satellites.collect,
        "min_interval": 43200,
        "stale_after": 64800,
        "url": "https://celestrak.org/NORAD/elements/",
        "license": "CelesTrak, serbest kullanım",
    },
    {
        "id": "ibb_traffic",
        "name": "İstanbul trafik indeksi (İBB)",
        "file": "ibb_traffic.json",
        "layer": "traffic",
        "collector": ibb_traffic.collect,
        "min_interval": 2400,
        "failure_cooldown": 1800,
        "stale_after": 3600,
        "url": "https://data.ibb.gov.tr/dataset/istanbul-trafik-indeksi",
        "license": "İBB açık veri",
    },
    {
        "id": "istanbul_transit",
        "name": "İstanbul raylı sistem (İBB)",
        "file": "istanbul_transit.json",
        "layer": "transit",
        "collector": istanbul_transit.collect,
        "min_interval": 86400,
        "failure_cooldown": 1800,
        "stale_after": 259200,
        "url": "https://data.ibb.gov.tr/dataset/rayli-sistem-istasyon-noktalari-verisi",
        "license": "İBB açık veri",
    },
    {
        "id": "izmir",
        "name": "İzmir ulaşım noktaları",
        "file": "izmir.json",
        "layer": "izmir",
        "collector": izmir.collect,
        "min_interval": 21600,
        "stale_after": 172800,
        "url": "https://acikveri.bizizmir.com/",
        "license": "İzmir Açık Veri",
    },
    {
        "id": "tcmb",
        "name": "TCMB gösterge kurları",
        "file": "tcmb.json",
        "layer": None,
        "collector": tcmb.collect,
        "min_interval": 21600,
        "stale_after": 93600,
        "url": "https://www.tcmb.gov.tr/kurlar/today.xml",
        "license": "TCMB, kamuya açık",
    },
    {
        "id": "radar",
        "name": "Yağış radarı (RainViewer)",
        "file": "radar.json",
        "layer": "radar",
        "collector": radar.collect,
        "min_interval": 2400,
        "stale_after": 3600,
        "url": "https://www.rainviewer.com/api.html",
        "license": "RainViewer, ücretsiz API",
    },
    {
        "id": "eonet",
        "name": "Doğa olayları (NASA EONET)",
        "file": "eonet.json",
        "layer": "events",
        "collector": eonet.collect,
        "min_interval": 3600,
        "stale_after": 10800,
        "allow_empty": True,
        "url": "https://eonet.gsfc.nasa.gov/",
        "license": "NASA açık veri",
    },
    {
        "id": "emsc",
        "name": "Depremler (EMSC)",
        "file": "emsc.json",
        "layer": "emsc",
        "collector": emsc.collect,
        "min_interval": 2400,
        "stale_after": 3600,
        "url": "https://www.seismicportal.eu/",
        "license": "EMSC açık veri",
    },
    {
        "id": "sea",
        "name": "Deniz durumu (Open-Meteo)",
        "file": "sea.json",
        "layer": "sea",
        "collector": marine.collect,
        "min_interval": 3600,
        "stale_after": 10800,
        "url": "https://open-meteo.com/en/docs/marine-weather-api",
        "license": "CC BY 4.0 (Open-Meteo)",
    },
    {
        "id": "flood",
        "name": "Nehir debisi (Open-Meteo)",
        "file": "flood.json",
        "layer": "flood",
        "collector": flood.collect,
        "min_interval": 21600,
        "stale_after": 43200,
        "url": "https://open-meteo.com/en/docs/flood-api",
        "license": "CC BY 4.0 (Open-Meteo)",
    },
    {
        "id": "osm",
        "name": "Hastaneler (OSM)",
        "file": "osm.json",
        "layer": "poi",
        "collector": osm.collect,
        "min_interval": 604800,
        "group": "overpass",
        "stale_after": 1209600,
        "url": "https://www.openstreetmap.org/copyright",
        "license": "ODbL (OpenStreetMap)",
    },
    {
        "id": "osm_emergency",
        "name": "Acil noktalar (OSM)",
        "file": "osm_emergency.json",
        "layer": "emergency",
        "collector": osm.collect_emergency,
        "min_interval": 604800,
        "group": "overpass",
        "stale_after": 1209600,
        "url": "https://www.openstreetmap.org/copyright",
        "license": "ODbL (OpenStreetMap)",
    },
    {
        "id": "osm_transport",
        "name": "Ulaşım tesisleri (OSM)",
        "file": "osm_transport.json",
        "layer": "transport",
        "collector": osm.collect_transport,
        "min_interval": 604800,
        "group": "overpass",
        "stale_after": 1209600,
        "url": "https://www.openstreetmap.org/copyright",
        "license": "ODbL (OpenStreetMap)",
    },
    {
        "id": "gazete",
        "name": "Resmî Gazete fihristi",
        "file": "gazete.json",
        "layer": None,
        "collector": gazete.collect,
        "min_interval": 10800,
        "stale_after": 43200,
        "url": "https://www.resmigazete.gov.tr/",
        "license": "Kamuya açık resmî yayın",
    },
]


def build_entry(spec: dict, prev: dict) -> dict:
    return {
        "id": spec["id"],
        "name": spec["name"],
        "file": spec.get("file"),
        "layer": spec.get("layer"),
        "url": spec.get("url"),
        "license": spec.get("license"),
        "optional": bool(spec.get("optional")),
        "active": True,
        "last_success": prev.get("last_success"),
        "last_error": None,
        "last_error_at": None,
        "count": prev.get("count", 0),
        "failures": int(prev.get("failures") or 0),
        "duration_ms": prev.get("duration_ms"),
        "stale_after_seconds": spec.get("stale_after", 3600),
        "stale": True,
        "note": prev.get("note"),
    }


def finish_entry(entry: dict) -> dict:
    """Manifestteki `stale` alanını günceller.

    Not: bu alan anlık görüntüdür; arayüz yaşı `last_success` üzerinden
    yeniden hesaplar. Yine de manifesti okuyan dış tüketiciler için erken
    dönüşlerde de tazelenir.
    """
    age = schema.now_utc().timestamp() - _parse_epoch(entry.get("last_success"))
    entry["stale"] = bool(not entry.get("last_success") or age > entry.get("stale_after_seconds", 3600))
    return entry


def _parse_epoch(value: str | None) -> float:
    if not value:
        return 0.0
    try:
        from datetime import datetime

        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def run_source(spec: dict, prev: dict, *, force: bool, dry_run: bool = False) -> tuple[dict, str]:
    """Tek kaynağı çalıştırır; manifest girdisi ve insan okur durum döner."""
    entry = build_entry(spec, prev)

    # Anahtarlı kaynak yuvası: bugün hiçbir kaynak `requires_env` kullanmıyor.
    # İleride anahtar gerektiren bir kaynak eklenirse anahtar yokken sessizce
    # atlanır ve katman gizlenir.
    if spec.get("optional") and spec.get("requires_env"):
        import os

        if not os.environ.get(spec["requires_env"], "").strip():
            entry.update({
                "active": False,
                "last_error": None,
                "count": 0,
                "note": "anahtar tanımlı değil, katman gizli",
            })
            return finish_entry(entry), "atlandı (anahtar yok)"

    last_success = prev.get("last_success")
    min_interval = int(spec.get("min_interval", 0))
    if not force and last_success:
        age = schema.now_utc().timestamp() - _parse_epoch(last_success)
        if age < min_interval:
            # Erken dönüşte de stale yeniden hesaplanır; aksi halde manifest
            # eski veriyi "taze" göstermeye devam eder.
            return finish_entry(prev), f"beklemede ({int(age)}s / {min_interval}s)"

    # Sürekli düşen kaynağı her turda yeniden denemek koşuyu uzatır ve
    # kaynağı gereksiz yorar. Varsayılan 30 dakikalık bekleme, üst üste
    # başarısızlıkta 2 saate kadar uzar; başarıda sıfırlanır.
    base_cooldown = int(spec.get("failure_cooldown", 1800))
    failures = max(1, int(prev.get("failures") or 0))
    cooldown = base_cooldown * min(failures, 4)
    if not force and cooldown and prev.get("last_error_at"):
        age = schema.now_utc().timestamp() - _parse_epoch(prev["last_error_at"])
        if age < cooldown:
            return finish_entry(prev), f"beklemede (hata {int(age)}s / {cooldown}s)"

    started = time.perf_counter()
    lock = _group_lock(spec["group"]) if spec.get("group") else None
    if lock:
        lock.acquire()
    try:
        result = spec["collector"]()
        data = result.get("data")
        count = int(result.get("count") or schema.count_features(data))
        if count <= 0 and not spec.get("allow_empty"):
            raise RuntimeError("kaynak boş veri döndürdü")
        if spec.get("file") and not dry_run:
            schema.write_json(DATA_DIR / spec["file"], data)
        entry.update({
            "last_success": schema.iso(),
            "last_error": None,
            "last_error_at": None,
            "count": count,
            "failures": 0,
            "note": result.get("note") or None,
        })
        if result.get("source_url"):
            entry["url"] = result["source_url"]
        entry["duration_ms"] = int((time.perf_counter() - started) * 1000)
        return finish_entry(entry), f"{count} kayıt"
    except Exception as exc:  # noqa: BLE001 - her hata manifest'e yazılır
        message = f"{type(exc).__name__}: {exc}"
        entry.update({
            "last_error": message[:400],
            "last_error_at": schema.iso(),
            "failures": int(entry.get("failures") or 0) + 1,
            "duration_ms": int((time.perf_counter() - started) * 1000),
        })
        return finish_entry(entry), f"HATA {message[:160]}"
    finally:
        if lock:
            lock.release()


def json_sources(value) -> str:
    return json.dumps(value or [], ensure_ascii=False, sort_keys=True)


def build_manifest(old_manifest: dict, sources: list[dict]) -> tuple[dict, bool]:
    """Manifesti üretir ve kaynak durumunun değişip değişmediğini döndürür.

    `generated_at` yalnızca kaynak durumu değiştiğinde ilerler; "son veri
    değişimi" anlamını korur. `last_run_at` ise her koşuda yenilenir, böylece
    sağlık paneli "toplayıcı hiç çalışmadı" ile "çalıştı ama yeni veri yok"
    durumunu ayırabilir.
    """
    now = schema.iso()
    content_changed = json_sources(old_manifest.get("sources")) != json_sources(sources)
    generated_at = now if content_changed else (old_manifest.get("generated_at") or now)
    return {
        "site": "nirengi",
        "generated_at": generated_at,
        "last_run_at": now,
        "sources": sources,
    }, content_changed


def main(argv: list[str] | None = None) -> int:
    # Gecikme ölçümü koşunun başlangıcına göre yapılır; toplama süresi
    # (1-2 dk) gecikmeye eklenmesin.
    run_started = schema.now_utc()
    parser = argparse.ArgumentParser(description="Nirengi veri toplayıcı")
    parser.add_argument("--only", help="virgülle ayrılmış kaynak kimlikleri")
    parser.add_argument("--force", action="store_true", help="min_interval beklemesini yok say")
    parser.add_argument("--dry-run", action="store_true", help="diske yazma")
    parser.add_argument(
        "--jobs",
        type=int,
        default=int(os.environ.get("NIRENGI_JOBS", DEFAULT_JOBS)),
        help=f"eşzamanlı kaynak sayısı (varsayılan {DEFAULT_JOBS})",
    )
    parser.add_argument("--list", action="store_true", help="kaynakları listele")
    args = parser.parse_args(argv)

    if args.list:
        for spec in SOURCE_SPECS:
            print(f"{spec['id']:<12} {spec['name']}")
        return 0

    only = {item.strip() for item in (args.only or "").split(",") if item.strip()}
    specs = [s for s in SOURCE_SPECS if not only or s["id"] in only]
    if only:
        missing = only - {s["id"] for s in specs}
        if missing:
            print(f"bilinmeyen kaynak: {', '.join(sorted(missing))}")

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    old_manifest = schema.read_json(MANIFEST_PATH, {}) or {}
    old_entries = {
        s.get("id"): s for s in old_manifest.get("sources", []) if isinstance(s, dict)
    }
    old_order = [s.get("id") for s in old_manifest.get("sources", []) if isinstance(s, dict)]

    new_entries: dict[str, dict] = {}
    spec_order = {spec["id"]: index for index, spec in enumerate(SOURCE_SPECS)}
    started = time.perf_counter()
    results: list[tuple[dict, tuple[dict, str]]] = []

    if args.jobs <= 1 or len(specs) <= 1:
        for spec in specs:
            prev = old_entries.get(spec["id"], {})
            results.append((spec, run_source(spec, prev, force=args.force, dry_run=args.dry_run)))
    else:
        with ThreadPoolExecutor(max_workers=args.jobs) as pool:
            futures = {
                pool.submit(
                    run_source,
                    spec,
                    old_entries.get(spec["id"], {}),
                    force=args.force,
                    dry_run=args.dry_run,
                ): spec
                for spec in specs
            }
            for future in as_completed(futures):
                spec = futures[future]
                try:
                    results.append((spec, future.result()))
                except Exception as exc:  # noqa: BLE001 - tek kaynak koşuyu düşürmesin
                    entry = build_entry(spec, old_entries.get(spec["id"], {}))
                    entry.update({
                        "last_error": f"{type(exc).__name__}: {exc}"[:400],
                        "last_error_at": schema.iso(),
                    })
                    results.append((spec, (finish_entry(entry), f"HATA {exc}")))

    results.sort(key=lambda item: spec_order.get(item[0]["id"], 999))
    for spec, (entry, status) in results:
        new_entries[spec["id"]] = entry
        skipped = status.startswith("beklemede") or status.startswith("atlandı")
        took = entry.get("duration_ms") or 0
        suffix = "" if skipped else f" [{took} ms]"
        print(f"{spec['id']:<12} {status}{suffix}")
    print(f"toplam: {len(results)} kaynak, {time.perf_counter() - started:.1f} s")

    # Kaynak listesinden çıkarılmış eski girdileri koru (veri kaybı olmasın).
    # --only ile kısmi çalıştırmada diğer kayıtlı kaynakların son durumu korunur.
    known = {spec["id"] for spec in SOURCE_SPECS}
    for source_id, entry in old_entries.items():
        if source_id in known and source_id not in new_entries:
            new_entries[source_id] = entry

    order = []
    for spec in SOURCE_SPECS:
        if spec["id"] in new_entries and spec["id"] not in order:
            order.append(spec["id"])
    for source_id in old_order + list(new_entries):
        if source_id in new_entries and source_id not in order:
            order.append(source_id)

    sources = [new_entries[source_id] for source_id in order]
    manifest, content_changed = build_manifest(old_manifest, sources)

    # Tetikleyici bilgisi `generated_at`'i etkilemez: kaynak durumu değişmese
    # de her koşuda yenilenir. Yerel/elle koşuda alan korunur, böylece son
    # zamanlanmış turun gecikmesi kaybolmaz.
    trigger = schedule.dispatch(
        os.environ.get("NIRENGI_EVENT"),
        os.environ.get("NIRENGI_CRON"),
        started_at=run_started,
        previous_run_at=old_manifest.get("last_run_at"),
    )
    if trigger:
        manifest["dispatch"] = trigger
    elif old_manifest.get("dispatch"):
        manifest["dispatch"] = old_manifest["dispatch"]

    if args.dry_run:
        print(f"[dry-run] {len(sources)} kaynak, değişiklik: {content_changed}")
        if trigger:
            print(
                f"[dry-run] tetik: {trigger['event']} "
                f"slot={trigger['slot']} gecikme={trigger['lag_seconds']}s"
            )
        return 0

    # Manifest her koşuda yazılır: `last_run_at` kalp atışıdır. İçerik
    # değişmediyse `generated_at` yerinde kalır, böylece iki zaman ayrı kalır.
    schema.write_json(MANIFEST_PATH, manifest)
    state = "içerik değişti" if content_changed else "içerik aynı"
    print(f"manifest yazıldı: {MANIFEST_PATH} ({len(sources)} kaynak, {state})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
