"""HTTP yardımcıları: yeniden deneme, üstel geri çekilme, sıkıştırma, UA.

Üçüncü parti bağımlılık yoktur; yalnızca standart kütüphane kullanılır.
400/401/403/404/429/503 yanıtları kalıcı ret veya kota sayılır ve tekrar
denenmez; sunucuyu yormamak için ilk hatada durulur.
"""
from __future__ import annotations

import ipaddress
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
# Tek bir istekte en fazla 2 deneme: kalıcı hatalarda sunucuyu üçüncü kez
# yormamak için. 429/503 gibi kota sinyalleri zaten hiç denenmez.
DEFAULT_RETRIES = 2
# Tek bir yanıtın belleğe alınacağı üst sınır. Açılmış gzip/deflate de
# aynı sınıra tabidir; böylece bozuk veya ele geçirilmiş bir uç nokta
# runner'ı OOM'a düşüremez.
DEFAULT_MAX_BYTES = 32 * 1024 * 1024
MAX_REDIRECTS = 10


class FetchError(RuntimeError):
    """Kaynak alınamadığında fırlatılır; mesaj manifest'e yazılır."""


def _with_params(url: str, params: dict | None) -> str:
    if not params:
        return url
    sep = "&" if "?" in url else "?"
    return url + sep + urllib.parse.urlencode(params, doseq=True)


def _validate_url(url: str) -> None:
    """Yalnızca HTTPS ve genel bir host içeren URL'leri kabul et."""
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname:
        raise FetchError(f"geçersiz URL (HTTPS gerekli): {url}")
    if parsed.username or parsed.password:
        raise FetchError(f"URL kimlik bilgisi içeremez: {parsed.hostname}")
    if not _is_public_host(parsed.hostname):
        raise FetchError(f"özel veya çözülemeyen adres reddedildi: {parsed.hostname}")


def _is_public_host(host: str) -> bool:
    """Host'un çözdüğü tüm adresler genel (global) mi?

    SSRF sertleştirmesi: yönlendirmeler özel, loopback, link-local veya
    rezerve adreslere gidemez. DNS çözümlemesi ile bağlantı arasında
    rebinding teorik olarak mümkündür; kaynaklar sabit ve HTTPS olduğu
    için bu katman ikinci savunma hattıdır.
    """
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        return False
    if not infos:
        return False
    for info in infos:
        addr = str(info[4][0]).split("%", 1)[0]
        try:
            ip = ipaddress.ip_address(addr)
        except ValueError:
            return False
        if not ip.is_global:
            return False
    return True


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Yönlendirmelerde şema ve hedef adresini doğrular."""

    max_redirections = MAX_REDIRECTS

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urllib.parse.urlsplit(newurl)
        if parsed.scheme != "https" or not parsed.hostname:
            raise FetchError(f"güvenli olmayan yönlendirme reddedildi: {newurl}")
        if parsed.username or parsed.password:
            raise FetchError(f"yönlendirme kimlik bilgisi içeremez: {parsed.hostname}")
        if not _is_public_host(parsed.hostname):
            raise FetchError(f"özel adrese yönlendirme reddedildi: {parsed.hostname}")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open(req: urllib.request.Request, timeout: int):
    opener = urllib.request.build_opener(_SafeRedirectHandler)
    return opener.open(req, timeout=timeout)


def _read_limited(resp, max_bytes: int, deadline: float | None = None) -> bytes:
    """Gövdeyi parça parça oku; sınırı veya toplam süreyi aşınca FetchError at.

    Soket zaman aşımı her okuma içindir; çok yavaş damlatan bir sunucu tek
    başına onu aşamaz ama toplam süreyi uzatabilir. `deadline` (monotonic)
    verilirse okumalar arasında bu sınır da denetlenir.
    """
    chunks: list[bytes] = []
    total = 0
    while True:
        if deadline is not None and time.monotonic() > deadline:
            raise FetchError("yanıt toplam süre sınırını aştı")
        chunk = resp.read(64 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise FetchError(f"yanıt {max_bytes} bayt sınırını aştı")
        chunks.append(chunk)
    return b"".join(chunks)


def _decompress_limited(raw: bytes, encoding: str, max_bytes: int) -> bytes:
    """gzip/deflate gövdeyi sınırlı aç; decompression bomb'ı reddet."""
    if encoding == "gzip":
        wbits = 16 + zlib.MAX_WBITS
    elif encoding == "deflate":
        wbits = zlib.MAX_WBITS
    else:
        return raw

    out = bytearray()
    data = raw
    try:
        while data:
            obj = zlib.decompressobj(wbits)
            out += obj.decompress(data, max_bytes + 1 - len(out))
            if len(out) > max_bytes or obj.unconsumed_tail:
                raise FetchError(f"açılmış yanıt {max_bytes} bayt sınırını aştı")
            out += obj.flush()
            if len(out) > max_bytes:
                raise FetchError(f"açılmış yanıt {max_bytes} bayt sınırını aştı")
            # gzip birden çok üyeyi art arda taşıyabilir (RFC 1952).
            # Kalan bayt varsa yeni bir üye olarak açılmaya devam edilir;
            # deflate'te artık bayt beklenmez.
            data = obj.unused_data if encoding == "gzip" else b""
    except zlib.error as exc:
        raise FetchError(f"{encoding} gövdesi açılamadı: {exc}") from exc
    return bytes(out)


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
    max_bytes: int = DEFAULT_MAX_BYTES,
    total_timeout: float | None = None,
) -> bytes | str:
    """GET isteği atar. 2 deneme, üstel geri çekilme, sıkıştırma desteği.

    `total_timeout`, tüm denemelerin toplam duvar saati bütçesidir; verilmezse
    `timeout * retries` kullanılır. Böylece yavaş damlatan bir sunucu tek bir
    isteği dakikalarca açık tutamaz.
    """
    target = _with_params(url, params)
    _validate_url(target)
    max_bytes = max(1024, int(max_bytes))
    budget = float(total_timeout) if total_timeout is not None else float(timeout) * max(1, retries)
    deadline = time.monotonic() + max(1.0, budget)
    hdrs = {
        "User-Agent": USER_AGENT,
        "Accept": "*/*",
        "Accept-Encoding": "gzip, deflate",
    }
    if headers:
        hdrs.update(headers)

    last_error = "bilinmeyen hata"
    for attempt in range(max(1, retries)):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            last_error = "toplam süre sınırı aşıldı"
            break
        attempt_timeout = max(1, int(min(timeout, remaining)))
        try:
            req = urllib.request.Request(target, data=data, headers=hdrs, method=method)
            with _open(req, attempt_timeout) as resp:
                raw = _read_limited(resp, max_bytes, deadline)
                enc = (resp.headers.get("Content-Encoding") or "").lower()
                if enc in ("gzip", "deflate"):
                    raw = _decompress_limited(raw, enc, max_bytes)
                if encoding:
                    return raw.decode(encoding, errors="replace")
                return raw
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                detail = exc.read(200).decode("utf-8", errors="replace").replace("\n", " ")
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
            remaining = deadline - time.monotonic()
            if remaining <= 1:
                last_error = "toplam süre sınırı aşıldı"
                break
            time.sleep(min(8.0, (2 ** attempt) + random.random() * 0.4, remaining - 0.5))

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
