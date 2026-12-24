import { StrictMode, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowUpRight, ArrowDown, ChevronDown, CircleHelp,
  Clock3, LocateFixed, MapPin, Route, TrainFront, X,
} from 'lucide-react'
import { client, loadSnapshot, submitReport, type Snapshot } from './data.ts'
import {
  ageLabel, CORRIDOR_KM, TRAIN_FRESH_MS, crossings, freshTrains, nearestGate, predict,
  statusLabels, type Gate, type Prediction, type Report, type Train,
} from './domain.ts'
import { FeedStatus, TrainBoard, usePublicTrains } from './live-trains.tsx'
import { isPublicFeedFresh, nextPassage, projectTrains, PUBLIC_FEED_STATIONS, type Passage } from './public-feed.ts'
import './styles.css'

const initialGate = new URLSearchParams(window.location.search).get('gate') || 'LC-7'
type Modal = 'about' | 'detour' | 'report'
function useClock() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(interval)
  }, [])
  return now
}

function useCorridor() {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>(client ? 'loading' : 'ready')

  useEffect(() => {
    if (!client) return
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
  }, [])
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

const passageTime = new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
})
const streetBlocks = [
  [0, 11, 37], [9, 9, 62], [17, 10, 49], [26, 12, 83], [37, 8, 58],
  [45, 11, 33], [55, 12, 72], [65, 10, 48], [74, 10, 66], [83, 11, 90], [93, 9, 53],
]

type TrackTrain = Pick<Train, 'id' | 'direction' | 'km' | 'source'>

function RailScene({ gates, selected, trains }: { gates: Gate[]; selected: Gate; trains: TrackTrain[] }) {
  const trackPosition = (km: number) => (7 + km / CORRIDOR_KM * 86) + '%'
  return <section className="rail-scene" aria-label="Animated railway corridor">
    <div className="scene-caption"><span><MapPin size={15} /> Guwahati, Assam</span><span>13.5 km corridor</span></div>
    <div className="scene-sun" aria-hidden="true" />
    <div className="scene-sky" aria-hidden="true">
      <i className="scene-cloud cloud-near" />
      <i className="scene-cloud cloud-far" />
    </div>
    <div className="city-blocks" aria-hidden="true">
      {streetBlocks.map(([left, width, height], index) => <span key={left} className={'city-block block-' + index % 3}
        style={{ left: left + '%', width: width + '%', height: height + '%' }} />)}
    </div>
    <div className="scene-ground" aria-hidden="true" />
    <div className="scene-world">
      <div className="track-foundation" aria-hidden="true"><i className="track-reflection" /></div>
      <div className="arcade-rail rail-up" aria-hidden="true" />
      <div className="arcade-rail rail-down" aria-hidden="true" />
      {gates.map((gate) => <div aria-hidden="true" key={gate.id} style={{ left: trackPosition(gate.km) }}
        className={'scene-pin' + (gate.id === selected.id ? ' pin-active' : '')} />)}
      <div className="selected-flag" style={{ left: trackPosition(selected.km) }} aria-hidden="true">
        <span key={selected.id}>{selected.id}</span>
      </div>
      {trains.map((train) => {
        const east = train.direction === 1
        const label = (train.source === 'gps' ? 'GPS' : 'Estimated') + ' train position · ' + (east ? 'Eastbound' : 'Westbound')
        return <div className={'arcade-train ' + (east ? 'train-east' : 'train-west')} key={train.id}
          role="img" aria-label={label} title={label} style={{ left: trackPosition(train.km) }}>
          <div className="train-body" aria-hidden="true">
            <span className="train-roof" /><span className="train-windows" /><span className="train-headlight" />
          </div>
        </div>
      })}
    </div>
    <div className="scene-bottom">
      <span>Kamakhya</span><span>Guwahati Jn</span><span>Narangi</span>
    </div>
  </section>
}

function CrossingCard({ gate, prediction, passage, now, canReport, onDetour, onReport }: {
  gate: Gate; prediction: Prediction; passage?: Passage; now: number
  canReport: boolean; onDetour: () => void; onReport: () => void
}) {
  const { status, minutes, report, conflict } = prediction
  const eta = passage ? Math.ceil((passage.at - now) / 60_000) : undefined
  const gateStatus = report?.status === 'closed' ? 'Reported closed'
    : report?.status === 'open' && status === 'go' ? 'Reported open' : statusLabels[status]
  return <section className="crossing-card" aria-labelledby="crossing-title">
    <div className="crossing-title"><span>{gate.id}</span><h2 id="crossing-title">{gate.locality}</h2></div>
    <div className="arrival">
      <div className="arrival-icon"><TrainFront size={26} strokeWidth={2.4} /></div>
      <div>
        <p className="arrival-label">Estimated train passing</p>
        {passage ? <>
          <p className="arrival-value">{eta && eta > 0 ? <>~{eta} <small>min</small></> : 'Due around now'}</p>
          <p className="arrival-detail">Around {passageTime.format(passage.at)} IST · Station-based estimate</p>
        </> : <p className="arrival-detail">Waiting for enough station data to estimate a passing time.</p>}
      </div>
    </div>
    <div className={'gate-readout ' + status}>
      <span className="gate-light" />
      <div><strong>Gate · {gateStatus.toLowerCase()}</strong>
        {conflict ? <p>Train estimate and latest report differ.</p>
          : report ? <p>Commuter report · {ageLabel(report.at, now)}</p>
          : status === 'unknown' ? <p>Follow the gate and on-site signals.</p>
          : minutes ? <p>{status === 'hurry' ? 'May close' : 'May clear'} in ~{minutes} min</p>
          : <p>Follow the gate and on-site signals.</p>}
      </div>
    </div>
    <div className="crossing-actions">
      <button className="solid-button" onClick={onDetour}><Route size={18} /> View detour <ArrowUpRight size={16} /></button>
      {canReport && <button className="secondary-button" onClick={onReport}>Report gate</button>}
    </div>
  </section>
}
function mapsSearch(query: string) {
  return 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query }).toString()
}

