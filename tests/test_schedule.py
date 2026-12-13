"""Cron ayrıştırma ve zamanlama gecikmesi testleri (stdlib unittest, ağ kullanmaz).

Çalıştırma:
    python -m unittest discover -s tests -v
"""
from __future__ import annotations

import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from collector import schedule as S  # noqa: E402


def utc(year: int, month: int, day: int, hour: int = 0, minute: int = 0, second: int = 0) -> datetime:
    return datetime(year, month, day, hour, minute, second, tzinfo=timezone.utc)


class ParseTest(unittest.TestCase):
    def test_list_and_wildcards(self):
        parsed = S.parse("9,29,49 * * * *")
        self.assertEqual(parsed["minute"]["values"], {9, 29, 49})
        self.assertEqual(len(parsed["hour"]["values"]), 24)
        self.assertTrue(parsed["hour"]["any"])
        self.assertFalse(parsed["minute"]["any"])

    def test_step_range_and_single(self):
        self.assertEqual(S.parse("*/20 * * * *")["minute"]["values"], {0, 20, 40})
        self.assertEqual(S.parse("10-20/5 * * * *")["minute"]["values"], {10, 15, 20})
        self.assertEqual(S.parse("7 * * * *")["minute"]["values"], {7})

    def test_weekday_seven_is_sunday(self):
        self.assertEqual(S.parse("0 0 * * 7")["weekday"]["values"], {0})
        self.assertEqual(S.parse("0 0 * * 1,7")["weekday"]["values"], {0, 1})

    def test_invalid_expressions(self):
        for expr in ("9,29 * * *", "60 * * * *", "*/0 * * * *", "a * * * *", ""):
            with self.assertRaises(S.CronError):
                S.parse(expr)


class LastSlotTest(unittest.TestCase):
    def test_current_minute_counts(self):
        self.assertEqual(S.last_slot("9,29,49 * * * *", utc(2026, 12, 13, 2, 9, 30)), utc(2026, 12, 13, 2, 9))

    def test_before_first_slot_uses_previous_hour(self):
        self.assertEqual(S.last_slot("9,29,49 * * * *", utc(2026, 12, 13, 2, 5, 0)), utc(2026, 12, 13, 1, 49))

    def test_step_expression(self):
        self.assertEqual(S.last_slot("*/20 * * * *", utc(2026, 12, 13, 2, 7, 0)), utc(2026, 12, 13, 2, 0))

    def test_weekday_restriction(self):
        # 2026-12-13 pazar; en son pazartesi 00:00 -> 2026-12-07.
        self.assertEqual(S.last_slot("0 0 * * 1", utc(2026, 12, 13, 10, 0)), utc(2026, 12, 7, 0, 0))

    def test_day_or_weekday(self):
        # İkisi de kısıtlıysa cron "veya" uygular: 13'ü (pazar) 00:00 kazanır.
        self.assertEqual(S.last_slot("0 0 13 * 5", utc(2026, 12, 14, 10, 0)), utc(2026, 12, 13, 0, 0))

    def test_impossible_date_returns_none(self):
        self.assertIsNone(S.last_slot("0 0 31 2 *", utc(2026, 12, 13, 10, 0)))


class DispatchTest(unittest.TestCase):
    def test_schedule_lag_and_gap(self):
        info = S.dispatch(
            "schedule",
            "9,29,49 * * * *",
            started_at=utc(2026, 12, 13, 2, 50, 0),
            previous_run_at="2026-12-13T01:59:39Z",
        )
        self.assertEqual(info["event"], "schedule")
        self.assertEqual(info["slot"], "2026-12-13T02:49:00Z")
        self.assertEqual(info["lag_seconds"], 60)
        self.assertEqual(info["gap_seconds"], 3021)

    def test_manual_dispatch_has_no_slot(self):
        info = S.dispatch("workflow_dispatch", None, started_at=utc(2026, 12, 13, 2, 50, 0))
        self.assertEqual(info["event"], "workflow_dispatch")
        self.assertIsNone(info["slot"])
        self.assertIsNone(info["lag_seconds"])
        self.assertIsNone(info["gap_seconds"])

    def test_missing_event_returns_none(self):
        self.assertIsNone(S.dispatch(None, "9,29,49 * * * *"))
        self.assertIsNone(S.dispatch("", "9,29,49 * * * *"))

    def test_broken_cron_does_not_raise(self):
        info = S.dispatch("schedule", "bozuk", started_at=utc(2026, 12, 13, 2, 50, 0))
        self.assertIsNone(info["slot"])
        self.assertEqual(info["cron"], "bozuk")

    def test_bad_previous_run_at_is_ignored(self):
        info = S.dispatch(
            "schedule",
            "9,29,49 * * * *",
            started_at=utc(2026, 12, 13, 2, 50, 0),
            previous_run_at="dün",
        )
        self.assertIsNone(info["gap_seconds"])


if __name__ == "__main__":
    unittest.main()
