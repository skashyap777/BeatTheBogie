import assert from 'node:assert/strict'
import test from 'node:test'
import bindings from 'gtfs-realtime-bindings'
import { decodePublicFeed, isPublicFeedFresh, isUpcoming, nextPassage, projectTrains, type TrainSegment } from '../src/public-feed.ts'

const gtfs = bindings.transit_realtime
const now = new Date('2026-12-23T12:00:00Z').getTime()
const seconds = now / 1000
const trip = { routeId: '15946' }
const vehicle = { id: '15946:20261223', label: '15946 DBRG LTT EXP' }

test('maps a real GTFS message to Guwahati positions and a station board', () => {
  const packet = gtfs.FeedMessage.encode({
    header: { gtfsRealtimeVersion: '2.0', timestamp: seconds },
    entity: [
      { id: 'vehicle', vehicle: { trip, vehicle, timestamp: seconds - 60, position: { latitude: 26.18, longitude: 91.75 } } },
      { id: 'outside', vehicle: { trip, vehicle: { id: 'outside' }, timestamp: seconds, position: { latitude: 27, longitude: 92 } } },
      { id: 'stale', vehicle: { trip, vehicle: { id: 'stale' }, timestamp: seconds - 601, position: { latitude: 26.18, longitude: 91.75 } } },
      { id: 'updates', tripUpdate: { trip, vehicle, timestamp: seconds - 10, stopTimeUpdate: [
        { stopId: 'GHY', stopSequence: 2, arrival: { time: seconds + 180, delay: 120 } },
        { stopId: 'KYQ', stopSequence: 3, departure: { time: seconds + 300 } },
        { stopId: 'NNGE', stopSequence: 4, arrival: { time: seconds + 600 }, scheduleRelationship: gtfs.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED },
        { stopId: 'NJP', stopSequence: 5, arrival: { time: seconds + 900 } },
      ] } },
    ],
  }).finish()

  const feed = decodePublicFeed(packet, now)
  assert.equal(feed.updatedAt, now)
  assert.equal(feed.positions.length, 1)
  assert.equal(feed.positions[0].name, 'DBRG LTT EXP')
  assert.deepEqual(feed.updates.map(({ station, kind, delay }) => [station, kind, delay]), [
    ['GHY', 'Arrival', 2], ['KYQ', 'Departure', undefined],
  ])
  assert.equal(feed.segments.length, 1)
  assert.equal(nextPassage(feed.segments, 3.55, now)?.at, now + 240_000)
  assert.equal(isUpcoming(feed.updates[0], now), true)
  assert.equal(isUpcoming(feed.updates[0], now + 5 * 60_000), false)
})

test('rejects timestamp-free feeds and treats old snapshots as stale', () => {
  const packet = gtfs.FeedMessage.encode({ header: { gtfsRealtimeVersion: '2.0' } }).finish()
  assert.throws(() => decodePublicFeed(packet, now), /valid update time/)
  assert.equal(isPublicFeedFresh(now - 600_000, now), false)
  assert.equal(isPublicFeedFresh(now + 61_000, now), false)
  assert.equal(isPublicFeedFresh(now - 90_000, now), true)
})

test('projects a moving train only during its fresh station segment', () => {
  const segment: TrainSegment = {
    id: 'local', number: '15946', name: 'Local express', from: 'GHY', to: 'KYQ',
    start: now, end: now + 8 * 60_000, observedAt: now,
  }
  assert.equal(nextPassage([segment], 3.55, now)?.at, now + 4 * 60_000)
  assert.equal(nextPassage([segment], 10, now), undefined)
  assert.equal(projectTrains([segment], now - 1).length, 0)
  const [position] = projectTrains([segment], now + 4 * 60_000)
  assert.equal(position.direction, -1)
  assert.equal(position.km, 3.55)
  assert.equal(projectTrains([segment], segment.end).length, 0)
  assert.equal(nextPassage([{ ...segment, observedAt: now - 600_000 }], 3.55, now), undefined)
})
