"""Synthetic JSON-stat fixtures only."""
from datetime import date
import unittest

import labor_eu as eu


def payload():
    dims = {key:[code] for key, code in eu.FILTERS.items()}
    dims.update(geo=["EU27_2020", "EL", "IT", "EA20", "EA21", "UK"],
                time=["2018-Q4", "2019-Q1", "2019-Q2", "2026-Q4"])
    return {"id": list(dims), "size": list(map(len, dims.values())),
            "dimension": {k:{"category":{"index":v}} for k, v in dims.items()},
            "value":{"0":70, "1":91, "2":93, "3":150, "6":81.4,
                     "5":79, "9":80, "10":80, "13":85, "14":86, "17":84, "18":85, "21":95, "22":96},
            "status":{"1":"p", "6":"e", "9":"c"}}


class EUCommission(unittest.TestCase):
    def parse(self, p):
        return eu.parse(p, today=date(2026,12,1))

    def test_geo_mapping_missing_values_and_provisional(self):
        data=self.parse(payload())
        self.assertEqual(set(data), {"eu","gr","ea20"})
        self.assertEqual([r["period"] for r in data["eu"]], ["2019-Q1","2019-Q2"])
        self.assertEqual([r["value"] for r in data["eu"]], [91,93])
        self.assertEqual(data["eu"][0]["status"], "p")
        self.assertEqual(data["gr"][1]["period"], "2019-Q2")
        self.assertIn("geo=EL", data["gr"][0]["source"])
        self.assertEqual(data["ea20"][0]["value"], 85)

    def test_dense_transposed_array_and_mapped_axes(self):
        p = payload()
        p["id"][-2:] = ["time","geo"]
        p["size"][-2:] = [4,6]
        p["dimension"]["geo"]["category"]["index"] = {"EU27_2020":1,"EL":0,"DE":2,"PL":3,"RO":4,"ES":5}
        p["status"]={}
        p["value"]=[None]*24
        p["value"][8]=91.2
        p["value"][14]=93.1
        p["value"][9]=102.5
        p["value"][15]=103.3
        data=self.parse(p)
        self.assertEqual(data["de"][0]["period"],"2019-Q1")
        self.assertEqual(data["pl"][1]["value"],103.3)
        self.assertEqual(set(data),{"de","pl"})

    def test_wrong_metric_or_invalid_series(self):
        for dim, code in [("freq","A"),("nace_r2","B-S"),("unit","PCH_SM"),
                          ("s_adj","NSA"),("lcstruct","D11")]:
            p=payload()
            p["dimension"][dim]["category"]["index"]=[code]
            with self.subTest(dim=dim), self.assertRaises(ValueError):
                self.parse(p)
        for item in [0, float("nan"), -11, True, "108.5"]:
            p=payload()
            p["value"]["1"]=item
            self.assertEqual(set(self.parse(p)),{"gr","ea20"})

    def test_release_shape_and_rebasing(self):
        p=payload()
        p["value"]={}
        with self.assertRaises(ValueError):
            self.parse(p)
        p["value"]={str(i):250 for i in range(4)}
        p["dimension"]["time"]["category"]["index"]=[f"2020-Q{i}" for i in range(1,5)]
        with self.assertRaises(ValueError):
            self.parse(p)
        p["value"]={str(i):100 for i in range(4)}
        self.assertEqual(len(self.parse(p)["eu"]),4)
