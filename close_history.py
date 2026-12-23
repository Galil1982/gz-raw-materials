"""Retain verified closing history and append checked public-table observations.

Existing envelope creation/opening is unchanged. Historical envelopes stay opaque
to the collector; the owner's normal loader checks their exact overlap prices.
"""
import copy
import csv
import hashlib
import io
import json
import re
from datetime import date, datetime, timezone

import closing

KIND = "lme-close-history"
SOURCE = "Stock Market Data · LME 3M Close"
BOX_FIELDS = ("v", "recipient", "ephemeral", "nonce", "sealed")
CSV_FIELDS = ("format", "part", "first", "last", "rows", "added", "collected_at",
              "dates", "row_checksum", *BOX_FIELDS)
MAX_CSV_FIELD = 4 * 1024 * 1024


def canonical(doc):
    return json.dumps(doc, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False).encode("utf-8")


def checksum(data):
    return hashlib.sha256(data).hexdigest()


def document(values):
    return {"id": closing.CLOSE, "unit": "USD/t", "rows": [
        {"date": str(day), "value": value, "source": SOURCE}
        for day, value in values.items()]}


def _day(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("invalid retained history date")
    parsed = date.fromisoformat(value)
    if parsed > closing.TODAY or parsed.weekday() >= 5:
        raise ValueError("invalid retained history observation date")
    return parsed


def _stamp(value):
    if not isinstance(value, str) or not value.endswith("Z"):
        raise ValueError("retained history check time missing")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo != timezone.utc:
        raise ValueError("invalid retained history check time")


def _box(box, recipient):
    if (not isinstance(box, dict) or set(box) != set(BOX_FIELDS)
            or type(box.get("v")) is not int or box["v"] != 1
            or box["recipient"] != recipient
            or any(not isinstance(box[key], str) or not box[key]
                   for key in BOX_FIELDS[1:])):
        raise ValueError("invalid retained history envelope or recipient")


def validate_parts(parts, recipient):
    if not isinstance(parts, list) or not parts:
        raise ValueError("retained history parts missing")
    total, previous = 0, None
    for index, part in enumerate(parts):
        if not isinstance(part, dict):
            raise ValueError("invalid retained history part")
        first, last = _day(part.get("first")), _day(part.get("last"))
        rows, added = part.get("rows"), part.get("added")
        if (first > last or type(rows) is not int or rows < 1
                or type(added) is not int or not 0 <= added <= rows):
            raise ValueError("invalid retained history counts")
        _stamp(part.get("collected_at"))
        _box(part.get("box"), recipient)
        if index == 0:
            if rows < 2 or added != rows or "dates" in part or "row_checksum" in part:
                raise ValueError("invalid retained history baseline")
        else:
            dates = part.get("dates")
            if (not isinstance(dates, list) or len(dates) != rows
                    or any(not isinstance(day, str) for day in dates)):
                raise ValueError("retained history date list missing")
            parsed = [_day(day) for day in dates]
            if (parsed != sorted(set(parsed)) or parsed[0] != first or parsed[-1] != last
                    or previous not in parsed or last < previous
                    or sum(day > previous for day in parsed) != added
                    or not re.fullmatch(r"[0-9a-f]{64}", part.get("row_checksum", ""))):
                raise ValueError("invalid retained history anchor or additions")
        total += added
        previous = last
    return parts[0]["first"], parts[-1]["last"], total


def _read_csv(content):
    # The retained multi-year envelope exceeds Python's default 128 KiB field
    # limit. Permit a bounded field without changing unrelated CSV readers.
    previous_limit = csv.field_size_limit()
    try:
        csv.field_size_limit(MAX_CSV_FIELD)
        reader = csv.DictReader(io.StringIO(content))
        rows = list(reader)
        return tuple(reader.fieldnames or ()), rows
    finally:
        csv.field_size_limit(previous_limit)


def _csv_parts(content):
    fields, rows = _read_csv(content)
    if fields != CSV_FIELDS:
        raise ValueError("invalid multipart closing CSV header")
    parts = []
    for index, row in enumerate(rows):
        if row.get("format") != KIND or row.get("part") != str(index) or None in row:
            raise ValueError("invalid multipart closing CSV order")
        part = {key: row[key] for key in ("first", "last", "collected_at")}
        part.update(rows=int(row["rows"]), added=int(row["added"]))
        if row["dates"]:
            part["dates"] = json.loads(row["dates"])
        if row["row_checksum"]:
            part["row_checksum"] = row["row_checksum"]
        part["box"] = {key: int(row[key]) if key == "v" else row[key] for key in BOX_FIELDS}
        parts.append(part)
    return parts


def load_snapshot(folder, recipient):
    """Check the prior release before carrying its opaque bytes forward."""
    manifest = json.loads((folder / "latest.json").read_text(encoding="utf-8"))
    meta = manifest["series"][closing.CLOSE]
    raw = (folder / (closing.CLOSE + ".json")).read_bytes()
    raw_csv = (folder / (closing.CLOSE + ".csv")).read_bytes()
    if (meta.get("status") != "OK" or meta.get("private") is not True
            or meta.get("unit") != "USD/t" or meta.get("source") != SOURCE
            or meta.get("sha256") != checksum(raw)
            or (meta.get("csv_sha256") and meta["csv_sha256"] != checksum(raw_csv))):
        raise ValueError("previous closing snapshot failed verification")
    payload = json.loads(raw)
    if payload.get("v") == 1:
        base = {key: meta[key] for key in ("first", "last", "rows", "collected_at")}
        base["added"] = base["rows"]
        parts = [dict(base, box=payload)]
        fields, rows = _read_csv(raw_csv.decode("utf-8"))
        if set(fields) != set(BOX_FIELDS) or len(rows) != 1 or None in rows[0]:
            raise ValueError("previous closing CSV envelope missing")
        old_csv_box = {key: int(rows[0][key]) if key == "v" else rows[0][key] for key in BOX_FIELDS}
        csv_parts = [dict(base, box=old_csv_box)]
    elif (payload.get("v") == 2 and payload.get("kind") == KIND
          and payload.get("id") == closing.CLOSE and payload.get("unit") == "USD/t"
          and isinstance(payload.get("parts"), list) and len(payload["parts"]) >= 2):
        if meta.get("csv_sha256") != checksum(raw_csv):
            raise ValueError("multipart closing CSV checksum missing or invalid")
        parts = payload["parts"]
        if (meta.get("collected_at") != parts[-1].get("collected_at")
                or meta.get("history_collected_at") != parts[0].get("collected_at")):
            raise ValueError("closing metadata check times disagree with retained history")
        csv_parts = _csv_parts(raw_csv.decode("utf-8"))
    else:
        raise ValueError("unsupported previous closing history format")
    for collection in (parts, csv_parts):
        first, last, count = validate_parts(collection, recipient)
        if (first, last, count) != (meta.get("first"), meta.get("last"), meta.get("rows")):
            raise ValueError("previous closing metadata disagrees with retained history")
    if ([{key: value for key, value in part.items() if key != "box"} for part in parts]
            != [{key: value for key, value in part.items() if key != "box"} for part in csv_parts]):
        raise ValueError("closing JSON and CSV history parts disagree")
    return {"parts": parts, "csv_parts": csv_parts, "meta": meta}


def extend(snapshot, values, collected_at, recipient, seal):
    """Add only observations bridged to the verified release; never truncate it."""
    _stamp(collected_at)
    parts, csv_parts = copy.deepcopy(snapshot["parts"]), copy.deepcopy(snapshot["csv_parts"])
    previous = snapshot["meta"]
    if not values or max(values) < _day(previous["last"]):
        raise ValueError("closing source moved backwards")
    # A growing tail is replaced only after its complete old plaintext checksum
    # matches the freshly fetched table. Frozen history is not rewritten.
    if len(parts) > 1 and min(values) <= _day(parts[-1]["first"]):
        tail = parts[-1]
        known_dates = set(tail["dates"])
        if any(_day(tail["first"]) <= day <= _day(previous["last"])
               and str(day) not in known_dates for day in values):
            raise ValueError("closing source inserted a backdated active-tail observation")
        if any(_day(day) not in values for day in tail["dates"]):
            raise ValueError("closing table misses retained active-tail dates")
        retained = {_day(day): values[_day(day)] for day in tail["dates"]}
        if checksum(canonical(document(retained))) != tail["row_checksum"]:
            raise ValueError("closing source revised retained active-tail prices")
        anchor = _day(tail["first"])
        parts.pop()
        csv_parts.pop()
    else:
        anchor = _day(parts[-1]["last"])
    boundary = _day(parts[-1]["last"])
    if anchor not in values or boundary not in values:
        raise ValueError("closing table no longer overlaps the retained history")
    selected = {day: value for day, value in values.items() if day >= anchor}
    doc = document(selected)
    dates = list(map(str, selected))
    added = sum(day > boundary for day in selected)
    part = dict(first=dates[0], last=dates[-1], rows=len(dates), added=added,
                dates=dates, collected_at=collected_at,
                row_checksum=checksum(canonical(doc)))
    json_part = dict(part, box=seal(canonical(doc), recipient, closing.CLOSE + ".json"))
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=("date", "value", "source"), lineterminator="\n")
    writer.writeheader()
    writer.writerows(doc["rows"])
    csv_part = dict(part, box=seal(stream.getvalue().encode("utf-8"), recipient, closing.CLOSE + ".csv"))
    parts.append(json_part)
    csv_parts.append(csv_part)
    expected_recipient = json_part["box"]["recipient"]
    first, last, count = validate_parts(parts, expected_recipient)
    validate_parts(csv_parts, expected_recipient)
    if first != previous["first"] or count < previous["rows"]:
        raise ValueError("closing history would be truncated")
    payload = dict(v=2, kind=KIND, id=closing.CLOSE, unit="USD/t", parts=parts)
    output_csv = io.StringIO(newline="")
    writer = csv.DictWriter(output_csv, fieldnames=CSV_FIELDS, lineterminator="\n")
    writer.writeheader()
    for index, item in enumerate(csv_parts):
        row = {key: item[key] for key in ("first", "last", "rows", "added", "collected_at")}
        row.update(format=KIND, part=index, dates=json.dumps(item["dates"]) if "dates" in item else "",
                   row_checksum=item.get("row_checksum", ""), **item["box"])
        writer.writerow(row)
    csv_bytes = output_csv.getvalue().encode("utf-8")
    # Read the multipart CSV back before it participates in a publication.
    if _csv_parts(csv_bytes.decode("utf-8")) != csv_parts:
        raise ValueError("multipart closing CSV round-trip mismatch")
    meta = {key: value for key, value in previous.items() if key not in ("sha256", "last_value")}
    meta.update(first=first, last=last, rows=count, collected_at=collected_at,
                history_mode="retained-verified-history", history_collected_at=parts[0]["collected_at"],
                csv_sha256=checksum(csv_bytes))
    return {"json": canonical(payload), "csv": csv_bytes, "meta": meta,
            "added": count - previous["rows"], "parts": len(parts)}
