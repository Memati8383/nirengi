"""Yerleşim dizinini üretir: 81 il, 973 ilçe, mahalle ve köyler.

Kaynaklar
--------
* TurkiyeAPI v2 (MIT)  : resmî ad, nüfus, il/ilçe/köy kimlikleri ve posta kodu
* topografya/veri (ODbL): OpenStreetMap temelli temsil noktaları (TÜİK koduyla eşleşir)
* AEKHer/il-ilce-koordinat (MIT): ilçe merkez koordinatları

Çıktı `docs/data/settlements/` altındadır ve site tarafından doğrudan okunur.
Betik yalnızca elle veya aylık `yerlesim` iş akışıyla çalıştırılır; 15 dakikalık
veri toplayıcıdan ayrıdır çünkü bu veri yılda birkaç kez değişir.

    python scripts/build_settlements.py
    python scripts/build_settlements.py --cache C:\\Temp\\nirengi-yerlesim
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "docs" / "data" / "settlements"
UNITS_DIR = OUT_DIR / "units"

API = "https://api.turkiyeapi.dev/v2/datasets"
TOPOGRAFYA = "https://github.com/topografya/veri.git"
AEKHER = "https://raw.githubusercontent.com/AEKHer/il-ilce-koordinat/main/cities.json"
UA = "Nirengi/1.0 (+https://github.com/Memati8383/nirengi; yerlesim dizini)"
BBOX = (25.5, 35.5, 45.0, 42.5)  # lon_min, lat_min, lon_max, lat_max


def iso_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def fetch(url: str, timeout: int = 180, max_bytes: int = 64 * 1024 * 1024) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        chunks = []
        total = 0
        while True:
            chunk = response.read(256 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise RuntimeError(f"{url} yanıtı {max_bytes} bayt sınırını aştı")
            chunks.append(chunk)
        return b"".join(chunks)


def fetch_json(url: str):
    return json.loads(fetch(url))


def norm(value: str) -> str:
    """Türkçe duyarlı, aksan/büyük-küçük farkını yok sayan eşleştirme anahtarı."""
    text = str(value or "").strip().replace("İ", "i").replace("I", "ı").lower()
    text = text.replace("â", "a").replace("î", "i").replace("û", "u")
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return " ".join(text.split())


def in_bbox(lon: float, lat: float) -> bool:
    return BBOX[0] <= lon <= BBOX[2] and BBOX[1] <= lat <= BBOX[3]


def prepare_topografya(cache: Path) -> Path:
    """topografya/veri deposunun `yayin` dalını önbelleğe alır ve döndürür."""
    repo = cache / "turkiye-harita"
    if repo.exists():
        try:
            subprocess.run(
                ["git", "-C", str(repo), "pull", "--ff-only", "origin", "yayin"],
                check=True, capture_output=True, text=True, timeout=600,
            )
            return repo
        except (subprocess.SubprocessError, OSError):
            shutil.rmtree(repo, ignore_errors=True)
    cache.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["git", "clone", "--depth", "1", "--branch", "yayin", "--single-branch", TOPOGRAFYA, str(repo)],
        check=True, capture_output=True, text=True, timeout=900,
    )
    return repo


def clean_name(value: str) -> str:
    """'Burgazada Mah.' -> 'Burgazada'; arama ve eşleştirme için sade ad."""
    text = str(value or "").strip()
    for suffix in (" Mahallesi", " Mah.", " Köyü", " Köy.", " Beldesi"):
        if text.endswith(suffix):
            text = text[: -len(suffix)]
            break
    return " ".join(text.split())


def read_points(repo: Path) -> dict[tuple[int, str, str, str], dict]:
    """(plaka, ilçe, birim, tür) -> temsil noktası, OSM kimliği ve sınır bilgisi.

    TÜİK kodları ülke çapında tekrarlanabildiği için kimlik yerine ad + ilçe +
    tür anahtarı kullanılır; aynı adı taşıyan birimler aynı noktayı paylaşır.
    """
    points: dict[tuple[int, str, str, str], dict] = {}
    mahalle_dir = repo / "mahalle"
    files = sorted(mahalle_dir.glob("[0-9][0-9]/*.geojson"))
    if len(files) < 900:
        raise SystemExit(f"topografya dosyaları eksik: {len(files)} ilçe dosyası bulundu")
    for path in files:
        # Klonlanan depo güvenilmez girdidir: sembolik bağlantı ve depo
        # dışına çıkan yol izleri okunmaz.
        if path.is_symlink():
            print(f"atlandı {path.name}: sembolik bağlantı", file=sys.stderr)
            continue
        try:
            path.resolve().relative_to(repo.resolve())
        except (OSError, ValueError):
            print(f"atlandı {path.name}: depo dışı yol", file=sys.stderr)
            continue
        try:
            plate = int(path.parent.name)
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            print(f"atlandı {path.name}: {exc}", file=sys.stderr)
            continue
        for feature in payload.get("features") or []:
            props = feature.get("properties") or {}
            coords = props.get("c")
            geometry = feature.get("geometry") or {}
            if not (isinstance(coords, list) and len(coords) == 2):
                if geometry.get("type") == "Point":
                    coords = geometry.get("coordinates")
            if not (isinstance(coords, list) and len(coords) == 2):
                continue
            lon, lat = float(coords[0]), float(coords[1])
            if not in_bbox(lon, lat):
                continue
            key = (
                plate,
                norm(props.get("i")),
                norm(clean_name(props.get("a"))),
                str(props.get("t") or ""),
            )
            points.setdefault(key, {
                "lon": round(lon, 5),
                "lat": round(lat, 5),
                "geometry": props.get("g") or "",
                "osm": props.get("o") or "",
                "km2": props.get("km2"),
            })
    if len(points) < 45000:
        raise SystemExit(f"topografya noktaları eksik: {len(points)} birim")
    return points


def write_json(path: Path, payload) -> bool:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    try:
        if path.read_text(encoding="utf-8") == text:
            return False
    except OSError:
        pass
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=".tmp-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    return True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Nirengi yerleşim dizini üreticisi")
    parser.add_argument("--cache", default=str(Path(tempfile.gettempdir()) / "nirengi-yerlesim"))
    args = parser.parse_args(argv)

    cache = Path(args.cache)
    print("TurkiyeAPI veri setleri indiriliyor…")
    provinces_raw = fetch_json(f"{API}/provinces.json")
    districts_raw = fetch_json(f"{API}/districts.json")
    neighborhoods = fetch_json(f"{API}/neighborhoods.json")
    villages = fetch_json(f"{API}/villages.json")
    if len(provinces_raw) != 81 or len(districts_raw) != 973:
        raise SystemExit(f"beklenmeyen idari sayı: {len(provinces_raw)} il, {len(districts_raw)} ilçe")
    print(f"  {len(provinces_raw)} il, {len(districts_raw)} ilçe, "
          f"{len(neighborhoods)} mahalle, {len(villages)} köy")

    print("İlçe koordinatları indiriliyor…")
    district_coords: dict[tuple[str, str], tuple[float, float]] = {}
    try:
        for row in fetch_json(AEKHER):
            lat, lon = float(row["lat"]), float(row["lon"])
            if in_bbox(lon, lat):
                district_coords[(norm(row["il"]), norm(row["ilce"]))] = (lon, lat)
    except (OSError, ValueError, KeyError, json.JSONDecodeError) as exc:
        print(f"  uyarı: ilçe koordinatları alınamadı ({exc}); noktalar birimlerden hesaplanacak",
              file=sys.stderr)

    print("topografya/veri hazırlanıyor (ODbL)…")
    repo = prepare_topografya(cache)
    points = read_points(repo)
    print(f"  {len(points)} birim için temsil noktası")

    # İl ve ilçe tabloları -------------------------------------------------
    province_by_id = {int(p["id"]): p for p in provinces_raw}
    district_by_id = {int(d["id"]): d for d in districts_raw}
    district_units: dict[int, dict[str, int]] = {int(d["id"]): {"m": 0, "k": 0} for d in districts_raw}
    district_sum: dict[int, list[float]] = {}
    unit_rows: dict[int, list[list]] = {int(p["id"]): [] for p in provinces_raw}
    search_rows: list[list] = []

    skipped = 0
    coordless = 0
    for kind, rows in (("m", neighborhoods), ("k", villages)):
        for row in rows:
            try:
                pid = int(row["provinceId"])
                did = int(row["districtId"])
                district = district_by_id[did]
            except (KeyError, TypeError, ValueError):
                skipped += 1
                continue
            name = str(row.get("name") or "").strip()
            if not name:
                skipped += 1
                continue
            population = int(row.get("population") or 0)
            key = (pid, norm(district["name"]), norm(clean_name(name)), kind)
            point = points.get(key)
            if not point:
                # Konumsuz birim haritada çizilmez ama aramada adıyla kalır.
                coordless += 1
                search_rows.append([name, kind, None, None, did, pid, population])
                continue
            district_units[did][kind] += 1
            bucket = district_sum.setdefault(did, [0.0, 0.0, 0.0])
            bucket[0] += point["lon"] * max(population, 1)
            bucket[1] += point["lat"] * max(population, 1)
            bucket[2] += max(population, 1)
            unit_rows[pid].append([
                name, kind, point["lon"], point["lat"], did, population,
                point.get("osm") or "", row.get("postalCode") or "",
            ])
            search_rows.append([name, kind, point["lon"], point["lat"], did, pid, population])

    total_units = sum(len(items) for items in unit_rows.values())
    if total_units < 45000:
        raise SystemExit(f"birim sayısı beklenenden az: {total_units}")
    print(f"  {total_units} birim eşleşti, {coordless} birim konumsuz (aramada kalır), "
          f"{skipped} satır atlandı")

    province_rows = []
    for province in provinces_raw:
        pid = int(province["id"])
        units = unit_rows[pid]
        if not units:
            raise SystemExit(f"il {pid} için birim yok")
        lons = [u[2] for u in units]
        lats = [u[3] for u in units]
        stats = province.get("stats") or {}
        coords = province.get("coordinates") or {}
        province_rows.append({
            "id": pid,
            "plate": pid,
            "name": province["name"],
            "slug": province.get("slug"),
            "population": int(province.get("population") or 0),
            "area": int((province.get("area") or {}).get("value") or 0),
            "lat": round(float(coords.get("latitude")), 5),
            "lon": round(float(coords.get("longitude")), 5),
            "region": (province.get("region") or {}).get("tr"),
            "coastal": bool(province.get("isCoastal")),
            "metropolitan": bool(province.get("isMetropolitan")),
            "areaCodes": province.get("phoneAreaCodes") or [],
            "districtCount": int(stats.get("districtCount") or 0),
            "mahalleCount": int(stats.get("neighborhoodCount") or 0),
            "villageCount": int(stats.get("villageCount") or 0),
            "unitCount": int(stats.get("neighborhoodCount") or 0) + int(stats.get("villageCount") or 0),
            "bbox": [min(lons), min(lats), max(lons), max(lats)],
        })
        search_rows.append([
            province["name"], "p",
            round(float(coords.get("longitude")), 5),
            round(float(coords.get("latitude")), 5),
            0, pid, int(province.get("population") or 0),
        ])

    district_rows = []
    missing_coords = 0
    for district in districts_raw:
        did = int(district["id"])
        pid = int(district["provinceId"])
        province = province_by_id.get(pid)
        if not province:
            raise SystemExit(f"ilçe {did} bilinmeyen il {pid}")
        key = (norm(province["name"]), norm(district["name"]))
        coord = district_coords.get(key)
        if not coord:
            bucket = district_sum.get(did)
            if bucket and bucket[2] > 0:
                coord = (bucket[0] / bucket[2], bucket[1] / bucket[2])
        if not coord:
            coord = (float(province["coordinates"]["longitude"]),
                     float(province["coordinates"]["latitude"]))
            missing_coords += 1
        district_rows.append({
            "id": did,
            "provinceId": pid,
            "name": district["name"],
            "slug": district.get("slug"),
            "population": int(district.get("population") or 0),
            "area": int((district.get("area") or {}).get("value") or 0),
            "lat": round(coord[1], 5),
            "lon": round(coord[0], 5),
            "mahalleCount": int((district.get("stats") or {}).get("neighborhoodCount") or 0),
            "villageCount": int((district.get("stats") or {}).get("villageCount") or 0),
        })
        search_rows.append([
            district["name"], "d", round(coord[0], 5), round(coord[1], 5),
            did, pid, int(district.get("population") or 0),
        ])

    generated = iso_now()
    meta = {
        "generated_at": generated,
        "dataset": "TurkiyeAPI 2025",
        "counts": {
            "provinces": len(province_rows),
            "districts": len(district_rows),
            "units": total_units,
            "units_unmapped": coordless,
            "mahalle": sum(1 for row in search_rows if row[1] == "m"),
            "village": sum(1 for row in search_rows if row[1] == "k"),
            "search": len(search_rows),
        },
        "sources": [
            {"name": "TurkiyeAPI v2", "url": "https://turkiyeapi.dev/", "license": "MIT"},
            {"name": "topografya/veri", "url": "https://github.com/topografya/veri",
             "license": "ODbL 1.0 (OpenStreetMap)"},
            {"name": "AEKHer/il-ilce-koordinat", "url": "https://github.com/AEKHer/il-ilce-koordinat",
             "license": "MIT"},
        ],
    }

    changed = 0
    changed += write_json(OUT_DIR / "meta.json", meta)
    changed += write_json(OUT_DIR / "provinces.json", {"generated_at": generated, "provinces": province_rows})
    changed += write_json(OUT_DIR / "districts.json", {"generated_at": generated, "districts": district_rows})

    for province in province_rows:
        payload = {
            "generated_at": generated,
            "province": province["id"],
            "units": unit_rows[province["id"]],
        }
        changed += write_json(UNITS_DIR / f"{province['id']:02d}.json", payload)

    search_rows.sort(key=lambda row: (row[1], norm(row[0])))
    changed += write_json(
        OUT_DIR / "search.json",
        {"generated_at": generated, "items": search_rows},
    )

    valid_plates = {f"{province['id']:02d}.json" for province in province_rows}
    for stale in UNITS_DIR.glob("*.json"):
        if stale.name not in valid_plates:
            stale.unlink()

    size = sum(path.stat().st_size for path in OUT_DIR.rglob("*.json"))
    print(f"yazıldı: {len(province_rows)} il, {len(district_rows)} ilçe, {total_units} birim")
    print(f"çıktı: {OUT_DIR} ({size / 1048576:.1f} MB, {changed} dosya değişti)")
    if missing_coords:
        print(f"uyarı: {missing_coords} ilçe merkezi için koordinat bulunamadı", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
