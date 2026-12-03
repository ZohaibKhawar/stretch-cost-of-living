#!/usr/bin/env python3
"""Download the Statistics Canada tables Stretch uses and write data/*.json.

Standard library only, so the weekly GitHub Action needs nothing installed.
Run from anywhere:  python scripts/fetch_data.py

Every table comes from Statistics Canada's Web Data Service (WDS), which is
free and needs no key. Member IDs are looked up by name from each table's
metadata, so a renumbered member makes the script fail loudly instead of
quietly fetching the wrong series.
"""
from __future__ import annotations

import datetime as dt
import json
import pathlib
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.request

WDS = "https://www150.statcan.gc.ca/t1/wds/rest/"
ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
USER_AGENT = "stretch-dashboard/1.0 (open data dashboard)"
BATCH = 100  # coordinates per data request

TABLES = {
    "rent": 34100133,       # CMHC average rents, areas of 10,000+
    "vacancy": 34100127,    # CMHC vacancy rates, CMAs
    "wages": 11100072,      # Wages of tax filers by age, CMAs and CAs
    "cpi": 18100004,        # Consumer Price Index, monthly
    "gas": 18100001,        # Gasoline prices, monthly
    "groceries": 18100245,  # Average retail prices, monthly
    "jobs": 14100459,       # Labour force by CMA, 3-month average, SA
    "population": 17100148, # Population estimates by CMA and CA
    "asking": 46100092,     # Asking rents in listings, quarterly, CMAs (experimental)
}

PROVINCES = {
    "Newfoundland and Labrador": ("NL", "10"),
    "Prince Edward Island": ("PE", "11"),
    "Nova Scotia": ("NS", "12"),
    "New Brunswick": ("NB", "13"),
    "Quebec": ("QC", "24"),
    "Ontario": ("ON", "35"),
    "Manitoba": ("MB", "46"),
    "Saskatchewan": ("SK", "47"),
    "Alberta": ("AB", "48"),
    "British Columbia": ("BC", "59"),
    "Yukon": ("YT", "60"),
    "Northwest Territories": ("NT", "61"),
    "Nunavut": ("NU", "62"),
}
PROV_BY_CODE = {code: abbr for abbr, code in PROVINCES.values()}

RENT_UNITS = {
    "bachelor": "Bachelor units",
    "1br": "One bedroom units",
    "2br": "Two bedroom units",
    "3br": "Three bedroom units",
}
# The listings table's own names for the same four sizes (apartments only).
ASKING_UNITS = {
    "bachelor": "Apartment - No bedroom",
    "1br": "Apartment - 1 bedroom",
    "2br": "Apartment - 2 bedrooms",
    "3br": "Apartment - 3 or more bedrooms",
}
WAGE_AGES = {
    "all": "Ages 15 years and over",
    "15-24": "15 to 24 years",
    "25-34": "25 to 34 years",
    "35-44": "35 to 44 years",
    "45-54": "45 to 54 years",
    "55-64": "55 to 64 years",
}
CPI_GROUPS = {
    "all": "All-items",
    "food": "Food",
    "groceries": "Food purchased from stores",
    "restaurants": "Food purchased from restaurants",
    "shelter": "Shelter",
    "rent": "Rent",
    "utilities": "Water, fuel and electricity",
    "household": "Household operations, furnishings and equipment",
    "clothing": "Clothing and footwear",
    "transport": "Transportation",
    "gasoline": "Gasoline",
    "transit": "Public transportation",
    "health": "Health and personal care",
    "recreation": "Recreation, education and reading",
    "alcohol": "Alcoholic beverages, tobacco products and recreational cannabis",
    "core": "All-items excluding food and energy",
}
CPI_MONTHS = 120

