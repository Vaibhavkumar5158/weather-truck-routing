
import { Fragment, useEffect, useMemo } from 'react'
import L from 'leaflet'
import {
  CircleMarker,
  GeoJSON,
  MapContainer,
  Popup,
  TileLayer,
  useMap
} from 'react-leaflet'

import 'leaflet/dist/leaflet.css'

const DEFAULT_CENTER = [22.9734, 78.6569]

// Convert GeoJSON coordinates [longitude, latitude]
// into Leaflet coordinates [latitude, longitude].
function toLatLng(coordinates) {
  if (
    !Array.isArray(coordinates) ||
    coordinates.length < 2 ||
    !Number.isFinite(Number(coordinates[0])) ||
    !Number.isFinite(Number(coordinates[1]))
  ) {
    return null
  }

  return [Number(coordinates[1]), Number(coordinates[0])]
}

function getFeature(route) {
  if (!route?.geometry?.type || !route?.geometry?.coordinates) {
    return null
  }

  return {
    type: 'Feature',
    properties: { name: route.name || 'Route' },
    geometry: route.geometry
  }
}

function normalizeRisk(risk) {
  return String(risk || 'UNKNOWN')
    .toUpperCase()
    .replace(/[\s-]+/g, '_')
}

// Each risk category has a separate visual intensity.
function getRiskStyle(risk) {
  switch (normalizeRisk(risk)) {
    case 'LOW':
      return {
        color: '#2eaa78',
        outerRadius: 20,
        middleRadius: 12,
        markerRadius: 6,
        outerOpacity: 0.16,
        middleOpacity: 0.28
      }

    case 'MODERATE':
      return {
        color: '#d5ad35',
        outerRadius: 25,
        middleRadius: 15,
        markerRadius: 7,
        outerOpacity: 0.22,
        middleOpacity: 0.36
      }

    case 'HIGH':
      return {
        color: '#e58b3a',
        outerRadius: 31,
        middleRadius: 19,
        markerRadius: 8,
        outerOpacity: 0.30,
        middleOpacity: 0.46
      }

    case 'SEVERE':
      return {
        color: '#d94f4f',
        outerRadius: 37,
        middleRadius: 23,
        markerRadius: 9,
        outerOpacity: 0.38,
        middleOpacity: 0.55
      }

    case 'NO_TRAVEL':
      return {
        color: '#7d2635',
        outerRadius: 43,
        middleRadius: 27,
        markerRadius: 10,
        outerOpacity: 0.46,
        middleOpacity: 0.68
      }

    default:
      return {
        color: '#8b929c',
        outerRadius: 20,
        middleRadius: 12,
        markerRadius: 6,
        outerOpacity: 0.15,
        middleOpacity: 0.25
      }
  }
}

function FitMapToRoutes({
  features,
  originPosition,
  destinationPosition
}) {
  const map = useMap()

  useEffect(() => {
    const boundsGroup = L.featureGroup()

    features.forEach(feature => {
      if (!feature) return

      const layer = L.geoJSON(feature)

      layer.eachLayer(child => {
        boundsGroup.addLayer(child)
      })
    })

    if (originPosition) {
      boundsGroup.addLayer(L.marker(originPosition))
    }

    if (destinationPosition) {
      boundsGroup.addLayer(L.marker(destinationPosition))
    }

    if (boundsGroup.getLayers().length > 0) {
      const bounds = boundsGroup.getBounds()

      if (bounds.isValid()) {
        map.fitBounds(bounds.pad(0.12), {
          maxZoom: 12,
          animate: true
        })
      }
    }
  }, [features, originPosition, destinationPosition, map])

  return null
}

