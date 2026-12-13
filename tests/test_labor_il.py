"""Synthetic CBS-style fixtures only."""
from datetime import date
from unittest import TestCase
from unittest.mock import patch
import labor_il as il


def workbook():
    return [
        ["TABLE 1.6 AVERAGE MONTHLY WAGES PER EMPLOYEE JOB AT CURRENT PRICES, BY INDUSTRY"],
        [None, None, None, "Manufacturing", "Total"],
        ["Code", None, None, "C", "A-S"],
        [None, None, None, "NIS", None],
        [2018, None, "I-XII", 9000, 5000],
        [2019, "R", "I", 11000.12, 10100],
        [None, None, "II ", 11500, 10000],
        [None, None, "III", 12000, 10100],
        [2019, None, "I", 108.1, 105.2],
    ]


class Israel(TestCase):
    def test_gross_monthly_wage(self):
        data = il.parse(workbook(), "2019-03", "source")
        self.assertEqual([x["period"] for x in data], ["2019-01", "2019-02", "2019-03"])
        self.assertEqual([x["value"] for x in data], [11000.12, 11500, 12000])

    def test_wrong_sheets_and_incomplete_history(self):
        for i, j, value in ((0,0,"Constant prices"), (1,3,"Mining"), (2,3,"D"),
                            (3,3,"Index"), (5,3,-3), (6,2,"I"), (7,2,None)):
            data = workbook()
            data[i][j] = value
            with self.assertRaises(ValueError):
                il.parse(data, "2019-03", "source")
        with patch.object(il,"_download",return_value=[{'period':'2019-02'}]):
            with self.assertRaises(ValueError):
                il.collect(date(2019, 5, 1))

    def test_stitch_revised_history(self):
        def fake(y, m):
            if (y,m)==(2026,10):
                return None
            rows=[]
            for n in reversed(range(18 if (y,m)==(2020,7) else 29)):
                ry, rm = divmod(y*12 + m - 1 - n, 12)
                rows.append({"period": f"{ry:04d}-{rm+1:02d}", "value": 11000, "source": (y,m)})
            return rows
        with patch.object(il, "_download", side_effect=fake):
            r=il.collect(date(2026,12,13))
            self.assertEqual(len(r),93)
            self.assertEqual(r[0]["source"],(2020,3))
            self.assertEqual(r[1]["source"],(2020,7))
            self.assertEqual(r[-1]["source"],(2026,9))
            self.assertEqual(r[-28]["source"],(2026,9))
