import unittest
from datetime import date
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
