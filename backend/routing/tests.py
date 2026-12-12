
from django.test import SimpleTestCase

from .views import (
    classify_wind,
    classify_rain,
    classify_snow,
    assess_checkpoint_risk,
    calculate_route_risk,
    recommend_safest_route,
)


class WeatherClassificationTests(SimpleTestCase):

    def test_wind_thresholds(self):
        self.assertEqual(classify_wind(24.9), "LOW")
        self.assertEqual(classify_wind(25), "MODERATE")
        self.assertEqual(classify_wind(35), "HIGH")
        self.assertEqual(classify_wind(45), "SEVERE")
        self.assertEqual(classify_wind(54.9), "SEVERE")
        self.assertEqual(classify_wind(55), "NO_TRAVEL")

    def test_rain_thresholds(self):
        self.assertEqual(classify_rain(0.09), "LOW")
        self.assertEqual(classify_rain(0.10), "MODERATE")
        self.assertEqual(classify_rain(0.25), "HIGH")
        self.assertEqual(classify_rain(0.50), "SEVERE")
        self.assertEqual(classify_rain(1.00), "SEVERE")
        self.assertEqual(classify_rain(1.01), "NO_TRAVEL")

    def test_snow_thresholds(self):
        self.assertEqual(classify_snow(0.49), "LOW")
        self.assertEqual(classify_snow(0.50), "MODERATE")
        self.assertEqual(classify_snow(1.00), "HIGH")
        self.assertEqual(classify_snow(2.00), "SEVERE")
        self.assertEqual(classify_snow(3.00), "SEVERE")
        self.assertEqual(classify_snow(3.01), "NO_TRAVEL")


class LoadSafetyTests(SimpleTestCase):

    def test_wind_55_mph_is_no_travel_for_any_load(self):
        weather = {
            "wind_mph": 55,
            "rain_inches_per_hour": 0,
            "snow_inches_per_hour": 0,
        }

        result = assess_checkpoint_risk(weather, 1000)

        self.assertEqual(result["risk_level"], "NO_TRAVEL")

    def test_heavy_load_above_30000_with_45_mph_wind(self):
        weather = {
            "wind_mph": 45,
            "rain_inches_per_hour": 0,
            "snow_inches_per_hour": 0,
        }

        result = assess_checkpoint_risk(weather, 30001)

        self.assertEqual(result["risk_level"], "NO_TRAVEL")

    def test_exactly_30000_load_does_not_trigger_no_travel_rule(self):
        weather = {
            "wind_mph": 45,
            "rain_inches_per_hour": 0,
            "snow_inches_per_hour": 0,
        }

        result = assess_checkpoint_risk(weather, 30000)

        self.assertEqual(result["risk_level"], "SEVERE")

    def test_heavy_load_above_40000_with_35_mph_wind(self):
        weather = {
            "wind_mph": 35,
            "rain_inches_per_hour": 0,
            "snow_inches_per_hour": 0,
        }

        result = assess_checkpoint_risk(weather, 40001)

        self.assertEqual(result["risk_level"], "SEVERE")

    def test_exactly_40000_load_does_not_trigger_load_severe_rule(self):
        weather = {
            "wind_mph": 35,
            "rain_inches_per_hour": 0,
            "snow_inches_per_hour": 0,
        }

        result = assess_checkpoint_risk(weather, 40000)

        self.assertEqual(result["risk_level"], "HIGH")


class RouteRiskTests(SimpleTestCase):

    def test_route_risk_distance_breakdown(self):
        checkpoints = [
            {
                "segment_miles": 10,
                "risk_level": "LOW",
                "risk_score": 0,
            },
            {
                "segment_miles": 20,
                "risk_level": "MODERATE",
                "risk_score": 1,
            },
            {
                "segment_miles": 30,
                "risk_level": "HIGH",
                "risk_score": 2,
            },
            {
                "segment_miles": 40,
                "risk_level": "SEVERE",
                "risk_score": 3,
            },
            {
                "segment_miles": 50,
                "risk_level": "NO_TRAVEL",
                "risk_score": 4,
            },
        ]

        result = calculate_route_risk(checkpoints)

        self.assertEqual(result["low_miles"], 10)
        self.assertEqual(result["moderate_miles"], 20)
        self.assertEqual(result["high_miles"], 30)
        self.assertEqual(result["severe_miles"], 40)
        self.assertEqual(result["no_travel_miles"], 50)
        self.assertEqual(result["assessed_miles"], 150)
        self.assertEqual(result["overall_risk"], "NO_TRAVEL")

    def test_unknown_weather_is_not_counted_as_assessed_distance(self):
        checkpoints = [
            {
                "segment_miles": 20,
                "risk_level": "UNKNOWN",
                "risk_score": None,
            },
            {
                "segment_miles": 30,
                "risk_level": "LOW",
                "risk_score": 0,
            },
        ]

        result = calculate_route_risk(checkpoints)

        self.assertEqual(result["assessed_miles"], 30)
        self.assertEqual(result["low_miles"], 30)
        self.assertEqual(result["overall_risk"], "LOW")


class RouteRecommendationTests(SimpleTestCase):

    def make_route(self, severe, high, average, duration, no_travel=0):
        return {
            "duration_seconds": duration,
            "weather_status": "available",
            "risk_summary": {
                "severe_miles": severe,
                "high_miles": high,
                "average_risk_score": average,
                "no_travel_miles": no_travel,
            },
        }

    def test_recommends_route_with_fewer_severe_miles(self):
        routes = [
            self.make_route(10, 0, 0.5, 1000),
            self.make_route(0, 5, 0.8, 2000),
        ]

        self.assertEqual(recommend_safest_route(routes), 1)

    def test_route_with_no_travel_distance_is_not_recommended(self):
        routes = [
            self.make_route(0, 0, 0, 1000, no_travel=10),
            self.make_route(0, 5, 0.5, 2000),
        ]

        self.assertEqual(recommend_safest_route(routes), 1)

    def test_shorter_time_breaks_final_tie(self):
        routes = [
            self.make_route(0, 0, 0.5, 2000),
            self.make_route(0, 0, 0.5, 1000),
        ]

        self.assertEqual(recommend_safest_route(routes), 1)

    def test_no_eligible_route_returns_none(self):
        routes = [
            self.make_route(0, 0, 0, 1000, no_travel=10),
        ]

        self.assertIsNone(recommend_safest_route(routes))
