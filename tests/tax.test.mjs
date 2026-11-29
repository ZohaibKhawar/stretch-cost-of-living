// Take-home pay checks. Run from the project folder with: node --test
// (No Node on your machine? docker run --rm -v "$PWD":/app -w /app node:24-alpine node --test)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { takeHome, bracketTax } from "../assets/tax.js";

const tax = JSON.parse(readFileSync(new URL("../data/tax.json", import.meta.url), "utf8"));
const cities = JSON.parse(readFileSync(new URL("../data/cities.json", import.meta.url), "utf8"));
const near = (actual, expected, cents = 2) => assert.ok(Math.abs(actual - expected) <= cents / 100, `${actual} is not ${expected}`);

test("brackets add up piece by piece", () => {
  const fed = tax.federal.brackets;
  assert.equal(bracketTax(0, fed), 0);
  near(bracketTax(58523, fed), 58523 * 0.14);
  // CRA's worked example (T4032-ON, January 2026): $62,798.84 × 0.205 − K of $3,804 = $9,069.76
  near(bracketTax(62798.84, fed), 9069.76, 2);
});

test("Ontario, $60,000, worked by hand from T4127", () => {
  const r = takeHome(60000, "ON", tax);
  near(r.pension, 3361.75); // 5.95% of (60,000 − 3,500)
  near(r.ei, 978); // 1.63% of 60,000
  // taxable 59,435 (first additional CPP deducted); federal credits 14% of
  // 16,452 + 2,796.75 + 978 + 1,501
  near(r.federal, 5338.30);
  // Ontario: 5.05% credits on 12,989 + 2,796.75 + 978, plus the $600 health premium
  near(r.provincial, 2982.20);
  near(r.net, 47339.75);
});

test("Quebec, $60,000: QPP, QPIP, the federal abatement and Quebec's own tax", () => {
  const r = takeHome(60000, "QC", tax);
  near(r.pension, 3559.5); // 6.3% of 56,500
  near(r.ei, 780); // 1.30%
  near(r.qpip, 258); // 0.43%
  near(r.federal, 4427.35); // (8,380.18 − 14% of 21,985.50) × 0.835
  near(r.provincial, 5646.62); // taxable 57,985 after the $1,450 worker deduction, less 14% of 18,952
  near(r.net, 45328.53);
});

test("contributions stop at the yearly maximums", () => {
  const r = takeHome(250000, "AB", tax);
  near(r.pension, 4230.45 + 416); // CPP plus CPP2
  near(r.ei, 1123.07);
  const q = takeHome(250000, "QC", tax);
  near(q.qpip, 442.9);
  near(q.ei, 895.7);
});

test("BC's low-income reduction and Ontario's tax reduction and health premium", () => {
  assert.equal(takeHome(22000, "BC", tax).provincial, 0);
  assert.equal(takeHome(18000, "ON", tax).provincial, 0);
  // $22,000 in Ontario: taxable 21,815; basic tax 381.36, reduction 600 − 381.36 = 218.64,
  // health premium 6% of the 1,815 over $20,000 = 108.90
  near(takeHome(22000, "ON", tax).provincial, 271.62);
});

test("no pay, no deductions", () => {
  for (const prov of Object.keys(tax.provinces)) {
    const r = takeHome(0, prov, tax);
    assert.equal(r.net, 0, prov);
    assert.equal(r.incomeTax, 0, prov);
  }
});

test("take-home always rises with pay and never passes it", () => {
  for (const prov of Object.keys(tax.provinces)) {
    let last = -1;
    for (let pay = 0; pay <= 400000; pay += 250) {
      const r = takeHome(pay, prov, tax);
      assert.ok(r.net > last || pay === 0, `${prov} at ${pay}: ${r.net} after ${last}`);
      assert.ok(r.net <= pay, `${prov} at ${pay}`);
      assert.ok(r.federal >= 0 && r.provincial >= 0, `${prov} at ${pay}`);
      last = r.net;
    }
  }
});

test("every province with a city has rules, and brackets climb", () => {
  for (const prov of new Set(cities.cities.map((c) => c.prov))) assert.ok(tax.provinces[prov], prov);
  for (const [prov, p] of Object.entries({ federal: tax.federal, ...tax.provinces })) {
    assert.equal(p.brackets[0][0], 0, prov);
    for (let i = 1; i < p.brackets.length; i++) {
      assert.ok(p.brackets[i][0] > p.brackets[i - 1][0], `${prov} thresholds`);
      assert.ok(p.brackets[i][1] > p.brackets[i - 1][1], `${prov} rates`);
    }
  }
});
