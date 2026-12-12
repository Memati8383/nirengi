"""Toplayıcının davranış testleri (stdlib unittest, ağ kullanmaz).

Çalıştırma:
    python -m unittest discover -s tests -v
"""
from __future__ import annotations

import sys
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from collector import main as M  # noqa: E402


def _spec(**extra) -> dict:
    spec = {
        "id": "test",
        "name": "Test",
        "min_interval": 0,
        "stale_after": 60,
        "collector": lambda: {"data": {"features": []}, "count": 1},
    }
    spec.update(extra)
    return spec


class CooldownTest(unittest.TestCase):
    def test_cooldown_blocks_and_preserves_error(self):
        calls = []

        def collect():
            calls.append(1)
            raise RuntimeError("çağrılmamalıydı")

        spec = _spec(collector=collect, failure_cooldown=1800)
        prev = {
            "id": "test",
            "last_error_at": M.schema.iso(),
            "last_error": "FetchError: önceki hata",
            "failures": 2,
            "last_success": None,
            "count": 7,
        }
        entry, status = M.run_source(spec, prev, force=False)
        self.assertEqual(calls, [])
        self.assertTrue(status.startswith("beklemede"), status)
        self.assertEqual(entry["last_error"], prev["last_error"])
        self.assertEqual(entry["count"], 7)

    def test_force_bypasses_cooldown_and_counts_failures(self):
        calls = []

        def collect():
            calls.append(1)
            raise RuntimeError("ağ yok")

        spec = _spec(collector=collect, failure_cooldown=1800)
        prev = {"id": "test", "last_error_at": M.schema.iso(), "failures": 2}
        entry, status = M.run_source(spec, prev, force=True)
        self.assertEqual(len(calls), 1)
        self.assertTrue(status.startswith("HATA"), status)
        self.assertEqual(entry["failures"], 3)
        self.assertIsNotNone(entry["duration_ms"])

    def test_min_interval_skips_network(self):
        calls = []
        spec = _spec(collector=lambda: calls.append(1) or {"data": {"features": []}, "count": 1},
                     min_interval=3600)
        prev = {"id": "test", "last_success": M.schema.iso(), "count": 3}
        entry, status = M.run_source(spec, prev, force=False)
        self.assertEqual(calls, [])
        self.assertEqual(entry["count"], 3)
        self.assertTrue(status.startswith("beklemede"), status)

    def test_cooldown_refreshes_stale_flag(self):
        spec = _spec(collector=lambda: {"count": 1}, failure_cooldown=1800)
        prev = {
            "id": "test",
            "last_success": "2020-01-01T00:00:00Z",
            "last_error_at": M.schema.iso(),
            "failures": 1,
            "count": 7,
            "stale": False,
        }
        entry, status = M.run_source(spec, prev, force=False)
        self.assertTrue(status.startswith("beklemede"), status)
        self.assertTrue(entry["stale"])


class ManifestTest(unittest.TestCase):
    def test_unchanged_sources_keep_generated_at(self):
        old = {"generated_at": "2026-01-01T00:00:00Z", "sources": [{"id": "a", "count": 1}]}
        manifest, changed = M.build_manifest(old, [{"id": "a", "count": 1}])
        self.assertFalse(changed)
        self.assertEqual(manifest["generated_at"], old["generated_at"])
        self.assertTrue(manifest["last_run_at"].endswith("Z"))
        self.assertEqual(manifest["site"], "nirengi")

    def test_changed_sources_advance_generated_at(self):
        old = {"generated_at": "2026-01-01T00:00:00Z", "sources": [{"id": "a", "count": 1}]}
        manifest, changed = M.build_manifest(old, [{"id": "a", "count": 2}])
        self.assertTrue(changed)
        self.assertNotEqual(manifest["generated_at"], old["generated_at"])
        self.assertTrue(manifest["last_run_at"].endswith("Z"))


class DryRunTest(unittest.TestCase):
    def test_dry_run_writes_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            old_dir = M.DATA_DIR
            M.DATA_DIR = Path(tmp)
            try:
                spec = _spec(file="ornek.json")
                M.run_source(spec, {}, force=True, dry_run=True)
                self.assertFalse((Path(tmp) / "ornek.json").exists())
                M.run_source(spec, {}, force=True)
                self.assertTrue((Path(tmp) / "ornek.json").exists())
            finally:
                M.DATA_DIR = old_dir


class ConcurrencyTest(unittest.TestCase):
    def test_same_group_runs_serially(self):
        state = {"active": 0, "peak": 0}
        guard = threading.Lock()

        def collect():
            with guard:
                state["active"] += 1
                state["peak"] = max(state["peak"], state["active"])
            time.sleep(0.05)
            with guard:
                state["active"] -= 1
            return {"data": {"features": []}, "count": 1}

        specs = [_spec(id=f"g{i}", collector=collect, group="test-grup") for i in range(3)]
        with ThreadPoolExecutor(max_workers=3) as pool:
            list(pool.map(lambda s: M.run_source(s, {}, force=True), specs))
        self.assertEqual(state["peak"], 1)

    def test_ungrouped_sources_run_in_parallel(self):
        state = {"active": 0, "peak": 0}
        guard = threading.Lock()

        def collect():
            with guard:
                state["active"] += 1
                state["peak"] = max(state["peak"], state["active"])
            time.sleep(0.15)
            with guard:
                state["active"] -= 1
            return {"data": {"features": []}, "count": 1}

        specs = [_spec(id=f"p{i}", collector=collect) for i in range(3)]
        with ThreadPoolExecutor(max_workers=3) as pool:
            list(pool.map(lambda s: M.run_source(s, {}, force=True), specs))
        self.assertEqual(state["peak"], 3)


class WriteJsonTest(unittest.TestCase):
    def test_unchanged_payload_is_not_rewritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "veri.json"
            payload = {"a": 1, "b": "çğış"}
            self.assertTrue(M.schema.write_json(path, payload))
            first = path.read_bytes()
            self.assertTrue(first.endswith(b"\n"))
            self.assertFalse(M.schema.write_json(path, payload))
            self.assertEqual(path.read_bytes(), first)

    def test_changed_payload_is_rewritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "veri.json"
            self.assertTrue(M.schema.write_json(path, {"a": 1}))
            self.assertTrue(M.schema.write_json(path, {"a": 2}))
            self.assertIn(b'"a":2', path.read_bytes())


class FrequencyPolicyTest(unittest.TestCase):
    """Ücretsiz uç noktaları yormamak için toplama aralıkları seyrek tutulur."""

    def test_no_source_fetched_more_often_than_15_minutes(self):
        for spec in M.SOURCE_SPECS:
            self.assertGreaterEqual(spec["min_interval"], 900, spec["id"])

    def test_stale_after_exceeds_interval(self):
        for spec in M.SOURCE_SPECS:
            self.assertGreater(spec["stale_after"], spec["min_interval"], spec["id"])

    def test_default_cooldown_backs_off_with_failures(self):
        calls = []
        spec = _spec(collector=lambda: calls.append(1) or {"count": 1})
        prev = {"id": "test", "last_error_at": M.schema.iso(), "failures": 4}
        entry, status = M.run_source(spec, prev, force=False)
        self.assertEqual(calls, [])
        self.assertIn("/ 7200s", status)


if __name__ == "__main__":
    unittest.main()