# A sample month of groceries for one adult. The products are Statistics
# Canada's; the quantities are ours, and the site says so.
BASKET = [
    ("milk", "Milk, 4 litres", 2),
    ("eggs", "Eggs, 1 dozen", 2),
    ("bread", "White bread, 675 grams", 3),
    ("butter", "Butter, 454 grams", 1),
    ("cheese", "Block cheese, 500 grams", 1),
    ("yogurt", "Yogurt, 500 grams", 2),
    ("chicken", "Chicken breasts, per kilogram", 2),
    ("beef", "Ground beef, per kilogram", 1),
    ("bananas", "Bananas, per kilogram", 2),
    ("apples", "Apples, per kilogram", 2),
    ("potatoes", "Potatoes, 4.54 kilograms", 1),
    ("carrots", "Carrots, 1.36 kilograms", 1),
    ("onions", "Onions, 1.36 kilograms", 1),
    ("tomatoes", "Tomatoes, per kilogram", 1),
    ("lettuce", "Romaine lettuce, unit", 2),
    ("pasta", "Dry or fresh pasta, 500 grams", 2),
    ("rice", "White rice, 2 kilograms", 1),
    ("cereal", "Cereal, 400 grams", 2),
    ("peanut-butter", "Peanut butter, 1 kilogram", 1),
    ("canned-tomatoes", "Canned tomatoes, 796 millilitres", 2),
    ("coffee", "Roasted or ground coffee, 340 grams", 1),
    ("orange-juice", "Orange juice, 2 litres", 2),
]
GROCERY_MONTHS = 120


# --------------------------------------------------------------------------
# HTTP


def _request(path: str, payload=None, tries: int = 5):
    url = WDS + path
    data = None
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers=headers)
            with urllib.request.urlopen(req, timeout=90) as resp:
                return json.load(resp)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            if attempt == tries - 1:
                raise RuntimeError(f"WDS request failed: {path}: {exc}") from exc
            time.sleep(2 ** attempt)
    raise AssertionError("unreachable")


def metadata(pid: int) -> dict:
    result = _request("getCubeMetadata", [{"productId": pid}])[0]
    if result.get("status") != "SUCCESS":
        raise RuntimeError(f"No metadata for table {pid}")
    return result["object"]


def fetch_series(pid: int, coords: list[str], latest_n: int) -> dict[str, list]:
    """Return {coordinate: [datapoint, ...]} for every coordinate that has data."""
    out: dict[str, list] = {}
    for i in range(0, len(coords), BATCH):
        chunk = coords[i : i + BATCH]
        body = [{"productId": pid, "coordinate": c, "latestN": latest_n} for c in chunk]
        for item in _request("getDataFromCubePidCoordAndLatestNPeriods", body):
            obj = item.get("object") or {}
            if item.get("status") == "SUCCESS" and obj.get("vectorDataPoint"):
                out[_short(obj["coordinate"])] = obj["vectorDataPoint"]
        time.sleep(0.25)  # stay well under the WDS rate limit
    return out


# --------------------------------------------------------------------------
# Helpers


def coord(*members: int) -> str:
    parts = [str(m) for m in members] + ["0"] * (10 - len(members))
    return ".".join(parts)


def _short(c: str) -> str:
    """Normalise a WDS coordinate to the 10-part form we build."""
    parts = c.split(".")
    return ".".join(parts + ["0"] * (10 - len(parts)))


def member_ids(meta: dict, position: int, wanted: dict[str, str]) -> dict[str, int]:
    """Map our keys to member IDs by exact English name in one dimension."""
    dim = meta["dimension"][position - 1]
    by_name = {}
    for m in dim["member"]:
        by_name.setdefault(m["memberNameEn"].strip(), m["memberId"])
    missing = [name for name in wanted.values() if name not in by_name]
    if missing:
        raise RuntimeError(f"Table {meta['productId']}: members not found: {missing}")
    return {key: by_name[name] for key, name in wanted.items()}


def geographies(meta: dict) -> list[dict]:
    return meta["dimension"][0]["member"]


def geo_code(m: dict) -> str | None:
    """Standard Geographical Classification code, padded the same way in
    every table (the wage table writes St. John's as "1", rents as "001")."""
    code = (m.get("classificationCode") or "").strip()
    if not code:
        return None
    return code.zfill(3) if code.isdigit() and len(code) < 3 else code


