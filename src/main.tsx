import { lazy, StrictMode, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft, ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, CircleHelp,
  Clock3, Flag, LocateFixed, Map as MapIcon, MapPin, Radio, Route, TrainFront, X,
} from 'lucide-react'
import { client, loadSnapshot, submitReport, type Snapshot } from './data.ts'
import {
  ageLabel, CORRIDOR_KM, TRAIN_FRESH_MS, crossings, freshTrains, nearestGate, predict, simulateTrains,
  statusLabels, type Gate, type Prediction, type Report, type Train,
} from './domain.ts'
import { FeedStatus, TrainBoard, usePublicTrains } from './live-trains.tsx'
import { isPublicFeedFresh, nextPassage, projectTrains, PUBLIC_FEED_STATIONS, type Passage, type PublicPosition } from './public-feed.ts'
import './styles.css'

const CrossingMap = lazy(() => import('./crossing-map.tsx'))
const pageParams = new URLSearchParams(window.location.search)
const isDemo = pageParams.get('demo') === '1'
const initialGate = pageParams.get('gate') || 'LC-7'

function modeUrl(demo: boolean, gate: string) {
  const params = new URLSearchParams({ gate })
  if (demo) params.set('demo', '1')
  return '?' + params.toString()
}

type Modal = 'about' | 'detour' | 'report'
const initialTime = Date.now()
const stationMarks = [
  { code: 'KYQ', name: 'Kamakhya', km: 0 },
  { code: 'GHY', name: 'Guwahati Jn', km: 7.1 },
  { code: 'NNGE', name: 'Narangi', km: 13.5 },
]

function useClock() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(interval)
  }, [])
  return now
}

function useCorridor(enabled: boolean) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>(client ? 'loading' : 'ready')

  useEffect(() => {
    if (!client || !enabled) return
    const controller = new AbortController()
    let refreshing = false
    async function refresh() {
      if (refreshing || controller.signal.aborted) return
      refreshing = true
      const timeout = AbortSignal.timeout(8_000)
      try {
        const data = await loadSnapshot(AbortSignal.any([controller.signal, timeout]))
        if (!controller.signal.aborted) {
          setSnapshot((previous) => {
            return {
              ...data,
              reports: data.reportsAvailable ? data.reports : previous?.reports ?? [],
              trains: data.trainsAvailable ? data.trains : previous?.trains ?? [],
            }
          })
          setPhase('ready')
        }
      } catch {
        if (!controller.signal.aborted) {
          setPhase('error')
          setSnapshot((previous) => previous && { ...previous, reportsAvailable: false, trainsAvailable: false })
        }
      } finally {
        refreshing = false
      }
    }
    void refresh()
    const interval = window.setInterval(refresh, 20_000)
    window.addEventListener('online', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      controller.abort()
      window.clearInterval(interval)
      window.removeEventListener('online', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [enabled])
  return { snapshot, phase }
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const opener = document.activeElement
    const element = dialog.current
    element?.showModal()
    return () => {
      element?.close()
      if (opener instanceof HTMLElement) opener.focus()
    }
  }, [])

  return <dialog ref={dialog} aria-labelledby="dialog-title" onCancel={(event) => {
    event.preventDefault()
    onClose()
  }} onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="dialog-content">
      <div className="dialog-header">
        <h2 id="dialog-title">{title}</h2>
        <button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button>
      </div>
      {children}
    </div>
  </dialog>
}

