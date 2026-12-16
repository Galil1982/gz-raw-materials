"""Collection timestamps describe verified inputs, never an inferred quote hour."""
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import date, datetime, timezone
from pathlib import Path
from unittest.mock import patch

from cryptography.hazmat.primitives.asymmetric import ec

import fetch as f
import publish_data as publish


FIRST, LAST = date(2019, 1, 2), date(2019, 1, 4)
STAMP = "2026-12-14T08:01:02Z"


class Tests(unittest.TestCase):
    def test_stamp_is_aware_utc_and_records_now(self):
        before = datetime.now(timezone.utc).replace(microsecond=0)
        stamp = f.utc_stamp()
        after = datetime.now(timezone.utc)
        parsed = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
        self.assertTrue(stamp.endswith("Z"))
        self.assertEqual(parsed.utcoffset().total_seconds(), 0)
        self.assertLessEqual(before, parsed)
        self.assertLessEqual(parsed, after)

    def test_collection_stamps_sources_and_derived_inherit_oldest_input(self):
        ids = {"lme_cu_cash", "lme_zn_cash", "comex_hg", "comex_hg_t", "brass_idx"}
        config = {**f.CFG, "series": [c for c in f.CFG["series"] if c["id"] in ids],
                  "derived": [c for c in f.CFG["derived"] if c["id"] in ids]}
        times = [STAMP, "2026-12-14T08:02:03Z", "2026-12-14T08:03:04Z"]

        def collect(c, series):
            if "formula" in c:
                return f.derive(c, series)
            values = {FIRST: 100.0, LAST: 101.0}
            return values, dict.fromkeys(values, f.source_name(c)), ""

        with (tempfile.TemporaryDirectory() as temp, redirect_stdout(io.StringIO()),
              patch.object(f, "CFG", config), patch.object(f, "EXPECTED", ids),
              patch.object(f, "START", FIRST), patch.object(f, "TODAY", LAST),
              patch.object(f, "collect", side_effect=collect),
              patch.object(f, "utc_stamp", side_effect=times) as clock,
              patch("audit_data.audit")):
            root = Path(temp)
            self.assertEqual(f.main(root), 0)
            meta = json.loads((root / "data/latest.json").read_text())["series"]
            self.assertEqual(clock.call_count, 3)
            self.assertEqual(meta["lme_cu_cash"]["collected_at"], times[0])
            self.assertEqual(meta["lme_zn_cash"]["collected_at"], times[1])
            self.assertEqual(meta["comex_hg_t"]["collected_at"], times[2])
            self.assertEqual(meta["brass_idx"]["collected_at"], times[0])
            # Existing observations remain daily; a collection hour is not added to prices.
            rows = json.loads((root / "data/comex_hg_t.json").read_text())["rows"]
            self.assertEqual(set(rows[-1]), {"date", "value", "source"})
            self.assertEqual(rows[-1]["date"], str(LAST))

    def test_failed_collection_preserves_previous_timestamp_and_snapshot(self):
        with (tempfile.TemporaryDirectory() as temp, redirect_stdout(io.StringIO()),
              patch.object(f, "collect", side_effect=OSError("fixture outage")),
              patch.object(f, "utc_stamp") as clock):
            root = Path(temp)
            path = root / "data/latest.json"
            path.parent.mkdir()
            previous = json.dumps({"series": {"jtgroup": {"collected_at": STAMP}}})
            path.write_text(previous)
            self.assertEqual(f.main(root), 1)
            self.assertEqual(path.read_text(), previous)
            clock.assert_not_called()

    def test_closing_export_requires_explicit_collection_timestamp(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            values = {FIRST: 100.0, LAST: 101.0}
            plain = publish.close_files(folder, values)
            self.assertNotIn("collected_at", plain)
            stamped = publish.close_files(folder, values, STAMP)
            self.assertEqual(stamped["collected_at"], STAMP)
            self.assertEqual(stamped["last"], str(LAST))

    def test_encryption_preserves_timestamp_and_leaves_legacy_time_unknown(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            raw, target = root / "raw", root / "published"
            values = {FIRST: 100.0, LAST: 101.0}
            labels = dict.fromkeys(values, "Synthetic source")
            series = {sid: (values, labels, "") for sid in ("jtgroup", "lme_cu_cash")}
            results = {sid: {"status": "OK", "unit": "USD/t", "last_value": 101.0}
                       for sid in series}
            results["jtgroup"]["collected_at"] = STAMP
            f.export(raw, series, results, "2026-12-14 12:30 UTC")
            key = ec.generate_private_key(ec.SECP256R1())
            publish.prepare(raw, target, publish.public(key), None)
            meta = json.loads((target / "latest.json").read_text())["series"]
            self.assertEqual(meta["jtgroup"]["collected_at"], STAMP)
            self.assertNotIn("collected_at", meta["lme_cu_cash"])
            self.assertTrue(meta["lme_cu_cash"]["private"])
            self.assertNotIn("last_value", meta["lme_cu_cash"])
            box = json.loads((target / "lme_cu_cash.json").read_text())
            self.assertIn("sealed", box)
            self.assertNotIn("rows", box)

    def publish_run_fixture(self, run_id):
        with (tempfile.TemporaryDirectory() as temp,
              patch.dict(publish.os.environ, {}, clear=True),
              patch.object(f, "utc_stamp", side_effect=AssertionError("Publisher must not check the clock"))):
            if run_id is not None:
                publish.os.environ["GITHUB_RUN_ID"] = run_id
            root = Path(temp)
            raw, target = root / "raw", root / "published"
            values = {FIRST: 100.0, LAST: 101.0}
            labels = dict.fromkeys(values, "Synthetic source")
            series = {sid: (values, labels, "") for sid in ("jtgroup", "lme_cu_cash")}
            results = {sid: {"status": "OK", "unit": "USD/t", "first": str(FIRST),
                             "last": str(LAST), "last_value": 101.0}
                       for sid in series}
            results["jtgroup"]["collected_at"] = STAMP
            bundle_time = "2026-12-14 12:30 UTC"
            f.export(raw, series, results, bundle_time)
            previous = json.loads((raw / "latest.json").read_text())
            previous["collection_run_id"] = "41"
            f.write_json(raw / "latest.json", previous)
            key = ec.generate_private_key(ec.SECP256R1())
            publish.prepare(raw, target, publish.public(key), None)
            meta = json.loads((target / "latest.json").read_text())
            self.assertEqual(meta["updated_at"], bundle_time)
            self.assertEqual(meta["series"]["jtgroup"]["collected_at"], STAMP)
            self.assertNotIn("collected_at", meta["series"]["lme_cu_cash"])
            for entry in meta["series"].values():
                self.assertEqual((entry["first"], entry["last"]), (str(FIRST), str(LAST)))
            rows = json.loads((target / "jtgroup.json").read_text())["rows"]
            self.assertEqual(rows, [{"date": str(day), "value": value, "source": labels[day]}
                                    for day, value in values.items()])
            return meta

    def test_publisher_omits_run_id_when_environment_is_absent(self):
        self.assertNotIn("collection_run_id", self.publish_run_fixture(None))

    def test_publisher_rejects_invalid_run_ids_without_reusing_prior_id(self):
        for invalid in ("", "0", "-1", "+12", "01", "12.5", "1e4", " 123", "123 ",
                        "123\n", "１２３", "run-123", "$(command)"):
            with self.subTest(run_id=invalid):
                self.assertNotIn("collection_run_id", self.publish_run_fixture(invalid))

    def test_publisher_preserves_exact_valid_run_id_as_string(self):
        run_id = "12345678901234567890"
        meta = self.publish_run_fixture(run_id)
        self.assertIsInstance(meta["collection_run_id"], str)
        self.assertEqual(meta["collection_run_id"], run_id)


if __name__ == "__main__":
    unittest.main()
