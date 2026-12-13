"""Synthetic table fixtures only. No actual salaries in the test data."""
from datetime import date
import unittest
from unittest.mock import patch

import labor_cn as cn


def fixture(year, curr=11000, prev=10000, change="10.0", private=True):
    status = '' if private else '非'
    return f"""<p>表 5 {year}年城镇{status}私营单位分行业<span>门类</span>就业人员年平均工资及增速</p>
    <table><tr><td>行　业</td><td>{year}年</td><td>{year-1}年</td><td>名义增长率</td></tr>
    <tr><td>合计</td><td>54321</td><td>43210</td><td>0.0</td></tr>
    <tr><td>制造业</td><td>{curr}</td><td>{prev}</td><td>{change}</td></tr></table>"""


class AnnualWageTests(unittest.TestCase):
    def test_private_only_and_identical_mobile_copy(self):
        page = fixture(2020, private=False) + fixture(2020) * 2
        self.assertEqual(cn.parse_release(page, 2020), {2019:10000, 2020:11000})
        self.assertEqual(cn.parse_release(fixture(2020, 9900, 10000, "-1.0").replace("门类", ""), 2020)[2020], 9900)

    def test_ambiguous_missing_or_invalid(self):
        for page in [fixture(2024, private=False), fixture(2024, change="0.5"),
                     fixture(2024) + fixture(2024, 12000, 10000, "20"),
                     fixture(2024).replace("制造业", "采矿业"), fixture(2023), fixture(2024, 0)]:
            with self.subTest(page=page), self.assertRaises(ValueError):
                cn.parse_release(page, 2024)

    @patch.object(cn, "_discover", return_value={})
    @patch.object(cn, "_download")
    def test_more_recent_release_wins(self, download, discover):
        download.side_effect = [fixture(y) for y in sorted(cn.RELEASES)]
        rows = cn.collect()
        self.assertEqual([r["period"] for r in rows], [str(y) for y in range(2019, 2026)])
        self.assertEqual(rows[-2]["source"], cn.RELEASES[2025])
        self.assertEqual(rows[-2]["value"], 10000.0)

    @patch.object(cn, "_download")
    def test_discovery_uses_only_nbs_links(self, download):
        href = "202705/t20270515_1234.html"
        download.return_value = f'<a href="{href}">2026年城镇单位就业人员年平均工资情况</a>'
        self.assertEqual(cn._discover(date(2027, 6, 1)), {2026:cn.INDEX+href})
        self.assertFalse(cn._official("https://example.org/sj/zxfb/"))

    @patch.object(cn, "_discover", return_value={})
    @patch.object(cn, "_download")
    def test_separate_all_industry_regions(self, download, discover):
        def page(y):
            header = fixture(y).replace("行业", "区域").replace("分行业<span>门类</span>", "分区域")
            header = header.replace("分区域<span>门类</span>", "分四大区域" if y == 2020 else "分区域")
            header = header.replace("行　业", "区　域").split("<tr><td>制造业")[0]
            lines = "".join(f"<tr><td>{name}</td><td>{i*11000}</td><td>{i*10000}</td><td>10.0</td></tr>"
                            for i, name in enumerate(cn.REGIONS, 1))
            return header + lines + "</table>"
        download.side_effect = [page(y) for y in sorted(cn.RELEASES)]
        result = cn.collect_regions()
        self.assertEqual(set(result), {"east","central","west","northeast"})
        self.assertEqual(result["east"][-1]["value"], 11000)
        self.assertEqual(result["west"][0]["value"], 30000)
        self.assertEqual(result["northeast"][0]["period"], "2019")
        with self.assertRaises(ValueError):
            cn.parse_regions(page(2020).replace("东部地区", "N/A"), 2020)
        with self.assertRaises(ValueError):
            cn.parse_release(page(2020), 2020)