function Barrier() {
  return <svg className="barrier" viewBox="0 0 360 260" fill="none" aria-hidden="true">
    <defs>
      <pattern id="barrier-grid" width="24" height="24" patternUnits="userSpaceOnUse">
        <path d="M24 0H0v24" stroke="currentColor" strokeOpacity=".14" />
      </pattern>
      <radialGradient id="barrier-fade">
        <stop offset="10%" stopColor="white" />
        <stop offset="95%" stopColor="black" />
      </radialGradient>
      <mask id="barrier-mask"><rect width="360" height="260" fill="url(#barrier-fade)" /></mask>
    </defs>
    <g mask="url(#barrier-mask)">
      <rect width="360" height="260" fill="url(#barrier-grid)" />
      <circle cx="205" cy="141" r="78" stroke="currentColor" opacity=".22" />
      <circle cx="205" cy="141" r="109" stroke="currentColor" opacity=".16" strokeDasharray="3 7" />
      <path d="M55 212h246m-228 8h220" stroke="currentColor" opacity=".4" />
    </g>
    <path d="M157 207h45m-35 0v-57a10 10 0 0 1 20 0v57m-17-20h14" stroke="currentColor" strokeWidth="2" opacity=".8" />
    <g className="barrier-arm">
      <path d="M178 146h122v12H178z" fill="#15182a" stroke="currentColor" strokeWidth="2" />
      <path d="m192 147-7 10m25-10-7 10m25-10-7 10m25-10-7 10m25-10-7 10m25-10-7 10m25-10-7 10" stroke="currentColor" strokeWidth="4" opacity=".75" />
    </g>
    <circle cx="177" cy="152" r="9" fill="#15182a" stroke="currentColor" strokeWidth="2" />
    <circle cx="177" cy="152" r="3" fill="currentColor" />
  </svg>
}

function CrossingCard({ gate, prediction, passage, now, demo, onStep, onDetour }: {
  gate: Gate; prediction: Prediction; passage?: Passage; now: number; demo: boolean; onStep: (direction: number) => void; onDetour: () => void
}) {
  const { status, minutes, train, report, conflict } = prediction
  const statusCopy = status === 'wait' && report?.status === 'closed' ? 'Reported closed'
    : status === 'go' && report && !train ? 'Reported open' : statusLabels[status]
  const subtext = conflict ? 'A commuter report differs from the train estimate.'
    : status === 'hurry' && minutes ? 'May close in ~' + minutes + ' min'
    : status === 'wait' && minutes ? 'May clear in ~' + minutes + ' min'
    : status === 'unknown' ? 'Waiting for crossing data.'
    : report ? 'Recent observation from a commuter'
    : status === 'go' ? 'No nearby monitored train is predicted to close this gate.'
    : status === 'hurry' ? 'A monitored train is approaching.'
    : 'A monitored train may be passing this crossing.'
  return <section className={'panel crossing-card ' + status} id="selected-crossing" aria-label="Selected crossing">
    <Barrier />
    <div className="crossing-top">
      <div><span className="crossing-id">{gate.id}</span><h2>{gate.locality}</h2></div>
      <div className="stepper">
        <button className="icon-button" aria-label="Previous crossing" onClick={() => onStep(-1)}><ChevronLeft size={19} /></button>
        <button className="icon-button" aria-label="Next crossing" onClick={() => onStep(1)}><ChevronRight size={19} /></button>
      </div>
    </div>
    <div className="crossing-state">
      {demo && <span className="simulation-tag">Simulation</span>}
      <span className="state-caption"><i className="dot" />{statusCopy}</span>
      <p className="status-word">{status === 'unknown' ? 'Unknown' : status.toUpperCase()}</p>
      <p className="status-description">{subtext}</p>
    </div>
    {!demo && <PassageDisplay passage={passage} now={now} />}
    {report && <p className="crossing-report"><Flag size={13} /> Reported {report.status} · {ageLabel(report.at, now)}</p>}
    <div className="crossing-bottom">
      {train ? <div className="train-context">
        <div className="train-avatar"><TrainFront size={18} /></div>
        <div><strong>{demo ? 'Simulated train' : 'Train near crossing'}</strong>
          <small>{train.direction === 1 ? 'Eastbound' : 'Westbound'} · {Math.abs(train.km - gate.km).toFixed(1)} km{!demo && ' · ' + (train.source === 'gps' ? 'GPS' : 'Station estimate') + ' · ' + ageLabel(train.observedAt, now)}</small>
        </div>
      </div> : <div className="train-context">
        <div className="train-avatar"><Radio size={18} /></div>
        <div><strong>{report ? 'Commuter observation' : 'Crossing status unavailable'}</strong><small>{report ? (demo ? 'Demo report · ' : 'Reported ') + ageLabel(report.at, now) : 'Check the live board for station updates'}</small></div>
      </div>}
      {status !== 'go' && <button className="text-button detour-link" onClick={onDetour}>View detour <ArrowUpRight size={16} /></button>}
    </div>
  </section>
}

