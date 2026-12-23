import assert from 'node:assert/strict'
import test from 'node:test'
import { crossings, freshTrains, nearestGate, predict, simulateTrains, TRAIN_FRESH_MS, type Train } from '../src/domain.ts'

const now = Date.parse('2026-12-23T12:00:00Z')
const gate = { ...crossings[4], km: 5 }

function train(km: number, overrides: Partial<Train> = {}): Train {
  return { id: '12424', number: '12424', name: 'Rajdhani', direction: 1, km, speed: 60, length: 540, source: 'gps', observedAt: now, ...overrides }
}

test('classifies approach and clearance in both directions', () => {
  assert.equal(predict(gate, [train(2)], now).status, 'hurry')
  assert.equal(predict(gate, [train(8, { direction: -1 })], now).status, 'hurry')
  assert.equal(predict(gate, [train(8, { direction: 1 })], now).status, 'go')
  assert.equal(predict(gate, [train(4)], now).status, 'wait')
  assert.equal(predict(gate, [train(5.6)], now).status, 'wait')
  assert.equal(predict(gate, [train(5.73)], now).status, 'go')
})

test('uses the distance thresholds and rounds countdowns up', () => {
  const origin = { ...gate, km: 0 }
  assert.equal(predict(origin, [train(-1.85)], now).status, 'wait')
  assert.equal(predict(origin, [train(-1.851)], now).status, 'hurry')
  assert.equal(predict(origin, [train(-3.3)], now).status, 'hurry')
  assert.equal(predict(origin, [train(-3.301)], now).status, 'go')
  assert.equal(predict(origin, [train(.72)], now).status, 'wait')
  assert.equal(predict(gate, [train(2)], now).minutes, 2)
  assert.equal(predict(gate, [train(4)], now).minutes, 3)
})

test('uses the last clearing train when passages overlap', () => {
  const result = predict(gate, [train(4.5), train(7.5, { id: '12423', direction: -1, speed: 45 })], now)
  assert.equal(result.status, 'wait')
  assert.equal(result.train?.id, '12423')
  assert.equal(result.minutes, 6)
})

test('a stopped train suppresses the countdown', () => {
  const result = predict(gate, [train(4.5, { speed: 0 })], now)
  assert.equal(result.status, 'wait')
  assert.equal(result.minutes, undefined)
})

test('drops stale positions and trains that leave the corridor', () => {
  assert.deepEqual(freshTrains([train(4, { observedAt: now - TRAIN_FRESH_MS })], now), [])
  assert.deepEqual(freshTrains([train(13, { observedAt: now - 60_000 })], now), [])
  assert.deepEqual(freshTrains([train(4, { source: 'outside_corridor' })], now), [])
  const positioned = freshTrains([train(4, { observedAt: now - 60_000 })], now)[0]
  assert.equal(positioned.km, 5)
  assert.equal(positioned.observedAt, now - 60_000)
  assert.equal(predict(gate, [], now).status, 'unknown')
})

test('marks conflicting reports and ignores expired reports', () => {
  const report = { gateId: gate.id, status: 'open' as const, at: now - 30_000 }
  assert.equal(predict(gate, [train(4.5)], now, report).conflict, true)
  assert.equal(predict(gate, [], now, report).status, 'go')
  assert.equal(predict(gate, [], now, { ...report, at: now - 600_000 }).status, 'unknown')
  assert.equal(predict(gate, [train(1)], now, { ...report, status: 'closed' }).conflict, true)
})

test('demo has both directions and all three actionable statuses', () => {
  const trains = simulateTrains(0)
  assert.deepEqual(trains.map(({ direction }) => direction), [1, -1])
  assert.deepEqual(new Set(crossings.map((crossing) => predict(crossing, trains, now).status)), new Set(['go', 'wait', 'hurry']))
  assert.ok(simulateTrains(86_400_000).every(({ km }) => km >= 0 && km < 13.5))
})

test('selects the closest crossing using geographic coordinates', () => {
  assert.equal(nearestGate(crossings, 26.18892, 91.7843).id, 'LC-2')
})
