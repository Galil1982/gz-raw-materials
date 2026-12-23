"""Synthetic source-contract checks for the recent-only LME close collector."""
import unittest
from datetime import date
from unittest.mock import call, patch

import closing


class RecentCloseTests(unittest.TestCase):
    table = """<table><tr><th>日付</th><th>LME銅</th><th>前日比</th></tr>
        <tr><td>2025年2月12日</td><td>1,002.50</td><td>+2.50</td></tr>
        <tr><td>2025年2月11日</td><td>1,000.00</td><td>+5.00</td></tr></table>"""
    cross = """<table><tr><td>2025/02/12</td><td>銅(期貨3月)</td>
        <td>LME</td><td>美元/噸</td><td>1,002.50</td><td>+2.50</td>
        <td>0.25</td></tr></table>"""

    def collect(self, *, table=None, cross=None, today=date(2025, 2, 14)):
        pages = {closing.URL: self.table if table is None else table,
                 closing.CHECK: self.cross if cross is None else cross}

        def public_source(url):
            self.assertNotEqual(url, closing.HISTORY)
            self.assertIn(url, pages)
            return pages[url]

        with patch.object(closing, "TODAY", today), \
                patch.object(closing, "download", side_effect=public_source) as fetch:
            try:
                return closing.copper_recent()
            finally:
                self.assertNotIn(call(closing.HISTORY), fetch.call_args_list)

    def test_latest_matches_and_only_the_two_public_sources_are_requested(self):
        pages = {closing.URL: self.table, closing.CHECK: self.cross}
        with patch.object(closing, "TODAY", date(2025, 2, 14)), \
                patch.object(closing, "download", side_effect=pages.__getitem__) as fetch:
            values = closing.copper_recent()
        self.assertEqual(values, {date(2025, 2, 11): 1000.0,
                                  date(2025, 2, 12): 1002.5})
        self.assertEqual(list(values), sorted(values))
        self.assertEqual(fetch.call_args_list, [call(closing.URL), call(closing.CHECK)])

    def test_wrong_type_exchange_or_units_are_rejected(self):
        for original, replacement in (("銅(期貨3月)", "銅(現貨)"),
                                      ("LME", "COMEX"),
                                      ("美元/噸", "美分/磅")):
            with self.subTest(field=original), self.assertRaisesRegex(ValueError, "cross-check"):
                self.collect(cross=self.cross.replace(original, replacement))

    def test_wrong_table_series_or_delta_column_is_rejected(self):
        for original, replacement in (("LME銅", "NY銅"), ("前日比", "現物価格")):
            with self.subTest(field=original), self.assertRaisesRegex(ValueError, "table missing"):
                self.collect(table=self.table.replace(original, replacement))

    def test_independent_latest_date_and_exact_price_must_match(self):
        for cross in (self.cross.replace("2025/02/12", "2025/02/11"),
                      self.cross.replace("2025/02/12", "2025/02/17"),
                      self.cross.replace("1,002.50", "1,002.51"),
                      self.cross.replace("1,002.50", "1,002.500000000000000001")):
            with self.subTest(cross=cross), self.assertRaisesRegex(ValueError, "date or price"):
                self.collect(cross=cross)

    def test_previous_session_delta_must_match_exactly(self):
        for delta in ("+2.49", "+2.499", "+2.500000000000000001"):
            with self.subTest(delta=delta), self.assertRaisesRegex(ValueError, "previous session"):
                self.collect(cross=self.cross.replace("+2.50", delta))

    def test_decimal_arithmetic_does_not_introduce_float_rounding(self):
        table = self.table.replace("1,002.50", "1,000.20").replace(
            "1,000.00", "1,000.10").replace("+2.50", "+0.10")
        cross = self.cross.replace("1,002.50", "1,000.20").replace("+2.50", "+0.10")
        self.assertEqual(self.collect(table=table, cross=cross)[date(2025, 2, 12)], 1000.2)

    def test_table_delta_must_match_exactly(self):
        for delta in ("+2.49", "+2.499", "+2.500000000000000001"):
            with self.subTest(delta=delta), self.assertRaisesRegex(ValueError, "delta mismatch"):
                self.collect(table=self.table.replace("+2.50", delta))

    def test_eight_calendar_days_are_allowed_but_nine_are_stale(self):
        self.assertEqual(len(self.collect(today=date(2025, 2, 20))), 2)
        with self.assertRaisesRegex(ValueError, "eight calendar days"):
            self.collect(today=date(2025, 2, 21))

    def test_at_least_two_rows_are_required(self):
        single = self.table.replace(
            '<tr><td>2025年2月11日</td><td>1,000.00</td><td>+5.00</td></tr>', '')
        with self.assertRaisesRegex(ValueError, "at least two"):
            self.collect(table=single)

    def test_future_rows_are_rejected_including_a_single_row(self):
        single = self.table.replace(
            '<tr><td>2025年2月11日</td><td>1,000.00</td><td>+5.00</td></tr>', '')
        for table in (self.table, single):
            with self.subTest(single=table == single), self.assertRaisesRegex(ValueError, "future"):
                self.collect(table=table, today=date(2025, 2, 11))

    def test_malformed_table_is_rejected(self):
        invalid = (
            '',
            '<table></table>',
            self.table.replace('<td>1,002.50</td>', ''),
            self.table.replace('2025年2月12日', '2025年2月30日'),
            self.table.replace('2025年2月12日', '2025年2月15日'),
            self.table.replace('2025年2月12日', '2025年2月11日'),
            self.table.replace('2025年2月11日', '2025年2月13日'),
        )
        for table in invalid:
            with self.subTest(table=table), self.assertRaises(ValueError):
                self.collect(table=table, today=date(2025, 2, 17))

    def test_malformed_or_nonpositive_numbers_are_rejected(self):
        for value in ('NaN', 'Infinity', '-Infinity', '0', '-1', '1,00.25', 'not a price'):
            for source in ('table', 'cross'):
                page = getattr(self, source).replace('1,002.50', value)
                with self.subTest(source=source, value=value), self.assertRaises(ValueError):
                    self.collect(**{source: page})
        for value in ('NaN', 'Infinity', 'not a delta'):
            for source in ('table', 'cross'):
                page = getattr(self, source).replace('+2.50', value)
                with self.subTest(source=source, value=value), self.assertRaises(ValueError):
                    self.collect(**{source: page})

    def test_missing_or_ambiguous_independent_rows_are_rejected(self):
        for cross in ('', '<table></table>', self.cross + self.cross,
                      self.cross.replace('<td>+2.50</td>', '')):
            with self.subTest(cross=cross), self.assertRaises(ValueError):
                self.collect(cross=cross)


if __name__ == '__main__':
    unittest.main()