const passageTime = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })

function PassageDisplay({ passage, now }: { passage?: Passage; now: number }) {
  const minutes = passage ? Math.ceil((passage.at - now) / 60_000) : 0
  return <div className={'passage-display' + (passage ? ' passage-active' : '')}>
    <div className="passage-symbol"><TrainFront size={20} /></div>
    {passage ? <div className="passage-content">
      <p className="passage-kicker">Estimated train passing</p>
      <p className="passage-eta">{minutes > 0 ? '~' + minutes + ' min' : 'Due around now'}</p>
      <p>Around {passageTime.format(passage.at)} IST</p>
      <p className="passage-source">{PUBLIC_FEED_STATIONS[passage.from]} → {PUBLIC_FEED_STATIONS[passage.to]} · Station-based estimate</p>
    </div> : <div className="passage-content">
      <p className="passage-kicker">Next train passing</p>
      <p>No estimate yet. Waiting for updates from both ends of this track segment.</p>
    </div>}
  </div>
}

function Corridor({ gates, gateId, trains, predictions, passages, onSelect, positions, userPosition }: {
  gates: Gate[]; gateId: string; trains: Pick<Train, 'id' | 'direction' | 'km' | 'source'>[]; predictions: Map<string, Prediction>; passages: Map<string, Passage | undefined>; onSelect: (id: string) => void
  positions: PublicPosition[]; userPosition?: { latitude: number; longitude: number }
}) {
  const [view, setView] = useState<'tracks' | 'map'>('tracks')
  const selectedGate = gates.find((gate) => gate.id === gateId)!
  const fraction = (km: number) => 100 * km / CORRIDOR_KM + '%'
  return <section className="panel corridor-card" aria-labelledby="corridor-title">
    <div className="section-top">
      <div><h2 id="corridor-title">Corridor overview</h2><p>Kamakhya to Narangi</p></div>
      <div className="distance"><Route size={15} /> 13.5 km</div>
    </div>
    <div className="view-switch" role="group" aria-label="Corridor view">
      <button aria-pressed={view === 'tracks'} onClick={() => setView('tracks')}><Route size={15} /> 3D tracks</button>
      <button aria-pressed={view === 'map'} onClick={() => setView('map')}><MapIcon size={15} /> Street map</button>
    </div>
    {view === 'map' ? <div className="map-view">
      <Suspense fallback={<p className="train-board-empty">Loading map…</p>}>
        <CrossingMap gates={gates} gateId={gateId} positions={positions} userPosition={userPosition} onSelect={onSelect} />
      </Suspense>
      <a className="text-button" href={mapsSearch(selectedGate.latitude + ',' + selectedGate.longitude)} target="_blank" rel="noreferrer">
        Open {gateId} in Google Maps <ArrowUpRight size={15} />
      </a>
    </div> : <div className="corridor-diagram">
      <div className="diagram-inner">
        <div className="rail-bed" aria-hidden="true" />
        {stationMarks.map(({ km, code, name }) => <div className={'station station-' + code} style={{ left: fraction(km) }} key={code}>
          <strong>{code} <span>{km.toFixed(1)} km</span></strong><small>{name}</small><span className="station-guide" />
        </div>)}
        <div className="rail rail-east" /><div className="rail rail-west" />
        <div className="track-pins">
          {gates.map((gate) => <span key={gate.id}
            className={'track-pin ' + predictions.get(gate.id)?.status + (gate.id === gateId ? ' selected' : '')}
            style={{ left: fraction(gate.km) }} aria-hidden="true" />)}
        </div>
        {trains.map((train) => {
          const direction = train.direction === 1 ? 'East' : 'West'
          const source = train.source === 'simulation' ? 'Simulated' : train.source === 'gps' ? 'GPS' : 'Estimated'
          const label = source + ' train position · ' + direction + 'bound'
          return <div key={train.id} className={'train-marker ' + direction.toLowerCase() + (train.source === 'gtfs_projection' ? ' projected' : '')}
            style={{ left: fraction(train.km) }} role="img" aria-label={label} title={label}>
            <TrainFront size={14} aria-hidden="true" /><span aria-hidden="true">{direction}</span>
          </div>
        })}
      </div>
      {trains.some((train) => train.source === 'gtfs_projection') && <p className="track-estimate-note">Moving markers show estimated train positions.</p>}
      <div className="direction-key"><span className="east"><ArrowRight size={13} /> Eastbound</span><span className="west"><ArrowLeft size={13} /> Westbound</span></div>
    </div>}
    <div className="gate-list-title"><h3>Crossings</h3><span>{gates.length} gates</span></div>
    <div className="gate-list" aria-label="Choose a crossing">
      {gates.map((gate) => {
        const status = predictions.get(gate.id)?.status ?? 'unknown'
        const passage = passages.get(gate.id)
        return <button key={gate.id} className={'gate-control ' + status} aria-pressed={gate.id === gateId}
          aria-label={gate.id + ' ' + gate.locality + ', ' + statusLabels[status]} onClick={() => onSelect(gate.id)}>
          <i className="dot" /><span><strong>{gate.id}</strong><small>{gate.locality}</small><small className="gate-status">{statusLabels[status]}</small>{passage && <small className="gate-passage">Train ~{passageTime.format(passage.at)}</small>}</span><ChevronRight size={15} className="gate-chevron" />
        </button>
      })}
    </div>
  </section>
}

