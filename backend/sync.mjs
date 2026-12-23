import { createClient } from '@supabase/supabase-js'

const services = [
  ['12424', 'DBRT Rajdhani', 1, 'NDLS', 'DBRG', 15],
  ['12423', 'DBRT Rajdhani', -1, 'DBRG', 'NDLS', 16],
  ['22228', 'Vande Bharat', -1, 'GHY', 'NJP', 12],
  ['15960', 'Kamrup Express', -1, 'DBRG', 'HWH', 18],
  ['15959', 'Kamrup Express', 1, 'HWH', 'DBRG', 18],
]

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, TRAIN_FEED_URL } = process.env
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !TRAIN_FEED_URL) {
  throw new Error('Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and TRAIN_FEED_URL before syncing.')
}
const database = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const stationKm = { KYQ: 0, GHY: 7.1, NNGE: 13.5 }

function parseNumber(value, fallback = null) {
  if (value == null || value === '') return fallback
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function observationTime(raw) {
  const value = raw.observed_at ?? raw.updated_at ?? raw.last_updated_at
  const numeric = parseNumber(value)
  const time = numeric != null ? numeric * (numeric < 1e12 ? 1000 : 1) : Date.parse(value)
  return Number.isFinite(time) && time > 0 && time <= Date.now() + 60_000 ? time : null
}

function determinePosition(raw, direction, kamakhyaMinutes) {
  const lat = parseNumber(raw.latitude)
  const lon = parseNumber(raw.longitude)
  const speed = Math.max(0, parseNumber(raw.speed_kmh, 0))
  if (lat != null && lon != null) {
    if (lat < 26.14 || lat > 26.21 || lon < 91.705 || lon > 91.816) return { outside: true }
    return { track_km: (lon - 91.705) / .111 * 13.5, speed_kmh: speed, position_source: 'gps' }
  }

  const station = String(raw.current_station_code ?? raw.last_reported_station ?? '').trim().toUpperCase()
  if (!station) throw new Error('The feed returned no usable train location')
  if (!Object.hasOwn(stationKm, station)) return { outside: true }
  const departed = raw.has_departed === true || String(raw.status).toLowerCase() === 'departed'
  if (!departed) return { track_km: stationKm[station], speed_kmh: 0, position_source: 'station_halt' }
  if ((station === 'KYQ' && direction === -1) || (station === 'NNGE' && direction === 1)) return { outside: true }

  const elapsedMinutes = Math.max(0, parseNumber(raw.minutes_since_departure, 0))
  const estimateSpeed = speed || (station === 'KYQ' ? 7.1 * 60 / kamakhyaMinutes : 35)
  const km = stationKm[station] + elapsedMinutes / 60 * estimateSpeed * direction
  if (km < 0 || km > 13.5) return { outside: true }
  return { track_km: km, speed_kmh: estimateSpeed, position_source: 'station_departed' }
}

const { data: existing, error: readError } = await database.from('live_corridor_trains').select('*')
if (readError) throw new Error('Could not read corridor data: ' + readError.message)
const byId = new Map(existing.map((record) => [record.id, record]))

async function syncService([number, name, direction, origin, destination, kamakhyaMinutes]) {
  const endpoint = new URL(TRAIN_FEED_URL)
  endpoint.searchParams.set('train_no', number)
  const response = await fetch(endpoint, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(9_000) })
  if (!response.ok) throw new Error('Upstream returned HTTP ' + response.status)
  const raw = await response.json()
  const position = determinePosition(raw, direction, kamakhyaMinutes)
  const previous = byId.get(number)
  const providerTime = observationTime(raw)
  const previousTime = Date.parse(previous?.observed_at ?? previous?.updated_at)
  if (providerTime != null && Number.isFinite(previousTime) && providerTime < previousTime) return

  if (position.outside) {
    if (!previous) return
    const { error } = await database.from('live_corridor_trains').delete().eq('id', number).eq('updated_at', previous.updated_at)
    if (error) throw new Error(error.message)
    return
  }

  const unchanged = previous && previous.position_source === position.position_source
    && previous.speed_kmh === position.speed_kmh && Math.abs(previous.track_km - position.track_km) < .001
  const now = Date.now()
  const observed = providerTime ?? (unchanged && Number.isFinite(previousTime) ? previousTime : now)
  const { error } = await database.from('live_corridor_trains').upsert({
    id: number, train_number: number, train_name: name, short_name: number + ' ' + name,
    direction, origin, destination, route: origin + ' → ' + destination,
    track_line: direction === 1 ? 'Eastbound' : 'Westbound',
    color: direction === 1 ? '#00E5FF' : '#00E676',
    delay_minutes: parseNumber(raw.delay_in_minutes ?? raw.delay, 0),
    is_verified: position.position_source === 'gps',
    observed_at: new Date(observed).toISOString(),
    updated_at: new Date(now).toISOString(),
    ...position,
  })
  if (error) throw new Error(error.message)
}

const results = await Promise.allSettled(services.map(syncService))
results.forEach((result, index) => {
  if (result.status === 'rejected') {
    console.error('Train ' + services[index][0] + ': ' + result.reason.message)
    process.exitCode = 1
  }
})
if (!process.exitCode) console.log('Corridor sync complete.')
