"""Synthetic quotes. Dates exercise the TARGET calendar, not observed prices."""
from datetime import date, datetime, timezone
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import csv
import json
import unittest
from zipfile import ZipFile
import labor_data as ld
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
    def test_daily_includes_partial_month_and_published_today(self):
        today=date(2019,2,28)
        morning=fx.parse_daily(archive(end=today),today,ld.FX)
        evening=fx.parse_daily(archive(),today,ld.FX)
        self.assertEqual(set(evening),set(ld.FX))
        self.assertEqual(morning["ILS"][-1],["2019-02-27",0.3])
        self.assertEqual(evening["ILS"][-1],["2019-02-28",0.3])
        self.assertEqual(evening["ILS"][0],["2019-01-02",0.5])
        self.assertEqual(evening["EUR"][0],["2019-01-02",1.0])
        self.assertEqual(evening["EUR"][1],["2019-01-03",1.2])
        self.assertEqual(evening["PLN"][0],["2019-01-02",0.25])
        self.assertEqual(len(evening["EUR"]),42)

    def test_daily_rejects_stale_duplicate_future_and_holiday(self):
        today=date(2019,2,28)
        for blob in (archive(end=date(2019,2,27)),
                     archive(end=date(2019,3,2)),
                     archive(edit=lambda s:s.replace("2019-02-26","2019-02-25")),
                     archive(edit=lambda s:s.replace("2019-02-26","2019-02-24")),
                     archive(edit=lambda s:s.replace("2019-02-26,4.00","2019-02-26,0")),
                     archive(edit=lambda s:s.replace("2019-02-26,4.00","2019-02-26,N/A"))):
            with self.assertRaises(ValueError):
                fx.parse_daily(blob,today,ld.FX)

    def test_daily_excludes_superseded_currencies(self):
        until=date(2026,2,1)
        data=fx.parse_daily(archive(until),until,ld.FX)
        self.assertEqual(data["HRK"][-1][0],"2022-12-30")
        self.assertEqual(data["BGN"][-1][0],"2025-12-31")
        self.assertEqual(data["EUR"][-1][0],"2026-01-30")

    @patch("builtins.print")
    def test_daily_exports_and_failure(self, _log):
        today=date(2019,2,28)
        with TemporaryDirectory() as root, patch.object(ld, "datetime") as clock:
            clock.now.return_value = datetime(2019, 2, 28, 19, 2, 3, tzinfo=timezone.utc)
            root=Path(root)
            ld.publish_quick_fx(root,True,archive,today)
            path=root/"data"/"quick_fx.json"
            sheet=root/"data"/"quick_fx.csv"
            self.assertEqual(set((root/"data").iterdir()),{path,sheet})
            doc=json.loads(path.read_text())
            self.assertEqual(doc["source"],"ECB")
            self.assertEqual(doc["checked"],"2019-02-28")
            self.assertEqual(doc["status"],"ok")
            self.assertEqual(doc["collected_at"],"2019-02-28T19:02:03Z")
            with sheet.open() as stream:
                rows=[[r["currency"],r["date"],float(r["usd_per_unit"])] for r in csv.DictReader(stream)]
            self.assertEqual(rows,[[k,*row] for k in ld.FX for row in doc["rates"][k]])
            with self.assertRaises(ValueError):
                ld.publish_quick_fx(root,True,lambda:archive(today),today)
            self.assertEqual(json.loads(path.read_text()),doc)
            clock.now.return_value = datetime(2019, 3, 1, 19, 2, 3, tzinfo=timezone.utc)
            ld.publish_quick_fx(root,False,lambda:b"invalid",today)
            doc=json.loads(path.read_text())
            self.assertEqual(doc["status"],"unavailable")
            self.assertEqual(doc["last_success"],"2019-02-28")
            self.assertEqual(doc["collected_at"],"2019-02-28T19:02:03Z")
            clock.now.assert_called_once()
            self.assertEqual(rows,[[k,*row] for k in ld.FX for row in doc["rates"][k]])
            self.assertEqual(len(sheet.read_text().splitlines()),1+len(rows))

    @patch("builtins.print")
    def test_failed_daily_refresh_does_not_invent_legacy_collection_time(self, _log):
        with TemporaryDirectory() as root:
            root=Path(root)
            path=root/"data"/"quick_fx.json"
            path.parent.mkdir()
            previous={"checked":"2019-02-27","status":"ok", "rates":{"ILS":[["2019-02-27",0.3]]}}
            path.write_text(json.dumps(previous))
            ld.publish_quick_fx(root,False,lambda:b"invalid",date(2019,2,28))
            doc=json.loads(path.read_text())
            self.assertEqual(doc["rates"],previous["rates"])
            self.assertEqual(doc["last_success"],previous["checked"])
            self.assertNotIn("collected_at",doc)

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
