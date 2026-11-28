# Stretch

**How far does a paycheque go in Canada?** Type your pay and see which of 136 Canadian cities you could rent a place in without spending more than 30% of it, then dig into any city's rent, pay, prices, gas, jobs and groceries.

Every number comes from Statistics Canada's free data service, and a GitHub Action downloads it again every week.

![Front page: each dot is a city, placed by how much of your pay its average rent takes](docs/home.png)

## What's in it

- **The strip.** One dot per city, placed by the share of your pay its average rent would take. Blue dots are at or under 30%. Change your pay (yearly or hourly) or the apartment size and the dots move.
- **Every city, ranked.** Sortable and searchable: rent, your share, median pay, the median worker's share and vacancy rate.
- **City pages.** Rent against pay since 2017 (indexed to the same start), rent by apartment size since the early 1990s, what got more expensive since 2019, gas prices, unemployment and vacancy, and a grocery estimate.
- **Compare.** Up to three cities side by side, with what moving from one to another would mean for rent and pay.
- **Groceries.** A month of staples at each province's average shelf prices. Change the amounts and the total and chart follow.
- Light and dark themes, keyboard-readable charts (arrow keys move the crosshair), a "Show the numbers" table under every chart, and layouts that work on a phone.

![Toronto's page](docs/city.png)

## Where the numbers come from

| What | Statistics Canada table |
| --- | --- |
| Average rents (CMHC rental survey, every October) | [34-10-0133-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=3410013301) |
| Apartment vacancy rates | [34-10-0127-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=3410012701) |
| Median wages by age, from tax returns | [11-10-0072-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1110007201) |
| Unemployment by metro area | [14-10-0459-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1410045901) |
| Consumer Price Index | [18-10-0004-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1810000401) |
| Gas prices | [18-10-0001-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1810000101) |
| Grocery shelf prices | [18-10-0245-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1810024501) |
| Population | [17-10-0148-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1710014801) |

Things worth knowing, also spelled out on the site's About page:

- Average rent is what all tenants pay, including people who moved in years ago. Asking rents for an empty apartment are usually higher.
- Median wages include part-time and part-year work, and tax data arrives about two years after the year it covers.
- A city is listed only when it has both a current rent survey and current wage data.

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
- Before writing, it refuses to publish data that looks broken: too few cities, a big city missing, or a Toronto rent or wage outside a sane range.
- `.github/workflows/site.yml` runs every Monday: download, test, commit only if the numbers changed, then publish to GitHub Pages. Pushes to `main` run the tests and publish too.
- The site is plain HTML, CSS and JavaScript modules with no build step and no chart library. The charts are hand-written SVG (`assets/charts.js`): a line chart with a crosshair and keyboard support, ranked bars, and the packed dot strip.

## Run it locally

```
python scripts/fetch_data.py          # optional: refresh data/ (about a minute)
python -m http.server 5420            # then open http://localhost:5420
python -m unittest discover -s tests  # helper tests and data checks
```

<img src="docs/phone.png" alt="The front page on a phone" width="260">
