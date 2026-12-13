"""Run with python -m unittest discover -s tests -v. Examples are fixtures, never exports."""
import io
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import date
from pathlib import Path
from unittest.mock import patch

import fetch as f


A, B, C = (date(2019, 1, i) for i in (2, 3, 4))


class Tests(unittest.TestCase):
    def test_bad_observations(self):
        for value in [0, -1, float("nan"), float("inf"), "unknown"]:
            with self.subTest(value=value), self.assertRaises(ValueError):
                f.normalize([(A, 3), (B, value)])

    def test_duplicate_or_future(self):
        for day in [A, f.TODAY + f.ONE]:
            with self.assertRaises(ValueError):
                f.normalize([(A, 12), (day, 13)])

    def test_fred_table(self):
        page = "<p>DEXCHUS</p><pre>#2019-01-01|  .\n#2019-01-02|6.8597\n</pre>"
        self.assertEqual(f.parse_fred_table(page, "DEXCHUS"), {A: 6.8597})
        with self.assertRaises(ValueError):
            f.parse_fred_table(page, "DEXTAUS")

    def test_combined_fred_export(self):
        page = ("observation_date,DEXCHUS,DEXTAUS\n1983-10-03,,39.4200\n"
                "2019-01-01,,.\n2019-01-02,6.8597,30.7800\n")
        self.assertEqual(f.parse_fred_csv(page), {"DEXCHUS": {A: 6.8597}, "DEXTAUS": {A: 30.78}})
        with self.assertRaises(ValueError):
            f.parse_fred_csv(page.replace("DEXCHUS", "DX"))

    @patch("sys.stdout", new_callable=io.StringIO)
    def test_provenance(self, output):
        h = {A: 7}
        values, labels, _ = f.combine_fx("DEXCHUS", "CNY=X", h, h, {A: 7.01, B: 7, C: 7.1, C+f.ONE: 7.2})
        self.assertEqual(values, {A: 7, C: 7.1})
        self.assertEqual(labels, {A: "FRED DEXCHUS", C: "Yahoo CNY=X"})
        same, _, _ = f.combine_fx("DEXCHUS", "CNY=X", h, h, {A: 7.01})
        self.assertEqual(same, h)

    def test_fred_mismatch(self):
        with self.assertRaises(ValueError):
            f.combine_fx("DEXCHUS", "CNY=X", {A: 7}, {A: 7.01}, {A: 7})

    def test_westmetall(self):
        header = "<tr><th>date</th><th>LME Copper 3-month</th><th>LME Copper Cash-Settlement</th></tr>"
        row = "<tr><td>02. January 2019</td><td>5,862.00</td><td>5,839.00</td></tr>"
        page = "<table>" + header + row + header + "</table>"
        pair = f.parse_westmetall(page, "LME_Cu_cash", 2019)
        self.assertEqual(pair, {"cash": {A: 5839}, "3m": {A: 5862}})
        for bad in [page.replace("Copper", "Zinc"), page.replace("2019", "2020"),
                    page.replace("5,839.00", "n/a"), page.replace(row, row+row)]:
            with self.assertRaises(ValueError):
                f.parse_westmetall(bad, "LME_Cu_cash", 2019)

    def test_currency_and_tonnes(self):
        item = {c["id"]: c for c in f.CFG["derived"]}
        base = {"usd_cny": ({A: 8}, {A: "FRED"}, ""), "comex_hg": ({A: 2}, {}, "")}
        self.assertEqual(f.derive(item["cny_usd"], base)[0][A], 0.125)
        self.assertAlmostEqual(f.derive(item["comex_hg_t"], base)[0][A], 4409.24)

    def test_brass_inner_join(self):
        item = next(c for c in f.CFG["derived"] if c["id"] == "brass_idx")
        base = {"lme_cu_cash": ({A: 10000, B: 11000}, {}, ""), "lme_zn_cash": ({A: 2500, C: 2600}, {}, "")}
        self.assertEqual(f.derive(item, base)[0], {A: 7000})

    def test_missing_and_signed_jumps(self):
        with patch.object(f, "TODAY", C):
            self.assertEqual(f.inspect({A: 100, C: 115}, A)["missing"], [str(B)])
            self.assertFalse(f.inspect({A: 100, C: 115}, A)["jumps"])
            self.assertIn("-16.000%", f.inspect({A: 100, C: 84}, A)["jumps"][0])

    def test_failure_is_nonzero_and_preserves_data(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(f, "collect", side_effect=OSError("simulated outage")), redirect_stdout(io.StringIO()):
            root = Path(tmp)
            (root / "data").mkdir()
            old = root / "data/last.csv"
            old.write_text("previous")
            self.assertEqual(f.main(root), 1)
            self.assertEqual(old.read_text(), "previous")
            report = (root / "data_report.md").read_text()
            self.assertIn("simulated outage", report)
            self.assertIn("missing input", report)
            self.assertNotIn("2424", report)

    def test_truncation(self):
        with self.assertRaises(ValueError):
            f.check_coverage({A: 1, f.TODAY: 1}, A)


if __name__ == "__main__":
    unittest.main()
