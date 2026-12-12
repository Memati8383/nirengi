"""HTTP yardımcıları: yeniden deneme, üstel geri çekilme, sıkıştırma, UA.

Üçüncü parti bağımlılık yoktur; yalnızca standart kütüphane kullanılır.
400/401/403/404/429/503 yanıtları kalıcı ret veya kota sayılır ve tekrar
denenmez; sunucuyu yormamak için ilk hatada durulur.
"""
from __future__ import annotations

import gzip
import json
import random
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib

USER_AGENT = (
    "Nirengi/1.0 (+https://github.com/Memati8383/nirengi; "
    "Turkiye acik veri panosu; iletisim: GitHub issues)"
)
DEFAULT_TIMEOUT = 10
DEFAULT_RETRIES = 3


class FetchError(RuntimeError):
    """Kaynak alınamadığında fırlatılır; mesaj manifest'e yazılır."""


def _with_params(url: str, params: dict | None) -> str:
    if not params:
        return url
    sep = "&" if "?" in url else "?"
    return url + sep + urllib.parse.urlencode(params, doseq=True)


def get(
    url: str,
    params: dict | None = None,
    *,
    timeout: int = DEFAULT_TIMEOUT,
    retries: int = DEFAULT_RETRIES,
    headers: dict | None = None,
    encoding: str | None = None,
    data: bytes | None = None,
    method: str | None = None,
) -> bytes | str:
    """GET isteği atar. 3 deneme, üstel geri çekilme, sıkıştırma desteği."""
    target = _with_params(url, params)
    hdrs = {
        "User-Agent": USER_AGENT,
        "Accept": "*/*",
        "Accept-Encoding": "gzip, deflate",
    }
    if headers:
        hdrs.update(headers)

    last_error = "bilinmeyen hata"
    for attempt in range(max(1, retries)):
        try:
            req = urllib.request.Request(target, data=data, headers=hdrs, method=method)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                enc = (resp.headers.get("Content-Encoding") or "").lower()
                if enc == "gzip":
                    raw = gzip.decompress(raw)
                elif enc == "deflate":
                    raw = zlib.decompress(raw)
                if encoding:
                    return raw.decode(encoding, errors="replace")
                return raw
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                detail = exc.read()[:200].decode("utf-8", errors="replace").replace("\n", " ")
            except Exception:  # noqa: BLE001
                pass
            last_error = f"HTTP {exc.code} {detail}".strip()
            # Kalıcı ret ya da kota sinyali: tekrar denemek kaynağı daha da
            # kızdırır (CelesTrak gibi servisler IP'yi firewall'a alır).
            if exc.code in (400, 401, 403, 404, 429, 503):
                raise FetchError(
                    f"{target} reddedildi (HTTP {exc.code}); yeniden denenmedi"
                ) from exc
        except urllib.error.URLError as exc:
            last_error = f"ağ hatası: {exc.reason}"
        except (socket.timeout, TimeoutError):
            last_error = "zaman aşımı"
        except (OSError, ValueError) as exc:
            last_error = f"istek hatası: {exc}"

        if attempt < retries - 1:
            time.sleep(min(8.0, (2 ** attempt) + random.random() * 0.4))

    raise FetchError(f"{target} alınamadı ({last_error})")


def get_text(url: str, *, encoding: str = "utf-8", **kwargs) -> str:
    result = get(url, encoding=encoding, **kwargs)
    return result if isinstance(result, str) else result.decode(encoding, errors="replace")


def get_bytes(url: str, **kwargs) -> bytes:
    result = get(url, **kwargs)
    return result if isinstance(result, bytes) else result.encode("utf-8")


def get_json(url: str, **kwargs):
    text = get_text(url, **kwargs)
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise FetchError(f"{url} JSON çözülemedi: {exc}") from exc
