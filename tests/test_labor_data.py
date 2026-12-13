"""Synthetic test rows only, never market exports."""
import unittest
from datetime import datetime
from unittest.mock import patch
import labor_data as ld

class Publication(unittest.TestCase):
    def setUp(self):
        self.now=datetime(2026,7,1)
        self.r=[dict(period=str(y),value=10000,source="https://example.org") for y in (2019,2020)]

    def test_contract(self):
        ld.validate("cn", self.r, self.now)
        for bad in [dict(period="2020-01"),dict(period="2019"),dict(period="2021"),dict(period="2026"),
                    dict(value=-1),dict(value=float('nan')),dict(source="")]:
            with self.assertRaises(ValueError):
                ld.validate("cn",[self.r[0],{**self.r[1],**bad}],self.now)

    @patch("builtins.print")
    def test_failure_marks_previous_unavailable(self, _log):
        with patch.object(ld.labor_eu,"collect",return_value={k:[dict(r,period="2019-Q"+str(i+1)) for i,r in enumerate(self.r)] for k in ld.EU}), \
             patch.object(ld.labor_il,"collect",return_value=[dict(r,period="2019-0"+str(i+1)) for i,r in enumerate(self.r)]), \
             patch.object(ld.labor_fx,"collect",return_value={k:[] for k in ld.FX}), \
             patch.object(ld.labor_cn,"collect",side_effect=ValueError("fixture")), \
             patch.object(ld.labor_zj,"collect",return_value=self.r), \
             patch.object(ld.labor_cn,"collect_regions",return_value={k:self.r for k in ld.EAST}), \
             patch.object(ld.labor_tw,"collect",return_value=[]):
            pkg=ld.build(dict(series={"cn":dict(rows=self.r,asof="2025-10-01")}),self.now)
            self.assertEqual(pkg["series"]["cn"]["rows"],self.r)
            self.assertEqual(pkg["series"]["cn"]["status"],"unavailable")
            self.assertEqual(pkg["series"]["cn"]["asof"],"2025-10-01")
            self.assertEqual(pkg["series"]["east"]["status"],"ok")
