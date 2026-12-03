// Small helpers shared by the views and the charts.

const nf0 = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("en-CA", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const fmt = {
  money: (v) => (v == null ? "–" : (v < 0 ? "−$" : "$") + nf0.format(Math.abs(v))),
  cents: (v) => (v == null ? "–" : "$" + nf2.format(v)),
  num: (v) => (v == null ? "–" : nf0.format(v)),
  pct: (v, digits = 1) => (v == null ? "–" : (digits ? nf1.format(v) : nf0.format(v)) + "%"),
  signedPct: (v) => (v == null ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + nf1.format(Math.abs(v)) + "%"),
  people: (v) => {
    if (v == null) return "";
    if (v >= 1e6) return nf1.format(v / 1e6) + " million people";
    if (v >= 1e4) return nf0.format(Math.round(v / 1000)) + ",000 people";
    return nf0.format(v) + " people";
  },
  month: (p) => {
    const [y, m] = String(p).split("-").map(Number);
    return `${MONTHS[m - 1]} ${y}`;
  },
  monthLong: (p) => {
    const [y, m] = String(p).split("-").map(Number);
    return `${MONTHS_LONG[m - 1]} ${y}`;
  },
  /** "2026-Q2" -> "Apr–Jun 2026" */
  quarter: (p) => {
    const [y, q] = String(p).split("-Q").map(Number);
    return `${MONTHS[(q - 1) * 3]}–${MONTHS[(q - 1) * 3 + 2]} ${y}`;
  },
  /** "2026-Q2" -> "April to June 2026" */
  quarterLong: (p) => {
    const [y, q] = String(p).split("-Q").map(Number);
    return `${MONTHS_LONG[(q - 1) * 3]} to ${MONTHS_LONG[(q - 1) * 3 + 2]} ${y}`;
  },
  period: (p) => (typeof p === "number" ? String(p) : isQuarter(p) ? fmt.quarter(p) : fmt.month(p)),
  compactMoney: (v) => {
    if (v == null) return "–";
    const a = Math.abs(v);
    if (a >= 1e6) return "$" + nf1.format(v / 1e6) + "M";
    if (a >= 1e4) return "$" + nf0.format(v / 1e3) + "K";
    return "$" + nf0.format(v);
  },
};

// ---------------------------------------------------------------- periods
// A period is a year (2025), a month ("2025-10") or a quarter ("2025-Q4").

const isQuarter = (p) => typeof p === "string" && p.includes("-Q");

export function nextPeriod(p) {
  if (typeof p === "number") return p + 1;
  if (isQuarter(p)) return shiftPeriod(p, 1);
  let [y, m] = p.split("-").map(Number);
  if (m === 12) { y += 1; m = 1; } else m += 1;
  return `${y}-${String(m).padStart(2, "0")}`;
}

export function shiftPeriod(p, n) {
  if (typeof p === "number") return p + n;
  if (isQuarter(p)) {
    const [y, q] = p.split("-Q").map(Number);
    const idx = y * 4 + (q - 1) + n;
    return `${Math.floor(idx / 4)}-Q${(idx % 4) + 1}`;
  }
  let [y, m] = p.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

/** Numeric x for charts: 2023, 2023 + (month - 1) / 12 or 2023 + (quarter - 1) / 4,
 * so October and the October-to-December quarter line up. */
export function periodX(p) {
  if (typeof p === "number") return p;
  if (isQuarter(p)) {
    const [y, q] = p.split("-Q").map(Number);
    return y + (q - 1) / 4;
  }
  const [y, m] = p.split("-").map(Number);
  return y + (m - 1) / 12;
}

// ---------------------------------------------------------------- series
// A series is {start, values}: values[i] belongs to start + i periods.

export function points(series) {
  if (!series) return [];
  const out = [];
  let p = series.start;
  for (const v of series.values) {
    out.push({ p, x: periodX(p), y: v });
    p = nextPeriod(p);
  }
  return out;
}

export function lastPoint(series) {
  const pts = points(series);
  for (let i = pts.length - 1; i >= 0; i--) if (pts[i].y != null) return pts[i];
  return null;
}

export function valueAt(series, p) {
  if (!series) return null;
  let q = series.start;
  for (const v of series.values) {
    if (q === p) return v;
    q = nextPeriod(q);
  }
  return null;
}

export function since(series, firstPeriod) {
  return points(series).filter((pt) => periodX(pt.p) >= periodX(firstPeriod));
}

export function pctChange(from, to) {
  if (from == null || to == null || from === 0) return null;
  return ((to - from) / from) * 100;
}

// ---------------------------------------------------------------- DOM

/** h("div", {class: "x", onclick}, child, "text") – text goes in as text, never HTML. */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const SVG_NS = "http://www.w3.org/2000/svg";
export function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  for (const c of children.flat(Infinity)) {
    if (c == null) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const storage = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* private mode */ }
  },
};
