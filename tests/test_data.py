"""Checks on the published data files, run before every publish."""
import json
import pathlib
import unittest

DATA = pathlib.Path(__file__).resolve().parent.parent / "data"


def load(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def last(series):
    vals = [v for v in series["values"] if v is not None]
    return vals[-1] if vals else None


class DataFileTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cities = load("cities.json")
        cls.cpi = load("cpi.json")
        cls.gas = load("gas.json")
        cls.groceries = load("groceries.json")
        cls.meta = load("meta.json")

    def test_enough_cities_with_unique_ids(self):
        ids = [c["id"] for c in self.cities["cities"]]
        self.assertGreaterEqual(len(ids), 100)
        self.assertEqual(len(ids), len(set(ids)))

    def test_every_city_has_rent_and_pay(self):
        for c in self.cities["cities"]:
            with self.subTest(c["id"]):
                self.assertIn("1br", c["rent"])
                self.assertIn("all", c["wages"])
                self.assertTrue(200 < last(c["rent"]["1br"]) < 6000)
                self.assertTrue(10000 < last(c["wages"]["all"]) < 200000)

    def test_lookups_point_at_real_places(self):
        for c in self.cities["cities"]:
            with self.subTest(c["id"]):
                if c["cpiIsLocal"]:
                    self.assertIn(c["cpi"], self.cpi["places"])
                if c["gas"]:
                    self.assertIn(c["gas"], self.gas["places"])
                self.assertIn(c["prov"], self.cities["provinces"])

    def test_big_cities_are_there(self):
        ids = {c["id"] for c in self.cities["cities"]}
        for must in ("toronto-on", "montreal-qc", "vancouver-bc", "calgary-ab", "ottawa-gatineau-on", "halifax-ns", "st-johns-nl"):
            self.assertIn(must, ids)

    def test_prices(self):
        self.assertIn("all", self.cpi["places"]["CA"]["series"])
        self.assertIn("CA", self.gas["places"])
        self.assertTrue(80 < last(self.gas["places"]["CA"]["series"]) < 300)  # cents a litre
        basket = {b["id"] for b in self.groceries["basket"]}
        self.assertEqual(set(self.groceries["places"]["CA"]["series"]), basket)

    def test_asking_rents(self):
        with_asking = [c for c in self.cities["cities"] if c.get("asking")]
        self.assertGreaterEqual(len(with_asking), 25)
        for c in with_asking:
            with self.subTest(c["id"]):
                for unit, series in c["asking"].items():
                    self.assertIn(unit, ("bachelor", "1br", "2br", "3br"))
                    self.assertRegex(series["start"], r"^\d{4}-Q[1-4]$")
                    self.assertTrue(400 < last(series) < 8000)
        tor = next(c for c in self.cities["cities"] if c["id"] == "toronto-on")
        # a new lease in Toronto costs more than what the average tenant pays
        self.assertGreater(last(tor["asking"]["1br"]), last(tor["rent"]["1br"]))
        ott = next(c for c in self.cities["cities"] if c["id"] == "ottawa-gatineau-on")
        self.assertEqual(ott["askingPart"], "ON")

    def test_sources_are_listed(self):
        self.assertEqual(set(self.meta["sources"]), {"rent", "vacancy", "wages", "cpi", "gas", "groceries", "jobs", "population", "asking"})
        for s in self.meta["sources"].values():
            self.assertTrue(s["url"].startswith("https://www150.statcan.gc.ca/"))


if __name__ == "__main__":
    unittest.main()