def split_geo_name(name: str) -> tuple[str, str | None]:
    """'Toronto, Ontario' -> ('Toronto', 'ON'); 'Ottawa-Gatineau, Ontario/Quebec' -> (..., 'ON')."""
    name = re.sub(r"\s*\((CMA|CA)\)", "", name.strip())
    if "," not in name:
        return name, None
    place, region = name.rsplit(",", 1)
    region = region.strip().removeprefix("combined ").split("/")[0].strip()
    region = {"Québec": "Quebec"}.get(region, region)
    abbr = PROVINCES.get(region, (None,))[0]
    return place.strip(), abbr


def slug(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().replace("'", "")
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def period_key(ref_per: str, monthly: bool, quarterly: bool = False):
    if quarterly:
        return f"{ref_per[:4]}-Q{(int(ref_per[5:7]) - 1) // 3 + 1}"
    return ref_per[:7] if monthly else int(ref_per[:4])


def to_series(points: list, monthly: bool, positive: bool = False, quarterly: bool = False,
              caution_as_gap: bool = False) -> dict | None:
    """Datapoints -> {"start": first period, "values": [...]} with null gaps.

    Periods are years (2025), months ("2025-10") or quarters ("2025-Q4").
    Values Statistics Canada marks "too unreliable" (F) or "not available"
    come through as null, and so do zeros when `positive` is set (a $0 rent
    is a gap, not a price). With `caution_as_gap`, values marked "use with
    caution" (E) are gaps too. Leading and trailing nulls are trimmed.
    """
    unusable = (1, 7, 8, 9) if caution_as_gap else (1, 8, 9)
    rows = []
    for p in points:
        value = p.get("value")
        if p.get("statusCode") in unusable or value is None:
            value = None
        else:
            value = round(float(value), 2)
            if positive and value <= 0:
                value = None
        rows.append((period_key(p["refPer"], monthly, quarterly), value))
    rows.sort(key=lambda r: r[0])
    while rows and rows[0][1] is None:
        rows.pop(0)
    while rows and rows[-1][1] is None:
        rows.pop()
    if not rows:
        return None
    # fill gaps so values line up with consecutive periods
    values, expected = [], rows[0][0]
    lookup = dict(rows)
    last = rows[-1][0]
    while True:
        values.append(lookup.get(expected))
        if expected == last:
            break
        expected = _next_period(expected)
    return {"start": rows[0][0], "values": values}


def series_end(s: dict):
    start = s["start"]
    end = start
    for _ in range(len(s["values"]) - 1):
        end = _next_period(end)
    return end


def _next_period(p):
    if isinstance(p, int):
        return p + 1
    if "-Q" in p:
        y, q = int(p[:4]), int(p[-1])
        return f"{y + 1}-Q1" if q == 4 else f"{y}-Q{q + 1}"
    y, m = map(int, p.split("-"))
    y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return f"{y:04d}-{m:02d}"


def table_info(meta: dict) -> dict:
    pid = str(meta["productId"])
    return {
        "id": f"{pid[:2]}-{pid[2:4]}-{pid[4:8]}-01",
        "title": meta["cubeTitleEn"],
        "released": meta.get("releaseTime", "")[:10],
        "url": f"https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid={pid}01",
    }


# --------------------------------------------------------------------------
# Builders


def build_cities(metas: dict) -> tuple[list[dict], dict]:
    rent_meta, wage_meta = metas["rent"], metas["wages"]

    # Cities = places with both CMHC rents and tax-filer wages, excluding the
    # provincial "parts" of metro areas that cross a border.
    def usable(m):
        return geo_code(m) and " part" not in m["memberNameEn"]

    rent_geos: dict[str, list[int]] = {}
    for m in geographies(rent_meta):
        if usable(m):
            rent_geos.setdefault(geo_code(m), []).append(m["memberId"])
    wage_geos = {geo_code(m): m for m in geographies(wage_meta) if usable(m)}
    codes = sorted(set(rent_geos) & set(wage_geos))

    # --- rents ---------------------------------------------------------
    structure = member_ids(rent_meta, 2, {"all": "Row and apartment structures of three units and over"})["all"]
    units = member_ids(rent_meta, 3, RENT_UNITS)
    rent_coords = {}
    for code in codes:
        for gid in rent_geos[code]:
            for key, uid in units.items():
                rent_coords[coord(gid, structure, uid)] = (code, key)
    rent_raw = fetch_series(rent_meta["productId"], list(rent_coords), 40)
    rents: dict[str, dict] = {}
    for c, (code, key) in rent_coords.items():
        s = to_series(rent_raw.get(c, []), monthly=False, positive=True)
        if s and key not in rents.setdefault(code, {}):
            rents[code][key] = s

    # --- wages ---------------------------------------------------------
    sex = member_ids(wage_meta, 2, {"both": "Both sexes"})["both"]
    ages = member_ids(wage_meta, 3, WAGE_AGES)
    stats = member_ids(
        wage_meta,
        4,
        {
            "median": "Median wages, salaries and commissions",
            "p25": "25th percentile of wages, salaries and commissions",
            "p75": "75th percentile of wages, salaries and commissions",
            "income": "Median total income",
        },
    )
    prov_wage_geos = {
        geo_code(m): m
        for m in geographies(wage_meta)
        if m["memberNameEn"] in PROVINCES or m["memberNameEn"] == "Canada"
    }
    wage_targets = {**{c: wage_geos[c] for c in codes}, **prov_wage_geos}
    wage_coords = {}
    for code, m in wage_targets.items():
        for age_key, aid in ages.items():
            wage_coords[coord(m["memberId"], sex, aid, stats["median"])] = (code, age_key)
        for stat_key in ("p25", "p75", "income"):
            wage_coords[coord(m["memberId"], sex, ages["all"], stats[stat_key])] = (code, stat_key)
    wage_raw = fetch_series(wage_meta["productId"], list(wage_coords), 10)
    wages: dict[str, dict] = {}
    for c, (code, key) in wage_coords.items():
        s = to_series(wage_raw.get(c, []), monthly=False, positive=True)
        if s:
            wages.setdefault(code, {})[key] = s

    # --- vacancy -------------------------------------------------------
    vac_meta = metas["vacancy"]
    vac_dims = len(vac_meta["dimension"])
    vac_coords = {}
    for m in geographies(vac_meta):
        if geo_code(m) in codes:
            # remaining dimensions: first member of each is the total
            vac_coords[coord(m["memberId"], *[1] * (vac_dims - 1))] = geo_code(m)
    vac_raw = fetch_series(vac_meta["productId"], list(vac_coords), 15)
    vacancy = {code: to_series(vac_raw.get(c, []), monthly=False) for c, code in vac_coords.items()}

    # --- unemployment --------------------------------------------------
    jobs_meta = metas["jobs"]
    rate = member_ids(jobs_meta, 2, {"rate": "Unemployment rate"})["rate"]
    est = member_ids(jobs_meta, 3, {"est": "Estimate"})["est"]
    sa = member_ids(jobs_meta, 4, {"sa": "Seasonally adjusted"})["sa"]
    job_coords = {
        coord(m["memberId"], rate, est, sa): geo_code(m)
        for m in geographies(jobs_meta)
        if geo_code(m) in codes or m["memberNameEn"] == "Canada"
    }
    job_raw = fetch_series(jobs_meta["productId"], list(job_coords), 60)
    jobs = {code: to_series(job_raw.get(c, []), monthly=True) for c, code in job_coords.items()}

    # --- population ----------------------------------------------------
    pop_meta = metas["population"]
    total_gender = pop_meta["dimension"][1]["member"][0]["memberId"]
    all_ages = member_ids(pop_meta, 3, {"all": "All ages"})["all"]
    pop_coords = {
        coord(m["memberId"], total_gender, all_ages): geo_code(m)
        for m in geographies(pop_meta)
        if geo_code(m) in codes
    }
    pop_raw = fetch_series(pop_meta["productId"], list(pop_coords), 1)
    population = {}
    for c, code in pop_coords.items():
        pts = pop_raw.get(c)
        if pts and pts[-1].get("value") is not None:
            population[code] = (int(pts[-1]["refPer"][:4]), int(pts[-1]["value"]))

    # --- CPI, gas and grocery lookups -----------------------------------
    def place_keys(meta):
        """{key used in cpi/gas json: set of place names it covers}."""
        out = {}
        for m in geographies(meta):
            if m["memberNameEn"] in PROVINCES or m["memberNameEn"] == "Canada":
                continue
            name, _ = split_geo_name(m["memberNameEn"])
            key = geo_code(m) or slug(name)
            out[key] = {slug(part) for part in name.split(" and ")}
        return out

    cpi_places = place_keys(metas["cpi"])
    gas_places = place_keys(metas["gas"])

    # Only keep places whose numbers are current: rents from the latest
    # survey or the one before, and wages from the latest tax year.
    latest_rent = max(series_end(r["1br"]) for r in rents.values() if "1br" in r)
    latest_wage = max(series_end(w["all"]) for w in wages.values() if "all" in w)

    cities, seen = [], set()
    for code in codes:
        geo = wage_geos[code]
        name, prov = split_geo_name(geo["memberNameEn"])
        if not prov or "1br" not in rents.get(code, {}) or "all" not in wages.get(code, {}):
            continue
        if series_end(rents[code]["1br"]) < latest_rent - 1 or series_end(wages[code]["all"]) < latest_wage:
            continue
        prov_code = PROVINCES[[k for k, v in PROVINCES.items() if v[0] == prov][0]][1]
        cid = f"{slug(name)}-{prov.lower()}"
        if cid in seen:
            continue
        seen.add(cid)

        def local(places):
            for candidate in (code, prov_code + code):
                if candidate in places:
                    return candidate
            # territorial capitals use municipal codes; PEI pairs two cities
            return next((k for k, names in places.items() if slug(name) in names), None)

        cpi_local = local(cpi_places)
        gas_local = local(gas_places)
        pop = population.get(code)
        cities.append(
            {
                "id": cid,
                "name": name,
                "prov": prov,
                "code": code,
                "kind": "metro" if geo.get("geoLevel") == 503 else "town",
                "population": pop[1] if pop else None,
                "populationYear": pop[0] if pop else None,
                "rent": rents[code],
                "wages": {k: v for k, v in wages[code].items() if k in WAGE_AGES},
                "wageP25": wages[code].get("p25"),
                "wageP75": wages[code].get("p75"),
                "income": wages[code].get("income"),
                "vacancy": vacancy.get(code),
                "unemployment": jobs.get(code),
                "cpi": cpi_local or prov,
                "cpiIsLocal": bool(cpi_local),
                "gas": gas_local,
                "groceries": prov,
            }
        )

    provinces = {}
    for code, m in prov_wage_geos.items():
        key = "CA" if m["memberNameEn"] == "Canada" else PROVINCES[m["memberNameEn"]][0]
        provinces[key] = {
            "name": m["memberNameEn"],
            "wages": {k: v for k, v in wages.get(code, {}).items() if k in WAGE_AGES},
            "income": wages.get(code, {}).get("income"),
        }
    canada_code = next(geo_code(m) for m in geographies(jobs_meta) if m["memberNameEn"] == "Canada")
    provinces["CA"]["unemployment"] = jobs.get(canada_code)
    return cities, provinces


def build_asking(meta: dict, cities: list[dict]) -> int:
    """Add asking rents (the average rent in apartment listings, each
    quarter) to the metro areas that have them, and return how many do.

    CMHC's average rent is what every tenant pays, including people who
    moved in years ago; asking rent is what a new lease costs now. Values
    marked "use with caution" are left out, and so is a size whose latest
    quarter is more than one quarter behind the table.
    """
    units = member_ids(meta, 2, ASKING_UNITS)
    asking = member_ids(meta, 3, {"asking": "Average asking rent"})["asking"]
    geos = {geo_code(m): m for m in geographies(meta) if geo_code(m)}
    prov_codes = {abbr: code for abbr, code in PROVINCES.values()}

    coords, parts = {}, {}
    for c in cities:
        # A metro area that crosses a border comes in provincial parts here
        # ("Ottawa - Gatineau (Ontario part)", code 35505); use the part in
        # the city's own province.
        m = geos.get(c["code"]) or geos.get(prov_codes[c["prov"]] + c["code"])
        if not m:
            continue
        if " part)" in m["memberNameEn"]:
            parts[c["id"]] = PROV_BY_CODE.get(geo_code(m)[:2])
        for key, uid in units.items():
            coords[coord(m["memberId"], uid, asking)] = (c["id"], key)

    raw = fetch_series(meta["productId"], list(coords), 40)
    found: dict[str, dict] = {}
    for c_, (cid, key) in coords.items():
        s = to_series(raw.get(c_, []), monthly=False, positive=True, quarterly=True, caution_as_gap=True)
        if s:
            found.setdefault(cid, {})[key] = s

    ends = [series_end(s) for sizes in found.values() for s in sizes.values()]
    latest = max(ends) if ends else None
    current = set()
    if latest:
        y, q = int(latest[:4]), int(latest[-1])
        current = {latest, f"{y - 1}-Q4" if q == 1 else f"{y}-Q{q - 1}"}

    count = 0
    for c in cities:
        sizes = {k: s for k, s in found.get(c["id"], {}).items() if series_end(s) in current}
        c["asking"] = sizes or None
        c["askingPart"] = parts.get(c["id"]) if sizes else None
        count += bool(sizes)
    return count


def build_cpi(meta: dict) -> dict:
    groups = member_ids(meta, 2, CPI_GROUPS)
    targets = {}
    for m in geographies(meta):
        name, prov = split_geo_name(m["memberNameEn"])
        if m["memberNameEn"] == "Canada":
            key, label = "CA", "Canada"
        elif m["memberNameEn"] in PROVINCES:
            key, label = PROVINCES[m["memberNameEn"]][0], m["memberNameEn"]
        elif geo_code(m):
            key, label = geo_code(m), name
        else:  # Charlottetown and Summerside has no single code
            key, label = slug(name), name
        targets[key] = (m["memberId"], label)
    coords = {}
    for key, (gid, _) in targets.items():
        for gkey, pid in groups.items():
            coords[coord(gid, pid)] = (key, gkey)
    raw = fetch_series(meta["productId"], list(coords), CPI_MONTHS)
    places = {key: {"label": label, "series": {}} for key, (_, label) in targets.items()}
    for c, (key, gkey) in coords.items():
        s = to_series(raw.get(c, []), monthly=True)
        if s:
            places[key]["series"][gkey] = s
    return {"groups": CPI_GROUPS, "places": {k: v for k, v in places.items() if v["series"]}}


def build_gas(meta: dict) -> dict:
    fuel = member_ids(meta, 2, {"regular": "Regular unleaded gasoline at self service filling stations"})["regular"]
    targets = {}
    for m in geographies(meta):
        name, _ = split_geo_name(m["memberNameEn"])
        key = "CA" if m["memberNameEn"] == "Canada" else (geo_code(m) or slug(name))
        targets[coord(m["memberId"], fuel)] = (key, name)
    raw = fetch_series(meta["productId"], list(targets), 120)
    out = {}
    for c, (key, label) in targets.items():
        s = to_series(raw.get(c, []), monthly=True)
        if s:
            out[key] = {"label": label, "series": s}
    return {"unit": "cents per litre", "places": out}


def build_groceries(meta: dict) -> dict:
    products = member_ids(meta, 2, {key: name for key, name, _ in BASKET})
    targets = {}
    for m in geographies(meta):
        nm = m["memberNameEn"]
        if nm == "Canada":
            key = "CA"
        elif nm in PROVINCES:
            key = PROVINCES[nm][0]
        else:  # Whitehorse, Yellowknife stand in for their territories
            key = split_geo_name(nm)[1]
        targets[key] = (m["memberId"], nm)
    coords = {}
    for key, (gid, _) in targets.items():
        for pkey, pid in products.items():
            coords[coord(gid, pid)] = (key, pkey)
    raw = fetch_series(meta["productId"], list(coords), GROCERY_MONTHS)
    places = {key: {"label": label, "series": {}} for key, (_, label) in targets.items()}
    for c, (key, pkey) in coords.items():
        s = to_series(raw.get(c, []), monthly=True)
        if s:
            places[key]["series"][pkey] = s
    return {
        "basket": [{"id": k, "name": n, "qty": q} for k, n, q in BASKET],
        "places": {k: v for k, v in places.items() if v["series"]},
    }


# --------------------------------------------------------------------------
# Checks and output


def check(cities, provinces, cpi, gas, groceries):
    """Refuse to publish data that looks broken."""
    problems = []
    if len(cities) < 100:
        problems.append(f"only {len(cities)} cities")
    by_id = {c["id"]: c for c in cities}
    for must in ("toronto-on", "vancouver-bc", "montreal-qc", "calgary-ab", "halifax-ns"):
        if must not in by_id:
            problems.append(f"missing {must}")
    tor = by_id.get("toronto-on")
    if tor:
        r = tor["rent"]["1br"]["values"][-1]
        w = tor["wages"]["all"]["values"][-1]
        if not (800 < (r or 0) < 5000):
            problems.append(f"Toronto 1br rent looks wrong: {r}")
        if not (20000 < (w or 0) < 150000):
            problems.append(f"Toronto median wage looks wrong: {w}")
        if tor["cpi"] != "535":
            problems.append("Toronto lost its own CPI")
        ask = (tor.get("asking") or {}).get("1br")
        a = ask["values"][-1] if ask else None
        if not (800 < (a or 0) < 7000):
            problems.append(f"Toronto 1br asking rent looks wrong: {a}")
    with_asking = sum(1 for c in cities if c.get("asking"))
    if with_asking < 25:
        problems.append(f"asking rents for only {with_asking} cities")
    if "CA" not in cpi["places"] or "all" not in cpi["places"]["CA"]["series"]:
        problems.append("no Canada CPI")
    if "CA" not in gas["places"]:
        problems.append("no Canada gas price")
    if len(groceries["places"]) < 10:
        problems.append("grocery prices missing for some provinces")
    if "CA" not in provinces:
        problems.append("no Canada wages")
    if problems:
        raise SystemExit("Refusing to write data: " + "; ".join(problems))


def write_json(name: str, obj) -> int:
    DATA.mkdir(exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    tmp = DATA / (name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(DATA / name)
    return len(text)


def main() -> int:
    print("Reading table metadata...")
    metas = {key: metadata(pid) for key, pid in TABLES.items()}

    print("Rents, wages, vacancy, jobs and population by city...")
    cities, provinces = build_cities(metas)
    print(f"  {len(cities)} cities")
    print("Asking rents in listings...")
    print(f"  {build_asking(metas['asking'], cities)} cities have them")
    print("Consumer Price Index...")
    cpi = build_cpi(metas["cpi"])
    print("Gas prices...")
    gas = build_gas(metas["gas"])
    print("Grocery prices...")
    groceries = build_groceries(metas["groceries"])

    check(cities, provinces, cpi, gas, groceries)

    cities.sort(key=lambda c: (-(c["population"] or 0), c["name"]))
    meta_out = {
        "updated": dt.date.today().isoformat(),
        "sources": {key: table_info(m) for key, m in metas.items()},
    }
    sizes = {
        "cities.json": write_json("cities.json", {"cities": cities, "provinces": provinces}),
        "cpi.json": write_json("cpi.json", cpi),
        "gas.json": write_json("gas.json", gas),
        "groceries.json": write_json("groceries.json", groceries),
    }
    # meta.json carries today's date, so the workflow keeps it only when a
    # data file changed; its date is then the day the numbers last changed.
    write_json("meta.json", meta_out)
    for name, size in sizes.items():
        print(f"  wrote data/{name} ({size / 1024:.0f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
