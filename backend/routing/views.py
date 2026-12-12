
import json
import os
import math
from pathlib import Path
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo

import requests
from dotenv import load_dotenv

from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET


# =========================================
# CONFIGURATION
# =========================================

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

HEIGIT_BASE_URL = "https://api.heigit.org"
WEATHER_URL = "https://api.open-meteo.com/v1/forecast"

# The frontend datetime-local input is interpreted as Indian local time.
DEFAULT_TIMEZONE = ZoneInfo("Asia/Kolkata")

RISK_SCORE = {
    "LOW": 0,
    "MODERATE": 1,
    "HIGH": 2,
    "SEVERE": 3,
    "NO_TRAVEL": 4
}


# =========================================
# BASIC API
# =========================================

@require_GET
def api_status(request):
    return JsonResponse({
        "status": "success",
        "message": "RouteWise backend is running"
    })


def get_api_key():
    api_key = os.getenv("HEIGIT_API_KEY", "").strip()

    if not api_key or api_key.lower() == "hidden":
        raise ValueError(
            "A valid HEIGIT_API_KEY is missing. "
            "Check backend/.env."
        )

    return api_key


# =========================================
# HEIGIT REQUEST HELPER
# =========================================

def make_api_request(stage, method, url, api_key, **kwargs):

    headers = kwargs.pop("headers", {}).copy()

    headers.update({
        "Authorization": api_key
    })

    headers.setdefault("Accept", "application/json")

    try:
        response = requests.request(
            method=method,
            url=url,
            headers=headers,
            timeout=60,
            **kwargs
        )

        response.raise_for_status()
        return response.json()

    except requests.exceptions.HTTPError:
        try:
            details = response.json()
        except ValueError:
            details = response.text[:1500]

        raise RuntimeError(
            f"{stage} failed with HTTP {response.status_code}. "
            f"HeiGIT response: {details}"
        )

    except requests.exceptions.Timeout:
        raise RuntimeError(
            f"{stage} timed out while contacting HeiGIT."
        )

    except requests.exceptions.RequestException as error:
        raise RuntimeError(
            f"{stage} connection failed: {str(error)}"
        )


# =========================================
# GEOCODING
# =========================================

def geocode_location(location, api_key):

    url = f"{HEIGIT_BASE_URL}/pelias/v1/search"

    data = make_api_request(
        stage=f"Geocoding '{location}'",
        method="GET",
        url=url,
        api_key=api_key,
        params={
            "text": location,
            "size": 1
        }
    )

    features = data.get("features", [])

    if not features:
        raise ValueError(
            f"Location not found: {location}. "
            "Use a more specific city or address."
        )

    feature = features[0]

    coordinates = feature.get(
        "geometry", {}
    ).get("coordinates", [])

    if len(coordinates) < 2:
        raise ValueError(
            f"Invalid coordinates for {location}."
        )

    return {
        "coordinates": coordinates,
        "label": feature.get(
            "properties", {}
        ).get("label", location)
    }


# =========================================
# DATE AND TIME HELPERS
# =========================================

def parse_departure(value):
    try:
        departure = datetime.fromisoformat(
            value.replace("Z", "+00:00")
        )
    except (ValueError, AttributeError):
        raise ValueError(
            "Invalid departure date and time."
        )

    if departure.tzinfo is None:
        departure = departure.replace(
            tzinfo=DEFAULT_TIMEZONE
        )

    return departure.astimezone(timezone.utc)


def iso_utc(value):
    return value.astimezone(timezone.utc).isoformat()


# =========================================
# GEOGRAPHIC DISTANCE
# =========================================

def haversine_miles(point_a, point_b):
    """
    Points are [longitude, latitude].
    """

    lon1, lat1 = map(math.radians, point_a)
    lon2, lat2 = map(math.radians, point_b)

    dlon = lon2 - lon1
    dlat = lat2 - lat1

    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(lat1)
        * math.cos(lat2)
        * math.sin(dlon / 2) ** 2
    )

    return (
        3958.7613
        * 2
        * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    )


def interpolate_point(start, end, fraction):
    """
    Linear interpolation of longitude and latitude.
    """

    return [
        start[0] + (end[0] - start[0]) * fraction,
        start[1] + (end[1] - start[1]) * fraction
    ]


