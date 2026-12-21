"""A CSV transport outage must not discard a healthy live FRED publication."""
import io
import unittest
from contextlib import redirect_stdout
from datetime import date
from unittest.mock import patch

from requests.exceptions import HTTPError, Timeout

import fetch as f


A, B, C, SATURDAY = (date(2019, 1, day) for day in (2, 3, 4, 5))
CSV = "observation_date,DEXCHUS,DEXTAUS\n2019-01-02,6.8597,30.78\n2019-01-03,6.86,30.79\n"
HISTORIES = {"DEXCHUS": {A: 6.8597, B: 6.86}, "DEXTAUS": {A: 30.78, B: 30.79}}


class FXSourceFallbackTests(unittest.TestCase):
    def setUp(self):
        f.fred_publication.cache_clear()
        self.addCleanup(f.fred_publication.cache_clear)
        self.output = self.enterContext(redirect_stdout(io.StringIO()))
        self.pages = {f.FRED + code: "<p>" + code + "</p><pre>" + "\n".join(
            f"#{day}|{value}" for day, value in rows.items()) + "</pre>"
            for code, rows in HISTORIES.items()}
        self.pages[f.FRED_CSV] = CSV
        self.enterContext(patch.object(f, "download", side_effect=self.download))
        self.yahoo = self.enterContext(patch.object(f, "yahoo", side_effect=self.quotes))

    def download(self, url):
        page = self.pages[url]
        if isinstance(page, Exception):
            raise page
        return page

    @staticmethod
    def quotes(ticker, recent):
        rows = HISTORIES["DEXCHUS" if ticker == "CNY=X" else "DEXTAUS"]
        return {**rows, C: rows[B] + 0.01, SATURDAY: rows[B] + 0.02}

    @staticmethod
    def config(code="DEXCHUS"):
        return next(c for c in f.CFG["series"] if c.get("fred_id") == code)

    def test_csv_403_preserves_live_fred_history_and_latest_weekday_yahoo(self):
        self.pages[f.FRED_CSV] = HTTPError("403 Client Error: Forbidden")
        for code, history in HISTORIES.items():
            with self.subTest(code=code):
                c = self.config(code)
                values, labels, note = f.collect(c, {})
                self.assertEqual(values, {**history, C: history[B] + 0.01})
                self.assertEqual(labels, {A: f"FRED {code}", B: f"FRED {code}",
                                          C: "Yahoo " + c["ticker"]})
                self.assertNotIn(SATURDAY, values)
                self.assertIn("CSV לא זמינה", note)
                self.assertNotIn("תצפיות זהות בטבלה ובקובץ CSV", note)
                self.assertIn("403", note)
        self.assertEqual(self.yahoo.call_count, 2)
        self.assertIn("CSV cross-check unavailable", self.output.getvalue())

    def test_csv_timeout_uses_the_same_explicit_fallback(self):
        self.pages[f.FRED_CSV] = Timeout("fixture request timed out")
        self.assertEqual(f.collect(self.config(), {})[0][A], 6.8597)

    def test_healthy_csv_still_requires_exact_agreement(self):
        _, _, note = f.collect(self.config(), {})
        self.assertIn("תצפיות זהות בטבלה ובקובץ CSV", note)
        self.assertNotIn("לא זמינה", note)
        f.fred_publication.cache_clear()
        self.pages[f.FRED_CSV] = CSV.replace("6.8597", "6.85")
        with self.assertRaisesRegex(ValueError, "mismatch between table and CSV"):
            f.collect(self.config(), {})

    def test_downloaded_invalid_csv_is_not_an_outage_exception(self):
        for page in ("<html>Access denied</html>", CSV.replace("DEXCHUS", "OTHER"),
                     CSV.replace("6.8597", "nan"), CSV.replace("6.8597", "0"),
                     CSV + "2019-01-02,6.8597,30.78\n"):
            with self.subTest(page=page):
                f.fred_publication.cache_clear()
                self.pages[f.FRED_CSV] = page
                with self.assertRaises(ValueError):
                    f.collect(self.config(), {})
                self.assertNotIsInstance(f.fred_publication()["csv"], f.FredDownloadUnavailable)
        self.yahoo.assert_not_called()

    def test_missing_or_invalid_fred_table_remains_fatal(self):
        for page in (HTTPError("403"), "<p>OTHER</p>",
                     "<p>DEXCHUS</p><pre>#2019-01-02|0</pre>"):
            for csv_page in (CSV, HTTPError("403")):
                with self.subTest(table=str(page), csv=str(csv_page)):
                    f.fred_publication.cache_clear()
                    self.pages[f.FRED + "DEXCHUS"] = page
                    self.pages[f.FRED_CSV] = csv_page
                    with self.assertRaises(ValueError):
                        f.collect(self.config(), {})
        self.yahoo.assert_not_called()

    def test_invalid_or_missing_yahoo_still_blocks_collection(self):
        self.pages[f.FRED_CSV] = HTTPError("403")
        self.yahoo.side_effect = None
        for quotes in ({}, {SATURDAY: 6.9}, {A: 6.8597}, {C: 6.9}):
            with self.subTest(quotes=quotes):
                self.yahoo.return_value = quotes
                with self.assertRaises(ValueError):
                    f.collect(self.config(), {})
        self.yahoo.side_effect = Timeout("Yahoo unavailable")
        with self.assertRaises(Timeout):
            f.collect(self.config(), {})

    def test_fallback_flag_cannot_be_an_arbitrary_error_or_empty_reference(self):
        for reference in (None, {}, "csv: HTTPError: 403"):
            with self.subTest(reference=reference), self.assertRaises(ValueError):
                f.combine_fx("DEXCHUS", "CNY=X", HISTORIES["DEXCHUS"], reference,
                             self.quotes("CNY=X", True))


if __name__ == "__main__":
    unittest.main()