function App() {
  const now = useClock()
  const { snapshot, phase } = useCorridor()
  const live = usePublicTrains(true)
  const feedFresh = live.data && isPublicFeedFresh(live.data.updatedAt, now)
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


  const trains = freshTrains(snapshot?.trains ?? [], now)
  const segments = feedFresh ? live.data?.segments ?? [] : []
  const passage = nextPassage(segments, gate.km, now)
  const projections = projectTrains(segments, now)
  const observedServices = new Set(trains.map(({ number }) => number))
  const viewTrains = [...trains, ...projections.filter(({ number }) => !observedServices.has(number)).map((train) => ({
    ...train, direction: train.direction === 1 ? 1 as const : -1 as const,
  }))]
  const latestReport = [...(snapshot?.reports ?? []), ...localReports]
    .filter(({ gateId: id }) => id === gate.id)
    .sort((left, right) => right.at - left.at)[0]
  const prediction = predict(gate, trains, now, latestReport)
  const stale = snapshot?.trains.some((train) => now - train.observedAt >= TRAIN_FRESH_MS)
  const feed = feedFresh ? 'Live feed' : trains.length ? 'Corridor live'
    : live.phase === 'loading' || (client && phase === 'loading') ? 'Connecting'
    : live.data || stale ? 'Stale data' : 'Feed offline'

  function locate() {
    setNotice('')
    if (!navigator.geolocation) {
      setNotice('Location isn’t available. Choose any crossing from the list.')
      return
    }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      const closest = nearestGate(gates, coords.latitude, coords.longitude)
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
      const report = await submitReport(gate.id, choice)
      setLocalReports((previous) => [...previous.filter(({ gateId }) => gateId !== report.gateId), report])
      setNotice('Report submitted for ' + gate.id + '.')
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
          <span className="brand-icon"><TrainFront size={22} strokeWidth={2.5} /></span>
          <span>BeatThe<span className="brand-accent">Bogie</span></span>
        </a>
        <div className="header-actions">
          <span className={'feed ' + (feedFresh || trains.length ? 'feed-live' : '')}><i className="dot" />{feed}</span>
          <button className="icon-button" aria-label="Feed details" onClick={() => setModal('about')}><CircleHelp size={20} /></button>
        </div>
      </div>
    </header>
    <main className="wrap">
      <div className="page-heading"><h1>Railway <em>crossings</em></h1></div>
      <div className="crossing-picker">
        <div>
          <label htmlFor="crossing-select">Choose a crossing</label>
          <select id="crossing-select" value={gate.id} onChange={(event) => setGateId(event.target.value)}>
            {gates.map((crossing) => <option key={crossing.id} value={crossing.id}>{crossing.id} · {crossing.locality}</option>)}
          </select>
          <ChevronDown className="picker-arrow" size={17} aria-hidden="true" />
        </div>
        <button className="icon-button locate" onClick={locate} disabled={locating}
          aria-label={locating ? 'Finding nearest crossing' : 'Use my location'} title="Find nearest crossing"><LocateFixed size={21} /></button>
      </div>
      <div className="live-message" role="status">{notice}</div>
      <div className="dashboard">
        <RailScene gates={gates} selected={gate} trains={viewTrains} />
        <CrossingCard gate={gate} prediction={prediction} passage={passage} now={now}
          canReport={snapshot?.reportsAvailable === true} onDetour={() => setModal('detour')} onReport={openReport} />
      </div>
      <details className="arrivals">
        <summary><TrainFront size={19} /> Station arrivals <ArrowDown size={17} /></summary>
        <TrainBoard feed={live.data} phase={live.phase} now={now} />
      </details>
    </main>

    {modal === 'about' && <Dialog title="Feed details" onClose={() => setModal(null)}>
      <FeedStatus live={live} now={now} />
      <p>Moving markers show recent positions or estimates calculated between stations. Gate status is shown separately. Follow the physical gate and on-site signals.</p>
    </Dialog>}    {modal === 'detour' && <Dialog title={'Detour for ' + gate.id} onClose={() => setModal(null)}>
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
      <p>What do you see at {gate.locality}?</p>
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