# =========================================
# ROUTE CHECKPOINT GENERATION
# =========================================

def get_line_coordinates(geometry):

    if not geometry:
        raise ValueError("Route geometry is missing.")

    geometry_type = geometry.get("type")
    coordinates = geometry.get("coordinates", [])

    if geometry_type == "LineString":
        return coordinates

    if geometry_type == "MultiLineString":
        result = []

        for line in coordinates:
            if not line:
                continue

            if result and result[-1] == line[0]:
                result.extend(line[1:])
            else:
                result.extend(line)

        return result

    raise ValueError(
        f"Unsupported route geometry: {geometry_type}"
    )


def build_checkpoints(geometry, interval_miles, duration_seconds):

    coordinates = get_line_coordinates(geometry)

    if len(coordinates) < 2:
        raise ValueError(
            "Route geometry does not contain enough coordinates."
        )

    segments = []
    total_miles = 0.0

    for index in range(len(coordinates) - 1):

        start = coordinates[index]
        end = coordinates[index + 1]

        distance = haversine_miles(start, end)

        if distance <= 0:
            continue

        segments.append({
            "start": start,
            "end": end,
            "length": distance,
            "start_distance": total_miles
        })

        total_miles += distance

    if total_miles <= 0:
        raise ValueError(
            "Could not calculate route geometry distance."
        )

    distances = []
    current = 0.0

    while current < total_miles:
        distances.append(current)
        current += interval_miles

    # Always include the destination.
    distances.append(total_miles)

    checkpoints = []

    for index, distance in enumerate(distances):

        segment = next(
            (
                item for item in segments
                if (
                    distance <=
                    item["start_distance"] + item["length"]
                    + 0.000001
                )
            ),
            segments[-1]
        )

        fraction = (
            (distance - segment["start_distance"])
            / segment["length"]
        )

        fraction = max(0, min(1, fraction))

        point = interpolate_point(
            segment["start"],
            segment["end"],
            fraction
        )

        # ETA is proportional to distance along the route.
        elapsed_seconds = (
            duration_seconds * distance / total_miles
        )

        # Each checkpoint represents the following segment.
        if index < len(distances) - 1:
            segment_miles = (
                distances[index + 1] - distance
            )
        else:
            segment_miles = 0.0

        checkpoints.append({
            "checkpoint_number": index + 1,
            "distance_from_start_miles": round(
                distance, 2
            ),
            "segment_miles": round(
                segment_miles, 2
            ),
            "longitude": round(point[0], 6),
            "latitude": round(point[1], 6),
            "elapsed_seconds": elapsed_seconds
        })

    return checkpoints, total_miles


# =========================================
# WEATHER API
# =========================================

