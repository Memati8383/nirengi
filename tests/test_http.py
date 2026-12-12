"""HTTP sertleştirme testleri (stdlib unittest, ağ kullanmaz).

Çalıştırma:
    python -m unittest discover -s tests -v
"""
from __future__ import annotations

import gzip
import io
import socket
import sys
import time
import unittest
import zlib
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from collector import http  # noqa: E402


class UrlTest(unittest.TestCase):
    def test_rejects_non_http_scheme(self):
        with self.assertRaises(http.FetchError):
            http._validate_url("file:///etc/passwd")
        with self.assertRaises(http.FetchError):
            http._validate_url("ftp://example.com/veri.json")

    @mock.patch("collector.http._is_public_host", return_value=True)
    def test_rejects_plain_http(self, _public):
        with self.assertRaises(http.FetchError):
            http._validate_url("http://example.com/veri.json")

    @mock.patch("collector.http._is_public_host", return_value=True)
    def test_accepts_https(self, _public):
        http._validate_url("https://example.com/veri.json")

    @mock.patch("collector.http._is_public_host", return_value=False)
    def test_rejects_private_host(self, _public):
        with self.assertRaises(http.FetchError):
            http._validate_url("https://127.0.0.1/veri.json")

    @mock.patch("collector.http._is_public_host", return_value=True)
    def test_rejects_credentials(self, _public):
        with self.assertRaises(http.FetchError):
            http._validate_url("https://kullanici:parola@example.com/veri.json")


class PublicHostTest(unittest.TestCase):
    def _addrinfo(self, *adresler):
        return [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", (adres, 0))
            for adres in adresler
        ]

    @mock.patch("collector.http.socket.getaddrinfo")
    def test_public_address(self, gai):
        gai.return_value = self._addrinfo("93.184.216.34")
        self.assertTrue(http._is_public_host("example.com"))

    @mock.patch("collector.http.socket.getaddrinfo")
    def test_loopback_and_private_rejected(self, gai):
        for adres in ("127.0.0.1", "10.0.0.5", "192.168.1.2", "169.254.1.1", "::1"):
            gai.return_value = self._addrinfo(adres)
            self.assertFalse(http._is_public_host("ic.example"), adres)

    @mock.patch("collector.http.socket.getaddrinfo")
    def test_mixed_answer_rejected(self, gai):
        gai.return_value = self._addrinfo("93.184.216.34", "10.0.0.5")
        self.assertFalse(http._is_public_host("example.com"))

    @mock.patch("collector.http.socket.getaddrinfo", side_effect=OSError("yok"))
    def test_dns_failure_rejected(self, _gai):
        self.assertFalse(http._is_public_host("yok.example"))


class LimitedReadTest(unittest.TestCase):
    def test_reads_up_to_limit(self):
        self.assertEqual(http._read_limited(io.BytesIO(b"abc"), 10), b"abc")

    def test_raises_when_body_exceeds_limit(self):
        with self.assertRaises(http.FetchError):
            http._read_limited(io.BytesIO(b"x" * 1000), 64)

    def test_raises_when_total_deadline_passed(self):
        with self.assertRaises(http.FetchError):
            http._read_limited(io.BytesIO(b"abc"), 10, time.monotonic() - 1)


class DecompressTest(unittest.TestCase):
    def test_gzip_roundtrip(self):
        raw = gzip.compress(b"nirengi" * 100)
        self.assertEqual(http._decompress_limited(raw, "gzip", 4096), b"nirengi" * 100)

    def test_gzip_multi_member(self):
        raw = gzip.compress(b"bir") + gzip.compress(b"iki")
        self.assertEqual(http._decompress_limited(raw, "gzip", 4096), b"biriki")

    def test_deflate_roundtrip(self):
        raw = zlib.compress(b"nirengi" * 100)
        self.assertEqual(http._decompress_limited(raw, "deflate", 4096), b"nirengi" * 100)

    def test_bomb_is_rejected(self):
        raw = gzip.compress(b"\0" * (1024 * 1024))
        with self.assertRaises(http.FetchError):
            http._decompress_limited(raw, "gzip", 2048)

    def test_broken_body_is_rejected(self):
        with self.assertRaises(http.FetchError):
            http._decompress_limited(b"gzip degil", "gzip", 2048)


class GetLimitTest(unittest.TestCase):
    class _Response:
        def __init__(self, body: bytes, encoding: str = ""):
            self._body = io.BytesIO(body)
            self.headers = {"Content-Encoding": encoding}

        def read(self, size: int) -> bytes:
            return self._body.read(size)

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    def _get(self, response: "_Response", **kwargs):
        with mock.patch("collector.http._validate_url"), \
             mock.patch("collector.http._open", return_value=response):
            return http.get("https://example.com/veri", retries=1, **kwargs)

    def test_body_limit_applies(self):
        with self.assertRaises(http.FetchError):
            self._get(self._Response(b"x" * 5000), max_bytes=1024)

    def test_gzip_limit_applies(self):
        body = gzip.compress(b"\0" * 10000)
        with self.assertRaises(http.FetchError):
            self._get(self._Response(body, "gzip"), max_bytes=1024)

    def test_plain_body_returns(self):
        self.assertEqual(self._get(self._Response(b"veri")), b"veri")


if __name__ == "__main__":
    unittest.main()