function mapsSearch(query: string) {
  return 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query }).toString()
}

function App() {
  const now = useClock()
  const demo = isDemo
  const { snapshot, phase } = useCorridor(!demo)
  const live = usePublicTrains(!demo)
  const feedFresh = live.data && isPublicFeedFresh(live.data.updatedAt, now)
  const observationClock = Math.floor(now / 15_000) * 15_000
  const positions = useMemo(() => feedFresh && live.data
    ? live.data.positions.filter((position) => isPublicFeedFresh(position.observedAt, observationClock)) : [],
    [feedFresh, live.data, observationClock])
  const gates = snapshot?.gates ?? crossings
  const [gateId, setGateId] = useState(initialGate)
  const gate = gates.find(({ id }) => id === gateId) ?? gates[0]
  const [modal, setModal] = useState<Modal | null>(null)
  const [localReports, setLocalReports] = useState<Report[]>([])
  const [choice, setChoice] = useState<Report['status']>()
  const [sending, setSending] = useState(false)
  const [reportError, setReportError] = useState('')
  const [notice, setNotice] = useState('')
  const [locating, setLocating] = useState(false)
  const [userPosition, setUserPosition] = useState<{ latitude: number; longitude: number }>()

  const trains = demo ? simulateTrains(now - initialTime) : freshTrains(snapshot?.trains ?? [], now)
  const segments = !demo && feedFresh ? live.data?.segments ?? [] : []
  const passages = new Map(gates.map((crossing) => [crossing.id, nextPassage(segments, crossing.km, now)]))
  const projections = projectTrains(segments, now)
  const observedServices = new Set(trains.map(({ number }) => number))
  const viewTrains = [...trains, ...projections.filter(({ number }) => !observedServices.has(number)).map((train) => ({
    ...train, direction: train.direction === 1 ? 1 as const : -1 as const,
  }))]
  const predictions = new Map(gates.map((crossing) => {
    const report = [...(snapshot?.reports ?? []), ...localReports]
      .filter(({ gateId: id }) => id === crossing.id)
      .sort((left, right) => right.at - left.at)[0]
    return [crossing.id, predict(crossing, trains, now, report)]
  }))
  const prediction = predictions.get(gate.id)!
  const stale = snapshot?.trains.some((train) => now - train.observedAt >= TRAIN_FRESH_MS)
  const feed = demo ? 'Simulation' : feedFresh ? 'Station feed live' : trains.length ? 'Corridor data live'
    : live.phase === 'loading' || (client && phase === 'loading') ? 'Connecting'
    : live.data || stale ? 'Stale data' : 'Feed offline'

  function moveGate(direction: number) {
    const index = gates.findIndex(({ id }) => id === gate.id)
    setGateId(gates[(index + direction + gates.length) % gates.length].id)
  }

  function locate() {
    setNotice('')
    if (!navigator.geolocation) {
      setNotice('Location isn’t available. Choose any crossing from the list.')
      return
    }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      const closest = nearestGate(gates, coords.latitude, coords.longitude)
      setUserPosition({ latitude: coords.latitude, longitude: coords.longitude })
      setGateId(closest.id)
      setLocating(false)
      setNotice('Nearest crossing selected: ' + closest.id + '.')
    }, () => {
      setLocating(false)
      setNotice('Couldn’t get your location. Choose any crossing from the list.')
    }, { timeout: 8_000, maximumAge: 60_000 })
  }

  function openReport() {
    setChoice(undefined)
    setReportError('')
    setModal('report')
  }

  async function sendReport() {
    if (!choice || sending) return
    setSending(true)
    setReportError('')
    try {
      const report = demo ? { gateId: gate.id, status: choice, at: Date.now() } : await submitReport(gate.id, choice)
      setLocalReports((previous) => [...previous.filter(({ gateId }) => gateId !== report.gateId), report])
      setNotice(demo ? 'Demo report recorded for ' + gate.id + '.' : 'Report submitted for ' + gate.id + '.')
      setModal(null)
    } catch (error) {
      setReportError(error instanceof Error ? error.message : 'Couldn’t submit your report.')
    } finally {
      setSending(false)
    }
  }

  return <>
    <header className="topbar">
      <div className="wrap topbar-content">
        <a href="./" className="brand" aria-label="BeatTheBogie home">
          <span className="brand-icon"><TrainFront size={22} strokeWidth={2.35} /></span>
          <span>BeatThe<span className="brand-accent">Bogie</span></span>
        </a>
        <div className="header-actions">
          <span className={'feed ' + (feedFresh || (!demo && trains.length) ? 'feed-live' : '')}><i className="dot" />{feed}</span>
          <button className="icon-button info-button" aria-label="About BeatTheBogie" onClick={() => setModal('about')}><CircleHelp size={20} /></button>
        </div>
      </div>
    </header>
    <main className="wrap">
      <div className="page-heading">
        <div>
          <p className="eyebrow"><MapPin size={14} /> Guwahati, Assam</p>
          <h1>Railway crossings</h1>
          <p>Check your crossing before you leave.</p>
        </div>
        <div className="heading-actions">
          {!demo && <a className="secondary-button" href="#train-board-title"><TrainFront size={16} /> Train board</a>}
          <button className="secondary-button locate" onClick={locate} disabled={locating}>
            <LocateFixed size={17} /> {locating ? 'Finding crossing…' : 'Find nearest crossing'}
          </button>
        </div>
      </div>
      <section className={'mode-bar ' + (demo ? 'mode-demo' : '')} aria-label="Data mode">
        <nav className="mode-switch" aria-label="Live or demo">
          <a href={modeUrl(false, gate.id)} aria-current={!demo ? 'page' : undefined}><Radio size={16} /> Live</a>
          <a href={modeUrl(true, gate.id)} aria-current={demo ? 'page' : undefined}><TrainFront size={16} /> Gate demo</a>
        </nav>
        <p>{demo ? 'Watch simulated trains open and close the crossings.'
          : !trains.length ? 'Train passing times are estimated from station updates. Gate status has its own source.'
          : 'Gate estimates use recent corridor train data and commuter reports when available.'}</p>
      </section>
      {!demo && <FeedStatus live={live} now={now} />}
      <div className="live-message" role="status">{notice}</div>
      <div className="quick-crossing">
        <label htmlFor="crossing-select"><MapPin size={15} /> Choose a crossing</label>
        <select id="crossing-select" value={gate.id} onChange={(event) => setGateId(event.target.value)}>
          {gates.map((crossing) => <option key={crossing.id} value={crossing.id}>{crossing.id} · {crossing.locality}</option>)}
        </select>
      </div>
      <div className="dashboard">
        <div className="primary">
          <CrossingCard gate={gate} prediction={prediction} passage={passages.get(gate.id)} now={now} demo={demo} onStep={moveGate} onDetour={() => setModal('detour')} />
          <div className="panel report-card">
            <span className="report-icon"><Flag size={18} /></span>
            <div><h2>At the crossing?</h2><p>{demo || snapshot?.reportsAvailable ? 'Share what you see at ' + gate.id + '.' : 'Community reporting is currently unavailable.'}</p></div>
            <button className="solid-button" onClick={openReport} disabled={!demo && !snapshot?.reportsAvailable}>Report status</button>
          </div>
        </div>
        <Corridor gates={gates} gateId={gate.id} trains={viewTrains} predictions={predictions} passages={passages} onSelect={setGateId} positions={positions} userPosition={userPosition} />
      </div>
      <div className="dashboard-note"><CircleHelp size={16} /> Predictions are estimates. Follow the gate and on-site signals.</div>
      {!demo && <TrainBoard feed={live.data} phase={live.phase} now={now} />}
    </main>
    <footer className="wrap footer"><span>BeatTheBogie</span><span>Don’t get stuck. Get going.</span></footer>

    {modal === 'about' && <Dialog title="About BeatTheBogie" onClose={() => setModal(null)}>
      <p>BeatTheBogie tracks selected trains on Guwahati’s Kamakhya–Narangi corridor and estimates when eight level crossings may close or reopen.</p>
      <dl className="about-sources">
        <div><dt>Live train board</dt><dd>Public railway station updates and estimated train positions. These updates do not measure the physical crossing gates.</dd></div>
        <div><dt>Commuter reports</dt><dd>Recent observations submitted by people at a crossing.</dd></div>
        <div><dt>Demo mode</dt><dd>Simulated trains and local reports for exploring the dashboard.</dd></div>
      </dl>
      <p>Follow the physical gate and on-site signals at every crossing.</p>
      <a className="text-button mode-link" href={modeUrl(!demo, gate.id)}>{demo ? 'Return to live updates' : 'Try the simulation'} <ArrowUpRight size={15} /></a>
    </Dialog>}
    {modal === 'detour' && <Dialog title={'Detour for ' + gate.id} onClose={() => setModal(null)}>
      <div className="detour-name"><Route size={22} /><strong>{gate.detour}</strong></div>
      <div className="detour-metrics">
        <div><Clock3 size={17} /><strong>~{gate.minutes} min</strong><span>Detour time</span></div>
        <div><Route size={17} /><strong>+{gate.extraKm.toFixed(1)} km</strong><span>Extra distance</span></div>
        {prediction.status === 'wait' && prediction.minutes && <div><Clock3 size={17} /><strong>~{prediction.minutes} min</strong><span>Predicted wait</span></div>}
      </div>
      <p>Times and distances are approximate.</p>
      <a className="text-button mode-link" href={mapsSearch(gate.detour + ', Guwahati, Assam')} target="_blank" rel="noreferrer">
        Find detour in Google Maps <ArrowUpRight size={15} />
      </a>
    </Dialog>}
    {modal === 'report' && <Dialog title={'Report status for ' + gate.id} onClose={() => { if (!sending) setModal(null) }}>
      <p>What do you see at {gate.locality}?{demo && ' This report stays in the demo.'}</p>
      <fieldset className="report-options">
        <legend>Observed gate status</legend>
        <label className="go"><input name="observed-status" type="radio" checked={choice === 'open'} disabled={sending} onChange={() => setChoice('open')} /><i className="dot" />Open</label>
        <label className="wait"><input name="observed-status" type="radio" checked={choice === 'closed'} disabled={sending} onChange={() => setChoice('closed')} /><i className="dot" />Closed</label>
      </fieldset>
      {reportError && <p role="alert" className="report-error">{reportError}</p>}
      <button className="solid-button submit-button" disabled={!choice || sending} onClick={sendReport}>{sending ? 'Submitting…' : 'Submit report'}</button>
    </Dialog>}
  </>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