def fetch_weather_for_checkpoints(checkpoints, departure):

    if not checkpoints:
        return []

    # Request one forecast for all checkpoint coordinates.
    latitudes = ",".join(
        str(item["latitude"]) for item in checkpoints
    )

    longitudes = ",".join(
        str(item["longitude"]) for item in checkpoints
    )

    arrival_times = [
        departure + timedelta(
            seconds=item["elapsed_seconds"]
        )
        for item in checkpoints
    ]

    first_date = min(arrival_times).date()
    last_date = max(arrival_times).date()

    today = datetime.now(timezone.utc).date()

    # Open-Meteo standard forecast provides up to 16 days.
    if (
        first_date < today
        or last_date > today + timedelta(days=16)
    ):
        raise RuntimeError(
            "The trip falls outside the available 16-day "
            "weather forecast window."
        )

    params = {
        "latitude": latitudes,
        "longitude": longitudes,
        "hourly": (
            "temperature_2m,"
            "wind_speed_10m,"
            "rain,"
            "snowfall"
        ),
        "start_date": first_date.isoformat(),
        "end_date": last_date.isoformat(),
        "timezone": "UTC",
        "timeformat": "unixtime",
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch"
    }

    try:
        response = requests.get(
            WEATHER_URL,
            params=params,
            timeout=60
        )

        response.raise_for_status()
        result = response.json()

    except requests.exceptions.RequestException as error:
        raise RuntimeError(
            f"Weather service connection failed: {str(error)}"
        )

    # Multiple coordinates return multiple result objects.
    if isinstance(result, dict):
        weather_locations = [result]
    elif isinstance(result, list):
        weather_locations = result
    else:
        raise RuntimeError(
            "Weather service returned an unexpected response."
        )

    if len(weather_locations) != len(checkpoints):
        raise RuntimeError(
            "Weather response does not match checkpoint count."
        )

    weather_results = []

    for index, checkpoint in enumerate(checkpoints):

        location_data = weather_locations[index]
        hourly = location_data.get("hourly", {})

        times = hourly.get("time", [])

        if not times:
            raise RuntimeError(
                "Weather forecast has no hourly time data."
            )

        target_timestamp = arrival_times[index].timestamp()

        nearest_index = min(
            range(len(times)),
            key=lambda i: abs(
                float(times[i]) - target_timestamp
            )
        )

        # Reject forecasts too far from the estimated arrival.
        time_difference = abs(
            float(times[nearest_index]) - target_timestamp
        )

        if time_difference > 3600:
            raise RuntimeError(
                "No hourly weather forecast is available "
                "near a checkpoint arrival time."
            )

        def get_hourly_value(key):
            values = hourly.get(key, [])

            if nearest_index >= len(values):
                return None

            value = values[nearest_index]

            return (
                float(value)
                if value is not None
                else None
            )

        wind = get_hourly_value("wind_speed_10m")
        rain = get_hourly_value("rain")
        snow_cm = get_hourly_value("snowfall")

        weather_results.append({
            "forecast_time": datetime.fromtimestamp(
                float(times[nearest_index]),
                tz=timezone.utc
            ).isoformat(),
            "temperature_c": get_hourly_value(
                "temperature_2m"
            ),
            "wind_mph": wind,
            "rain_inches_per_hour": rain,
            "snow_inches_per_hour": (
                snow_cm / 2.54
                if snow_cm is not None
                else None
            )
        })

    return weather_results


# =========================================
# WEATHER RISK CLASSIFICATION
# =========================================

def classify_wind(wind):

    if wind is None:
        return "UNKNOWN"

    if wind < 25:
        return "LOW"
    if wind < 35:
        return "MODERATE"
    if wind < 45:
        return "HIGH"
    if wind < 55:
        return "SEVERE"

    return "NO_TRAVEL"


def classify_rain(rain):

    if rain is None:
        return "UNKNOWN"

    if rain < 0.10:
        return "LOW"
    if rain < 0.25:
        return "MODERATE"
    if rain < 0.50:
        return "HIGH"
    if rain <= 1.00:
        return "SEVERE"

    return "NO_TRAVEL"


def classify_snow(snow):

    if snow is None:
        return "UNKNOWN"

    if snow < 0.5:
        return "LOW"
    if snow < 1.0:
        return "MODERATE"
    if snow < 2.0:
        return "HIGH"
    if snow <= 3.0:
        return "SEVERE"

    return "NO_TRAVEL"


def assess_checkpoint_risk(weather, load_weight):

    wind_risk = classify_wind(
        weather.get("wind_mph")
    )

    rain_risk = classify_rain(
        weather.get("rain_inches_per_hour")
    )

    snow_risk = classify_snow(
        weather.get("snow_inches_per_hour")
    )

    risks = [
        wind_risk,
        rain_risk,
        snow_risk
    ]

    known_risks = [
        risk for risk in risks
        if risk != "UNKNOWN"
    ]

    if not known_risks:
        return {
            "risk_level": "UNKNOWN",
            "risk_score": None,
            "risk_reasons": [
                "Weather data is unavailable."
            ],
            "wind_risk": wind_risk,
            "rain_risk": rain_risk,
            "snow_risk": snow_risk
        }

    risk_level = max(
        known_risks,
        key=lambda risk: RISK_SCORE[risk]
    )

    reasons = []

    wind = weather.get("wind_mph")

    # Load-based safety rules from the assignment.
    if wind is not None:

        if wind >= 55:
            risk_level = "NO_TRAVEL"
            reasons.append(
                "Wind speed is 55 mph or higher."
            )

        elif 45 <= wind < 55 and load_weight > 30000:
            risk_level = "NO_TRAVEL"
            reasons.append(
                "Wind is 45-54 mph and truck load "
                "exceeds 30,000 lb."
            )

        elif 35 <= wind < 45 and load_weight > 40000:
            if RISK_SCORE[risk_level] < RISK_SCORE["SEVERE"]:
                risk_level = "SEVERE"

            reasons.append(
                "Wind is 35-44 mph and truck load "
                "exceeds 40,000 lb."
            )

    for name, risk in [
        ("Wind", wind_risk),
        ("Rain", rain_risk),
        ("Snow", snow_risk)
    ]:
        if risk in ["HIGH", "SEVERE", "NO_TRAVEL"]:
            reasons.append(
                f"{name} conditions are {risk.lower().replace('_', ' ')}."
            )

    if not reasons:
        reasons.append(
            "Weather conditions are within the lower risk ranges."
        )

    return {
        "risk_level": risk_level,
        "risk_score": RISK_SCORE[risk_level],
        "risk_reasons": reasons,
        "wind_risk": wind_risk,
        "rain_risk": rain_risk,
        "snow_risk": snow_risk
    }


