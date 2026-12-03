// Period helpers: years, months and quarters. Run with: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { fmt, nextPeriod, shiftPeriod, periodX, points, valueAt } from "../assets/util.js";

test("quarters step across the year", () => {
  assert.equal(nextPeriod("2025-Q3"), "2025-Q4");
  assert.equal(nextPeriod("2025-Q4"), "2026-Q1");
  assert.equal(shiftPeriod("2026-Q1", -1), "2025-Q4");
  assert.equal(shiftPeriod("2026-Q2", -8), "2024-Q2");
});

test("months and years still work", () => {
  assert.equal(nextPeriod("2025-12"), "2026-01");
  assert.equal(nextPeriod(2025), 2026);
  assert.equal(shiftPeriod("2026-01", -1), "2025-12");
});

test("October and the October-to-December quarter share a place on the x axis", () => {
  assert.equal(periodX("2025-Q4"), periodX("2025-10"));
  assert.equal(periodX("2025-Q1"), 2025);
  assert.equal(periodX(2025), 2025);
});

test("quarters are written as months", () => {
  assert.equal(fmt.quarter("2026-Q2"), "Apr–Jun 2026");
  assert.equal(fmt.quarterLong("2025-Q4"), "October to December 2025");
  assert.equal(fmt.period("2026-Q1"), "Jan–Mar 2026");
  assert.equal(fmt.period("2026-03"), "Mar 2026");
  assert.equal(fmt.period(2026), "2026");
});

test("a quarterly series lines up with its periods", () => {
  const s = { start: "2025-Q3", values: [1500, null, 1550] };
  assert.deepEqual(points(s).map((p) => p.p), ["2025-Q3", "2025-Q4", "2026-Q1"]);
  assert.equal(valueAt(s, "2026-Q1"), 1550);
  assert.equal(valueAt(s, "2025-Q4"), null);
});
