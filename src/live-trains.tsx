import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Radio, RefreshCw, TrainFront } from 'lucide-react'
import { ageLabel } from './domain.ts'
import {
  fetchPublicFeed, isPublicFeedFresh, isUpcoming,
  PUBLIC_FEED_STATIONS, type PublicFeed,
} from './public-feed.ts'

import { DEFAULT_FEED_URL, LOCAL_FEED_PATH } from './feed-source.ts'

const REFRESH_MS = 3 * 60_000
const customFeed = import.meta.env.VITE_GTFS_FEED_URL?.trim()
const feedUrl = customFeed || (import.meta.env.DEV ? LOCAL_FEED_PATH : DEFAULT_FEED_URL)
const provider = customFeed ? 'Configured GTFS-Realtime feed' : 'Bengawalk GTFS-Realtime'
export const trainDataSource = 'https://blog.crola.dev/blog/tech/fossunited-updates/3'

export function usePublicTrains(enabled: boolean) {
  const [data, setData] = useState<PublicFeed>()
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [refreshing, setRefreshing] = useState(false)
  const retry = useRef<() => void>(() => {})
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let attempted = -Infinity
    let pending = false

    async function refresh(manual = false) {
      if (pending || controller.signal.aborted || document.hidden || Date.now() - attempted < (manual ? 5_000 : REFRESH_MS)) return
      pending = true
      setRefreshing(true)
      attempted = Date.now()
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)])
        const feed = await fetchPublicFeed(feedUrl, signal)
        if (!controller.signal.aborted) {
          setData(feed)
          setPhase('ready')
        }
      } catch {
        if (!controller.signal.aborted) setPhase('error')
      } finally {
        pending = false
        if (!controller.signal.aborted) setRefreshing(false)
      }
    }

    const autoRefresh = () => { void refresh() }
    retry.current = () => { void refresh(true) }
    autoRefresh()
    const interval = window.setInterval(autoRefresh, REFRESH_MS)
    document.addEventListener('visibilitychange', autoRefresh)
    window.addEventListener('online', autoRefresh)
    return () => {
      controller.abort()
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', autoRefresh)
      window.removeEventListener('online', autoRefresh)
      retry.current = () => {}
    }
  }, [enabled])
  return { data, phase, refreshing, refresh: () => retry.current() }
}

const indiaTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit',
})

const sourceTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium',
})

export function FeedStatus({ live, now }: { live: ReturnType<typeof usePublicTrains>; now: number }) {
  const { data, phase, refreshing, refresh } = live
  const fresh = data && isPublicFeedFresh(data.updatedAt, now)
  const detail = data ? (fresh ? 'Published ' : 'Last received ') + sourceTime.format(data.updatedAt) + ' IST'
    : refreshing || phase === 'loading' ? 'Checking railway feed…' : 'Railway feed unavailable. Train estimates are paused.'
  return <div className="feed-provenance">
    <div><strong>{provider}</strong><small>{detail}</small></div>
    <button className="secondary-button" onClick={refresh} disabled={refreshing}>
      <RefreshCw size={15} /> {refreshing ? 'Checking…' : 'Refresh feed'}
    </button>
  </div>
}

export function TrainBoard({ feed, phase, now }: {
  feed?: PublicFeed
  phase: ReturnType<typeof usePublicTrains>['phase']
  now: number
}) {
  const fresh = feed && isPublicFeedFresh(feed.updatedAt, now)
  const updates = fresh ? feed.updates.filter((update) => isUpcoming(update, now)).slice(0, 8) : []
  return <section className="panel train-board" aria-labelledby="train-board-title">
    <div className="section-top">
      <div><h2 id="train-board-title">Live train board</h2><p>Upcoming arrivals and departures · India time</p></div>
      {fresh && <span className="train-board-age"><Radio size={13} /> Updated {ageLabel(feed.updatedAt, now)}</span>}
    </div>
    {updates.length ? <ul className="train-board-list">
      {updates.map((update) => <li key={update.id}>
        <span className="board-icon"><TrainFront size={16} /></span>
        <span className="board-service"><strong>{update.number} {update.name}</strong><small>{PUBLIC_FEED_STATIONS[update.station]} · {update.kind}</small></span>
        <span className="board-time"><strong>{indiaTime.format(update.at)}</strong><small>{update.delay && update.delay > 0 ? update.delay + ' min late' : 'Feed estimate'}</small></span>
      </li>)}
    </ul> : <p className="train-board-empty">{phase === 'loading' ? 'Checking the public railway feed…'
      : fresh ? 'No upcoming station updates were reported for this corridor.'
      : phase === 'error' ? 'The public feed is temporarily unavailable.' : 'Waiting for a fresh train update.'}</p>}
    <p className="train-board-source">
      <span>Estimates from the <a href={trainDataSource} target="_blank" rel="noreferrer">public GTFS feed</a></span>
      <a href="https://enquiry.indianrail.gov.in/mntes/" target="_blank" rel="noreferrer">Official train enquiry <ArrowUpRight size={14} /></a>
    </p>
  </section>
}
