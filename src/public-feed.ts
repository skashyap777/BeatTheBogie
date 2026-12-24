import bindings from 'gtfs-realtime-bindings'
import { TRAIN_FRESH_MS } from './domain.ts'

const gtfs = bindings.transit_realtime

export const DEFAULT_FEED_URL = 'https://gtfs-ir.transit.bengawalk.com/rt/feed/rt.pb'
export const PUBLIC_FEED_STATIONS = {
  KYQ: 'Kamakhya',
  GHY: 'Guwahati Junction',
  NNGE: 'Narangi',
} as const

export type Station = keyof typeof PUBLIC_FEED_STATIONS
export type PublicPosition = {
  id: string
  number: string
  name: string
  latitude: number
  longitude: number
  observedAt: number
}
export type StationUpdate = {
  id: string
  number: string
  name: string
  station: Station
  at: number
  kind: 'Arrival' | 'Departure'
  delay?: number
  observedAt: number
}
const stationKm: Record<Station, number> = { KYQ: 0, GHY: 7.1, NNGE: 13.5 }
export type TrainSegment = {
  id: string; number: string; name: string; observedAt: number;
  from: Station; to: Station; start: number; end: number
}
export type Passage = TrainSegment & { at: number }
export type PublicFeed = { updatedAt: number; positions: PublicPosition[]; updates: StationUpdate[]; segments: TrainSegment[] }

export function nextPassage(segments: TrainSegment[], km: number, now: number): Passage | undefined {
  return segments.flatMap((segment) => {
    if (!isPublicFeedFresh(segment.observedAt, now)) return []
    const startKm = stationKm[segment.from]
    const endKm = stationKm[segment.to]
    const fraction = (km - startKm) / (endKm - startKm)
    if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) return []
    const at = segment.start + fraction * (segment.end - segment.start)
    return at >= now - 60_000 && at <= now + WINDOW_MS ? [{ ...segment, at }] : []
  }).sort((left, right) => left.at - right.at)[0]
}

export function projectTrains(segments: TrainSegment[], now: number) {
  return segments.flatMap((segment) => {
    if (!isPublicFeedFresh(segment.observedAt, now) || now < segment.start || now >= segment.end) return []
    const from = stationKm[segment.from]
    const to = stationKm[segment.to]
    const elapsed = (now - segment.start) / (segment.end - segment.start)
    return [{ ...segment, km: from + elapsed * (to - from), direction: to > from ? 1 : -1, source: 'gtfs_projection' }]
  })
}

const WINDOW_MS = 90 * 60_000

function millis(seconds: unknown) {
  return Number(seconds) * 1000
}

export function isPublicFeedFresh(timestamp: number, now: number) {
  const age = now - timestamp
  return timestamp > 0 && Number.isFinite(age) && age >= -60_000 && age < TRAIN_FRESH_MS
}

export function isUpcoming(update: StationUpdate, now: number) {
  return update.at >= now - 60_000 && update.at <= now + WINDOW_MS &&
    isPublicFeedFresh(update.observedAt, now)
}

export function decodePublicFeed(bytes: Uint8Array, now: number): PublicFeed {
  const { header, entity } = gtfs.FeedMessage.decode(bytes)
  const updatedAt = millis(header.timestamp)
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) throw new Error('Train feed has no valid update time')
  const positions: PublicPosition[] = []
  const updates: StationUpdate[] = []
  const segments: TrainSegment[] = []
  const labels = new Map<string, string>()

  for (const { vehicle, isDeleted } of entity) {
    if (isDeleted || !vehicle) continue
    const id = vehicle.vehicle?.id
    const label = vehicle.vehicle?.label
    if (id && label) labels.set(id, label)
    const number = vehicle.trip?.routeId
    const p = vehicle.position
    const observedAt = millis(vehicle.timestamp)
    if (!id || !number || !p || !isPublicFeedFresh(observedAt, now)) continue
    // The publisher estimates positions across the network. Restrict the map to the
    // Guwahati area without treating this bounding box as a railway track match.
    if (p.latitude < 26.135 || p.latitude > 26.221 || p.longitude < 91.688 || p.longitude > 91.836) continue
    positions.push({
      id, number, name: displayName(number, label),
      latitude: p.latitude, longitude: p.longitude, observedAt,
    })
  }

  for (const { id, isDeleted, tripUpdate } of entity) {
    if (isDeleted || !tripUpdate || tripUpdate.trip.scheduleRelationship === gtfs.TripDescriptor.ScheduleRelationship.CANCELED) continue
    const number = tripUpdate.trip.routeId
    const observedAt = millis(tripUpdate.timestamp)
    if (!number || !isPublicFeedFresh(observedAt, now)) continue
    const name = displayName(number, labels.get(tripUpdate.vehicle?.id ?? ''))
    const visited: { station: Station; enter: number; leave: number }[] = []
    const stops = [...(tripUpdate.stopTimeUpdate ?? [])].sort((left, right) => (left.stopSequence ?? 0) - (right.stopSequence ?? 0))
    for (const stop of stops) {
      const station = stop.stopId as Station
      if (!Object.hasOwn(PUBLIC_FEED_STATIONS, station) || stop.scheduleRelationship === gtfs.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED) continue
      const event = millis(stop.arrival?.time) > 0 ? stop.arrival : stop.departure
      const at = millis(event?.time)
      const update: StationUpdate = {
        id: id + ':' + station + ':' + stop.stopSequence, number, name, station, at, observedAt,
        kind: event === stop.arrival ? 'Arrival' : 'Departure',
        delay: event && Object.hasOwn(event, 'delay') && event.delay != null ? Math.round(event.delay / 60) : undefined,
      }
      if (isUpcoming(update, now)) updates.push(update)
      if (at > 0) {
        const departure = millis(stop.departure?.time)
        visited.push({ station, enter: at, leave: departure > 0 ? departure : at })
      }
    }
    for (let index = 1; index < visited.length; index += 1) {
      const from = visited[index - 1]
      const to = visited[index]
      const duration = to.enter - from.leave
      if (from.station === to.station || duration < 60_000 || duration > 60 * 60_000) continue
      segments.push({ id: id + ':' + index, number, name, observedAt, from: from.station, to: to.station, start: from.leave, end: to.enter })
    }
  }

  return {
    updatedAt,
    positions,
    segments,
    updates: updates.sort((left, right) => left.at - right.at),
  }
}

function displayName(number: string, label?: string | null) {
  const name = label?.trim()
  return name?.startsWith(number + ' ') ? name.slice(number.length + 1) : name || 'Passenger train'
}

export async function fetchPublicFeed(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('Train feed returned HTTP ' + response.status)
  return decodePublicFeed(new Uint8Array(await response.arrayBuffer()), Date.now())
}
