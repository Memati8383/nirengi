"""Kaynak ayrıştırma ve URL doğrulama testleri (stdlib unittest, ağ kullanmaz)."""
from __future__ import annotations

import json
import sys
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from collector import schema  # noqa: E402
from collector.provinces import PROVINCES  # noqa: E402
from collector.sources import gazete, osm, planes  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def _fold(text: str) -> str:
    """Ad karşılaştırması için aksanları sadeleştirir (Hakkâri = Hakkari)."""
    return text.translate(str.maketrans("çğıöşüâîû", "cgiosuaiu")).lower()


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

    def test_collect_reports_structure_change(self):
        with mock.patch.object(gazete.http, "get_text", return_value="<html><body>yeni tasar\u0131m</body></html>"):
            with self.assertRaises(RuntimeError) as ctx:
                gazete.collect()
        self.assertIn("tan\u0131nmad\u0131", str(ctx.exception))


class PlanesTest(unittest.TestCase):
    @staticmethod
    def _aircraft(flight: str) -> dict:
        return {"lat": 41.0, "lon": 29.0, "alt_baro": 10000, "flight": flight}

    def test_adsb_budget_stops_early(self):
        errors = []
        calls = []

        def fake_get(*args, **kwargs):
            calls.append(1)
            raise RuntimeError("yok")

        clock = {"t": 0.0}

        def fake_monotonic():
            clock["t"] += 10.0
            return clock["t"]

        with mock.patch.object(planes.http, "get_json", side_effect=fake_get), \
             mock.patch.object(planes.time, "monotonic", side_effect=fake_monotonic):
            seen = planes._adsb_seen(errors)

        self.assertEqual(seen, {})
        self.assertLess(len(calls), len(planes.CENTERS))
        self.assertTrue(any("b\u00fct\u00e7e" in item for item in errors), errors)

    def test_majority_adsb_failure_uses_opensky(self):
        def fake_adsb(errors):
            errors.extend(["merkez"] * 6)
            return {"abc": (1.0, self._aircraft("TEST"))}

        def fake_opensky():
            return {"def": (2.0, self._aircraft("BAK"))}

        with mock.patch.object(planes, "_adsb_seen", side_effect=fake_adsb), \
             mock.patch.object(planes, "_opensky_seen", side_effect=fake_opensky):
            result = planes.collect()

        self.assertEqual(result["count"], 1)
        self.assertEqual(result["data"]["source"], "OpenSky")
        self.assertIn("OpenSky", result["note"])

    def test_minor_adsb_failure_keeps_adsb(self):
        def fake_adsb(errors):
            errors.extend(["tek"] * 2)
            return {"abc": (1.0, self._aircraft("TEST"))}

        with mock.patch.object(planes, "_adsb_seen", side_effect=fake_adsb), \
             mock.patch.object(planes, "_opensky_seen") as opensky:
            result = planes.collect()

        opensky.assert_not_called()
        self.assertEqual(result["data"]["source"], "adsb.lol")
        self.assertIn("2 merkez", result["note"])


class ProvinceCoordinateTest(unittest.TestCase):
    """Hava durumu ve hava kalitesi bu koordinatları "il merkezi" diye kullanır."""

    def test_every_coordinate_inside_its_own_bbox(self):
        path = ROOT / "docs" / "data" / "settlements" / "provinces.json"
        payload = json.loads(path.read_text(encoding="utf-8"))
        reference = {_fold(item["name"]): item for item in payload["provinces"]}
        self.assertEqual(len(PROVINCES), 81)
        checked = 0
        for name, lat, lon in PROVINCES:
            item = reference.get(_fold(name))
            self.assertIsNotNone(item, f"yerleşim dizininde bulunamadı: {name}")
            west, south, east, north = item["bbox"]
            self.assertTrue(
                west - 0.02 <= lon <= east + 0.02
                and south - 0.02 <= lat <= north + 0.02,
                f"{name} kendi bbox'ının dışında: {lat}, {lon}",
            )
            checked += 1
        self.assertEqual(checked, 81)


class XmlEntityTest(unittest.TestCase):
    def test_accepts_plain_xml(self):
        schema.reject_xml_entities(b'<?xml version="1.0"?><root><a>1</a></root>')

    def test_rejects_internal_entities(self):
        with self.assertRaises(RuntimeError):
            schema.reject_xml_entities(
                b'<!DOCTYPE lolz [<!ENTITY lol "lol">]><lolz>&lol;</lolz>'
            )


class OverpassCapTest(unittest.TestCase):
    def _overpass(self, count: int, cap: int):
        with mock.patch.object(
            osm.http, "get_json", return_value={"elements": [{}] * count}
        ), mock.patch.object(osm.time, "sleep", return_value=None):
            return osm._overpass("sorgu", "test", cap, time.monotonic() + 60)

    def test_marks_truncated_when_cap_reached(self):
        elements, cut = self._overpass(10, 10)
        self.assertEqual(len(elements), 10)
        self.assertTrue(cut)

    def test_not_truncated_below_cap(self):
        _, cut = self._overpass(9, 10)
        self.assertFalse(cut)


if __name__ == "__main__":
    unittest.main()
