"""Synthetic retained-history migration and publication contract tests."""
import copy
import csv
import io
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

import close_history as history
import closing
import publish_data as publish


BASE_TIME = "2025-02-11T18:00:00Z"
CHECK_TIME = "2025-02-12T18:00:00Z"
BASE = {date(2019, 1, 2): 900.0, date(2019, 1, 3): 901.0,
        date(2025, 2, 10): 995.0, date(2025, 2, 11): 1000.0}
RECENT = {date(2025, 2, 10): 995.0, date(2025, 2, 11): 1000.0,
          date(2025, 2, 12): 1002.5}


class CloseHistoryTests(unittest.TestCase):
    def test_multiyear_csv_envelope_exceeds_default_field_limit_safely(self):
        recipient_key = ec.generate_private_key(ec.SECP256R1())
        box = publish.seal(b"synthetic large archive\n" * 10000,
                           publish.public(recipient_key), closing.CLOSE + ".csv")
        self.assertGreater(len(box["sealed"]), 131072)
        content = self.csv_bytes([box], history.BOX_FIELDS).decode("utf-8")
        previous_limit = csv.field_size_limit()
        fields, rows = history._read_csv(content)
        self.assertEqual(fields, history.BOX_FIELDS)
        self.assertEqual(rows[0]["sealed"], box["sealed"])
        self.assertEqual(csv.field_size_limit(), previous_limit)
        with patch.object(history, "MAX_CSV_FIELD", 1024), self.assertRaises(csv.Error):
            history._read_csv(content)
        self.assertEqual(csv.field_size_limit(), previous_limit)

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.recipient = publish.public(self.key)
        self.recipient_label = publish.enc(self.recipient)
        clock = patch.object(closing, "TODAY", date(2025, 2, 28))
        clock.start()
        self.addCleanup(clock.stop)
        self.folder = self.root / "previous"
        self.original_boxes = self.write_legacy(self.folder)

    @staticmethod
    def csv_bytes(rows, fields):
        stream = io.StringIO(newline="")
        writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
        return stream.getvalue().encode("utf-8")

    @staticmethod
    def all_bytes(folder):
        return {p.name: p.read_bytes() for p in folder.iterdir() if p.is_file()}

    def write_legacy(self, folder):
        folder.mkdir(parents=True, exist_ok=True)
        doc = history.document(BASE)
        raw_csv = self.csv_bytes(doc["rows"], ("date", "value", "source"))
        json_box = publish.seal(history.canonical(doc), self.recipient, closing.CLOSE + ".json")
        csv_box = publish.seal(raw_csv, self.recipient, closing.CLOSE + ".csv")
        raw_json = json.dumps(json_box, indent=2).encode("utf-8")
        (folder / (closing.CLOSE + ".json")).write_bytes(raw_json)
        (folder / (closing.CLOSE + ".csv")).write_bytes(
            self.csv_bytes([csv_box], history.BOX_FIELDS))
        meta = dict(status="OK", private=True, unit="USD/t", source=history.SOURCE,
                    name="Synthetic copper close", symbol="LME 3M Close",
                    last_source=history.SOURCE, first="2019-01-02", last="2025-02-11",
                    rows=len(BASE), collected_at=BASE_TIME, sha256=history.checksum(raw_json))
        # Legacy releases did not require a separate CSV checksum.
        self.write_manifest(folder, meta)
        return json_box, csv_box

    @staticmethod
    def write_manifest(folder, meta):
        (folder / "latest.json").write_bytes(history.canonical(
            {"updated_at": "2025-02-12 18:01 UTC", "series": {closing.CLOSE: meta}}))

    def load(self, folder=None):
        return history.load_snapshot(folder or self.folder, self.recipient_label)

    def extend(self, snapshot, values=None, stamp=CHECK_TIME):
        return history.extend(snapshot, RECENT if values is None else values,
                              stamp, self.recipient, publish.seal)

    def store_bundle(self, bundle, name="multipart"):
        folder = self.root / name
        folder.mkdir(parents=True, exist_ok=True)
        (folder / (closing.CLOSE + ".json")).write_bytes(bundle["json"])
        (folder / (closing.CLOSE + ".csv")).write_bytes(bundle["csv"])
        meta = dict(bundle["meta"], sha256=history.checksum(bundle["json"]))
        self.write_manifest(folder, meta)
        return folder

    def open_fixture(self, box, filename):
        """Use the existing envelope format with this test's own generated key."""
        nonce = publish.dec(box["nonce"])
        peer = ec.EllipticCurvePublicKey.from_encoded_point(
            ec.SECP256R1(), publish.dec(box["ephemeral"]))
        context = ("gz-market-v1/" + filename).encode()
        session = HKDF(algorithm=hashes.SHA256(), length=32, salt=nonce,
                       info=context).derive(self.key.exchange(ec.ECDH(), peer))
        return AESGCM(session).decrypt(nonce, publish.dec(box["sealed"]), context)

    def assert_complete_contents(self, bundle, expected):
        parts = json.loads(bundle["json"])["parts"]
        csv_parts = history._csv_parts(bundle["csv"].decode("utf-8"))
        self.assertEqual(len(parts), len(csv_parts))
        merged = {}
        for index, (part, csv_part) in enumerate(zip(parts, csv_parts)):
            doc = json.loads(self.open_fixture(part["box"], closing.CLOSE + ".json"))
            self.assertEqual((doc["id"], doc["unit"]), (closing.CLOSE, "USD/t"))
            rows = doc["rows"]
            csv_rows = list(csv.DictReader(io.StringIO(
                self.open_fixture(csv_part["box"], closing.CLOSE + ".csv").decode("utf-8"))))
            self.assertEqual(len(rows), len(csv_rows))
            self.assertEqual(len(rows), part["rows"])
            self.assertEqual([r["date"] for r in rows], [r["date"] for r in csv_rows])
            self.assertEqual((rows[0]["date"], rows[-1]["date"]), (part["first"], part["last"]))
            if index:
                self.assertEqual([r["date"] for r in rows], part["dates"])
                self.assertEqual(history.checksum(history.canonical(doc)), part["row_checksum"])
            self.assertEqual({k: v for k, v in part.items() if k != "box"},
                             {k: v for k, v in csv_part.items() if k != "box"})
            for row, csv_row in zip(rows, csv_rows):
                self.assertEqual(float(csv_row["value"]), row["value"])
                self.assertEqual(row["source"], history.SOURCE)
                self.assertEqual(csv_row["source"], row["source"])
                day = date.fromisoformat(row["date"])
                if day in merged:
                    self.assertEqual(merged[day], row["value"])
                merged[day] = row["value"]
        self.assertEqual(merged, expected)
        self.assertEqual(len(merged), bundle["meta"]["rows"])
        self.assertEqual((str(min(merged)), str(max(merged))),
                         (bundle["meta"]["first"], bundle["meta"]["last"]))

    def test_initial_migration_preserves_both_envelopes_and_2019_history(self):
        before = self.all_bytes(self.folder)
        snapshot = self.load()
        unchanged = copy.deepcopy(snapshot)
        bundle = self.extend(snapshot)
        self.assertEqual(snapshot, unchanged)
        self.assertEqual(self.all_bytes(self.folder), before)
        self.assertEqual(json.loads(bundle["json"])["parts"][0]["box"], self.original_boxes[0])
        self.assertEqual(history._csv_parts(bundle["csv"].decode())[0]["box"], self.original_boxes[1])
        self.assertEqual(bundle["meta"]["first"], "2019-01-02")
        self.assertEqual(bundle["meta"]["history_collected_at"], BASE_TIME)
        self.assertEqual(bundle["meta"]["collected_at"], CHECK_TIME)
        self.assertEqual(bundle["meta"]["history_mode"], "retained-verified-history")
        self.assertEqual((bundle["added"], bundle["parts"]), (1, 2))
        self.assert_complete_contents(bundle, BASE | RECENT)

    def test_same_day_refresh_replaces_only_the_active_tail(self):
        initial = self.extend(self.load())
        snapshot = self.load(self.store_bundle(initial))
        refresh_time = "2025-02-12T20:00:00Z"
        refreshed = self.extend(snapshot, stamp=refresh_time)
        old_parts, new_parts = json.loads(initial["json"])["parts"], json.loads(refreshed["json"])["parts"]
        self.assertEqual((refreshed["added"], refreshed["parts"]), (0, 2))
        self.assertEqual(new_parts[0], old_parts[0])
        self.assertEqual(new_parts[1]["dates"], old_parts[1]["dates"])
        self.assertEqual(new_parts[1]["row_checksum"], old_parts[1]["row_checksum"])
        self.assertEqual(refreshed["meta"]["collected_at"], refresh_time)
        self.assert_complete_contents(refreshed, BASE | RECENT)

    def test_extended_tail_then_rollover_preserves_every_retained_date(self):
        first = self.extend(self.load())
        active = self.load(self.store_bundle(first, "first"))
        newer = RECENT | {date(2025, 2, 13): 1003.0}
        extended = self.extend(active, newer, "2025-02-13T18:00:00Z")
        self.assertEqual((extended["added"], extended["parts"]), (1, 2))
        self.assert_complete_contents(extended, BASE | newer)
        previous = self.load(self.store_bundle(extended, "extended"))
        current = {date(2025, 2, 12): 1002.5, date(2025, 2, 13): 1003.0,
                   date(2025, 2, 14): 1004.0}
        rolled = self.extend(previous, current, "2025-02-14T18:00:00Z")
        self.assertEqual((rolled["added"], rolled["parts"]), (1, 3))
        self.assertEqual(json.loads(rolled["json"])["parts"][:2],
                         json.loads(extended["json"])["parts"])
        self.assertEqual(history._csv_parts(rolled["csv"].decode())[:2],
                         history._csv_parts(extended["csv"].decode()))
        self.assert_complete_contents(rolled, BASE | newer | current)
        self.load(self.store_bundle(rolled, "rolled"))

    def test_refresh_without_new_dates_can_migrate_the_baseline(self):
        bundle = self.extend(self.load(), {day: value for day, value in RECENT.items()
                                          if day <= date(2025, 2, 11)})
        self.assertEqual((bundle["added"], bundle["meta"]["rows"]), (0, len(BASE)))
        self.assert_complete_contents(bundle, BASE)

    def test_active_tail_price_or_checksum_mismatch_fails_without_changes(self):
        bundle = self.extend(self.load())
        folder = self.store_bundle(bundle)
        before = self.all_bytes(folder)
        snapshot = self.load(folder)
        altered = RECENT | {date(2025, 2, 12): 1002.51}
        with self.assertRaisesRegex(ValueError, "active-tail prices"):
            self.extend(snapshot, altered)
        self.assertEqual(self.all_bytes(folder), before)
        snapshot["parts"][-1]["row_checksum"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "active-tail prices"):
            self.extend(snapshot)
        self.assertEqual(self.all_bytes(folder), before)

    def test_backdated_insertion_inside_the_retained_tail_is_rejected(self):
        original = {date(2025, 2, 11): 1000.0, date(2025, 2, 13): 1003.0}
        bundle = self.extend(self.load(), original, "2025-02-13T18:00:00Z")
        folder = self.store_bundle(bundle)
        before = self.all_bytes(folder)
        snapshot = self.load(folder)
        # Every retained price still matches, but Feb 12 was not in that release.
        with_backfill = {date(2025, 2, 11): 1000.0, date(2025, 2, 12): 1002.5,
                         date(2025, 2, 13): 1003.0, date(2025, 2, 14): 1004.0}
        with self.assertRaisesRegex(ValueError, "backdated|retained|historical"):
            self.extend(snapshot, with_backfill, "2025-02-14T18:00:00Z")
        self.assertEqual(self.all_bytes(folder), before)

    def test_missing_anchor_rollback_and_truncated_active_dates_fail(self):
        baseline = self.load()
        before = self.all_bytes(self.folder)
        for values in ({date(2025, 2, 10): 995.0},
                       {date(2025, 2, 12): 1002.5}, {}):
            with self.subTest(values=values), self.assertRaises(ValueError):
                self.extend(baseline, values)
            self.assertEqual(self.all_bytes(self.folder), before)
        extended = self.extend(baseline, RECENT | {date(2025, 2, 13): 1003.0})
        folder = self.store_bundle(extended)
        snapshot = self.load(folder)
        before = self.all_bytes(folder)
        incomplete = {date(2025, 2, 10): 995.0, date(2025, 2, 11): 1000.0,
                      date(2025, 2, 13): 1003.0, date(2025, 2, 14): 1004.0}
        with self.assertRaisesRegex(ValueError, "active-tail dates"):
            self.extend(snapshot, incomplete)
        self.assertEqual(self.all_bytes(folder), before)

    def test_invalid_retained_date_list_and_anchor_are_rejected(self):
        parts = json.loads(self.extend(self.load())["json"])["parts"]
        for mode in ("truncated", "missing anchor", "duplicate"):
            changed = copy.deepcopy(parts)
            if mode == "truncated":
                changed[-1]["dates"].pop(0)
            elif mode == "missing anchor":
                changed[-1]["first"] = changed[-1]["dates"][0] = "2025-02-10"
            else:
                changed[-1]["dates"][-1] = changed[-1]["dates"][0]
            with self.subTest(mode=mode), self.assertRaises(ValueError):
                history.validate_parts(changed, self.recipient_label)

    def test_wrong_recipient_and_manifest_metadata_are_rejected(self):
        bundle = self.extend(self.load())
        other = publish.enc(publish.public(ec.generate_private_key(ec.SECP256R1())))
        folder = self.store_bundle(bundle)
        with self.assertRaisesRegex(ValueError, "recipient"):
            history.load_snapshot(folder, other)
        wrong = {"status": "FAIL", "private": False, "unit": "USD/lb", "source": "Other source",
                 "first": "2019-01-03", "last": "2025-02-13", "rows": 100}
        for key, value in wrong.items():
            folder = self.store_bundle(bundle, "meta-" + key)
            doc = json.loads((folder / "latest.json").read_bytes())
            doc["series"][closing.CLOSE][key] = value
            (folder / "latest.json").write_bytes(history.canonical(doc))
            before = self.all_bytes(folder)
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.load(folder)
            self.assertEqual(self.all_bytes(folder), before)

    def test_json_and_csv_file_hash_mismatches_are_rejected(self):
        bundle = self.extend(self.load())
        for suffix in ("json", "csv"):
            folder = self.store_bundle(bundle, "hash-" + suffix)
            path = folder / (closing.CLOSE + "." + suffix)
            path.write_bytes(path.read_bytes() + b"\n")
            before = self.all_bytes(folder)
            with self.subTest(suffix=suffix), self.assertRaisesRegex(ValueError, "verification"):
                self.load(folder)
            self.assertEqual(self.all_bytes(folder), before)

    def test_v2_metadata_check_times_match_the_retained_parts(self):
        bundle = self.extend(self.load())
        for key in ("collected_at", "history_collected_at"):
            folder = self.store_bundle(bundle, "time-" + key)
            manifest = json.loads((folder / "latest.json").read_bytes())
            manifest["series"][closing.CLOSE][key] = "2025-02-14T18:00:00Z"
            (folder / "latest.json").write_bytes(history.canonical(manifest))
            before = self.all_bytes(folder)
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.load(folder)
            self.assertEqual(self.all_bytes(folder), before)

    def test_v2_requires_a_valid_csv_checksum_but_v1_remains_compatible(self):
        self.load()
        bundle = self.extend(self.load())
        for value in (None, "", False, "not-a-hash", "0" * 64):
            folder = self.store_bundle(bundle, "csv-hash")
            doc = json.loads((folder / "latest.json").read_bytes())
            meta = doc["series"][closing.CLOSE]
            if value is None:
                meta.pop("csv_sha256")
            else:
                meta["csv_sha256"] = value
            (folder / "latest.json").write_bytes(history.canonical(doc))
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.load(folder)

    def test_csv_part_metadata_disagreement_is_rejected_even_with_a_valid_file_hash(self):
        bundle = self.extend(self.load())
        folder = self.store_bundle(bundle)
        rows = list(csv.DictReader(io.StringIO(bundle["csv"].decode())))
        rows[-1]["collected_at"] = "2025-02-12T19:00:00Z"
        changed = self.csv_bytes(rows, history.CSV_FIELDS)
        (folder / (closing.CLOSE + ".csv")).write_bytes(changed)
        manifest = json.loads((folder / "latest.json").read_bytes())
        manifest["series"][closing.CLOSE]["csv_sha256"] = history.checksum(changed)
        (folder / "latest.json").write_bytes(history.canonical(manifest))
        before = self.all_bytes(folder)
        with self.assertRaisesRegex(ValueError, "JSON and CSV"):
            self.load(folder)
        self.assertEqual(self.all_bytes(folder), before)

    def test_publisher_copies_bundle_and_keeps_full_history_metadata(self):
        bundle = self.extend(self.load())
        expected_meta = copy.deepcopy(bundle["meta"])
        raw, output = self.root / "raw", self.root / "published"
        raw.mkdir()
        # No raw closing files: the complete retained bundle is the intended input.
        (raw / "latest.json").write_bytes(history.canonical({"updated_at": CHECK_TIME, "series": {}}))
        with patch.object(publish, "ROOT", self.root), \
                patch.object(publish, "seal", side_effect=AssertionError("Bundle must not be re-sealed")):
            publish.prepare(raw, output, self.recipient, bundle["meta"], bundle)
        self.assertEqual((output / (closing.CLOSE + ".json")).read_bytes(), bundle["json"])
        self.assertEqual((output / (closing.CLOSE + ".csv")).read_bytes(), bundle["csv"])
        meta = json.loads((output / "latest.json").read_bytes())["series"][closing.CLOSE]
        for key, value in expected_meta.items():
            self.assertEqual(meta[key], value)
        self.assertEqual(meta["sha256"], history.checksum(bundle["json"]))
        self.assertNotIn("last_value", meta)
        self.assertTrue(meta["private"])
        self.load(output)
        self.assert_complete_contents(bundle, BASE | RECENT)


if __name__ == "__main__":
    unittest.main()
