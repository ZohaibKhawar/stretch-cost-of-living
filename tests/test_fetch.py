"""Unit tests for the helpers in scripts/fetch_data.py (no network)."""
import importlib.util
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("fetch_data", ROOT / "scripts" / "fetch_data.py")
fd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fd)


def point(ref, value, status=0):
    return {"refPer": ref, "value": value, "statusCode": status}


class SeriesTests(unittest.TestCase):
    def test_annual_series_fills_gaps_and_trims_ends(self):
        pts = [point("2018-01-01", None, 1), point("2019-01-01", 10), point("2021-01-01", 12), point("2022-01-01", None, 1)]
        self.assertEqual(fd.to_series(pts, monthly=False), {"start": 2019, "values": [10.0, None, 12.0]})

    def test_monthly_series_crosses_the_year(self):
        pts = [point("2025-11-01", 1), point("2025-12-01", 2), point("2026-01-01", 3)]
        self.assertEqual(fd.to_series(pts, monthly=True), {"start": "2025-11", "values": [1.0, 2.0, 3.0]})

    def test_unreliable_values_become_gaps(self):
        pts = [point("2020-01-01", 5), point("2021-01-01", 99, 8), point("2022-01-01", 6)]
        self.assertEqual(fd.to_series(pts, monthly=False)["values"], [5.0, None, 6.0])

    def test_positive_drops_zero_rents(self):
        pts = [point("2023-01-01", 0), point("2024-01-01", 0), point("2025-01-01", 900)]
        self.assertEqual(fd.to_series(pts, monthly=False, positive=True), {"start": 2025, "values": [900.0]})

    def test_empty_series_is_none(self):
        self.assertIsNone(fd.to_series([point("2020-01-01", None, 1)], monthly=False))

    def test_series_end(self):
        self.assertEqual(fd.series_end({"start": 2017, "values": [1, 2, 3]}), 2019)
        self.assertEqual(fd.series_end({"start": "2025-11", "values": [1, 2, 3]}), "2026-01")
        self.assertEqual(fd.series_end({"start": "2025-Q3", "values": [1, 2, 3]}), "2026-Q1")

    def test_quarterly_series_crosses_the_year_and_fills_gaps(self):
        pts = [point("2025-07-01", 1500), point("2026-01-01", 1550), point("2026-04-01", 1560)]
        self.assertEqual(fd.to_series(pts, monthly=False, quarterly=True),
                         {"start": "2025-Q3", "values": [1500.0, None, 1550.0, 1560.0]})

    def test_quarter_keys(self):
        self.assertEqual(fd.period_key("2026-01-01", False, quarterly=True), "2026-Q1")
        self.assertEqual(fd.period_key("2026-10-01", False, quarterly=True), "2026-Q4")

    def test_use_with_caution_is_a_gap_only_when_asked(self):
        pts = [point("2025-01-01", 1400), point("2025-04-01", 1900, 7), point("2025-07-01", 1450)]
        self.assertEqual(fd.to_series(pts, monthly=False, quarterly=True)["values"], [1400.0, 1900.0, 1450.0])
        self.assertEqual(fd.to_series(pts, monthly=False, quarterly=True, caution_as_gap=True)["values"], [1400.0, None, 1450.0])


class GeographyTests(unittest.TestCase):
    def test_split_names(self):
        self.assertEqual(fd.split_geo_name("Toronto, Ontario"), ("Toronto", "ON"))
        self.assertEqual(fd.split_geo_name("Toronto (CMA), Ontario"), ("Toronto", "ON"))
        self.assertEqual(fd.split_geo_name("Ottawa-Gatineau, Ontario/Quebec"), ("Ottawa-Gatineau", "ON"))
        self.assertEqual(fd.split_geo_name("Ottawa-Gatineau, combined Ontario/Quebec"), ("Ottawa-Gatineau", "ON"))
        self.assertEqual(fd.split_geo_name("Drummondville, Québec "), ("Drummondville", "QC"))
        self.assertEqual(fd.split_geo_name("Canada"), ("Canada", None))

    def test_codes_are_padded_the_same_way(self):
        self.assertEqual(fd.geo_code({"classificationCode": "1"}), "001")
        self.assertEqual(fd.geo_code({"classificationCode": "001"}), "001")
        self.assertEqual(fd.geo_code({"classificationCode": "35505"}), "35505")
        self.assertIsNone(fd.geo_code({"classificationCode": None}))

    def test_slugs(self):
        self.assertEqual(fd.slug("St. John's"), "st-johns")
        self.assertEqual(fd.slug("Trois-Rivières"), "trois-rivieres")
        self.assertEqual(fd.slug("Kitchener-Cambridge-Waterloo"), "kitchener-cambridge-waterloo")

    def test_coordinates_have_ten_parts(self):
        self.assertEqual(fd.coord(125, 3, 2), "125.3.2.0.0.0.0.0.0.0")
        self.assertEqual(fd._short("1.2"), "1.2.0.0.0.0.0.0.0.0")


class MemberLookupTests(unittest.TestCase):
    META = {"productId": 1, "dimension": [{"member": [{"memberNameEn": "Geo", "memberId": 1}]},
                                          {"member": [{"memberNameEn": "Rent ", "memberId": 7}]}]}

    def test_finds_members_by_name(self):
        self.assertEqual(fd.member_ids(self.META, 2, {"rent": "Rent"}), {"rent": 7})

    def test_missing_member_fails_loudly(self):
        with self.assertRaises(RuntimeError):
            fd.member_ids(self.META, 2, {"x": "Not there"})


if __name__ == "__main__":
    unittest.main()
