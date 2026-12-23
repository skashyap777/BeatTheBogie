import { createClient } from '@supabase/supabase-js'
import { crossings, type Gate, type Report, type Train } from './domain.ts'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const client = url && key ? createClient(url, key) : null

export type Snapshot = { gates: Gate[]; trains: Train[]; reports: Report[]; reportsAvailable: boolean; trainsAvailable: boolean }
type Row = Record<string, unknown>

function number(value: unknown, fallback: number) {
  if (value == null || value === '') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function readReport(row: Row | null | undefined): Report | null {
  if (!row) return null
  const at = Date.parse(String(row.created_at))
  if (!Number.isFinite(at) || (row.status !== 'open' && row.status !== 'closed')) return null
  return { gateId: String(row.gate_id), status: row.status, at }
}

export async function loadSnapshot(signal?: AbortSignal): Promise<Snapshot> {
  if (!client) throw new Error('Supabase is unconfigured')
  const gatesQuery = client.from('rail_gates').select('*')
  const trainQuery = client.from('live_corridor_trains').select('*')
  const reportQuery = client.rpc('btb_latest_reports')
  const [gateResult, trainResult, reportResult] = await Promise.all([
    signal ? gatesQuery.abortSignal(signal) : gatesQuery,
    signal ? trainQuery.abortSignal(signal) : trainQuery,
    signal ? reportQuery.abortSignal(signal) : reportQuery,
  ])
  if (gateResult.error && trainResult.error && reportResult.error) throw new Error('Could not refresh corridor data')
  const gateRows = new Map<string, Row>((gateResult.data ?? []).map((row) => [String(row.id), row]))
  const gates = crossings.map((gate) => {
    const row = gateRows.get(gate.id)
    if (!row) return gate
    return {
      ...gate,
      locality: String(row.locality ?? gate.locality),
      km: number(row.track_km, gate.km),
      latitude: number(row.latitude, gate.latitude),
      longitude: number(row.longitude, gate.longitude),
      detour: String(row.flyover_detour ?? row.flyover_alternative ?? gate.detour),
      minutes: number(row.detour_minutes ?? row.detour_time_min, gate.minutes),
      extraKm: number(row.detour_extra_km, gate.extraKm),
    }
  }).sort((left, right) => left.km - right.km)
  const trains: Train[] = (trainResult.data ?? []).flatMap((row) => {
    const km = number(row.track_km, NaN)
    const observedAt = Date.parse(String(row.observed_at ?? row.updated_at))
    const direction = number(row.direction, 0)
    if (!Number.isFinite(km) || !Number.isFinite(observedAt) || (direction !== 1 && direction !== -1)) return []
    return [{
      id: String(row.id),
      number: String(row.train_number ?? row.id),
      name: String(row.train_name ?? 'Corridor train'),
      direction,
      km,
      speed: Math.max(0, number(row.speed_kmh, 0)),
      length: Math.max(0, number(row.length_meters, 540)),
      source: String(row.position_source ?? 'estimate'),
      observedAt,
      delay: number(row.delay_minutes, 0),
    }]
  })
  const reports = Array.isArray(reportResult.data)
    ? (reportResult.data as Row[]).flatMap((row) => readReport(row) ?? [])
    : []
  return { gates, trains, reports, reportsAvailable: !reportResult.error, trainsAvailable: !trainResult.error }
}

export async function submitReport(gateId: string, status: Report['status']): Promise<Report> {
  if (!client) throw new Error('Supabase is unconfigured')
  const { data, error } = await client.rpc('btb_submit_report', { crossing_id: gateId, crossing_status: status })
  if (error?.code === 'P0001') throw new Error('A report was just received for this crossing. Please try again shortly.')
  if (error) throw new Error('The report could not be submitted. Try again.')
  const report = readReport(Array.isArray(data) ? data[0] : data)
  if (!report) throw new Error('The server did not confirm the report. Try again.')
  return report
}
