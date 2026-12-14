import base64
import copy
import json
import struct
import unittest
from datetime import date
from unittest.mock import patch
import closing
import publish_data as pub
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF


class CloseTests(unittest.TestCase):
    # Synthetic records, no market data.
    sample = """<table><tr><th>日付</th><th>LME銅</th><th>前日比</th></tr>
        <tr><td>2025年2月12日</td><td>1,002.50</td><td>+2.50</td></tr>
        <tr><td>2025年2月11日</td><td>1,000.00</td><td>+5</td></tr></table>"""
    cross = '<table><tr><td>2025/02/12</td><td>銅(期貨3月)</td><td>LME</td><td>美元/噸</td><td>1,002.50</td><td>+2.50</td><td>0.25</td></tr></table>'

    @staticmethod
    def trace(dates=None, prices=None, visible=True):
        dates = dates or ['2019-01-02', '2025-02-10', '2025-02-11', '2025-02-12']
        prices = prices or [900.0, 995.0, 1000.0, 1002.5]
        return {'name': 'LME銅', 'type': 'scatter', 'visible': visible,
                'x': [d + 'T00:00:00.000000' for d in dates],
                'y': {'dtype': 'f8', 'bdata': base64.b64encode(
                    struct.pack(f'<{len(prices)}d', *prices)).decode('ascii')}}

    @staticmethod
    def chart(*traces):
        return '<script>Plotly.newPlot("fixture", ' + json.dumps(
            list(traces), ensure_ascii=False) + ', {});</script>'

    def collect(self, trace=None, table=None, cross=None, today=date(2025, 2, 14)):
        pages = {closing.URL: self.sample if table is None else table,
                 closing.HISTORY: self.chart(self.trace() if trace is None else trace),
                 closing.CHECK: self.cross if cross is None else cross}
        with patch.object(closing, 'download', side_effect=pages.__getitem__), \
                patch.object(closing, 'TODAY', today):
            return closing.copper_close()

    def test_daily_history_not_hidden_monthly_trace(self):
        monthly = self.trace(['2025-01-31', '2025-02-28'], [888.0, 999.0], visible=False)
        for traces in ((monthly, self.trace()), (self.trace(), monthly)):
            values = closing.chart_series(self.chart(*traces))
            self.assertEqual(list(values), [date(2019, 1, 2), date(2025, 2, 10),
                                            date(2025, 2, 11), date(2025, 2, 12)])
            self.assertEqual(values[date(2025, 2, 12)], 1002.5)
        with patch.object(closing, 'START', date(2025, 2, 11)):
            self.assertEqual(len(closing.chart_series(self.chart(self.trace()))), 2)
        monthly['visible'] = True
        with self.assertRaisesRegex(ValueError, 'daily observations'):
            closing.chart_series(self.chart(monthly))

    def test_chart_rejects_malformed_binary_without_rounding(self):
        bad_encodings = [
            {'dtype': 'f4', 'bdata': self.trace()['y']['bdata']},
            {'dtype': 'f8', 'bdata': 'not-base64!'},
            {'dtype': 'f8', 'bdata': base64.b64encode(b'1234567').decode()},
            {'dtype': 'f8', 'bdata': base64.b64encode(struct.pack('<d', 1000.0)).decode()},
            {'dtype': 'f8', 'bdata': None},
            dict(self.trace()['y'], shape='2,2'),
        ]
        for encoded in bad_encodings:
            trace = self.trace()
            trace['y'] = encoded
            with self.subTest(encoded=encoded.get('dtype')), self.assertRaises(ValueError):
                closing.chart_series(self.chart(trace))

    def test_chart_rejects_bad_dates_and_nonpositive_or_nonfinite_prices(self):
        bad_dates = [
            ['2025-02-11', '2025-02-11'],
            ['2025-02-12', '2025-02-11'],
            ['2025-02-11', '2025-02-15'],  # Saturday.
            ['2025-02-11', '2025-02-17'],  # Future relative to the fixed clock.
            ['2025-02-11', '2025-02-30'],
            ['2025-02-11', '2025/02/12'],
        ]
        with patch.object(closing, 'TODAY', date(2025, 2, 14)):
            for dates in bad_dates:
                with self.subTest(dates=dates), self.assertRaises(ValueError):
                    closing.chart_series(self.chart(self.trace(dates, [1000.0, 1002.5])))
        for price in [0.0, -1.0, float('nan'), float('inf'), float('-inf')]:
            with self.subTest(price=price), self.assertRaises(ValueError):
                closing.chart_series(self.chart(self.trace(prices=[900.0, 995.0, price, 1002.5])))
        trace = self.trace()
        trace['x'][-1] = '2025-02-12T12:00:00.000000'
        with self.assertRaisesRegex(ValueError, 'ISO date'):
            closing.chart_series(self.chart(trace))

    def test_chart_json_is_data_only_and_trace_identity_is_required(self):
        page = self.chart(self.trace())
        for broken in [
            page.replace('Plotly.newPlot', 'differentPlot'),
            page.replace('"visible": true', '"visible": true, "visible": true'),
            page.replace('"visible": true', '"visible": NaN'),
            page.replace(', {});', ' + run_code(), {});'),
            page.replace('LME銅', 'NY銅'),
            self.chart(self.trace(), copy.deepcopy(self.trace())),
        ]:
            with self.subTest(broken=broken[:80]), self.assertRaises(ValueError):
                closing.chart_series(broken)

    def test_complete_history_requires_all_recent_prices_to_match_exactly(self):
        values = self.collect()
        self.assertEqual(len(values), 4)
        self.assertEqual(values[date(2019, 1, 2)], 900.0)
        for price in [999.0, 1000.000000001]:
            with self.subTest(price=price), self.assertRaisesRegex(ValueError, 'historical prices'):
                self.collect(trace=self.trace(prices=[900.0, 995.0, price, 1002.5]))
        with self.assertRaisesRegex(ValueError, 'misses recent'):
            self.collect(trace=self.trace(['2025-02-10', '2025-02-12'], [995.0, 1002.5]))
        with self.assertRaisesRegex(ValueError, 'latest date'):
            self.collect(trace=self.trace(['2025-02-10', '2025-02-11', '2025-02-12', '2025-02-13'],
                                          [995.0, 1000.0, 1002.5, 1003.0]))

    def test_latest_independent_date_price_delta_and_freshness(self):
        for cross in [self.cross.replace('2025/02/12', '2025/02/11'),
                      self.cross.replace('1,002.50', '1,002.51')]:
            with self.assertRaisesRegex(ValueError, 'date or price'):
                self.collect(cross=cross)
        with self.assertRaisesRegex(ValueError, 'previous session'):
            self.collect(cross=self.cross.replace('+2.50', '+2.49'))
        with self.assertRaisesRegex(ValueError, 'eight calendar days'):
            self.collect(today=date(2025, 2, 21))

    def test_decimal_daily_change_does_not_depend_on_binary_float_rounding(self):
        # Hand calculation: 1000.20 - 1000.10 = 0.10 exactly.
        table = self.sample.replace('1,002.50', '1,000.20').replace('1,000.00', '1,000.10').replace('+2.50', '+0.10')
        cross = self.cross.replace('1,002.50', '1,000.20').replace('+2.50', '+0.10')
        values = self.collect(trace=self.trace(prices=[900.0, 995.1, 1000.1, 1000.2]),
                              table=table, cross=cross)
        self.assertEqual(values[date(2025, 2, 12)], 1000.2)

    def test_close_source(self):
        self.assertEqual(closing.table_series(self.sample)[date(2025,2,12)], 1002.50)
        for broken in (self.sample.replace('LME銅','NY銅'), self.sample.replace('+2.50', '+1')):
            with self.assertRaises(ValueError):
                closing.table_series(broken)

    def test_exchange_and_units(self):
        page = '<table><tr><td>2025/02/12</td><td>銅(期貨3月)</td><td>LME</td><td>美元/噸</td><td>1,002.50</td><td>+2.50</td><td>0.25</td></tr></table>'
        self.assertEqual(closing.latest_cross(page)[1:], (1002.50,2.5))
        for invalid in ('銅(期貨3月)', 'LME', '美元/噸'):
            with self.assertRaises(ValueError):
                closing.latest_cross(page.replace(invalid,'other'))

    def test_owner_view(self):
        key=ec.generate_private_key(ec.SECP256R1())
        box=pub.seal(b"test", pub.public(key), 'test.json')
        info=b"gz-market-v1/test.json"
        nonce=pub.dec(box['nonce'])
        peer=ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(),pub.dec(box['ephemeral']))
        session=HKDF(algorithm=hashes.SHA256(),length=32,salt=nonce,info=info).derive(key.exchange(ec.ECDH(),peer))
        self.assertEqual(AESGCM(session).decrypt(nonce,pub.dec(box['sealed']),info),b"test")

