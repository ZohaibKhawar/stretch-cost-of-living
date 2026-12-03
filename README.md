# Stretch

**How far does a paycheque go in Canada?** Type your pay and see which of 136 Canadian cities you could rent a place in without spending more than 30% of it, then dig into any city's rent, pay, prices, gas, jobs and groceries.

Every number comes from Statistics Canada's free data service, and a GitHub Action downloads it again every week.

![Front page: each dot is a city, placed by how much of your pay its average rent takes](docs/home.png)

## What's in it

- **The strip.** One dot per city, placed by the share of your pay its average rent would take. Blue dots are at or under 30%. Change your pay (yearly or hourly) or the apartment size and the dots move.
- **Take-home pay.** Your pay after income tax, CPP or QPP, EI and (in Quebec) parental insurance, worked out with this year's federal and provincial rules, so every city also shows what's left each month after tax and rent.
- **Every city, ranked.** Sortable and searchable: rent, your share, what's left a month after tax and rent, median pay, the median worker's share and vacancy rate.
- **City pages.** A month on your pay (tax, CPP and EI, rent, groceries and what's left, in one bar), where your pay sits among the city's workers, rent against pay since 2017 (indexed to the same start), what a new lease costs against what the average tenant pays (39 metro areas), rent by apartment size since the early 1990s, what got more expensive since 2019, gas prices, unemployment and vacancy, and a grocery estimate.
- **New leases.** Where Statistics Canada has listings data, each city shows the asking rent for a new lease next to the average, and the month on your pay can count either one.
- **Compare.** Up to three cities side by side, with what moving from one to another would mean for rent (average and new lease), pay and take-home pay.
- **Groceries.** A month of staples at each province's average shelf prices. Change the amounts and the total and chart follow.
- Light and dark themes, keyboard-readable charts (arrow keys move the crosshair), a "Show the numbers" table under every chart, and layouts that work on a phone.

![Toronto's page](docs/city.png)

## Where the numbers come from

| What | Statistics Canada table |
| --- | --- |
| Average rents (CMHC rental survey, every October) | [34-10-0133-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=3410013301) |
| Asking rents in apartment listings, each quarter (experimental estimates) | [46-10-0092-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=4610009201) |
| Apartment vacancy rates | [34-10-0127-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=3410012701) |
| Median wages by age, from tax returns | [11-10-0072-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1110007201) |
| Unemployment by metro area | [14-10-0459-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1410045901) |
| Consumer Price Index | [18-10-0004-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1810000401) |
| Gas prices | [18-10-0001-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1810000101) |
| Grocery shelf prices | [18-10-0245-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1810024501) |
| Population | [17-10-0148-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1710014801) |

Take-home pay uses published tax rules, kept in `data/tax.json`:

| What | Source |
| --- | --- |
| Federal, provincial and territorial income tax, CPP and EI | Canada Revenue Agency, [T4127 Payroll Deductions Formulas](https://www.canada.ca/en/revenue-agency/services/forms-publications/payroll/t4127-payroll-deductions-formulas.html) (January 2026 edition, plus the full-year 2026 changes in the July 2026 edition for BC, Newfoundland and Labrador and PEI) |
| Quebec income tax | Ministère des Finances du Québec, [Parameters of the Personal Income Tax System for 2026](https://cdn-contenu.quebec.ca/cdn-contenu/adm/min/finances/publications-adm/parametres/AUTEN_IncomeTax2026.pdf) |

Things worth knowing, also spelled out on the site's About page:

- Average rent is what all tenants pay, including people who moved in years ago. Asking rents for an empty apartment are usually higher; the site shows them for the 39 metro areas Statistics Canada covers, leaves out values it marks "use with caution", and keeps the ranking on the average so every city is compared the same way.
- Median wages include part-time and part-year work, and tax data arrives about two years after the year it covers.
- A city is listed only when it has both a current rent survey and current wage data.
- Take-home pay is for one person whose only income is that job and who claims the basic personal amount. Refunds, benefits and other credits aren't counted.

Adapted from Statistics Canada data under the [Statistics Canada Open Licence](https://www.statcan.gc.ca/en/terms-conditions/open-licence). This does not constitute an endorsement by Statistics Canada of this product.

## How it works

```
Statistics Canada WDS API
        │  (weekly, GitHub Actions)
        ▼
scripts/fetch_data.py ──► checks ──► data/*.json ──► static site (index.html + assets/)
                                                        │
                                                        ▼
                                                  GitHub Pages
```

- `scripts/fetch_data.py` uses only Python's standard library. It reads each table's metadata, looks members up **by name** (so a renumbered member fails loudly instead of fetching the wrong series), downloads the series in batches, matches places across tables by their geography codes, and writes compact JSON (`{start, values}` per series, gaps as `null`).
- Before writing, it refuses to publish data that looks broken: too few cities, a big city missing, a Toronto rent, asking rent or wage outside a sane range, or asking rents for too few cities.
- `.github/workflows/site.yml` runs every Monday: download, test, commit only if the numbers changed, then publish to GitHub Pages. Pushes to `main` run the tests and publish too.
- `assets/tax.js` turns yearly pay into take-home pay with the annual form of CRA's payroll formulas (Quebec's own income tax for Quebec). It has no DOM code, so `tests/tax.test.mjs` runs it in Node against amounts worked out by hand from the formulas.
- **Once a year (January):** update `data/tax.json` from CRA's new T4127 edition (its CSV tables of rates, thresholds and amounts) and Quebec's new parameters, then rerun the tests. The weekly job does not touch it. If CRA's July edition changes a province for the whole year, update that province too.
- The site is plain HTML, CSS and JavaScript modules with no build step and no chart library. The charts are hand-written SVG (`assets/charts.js`): a line chart with a crosshair and keyboard support, ranked bars, and the packed dot strip.

## Run it locally

```
python scripts/fetch_data.py          # optional: refresh data/ (about a minute)
python -m http.server 5420            # then open http://localhost:5420
python -m unittest discover -s tests  # helper tests and data checks
node --test                           # take-home pay and period checks (or in Docker: docker run --rm -v "$PWD":/app -w /app node:24-alpine node --test)
```

<img src="docs/phone.png" alt="The front page on a phone" width="260">
