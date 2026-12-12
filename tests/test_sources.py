"""Kaynak ayrıştırma ve URL doğrulama testleri (stdlib unittest, ağ kullanmaz)."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from collector import schema  # noqa: E402
from collector.sources import gazete  # noqa: E402


class SafeUrlTest(unittest.TestCase):
    def test_accepts_http_and_https(self):
        self.assertEqual(schema.safe_url("https://ornek.com/yol"), "https://ornek.com/yol")
        self.assertEqual(schema.safe_url("http://ornek.com/"), "http://ornek.com/")

    def test_rejects_dangerous_schemes(self):
        for value in (
            "javascript:alert(1)",
            "JaVaScRiPt:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "file:///etc/passwd",
            "//evil.example/yol",
            "/goreli/yol",
            "",
            None,
        ):
            self.assertEqual(schema.safe_url(value), "", str(value))

    def test_rejects_credentials(self):
        self.assertEqual(schema.safe_url("https://kullanici:parola@ornek.com/"), "")

    def test_joins_relative_with_base(self):
        self.assertEqual(
            schema.safe_url("/eskiler/20260101-1.pdf", base="https://www.resmigazete.gov.tr/"),
            "https://www.resmigazete.gov.tr/eskiler/20260101-1.pdf",
        )


class GazetteTest(unittest.TestCase):
    def test_parser_keeps_relative_links_and_drops_javascript(self):
        parser = gazete._FihristParser()
        parser.feed(
            '<div class="html-title">Birinci B\u00f6l\u00fcm</div>'
            '<div class="fihrist-item"><a href="/eskiler/20260101-1.pdf">Madde bir</a></div>'
            '<div class="fihrist-item"><a href="javascript:alert(1)">K\u00f6t\u00fc</a></div>'
            '<div class="fihrist-item"><a href="data:text/html,x">Veri</a></div>'
        )
        parser.close()
        urls = [item["url"] for section in parser.sections for item in section["items"]]
        self.assertEqual(urls, ["https://www.resmigazete.gov.tr/eskiler/20260101-1.pdf"])

    def test_parser_extracts_issue_number(self):
        parser = gazete._FihristParser()
        parser.feed(
            '<span id="spanGazeteTarih">'
            "12 Aral\u0131k 2026 Tarihli ve 33458 Say\u0131l\u0131 Resm\u00ee Gazete"
            "</span>"
            '<div class="html-title">Birinci B\u00f6l\u00fcm</div>'
            '<div class="fihrist-item"><a href="/eskiler/20261212-1.pdf">Madde</a></div>'
        )
        parser.close()
        self.assertEqual(parser.issue_no, "33458")

    def test_parser_leaves_issue_number_empty_when_absent(self):
        parser = gazete._FihristParser()
        parser.feed('<div class="html-title">Birinci B\u00f6l\u00fcm</div>')
        parser.close()
        self.assertIsNone(parser.issue_no)


if __name__ == "__main__":
    unittest.main()
