"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Months = require("../app/months.js");

// Synthetic test observations only. The identifiers exercise source-specific rules.
const series = (d, v, src = "test") => ({
  d, v, src: Array.isArray(src) ? src : d.map(() => src)
});
const days = ["2024-02-01", "2024-02-28", "2024-02-29", "2024-03-01"];
const asOf = "2024-03-04";
const feb = (data, id, usd = false) => Months.build(data, asOf).buckets(id, usd).get("2024-02");
const ref = series(days, [10, 20, 40, 80]);
const pp = series(days, [20, 10, 40, 60]);
const fx = series(days, [1 / 2, 1 / 4, 1 / 8, 1 / 16], "test FRED");

test("calendar windows cross year boundaries and keep both endpoints", () => {
  assert.equal(Months.shift("2024-01", -1), "2023-12");
  assert.equal(Months.shift("2023-12", 14), "2025-02");
  assert.deepEqual(Months.list("2023-12", "2024-02"), ["2023-12", "2024-01", "2024-02"]);
  assert.deepEqual(Months.list("2024-02", "2024-02"), ["2024-02"]);
  assert.deepEqual(Months.list("2024-02", "2023-12"), []);
  assert.equal(Months.build({}, "2024-01-01").end, "2023-12");
});

test("leap day counts once, without weekend filling or rounding the average", () => {
  const row = feb({lme_cu_3m: ref}, "lme_cu_3m");
  assert.equal(row.ok, true);
  assert.equal(row.first, "2024-02-01");
  assert.equal(row.last, "2024-02-29");
  assert.equal(row.count, 3);
  assert.equal(row.mean, 70 / 3);
});

test("current month and future observations stay out of confirmed averages", () => {
  const data = {lme_cu_3m: series([...days, "2024-03-05", "2024-04-01"], [1, 2, 3, 4, 5, 6])};
  const snapshot = Months.build(data, asOf);
  const rows = snapshot.buckets("lme_cu_3m");
  assert.equal(snapshot.current, "2024-03");
  assert.equal(snapshot.end, "2024-02");
  assert.equal(rows.get("2024-02").ok, true);
  assert.equal(rows.get("2024-03").ok, false);
  assert.equal(rows.get("2024-03").count, 1);
  assert.equal(rows.has("2024-04"), false);
});

test("a missing next-month observation cannot be confirmed with future data", () => {
  const d = days.slice(0, 3);
  for (const dates of [d, [...d, "2024-03-05"]]) {
    const data = {lme_cu_3m: series(dates, ref.v.slice(0, dates.length))};
    assert.equal(feb(data, "lme_cu_3m").ok, false);
  }
});

test("cash, three-month reference and close share a calendar but never prices", () => {
  const snapshot = Months.build({
    lme_cu_cash: series(days, [1, 2, 3, 4]),
    lme_cu_3m: ref,
    lme_cu_close: series(days, [200, 100, 300, 400])
  }, asOf);
  for (const [id, expected] of [["lme_cu_cash", 2], ["lme_cu_3m", 70 / 3], ["lme_cu_close", 200]]) {
    const row = snapshot.buckets(id).get("2024-02");
    assert.equal(row.ok, true);
    assert.equal(row.mean, expected);
  }
});

test("truncated or gapped closing series never borrows reference observations", () => {
  for (const omitted of [0, 1, 2]) {
    const close = series(days.filter((_, i) => i !== omitted), [40, 60, 80]);
    const data = {lme_cu_3m: ref, lme_cu_close: close};
    const row = feb(data, "lme_cu_close");
    assert.equal(row.ok, false);
    assert.equal(row.count, 2);
    assert.equal(feb(data, "lme_cu_3m").ok, true);
  }
  assert.equal(feb({lme_cu_close: ref}, "lme_cu_close").ok, false);
  for (const calendar of [series([], []), series([days[3]], [80])]) {
    assert.equal(feb({lme_cu_close: ref, lme_cu_3m: calendar}, "lme_cu_close").ok, false);
  }
});

test("FX averages use daily inverted rates as supplied", () => {
  const data = {cny_usd: fx, twd_usd: series(days, [1 / 8, 1 / 16, 1 / 32, 1 / 64])};
  assert.equal(feb(data, "cny_usd").mean, 0.875 / 3);
  assert.equal(feb(data, "twd_usd").mean, 0.21875 / 3);
  assert.equal(feb(data, "cny_usd").ok, true);
});

test("PP conversion averages matched daily costs, independent of cached local means", () => {
  const snapshot = Months.build({dce_pp: pp, cny_usd: fx}, asOf);
  const local = snapshot.buckets("dce_pp").get("2024-02");
  const usd = snapshot.buckets("dce_pp", true).get("2024-02");
  assert.equal(local.mean, 70 / 3);
  assert.equal(usd.ok, true);
  assert.equal(usd.mean, (10 + 2.5 + 5) / 3);
  assert.notEqual(usd.mean, local.mean * (0.875 / 3));
});

test("missing currency on a trading date blocks PP conversion, including empty FX series", () => {
  const gap = series([days[0], days[2], days[3]], [1, 2, 3]);
  const future = series([...days.slice(0, 3), "2024-03-05"], fx.v);
  for (const rates of [{}, {cny_usd: gap}, {cny_usd: series([], [])}, {cny_usd: future}]) {
    const data = {dce_pp: pp, ...rates};
    assert.equal(feb(data, "dce_pp", true).ok, false);
    assert.equal(feb(data, "dce_pp").ok, true);
  }
});

test("provisional FX data cannot validate a completed month or converted PP costs", () => {
  const data = {dce_pp: pp, cny_usd: series(days, fx.v, ["test", "test", "test Yahoo", "test"])};
  assert.equal(feb(data, "cny_usd").ok, false);
  assert.equal(feb(data, "dce_pp", true).ok, false);
});

test("missing series, empty series and one observation do not generate valid averages", () => {
  const snapshot = Months.build({dce_pp: series([], [])}, asOf);
  assert.equal(snapshot.buckets("lme_cu_3m").size, 0);
  assert.equal(snapshot.buckets("dce_pp").size, 0);
  const single = series([days[0], days[3]], [10, 20]);
  assert.equal(feb({dce_pp: single}, "dce_pp").ok, false);
});
