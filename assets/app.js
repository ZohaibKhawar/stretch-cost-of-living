// Stretch: how far a paycheque goes in Canadian cities.
// Static site; every number comes from data/*.json, which the weekly GitHub
// Action rebuilds from Statistics Canada (scripts/fetch_data.py).

import { fmt, h, points, lastPoint, valueAt, pctChange, shiftPeriod, storage } from "./util.js";
import { lineChart, barList, dotStrip, tableView } from "./charts.js";
import { takeHome } from "./tax.js";

const PROVINCE_NAMES = {
  NL: "Newfoundland and Labrador", PE: "Prince Edward Island", NS: "Nova Scotia", NB: "New Brunswick",
  QC: "Quebec", ON: "Ontario", MB: "Manitoba", SK: "Saskatchewan", AB: "Alberta", BC: "British Columbia",
  YT: "Yukon", NT: "Northwest Territories", NU: "Nunavut", CA: "Canada",
};
const UNITS = {
  bachelor: { label: "bachelor apartment", short: "Bachelor", article: "A bachelor apartment" },
  "1br": { label: "one-bedroom", short: "1 bedroom", article: "A one-bedroom" },
  "2br": { label: "two-bedroom", short: "2 bedrooms", article: "A two-bedroom" },
  "3br": { label: "three-bedroom", short: "3 bedrooms", article: "A three-bedroom" },
};
const CPI_LABELS = {
  all: "All items", food: "Food", groceries: "Groceries", restaurants: "Restaurants", shelter: "Shelter",
  rent: "Rent", utilities: "Water, fuel and electricity", household: "Household goods and services",
  clothing: "Clothing and footwear", transport: "Transportation", gasoline: "Gasoline", transit: "Public transit",
  health: "Health and personal care", recreation: "Recreation and education", alcohol: "Alcohol, tobacco and cannabis",
};
const SERIES = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)"];
const FEATURED = ["toronto-on", "montreal-qc", "vancouver-bc", "calgary-ab", "ottawa-gatineau-on", "edmonton-ab", "winnipeg-mb", "halifax-ns", "quebec-qc", "regina-sk"];

const app = document.getElementById("app");
const data = {};
const lazy = {};

function load(name) {
  if (!lazy[name]) {
    lazy[name] = fetch(`data/${name}.json`).then((r) => {
      if (!r.ok) throw new Error(`data/${name}.json: ${r.status}`);
      return r.json();
    });
  }
  return lazy[name];
}

// ---------------------------------------------------------------- state

const state = {
  pay: Number(storage.get("stretch.pay")) || null,
  per: storage.get("stretch.per") === "hour" ? "hour" : "year",
  hours: Number(storage.get("stretch.hours")) || 37.5,
  unit: UNITS[storage.get("stretch.unit")] ? storage.get("stretch.unit") : "1br",
  rentBasis: storage.get("stretch.rentBasis") === "asking" ? "asking" : "average",
  sort: { key: "share", dir: 1 },
  filter: "",
  compare: [],
};

function saveState() {
  storage.set("stretch.pay", state.pay ?? "");
  storage.set("stretch.per", state.per);
  storage.set("stretch.hours", state.hours);
  storage.set("stretch.unit", state.unit);
  storage.set("stretch.rentBasis", state.rentBasis);
}

function annualPay() {
  const pay = state.pay ?? defaultPay();
  return state.per === "hour" ? pay * state.hours * 52 : pay;
}

function payText(v = state.pay) {
  if (!v) return "";
  return state.per === "hour" ? v.toFixed(2) : fmt.num(v);
}

function defaultPay() {
  return lastPoint(data.cities.provinces.CA.wages.all).y;
}

// ---------------------------------------------------------------- city maths

const byId = (id) => data.cities.cities.find((c) => c.id === id);
const rentNow = (c, unit = state.unit) => lastPoint(c.rent[unit]);
const wageNow = (c, age = "all") => lastPoint(c.wages[age]);
const askingNow = (c, unit = state.unit) => lastPoint(c.asking?.[unit]);
const share = (monthlyRent, pay) => (monthlyRent == null || !pay ? null : ((monthlyRent * 12) / pay) * 100);
const needed = (monthlyRent) => (monthlyRent == null ? null : Math.round((monthlyRent * 12) / 0.3 / 10) * 10);
const placeName = (c) => `${c.name}, ${c.prov}`;
const netMonthly = (prov, pay = annualPay()) => takeHome(pay, prov, data.tax).net / 12;
const about10 = (v) => fmt.money(Math.round(v / 10) * 10);

/** Where a yearly pay sits among a city's workers, from the 25th, 50th and 75th percentiles. */
function payPosition(c, pay) {
  const p25 = lastPoint(c.wageP25)?.y, p50 = wageNow(c)?.y, p75 = lastPoint(c.wageP75)?.y;
  if (!p25 || !p50 || !p75) return null;
  if (pay < p25) return "That's in the bottom quarter of pay here";
  if (pay < p50) return "That's under the median here, but above the bottom quarter";
  if (pay < p75) return "That's above the median here, but below the top quarter";
  return "That's in the top quarter of pay here";
}

function medianShare(c, unit = state.unit) {
  const w = wageNow(c);
  if (!w) return null;
  return share(valueAt(c.rent[unit], w.p), w.y);
}

/** Asking rent in listings against the average rent from the same October's survey
 * (listings from October to December), for the newest year that has both. */
function askingGap(c, unit = state.unit) {
  const r = rentNow(c, unit);
  if (!r || !c.asking?.[unit]) return null;
  for (const year of [r.p, r.p - 1]) {
    const average = valueAt(c.rent[unit], year), asking = valueAt(c.asking[unit], `${year}-Q4`);
    if (average && asking) return { year, average, asking, pct: pctChange(average, asking) };
  }
  return null;
}

function latestAskingQuarter() {
  const ends = data.cities.cities.map((c) => askingNow(c, "1br")?.p).filter(Boolean).sort();
  return ends.length ? ends[ends.length - 1] : null;
}

function latestRentYear() {
  return Math.max(...data.cities.cities.map((c) => rentNow(c, "1br")?.p || 0));
}
function latestWageYear() {
  return lastPoint(data.cities.provinces.CA.wages.all).p;
}

// ---------------------------------------------------------------- router

