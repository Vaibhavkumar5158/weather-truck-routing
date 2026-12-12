
import { useEffect, useState } from 'react'
import {
  LayoutDashboard,
  Route,
  CloudSun,
  ShieldCheck,
  Settings,
  MapPin,
  ArrowUpDown,
  CalendarDays,
  Weight,
  Sun,
  Moon,
  Truck,
  Clock3,
  ChevronRight,
  Menu,
  Navigation,
  Activity,
  Thermometer,
  Wind,
  CloudRain,
  AlertTriangle,
  CheckCircle2
} from 'lucide-react'

import './App.css'
import RouteMap from './RouteMap'

// Use the deployed Django API in production and localhost during local development.
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '')

function App() {
  // Theme
  const [theme, setTheme] = useState(
    () => localStorage.getItem('theme') || 'dark'
  )

  // Navigation
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [activePage, setActivePage] = useState('Overview')

  // Route form
  const [origin, setOrigin] = useState('')
  const [destination, setDestination] = useState('')
  const [departure, setDeparture] = useState('')
  const [weight, setWeight] = useState('')
  const [interval, setInterval] = useState('25')
  const [message, setMessage] = useState('')
  const [routes, setRoutes] = useState([])
  const [isRouting, setIsRouting] = useState(false)
  const [recommendedRouteIndex, setRecommendedRouteIndex] = useState(null)
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0)
  const [routeEndpoints, setRouteEndpoints] = useState(null)
  const [forecastHour, setForecastHour] = useState(48)

  // Backend status
  const [backendStatus, setBackendStatus] = useState('checking')

  // Theme effect
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem('theme', theme)
  }, [theme])

  // Backend connection
  useEffect(() => {
    fetch(`${API_BASE_URL}/api/`)
      .then(response => {
        if (!response.ok) {
          throw new Error('Backend unavailable')
        }
        return response.json()
      })
      .then(() => setBackendStatus('connected'))
      .catch(() => setBackendStatus('disconnected'))
  }, [])

  // Navigation items
  const navItems = [
    { name: 'Overview', icon: LayoutDashboard },
    { name: 'Route Planner', icon: Route },
    { name: 'Weather Monitor', icon: CloudSun },
    { name: 'Safety Analysis', icon: ShieldCheck }
  ]

  // Handle navigation
  const handleNavigation = (page) => {
    setActivePage(page)
    setMessage('')
  }

  // Swap locations
  const handleSwap = () => {
    setOrigin(destination)
    setDestination(origin)
  }

  // Submit route to Django backend
  const handleSubmit = async (e) => {
    e.preventDefault()

    setMessage('')
    setRoutes([])
    setRecommendedRouteIndex(null)
    setSelectedRouteIndex(0)
    setRouteEndpoints(null)

    if (!origin.trim() || !destination.trim() || !departure || !weight) {
      setMessage('Please complete all fields before continuing.')
      return
    }

    if (!Number.isFinite(Number(weight)) || Number(weight) <= 0) {
      setMessage('Please enter a valid truck load weight.')
      return
    }

    if (origin.trim().toLowerCase() === destination.trim().toLowerCase()) {
      setMessage('Origin and destination cannot be the same.')
      return
    }

    const departureDate = new Date(departure)

    if (Number.isNaN(departureDate.getTime())) {
      setMessage('Please enter a valid departure date and time.')
      return
    }

    setIsRouting(true)

    try {
      const response = await fetch(`${API_BASE_URL}/api/routes/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          origin: origin.trim(),
          destination: destination.trim(),
          departure,
          load_weight_lb: Number(weight),
          checkpoint_interval_miles: Number(interval)
        })
      })

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(
          data.error ||
          data.detail ||
          data.message ||
          `Route request failed (${response.status}).`
        )
      }

      const receivedRoutes = Array.isArray(data)
        ? data
        : Array.isArray(data.routes)
          ? data.routes
          : []

      if (receivedRoutes.length === 0) {
        throw new Error(
          data.message ||
          'The routing service returned no routes. Please try different locations.'
        )
      }

      setRoutes(receivedRoutes)

      setRouteEndpoints({
        origin: data.origin,
        destination: data.destination
      })
      setForecastHour(48)

      setSelectedRouteIndex(0)

      const recommendation =
        data.recommended_route_index ??
        data.recommendedRouteIndex ??
        null

      const validRecommendation =
        Number.isInteger(recommendation) &&
        recommendation >= 0 &&
        recommendation < receivedRoutes.length

      setRecommendedRouteIndex(
        validRecommendation ? recommendation : null
      )

      if (validRecommendation) {
        setSelectedRouteIndex(recommendation)
      }

      setMessage(
        `Successfully generated ${receivedRoutes.length} route option(s).`
      )

    } catch (error) {
      setMessage(
        error.message ||
        'Unable to calculate routes. Check that the Django backend and routing API are running.'
      )
    } finally {
      setIsRouting(false)
    }
  }

  // Format route duration
  const formatDuration = (route) => {
    const minutes = Number(
      route.duration_minutes ??
      (
        route.duration_seconds != null
          ? Number(route.duration_seconds) / 60
          : NaN
      )
    )

    if (!Number.isFinite(minutes)) {
      return 'Duration unavailable'
    }

    const hours = Math.floor(minutes / 60)
    const remainingMinutes = Math.round(minutes % 60)

    return hours > 0
      ? `${hours} hr ${remainingMinutes} min`
      : `${remainingMinutes} min`
  }

  // Format route distance
  const formatDistance = (route) => {
    const distance = Number(
      route.distance_miles ??
      (
        route.distance != null
          ? Number(route.distance) / 1609.344
          : NaN
      )
    )

    return Number.isFinite(distance)
      ? `${distance.toFixed(1)} miles`
      : 'Distance unavailable'
  }

  // Selected route and its weather checkpoints
  const selectedRoute = routes[selectedRouteIndex] || routes[0] || null
  const selectedCheckpoints = Array.isArray(selectedRoute?.checkpoints)
    ? selectedRoute.checkpoints
    : []
  const visibleCheckpoints = selectedCheckpoints.filter(checkpoint => {
    const elapsedHours = Number(checkpoint.elapsed_seconds || 0) / 3600
    return elapsedHours <= forecastHour
  })
  const riskSummary = selectedRoute?.risk_summary || {}
  const overallRisk = selectedRoute?.risk_level ||
    riskSummary.overall_risk ||
    'PENDING'

  const formatCheckpointTime = (value) => {
    if (!value) return '—'
    const date = new Date(value)
    return Number.isNaN(date.getTime())
      ? '—'
      : date.toLocaleString([], {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit'
        })
  }

  const formatWeatherValue = (value, suffix = '') => {
    const number = Number(value)
    return Number.isFinite(number) ? `${number.toFixed(1)}${suffix}` : '—'
  }

  const riskClass = (risk) => {
    const normalized = String(risk || 'unknown').toLowerCase().replace(/[_\s]+/g, '-')
    return `risk-pill risk-${normalized}`
  }

  // Reusable route planner
  const renderRoutePlanner = () => (
    <section className="planner-section">

      <div className="section-heading">
        <div>
          <p className="eyebrow">NEW JOURNEY</p>
          <h2>Plan your route</h2>
          <p>
            Enter your trip details to find safer alternatives.
          </p>
        </div>

        <div className="step-label">
          <span>01</span> / 03
        </div>
      </div>

      <div className="planner-grid">

        <form className="route-form" onSubmit={handleSubmit}>

          <div className="field-group">
            <label>
              <MapPin size={15} /> ORIGIN
            </label>

            <input
              type="text"
              placeholder="Enter starting city or address"
              value={origin}
              onChange={e => setOrigin(e.target.value)}
            />
          </div>

          <div className="swap-row">
            <div className="route-line" />

            <button
              type="button"
              className="swap-button"
              onClick={handleSwap}
              title="Swap locations"
            >
              <ArrowUpDown size={17} />
            </button>
          </div>

          <div className="field-group">
            <label>
              <Navigation size={15} /> DESTINATION
            </label>

            <input
              type="text"
              placeholder="Enter destination city or address"
              value={destination}
              onChange={e => setDestination(e.target.value)}
            />
          </div>

          <div className="form-divider" />

          <div className="two-column-fields">

            <div className="field-group">
              <label>
                <CalendarDays size={15} /> DEPARTURE
              </label>

              <input
                type="datetime-local"
                value={departure}
                onChange={e => setDeparture(e.target.value)}
              />
            </div>

            <div className="field-group">
              <label>
                <Weight size={15} /> LOAD WEIGHT (LB)
              </label>

              <input
                type="number"
                min="1"
                placeholder="e.g. 35000"
                value={weight}
                onChange={e => setWeight(e.target.value)}
              />
            </div>

          </div>

          <div className="field-group interval-field">
            <label>WEATHER CHECKPOINT INTERVAL</label>

            <div className="interval-options">
              {['10', '25', '50'].map(value => (
                <button
                  key={value}
                  type="button"
                  className={`interval-option ${
                    interval === value ? 'selected' : ''
                  }`}
                  onClick={() => setInterval(value)}
                >
                  {value} miles
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            className="analyze-button"
            disabled={isRouting}
          >
            <Route size={18} />
            {isRouting ? 'Calculating routes...' : 'Analyze routes'}
            <ChevronRight size={18} />
          </button>

          {message && (
            <p className="form-message">{message}</p>
          )}

          <p className="form-footnote">
            <ShieldCheck size={14} />
            Your trip details are used for route analysis.
          </p>

        </form>

        {/* Interactive map */}
        <div className="map-panel">

          <div className="map-panel-header">
            <div>
              <p className="eyebrow">ROUTE VISUALIZATION</p>
              <h3>Journey map</h3>
            </div>

            <span className="map-tag">
              {routes.length > 0
                ? `${routes.length} ROUTES FOUND`
                : 'LIVE MAP · PENDING'}
            </span>
          </div>

          <div className="route-map-container">

            {routes.length > 0 ? (
              <RouteMap
                routes={routes}
                origin={routeEndpoints?.origin}
                destination={routeEndpoints?.destination}
                recommendedRouteIndex={recommendedRouteIndex}
                selectedRouteIndex={selectedRouteIndex}
                onSelectRoute={setSelectedRouteIndex}
                checkpoints={selectedCheckpoints}
                forecastHour={forecastHour}
              />
            ) : (
              <div className="map-empty-state">
                <div className="map-grid-pattern" />

                <div className="map-center">
                  <div className="map-icon">
                    <MapPin size={25} />
                  </div>

                  <h3>Your journey starts here</h3>

                  <p>
                    Enter an origin and destination
                    <br />
                    to visualize your routes.
                  </p>
                </div>

                <span className="map-coordinates">
                  MAP / PREVIEW
                </span>
              </div>
            )}

          </div>

          <div className="map-footer">
            <span>
              <span className="legend-dot recommended" />
              Selected / recommended route
            </span>

            <span>
              <span className="legend-dot alternative" />
              Alternative routes
            </span>

            <span>
              <span className="legend-dot endpoint" />
              Start / destination
            </span>
          </div>

        </div>

      </div>

      {/* Route comparison */}
      {routes.length > 0 && (
        <section className="route-results-section">

          <div className="section-heading">
            <div>
              <p className="eyebrow">ROUTE COMPARISON</p>
              <h2>Available route options</h2>
              <p>
                Compare distance and estimated travel time for each route.
              </p>
            </div>
          </div>

          <div className="stats-grid">

            {routes.map((route, index) => {
              const isRecommended =
                recommendedRouteIndex === index ||
                route.recommended === true ||
                route.is_recommended === true

              const isSelected = selectedRouteIndex === index

              return (
                <article
                  className={`stat-card route-option-card ${
                    isSelected ? 'route-option-selected' : ''
                  }`}
                  key={route.id || index}
                  onClick={() => setSelectedRouteIndex(index)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={event => {
                    if (
                      event.key === 'Enter' ||
                      event.key === ' '
                    ) {
                      event.preventDefault()
                      setSelectedRouteIndex(index)
                    }
                  }}
                >
                  <div className="stat-top">
                    <span>
                      {isRecommended
                        ? 'RECOMMENDED ROUTE'
                        : `ROUTE OPTION ${index + 1}`}
                    </span>

                    <Route size={19} />
                  </div>

                  <h2>{formatDistance(route)}</h2>

                  <p>
                    Estimated travel time: {formatDuration(route)}
                  </p>

                  <p>
                    Risk level: <span className={riskClass(route.risk_level || route.risk_summary?.overall_risk)}>
                      {route.risk_level || route.risk_summary?.overall_risk || 'Unavailable'}
                    </span>
                  </p>

                  {route.risk_summary && (
                    <p>
                      Severe: {Number(route.risk_summary.severe_miles || 0).toFixed(1)} mi
                      {' · '}High: {Number(route.risk_summary.high_miles || 0).toFixed(1)} mi
                    </p>
                  )}

                  {route.summary && (
                    <p>{route.summary}</p>
                  )}

                  {route.recommendation_reason && (
                    <p>{route.recommendation_reason}</p>
                  )}

                  {isSelected && (
                    <p className="route-selected-label">
                      SELECTED ON MAP
                    </p>
                  )}
                </article>
              )
            })}

          </div>
        </section>
      )}

    </section>
  )

  // Overview page
  const renderOverview = () => (
    <>
      <section className="welcome-section">
        <div>
          <p className="eyebrow">
            SMART LOGISTICS · WEATHER INTELLIGENCE
          </p>

          <h1>
            Every mile, <span>safer.</span>
          </h1>

          <p className="welcome-description">
            Plan your next journey with weather-aware routing
            and intelligent safety analysis.
          </p>
        </div>

        <div className="welcome-decoration">
          <Truck size={65} strokeWidth={1} />
          <span>ROUTEWISE / 001</span>
        </div>
      </section>

      <section className="stats-grid">

        <article className="stat-card">
          <div className="stat-top">
            <span>ROUTES GENERATED</span>
            <Route size={19} />
          </div>
          <h2>{routes.length ? String(routes.length).padStart(2, '0') : '—'}</h2>
          <p>{routes.length ? 'Available route option(s)' : 'Awaiting route calculation'}</p>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span>WEATHER CHECKPOINTS</span>
            <CloudSun size={19} />
          </div>
          <h2>{selectedCheckpoints.length || '—'}</h2>
          <p>{selectedCheckpoints.length ? 'Along selected route' : 'Weather data pending'}</p>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span>SAFETY STATUS</span>
            <ShieldCheck size={19} />
          </div>
          <h2 className={overallRisk === 'PENDING' ? 'status-pending' : ''}>{overallRisk}</h2>
          <p>{selectedRoute ? 'Selected route weather risk' : 'Weather analysis not started'}</p>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span>TRIP DURATION</span>
            <Clock3 size={19} />
          </div>
          <h2>{selectedRoute ? formatDuration(selectedRoute) : '—'}</h2>
          <p>{selectedRoute ? formatDistance(selectedRoute) : 'Calculated after routing'}</p>
        </article>

      </section>

      {renderRoutePlanner()}

      <section className="bottom-section">
        <div>
          <p className="eyebrow">NEXT STEP</p>
          <h3>Safety before speed.</h3>
          <p>
            Compare weather conditions, load restrictions and
            travel times before choosing your route.
          </p>
        </div>

        <ShieldCheck size={38} />
      </section>
    </>
  )

  // Weather Monitor page
  const renderWeatherMonitor = () => {
    const average = (key) => {
      const values = visibleCheckpoints
        .map(point => Number(point.weather?.[key]))
        .filter(Number.isFinite)
      return values.length
        ? values.reduce((sum, value) => sum + value, 0) / values.length
        : null
    }

    return (
      <section className="planner-section workspace-page">
        <p className="eyebrow">WEATHER INTELLIGENCE</p>
        <h2>Weather Monitor</h2>
        <p className="workspace-description">
          Weather conditions are sampled at route checkpoints using estimated arrival times.
          Select a route in Route Planner to inspect its forecast.
        </p>

        <div className="forecast-control">
          <div>
            <strong>Forecast horizon</strong>
            <span>Show checkpoints reached within the next {forecastHour} hours</span>
          </div>
          <strong className="forecast-hour-value">{forecastHour}h</strong>
          <input
            type="range"
            min="0"
            max="48"
            step="1"
            value={forecastHour}
            onChange={event => setForecastHour(Number(event.target.value))}
            aria-label="Forecast horizon in hours"
          />
          <div className="forecast-range-labels">
            <span>Departure · 0h</span>
            <span>48 hours</span>
          </div>
        </div>

        <div className="stats-grid">
          <article className="stat-card">
            <div className="stat-top"><span>AVG. TEMPERATURE</span><Thermometer size={19} /></div>
            <h2>{average('temperature_c') == null ? '—' : `${average('temperature_c').toFixed(1)}°C`}</h2>
            <p>Visible checkpoint average</p>
          </article>
          <article className="stat-card">
            <div className="stat-top"><span>AVG. RAINFALL</span><CloudRain size={19} /></div>
            <h2>{average('rain_inches_per_hour') == null ? '—' : `${average('rain_inches_per_hour').toFixed(2)} in/hr`}</h2>
            <p>Hourly precipitation rate</p>
          </article>
          <article className="stat-card">
            <div className="stat-top"><span>AVG. WIND</span><Wind size={19} /></div>
            <h2>{average('wind_mph') == null ? '—' : `${average('wind_mph').toFixed(1)} mph`}</h2>
            <p>Average wind speed</p>
          </article>
          <article className="stat-card">
            <div className="stat-top"><span>VISIBLE CHECKPOINTS</span><MapPin size={19} /></div>
            <h2>{visibleCheckpoints.length}</h2>
            <p>Of {selectedCheckpoints.length} total checkpoints</p>
          </article>
        </div>

        {!selectedRoute ? (
          <div className="bottom-section">
            <div>
              <p className="eyebrow">WEATHER STATUS</p>
              <h3>Weather analysis pending</h3>
              <p>Calculate a route to retrieve weather information.</p>
            </div>
            <CloudSun size={38} />
          </div>
        ) : (
          <>
            <div className="checkpoint-heading">
              <div>
                <p className="eyebrow">CHECKPOINT FORECAST</p>
                <h3>{selectedRoute.name || `Route ${selectedRouteIndex + 1}`} · {visibleCheckpoints.length} checkpoints</h3>
              </div>
              <span className={riskClass(overallRisk)}>{overallRisk} OVERALL RISK</span>
            </div>

            <div className="checkpoint-table-wrap">
              <table className="checkpoint-table">
                <thead>
                  <tr>
                    <th>#</th><th>Distance</th><th>Estimated arrival</th>
                    <th>Temp.</th><th>Wind</th><th>Rain</th><th>Snow</th><th>Risk</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleCheckpoints.map(point => (
                    <tr key={point.checkpoint_number}>
                      <td>{point.checkpoint_number}</td>
                      <td>{Number(point.distance_from_start_miles || 0).toFixed(1)} mi</td>
                      <td>{formatCheckpointTime(point.estimated_arrival_utc)}</td>
                      <td>{formatWeatherValue(point.weather?.temperature_c, '°C')}</td>
                      <td>{formatWeatherValue(point.weather?.wind_mph, ' mph')}</td>
                      <td>{formatWeatherValue(point.weather?.rain_inches_per_hour, ' in/hr')}</td>
                      <td>{formatWeatherValue(point.weather?.snow_inches_per_hour, ' in/hr')}</td>
                      <td><span className={riskClass(point.risk_level)}>{point.risk_level || '—'}</span></td>
                    </tr>
                  ))}
                  {visibleCheckpoints.length === 0 && (
                    <tr><td colSpan="8" className="empty-table-message">No checkpoints fall inside this forecast window.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    )
  }

  // Safety Analysis page
  const renderSafetyAnalysis = () => {
    const summary = riskSummary
    const totalMiles = Number(summary.assessed_miles || selectedRoute?.distance_miles || 0)
    const loadWeight = Number(weight || 0)
    const noTravelCheckpoints = selectedCheckpoints.filter(
      point => String(point.risk_level || '').toUpperCase().replace(/[\s-]+/g, '_') === 'NO_TRAVEL'
    )
    const unknownCheckpoints = selectedCheckpoints.filter(
      point => String(point.risk_level || '').toUpperCase() === 'UNKNOWN'
    )
    const hasNoTravel = Number(summary.no_travel_miles || 0) > 0 || noTravelCheckpoints.length > 0
    const hasSevere = Number(summary.severe_miles || 0) > 0

    const riskRows = [
      { label: 'Low risk', value: Number(summary.low_miles || 0), color: 'risk-bar-low' },
      { label: 'Moderate risk', value: Number(summary.moderate_miles || 0), color: 'risk-bar-moderate' },
      { label: 'High risk', value: Number(summary.high_miles || 0), color: 'risk-bar-high' },
      { label: 'Severe risk', value: Number(summary.severe_miles || 0), color: 'risk-bar-severe' },
      { label: 'No travel', value: Number(summary.no_travel_miles || 0), color: 'risk-bar-no-travel' }
    ]

    const riskOrder = ['LOW', 'MODERATE', 'HIGH', 'SEVERE', 'NO_TRAVEL']

    const metricRisk = (value, type) => {
      if (value == null || value === '' || !Number.isFinite(Number(value))) return 'UNKNOWN'
      const number = Number(value)
      if (type === 'wind') return number < 25 ? 'LOW' : number < 35 ? 'MODERATE' : number < 45 ? 'HIGH' : number < 55 ? 'SEVERE' : 'NO_TRAVEL'
      if (type === 'rain') return number < 0.10 ? 'LOW' : number < 0.25 ? 'MODERATE' : number < 0.50 ? 'HIGH' : number <= 1 ? 'SEVERE' : 'NO_TRAVEL'
      return number < 0.5 ? 'LOW' : number < 1 ? 'MODERATE' : number < 2 ? 'HIGH' : number <= 3 ? 'SEVERE' : 'NO_TRAVEL'
    }

    const metricThreshold = (type, level) => {
      const thresholds = {
        wind: {
          LOW: 'below 25 mph', MODERATE: '25–34 mph', HIGH: '35–44 mph',
          SEVERE: '45–54 mph', NO_TRAVEL: '55 mph or higher'
        },
        rain: {
          LOW: 'below 0.10 in/hr', MODERATE: '0.10 to below 0.25 in/hr',
          HIGH: '0.25 to below 0.50 in/hr', SEVERE: '0.50 to 1.00 in/hr',
          NO_TRAVEL: 'above 1.00 in/hr'
        },
        snow: {
          LOW: 'below 0.5 in/hr', MODERATE: '0.5 to below 1.0 in/hr',
          HIGH: '1.0 to below 2.0 in/hr', SEVERE: '2.0 to 3.0 in/hr',
          NO_TRAVEL: 'above 3.0 in/hr'
        }
      }
      return thresholds[type]?.[level] || 'threshold unavailable'
    }

    const metricExplanation = (label, value, unit, type) => {
      if (value == null || value === '' || !Number.isFinite(Number(value))) {
        return `${label}: weather value unavailable, so this factor cannot be assessed.`
      }
      const number = Number(value)
      const level = metricRisk(number, type)
      const formatted = number.toFixed(type === 'wind' ? 1 : 2)
      return `${label}: ${formatted} ${unit} — ${level.replace('_', ' ')} (the ${label.toLowerCase()} threshold for this level is ${metricThreshold(type, level)}).`
    }

    const checkpointExplanation = point => {
      const weather = point.weather || {}
      const explanations = [
        metricExplanation('Wind', weather.wind_mph, 'mph', 'wind'),
        metricExplanation('Rain', weather.rain_inches_per_hour, 'in/hr', 'rain'),
        metricExplanation('Snow', weather.snow_inches_per_hour, 'in/hr', 'snow')
      ]
      const wind = Number(weather.wind_mph)
      const hasWind = weather.wind_mph != null && weather.wind_mph !== '' && Number.isFinite(wind)

      if (hasWind && wind >= 55) {
        explanations.push('Load rule: wind at or above 55 mph is NO TRAVEL for every truck load.')
      } else if (hasWind && loadWeight > 30000 && wind >= 45 && wind < 55) {
        explanations.push(`Load rule: this truck carries ${loadWeight.toLocaleString()} lb, above 30,000 lb. Wind of 45–54 mph makes this checkpoint NO TRAVEL.`)
      } else if (hasWind && loadWeight > 40000 && wind >= 35 && wind < 45) {
        explanations.push(`Load rule: this truck carries ${loadWeight.toLocaleString()} lb, above 40,000 lb. Wind of 35–44 mph raises this checkpoint to at least SEVERE.`)
      }

      const reportedRisk = String(point.risk_level || 'UNKNOWN').toUpperCase().replace(/[\s-]+/g, '_')
      const metricLevels = [
        metricRisk(weather.wind_mph, 'wind'),
        metricRisk(weather.rain_inches_per_hour, 'rain'),
        metricRisk(weather.snow_inches_per_hour, 'snow')
      ].filter(level => level !== 'UNKNOWN')
      const weatherWorst = metricLevels.length
        ? metricLevels.reduce(
            (worst, level) => riskOrder.indexOf(level) > riskOrder.indexOf(worst) ? level : worst,
            'LOW'
          )
        : 'UNKNOWN'
      const finalRisk = riskOrder.includes(reportedRisk) ? reportedRisk : weatherWorst

      if (finalRisk === 'UNKNOWN') {
        explanations.push('Overall checkpoint classification: UNKNOWN because the available weather values are insufficient to confirm a safe risk level.')
      } else if (finalRisk === 'LOW') {
        explanations.push('Overall checkpoint classification: LOW. All available wind, rain and snow readings are within the lowest-risk ranges.')
      } else if (finalRisk === 'MODERATE') {
        explanations.push('Overall checkpoint classification: MODERATE. At least one weather factor has reached the moderate range; drive with added awareness.')
      } else if (finalRisk === 'HIGH') {
        explanations.push('Overall checkpoint classification: HIGH. At least one weather factor has reached the high range and may affect vehicle control.')
      } else if (finalRisk === 'SEVERE') {
        explanations.push('Overall checkpoint classification: SEVERE. A weather factor or the truck-load rule has reached the severe level; review conditions before departure.')
      } else {
        explanations.push('Overall checkpoint classification: NO TRAVEL. At least one weather factor or truck-load rule has crossed a prohibited threshold. Do not travel through this segment.')
      }

      if (Array.isArray(point.risk_reasons) && point.risk_reasons.length) {
        explanations.push(...point.risk_reasons.map(reason => `Backend risk detail: ${reason}`))
      }
      return [...new Set(explanations)]
    }

    return (
      <section className="planner-section workspace-page">
        <p className="eyebrow">FLEET SAFETY INTELLIGENCE</p>
        <h2>Safety Analysis</h2>
        <p className="workspace-description">
          Review weather risk along the selected route and understand why each checkpoint received its risk level.
        </p>

        {!selectedRoute ? (
          <div className="bottom-section">
            <div>
              <p className="eyebrow">SAFETY REPORT</p>
              <h3>Safety analysis pending</h3>
              <p>Generate a route to calculate checkpoint and route-level risk.</p>
            </div>
            <ShieldCheck size={38} />
          </div>
        ) : (
          <>
            {hasNoTravel && (
              <div className="safety-alert safety-alert-danger" role="alert">
                <AlertTriangle size={25} />
                <div>
                  <strong>NO TRAVEL — unsafe conditions detected</strong>
                  <p>This route contains {Number(summary.no_travel_miles || 0).toFixed(1)} miles classified as NO TRAVEL across {noTravelCheckpoints.length} flagged checkpoint(s). Do not treat this route as a safe recommendation. Review the flagged checkpoints and choose an eligible alternative.</p>
                </div>
              </div>
            )}

            {!hasNoTravel && hasSevere && (
              <div className="safety-alert safety-alert-warning" role="status">
                <AlertTriangle size={25} />
                <div>
                  <strong>SEVERE WEATHER RISK — extra caution required</strong>
                  <p>This route contains {Number(summary.severe_miles || 0).toFixed(1)} miles classified as SEVERE. Review the affected checkpoints before departure.</p>
                </div>
              </div>
            )}

            {unknownCheckpoints.length > 0 && (
              <div className="safety-alert safety-alert-neutral" role="status">
                <AlertTriangle size={22} />
                <div>
                  <strong>Some checkpoint weather data is unavailable</strong>
                  <p>{unknownCheckpoints.length} checkpoint(s) have UNKNOWN risk. Missing weather data is not treated as LOW risk.</p>
                </div>
              </div>
            )}

            <div className="stats-grid">
              <article className="stat-card">
                <div className="stat-top"><span>OVERALL RISK</span><AlertTriangle size={19} /></div>
                <h2 className={riskClass(overallRisk)}>{overallRisk.replace('_', ' ')}</h2>
                <p>Selected route risk classification</p>
              </article>
              <article className="stat-card">
                <div className="stat-top"><span>HIGH + SEVERE</span><CloudSun size={19} /></div>
                <h2>{(Number(summary.high_miles || 0) + Number(summary.severe_miles || 0)).toFixed(1)} mi</h2>
                <p>Distance requiring extra caution</p>
              </article>
              <article className="stat-card">
                <div className="stat-top"><span>NO-TRAVEL DISTANCE</span><AlertTriangle size={19} /></div>
                <h2>{Number(summary.no_travel_miles || 0).toFixed(1)} mi</h2>
                <p>Segments classified as no travel</p>
              </article>
              <article className="stat-card">
                <div className="stat-top"><span>AVERAGE RISK SCORE</span><Activity size={19} /></div>
                <h2>{summary.average_risk_score == null ? '—' : Number(summary.average_risk_score).toFixed(2)}</h2>
                <p>Across {totalMiles.toFixed(1)} assessed miles</p>
              </article>
            </div>

            <div className="risk-breakdown-panel">
              <div className="checkpoint-heading">
                <div><p className="eyebrow">DISTANCE BREAKDOWN</p><h3>Risk distribution</h3></div>
                <strong>{totalMiles.toFixed(1)} assessed miles</strong>
              </div>
              {riskRows.map(row => (
                <div className="risk-breakdown-row" key={row.label}>
                  <div className="risk-breakdown-label"><span>{row.label}</span><strong>{row.value.toFixed(1)} mi</strong></div>
                  <div className="risk-breakdown-track">
                    <div className={row.color} style={{ width: `${totalMiles > 0 ? Math.min(100, row.value / totalMiles * 100) : 0}%` }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="risk-guide-panel">
              <div className="checkpoint-heading">
                <div><p className="eyebrow">CLASSIFICATION GUIDE</p><h3>How weather risk is determined</h3></div>
                <span className="safety-meta">Truck load: {loadWeight ? `${loadWeight.toLocaleString()} lb` : 'Not provided'}</span>
              </div>
              <div className="risk-guide-grid">
                <div><span className="risk-guide-dot risk-dot-low"/><strong>LOW</strong><p>Wind &lt;25 mph · Rain &lt;0.10 in/hr · Snow &lt;0.5 in/hr</p></div>
                <div><span className="risk-guide-dot risk-dot-moderate"/><strong>MODERATE</strong><p>Wind 25–34 mph · Rain 0.10–0.25 · Snow 0.5–1.0</p></div>
                <div><span className="risk-guide-dot risk-dot-high"/><strong>HIGH</strong><p>Wind 35–44 mph · Rain 0.25–0.50 · Snow 1.0–2.0</p></div>
                <div><span className="risk-guide-dot risk-dot-severe"/><strong>SEVERE</strong><p>Wind 45–54 mph · Rain 0.50–1.00 · Snow 2.0–3.0</p></div>
                <div><span className="risk-guide-dot risk-dot-no-travel"/><strong>NO TRAVEL</strong><p>Wind ≥55 mph · Rain &gt;1.00 in/hr · Snow &gt;3.00 in/hr</p></div>
              </div>
              <p className="risk-guide-note">Load rules: wind 45–54 mph with load above 30,000 lb becomes NO TRAVEL; wind 35–44 mph with load above 40,000 lb becomes at least SEVERE.</p>
            </div>

            <div className="checkpoint-risk-panel">
              <div className="checkpoint-heading">
                <div><p className="eyebrow">CHECKPOINT EXPLANATIONS</p><h3>Why each checkpoint has this risk</h3></div>
                <strong>{selectedCheckpoints.length} checkpoints</strong>
              </div>
              <div className="checkpoint-risk-list">
                {selectedCheckpoints.map(point => (
                  <article className="checkpoint-risk-card" key={point.checkpoint_number}>
                    <div className="checkpoint-risk-card-head">
                      <div>
                        <strong>Checkpoint {point.checkpoint_number}</strong>
                        <span>{Number(point.distance_from_start_miles || 0).toFixed(1)} miles from start · {formatCheckpointTime(point.estimated_arrival_utc)}</span>
                      </div>
                      <span className={riskClass(point.risk_level)}>{String(point.risk_level || 'UNKNOWN').replace(/[_-]/g, ' ')}</span>
                    </div>
                    <div className="checkpoint-weather-facts">
                      <span>Temperature: {formatWeatherValue(point.weather?.temperature_c, '°C')}</span>
                      <span>Wind: {formatWeatherValue(point.weather?.wind_mph, ' mph')} ({point.wind_risk || 'UNKNOWN'})</span>
                      <span>Rain: {formatWeatherValue(point.weather?.rain_inches_per_hour, ' in/hr')} ({point.rain_risk || 'UNKNOWN'})</span>
                      <span>Snow: {formatWeatherValue(point.weather?.snow_inches_per_hour, ' in/hr')} ({point.snow_risk || 'UNKNOWN'})</span>
                    </div>
                    <ul className="checkpoint-reason-list">
                      {checkpointExplanation(point).map((reason, index) => <li key={index}>{reason}</li>)}
                    </ul>
                  </article>
                ))}
              </div>
            </div>

            <div className="bottom-section">
              <div>
                <p className="eyebrow">ROUTE RECOMMENDATION</p>
                <h3>{hasNoTravel ? 'Route is not eligible for recommendation' : recommendedRouteIndex === selectedRouteIndex ? 'Recommended route selected' : 'Selected route details'}</h3>
                <p>{hasNoTravel ? 'This route contains a NO TRAVEL segment. Select another route with no prohibited segments.' : selectedRoute.recommendation_reason || selectedRoute.recommendation_message || 'Compare route risk, distance and travel time before departure.'}</p>
                {selectedRoute.weather_status && <p className="safety-meta">Weather data: {selectedRoute.weather_status}</p>}
              </div>
              {hasNoTravel ? <AlertTriangle size={38} /> : <ShieldCheck size={38} />}
            </div>
          </>
        )}
      </section>
    )
  }

  // Page content selector
  const renderPage = () => {
    switch (activePage) {
      case 'Overview':
        return renderOverview()

      case 'Route Planner':
        return renderRoutePlanner()

      case 'Weather Monitor':
        return renderWeatherMonitor()

      case 'Safety Analysis':
        return renderSafetyAnalysis()

      default:
        return renderOverview()
    }
  }

  return (
    <div className={`app-shell ${sidebarOpen ? '' : 'sidebar-collapsed'}`}>

      {/* Sidebar */}
      <aside className="sidebar">

        <div className="brand">
          <div className="brand-mark">
            <Truck size={23} />
          </div>

          {sidebarOpen && (
            <div className="brand-copy">
              <h2>
                ROUTE<span>WISE</span>
              </h2>
              <small>FLEET INTELLIGENCE</small>
            </div>
          )}
        </div>

        {sidebarOpen && (
          <p className="nav-label">WORKSPACE</p>
        )}

        <nav className="side-nav">

          {navItems.map(({ name, icon: Icon }) => (
            <button
              key={name}
              className={`nav-item ${
                activePage === name ? 'active' : ''
              }`}
              title={name}
              onClick={() => handleNavigation(name)}
              aria-current={
                activePage === name ? 'page' : undefined
              }
            >
              <Icon size={19} />

              {sidebarOpen && <span>{name}</span>}

              {activePage === name && (
                <span className="active-indicator" />
              )}
            </button>
          ))}

        </nav>

        <div className="sidebar-bottom">

          {sidebarOpen && (
            <div className="sidebar-note">
              <Activity size={18} />
              <p>
                Plan smarter.
                <br />
                <strong>Drive safer.</strong>
              </p>
            </div>
          )}

          <button
            className="nav-item settings-item"
            title="Settings"
            onClick={() => setMessage('Settings are coming soon.')}
          >
            <Settings size={19} />
            {sidebarOpen && <span>Settings</span>}
          </button>

          <div className="profile">
            <div className="profile-avatar">RW</div>

            {sidebarOpen && (
              <div>
                <strong>RouteWise</strong>
                <small>Fleet workspace</small>
              </div>
            )}
          </div>

        </div>
      </aside>

      {/* Main Area */}
      <main className="main-area">

        {/* Topbar */}
        <header className="topbar">

          <div className="topbar-left">

            <button
              className="icon-button menu-button"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              aria-label="Toggle sidebar"
            >
              <Menu size={20} />
            </button>

            <div>
              <p className="breadcrumb">
                WORKSPACE / {activePage.toUpperCase()}
              </p>

              <h3>
                {activePage === 'Overview'
                  ? 'Dashboard'
                  : activePage}
              </h3>
            </div>

          </div>

          <div className="topbar-right">

            <div className={`connection-status ${backendStatus}`}>
              <span />

              {backendStatus === 'connected'
                ? 'SYSTEM ONLINE'
                : backendStatus === 'checking'
                  ? 'CONNECTING'
                  : 'BACKEND OFFLINE'}
            </div>

            <button
              className="theme-button"
              onClick={() =>
                setTheme(theme === 'dark' ? 'light' : 'dark')
              }
              aria-label="Toggle theme"
            >
              {theme === 'dark'
                ? <Sun size={17} />
                : <Moon size={17} />}

              <span>
                {theme === 'dark' ? 'Light mode' : 'Dark mode'}
              </span>
            </button>

          </div>
        </header>

        {/* Dynamic Page Content */}
        <div className="page-content">

          {renderPage()}

          {message && activePage === 'Settings' && (
            <p className="form-message">{message}</p>
          )}

          {/* Footer */}
          <footer className="footer">
            <span>ROUTEWISE © 2026</span>
            <span>WEATHER-AWARE TRUCK ROUTING</span>
            <span>BUILT FOR SAFER JOURNEYS.</span>
          </footer>

        </div>

      </main>
    </div>
  )
}

export default App
