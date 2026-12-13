"""Synthetic fixtures only, never used in exported series."""
import io
import unittest
from datetime import date
from zipfile import ZipFile
import labor_tw as tw

HEADER = 'Date,other,製造業單位產出勞動成本指數(2021=100),last\n'
DATA = '2018M12,1,3,0\n2019M2,1,100.2,2\n2019M1,1,120.5,2\n2019M3,1,,2\n'
TODAY = date(2019, 4, 5)


def archive(text, enc="utf-8-sig"):
    f = io.BytesIO()
    with ZipFile(f, "w") as z:
        z.writestr("other.csv", "date,count\n2000,2")
        z.writestr("schema-test.csv", HEADER.encode(enc))
        z.writestr("data.csv", text.encode(enc))
    return f.getvalue()


class Taiwan(unittest.TestCase):
    def test_dates_calendar(self):
        for day in ['201901', '2019-01', '2019/1', '2019M01', '2019年01月', '108年1月']:
            self.assertEqual(tw._period(day), "2019-01")

    def test_column_encoding_and_sort(self):
        for enc in ("cp950", "utf-8-sig"):
            rows = tw.parse(archive(HEADER + DATA, enc), TODAY)
            self.assertEqual([x["period"] for x in rows], ['2019-01', '2019-02'])
            self.assertEqual([x["value"] for x in rows], [120.5, 100.2])
            self.assertEqual(rows[0]['source'], tw.SOURCE)

    def test_no_silent_series_or_base_switch(self):
        for h in (HEADER.replace("2021", "2016"), HEADER.replace("製造業", "工業"),
                  HEADER.replace('other', '製造業單位產出勞動成本指數(2021=100)')):
            with self.assertRaises(ValueError):
                tw.parse(archive(h + DATA), TODAY)

    def test_no_duplicates_or_gaps(self):
        for rows in (DATA + DATA, DATA.replace("120.5", ""), DATA.replace("120.5", "-3"),
                     DATA.replace("100.2", "nan"), DATA.replace("100.2", "100,2")):
            with self.assertRaises(ValueError):
                tw.parse(archive(HEADER + rows), TODAY)
        for day in (date(2019, 2, 20), date(2019, 9, 5)):
            with self.assertRaises(ValueError):
                tw.parse(archive(HEADER + DATA), day)
