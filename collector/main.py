"""Nirengi veri toplayıcı.

Her kaynak bağımsızdır: biri çökerse yalnızca manifest'teki durumu bozulur,
o kaynağın son iyi JSON dosyası korunur, diğer kaynaklar çalışmaya devam eder.

Kullanım:
    python collector/main.py              # zamanlanmış çalışma (min_interval'a uyar)
    python collector/main.py --force      # bekleme sürelerini yok say
    python collector/main.py --only afad,tcmb
    python collector/main.py --dry-run    # diske yazmadan dene
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "docs" / "data"
MANIFEST_PATH = DATA_DIR / "manifest.json"

sys.path.insert(0, str(Path(__file__).resolve().parent))

import schema  # noqa: E402

# ---------------------------------------------------------------------------
# Kaynak kayıtları.
# collector: () -> {"data": ..., "count": int, "note": str|None, "source_url": str|None}
# min_interval: iki başarılı çalışma arasındaki en kısa süre (saniye)
# ---------------------------------------------------------------------------
SOURCE_SPECS: list[dict] = []


def build_entry(spec: dict, prev: dict, *, now: str) -> dict:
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
        "stale_after_seconds": spec.get("stale_after", 3600),
        "stale": True,
        "note": prev.get("note"),
    }


def finish_entry(entry: dict, now: str) -> dict:
    entry["stale"] = bool(
        not entry.get("last_success")
        or (schema.now_utc().timestamp() - _parse_epoch(entry["last_success"]))
        > entry.get("stale_after_seconds", 3600)
    )
    return entry


def _parse_epoch(value: str | None) -> float:
    if not value:
        return 0.0
    try:
        from datetime import datetime

        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def run_source(spec: dict, prev: dict, *, force: bool) -> tuple[dict, str]:
    """Tek kaynağı çalıştırır; manifest girdisi ve insan okur durum döner."""
    entry = build_entry(spec, prev, now=schema.iso())

    if spec.get("optional") and spec.get("requires_env"):
        import os

        if not os.environ.get(spec["requires_env"], "").strip():
            entry.update({
                "active": False,
                "last_error": None,
                "count": 0,
                "note": "anahtar tanımlı değil, katman gizli",
            })
            return finish_entry(entry, schema.iso()), "atlandı (anahtar yok)"

    last_success = prev.get("last_success")
    min_interval = int(spec.get("min_interval", 0))
    if not force and last_success:
        age = schema.now_utc().timestamp() - _parse_epoch(last_success)
        if age < min_interval:
            return prev, f"beklemede ({int(age)}s / {min_interval}s)"
        if spec.get("file") and not (DATA_DIR / spec["file"]).exists():
            pass  # dosya yoksa yine de topla

    try:
        result = spec["collector"]()
        data = result.get("data")
        count = int(result.get("count") or schema.count_features(data))
        if count <= 0:
            raise RuntimeError("kaynak boş veri döndürdü")
        if spec.get("file"):
            schema.write_json(DATA_DIR / spec["file"], data)
        entry.update({
            "last_success": schema.iso(),
            "last_error": None,
            "last_error_at": None,
            "count": count,
            "note": result.get("note") or None,
        })
        if result.get("source_url"):
            entry["url"] = result["source_url"]
        return finish_entry(entry, schema.iso()), f"{count} kayıt"
    except Exception as exc:  # noqa: BLE001 - her hata manifest'e yazılır
        message = f"{type(exc).__name__}: {exc}"
        entry.update({
            "last_error": message[:400],
            "last_error_at": schema.iso(),
        })
        return finish_entry(entry, schema.iso()), f"HATA {message[:160]}"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Nirengi veri toplayıcı")
    parser.add_argument("--only", help="virgülle ayrılmış kaynak kimlikleri")
    parser.add_argument("--force", action="store_true", help="min_interval beklemesini yok say")
    parser.add_argument("--dry-run", action="store_true", help="diske yazma")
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
            print(f"bilinmeyen kaynak: {', '.join(sorted(missing))}", file=sys.stderr)

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    old_manifest = schema.read_json(MANIFEST_PATH, {}) or {}
    old_entries = {
        s.get("id"): s for s in old_manifest.get("sources", []) if isinstance(s, dict)
    }
    old_order = [s.get("id") for s in old_manifest.get("sources", []) if isinstance(s, dict)]

    new_entries: dict[str, dict] = {}
    changed = False
    for spec in specs:
        prev = old_entries.get(spec["id"], {})
        entry, status = run_source(spec, prev, force=args.force)
        new_entries[spec["id"]] = entry
        print(f"{spec['id']:<12} {status}")
        if entry != prev:
            changed = True

    # Kaynak listesinden çıkarılmış eski girdileri koru (veri kaybı olmasın).
    for source_id, entry in old_entries.items():
        if source_id not in new_entries and not only:
            new_entries[source_id] = entry

    order = []
    for spec in SOURCE_SPECS:
        if spec["id"] in new_entries and spec["id"] not in order:
            order.append(spec["id"])
    for source_id in old_order:
        if source_id in new_entries and source_id not in order:
            order.append(source_id)
    for source_id in new_entries:
        if source_id not in order:
            order.append(source_id)

    sources = [new_entries[source_id] for source_id in order]
    manifest = {
        "site": "nirengi",
        "generated_at": old_manifest.get("generated_at") or schema.iso(),
        "sources": sources,
    }

    content_changed = json_sources(old_manifest.get("sources")) != json_sources(sources)
    if content_changed or not MANIFEST_PATH.exists():
        manifest["generated_at"] = schema.iso()
        changed = True

    if args.dry_run:
        print(f"[dry-run] {len(sources)} kaynak, değişiklik: {changed}")
        return 0

    if changed:
        schema.write_json(MANIFEST_PATH, manifest)
        print(f"manifest yazıldı: {MANIFEST_PATH} ({len(sources)} kaynak)")
    else:
        print("değişiklik yok")
    return 0


def json_sources(value) -> str:
    import json

    return json.dumps(value or [], ensure_ascii=False, sort_keys=True)


if __name__ == "__main__":
    raise SystemExit(main())
