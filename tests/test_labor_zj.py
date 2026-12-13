"""Synthetic tables for Zhejiang header, period, provenance and revision checks."""
import unittest
from unittest.mock import patch
import labor_zj as zj

VALUES = (12345, 13579, 23456, 34567)


def fixture(y):
    return f"""<p>浙江省 {y}年度单位就业人员分行业年平均工资表 单位：元</p>
    <table><thead><tr><th rowspan="2">行 业</th><th colspan="2">非私营</th><th colspan="2">私营</th></tr>
    <tr><th>全部</th><th>在岗职工</th><th>全部</th><th>在岗职工</th></tr></thead>
    <tbody><tr><td>合 计</td><td>11000</td><td>12000</td><td>13000</td><td>14000</td></tr>
    <tr><td>制<span>造业</span></td><td>12345</td><td>13579</td><td>23456</td><td>34567</td></tr>
    </tbody></table>"""


@patch.object(zj, "CHECK", {y: VALUES for y in zj.RELEASES})
class Tests(unittest.TestCase):
    def test_correct_population(self):
        page = fixture(2025)
        self.assertEqual(zj.parse_release(page * 2, 2025), 23456)
        for a, b in [("2025", "2024"), ("浙江省", "北京市"), ("非私营", "私营"),
                     ("全部", "在岗职工"), ("造业", "造行业"), ("23456", "23654"),
                     ("单位：元", "单位：万元"), ("23456", "n/a")]:
            with self.subTest(a=a), self.assertRaises(ValueError):
                zj.parse_release(page.replace(a, b), 2025)
        with self.assertRaises(ValueError):
            zj.parse_release(page+page.replace("23456","65432"), 2025)

    @patch.object(zj, "_download")
    @patch("builtins.print")
    def test_fallback_provenance_and_strict_mode(self, _log, get):
        get.side_effect = lambda url: "" if url.startswith(zj.BASE) else next(
            fixture(year) for year, urls in zj.RELEASES.items() if url in urls)
        self.assertEqual(zj.collect(), [
            dict(period=str(y), value=23456., source=urls[1]) for y, urls in zj.RELEASES.items()])
        with self.assertRaises(ValueError):
            zj.collect(False)
        get.side_effect = lambda _: ""
        with self.assertRaises(ValueError):
            zj.collect()

    @patch.object(zj, "_download", return_value=fixture(2023).replace("23456", "22222"))
    def test_revision_is_not_hidden_by_mirror(self, get):
        with self.assertRaises(ValueError):
            zj.collect()
        get.assert_called_once()


if __name__ == "__main__":
    unittest.main()