export default function RouteMap({
  routes = [],
  origin,
  destination,
  recommendedRouteIndex = 0,
  selectedRouteIndex = 0,
  onSelectRoute = () => {},
  checkpoints = [],
  forecastHour = 48
}) {
  const features = useMemo(
    () => routes.map(getFeature),
    [routes]
  )

  const originPosition = useMemo(
    () => toLatLng(origin?.coordinates),
    [origin]
  )

  const destinationPosition = useMemo(
    () => toLatLng(destination?.coordinates),
    [destination]
  )

  const routeEntries = routes
    .map((route, index) => ({
      route,
      index,
      feature: features[index]
    }))
    .filter(entry => Boolean(entry.feature))


// TEMPORARY: enable this only while visually testing the five heatmap colors.
// Turn it off after verification so the map uses real backend risk levels.
const ENABLE_HEATMAP_TEST = false

const testRiskByIndex = {
  0: 'LOW',
  3: 'MODERATE',
  6: 'HIGH',
  9: 'SEVERE',
  12: 'NO_TRAVEL'
}

// Spread the five test categories along the route at real checkpoint locations.
const checkpointsForMap = ENABLE_HEATMAP_TEST
  ? checkpoints.map((point, index) => ({
      ...point,
      risk_level: testRiskByIndex[index] ?? point.risk_level
    }))
  : checkpoints

const visibleCheckpoints = checkpointsForMap.filter(point => {
  const elapsedHours = Number(point.elapsed_seconds || 0) / 3600

  return (
    Number.isFinite(elapsedHours) &&
    elapsedHours <= forecastHour
  )
})

  return (
    <MapContainer
      className="route-leaflet-map"
      center={originPosition || DEFAULT_CENTER}
      zoom={originPosition ? 7 : 5}
      scrollWheelZoom
      preferCanvas
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      <FitMapToRoutes
        features={routeEntries.map(entry => entry.feature)}
        originPosition={originPosition}
        destinationPosition={destinationPosition}
      />

      {/* Route lines */}
      {routeEntries.map(({ route, index, feature }) => {
        const isRecommended = index === recommendedRouteIndex
        const isSelected = index === selectedRouteIndex

        return (
          <GeoJSON
            key={`${route?.id ?? index}-${index}`}
            data={feature}
            style={{
              color: isRecommended ? '#d9ad58' : '#8b929c',
              weight: isSelected ? 7 : isRecommended ? 6 : 4,
              opacity: isSelected ? 1 : isRecommended ? 0.95 : 0.72,
              lineCap: 'round',
              lineJoin: 'round'
            }}
            eventHandlers={{
              click: () => onSelectRoute(index)
            }}
          />
        )
      })}

      {/* Weather heatmap and checkpoint markers */}
      {visibleCheckpoints.map(point => {
        const position = [
          Number(point.latitude),
          Number(point.longitude)
        ]

        if (
          !Number.isFinite(position[0]) ||
          !Number.isFinite(position[1])
        ) {
          return null
        }

        const style = getRiskStyle(point.risk_level)

        return (
          <Fragment key={`weather-point-${point.checkpoint_number}`}>

            {/* Large outer heat zone */}
            <CircleMarker
              center={position}
              radius={style.outerRadius}
              interactive={false}
              pathOptions={{
                stroke: false,
                fillColor: style.color,
                fillOpacity: style.outerOpacity
              }}
            />

            {/* Stronger middle heat zone */}
            <CircleMarker
              center={position}
              radius={style.middleRadius}
              interactive={false}
              pathOptions={{
                stroke: false,
                fillColor: style.color,
                fillOpacity: style.middleOpacity
              }}
            />

            {/* Actual checkpoint marker */}
            <CircleMarker
              center={position}
              radius={style.markerRadius}
              pathOptions={{
                color: '#ffffff',
                weight: 2,
                fillColor: style.color,
                fillOpacity: 1
              }}
            >
              <Popup>
                <div className="checkpoint-popup">
                  <strong>
                    Checkpoint {point.checkpoint_number}
                  </strong>

                  <div>
                    {Number(
                      point.distance_from_start_miles || 0
                    ).toFixed(1)} miles from start
                  </div>

                  <div>
                    Risk:{' '}
                    <strong>
                      {normalizeRisk(point.risk_level).replace(/_/g, ' ')}
                    </strong>
                  </div>

                  <div>
                    Arrival:{' '}
                    {point.estimated_arrival_utc
                      ? new Date(
                          point.estimated_arrival_utc
                        ).toLocaleString()
                      : '—'}
                  </div>

                  <div>
                    Temperature: {point.weather?.temperature_c ?? '—'} °C
                  </div>

                  <div>
                    Wind: {point.weather?.wind_mph ?? '—'} mph
                  </div>

                  <div>
                    Rain: {point.weather?.rain_inches_per_hour ?? '—'} in/hr
                  </div>

                  <div>
                    Snow: {point.weather?.snow_inches_per_hour ?? '—'} in/hr
                  </div>

                  {Array.isArray(point.risk_reasons) &&
                    point.risk_reasons.length > 0 && (
                      <div>
                        <strong>Risk reasons:</strong>
                        <ul>
                          {point.risk_reasons.map((reason, index) => (
                            <li key={index}>{reason}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                </div>
              </Popup>
            </CircleMarker>
          </Fragment>
        )
      })}

      {/* Weather risk legend */}
      <div className="route-weather-legend">
        <strong>Weather risk heatmap</strong>

        <span>
          <i style={{ background: '#2eaa78' }} />
          Low
        </span>

        <span>
          <i style={{ background: '#d5ad35' }} />
          Moderate
        </span>

        <span>
          <i style={{ background: '#e58b3a' }} />
          High
        </span>

        <span>
          <i style={{ background: '#d94f4f' }} />
          Severe
        </span>

        <span>
          <i style={{ background: '#7d2635' }} />
          No Travel
        </span>
      </div>

      {/* Origin marker */}
      {originPosition && (
        <CircleMarker
          center={originPosition}
          radius={8}
          pathOptions={{
            color: '#ffffff',
            weight: 2,
            fillColor: '#35a879',
            fillOpacity: 1
          }}
        >
          <Popup>
            <strong>Start:</strong> {origin?.label || 'Origin'}
          </Popup>
        </CircleMarker>
      )}

      {/* Destination marker */}
      {destinationPosition && (
        <CircleMarker
          center={destinationPosition}
          radius={8}
          pathOptions={{
            color: '#ffffff',
            weight: 2,
            fillColor: '#d66c64',
            fillOpacity: 1
          }}
        >
          <Popup>
            <strong>Destination:</strong>{' '}
            {destination?.label || 'Destination'}
          </Popup>
        </CircleMarker>
      )}
    </MapContainer>
  )
}
