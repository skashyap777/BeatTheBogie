import { useEffect, useState } from 'react'
import { ArrowUpRight, Radio, TrainFront } from 'lucide-react'
import { ageLabel } from './domain.ts'
import {
  DEFAULT_FEED_URL, fetchPublicFeed, isPublicFeedFresh, isUpcoming,
  PUBLIC_FEED_STATIONS, type PublicFeed,
} from './public-feed.ts'

const REFRESH_MS = 3 * 60_000
const feedUrl = import.meta.env.VITE_GTFS_FEED_URL?.trim() || DEFAULT_FEED_URL
export const trainDataSource = 'https://blog.crola.dev/blog/tech/fossunited-updates/3'

export function usePublicTrains(enabled: boolean) {
  const [data, setData] = useState<PublicFeed>()
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let attempted = -Infinity
    let refreshing = false

    async function refresh() {
      if (refreshing || controller.signal.aborted || document.hidden || Date.now() - attempted < REFRESH_MS) return
      refreshing = true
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
        refreshing = false
      }
    }

    void refresh()
    const interval = window.setInterval(refresh, REFRESH_MS)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    return () => {
      controller.abort()
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [enabled])
  return { data, phase }
}

const indiaTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit',
})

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