const routes = [
  [/^#?\/?$/, viewHome],
  [/^#\/city\/([a-z0-9-]+)$/, viewCity],
  [/^#\/compare(?:\/([a-z0-9,-]*))?$/, viewCompare],
  [/^#\/groceries(?:\/([A-Z]{2}))?$/, viewGroceries],
  [/^#\/about$/, viewAbout],
];

async function route() {
  const hash = location.hash || "#/";
  for (const [re, view] of routes) {
    const m = hash.match(re);
    if (m) {
      document.querySelectorAll(".site-nav a").forEach((a) => {
        const target = a.getAttribute("href");
        const active = target === "#/" ? /^#?\/?$|^#\/city/.test(hash) : hash.startsWith(target);
        if (active) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
      });
      app.setAttribute("aria-busy", "true");
      try {
        await view(...m.slice(1));
      } catch (err) {
        console.error(err);
        app.replaceChildren(h("section", { class: "page" }, h("h1", {}, "This page didn't load"), h("p", {}, "The data files couldn't be read. Reload the page to try again."), h("p", { class: "muted" }, String(err.message || err))));
      }
      app.removeAttribute("aria-busy");
      return;
    }
  }
  location.hash = "#/";
}

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

function focusTop(titleText) {
  document.title = titleText ? `${titleText} | Stretch` : "Stretch: how far a paycheque goes in Canada";
  const h1 = app.querySelector("h1");
  if (h1 && document.activeElement !== document.body && !app.contains(document.activeElement)) {
    h1.setAttribute("tabindex", "-1");
    h1.focus({ preventScroll: true });
  }
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- home

function viewHome() {
  const rentYear = latestRentYear();
  const page = h("div", { class: "page home" });
  const payInput = h("input", {
    id: "pay", type: "text", inputmode: "decimal", autocomplete: "off",
    value: payText(), placeholder: state.per === "hour" ? (defaultPay() / (state.hours * 52)).toFixed(2) : fmt.num(defaultPay()),
    "aria-describedby": "pay-hint",
  });
  const perSelect = h("select", { id: "per", "aria-label": "Pay period" },
    h("option", { value: "year", selected: state.per === "year" }, "a year"),
    h("option", { value: "hour", selected: state.per === "hour" }, "an hour"));
  const hoursInput = h("input", { id: "hours", type: "number", min: "1", max: "80", step: "0.5", value: state.hours, "aria-label": "Hours a week" });
  const hoursField = h("span", { class: "hours", hidden: state.per !== "hour" }, "for ", hoursInput, " hours a week");
  const unitSelect = h("select", { id: "unit", "aria-label": "Apartment size" },
    Object.entries(UNITS).map(([k, u]) => h("option", { value: k, selected: state.unit === k }, u.label)));

  const verdict = h("p", { class: "verdict", "aria-live": "polite" });
  const strip = h("div", { class: "strip-holder" });
  const extremes = h("div", { class: "extremes" });
  const tableHolder = h("div", { class: "rank-holder" });

  page.append(
    h("section", { class: "hero" },
      h("h1", { class: "hero-title" }, "How far does a paycheque go in Canada?"),
      h("form", { class: "pay-form", onsubmit: (e) => e.preventDefault() },
        h("label", { for: "pay" }, "I earn"),
        h("span", { class: "money-input" }, h("span", { "aria-hidden": "true" }, "$"), payInput),
        perSelect, hoursField,
        h("label", { for: "unit" }, "and want a"), unitSelect),
      h("p", { id: "pay-hint", class: "hint" },
        `Pay before tax. Empty means Canada's median pay of ${fmt.money(defaultPay())} (${latestWageYear()}, tax data).`),
      verdict, strip,
      h("p", { class: "strip-note" },
        `Each dot is one of ${data.cities.cities.length} cities, placed by how much of your pay its average rent would take. Blue dots are at or under 30%, the share Canada's housing agency treats as affordable. Rents are from the October ${rentYear} survey. Pick a dot to open that city.`),
      extremes),
    h("section", { class: "rank" },
      h("div", { class: "rank-head" },
        h("h2", {}, "Every city, ranked"),
        h("label", { class: "find" }, h("span", { class: "visually-hidden" }, "Find a city"),
          h("input", { type: "search", placeholder: "Find a city", value: state.filter, oninput: (e) => { state.filter = e.target.value; drawTable(); } }))),
      tableHolder),
  );
  app.replaceChildren(page);

  const read = () => {
    const raw = payInput.value.replace(/[^0-9.]/g, "");
    state.pay = raw ? Number(raw) : null;
    state.per = perSelect.value;
    state.hours = Math.min(80, Math.max(1, Number(hoursInput.value) || 37.5));
    state.unit = unitSelect.value;
    hoursField.hidden = state.per !== "hour";
    saveState();
    draw();
  };
  payInput.addEventListener("input", read);
  payInput.addEventListener("blur", () => { if (state.pay) payInput.value = payText(); });
  perSelect.addEventListener("change", () => {
    // switching period: convert the number so the meaning stays the same
    if (state.pay) {
      const annual = annualPay();
      const next = perSelect.value === "hour" ? annual / (state.hours * 52) : annual;
      state.pay = perSelect.value === "hour" ? Math.round(next * 100) / 100 : Math.round(next);
      payInput.value = perSelect.value === "hour" ? state.pay.toFixed(2) : fmt.num(state.pay);
    }
    payInput.placeholder = perSelect.value === "hour" ? (defaultPay() / (state.hours * 52)).toFixed(2) : fmt.num(defaultPay());
    read();
  });
  hoursInput.addEventListener("input", read);
  unitSelect.addEventListener("change", read);

  function rows() {
    const pay = annualPay();
    return data.cities.cities
      .map((c) => {
        const r = rentNow(c);
        if (!r) return null;
        return { c, rent: r.y, rentYear: r.p, share: share(r.y, pay), left: netMonthly(c.prov, pay) - r.y, wage: wageNow(c)?.y, median: medianShare(c), vacancy: lastPoint(c.vacancy)?.y };
      })
      .filter(Boolean);
  }

  function draw() {
    const list = rows();
    const pay = annualPay();
    const fits = list.filter((r) => r.share <= 30);
    const u = UNITS[state.unit];
    const nets = [...new Set(list.map((r) => r.c.prov))].map((p) => netMonthly(p, pay));
    const netLo = Math.min(...nets), netHi = Math.max(...nets);
    verdict.replaceChildren(
      h("strong", {}, fits.length === 0 ? `${u.article} doesn't fit under 30% of your pay in any of the ${list.length} cities.` : fits.length === list.length ? `${u.article} fits under 30% of your pay in all ${list.length} cities.` : `${u.article} fits under 30% of your pay in ${fits.length} of ${list.length} cities.`),
      " ",
      h("span", {}, `That's rent of ${fmt.money(pay * 0.3 / 12)} a month or less on ${fmt.money(pay)} a year. After tax you'd take home about ${about10(netLo) === about10(netHi) ? about10(netLo) : `${about10(netLo)} to ${about10(netHi)}`} a month, depending on the province.`),
    );
    const sorted = [...list].sort((a, b) => a.share - b.share);
    const maxShare = sorted[sorted.length - 1].share;
    const max = Math.min(100, Math.max(50, Math.ceil(maxShare / 10) * 10));
    dotStrip(strip, list.map((r) => ({ id: r.c.id, name: r.c.name, value: r.share, fits: r.share <= 30 })), {
      max, overflow: maxShare > max, ref: 30, labelIds: FEATURED,
      label: `${fits.length} of ${list.length} cities have average ${u.label} rent at or under 30% of ${fmt.money(pay)}. The full list is in the table below.`,
      tip: (it) => {
        const r = list.find((x) => x.c.id === it.id);
        return [h("div", { class: "tip-period" }, placeName(r.c)), h("div", { class: "tip-row" }, h("strong", {}, fmt.pct(r.share, 0)), h("span", { class: "tip-name" }, "of your pay")), h("div", { class: "tip-row" }, h("strong", {}, fmt.money(r.rent)), h("span", { class: "tip-name" }, `a month, ${r.rentYear}`))];
      },
      onPick: (id) => go(`#/city/${id}`),
    });
    const lo = sorted.slice(0, 3), hi = sorted.slice(-3).reverse();
    const cityList = (title, items) => h("div", {}, h("h2", { class: "small-head" }, title),
      h("ol", { class: "mini-list" }, items.map((r) => h("li", {}, h("a", { href: `#/city/${r.c.id}` }, placeName(r.c)), h("span", { class: "mini-num" }, `${fmt.money(r.rent)}, ${fmt.pct(r.share, 0)} of pay`)))));
    extremes.replaceChildren(cityList("Goes furthest", lo), cityList("Goes least far", hi));
    drawTable();
  }

  function drawTable() {
    const list = rows();
    const q = state.filter.trim().toLowerCase();
    const shown = list.filter((r) => !q || placeName(r.c).toLowerCase().includes(q) || (PROVINCE_NAMES[r.c.prov] || "").toLowerCase().includes(q));
    const { key, dir } = state.sort;
    const val = (r) => (key === "name" ? r.c.name : r[key]);
    shown.sort((a, b) => {
      const va = val(a), vb = val(b);
      if (va == null) return 1;
      if (vb == null) return -1;
      return (typeof va === "string" ? va.localeCompare(vb) : va - vb) * dir;
    });
    const u = UNITS[state.unit];
    const wy = latestWageYear();
    const cols = [
      ["name", "City"],
      ["rent", `${u.short} rent, ${latestRentYear()}`],
      ["share", "Share of your pay"],
      ["left", "Left a month after tax and rent", "wide"],
      ["wage", `Median pay, ${wy}`, "wide"],
      ["median", `Median worker's share, ${wy}`, "wide"],
      ["vacancy", "Vacancy rate", "wide"],
    ];
    const th = ([k, label, extra]) => {
      const active = key === k;
      return h("th", { scope: "col", class: `${k === "name" ? "" : "num"} ${extra || ""}`, "aria-sort": active ? (dir > 0 ? "ascending" : "descending") : "none" },
        h("button", { type: "button", class: "sort", onclick: () => { state.sort = { key: k, dir: active ? -dir : k === "name" ? 1 : k === "share" || k === "rent" || k === "median" ? 1 : -1 }; drawTable(); } },
          label, h("span", { class: "sort-mark", "aria-hidden": "true" }, active ? (dir > 0 ? "▲" : "▼") : "")));
    };
    const table = h("table", { class: "rank-table" },
      h("caption", { class: "visually-hidden" }, `Cities ranked by ${u.label} rent as a share of ${fmt.money(annualPay())} a year`),
      h("thead", {}, h("tr", {}, cols.map(th))),
      h("tbody", {}, shown.map((r) => h("tr", { class: r.share <= 30 ? "fits" : "" },
        h("th", { scope: "row" }, h("a", { href: `#/city/${r.c.id}` }, r.c.name), h("span", { class: "prov" }, r.c.prov)),
        h("td", { class: "num" }, fmt.money(r.rent), r.rentYear < latestRentYear() ? h("span", { class: "flag", title: `Latest survey for this city is ${r.rentYear}` }, ` (${r.rentYear})`) : null),
        h("td", { class: "num" }, h("span", { class: "share-cell" }, h("span", { class: "share-bar", style: `--w:${Math.min(100, r.share)}%`, "aria-hidden": "true" }), fmt.pct(r.share, 0))),
        h("td", { class: `num wide${r.left < 0 ? " short" : ""}` }, fmt.money(r.left)),
        h("td", { class: "num wide" }, fmt.money(r.wage)),
        h("td", { class: "num wide" }, fmt.pct(r.median, 0)),
        h("td", { class: "num wide" }, r.vacancy == null ? "–" : fmt.pct(r.vacancy))))));
    tableHolder.replaceChildren(
      shown.length ? h("div", { class: "table-scroll" }, table) : h("p", { class: "empty" }, `No city matches "${state.filter}". Try a province name, like Ontario.`),
      h("p", { class: "table-note" }, h("span", { class: "narrow-only" }, "Open a city for what's left after tax, its pay, vacancy and prices. "), h("span", { class: "wide-only" }, `Left a month is your pay after income tax and ${data.tax.year} payroll deductions in the city's province, minus the average rent. `), `Median pay is what the middle tax filer with a job earned in ${wy}, part-time and part-year work included. The median worker's share uses ${wy} rents so both numbers are from the same year. Vacancy rates are only published for the larger metro areas.`),
    );
  }

  draw();
  focusTop(null);
}

// ---------------------------------------------------------------- city

async function viewCity(id) {
  const c = byId(id);
  if (!c) {
    app.replaceChildren(h("section", { class: "page" }, h("h1", {}, "We don't have that city"), h("p", {}, "It may not have both rent and wage data. ", h("a", { href: "#/" }, "See every city we cover."))));
    return focusTop("City not found");
  }
  const [cpi, gas, groceries] = await Promise.all([load("cpi"), load("gas"), load("groceries")]);
  const u = UNITS[state.unit];
  const r = rentNow(c), rPrev = r ? valueAt(c.rent[state.unit], r.p - 1) : null;
  const w = wageNow(c), wYoung = wageNow(c, "25-34");
  const pay = annualPay();
  const vac = lastPoint(c.vacancy), jobs = lastPoint(c.unemployment);
  const prov = PROVINCE_NAMES[c.prov];
  const p25 = lastPoint(c.wageP25), p75 = lastPoint(c.wageP75);
  const gp = groceries.places[c.groceries] || groceries.places.CA;
  const basketNow = basketCost(groceries, gp);

  const page = h("article", { class: "page city" });
  page.append(
    h("p", { class: "crumbs" }, h("a", { href: "#/" }, "All cities")),
    h("h1", {}, c.name),
    h("p", { class: "lede" }, `${c.kind === "metro" ? "Metro area" : "Smaller city"} in ${prov}${c.population ? `, home to about ${fmt.people(c.population)} (${c.populationYear})` : ""}.`),
  );

  if (!r) {
    page.append(h("p", {}, `There's no ${u.label} rent for ${c.name} in the latest survey. Try another size on the front page.`));
  } else {
    const s0 = share(r.y, pay);
    const ms = medianShare(c);
    const a = askingNow(c), gap = askingGap(c);
    page.append(
      h("section", { class: "figures" },
        h("div", { class: "hero-figure" },
          h("p", { class: "fig-label" }, `Average ${u.label} rent, October ${r.p}`),
          h("p", { class: "fig-value" }, fmt.money(r.y), h("span", { class: "fig-unit" }, " a month")),
          rPrev ? h("p", { class: "fig-delta" }, `${fmt.signedPct(pctChange(rPrev, r.y))} from ${r.p - 1}`) : null),
        h("dl", { class: "stat-list" },
          stat("Pay needed to keep rent at 30%", `${fmt.money(needed(r.y))} a year`),
          a ? stat(`Asking rent in listings, ${fmt.quarter(a.p)}`, `${fmt.money(a.y)} a month`, [
            gap ? `In ${fmt.quarter(`${gap.year}-Q4`)}, ${fmt.pct(Math.abs(gap.pct), 0)} ${gap.pct >= 0 ? "more" : "less"} than the average tenant paid` : null,
            `Pay needed at 30%: ${fmt.money(needed(a.y))} a year`,
            c.askingPart ? `Listings on the ${PROVINCE_NAMES[c.askingPart]} side` : null,
          ]) : null,
          stat(`Rent on your ${fmt.money(pay)} a year`, `${fmt.pct(s0, 0)} of pay`),
          w ? stat(`Median pay, ${w.p}`, fmt.money(w.y), [
            wYoung ? `${fmt.money(wYoung.y)} for ages 25 to 34` : null,
            p25 && p75 && p25.p === w.p && p75.p === w.p ? `Middle half earn ${fmt.money(p25.y)} to ${fmt.money(p75.y)}` : null,
          ]) : null,
          ms != null ? stat(`Median worker's rent share, ${w.p}`, fmt.pct(ms, 0)) : null,
          vac ? stat(`Vacancy rate, ${vac.p}`, fmt.pct(vac.y), vac.y < 3 ? "Below 3% is a tight market" : null) : null,
          jobs ? stat(`Unemployment, ${fmt.month(jobs.p)}`, fmt.pct(jobs.y), "3-month average") : null)),
      budgetSection(c, basketNow.latest?.y ?? null, gp),
    );
  }

  // rent vs pay, indexed
  const base = c.wages.all.start;
  const rentIdx = indexed(c.rent[state.unit], base);
  const payIdx = indexed(c.wages.all, base);
  if (rentIdx.length && payIdx.length) {
    const wEnd = payIdx[payIdx.length - 1];
    const rentAtWEnd = rentIdx.find((p) => p.p === wEnd.p);
    const rentUp = rentAtWEnd ? rentAtWEnd.y - 100 : null;
    const payUp = wEnd.y - 100;
    const title = rentUp == null ? "Rent and pay"
      : Math.abs(rentUp - payUp) < 1.5 ? `Rent and pay rose about the same from ${base} to ${wEnd.p}: ${fmt.pct(rentUp, 0)} and ${fmt.pct(payUp, 0)}`
      : rentUp > payUp ? `Rent rose faster than pay: ${fmt.pct(rentUp, 0)} against ${fmt.pct(payUp, 0)} from ${base} to ${wEnd.p}`
      : `Pay rose faster than rent: ${fmt.pct(payUp, 0)} against ${fmt.pct(rentUp, 0)} from ${base} to ${wEnd.p}`;
    page.append(chartSection(title,
      `Both start at 100 in ${base}. A line at 120 means 20% higher than in ${base}. Pay data ends in ${wEnd.p}, rent in ${rentIdx[rentIdx.length - 1].p}.`,
      (el) => lineChart(el, [
        { name: `${UNITS[state.unit].short} rent`, color: SERIES[0], points: rentIdx },
        { name: "Median pay", color: SERIES[1], points: payIdx },
      ], { yFormat: (v) => v.toFixed(1), tickFormat: (v) => String(Math.round(v)), baseline: 100, label: `${c.name}: rent and median pay, indexed to ${base} = 100` })));
  }

  // a new lease against the average tenant
  const askSeries = c.asking?.[state.unit];
  if (askSeries && c.rent[state.unit]) {
    const gap = askingGap(c);
    const first = Number(askSeries.start.slice(0, 4));
    // October's survey sits at the same x as the October-to-December quarter
    const avgPts = points(c.rent[state.unit]).filter((p) => p.p >= first).map((p) => ({ p: `${p.p}-10`, x: p.p + 0.75, y: p.y }));
    const title = !gap ? `${UNITS[state.unit].article} on a new lease`
      : Math.abs(gap.pct) < 1 ? "A new lease costs about what the average tenant pays"
      : `A new lease costs ${fmt.pct(Math.abs(gap.pct), 0)} ${gap.pct > 0 ? "more" : "less"} than the average tenant pays`;
    const where = c.askingPart ? ` on the ${PROVINCE_NAMES[c.askingPart]} side of ${c.name}` : "";
    page.append(chartSection(title,
      `Asking rent is the average rent in apartment listings${where} each quarter, from Statistics Canada's experimental estimates. ` +
      `The average is what all tenants pay, from each October's survey, including people who moved in years ago.` +
      (gap ? ` From October to December ${gap.year}, listings asked ${fmt.money(gap.asking)} a month against an average of ${fmt.money(gap.average)}.` : ""),
      (el) => lineChart(el, [
        { name: "Asking rent", color: SERIES[1], points: points(askSeries) },
        { name: "Average rent", color: SERIES[0], points: avgPts },
      ], { yFormat: fmt.money, tickFormat: fmt.compactMoney, label: `${c.name}: ${UNITS[state.unit].short.toLowerCase()} asking rent in listings and average rent` })));
  }

  // rent by size
  const sizes = Object.keys(UNITS).filter((k) => c.rent[k]);
  const firstYear = Math.min(...sizes.map((k) => c.rent[k].start));
  page.append(chartSection(`Rent by size since ${firstYear}`,
    "Average rent paid by tenants in buildings with three or more units, surveyed each October. Tenants who signed a lease long ago pay less than someone moving in today.",
    (el) => lineChart(el, sizes.map((k, i) => ({ name: UNITS[k].short, color: SERIES[i], points: points(c.rent[k]) })),
      { yFormat: fmt.money, tickFormat: fmt.compactMoney, zero: true, label: `${c.name}: average monthly rent by apartment size` })));

  // prices since 2019
  const provCpi = cpi.places[c.prov] || cpi.places.CA;
  const localCpi = c.cpiIsLocal ? cpi.places[c.cpi] : null;
  const latest = lastPoint(provCpi.series.all);
  const basePeriod = `2019-${latest.p.slice(5)}`;
  const change = (series) => pctChange(valueAt(series, basePeriod), valueAt(series, latest.p));
  const groupRows = Object.keys(CPI_LABELS)
    .filter((k) => provCpi.series[k])
    .map((k) => ({ label: CPI_LABELS[k], value: change(provCpi.series[k]), emph: k === "all" }))
    .filter((row) => row.value != null)
    .sort((a, b) => b.value - a.value);
  const placeLabel = cpi.places[c.prov] ? prov : "Canada";
  const localNote = localCpi && localCpi.series.all
    ? `In ${c.name} itself, all prices are up ${fmt.pct(change(localCpi.series.all), 0)}${localCpi.series.shelter ? ` and shelter ${fmt.pct(change(localCpi.series.shelter), 0)}` : ""}. Statistics Canada publishes the full breakdown by province, not by city.`
    : `Statistics Canada doesn't publish a price index for ${c.name}, so these are ${placeLabel}'s.`;
  page.append(chartSection(`What costs more than before the pandemic`,
    `Change in prices in ${placeLabel}, ${fmt.monthLong(basePeriod)} to ${fmt.monthLong(latest.p)}. ${localNote}`,
    (el) => barList(el, groupRows, { format: fmt.signedPct, label: `Price change by category in ${placeLabel}` }),
    tableView(`Price change in ${placeLabel}, ${fmt.month(basePeriod)} to ${fmt.month(latest.p)}`, ["Category", "Change"], groupRows.map((row) => [row.label, fmt.signedPct(row.value)]))));

  // gas, jobs, vacancy: small multiples
  const smalls = h("div", { class: "smalls" });
  const gasPlace = c.gas ? gas.places[c.gas] : null;
  if (gasPlace) {
    const g = lastPoint(gasPlace.series);
    smalls.append(chartSection(`Gas: ${fmt.num(g.y)}¢ a litre`, `Regular at self-serve pumps in ${gasPlace.label}, ${fmt.month(g.p)}.`,
      (el) => lineChart(el, [{ name: "Regular gas", color: SERIES[0], points: points(gasPlace.series) }], { yFormat: (v) => `${v.toFixed(1)}¢`, tickFormat: (v) => `${v}¢`, height: 200, area: true, label: `Gas price in ${gasPlace.label}, cents per litre` }), null, "h3"));
  }
  if (c.unemployment) {
    smalls.append(chartSection(`Unemployment: ${fmt.pct(jobs.y)}`, `Share of people looking for work, 3-month average, seasonally adjusted, to ${fmt.month(jobs.p)}.`,
      (el) => lineChart(el, [{ name: "Unemployment rate", color: SERIES[0], points: points(c.unemployment) }], { yFormat: (v) => fmt.pct(v), tickFormat: (v) => `${v}%`, height: 200, zero: true, area: true, label: `Unemployment rate in ${c.name}` }), null, "h3"));
  }
  if (c.vacancy) {
    smalls.append(chartSection(`Vacant apartments: ${fmt.pct(vac.y)}`, `Share of rental apartments sitting empty each October.`,
      (el) => lineChart(el, [{ name: "Vacancy rate", color: SERIES[0], points: points(c.vacancy) }], { yFormat: (v) => fmt.pct(v), tickFormat: (v) => `${v}%`, height: 200, zero: true, area: true, label: `Apartment vacancy rate in ${c.name}` }), null, "h3"));
  }
  if (smalls.childElementCount) page.append(smalls);

  // groceries teaser
  if (basketNow.latest) {
    const yearAgo = basketNow.series.find((p) => p.p === shiftPeriod(basketNow.latest.p, -12));
    page.append(h("section", { class: "teaser" },
      h("h2", {}, `Groceries for one: ${fmt.money(basketNow.latest.y)} a month`),
      h("p", {}, `Our sample basket of ${basketNow.items} staples at ${gp.label === "Canada" ? "Canadian" : gp.label} average prices in ${fmt.monthLong(basketNow.latest.p)}${yearAgo ? `, ${fmt.signedPct(pctChange(yearAgo.y, basketNow.latest.y))} from a year earlier` : ""}. `,
        h("a", { href: `#/groceries/${groceries.places[c.groceries] ? c.groceries : "CA"}` }, "Change the basket"))));
  }

  page.append(h("p", { class: "next" }, h("a", { href: `#/compare/${c.id}`, class: "button" }, `Compare ${c.name} with another city`)));
  app.replaceChildren(page);
  focusTop(c.name);
}

function stat(label, value, notes) {
  const list = [notes].flat().filter(Boolean);
  return h("div", { class: "stat" }, h("dt", {}, label), h("dd", {}, h("span", { class: "stat-value" }, value), list.map((n) => h("span", { class: "stat-note" }, n))));
}

/** A month on your pay in this city: tax and deductions, rent, groceries, what's left.
 * Where listings exist, a switch counts rent as the average tenant's or a new lease's. */
function budgetSection(c, food, gp) {
  const pay = annualPay();
  const avg = rentNow(c), ask = askingNow(c);
  const basis = state.rentBasis === "asking" && ask ? "asking" : "average";
  const rent = basis === "asking" ? ask.y : avg.y;
  const t = takeHome(pay, c.prov, data.tax);
  const mo = (v) => v / 12;
  const quebec = c.prov === "QC";
  const parts = [
    { cls: "seg-tax", label: "Income tax", value: mo(t.incomeTax), sub: `${fmt.money(mo(t.federal))} federal, ${fmt.money(mo(t.provincial))} ${quebec ? "Quebec" : "provincial"}` },
    { cls: "seg-contrib", label: quebec ? "QPP, EI and parental insurance" : "CPP and EI", value: mo(t.contributions) },
    basis === "asking"
      ? { cls: "seg-rent", label: `Rent, new ${UNITS[state.unit].label} lease`, value: rent, sub: `Asking rent in listings, ${fmt.quarter(ask.p)}` }
      : { cls: "seg-rent", label: `Rent, average ${UNITS[state.unit].label}`, value: rent, sub: ask ? `What tenants pay on average, October ${avg.p}` : null },
    food != null ? { cls: "seg-food", label: "Groceries for one", value: food, sub: `Our basket, ${gp.label === "Canada" ? "Canadian" : gp.label} prices` } : null,
  ].filter(Boolean);
  const spent = parts.reduce((sum, p) => sum + p.value, 0);
  const gross = mo(pay);
  const left = gross - spent;
  if (left > 0) parts.push({ cls: "seg-left", label: "Left for everything else", value: left });
  const total = Math.max(gross, spent);
  const what = food != null ? "tax, rent and groceries" : "tax and rent";
  const title = left >= 0
    ? `About ${about10(left)} a month is left after ${what}`
    : `${food != null ? "Rent and groceries" : "Rent"} would cost ${about10(-left)} a month more than you take home`;
  const position = payPosition(c, pay);

  const bar = h("div", { class: `budget-bar${left < 0 ? " over" : ""}`, role: "img", "aria-label": `${parts.map((p) => `${p.label} ${fmt.money(p.value)}`).join(", ")}, out of ${fmt.money(gross)} pay before tax a month.` },
    parts.map((p) => h("span", { class: `seg ${p.cls}`, style: `flex:${p.value / total} 1 0` })),
    left < 0 ? h("span", { class: "budget-pay", style: `left:${(gross / total) * 100}%` }, h("span", {}, "Your pay")) : null);

  const pick = (key) => {
    if (state.rentBasis === key) return;
    state.rentBasis = key;
    saveState();
    const fresh = budgetSection(c, food, gp);
    section.replaceWith(fresh);
    fresh.querySelector(`.switch button[data-basis="${key}"]`)?.focus();
  };
  const rentSwitch = ask
    ? h("div", { class: "rent-switch" },
      h("span", { id: "rent-basis-label" }, "Count rent as"),
      h("div", { class: "switch", role: "group", "aria-labelledby": "rent-basis-label" },
        [["average", "The average tenant's"], ["asking", "A new lease"]].map(([key, text]) =>
          h("button", { type: "button", dataset: { basis: key }, "aria-pressed": String(basis === key), onclick: () => pick(key) }, text))))
    : null;

  const section = h("section", { class: "chart-section budget" },
    h("h2", {}, title),
    rentSwitch,
    h("p", { class: "chart-note" },
      `On ${fmt.money(pay)} a year you'd take home about ${fmt.money(mo(t.net))} a month in ${PROVINCE_NAMES[c.prov]}. `,
      position ? `${position}. ` : "",
      left >= 0 ? "What's left pays for everything else: utilities if they aren't in the rent, phone, getting around, savings." : ""),
    bar,
    h("ul", { class: "budget-key" },
      parts.map((p) => h("li", {}, h("span", { class: `sw ${p.cls}`, "aria-hidden": "true" }), h("span", { class: "k-label" }, p.label), h("span", { class: "k-value" }, fmt.money(p.value)), p.sub ? h("span", { class: "k-sub" }, p.sub) : null))),
    tableView(`A month on ${fmt.money(pay)} a year in ${c.name}`, ["", "A month"], [
      ["Pay before tax", fmt.money(gross)],
      ["Federal income tax", `−${fmt.money(mo(t.federal))}`],
      [`${quebec ? "Quebec" : "Provincial"} income tax`, `−${fmt.money(mo(t.provincial))}`],
      [quebec ? "QPP" : "CPP", `−${fmt.money(mo(t.pension))}`],
      ["Employment Insurance", `−${fmt.money(mo(t.ei))}`],
      quebec ? ["Quebec Parental Insurance Plan", `−${fmt.money(mo(t.qpip))}`] : null,
      ["Take-home pay", fmt.money(mo(t.net))],
      [basis === "asking" ? "Rent, new lease" : "Rent", `−${fmt.money(rent)}`],
      food != null ? ["Groceries", `−${fmt.money(food)}`] : null,
      ["Left", fmt.money(left)],
    ].filter(Boolean)),
    h("p", { class: "budget-fine" },
      `Estimated with ${data.tax.year} tax rules for one person whose only income is this job and who claims the basic personal amount. Refunds, benefits like the GST/HST credit and other credits aren't counted. `,
      h("a", { href: "#/about" }, "How it's worked out")));
  return section;
}

function chartSection(title, note, draw, extra, tag = "h2") {
  const holder = h("div");
  const sec = h("section", { class: "chart-section" }, h(tag, {}, title), note ? h("p", { class: "chart-note" }, note) : null, holder, extra || null);
  // draw once the view is in the page (same task), so the chart knows its width
  queueMicrotask(() => draw(holder));
  return sec;
}

function indexed(series, base) {
  const pts = points(series);
  const b = pts.find((p) => p.p === base)?.y;
  if (!b) return [];
  return pts.filter((p) => p.p >= base).map((p) => ({ ...p, y: p.y == null ? null : (p.y / b) * 100 }));
}

// ---------------------------------------------------------------- compare

async function viewCompare(list) {
  const ids = (list || "").split(",").filter((id) => byId(id)).slice(0, 3);
  state.compare = ids;
  const cities = ids.map(byId);
  const page = h("div", { class: "page compare" });
  const others = data.cities.cities.filter((c) => !ids.includes(c.id)).sort((a, b) => a.name.localeCompare(b.name));
  const addSelect = h("select", { id: "add-city", disabled: ids.length >= 3 },
    h("option", { value: "" }, ids.length >= 3 ? "Three cities at most" : "Add a city"),
    others.map((c) => h("option", { value: c.id }, placeName(c))));
  addSelect.addEventListener("change", () => { if (addSelect.value) go(`#/compare/${[...ids, addSelect.value].join(",")}`); });

  page.append(
    h("h1", {}, cities.length ? cities.map((c) => c.name).join(" vs ") : "Compare cities"),
    h("p", { class: "lede" }, "Pick up to three cities to see rent, pay and prices side by side."),
    h("div", { class: "chips" },
      cities.map((c, i) => h("span", { class: "chip" }, h("span", { class: "key-line", style: `background:${SERIES[i]}` }), placeName(c),
        h("button", { type: "button", class: "chip-x", "aria-label": `Remove ${c.name}`, onclick: () => go(`#/compare/${ids.filter((x) => x !== c.id).join(",")}`) }, "×"))),
      h("label", { class: "visually-hidden", for: "add-city" }, "Add a city"), addSelect),
  );

  if (cities.length >= 2) {
    const [a, b] = cities;
    const ra = rentNow(a), rb = rentNow(b);
    const wa = wageNow(a), wb = wageNow(b);
    if (ra && rb && wa && wb) {
      const diff = rb.y - ra.y;
      const aa = askingNow(a), ab = askingNow(b);
      page.append(h("p", { class: "moving" },
        `Moving from ${a.name} to ${b.name}, an average ${UNITS[state.unit].label} costs ${fmt.money(Math.abs(diff))} a month ${diff > 0 ? "more" : "less"} (${fmt.money(Math.abs(diff) * 12)} a year). ` +
        (aa && ab ? `On a new lease, listings ask ${fmt.money(Math.abs(ab.y - aa.y))} a month ${ab.y > aa.y ? "more" : "less"} in ${b.name}. ` : "") +
        `Median pay is ${fmt.money(Math.abs(wb.y - wa.y))} ${wb.y > wa.y ? "higher" : "lower"} in ${b.name} (${wb.p}).`));
    }
  }

  if (cities.length) {
    const cpi = await load("cpi");
    const rowsSpec = [
      [`${UNITS[state.unit].short} rent, ${latestRentYear()}`, (c) => fmt.money(rentNow(c)?.y)],
      latestAskingQuarter() ? [`Asking rent in listings, ${fmt.quarter(latestAskingQuarter())}`, (c) => {
        const a = askingNow(c);
        if (!a) return "–";
        return a.p === latestAskingQuarter() ? fmt.money(a.y) : `${fmt.money(a.y)} (${fmt.quarter(a.p)})`;
      }] : null,
      ["Pay needed to keep rent at 30%", (c) => fmt.money(needed(rentNow(c)?.y))],
      [`Share of your ${fmt.money(annualPay())}`, (c) => fmt.pct(share(rentNow(c)?.y, annualPay()), 0)],
      [`Take-home pay a month, ${data.tax.year} tax rules`, (c) => fmt.money(netMonthly(c.prov))],
      ["Left a month after tax and rent", (c) => (rentNow(c) ? fmt.money(netMonthly(c.prov) - rentNow(c).y) : "–")],
      [`Median pay, ${latestWageYear()}`, (c) => fmt.money(wageNow(c)?.y)],
      ["Median pay, ages 25 to 34", (c) => fmt.money(wageNow(c, "25-34")?.y)],
      [`Median worker's rent share, ${latestWageYear()}`, (c) => fmt.pct(medianShare(c), 0)],
      ["Vacancy rate", (c) => (lastPoint(c.vacancy) ? fmt.pct(lastPoint(c.vacancy).y) : "–")],
      ["Unemployment", (c) => (lastPoint(c.unemployment) ? fmt.pct(lastPoint(c.unemployment).y) : "–")],
      ["Prices since 2019 (all items)", (c) => {
        const place = (c.cpiIsLocal && cpi.places[c.cpi]) || cpi.places[c.prov] || cpi.places.CA;
        const last = lastPoint(place.series.all);
        return `${fmt.signedPct(pctChange(valueAt(place.series.all, `2019-${last.p.slice(5)}`), last.y))}${c.cpiIsLocal ? "" : ` (${c.prov})`}`;
      }],
      ["Population", (c) => (c.population ? fmt.num(c.population) : "–")],
    ];
    page.append(h("div", { class: "table-scroll" }, h("table", { class: "compare-table" },
      h("thead", {}, h("tr", {}, h("td", {}), cities.map((c) => h("th", { scope: "col", class: "num" }, h("a", { href: `#/city/${c.id}` }, c.name))))),
      h("tbody", {}, rowsSpec.filter(Boolean).map(([label, fn]) => h("tr", {}, h("th", { scope: "row" }, label), cities.map((c) => h("td", { class: "num" }, fn(c)))))))));

    page.append(chartSection(`${UNITS[state.unit].short} rent over time`, "Average monthly rent each October.",
      (el) => lineChart(el, cities.map((c, i) => ({ name: c.name, color: SERIES[i], points: points(c.rent[state.unit]).filter((p) => p.p >= 2005) })), { yFormat: fmt.money, tickFormat: fmt.compactMoney, label: "Rent over time" })));
    page.append(chartSection("Median pay over time", "What the middle tax filer with a job earned each year.",
      (el) => lineChart(el, cities.map((c, i) => ({ name: c.name, color: SERIES[i], points: points(c.wages.all) })), { yFormat: fmt.money, tickFormat: fmt.compactMoney, label: "Median pay over time" })));
  } else {
    page.append(h("p", { class: "empty" }, "Start by adding a city above, or open one from ", h("a", { href: "#/" }, "the ranking"), "."));
  }
  app.replaceChildren(page);
  focusTop(cities.length ? `Compare ${cities.map((c) => c.name).join(", ")}` : "Compare cities");
}

// ---------------------------------------------------------------- groceries

function basketCost(groceries, place, qty = null, onlyItems = null) {
  const items = groceries.basket.filter((it) => place.series[it.id] && (!onlyItems || onlyItems.includes(it.id)));
  const q = (it) => (qty ? qty[it.id] ?? it.qty : it.qty);
  const months = new Map();
  for (const it of items) {
    for (const pt of points(place.series[it.id])) {
      if (!months.has(pt.p)) months.set(pt.p, { p: pt.p, x: pt.x, sum: 0, n: 0 });
      const mo = months.get(pt.p);
      if (pt.y != null) { mo.sum += pt.y * q(it); mo.n += 1; }
    }
  }
  const series = [...months.values()].sort((a, b) => a.x - b.x).map((mo) => ({ p: mo.p, x: mo.x, y: mo.n === items.length ? mo.sum : null }));
  const latest = [...series].reverse().find((p) => p.y != null) || null;
  return { series, latest, items: items.length, ids: items.map((it) => it.id) };
}

async function viewGroceries(provArg) {
  const groceries = await load("groceries");
  const prov = groceries.places[provArg] ? provArg : "CA";
  const place = groceries.places[prov];
  const qty = JSON.parse(storage.get("stretch.basket") || "{}");
  const page = h("div", { class: "page groceries" });
  const provSelect = h("select", { id: "prov" }, Object.entries(groceries.places).map(([k, v]) => h("option", { value: k, selected: k === prov }, v.label)));
  provSelect.addEventListener("change", () => go(`#/groceries/${provSelect.value}`));
  const total = h("p", { class: "basket-total", "aria-live": "polite" });
  const chartHolder = h("div");
  const tbody = h("tbody");

  page.append(
    h("h1", {}, "What a month of groceries costs"),
    h("p", { class: "lede" }, "Average shelf prices Statistics Canada collects every month, for a basket of staples you can change."),
    h("p", { class: "field" }, h("label", { for: "prov" }, "Prices in "), provSelect),
    total,
    h("section", { class: "chart-section" }, h("h2", {}, "Basket cost over time"), h("p", { class: "chart-note" }, "Months where an item had no price are left out."), chartHolder),
    h("section", { class: "chart-section" }, h("h2", {}, "The basket"),
      h("p", { class: "chart-note" }, "We picked these items and amounts as a month for one adult. Set any amount to 0 to drop it."),
      h("div", { class: "table-scroll" }, h("table", { class: "basket-table" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Item"), h("th", { scope: "col", class: "num" }, "How many"), h("th", { scope: "col", class: "num" }, "Price each"), h("th", { scope: "col", class: "num" }, "Cost"), h("th", { scope: "col", class: "num wide" }, "Price a year ago"))),
        tbody))),
  );

  const draw = () => {
    const mine = basketCost(groceries, place, qty);
    const ref = prov === "CA" ? null : basketCost(groceries, groceries.places.CA, qty, mine.ids);
    if (!mine.latest) { total.textContent = "No prices for this basket here yet."; return; }
    const latest = mine.latest.p;
    const yearAgo = mine.series.find((p) => p.p === shiftPeriod(latest, -12));
    const pre = mine.series.find((p) => p.p === `2019-${latest.slice(5)}`);
    const missing = groceries.basket.length - mine.items;
    total.replaceChildren(...[h("strong", {}, `${fmt.money(mine.latest.y)} in ${fmt.monthLong(latest)}`), " ",
      [yearAgo ? `${fmt.signedPct(pctChange(yearAgo.y, mine.latest.y))} from a year earlier` : null, pre ? `${fmt.signedPct(pctChange(pre.y, mine.latest.y))} since ${fmt.month(pre.p)}` : null].filter(Boolean).join(", ") + ".",
      missing ? h("span", { class: "basket-missing" }, ` Only ${mine.items} of the ${groceries.basket.length} items are priced here, so this basket is smaller than the others.`) : null].filter(Boolean));
    const series = [{ name: place.label, color: SERIES[0], points: mine.series }];
    if (ref) series.push({ name: "Canada", color: SERIES[1], points: ref.series });
    lineChart(chartHolder, series, { yFormat: fmt.money, tickFormat: fmt.compactMoney, label: "Monthly basket cost", area: !ref });
    tbody.replaceChildren(...groceries.basket.map((it) => {
      const s = place.series[it.id];
      const lp = s ? lastPoint(s) : null;
      const ago = lp ? valueAt(s, shiftPeriod(lp.p, -12)) : null;
      const n = qty[it.id] ?? it.qty;
      const input = h("input", { type: "number", min: "0", max: "20", step: "1", value: n, "aria-label": `How many: ${it.name}`, disabled: !lp });
      input.addEventListener("change", () => {
        qty[it.id] = Math.max(0, Math.min(20, Math.round(Number(input.value) || 0)));
        storage.set("stretch.basket", JSON.stringify(qty));
        draw();
      });
      return h("tr", { class: lp ? "" : "muted" },
        h("th", { scope: "row" }, it.name),
        h("td", { class: "num" }, input),
        h("td", { class: "num" }, lp ? fmt.cents(lp.y) : "None"),
        h("td", { class: "num" }, lp ? fmt.cents(lp.y * n) : "–"),
        h("td", { class: "num wide" }, ago != null ? `${fmt.cents(ago)} (${fmt.signedPct(pctChange(ago, lp.y))})` : "–"));
    }));
  };
  app.replaceChildren(page);
  draw();
  focusTop("Groceries");
}

// ---------------------------------------------------------------- about

async function viewAbout() {
  const meta = await load("meta");
  const src = meta.sources;
  const page = h("article", { class: "page about prose" });
  const source = (key, what) => {
    const t = src[key];
    return h("li", {}, h("a", { href: t.url, rel: "noopener" }, `Table ${t.id}`), `: ${what}.`,
      h("span", { class: "src-title" }, `${t.title}. Released ${t.released}.`));
  };
  page.append(
    h("h1", {}, "About the data"),
    h("p", { class: "lede" }, "Every number on Stretch comes from Statistics Canada's free data service. Nothing is estimated or filled in by us."),
    h("h2", {}, "Where the numbers come from"),
    h("ul", {},
      source("rent", "average rents, from the Canada Mortgage and Housing Corporation's October rental survey"),
      source("asking", "asking rents in apartment listings each quarter, for metro areas, which Statistics Canada publishes as experimental estimates"),
      source("vacancy", "apartment vacancy rates"),
      source("wages", "median wages from income tax returns, by age"),
      source("jobs", "unemployment rates from the Labour Force Survey"),
      source("cpi", "the Consumer Price Index"),
      source("gas", "gas prices at the pump"),
      source("groceries", "average shelf prices for food and household items"),
      source("population", "population estimates")),
    h("p", {}, "Take-home pay uses published tax rules rather than Statistics Canada data:"),
    h("ul", {},
      Object.values(data.tax.sources).map((t) => h("li", {}, h("a", { href: t.url, rel: "noopener" }, t.title), "."))),
    h("h2", {}, "How the numbers are worked out"),
    h("ul", {},
      h("li", {}, "Share of pay is a year of rent divided by yearly pay before tax. The 30% line is the measure the Canada Mortgage and Housing Corporation uses for affordable housing."),
      h("li", {}, `Take-home pay is your pay minus federal and provincial income tax, CPP (QPP in Quebec), Employment Insurance and, in Quebec, parental insurance, worked out with ${data.tax.year} rules the way the Canada Revenue Agency's payroll formulas do for the whole year. Quebec income tax follows Quebec's own brackets, basic personal amount and deduction for workers. It assumes one person whose only income is this job and who claims only the basic personal amount.`),
      h("li", {}, "What's left after tax, rent and groceries is take-home pay minus the city's average rent (or its asking rent, if you count rent as a new lease) and our grocery basket at the province's prices."),
      h("li", {}, "Asking rent is the average rent in apartment listings in the latest quarter. To compare it with the average rent fairly, listings from October to December are set against the October survey of the same year. Values Statistics Canada marks \"use with caution\" are left out. In Ottawa-Gatineau, listings are for the Ontario side."),
      h("li", {}, "Pay needed is the yearly pay at which a year of rent is exactly 30% of it, rounded to the nearest $10."),
      h("li", {}, "Hourly pay is turned into yearly pay as hours a week times 52."),
      h("li", {}, "The median worker's share pairs rents and wages from the same year, so it ends at the latest tax year."),
      h("li", {}, "Price changes compare the latest month with the same month in 2019."),
      h("li", {}, "A city is listed when it has both a current rent survey and current tax data on wages.")),
    h("h2", {}, "What to keep in mind"),
    h("ul", {},
      h("li", {}, `Average rent is what all tenants pay, including people who moved in years ago. Asking rents for an empty apartment today are usually higher, often by a lot in big cities. Statistics Canada publishes asking rents for ${data.cities.cities.filter((c) => c.asking).length} of the cities here, so the ranking and the front page use the average, which every city has.`),
      h("li", {}, "Median wages count everyone who earned a wage that year, including part-time, seasonal and student jobs. Full-time pay is higher."),
      h("li", {}, "Tax data arrives about two years late, so pay stops a couple of years before rent does."),
      h("li", {}, "Take-home pay is an estimate. Real tax depends on other income, RRSP contributions, credits and benefits such as the GST/HST credit, Ontario Trillium Benefit or Quebec's solidarity credit, none of which are counted. Many people get some of that back as a refund or a benefit."),
      h("li", {}, "Statistics Canada prices only all items and shelter for most cities. The detailed breakdown is by province."),
      h("li", {}, "Grocery prices are provincial averages. Yukon and the Northwest Territories use prices from Whitehorse and Yellowknife.")),
    h("h2", {}, "How it stays up to date"),
    h("p", {}, `A scheduled job downloads every table each week, checks the numbers look sane, and publishes them only if something changed. The numbers last changed on ${meta.updated}. Tax rules change once a year and are updated by hand; these are the ${data.tax.year} rules.`),
    h("h2", {}, "Licence"),
    h("p", {}, "Adapted from Statistics Canada data, used under the ", h("a", { href: "https://www.statcan.gc.ca/en/terms-conditions/open-licence", rel: "noopener" }, "Statistics Canada Open Licence"), ". This does not constitute an endorsement by Statistics Canada of this product."),
  );
  app.replaceChildren(page);
  focusTop("About the data");
}

// ---------------------------------------------------------------- theme

function setupTheme() {
  const saved = storage.get("stretch.theme");
  const apply = (mode) => {
    if (mode === "light" || mode === "dark") document.documentElement.dataset.theme = mode;
    else delete document.documentElement.dataset.theme;
    document.querySelectorAll(".theme button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === (mode || "system"))));
  };
  document.querySelectorAll(".theme button").forEach((b) =>
    b.addEventListener("click", () => {
      storage.set("stretch.theme", b.dataset.mode);
      apply(b.dataset.mode);
    }));
  apply(saved);
}

// ---------------------------------------------------------------- start

async function start() {
  setupTheme();
  try {
    [data.cities, data.tax] = await Promise.all([load("cities"), load("tax")]);
  } catch (err) {
    app.replaceChildren(h("section", { class: "page" }, h("h1", {}, "The data didn't load"), h("p", {}, "Check your connection and reload the page.")));
    return;
  }
  window.addEventListener("hashchange", route);
  route();
}

start();
