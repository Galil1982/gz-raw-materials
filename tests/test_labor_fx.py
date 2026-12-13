"""Synthetic quotes. Dates exercise the TARGET calendar, not observed prices."""
from datetime import date
from io import BytesIO
import unittest
from zipfile import ZipFile
import labor_fx as fx


def archive(end=date(2019, 3, 1), edit=lambda s:s, filename="eurofxref-hist.csv"):
    # Reverse order, shuffled columns and trailing empty CSV field.
    cols = ["ILS", "USD"] + list(reversed(fx.CURRENCIES[2:]))
    lines = ["Date," + ",".join(cols) + ","]
    for day in reversed(list(fx._calendar(fx.START, end))):
        quotes = {k: ("N/A" if day >= fx.ADOPTION.get(k,date.max) else "4.00") for k in cols}
        quotes["USD"] = "1.20"
        if day == date(2019,1,2):
            quotes.update(USD="1.00", ILS="2")
        lines.append(str(day)+","+ ",".join(quotes[k] for k in cols)+",")
    stream = BytesIO()
    with ZipFile(stream, "w") as target:
        target.writestr(filename, edit("\n".join(lines)))
    return stream.getvalue()


class Tests(unittest.TestCase):
    def test_cross_daily_then_mean_and_month_not_finished(self):
        rates = fx.parse_archive(archive(),date(2019,2,28))
        row, = rates["ILS"]
        self.assertEqual((row["period"],row["days"]),("2019-01",22))
        self.assertAlmostEqual(row["value"], (0.5 + 21*0.3)/22)
        self.assertNotAlmostEqual(row["value"], (1+21*1.2)/(2+21*4))
        self.assertAlmostEqual(rates["EUR"][0]["value"],(1+21*1.2)/22)
        self.assertEqual(rates["PLN"][0]["source"],fx.URL)

    def test_day_weighting(self):
        rates = fx.parse_archive(archive(),date(2019,3,1))
        a,b = rates["ILS"]
        self.assertEqual(b["days"],20)
        self.assertAlmostEqual((a["value"]*22+b["value"]*20)/42,(0.5+41*0.3)/42)

    def test_bad_file_duplicate_or_missing_market_day(self):
        for edit in [lambda s:s.replace("ILS,USD","USD,USD"),
                     lambda s:s.replace("ILS,USD","JPY,USD"),
                     lambda s:s.replace("2019-01-02,2,","2019-01-02,N/A,"),
                     lambda s:s.replace("2019-01-02,2,","2019-01-02,0,"),
                     lambda s:s.replace("2019-01-02,","2019-01-02,,"),
                     lambda s:s+"\n"+s.splitlines()[-1],
                     lambda s:s.rsplit("\n",1)[0]]:
            with self.assertRaises(ValueError):
                fx.parse_archive(archive(edit=edit),date(2019,3,1))
        with self.assertRaises(ValueError):
            fx.parse_archive(archive(filename="other.csv"), date(2019,3,1))

    def test_cutovers_and_no_synthetic_bgn_hrk(self):
        until=date(2026,2,1)
        data=fx.parse_archive(archive(until),until)
        self.assertEqual(data["HRK"][-1]["period"],"2022-12")
        self.assertEqual(data["BGN"][-1]["period"],"2025-12")
        self.assertEqual(data["EUR"][-1]["period"],"2026-01")
        self.assertEqual(data["ILS"][-1]["period"],"2026-01")
        days=set(fx._calendar(date(2024,3,28),date(2024,4,3)))
        self.assertEqual(days,{date(2024,3,28),date(2024,4,2)})


if __name__ == "__main__":
    unittest.main()
