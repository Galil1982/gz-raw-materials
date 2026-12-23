"""Validate raw output locally, then prepare the static site data for a public repository."""
from pathlib import Path
import csv
import hashlib
import json
import base64
import os
import re
import shutil
import tempfile
import subprocess
import sys
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

import fetch
import closing
import close_history
from audit_data import audit

ROOT = Path(__file__).resolve().parent
METALS = {"lme_cu_cash", "lme_cu_3m", "lme_zn_cash", "lme_zn_3m", "brass_idx", closing.CLOSE}


def enc(b):
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def dec(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def public(key):
    return key.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)


def seal(data, recipient, filename):
    peer = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), recipient)
    ephemeral = ec.generate_private_key(ec.SECP256R1())
    nonce = os.urandom(12)
    secret = ephemeral.exchange(ec.ECDH(), peer)
    context = ("gz-market-v1/" + filename).encode()
    key = HKDF(algorithm=hashes.SHA256(), length=32, salt=nonce, info=context).derive(secret)
    encrypted = AESGCM(key).encrypt(nonce, data, context)
    return dict(v=1, recipient=enc(recipient), ephemeral=enc(public(ephemeral)),
                nonce=enc(nonce), sealed=enc(encrypted))


def close_files(folder, values, collected_at=None):
    name = closing.CLOSE
    src = "Stock Market Data · LME 3M Close"
    rows = [{"date": str(d), "value": v, "source": src} for d, v in values.items()]
    fetch.write_json(folder / (name + ".json"), dict(id=name, unit="USD/t", rows=rows))
    with (folder / (name + ".csv")).open("w", encoding="utf-8", newline="") as out:
        writer = csv.DictWriter(out, fieldnames=["date", "value", "source"], lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    with (folder / (name + ".csv")).open(encoding="utf-8") as source:
        parsed = json.loads((folder / (name + ".json")).read_text())["rows"]
        raw = list(csv.DictReader(source))
        if len(raw) != len(rows) or parsed != rows or any(
            r["date"] != j["date"] or float(r["value"]) != j["value"] or r["source"] != j["source"]
            for r, j in zip(raw, parsed)):
            raise ValueError("close verification failed")
    meta = dict(name="נחושת LME ל־3 חודשים · סגירה", unit="USD/t", symbol="LME 3M Close",
                source=src, status="OK", last_source=src, first=rows[0]["date"],
                last=rows[-1]["date"], rows=len(rows))
    # Re-exporting/encrypting a snapshot does not mean its source was checked again.
    if collected_at is not None:
        meta["collected_at"] = collected_at
    return meta


def prepare(raw, target, recipient, close_meta, close_bundle=None):
    target.mkdir(parents=True, exist_ok=True)
    meta = json.loads((raw / "latest.json").read_text())
    # Identify this publication run; this is not an observation or source-check time.
    run_id = os.environ.get("GITHUB_RUN_ID", "")
    meta.pop("collection_run_id", None)
    if re.fullmatch(r"[1-9][0-9]*", run_id):
        meta["collection_run_id"] = run_id
    if close_meta:
        meta["series"][closing.CLOSE] = close_meta
    for sid, entry in meta["series"].items():
        private = sid in METALS
        if private:
            entry.pop("last_value", None)
            entry["private"] = True
        for suffix in (".json", ".csv"):
            name = sid + suffix
            if sid == closing.CLOSE and close_bundle is not None:
                (target / name).write_bytes(close_bundle[suffix[1:]])
                if suffix == ".json":
                    entry["sha256"] = hashlib.sha256(close_bundle["json"]).hexdigest()
                continue
            original = (raw / name).read_bytes()
            if private:
                box = seal(original, recipient, name)
                if suffix == ".csv":
                    with (target / name).open("w", encoding="utf-8", newline="") as f:
                        writer = csv.DictWriter(f, fieldnames=box.keys(), lineterminator="\n")
                        writer.writeheader()
                        writer.writerow(box)
                else:
                    fetch.write_json(target / name, box)
            else:
                (target / name).write_bytes(original)
            if suffix == ".json":
                entry["sha256"] = hashlib.sha256((target / name).read_bytes()).hexdigest()
    fetch.write_json(target / "latest.json", meta)


def smoke(raw, result):
    # The test browser only sees a one-time fixture key. Never ship it.
    session = ec.generate_private_key(ec.SECP256R1())
    fixture = raw / (closing.CLOSE + ".json")
    with tempfile.TemporaryDirectory() as td:
        stage = Path(td)
        for name in ["app", "index.html", "manifest.webmanifest", "sw.js"]:
            (shutil.copytree if name == "app" else shutil.copy)(ROOT / name, stage / name)
        prepare(raw, stage / "data", public(session), result)
        env = dict(os.environ, GZ_TEST_ROOT=str(stage), GZ_TEST_FIXTURE=str(fixture),
                   GZ_TEST_KEY=enc(session.private_numbers().private_value.to_bytes(32, "big")))
        subprocess.run([sys.executable, str(ROOT / "tests/browser_smoke.py")], env=env, check=True)


def run():
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        raw = work / "data"
        recipient = dec((ROOT / "view-public.txt").read_text().strip())
        previous = close_history.load_snapshot(ROOT / "data", enc(recipient))
        fetch.fred_publication()
        if fetch.main(work):
            shutil.copyfile(work / "data_report.md", ROOT / "data_report.md")
            raise SystemExit(1)
        audit(raw)
        note = ["", "## נחושת Copper MCU · היסטוריה ומחיר אחרון", ""]
        try:
            close = closing.copper_recent()
            checked_at = fetch.utc_stamp()
            close_files(raw, close, checked_at)
            bundle = close_history.extend(previous, close, checked_at, recipient, seal)
            summary = bundle["meta"]
            info = fetch.inspect(close, min(close))
            note += [f"הצלחה · {summary['source']} · {len(close)} תצפיות בטבלה הנוכחית; המחיר, התאריך והשינוי האחרון תואמים ל־Cnyes.",
                     f"נשמרה ההיסטוריה המאומתת מ־{summary['first']} ונוספו {bundle['added']} תצפיות. בסדרה המלאה {summary['rows']} תצפיות עד {summary['last']}.",
                     "גרף ההיסטוריה אינו נדרש לעדכון. הנתונים הישנים נשמרים מוצפנים ללא שינוי; אינם מוצגים כאילו נמשכו מחדש. הדפדפן האישי מאמת התאמה מדויקת בכל חפיפה לפני שימוש בסדרה. אין החלפת חוזה ואין צירוף למחירי Westmetall.",
                     "ימי חול ללא תצפית בחלון · " + (", ".join(info["missing"]) or "אין"),
                     f'קפיצות מעל 15% · {len(info["jumps"])}']
        except Exception as err:
            note += [f"כשל בבדיקת מחירי הסגירה · {type(err).__name__} · {str(err)[:250]}"]
            (ROOT / "data_report.md").write_text((work / "data_report.md").read_text() + "\n".join(note))
            raise
        if "--browser" in sys.argv:
            subprocess.run([sys.executable, str(ROOT / "tests/browser_history.py")], check=True)
        output = work / "published"
        prepare(raw, output, recipient, summary, bundle)
        destination = ROOT / "data"
        destination.mkdir(exist_ok=True)
        for path in output.iterdir():
            shutil.copyfile(path, destination / path.name)
        note += ["", "מחירי LME והפליז נשמרים בקובצי JSON ו־CSV מוצפנים. מפתח הפענוח נשמר רק אצל בעל הקישור האישי. CSV הסגירות מכיל רכיבים מוצפנים לפי סדר, בפורמט lme-close-history.", ""]
        (ROOT / "data_report.md").write_text((work / "data_report.md").read_text() + "\n".join(note))
        print("Verified the daily closing quote and prepared 14 JSON/CSV pairs.")


if __name__ == "__main__":
    run()


