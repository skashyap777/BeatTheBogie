export const CORRIDOR_KM = 13.5
export const TRAIN_FRESH_MS = 10 * 60_000
export const REPORT_FRESH_MS = 10 * 60_000

export type Status = 'go' | 'hurry' | 'wait' | 'unknown'
export type Gate = {
  id: string
  locality: string
  km: number
  latitude: number
  longitude: number
  detour: string
  minutes: number
  extraKm: number
}
export type Train = {
  id: string
  number: string
  name: string
  direction: 1 | -1
  km: number
  speed: number
  length: number
  source: string
  observedAt: number
  delay?: number
}
export type Report = { gateId: string; status: 'open' | 'closed'; at: number }
export type Prediction = {
  status: Status
  minutes?: number
  train?: Train
  report?: Report
  conflict?: boolean
}

function crossing(id: string, locality: string, km: number, latitude: number, longitude: number, detour: string, minutes: number, extraKm: number): Gate {
  return { id, locality, km, latitude, longitude, detour, minutes, extraKm }
}

export const crossings = [
  crossing('LC-9', 'Maligaon / KYQ Throat', 1.1, 26.1612, 91.7055, 'Maligaon Nilachal Flyover', 6, 1.2),
  crossing('LC-8', 'Bharalumukh 1 / Kumarpara', 3.1, 26.1728, 91.7294, 'Bharalumukh ROB / Santipur Detour', 9, 1.8),
  crossing('LC-8B', 'Bharalumukh 2 / Santipur', 3.6, 26.1742, 91.7335, 'Bharalumukh ROB / AT Road Flyover', 8, 1.5),
  crossing('LC-7', 'Machkhowa / Athgaon', 4.1, 26.1755, 91.7368, 'Athgaon Flyover Bridge', 7, 1.1),
  crossing('LC-6', 'Fancy Bazar Crossing', 5, 26.1782, 91.7432, 'Athgaon / Panbazar ROB Split', 8, 1.4),
  crossing('LC-4', 'Lakhtokia / Panbazar', 6.1, 26.1815, 91.7495, 'Panbazar ROB Overbridge', 5, 0.8),
  crossing('LC-2', 'Bamunimaidam / Chandmari', 9.8, 26.1889, 91.7842, 'Chandmari Flyover via Rajgarh', 7, 1.5),
  crossing('LC-1', 'Narangi / Birkuchi Gate', 12.6, 26.1795, 91.816, 'Six Mile / VIP Road Bypass', 11, 2.6),
]

const demoFleet: Train[] = [
  { id: '12424', number: '12424', name: 'DBRT Rajdhani', direction: 1, km: 1.8, speed: 36, length: 540, source: 'simulation', observedAt: 0 },
  { id: '12423', number: '12423', name: 'DBRT Rajdhani', direction: -1, km: 10.4, speed: 42, length: 540, source: 'simulation', observedAt: 0 },
]

export function simulateTrains(elapsedMs: number) {
  return demoFleet.map((train) => {
    const km = train.km + train.direction * train.speed * elapsedMs * 2.5 / 3_600_000
    return { ...train, km: ((km % CORRIDOR_KM) + CORRIDOR_KM) % CORRIDOR_KM }
  })
}

export function freshTrains(trains: Train[], now: number) {
  return trains.flatMap((train) => {
    const age = now - train.observedAt
    if (!Number.isFinite(age) || age < -60_000 || age >= TRAIN_FRESH_MS || ['outside_corridor', 'simulation'].includes(train.source)) return []
    const km = train.km + train.direction * train.speed * Math.max(0, age) / 3_600_000
    return km >= 0 && km <= CORRIDOR_KM ? [{ ...train, km }] : []
  })
}

export function predict(gate: Gate, trains: Train[], now: number, latest?: Report): Prediction {
  const report = latest && now - latest.at < REPORT_FRESH_MS && latest.at <= now ? latest : undefined
  const passages = trains.map((train) => {
    const distance = (gate.km - train.km) * train.direction
    const rear = (train.length + 180) / 1000
    const speedPerMinute = train.speed / 60
    return {
      train,
      distance,
      withinClosure: distance <= 1.85 && distance >= -rear,
      untilClosure: speedPerMinute > 0 ? (distance - 1.85) / speedPerMinute : Infinity,
      untilClear: speedPerMinute > 0 ? (distance + rear) / speedPerMinute + 0.8 : Infinity,
    }
  })
  const closed = passages.filter((passage) => passage.withinClosure)
  const approaching = passages.filter(({ distance }) => distance > 1.85 && distance <= 3.3)
    .sort((left, right) => left.untilClosure - right.untilClosure || left.distance - right.distance)
  const nearest = passages.filter(({ distance }) => distance >= 0)
    .sort((left, right) => left.distance - right.distance)[0]
  let prediction: Prediction

  if (closed.length) {
    let last = closed.reduce((left, right) => left.untilClear >= right.untilClear ? left : right)
    for (const passage of approaching) {
      if (Number.isFinite(passage.untilClosure) && passage.untilClosure <= last.untilClear && passage.untilClear > last.untilClear) last = passage
    }
    prediction = { status: 'wait', minutes: rounded(last.untilClear), train: last.train }
  } else if (approaching.length) {
    const next = approaching[0]
    prediction = { status: 'hurry', minutes: rounded(next.untilClosure), train: next.train }
  } else {
    prediction = { status: trains.length ? 'go' : 'unknown', train: nearest?.train }
  }

  if (report?.status === 'closed') return {
    status: 'wait', train: prediction.train, report,
    conflict: prediction.status === 'go',
  }
  if (report?.status === 'open' && prediction.status === 'unknown') return { status: 'go', report }
  return { ...prediction, report, conflict: report?.status === 'open' && prediction.status === 'wait' }
}

function rounded(value: number) {
  return Number.isFinite(value) ? Math.max(1, Math.ceil(value)) : undefined
}

export function nearestGate(gates: Gate[], latitude: number, longitude: number): Gate {
  const radians = Math.PI / 180
  function distance(gate: Gate) {
    const lat = (gate.latitude - latitude) * radians / 2
    const lon = (gate.longitude - longitude) * radians / 2
    return Math.sin(lat) ** 2 + Math.cos(latitude * radians) * Math.cos(gate.latitude * radians) * Math.sin(lon) ** 2
  }
  return gates.reduce((nearest, gate) => distance(gate) < distance(nearest) ? gate : nearest)
}

export const statusLabels: Record<Status, string> = {
  go: 'Likely open', hurry: 'Closing soon', wait: 'Likely closed', unknown: 'Status unknown',
}

export function ageLabel(timestamp: number, now: number) {
  const age = Math.max(0, now - timestamp)
  if (age < 60_000) return 'just now'
  const minutes = Math.floor(age / 60_000)
  if (minutes < 60) return minutes + ' min ago'
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? hours + ' hr ago' : Math.floor(hours / 24) + 'd ago'
}
