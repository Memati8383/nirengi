"""Vendor dosyalarının bütünlüğünü ve bilinen zafiyetleri denetler.

Kullanım:
    python scripts/check_vendor.py

Yaptığı işler:
  1. `docs/vendor/versions.json` içindeki SHA256 ve SHA384 değerlerini
     gerçek dosyalarla karşılaştırır.
  2. `docs/index.html` içindeki `integrity="sha384-..."` ve `?v=` sürümlerini
     aynı kayıtla doğrular.
  3. npm registry'den en son sürümü, OSV'den bilinen zafiyetleri sorgular.
     Ağ yoksa yalnızca yerel bütünlük denetimi yapılır ve uyarı verilir.

Çıkış kodu yalnızca gerçek bir sorunda (hash/SRI uyuşmazlığı veya bilinen
zafiyet) 1 olur; yeni sürüm bulunması uyarıdır, iş akışını düşürmez.
"""
from __future__ import annotations

import base64
import hashlib
import json
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VENDOR = ROOT / "docs" / "vendor"
INDEX = ROOT / "docs" / "index.html"
VERSIONS = VENDOR / "versions.json"
UA = "Nirengi/1.0 (+https://github.com/Memati8383/nirengi; vendor denetimi)"


def _read_json(url: str, limit: int = 2 * 1024 * 1024):
    request = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=20) as response:
        raw = response.read(limit + 1)
    if len(raw) > limit:
        raise ValueError(f"{url} yanıtı {limit} bayt sınırını aştı")
    return json.loads(raw)


def _post_json(url: str, payload: dict, limit: int = 2 * 1024 * 1024):
    body = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        headers={"User-Agent": UA, "Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        raw = response.read(limit + 1)
    if len(raw) > limit:
        raise ValueError(f"{url} yanıtı {limit} bayt sınırını aştı")
    return json.loads(raw)


def _version_key(text: str) -> tuple[int, ...]:
    match = re.match(r"^(\d+)\.(\d+)\.(\d+)$", text)
    if not match:
        return ()
    return tuple(int(part) for part in match.groups())


def check_files() -> list[str]:
    """Yerel dosya hash'lerini ve index.html SRI değerlerini doğrular."""
    errors: list[str] = []
    manifest = json.loads(VERSIONS.read_text(encoding="utf-8"))
    html = INDEX.read_text(encoding="utf-8")

    for package, meta in manifest.items():
        version = meta.get("version", "")
        if f"?v={version}" not in html:
            errors.append(f"{package}: index.html içinde ?v={version} bulunamadı")
        for filename, entry in (meta.get("files") or {}).items():
            path = VENDOR / filename
            if not path.exists():
                errors.append(f"{package}: {filename} yok")
                continue
            raw = path.read_bytes()
            sha256 = hashlib.sha256(raw).hexdigest()
            sha384 = base64.b64encode(hashlib.sha384(raw).digest()).decode()
            if sha256 != entry.get("sha256"):
                errors.append(f"{filename}: SHA256 uyuşmuyor ({sha256})")
            if sha384 != entry.get("sha384"):
                errors.append(f"{filename}: SHA384 uyuşmuyor ({sha384})")
            pattern = (
                re.escape(f"vendor/{filename}?v={version}")
                + r'"[^>]*?integrity="sha384-([^"]+)"'
            )
            match = re.search(pattern, html)
            if not match:
                errors.append(f"{filename}: index.html içinde SRI kaydı yok")
            elif match.group(1) != sha384:
                errors.append(f"{filename}: index.html SRI değeri güncel değil")
    return errors


def check_advisories(manifest: dict) -> tuple[list[str], bool]:
    """OSV'den bilinen zafiyetleri sorgular; ikinci değer ağın çalıştığını söyler."""
    errors: list[str] = []
    checked = True
    for package, meta in manifest.items():
        version = meta.get("version", "")
        try:
            result = _post_json(
                "https://api.osv.dev/v1/query",
                {"package": {"name": package, "ecosystem": "npm"}, "version": version},
            )
        except (urllib.error.URLError, OSError, ValueError) as exc:
            print(f"uyarı: {package} OSV sorgusu yapılamadı ({exc})", file=sys.stderr)
            checked = False
            continue
        for vuln in result.get("vulns") or []:
            ident = vuln.get("id") or "bilinmeyen"
            summary = (vuln.get("summary") or "").strip()
            errors.append(f"{package} {version}: {ident} {summary}".strip())
    return errors, checked


def report_latest(manifest: dict) -> bool:
    """Yeni sürüm varsa bilgi verir; ikinci değer ağın çalıştığını söyler."""
    checked = True
    for package, meta in manifest.items():
        current = meta.get("version", "")
        channel = meta.get("channel") or "latest"
        try:
            tags = _read_json(f"https://registry.npmjs.org/-/package/{package}/dist-tags")
            latest = str(tags.get(channel) or "")
        except (urllib.error.URLError, OSError, ValueError) as exc:
            print(f"uyarı: {package} npm sorgusu yapılamadı ({exc})", file=sys.stderr)
            checked = False
            continue
        if latest and _version_key(latest) > _version_key(current):
            print(f"bilgi: {package} {current} -> {latest} yeni sürüm var ({channel})")
    return checked


def main() -> int:
    manifest = json.loads(VERSIONS.read_text(encoding="utf-8"))
    errors = check_files()
    advisories, osv_checked = check_advisories(manifest)
    latest_checked = report_latest(manifest)
    errors += advisories

    if errors:
        print("vendor denetimi başarısız:", file=sys.stderr)
        for error in errors:
            print(f"  - {error}", file=sys.stderr)
        return 1
    if osv_checked and latest_checked:
        print("vendor denetimi temiz: hash, SRI ve bilinen zafiyet kontrolü geçti")
    else:
        print("vendor denetimi kısmi: hash ve SRI temiz; ağ sorguları yapılamadı")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