# =========================================
# ROUTE RISK SUMMARY
# =========================================

def calculate_route_risk(checkpoints):

    severe_miles = 0.0
    high_miles = 0.0
    moderate_miles = 0.0
    low_miles = 0.0
    no_travel_miles = 0.0

    weighted_score = 0.0
    assessed_miles = 0.0

    for checkpoint in checkpoints:

        segment_miles = checkpoint["segment_miles"]
        risk_level = checkpoint["risk_level"]

        if segment_miles <= 0:
            continue

        if risk_level == "UNKNOWN":
            continue

        assessed_miles += segment_miles
        weighted_score += (
            checkpoint["risk_score"] * segment_miles
        )

        if risk_level == "NO_TRAVEL":
            no_travel_miles += segment_miles

        elif risk_level == "SEVERE":
            severe_miles += segment_miles

        elif risk_level == "HIGH":
            high_miles += segment_miles

        elif risk_level == "MODERATE":
            moderate_miles += segment_miles

        elif risk_level == "LOW":
            low_miles += segment_miles

    average_risk = (
        weighted_score / assessed_miles
        if assessed_miles > 0
        else None
    )

    if no_travel_miles > 0:
        overall_risk = "NO_TRAVEL"
    elif severe_miles > 0:
        overall_risk = "SEVERE"
    elif high_miles > 0:
        overall_risk = "HIGH"
    elif moderate_miles > 0:
        overall_risk = "MODERATE"
    elif low_miles > 0:
        overall_risk = "LOW"
    else:
        overall_risk = "UNKNOWN"

    return {
        "overall_risk": overall_risk,
        "severe_miles": round(severe_miles, 2),
        "high_miles": round(high_miles, 2),
        "moderate_miles": round(moderate_miles, 2),
        "low_miles": round(low_miles, 2),
        "no_travel_miles": round(no_travel_miles, 2),
        "average_risk_score": (
            round(average_risk, 2)
            if average_risk is not None
            else None
        ),
        "assessed_miles": round(assessed_miles, 2)
    }


# =========================================
# PROCESS WEATHER FOR ONE ROUTE
# =========================================

def process_route_weather(
    route,
    departure,
    interval,
    load_weight
):

    checkpoints, geometry_distance = build_checkpoints(
        route["geometry"],
        interval,
        route["duration_seconds"]
    )

    weather_results = fetch_weather_for_checkpoints(
        checkpoints,
        departure
    )

    for checkpoint, weather in zip(
        checkpoints,
        weather_results
    ):

        checkpoint["estimated_arrival_utc"] = iso_utc(
            departure + timedelta(
                seconds=checkpoint["elapsed_seconds"]
            )
        )

        checkpoint["weather"] = weather

        risk = assess_checkpoint_risk(
            weather,
            load_weight
        )

        checkpoint.update(risk)

    risk_summary = calculate_route_risk(checkpoints)

    route["checkpoints"] = checkpoints
    route["risk_summary"] = risk_summary
    route["risk_level"] = risk_summary["overall_risk"]
    route["geometry_distance_miles"] = round(
        geometry_distance, 2
    )
    route["weather_status"] = "available"

    return route


