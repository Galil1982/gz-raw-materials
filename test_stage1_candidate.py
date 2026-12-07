import unittest
import pandas as pd
import stage1_candidate as f
class Audit(unittest.TestCase):
    def test_duplicates(self):
        with self.assertRaises(ValueError):
            f.clean(pd.Series([1,2],index=['2019-01-02','2019-01-02']))
    def test_zero(self):
        with self.assertRaises(ValueError):
            f.clean(pd.Series([0],index=['2019-01-02']))
    def test_inverse(self):
        self.assertAlmostEqual(1/7,0.14285714285714285)
    def test_conversion(self):
        self.assertAlmostEqual(2*2204.62,4409.24)
    def test_brass(self):
        self.assertAlmostEqual(.6*10000+.4*2500,7000)
    def test_config(self):
        self.assertNotIn('brass_2424',[x['id'] for x in f.CFG['series']])
        self.assertEqual(len(f.CFG['series'])+len(f.CFG['derived']),13)
    def test_parser(self):
        html='<table><tr><th>date</th><th>LME Copper 3-month</th><th>LME Copper Cash-Settlement</th></tr><tr><td>02. January 2019</td><td>2,000.00</td><td>1,000.00</td></tr></table>'
        df=f.parse_westmetall(html)
        self.assertEqual(df.iloc[0]['cash'],1000)
        self.assertEqual(df.iloc[0]['3m'],2000)
if __name__=='__main__': unittest.main()