# =========================================
# ROUTE RECOMMENDATION
# =========================================

def recommend_safest_route(routes):

    eligible = [
        (index, route)
        for index, route in enumerate(routes)
        if (
            route.get("weather_status") == "available"
            and route.get("risk_summary", {}).get(
                "no_travel_miles", 0
            ) == 0
            and route.get("risk_summary", {}).get(
                "average_risk_score"
            ) is not None
        )
    ]

    if not eligible:
        return None

    # Assignment preference:
    # 1. Fewest severe miles
    # 2. Fewest high-risk miles
    # 3. Lowest average risk
    # 4. Shortest travel time

    eligible.sort(
        key=lambda item: (
            item[1]["risk_summary"]["severe_miles"],
            item[1]["risk_summary"]["high_miles"],
            item[1]["risk_summary"]["average_risk_score"],
            item[1]["duration_seconds"]
        )
    )

    return eligible[0][0]


# =========================================
# MAIN ROUTE API
# =========================================

@csrf_exempt
def calculate_routes(request):

    if request.method != "POST":
        return JsonResponse({
            "error": "Only POST requests are allowed."
        }, status=405)

    try:

        # 1. Read request
        try:
            data = json.loads(request.body)
        except json.JSONDecodeError:
            return JsonResponse({
                "error": "Invalid JSON request."
            }, status=400)

        origin = str(data.get("origin", "")).strip()
        destination = str(data.get("destination", "")).strip()

        departure_value = data.get("departure")

        try:
            load_weight = float(
                data.get("load_weight_lb", 0)
            )

            interval = int(
                data.get("checkpoint_interval_miles", 25)
            )

        except (TypeError, ValueError):
            return JsonResponse({
                "error": "Invalid load weight or checkpoint interval."
            }, status=400)

        # 2. Validate inputs
        if not origin or not destination:
            return JsonResponse({
                "error": "Origin and destination are required."
            }, status=400)

        if origin.casefold() == destination.casefold():
            return JsonResponse({
                "error": "Origin and destination cannot be the same."
            }, status=400)

        if not departure_value:
            return JsonResponse({
                "error": "Departure date and time are required."
            }, status=400)

        if not math.isfinite(load_weight) or load_weight <= 0:
            return JsonResponse({
                "error": "Load weight must be greater than zero."
            }, status=400)

        if interval not in [10, 25, 50]:
            return JsonResponse({
                "error": "Choose a 10, 25 or 50 mile interval."
            }, status=400)

        departure = parse_departure(departure_value)

        if departure < datetime.now(timezone.utc):
            return JsonResponse({
                "error": "Departure must be in the future."
            }, status=400)

        # 3. Get API key
        api_key = get_api_key()

        # 4. Geocode origin
        origin_data = geocode_location(
            origin,
            api_key
        )

        # 5. Geocode destination
        destination_data = geocode_location(
            destination,
            api_key
        )

        # 6. Request genuinely different truck routes.
        routing_url = (
            f"{HEIGIT_BASE_URL}/openrouteservice/v2/"
            "directions/driving-hgv/geojson"
        )

        coordinates = [
            origin_data["coordinates"],
            destination_data["coordinates"]
        ]

        route_headers = {
            "Content-Type": "application/json",
            "Accept": "application/geo+json"
        }

        # First request the three standard HGV routing preferences.
        # If they do not produce three unique routes, try additional
        # provider-supported HGV avoidance options. These are real
        # routing requests; no route geometry is fabricated.
        routing_candidates = [
            {
                "label": "FASTEST",
                "preference": "fastest",
                "options": None
            },
            {
                "label": "SHORTEST",
                "preference": "shortest",
                "options": None
            },
            {
                "label": "RECOMMENDED",
                "preference": "recommended",
                "options": None
            },
            {
                "label": "FASTEST WITHOUT TOLLWAYS",
                "preference": "fastest",
                "options": {"avoid_features": ["tollways"]}
            },
            {
                "label": "FASTEST WITHOUT HIGHWAYS",
                "preference": "fastest",
                "options": {"avoid_features": ["highways"]}
            },
            {
                "label": "SHORTEST WITHOUT TOLLWAYS",
                "preference": "shortest",
                "options": {"avoid_features": ["tollways"]}
            },
            {
                "label": "RECOMMENDED WITHOUT FERRIES AND TOLLWAYS",
                "preference": "recommended",
                "options": {"avoid_features": ["ferries", "tollways"]}
            }
        ]

        routes = []
        seen_geometries = set()
        route_generation_warnings = []
        route_generation_details = []
        routing_errors = []
        max_unique_routes = 3

        def geometry_signature(geometry):
            """Normalize geometry so minor coordinate precision changes
            do not cause the same road route to be counted twice.
            """
            coordinates_list = get_line_coordinates(geometry)
            if len(coordinates_list) < 2:
                return None

            # Sample the route at fixed proportional positions. This is
            # more tolerant of provider responses with different vertex
            # densities than comparing the raw GeoJSON string.
            sample_count = min(25, len(coordinates_list))
            sampled = []
            for sample_index in range(sample_count):
                position = round(
                    sample_index * (len(coordinates_list) - 1)
                    / max(sample_count - 1, 1)
                )
                point = coordinates_list[position]
                sampled.append((round(float(point[0]), 4), round(float(point[1]), 4)))

            return tuple(sampled)

        for candidate in routing_candidates:
            if len(routes) >= max_unique_routes:
                break

            route_label = candidate["label"]
            preference = candidate["preference"]
            preference_payload = {
                "coordinates": coordinates,
                "preference": preference,
                "instructions": False
            }

            if candidate["options"]:
                preference_payload["options"] = candidate["options"]

            try:
                route_data = make_api_request(
                    stage=f"{route_label.title()} HGV route calculation",
                    method="POST",
                    url=routing_url,
                    api_key=api_key,
                    headers=route_headers,
                    json=preference_payload
                )
            except RuntimeError as error:
                routing_errors.append(f"{route_label}: {str(error)}")
                route_generation_details.append({
                    "preference": preference,
                    "request_label": route_label,
                    "options": candidate["options"],
                    "status": "failed",
                    "reason": str(error)
                })
                route_generation_warnings.append(
                    f"The {route_label.lower()} route request could not be generated."
                )
                continue

            features = route_data.get("features", [])

            if not features:
                route_generation_details.append({
                    "preference": preference,
                    "request_label": route_label,
                    "options": candidate["options"],
                    "status": "no_route",
                    "reason": "Provider returned no route features."
                })
                continue

            for feature in features:
                if len(routes) >= max_unique_routes:
                    break

                geometry = feature.get("geometry")
                if not geometry or not geometry.get("coordinates"):
                    route_generation_details.append({
                        "preference": preference,
                        "request_label": route_label,
                        "status": "invalid_geometry",
                        "reason": "Provider returned a feature without route coordinates."
                    })
                    continue

                try:
                    signature = geometry_signature(geometry)
                except (TypeError, ValueError, KeyError):
                    signature = None

                if signature is None:
                    route_generation_details.append({
                        "preference": preference,
                        "request_label": route_label,
                        "status": "invalid_geometry",
                        "reason": "Provider returned unusable route coordinates."
                    })
                    continue

                if signature in seen_geometries:
                    route_generation_details.append({
                        "preference": preference,
                        "request_label": route_label,
                        "options": candidate["options"],
                        "status": "duplicate",
                        "reason": "Provider returned a route matching an existing route geometry."
                    })
                    continue

                properties = feature.get("properties", {})
                summary = properties.get("summary", {})
                distance_meters = summary.get("distance")
                duration_seconds = summary.get("duration")

                if distance_meters is None or duration_seconds is None:
                    route_generation_details.append({
                        "preference": preference,
                        "request_label": route_label,
                        "status": "invalid_summary",
                        "reason": "Route feature is missing distance or duration."
                    })
                    continue

                try:
                    distance_meters = float(distance_meters)
                    duration_seconds = float(duration_seconds)
                except (TypeError, ValueError):
                    route_generation_details.append({
                        "preference": preference,
                        "request_label": route_label,
                        "status": "invalid_summary",
                        "reason": "Route distance or duration is not numeric."
                    })
                    continue

                if distance_meters <= 0 or duration_seconds <= 0:
                    route_generation_details.append({
                        "preference": preference,
                        "request_label": route_label,
                        "status": "invalid_summary",
                        "reason": "Route distance and duration must be positive."
                    })
                    continue

                seen_geometries.add(signature)

                route_number = len(routes) + 1
                distance_miles = round(distance_meters / 1609.344, 2)
                route_name = (
                    "Fastest Route" if route_label == "FASTEST"
                    else "Shortest Route" if route_label == "SHORTEST"
                    else "Recommended Route" if route_label == "RECOMMENDED"
                    else f"Alternative {route_number}"
                )

                routes.append({
                    "id": route_number,
                    "name": route_name,
                    "route_preference": preference,
                    "route_strategy": route_label,
                    "distance_miles": distance_miles,
                    "duration_seconds": round(duration_seconds, 2),
                    "duration_minutes": round(duration_seconds / 60, 2),
                    "geometry": geometry,
                    "bbox": feature.get("bbox")
                })

                route_generation_details.append({
                    "preference": preference,
                    "request_label": route_label,
                    "options": candidate["options"],
                    "status": "generated",
                    "route_id": route_number,
                    "distance_miles": distance_miles
                })

        if not routes:
            detail = " | ".join(routing_errors) or "No route was returned."
            raise RuntimeError(
                f"HeiGIT could not calculate a truck route. {detail}"
            )

        if len(routes) < max_unique_routes:
            route_generation_warnings.append(
                f"HeiGIT returned {len(routes)} unique route(s) after trying "
                "the available HGV routing preferences and avoidance options. "
                "No duplicate or artificial routes were added."
            )

        # 8. Weather checkpoints and risk assessment
        weather_warnings = []

        for route in routes:

            try:
                process_route_weather(
                    route,
                    departure,
                    interval,
                    load_weight
                )

            except (RuntimeError, ValueError) as error:

                # Keep route results available even if
                # weather data cannot be retrieved.
                route["weather_status"] = "unavailable"
                route["weather_error"] = str(error)
                route["checkpoints"] = []
                route["risk_level"] = "UNKNOWN"
                route["risk_summary"] = {
                    "overall_risk": "UNKNOWN",
                    "severe_miles": None,
                    "high_miles": None,
                    "moderate_miles": None,
                    "low_miles": None,
                    "no_travel_miles": None,
                    "average_risk_score": None,
                    "assessed_miles": 0
                }

                weather_warnings.append({
                    "route_id": route["id"],
                    "message": str(error)
                })

        # 9. Select safest eligible route
        recommendation_index = recommend_safest_route(
            routes
        )

        if recommendation_index is not None:

            routes[recommendation_index]["recommended"] = True

            recommendation_message = (
                "Selected using severe-risk miles, "
                "high-risk miles, average risk and travel time."
            )

        else:

            recommendation_message = (
                "No safe route recommendation is available. "
                "Weather may be unavailable or all routes "
                "contain No Travel conditions."
            )

        # 10. Final response
        return JsonResponse({
            "status": "success",

            "origin": origin_data,
            "destination": destination_data,

            "departure": departure,
            "departure_utc": iso_utc(departure),

            "load_weight_lb": load_weight,
            "checkpoint_interval_miles": interval,

            "routes_count": len(routes),
            "routes": routes,

            "recommended_route_index": recommendation_index,
            "recommendation_message": recommendation_message,

            "weather_warnings": weather_warnings,
            "route_generation_warnings": route_generation_warnings,
            "route_generation_details": route_generation_details,

            "weather_provider": "Open-Meteo",
            "weather_forecast_status": (
                "available"
                if not weather_warnings
                else "partially_unavailable"
            )
        })

    except ValueError as error:
        return JsonResponse({
            "error": str(error)
        }, status=400)

    except RuntimeError as error:
        print(f"ROUTEWISE API ERROR: {error}")

        return JsonResponse({
            "error": str(error)
        }, status=502)

    except Exception as error:
        print(f"UNEXPECTED BACKEND ERROR: {error}")

        return JsonResponse({
            "error": "Unexpected backend error.",
            "details": str(error)
        }, status=500)
